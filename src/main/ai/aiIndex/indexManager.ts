import type { AiConfig, AiIndexStatus } from '../../../shared/types'
import { estimateCostWithDefaults, estimateTokens } from '../../../shared/ai/tokens'
import { redactForcedSecrets, redactSensitiveForAi } from '../../../shared/ai/hosts'
import { resolveAiRoute } from '../../../shared/ai/routing'
import { embedAiTexts, resolveAiTarget, type ResolvedAiTarget } from '../aiGateway'
import type { AiFetchFn } from '../providers/types'
import { AiIndexStore } from './indexStore'

export interface IndexableNote {
  id: string
  title: string
  contentMd: string
  isLocked?: boolean
  noteKind?: 'standard' | 'secret'
  isDeleted?: boolean
}

export interface AiIndexManagerDeps {
  getLocalDir: () => string
  getAiConfig: () => AiConfig
  getDecryptedKey: (profileId?: string) => string
  listUnlockedNoteIds: () => string[]
  countUnlockedNotes: () => number
  getNoteById: (id: string) => IndexableNote | null
  fetchFn?: AiFetchFn
  onStatusChanged?: (status: AiIndexStatus) => void
}

const IDLE_CLOSE_MS = 60_000
const NOTE_DEBOUNCE_MS = 5_000
const EMBED_BATCH_SIZE = 32
const PROGRESS_INTERVAL_MS = 250

/**
 * Lazy background manager for semantic vault indexing:
 * - Zero overhead when `features.semanticIndex` is disabled (never opens DB or starts timers).
 * - Batched embeddings (32 chunks/request) with pause/resume & AbortController.
 * - 5s debounced incremental updates on note save; immediate purge on note lock/delete.
 * - Automatically closes DB handle after 60s idle or on memory trim.
 */
export class AiIndexManager {
  private store: AiIndexStore | null = null
  private storeDir = ''
  private state: AiIndexStatus['state'] = 'idle'
  private lastError: string | undefined
  private controller: AbortController | null = null
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private debounceTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private noteRequests = new Map<string, AbortController>()
  private runningPromise: Promise<void> | null = null

  constructor(private readonly deps: AiIndexManagerDeps) {}

  private getStore(): AiIndexStore {
    const dir = this.deps.getLocalDir()
    if (!this.store || this.storeDir !== dir) {
      this.store?.close()
      this.store = new AiIndexStore(dir)
      this.storeDir = dir
    }
    this.bumpIdleTimer()
    return this.store
  }

