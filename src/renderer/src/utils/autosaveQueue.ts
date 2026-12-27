import type {
  RecoveryDraftEntry,
  SyncFlushAckPayload,
  UpdateNoteResult
} from '@shared/types'
import {
  buildTransferredConflictTitle,
  LocalRecoveryDraftStore
} from './autosaveDraftStore'

export interface PendingAutosavePatch {
  noteId: string
  title: string
  contentMd: string
  baseRevision: number
  editSeq: number
  isLocked?: boolean
  isSecret?: boolean
}

export interface ConflictHandledEvent {
  res: Extract<UpdateNoteResult, { status: 'conflict' }>
  transferredToCopy: boolean
  transferredTitle?: string
  transferredContentMd?: string
}

export interface AutosaveQueueDeps {
  updateNoteChecked: (
    noteId: string,
    patch: { title: string; contentMd: string },
    baseRevision: number
  ) => Promise<UpdateNoteResult>
  draftStore?: LocalRecoveryDraftStore
  getVaultPath?: () => string | null
  persistDiskDraft?: (entry: RecoveryDraftEntry) => Promise<void> | void
  removeDiskDraft?: (noteId?: string) => Promise<void> | void
  onSavingStart?: () => void
  onSavingEnd?: () => void
  onSaveFailedChange?: (failed: boolean) => void
  onSaved?: (res: Extract<UpdateNoteResult, { status: 'ok' }>) => Promise<void> | void
  onConflict?: (event: ConflictHandledEvent) => Promise<void> | void
  onSaveError?: (err: unknown, patch: PendingAutosavePatch) => void
  onRefreshError?: (err: unknown) => void
  debounceMs?: number
  draftPersistDebounceMs?: number
}

/**
 * Edit-sequence-tracked autosave queue with zero-loss conflict draft transfer,
 * accurate flush confirmation, and local recoverable draft persistence.
 */
export class AutosaveQueue {
  private readonly deps: AutosaveQueueDeps
  private readonly draftStore: LocalRecoveryDraftStore
  private readonly pendingMap = new Map<string, PendingAutosavePatch>()
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private draftPersistTimer: ReturnType<typeof setTimeout> | null = null
  private inFlight: Promise<boolean> | null = null
  private nextEditSeq = 0
  private lastErrorMessage: string | null = null

  constructor(deps: AutosaveQueueDeps) {
    this.deps = deps
    this.draftStore = deps.draftStore ?? new LocalRecoveryDraftStore()
  }

  public getDraftStore(): LocalRecoveryDraftStore {
    return this.draftStore
  }

  public hasPending(noteId?: string): boolean {
    if (noteId !== undefined) return this.pendingMap.has(noteId)
    return this.pendingMap.size > 0
  }

  public pendingCount(): number {
    return this.pendingMap.size
  }

  public isInFlight(): boolean {
    return this.inFlight !== null
  }

  public getPendingPatch(noteId: string): PendingAutosavePatch | undefined {
    const p = this.pendingMap.get(noteId)
    return p ? { ...p } : undefined
  }

  private toDraftEntry(patch: PendingAutosavePatch): RecoveryDraftEntry {
    const vaultPath = this.deps.getVaultPath?.() ?? undefined
    return {
      noteId: patch.noteId,
      ...(vaultPath ? { vaultPath } : {}),
      title: patch.title,
      contentMd: patch.contentMd,
      baseRevision: patch.baseRevision,
      editSeq: patch.editSeq,
      savedAt: Date.now()
    }
  }

  private clearDraftPersistTimer(): void {
    if (this.draftPersistTimer) {
      clearTimeout(this.draftPersistTimer)
      this.draftPersistTimer = null
    }
  }

  private clearSaveTimer(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
  }

  private scheduleDraftPersist(contentLength = 0): void {
    if (this.draftPersistTimer) return
    const delay =
      this.deps.draftPersistDebounceMs !== undefined
        ? this.deps.draftPersistDebounceMs
        : contentLength > 40_000
          ? 1500
          : 600
    this.draftPersistTimer = setTimeout(() => {
      this.draftPersistTimer = null
      this.persistPendingDraftsNow()
    }, delay)
  }