  private bumpIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      if (this.state !== 'indexing') {
        this.store?.close()
      }
    }, IDLE_CLOSE_MS)
  }

  public releaseIdleResources(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer)
      this.idleTimer = null
    }
    for (const timer of this.debounceTimers.values()) clearTimeout(timer)
    this.debounceTimers.clear()
    if (this.state !== 'indexing') {
      this.store?.close()
    }
  }

  public resetForVaultChange(): void {
    for (const request of this.noteRequests.values()) request.abort()
    this.noteRequests.clear()
    for (const timer of this.debounceTimers.values()) clearTimeout(timer)
    this.debounceTimers.clear()
    if (this.controller) {
      this.controller.abort()
      this.controller = null
    }
    this.state = 'idle'
    this.lastError = undefined
    this.releaseIdleResources()
    this.store?.close()
    this.store = null
    this.storeDir = ''
    this.deps.onStatusChanged?.({
      enabled: Boolean(this.deps.getAiConfig().features?.semanticIndex),
      state: 'idle',
      totalNotes: 0,
      indexedNotes: 0,
      totalChunks: 0,
      vectorCount: 0,
      embeddingModel: '',
      dbSizeBytes: 0,
      lastUpdatedAt: null
    })
  }

  public getStatus(): AiIndexStatus {
    const cfg = this.deps.getAiConfig()
    const enabled = Boolean(cfg.features?.semanticIndex)
    const dir = this.deps.getLocalDir()
    const totalNotes = this.deps.countUnlockedNotes()
    if (!enabled && (!this.store || this.storeDir !== dir)) {
      const probe = new AiIndexStore(dir)
      const exists = probe.existsOnDisk()
      if (!exists) {
        return {
          enabled: false,
          state: 'idle',
          totalNotes,
          indexedNotes: 0,
          totalChunks: 0,
          vectorCount: 0,
          embeddingModel: '',
          dbSizeBytes: 0,
          lastUpdatedAt: null
        }
      }
      const st = probe.getStats()
      probe.close()
      return { enabled: false, state: this.state, totalNotes, ...st, error: this.lastError }
    }
    const stats = this.getStore().getStats()
    return {
      enabled,
      state: this.state,
      totalNotes,
      ...stats,
      error: this.lastError
    }
  }

  public estimateIndexCost(): {
    noteCount: number
    estimatedTokens: number
    estimatedCostUsd: number
    model: string
    endpointLabel: string
    isLocal: boolean
  } {
    const cfg = this.deps.getAiConfig()
    const noteIds = this.deps.listUnlockedNoteIds()
    let tokens = 0
    for (const id of noteIds) {
      const note = this.deps.getNoteById(id)
      if (note && !note.isLocked && note.noteKind !== 'secret' && !note.isDeleted) tokens += estimateTokens(note.contentMd)
    }
    const { profile, model, isLocal } = resolveAiRoute(cfg, { tier: 'embedding' })
    const cost = estimateCostWithDefaults(model, tokens, 0, cfg.features?.modelPricing).costUsd
    return {
      noteCount: noteIds.length,
      estimatedTokens: tokens,
      estimatedCostUsd: cost,
      model,
      endpointLabel: isLocal ? `本机模型 (${model})` : `${profile?.name || '远端'} · ${model}`,
      isLocal
    }
  }

  private emitStatus(): void {
    this.deps.onStatusChanged?.(this.getStatus())
  }

  public pause(): void {
    for (const request of this.noteRequests.values()) request.abort()
    this.noteRequests.clear()
    for (const timer of this.debounceTimers.values()) clearTimeout(timer)
    this.debounceTimers.clear()
    if (this.controller) {
      this.controller.abort()
      this.controller = null
    }
    if (this.state === 'indexing') {
      this.state = 'paused'
      this.emitStatus()
    }
  }

  public clear(): AiIndexStatus {
    this.pause()
    this.getReadStore()?.clearAll()
    this.state = 'idle'
    this.lastError = undefined
    this.emitStatus()
    return this.getStatus()
  }

  public purgeNote(noteId: string): void {
    this.noteRequests.get(noteId)?.abort()
    const timer = this.debounceTimers.get(noteId)
    if (timer) {
      clearTimeout(timer)
      this.debounceTimers.delete(noteId)
    }
    const dir = this.deps.getLocalDir()
    const probe = this.store && this.storeDir === dir ? this.store : new AiIndexStore(dir)
    if (probe.existsOnDisk()) {
      probe.purgeNote(noteId)
      if (probe !== this.store) probe.close()
    }
  }

  public scheduleNoteUpdate(noteId: string): void {
    this.noteRequests.get(noteId)?.abort()
    const cfg = this.deps.getAiConfig()
    if (!cfg.features?.semanticIndex) return
    const prev = this.debounceTimers.get(noteId)
    if (prev) clearTimeout(prev)
    const timer = setTimeout(() => {
      this.debounceTimers.delete(noteId)
      void this.indexSingleNote(noteId)
    }, NOTE_DEBOUNCE_MS)
    this.debounceTimers.set(noteId, timer)
  }

  /** Read just before indexing. A later edit, lock or vault switch invalidates in-flight results. */
  private async indexNote(
    noteId: string,
    store: AiIndexStore,
    target: ResolvedAiTarget,
    cfg: AiConfig,
    buildSignal?: AbortSignal
  ): Promise<boolean> {
    const note = this.deps.getNoteById(noteId)
    if (!note || note.isLocked || note.noteKind === 'secret' || note.isDeleted) {
      this.purgeNote(noteId)
      return true
    }
    const redact = !target.isLocal && (cfg.features?.redactSensitive ?? true)
    // Mask before splitting too: overlap can otherwise expose the tail of a credential in the next chunk.
    const title = redact ? redactSensitiveForAi(note.title).text : redactForcedSecrets(note.title).text
    const body = redact ? redactSensitiveForAi(note.contentMd).text : redactForcedSecrets(note.contentMd).text
    const { allChunks, toEmbed, needsCommit } = store.diffNoteChunks(noteId, title, body, target.model)
    if (!needsCommit) return false
    if (!allChunks.length) {
      store.purgeNote(noteId)
      return true
    }

    this.noteRequests.get(noteId)?.abort()
    const request = new AbortController()
    this.noteRequests.set(noteId, request)
    const signal = buildSignal ? AbortSignal.any([buildSignal, request.signal]) : request.signal
    const vecMap = new Map<string, number[]>()
    try {
      for (let i = 0; i < toEmbed.length; i += EMBED_BATCH_SIZE) {
        if (signal.aborted) return false
        const batch = toEmbed.slice(i, i + EMBED_BATCH_SIZE)
        const vecs = await embedAiTexts({
          target,
          texts: batch.map((b) => `${title}\n${b.headingPath}\n${b.text}`),
          redactSensitive: redact,
          signal,
          fetchFn: this.deps.fetchFn,
          usageDir: this.deps.getLocalDir(),
          surface: buildSignal ? 'index-build' : 'index-incremental'
        })
        batch.forEach((chunk, idx) => {
          if (vecs[idx]?.length) vecMap.set(chunk.id, vecs[idx])
        })
      }
      if (signal.aborted) return false
      store.commitNoteChunks(noteId, allChunks, vecMap, target.model)
      return true
    } catch (err) {
      if (signal.aborted) return false
      throw err
    } finally {
      if (this.noteRequests.get(noteId) === request) this.noteRequests.delete(noteId)
    }
  }

  public async indexSingleNote(noteId: string): Promise<void> {
    const cfg = this.deps.getAiConfig()
    if (!cfg.features?.semanticIndex) return
    try {
      const target = resolveAiTarget({
        config: cfg,
        getDecryptedKey: this.deps.getDecryptedKey,
        tier: 'embedding'
      })
      if (await this.indexNote(noteId, this.getStore(), target, cfg)) this.emitStatus()
    } catch {
      // Incremental background index failures never disturb writing
    }
  }

  public async rebuildOrResume(clearFirst = false): Promise<AiIndexStatus> {
    if (this.runningPromise) {
      if (this.controller && !this.controller.signal.aborted) {
        return this.getStatus()
      }
      await this.runningPromise.catch(() => undefined)
    }
    const cfg = this.deps.getAiConfig()
    if (!cfg.features?.semanticIndex) return this.getStatus()
    const store = this.getStore()
    if (clearFirst) store.clearAll()
    const controller = new AbortController()
    this.controller = controller
    this.state = 'indexing'
    this.lastError = undefined
    this.emitStatus()

    this.runningPromise = Promise.resolve().then(async () => {
      try {
        if (controller.signal.aborted) return
        const target = resolveAiTarget({
          config: cfg,
          getDecryptedKey: this.deps.getDecryptedKey,
          tier: 'embedding'
        })
        let lastProgress = Date.now()
        let lastYield = lastProgress
        for (const id of this.deps.listUnlockedNoteIds()) {
          if (controller.signal.aborted) break
          await this.indexNote(id, store, target, cfg, controller.signal)
          if (controller.signal.aborted) break
          const now = Date.now()
          if (now - lastProgress >= PROGRESS_INTERVAL_MS) {
            this.emitStatus()
            lastProgress = now
          }
          // Bound CPU work for cached notes without sleeping once per note.
          if (now - lastYield >= 8) {
            await new Promise<void>((resolve) => setImmediate(resolve))
            lastYield = Date.now()
          }
        }
        if (!controller.signal.aborted) {
          this.state = 'idle'
          this.emitStatus()
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          this.state = 'error'
          this.lastError = err instanceof Error ? err.message : String(err)
          this.emitStatus()
        }
      } finally {
        this.runningPromise = null
        if (this.controller === controller) this.controller = null
        this.bumpIdleTimer()
      }
    })

    return this.getStatus()
  }

  public getReadStore(): AiIndexStore | null {
    const dir = this.deps.getLocalDir()
    const probe = this.store && this.storeDir === dir ? this.store : new AiIndexStore(dir)
    if (!probe.existsOnDisk()) return null
    if (probe !== this.store) {
      this.store?.close()
      this.store = probe
      this.storeDir = dir
    }
    this.bumpIdleTimer()
    return this.store
  }
}