  public persistPendingDraftsNow(): void {
    this.clearDraftPersistTimer()
    const entries: RecoveryDraftEntry[] = []
    for (const patch of this.pendingMap.values()) {
      // Never write plaintext of locked or secret notes into unencrypted local draft storage
      if (patch.isLocked || patch.isSecret) continue
      const entry = this.toDraftEntry(patch)
      entries.push(entry)
      try {
        void Promise.resolve(this.deps.persistDiskDraft?.(entry)).catch(() => undefined)
      } catch {
        // ignore disk draft write errors
      }
    }
    if (entries.length > 0) {
      this.draftStore.saveMany(entries)
    }
  }

  private clearRecoveryDraft(noteId?: string): void {
    if (noteId) {
      this.draftStore.remove(noteId)
    } else {
      this.draftStore.clearAll()
    }
    try {
      void Promise.resolve(this.deps.removeDiskDraft?.(noteId)).catch(() => undefined)
    } catch {
      // ignore
    }
  }

  public schedule(
    note: { id: string; revision: number; isLocked?: boolean; noteKind?: 'standard' | 'secret' },
    nextTitle: string,
    nextContentMd: string
  ): PendingAutosavePatch {
    const prevPending = this.pendingMap.get(note.id)
    const baseRevision = prevPending ? prevPending.baseRevision : note.revision
    const editSeq = ++this.nextEditSeq
    const patch: PendingAutosavePatch = {
      noteId: note.id,
      title: nextTitle,
      contentMd: nextContentMd,
      baseRevision,
      editSeq,
      isLocked: note.isLocked,
      isSecret: note.noteKind === 'secret'
    }
    this.pendingMap.set(note.id, patch)
    if (!note.isLocked) {
      this.scheduleDraftPersist(nextContentMd.length)
    }
    this.clearSaveTimer()
    const delay =
      this.deps.debounceMs !== undefined
        ? this.deps.debounceMs
        : nextContentMd.length > 150_000
          ? 1200
          : nextContentMd.length > 40_000
            ? 750
            : 240
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      void this.drain()
    }, delay)
    return { ...patch }
  }

  public discard(noteId?: string): void {
    if (noteId) {
      this.pendingMap.delete(noteId)
      this.clearRecoveryDraft(noteId)
    } else {
      this.pendingMap.clear()
      this.clearRecoveryDraft()
    }
    if (this.pendingMap.size === 0) {
      this.clearSaveTimer()
      this.clearDraftPersistTimer()
      if (!this.inFlight) {
        this.deps.onSavingEnd?.()
      }
      this.deps.onSaveFailedChange?.(false)
    }
  }

  public async drain(): Promise<boolean> {
    // Mesa-monitor loop: wait for any active runLoop and re-check so two loops never overlap
    while (this.inFlight) {
      this.clearSaveTimer()
      const ok = await this.inFlight
      if (!ok) return false
    }

    this.clearSaveTimer()

    if (this.pendingMap.size === 0) {
      this.deps.onSavingEnd?.()
      return true
    }

    const peekNextPending = (): PendingAutosavePatch | null => {
      const first = this.pendingMap.entries().next()
      if (first.done) return null
      return { ...first.value[1] }
    }

    const runLoop = async (): Promise<boolean> => {
      this.deps.onSavingStart?.()
      this.deps.onSaveFailedChange?.(false)
      this.lastErrorMessage = null
      try {
        while (this.pendingMap.size > 0) {
          const pending = peekNextPending()
          if (!pending) break

          let res: UpdateNoteResult
          try {
            res = await this.deps.updateNoteChecked(
              pending.noteId,
              { title: pending.title, contentMd: pending.contentMd },
              pending.baseRevision
            )
          } catch (err) {
            // Keep pending (or any newer editSeq typed while in flight) in pendingMap!
            this.clearSaveTimer()
            this.lastErrorMessage = err instanceof Error ? err.message : String(err)
            this.persistPendingDraftsNow()
            this.deps.onSaveFailedChange?.(true)
            this.deps.onSaveError?.(err, pending)
            return false
          }

          if (res.status === 'conflict') {
            const latest = this.pendingMap.get(res.note.id)
            const hasNewerDraft = Boolean(latest && latest.editSeq > pending.editSeq)

            if (hasNewerDraft && latest) {
              // User typed newer edits while the conflicting save was in flight:
              // NEVER drop them — transfer the latest draft directly onto the new conflict copy!
              const transferredTitle = buildTransferredConflictTitle(
                res.conflictCopy.title,
                pending.title,
                latest.title
              )
              const transferredPatch: PendingAutosavePatch = {
                noteId: res.conflictCopyId,
                title: transferredTitle,
                contentMd: latest.contentMd,
                baseRevision: res.conflictCopy.revision,
                editSeq: latest.editSeq,
                isLocked: res.conflictCopy.isLocked
              }
              this.pendingMap.delete(res.note.id)
              this.pendingMap.set(res.conflictCopyId, transferredPatch)

              if (res.conflictCopy.isLocked) {
                this.clearRecoveryDraft(res.note.id)
              } else {
                const transferredEntry = this.toDraftEntry(transferredPatch)
                this.draftStore.transfer(res.note.id, transferredEntry)
                try {
                  void Promise.resolve(this.deps.removeDiskDraft?.(res.note.id)).catch(() => undefined)
                  void Promise.resolve(this.deps.persistDiskDraft?.(transferredEntry)).catch(() => undefined)
                } catch {
                  // ignore
                }
              }

              await this.deps.onConflict?.({
                res,
                transferredToCopy: true,
                transferredTitle,
                transferredContentMd: latest.contentMd
              })
              // Continue immediately so the transferred draft is written into the conflict copy!
              continue
            }

            // Only remove the exact confirmed editSeq; never remove a newer edit that arrived concurrently
            if (latest && latest.editSeq === pending.editSeq) {
              this.pendingMap.delete(res.note.id)
              this.clearRecoveryDraft(res.note.id)
            }
            await this.deps.onConflict?.({
              res,
              transferredToCopy: false
            })
            continue
          }

          const saved = res.note
          const latest = this.pendingMap.get(saved.id)
          if (latest && latest.editSeq === pending.editSeq) {
            // Exact editSeq confirmed persisted — safe to remove from pending queue & recovery store
            this.pendingMap.delete(saved.id)
            this.clearRecoveryDraft(saved.id)
          } else if (latest && latest.editSeq > pending.editSeq) {
            // User kept typing while IPC was in flight: advance baseRevision so follow-up saves cleanly!
            latest.baseRevision = saved.revision
          }

          await this.deps.onSaved?.(res)
        }
        return true
      } catch (err) {
        this.lastErrorMessage = err instanceof Error ? err.message : String(err)
        if (this.pendingMap.size > 0) {
          this.persistPendingDraftsNow()
        }
        this.deps.onRefreshError?.(err)
        return this.pendingMap.size === 0
      } finally {
        this.deps.onSavingEnd?.()
      }
    }

    const promise = runLoop().finally(() => {
      if (this.inFlight === promise) {
        this.inFlight = null
      }
    })
    this.inFlight = promise
    return promise
  }

  public async flushForAck(): Promise<SyncFlushAckPayload> {
    try {
      const ok = await this.drain()
      const remaining = this.pendingMap.size
      if (!ok || remaining > 0) {
        this.persistPendingDraftsNow()
        return {
          status: 'failed',
          pendingCount: remaining,
          error: this.lastErrorMessage ?? undefined
        }
      }
      return {
        status: 'ok',
        pendingCount: 0
      }
    } catch (err) {
      this.persistPendingDraftsNow()
      return {
        status: 'failed',
        pendingCount: this.pendingMap.size,
        error: err instanceof Error ? err.message : String(err)
      }
    }
  }

  public dispose(): void {
    if (this.pendingMap.size > 0) {
      this.persistPendingDraftsNow()
    }
    this.clearSaveTimer()
    this.clearDraftPersistTimer()
  }
}
