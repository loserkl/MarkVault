import { randomUUID } from 'node:crypto'
import type {
  PluginInvocationContext,
  PluginNoteAvailability,
  PluginNoteInsertMode,
  PluginNoteInsertRequest,
  PluginNoteInsertResponse,
  PluginNoteInsertResult,
  PluginNoteTargetSnapshot
} from '../../shared/workbenchTypes'
import { sha256Buffer } from './pathUtils'

const MAX_INVOCATIONS = 64
const MAX_RECENT_RESULTS = 64
const RECENT_RESULT_TTL_MS = 5 * 60 * 1000
const DEFAULT_INSERT_TIMEOUT_MS = 2_000

export interface VerifiedNoteState {
  exists: boolean
  isDeleted: boolean
  isLocked: boolean
  revision: number
  title: string
}

export function formatPluginInsertError(status: PluginNoteInsertResult): string {
  switch (status) {
    case 'no-vault':
      return '请先打开笔记仓库，也可以先复制结果'
    case 'no-note':
      return '请先在主窗口打开一篇可编辑的笔记'
    case 'locked':
      return '当前笔记已加锁，请先解锁后再插入'
    case 'vault-changed':
      return '笔记仓库已切换，已取消写入以避免误写'
    case 'note-changed':
      return '当前笔记已切换，请确认目标后重试'
    case 'source-modified':
      return '原笔记或选区已变化，请确认后再插入'
    case 'unavailable':
      return '主窗口暂未响应，结果已保留'
    default:
      return '插入失败，请重试'
  }
}

/**
 * Coordinates plugin & screenshot note writebacks with:
 * - Source invocation context tracking (vault, noteId, title, revision, selection)
 * - Preflight validation before persisting any screenshot attachment
 * - Structured confirmation responses (locked / vault-changed / note-changed / source-modified)
 * - Bounded requestId deduplication (including late acks after timeout) to prevent double inserts
 */
export class PluginWritebackCoordinator {
  private activeTarget: PluginNoteTargetSnapshot | null = null
  private readonly invocations = new Map<string, PluginInvocationContext>()
  private readonly recentResults = new Map<
    string,
    { response: PluginNoteInsertResponse; recordedAt: number }
  >()
  private readonly pendingInserts = new Map<
    string,
    { resolve: (response: PluginNoteInsertResponse) => void; timer: ReturnType<typeof setTimeout> }
  >()

  public getActiveTarget(): PluginNoteTargetSnapshot | null {
    return this.activeTarget ? { ...this.activeTarget } : null
  }

  public setActiveTarget(
    target: PluginNoteTargetSnapshot | null,
    currentVaultPath: string | null
  ): void {
    if (
      target &&
      currentVaultPath &&
      target.vaultPath === currentVaultPath &&
      target.noteId.length > 0
    ) {
      this.activeTarget = { ...target }
    } else {
      this.activeTarget = null
    }
  }

  public clearVaultContext(): void {
    this.activeTarget = null
    for (const [reqId, pending] of this.pendingInserts.entries()) {
      clearTimeout(pending.timer)
      this.pendingInserts.delete(reqId)
      pending.resolve({ status: 'vault-changed' })
    }
  }

  public getAvailability(currentVaultPath: string | null): PluginNoteAvailability {
    const canCreate = Boolean(currentVaultPath)
    const target =
      currentVaultPath && this.activeTarget?.vaultPath === currentVaultPath
        ? this.activeTarget
        : null
    const canInsert = Boolean(target && (!target.isLocked || target.sessionUnlocked))
    return {
      canCreate,
      canInsert,
      activeNoteId: target?.noteId ?? null,
      activeNoteTitle: target?.noteTitle ?? null,
      activeNoteLocked: Boolean(target && target.isLocked && !target.sessionUnlocked)
    }
  }

  public createInvocation(params: {
    pluginId: string
    currentVaultPath: string | null
    mode: 'selection' | 'workspace'
    selectionText?: string | null
  }): PluginInvocationContext | null {
    const { pluginId, currentVaultPath, mode, selectionText } = params
    if (!currentVaultPath || !this.activeTarget || this.activeTarget.vaultPath !== currentVaultPath) {
      return null
    }
    const ctx: PluginInvocationContext = {
      invocationId: randomUUID(),
      pluginId,
      vaultPath: this.activeTarget.vaultPath,
      sourceNoteId: this.activeTarget.noteId,
      sourceNoteTitle: this.activeTarget.noteTitle,
      sourceRevision: this.activeTarget.revision,
      selectionText:
        mode === 'selection' && typeof selectionText === 'string' && selectionText.length > 0
          ? selectionText
          : undefined,
      mode,
      createdAt: Date.now()
    }
    if (this.invocations.size >= MAX_INVOCATIONS) {
      const oldestKey = this.invocations.keys().next().value
      if (oldestKey !== undefined) this.invocations.delete(oldestKey)
    }
    this.invocations.set(ctx.invocationId, ctx)
    return { ...ctx }
  }

  public getInvocation(invocationId: string): PluginInvocationContext | null {
    const found = this.invocations.get(invocationId)
    return found ? { ...found } : null
  }

  private pruneRecentResults(now = Date.now()): void {
    for (const [id, entry] of this.recentResults.entries()) {
      if (now - entry.recordedAt > RECENT_RESULT_TTL_MS) {
        this.recentResults.delete(id)
      }
    }
    while (this.recentResults.size > MAX_RECENT_RESULTS) {
      const oldest = this.recentResults.keys().next().value
      if (oldest === undefined) break
      this.recentResults.delete(oldest)
    }
  }

  private recordResult(requestId: string, response: PluginNoteInsertResponse): void {
    this.pruneRecentResults()
    this.recentResults.set(requestId, { response, recordedAt: Date.now() })
  }

  public lookupRequestResult(requestId: string): PluginNoteInsertResponse | null {
    this.pruneRecentResults()
    const cached = this.recentResults.get(requestId)
    return cached ? { ...cached.response } : null
  }

  public preflightInsert(params: {
    currentVaultPath: string | null
    invocationId?: string | null
    allowTargetFallback?: boolean
    sessionUnlocked: boolean
    verifyNote?: (noteId: string) => VerifiedNoteState | null
  }):
    | {
        ok: true
        target: PluginNoteTargetSnapshot
        invocation: PluginInvocationContext | null
      }
    | {
        ok: false
        response: PluginNoteInsertResponse
      } {
    const { currentVaultPath, invocationId, allowTargetFallback, sessionUnlocked, verifyNote } =
      params
    if (!currentVaultPath) {
      return { ok: false, response: { status: 'no-vault' } }
    }

    const invocation = invocationId ? this.invocations.get(invocationId) ?? null : null
    const target =
      this.activeTarget && this.activeTarget.vaultPath === currentVaultPath
        ? this.activeTarget
        : null

    if (invocation && invocation.vaultPath !== currentVaultPath && !allowTargetFallback) {
      return {
        ok: false,
        response: {
          status: 'vault-changed',
          sourceNoteTitle: invocation.sourceNoteTitle,
          activeNoteId: target?.noteId ?? null,
          activeNoteTitle: target?.noteTitle ?? null
        }
      }
    }

    if (!target) {
      return {
        ok: false,
        response: {
          status: 'no-note',
          sourceNoteTitle: invocation?.sourceNoteTitle ?? null
        }
      }
    }

    const dbState = verifyNote ? verifyNote(target.noteId) : null
    if (dbState && (!dbState.exists || dbState.isDeleted)) {
      return {
        ok: false,
        response: {
          status: 'no-note',
          sourceNoteTitle: invocation?.sourceNoteTitle ?? null
        }
      }
    }

    const locked = dbState ? dbState.isLocked && !sessionUnlocked : target.isLocked && !target.sessionUnlocked
    if (locked) {
      return {
        ok: false,
        response: {
          status: 'locked',
          activeNoteId: target.noteId,
          activeNoteTitle: dbState?.title ?? target.noteTitle,
          sourceNoteTitle: invocation?.sourceNoteTitle ?? null
        }
      }
    }

    if (invocation && !allowTargetFallback) {
      if (target.noteId !== invocation.sourceNoteId) {
        return {
          ok: false,
          response: {
            status: 'note-changed',
            activeNoteId: target.noteId,
            activeNoteTitle: dbState?.title ?? target.noteTitle,
            sourceNoteTitle: invocation.sourceNoteTitle
          }
        }
      }
      const liveRevision = dbState ? dbState.revision : target.revision
      if (liveRevision !== invocation.sourceRevision) {
        return {
          ok: false,
          response: {
            status: 'source-modified',
            activeNoteId: target.noteId,
            activeNoteTitle: dbState?.title ?? target.noteTitle,
            sourceNoteTitle: invocation.sourceNoteTitle
          }
        }
      }
    }

    return { ok: true, target, invocation }
  }

  public ackInsert(requestId: string, ack: boolean | PluginNoteInsertResponse): void {
    const normalized: PluginNoteInsertResponse =
      typeof ack === 'boolean'
        ? { status: ack ? 'inserted' : 'note-changed' }
        : ack

    if (normalized.status === 'inserted' || normalized.status === 'duplicate') {
      // Record even if waiter already timed out so a subsequent retry deduplicates cleanly
      this.recordResult(requestId, { ...normalized, status: 'inserted' })
    }

    const pending = this.pendingInserts.get(requestId)
    if (pending) {
      clearTimeout(pending.timer)
      this.pendingInserts.delete(requestId)
      pending.resolve(normalized)
    }
  }

  public async dispatchInsert(params: {
    requestId?: string
    markdown: string
    invocationId?: string | null
    mode?: PluginNoteInsertMode
    allowTargetFallback?: boolean
    currentVaultPath: string | null
    sessionUnlocked: boolean
    verifyNote?: (noteId: string) => VerifiedNoteState | null
    sendToRenderer: (request: PluginNoteInsertRequest) => boolean
    timeoutMs?: number
  }): Promise<PluginNoteInsertResponse> {
    if (!params.markdown) {
      return { status: 'unavailable' }
    }
    const requestId = params.requestId?.trim() || randomUUID()

    // Strict requestId idempotency: never insert the same request twice on retry after timeout
    const prior = this.lookupRequestResult(requestId)
    if (prior && (prior.status === 'inserted' || prior.status === 'duplicate')) {
      return { ...prior, status: 'duplicate' }
    }

    const pre = this.preflightInsert({
      currentVaultPath: params.currentVaultPath,
      invocationId: params.invocationId,
      allowTargetFallback: params.allowTargetFallback,
      sessionUnlocked: params.sessionUnlocked,
      verifyNote: params.verifyNote
    })
    if (!pre.ok) {
      return pre.response
    }

    const timeoutMs = params.timeoutMs ?? DEFAULT_INSERT_TIMEOUT_MS
    const expiresAt = Date.now() + timeoutMs
    const invocation = pre.invocation
    const effectiveMode: PluginNoteInsertMode =
      params.allowTargetFallback
        ? 'insert'
        : params.mode ?? (invocation?.mode === 'selection' ? 'replace-selection' : 'insert')

    const request: PluginNoteInsertRequest = {
      requestId,
      vaultPath: pre.target.vaultPath,
      noteId: pre.target.noteId,
      markdown: params.markdown,
      expiresAt,
      mode: effectiveMode,
      expectedRevision:
        invocation && !params.allowTargetFallback ? invocation.sourceRevision : undefined,
      expectedSelection:
        effectiveMode === 'replace-selection' && !params.allowTargetFallback
          ? invocation?.selectionText
          : undefined,
      allowTargetFallback: params.allowTargetFallback,
      sourceNoteTitle: invocation?.sourceNoteTitle
    }

    return new Promise<PluginNoteInsertResponse>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingInserts.delete(requestId)
        resolve({
          status: 'unavailable',
          activeNoteId: pre.target.noteId,
          activeNoteTitle: pre.target.noteTitle,
          sourceNoteTitle: invocation?.sourceNoteTitle ?? null
        })
      }, timeoutMs)

      this.pendingInserts.set(requestId, { resolve, timer })
      let sent = false
      try {
        sent = params.sendToRenderer(request)
      } catch {
        sent = false
      }
      if (!sent) {
        clearTimeout(timer)
        this.pendingInserts.delete(requestId)
        resolve({
          status: 'unavailable',
          activeNoteId: pre.target.noteId,
          activeNoteTitle: pre.target.noteTitle,
          sourceNoteTitle: invocation?.sourceNoteTitle ?? null
        })
      }
    })
  }

  /**
   * Preflights target writability BEFORE saving any PNG attachment, waits for renderer
   * confirmation, and rolls back ONLY newly-created unreferenced attachments on failure
   * (never touching pre-existing or referenced attachments).
   */
  public async insertAttachmentWithConfirm(params: {
    requestId?: string
    buffer: Buffer
    fileName: string
    mimeType?: string
    altText?: string
    asImage?: boolean
    currentVaultPath: string | null
    sessionUnlocked: boolean
    verifyNote?: (noteId: string) => VerifiedNoteState | null
    findExistingBySha256: (sha256: string) => { id: string; relPath: string; isDeleted: boolean } | null
    saveAttachment: (
      buf: Buffer,
      fileName: string,
      mimeType: string
    ) => Promise<{ id: string; relPath: string } | null>
    rollbackUnreferencedAttachment: (attachmentId: string) => Promise<void> | void
    sendToRenderer: (request: PluginNoteInsertRequest) => boolean
    timeoutMs?: number
  }): Promise<{ ok: boolean; status: PluginNoteInsertResult; relPath?: string; error?: string }> {
    const requestId = params.requestId?.trim() || randomUUID()

    const prior = this.lookupRequestResult(requestId)
    if (prior && (prior.status === 'inserted' || prior.status === 'duplicate')) {
      return { ok: true, status: 'duplicate' }
    }

    // 1. Preflight BEFORE writing any file or DB row so invalid targets leave zero orphan attachments
    const pre = this.preflightInsert({
      currentVaultPath: params.currentVaultPath,
      sessionUnlocked: params.sessionUnlocked,
      verifyNote: params.verifyNote
    })
    if (!pre.ok) {
      return {
        ok: false,
        status: pre.response.status,
        error: formatPluginInsertError(pre.response.status)
      }
    }

    // 2. Check whether this exact binary already existed before we save it
    const sha = sha256Buffer(params.buffer)
    const existing = params.findExistingBySha256(sha)
    const existedBefore = Boolean(existing && !existing.isDeleted)

    const saved = await params.saveAttachment(
      params.buffer,
      params.fileName,
      params.mimeType ?? 'image/png'
    )
    if (!saved) {
      return {
        ok: false,
        status: 'no-vault',
        error: formatPluginInsertError('no-vault')
      }
    }

    // 3. Dispatch confirmed insertion through the unified writeback protocol
    const safeLabel = (params.altText ?? params.fileName ?? '附件').replace(/[\[\]\r\n]/g, '')
    const isImage = params.asImage !== false
    const markdown = isImage ? `\n![${safeLabel}](${saved.relPath})\n` : `\n[${safeLabel}](${saved.relPath})\n`
    const res = await this.dispatchInsert({
      requestId,
      markdown,
      mode: 'insert',
      currentVaultPath: params.currentVaultPath,
      sessionUnlocked: params.sessionUnlocked,
      verifyNote: params.verifyNote,
      sendToRenderer: params.sendToRenderer,
      timeoutMs: params.timeoutMs
    })

    if (res.status === 'inserted' || res.status === 'duplicate') {
      return { ok: true, status: res.status, relPath: saved.relPath }
    }

    // 4. Roll back ONLY if this attachment was freshly created AND has zero active references!
    if (!existedBefore) {
      try {
        await params.rollbackUnreferencedAttachment(saved.id)
      } catch {
        // best effort rollback
      }
    }

    return {
      ok: false,
      status: res.status,
      error: formatPluginInsertError(res.status)
    }
  }

  /**
   * Transactional multi-attachment + markdown insertion:
   * preflights target note before writing any file, deduplicates by requestId,
   * substitutes each attachment placeholder with its saved relPath, and rolls back
   * every freshly-created unreferenced attachment if renderer confirmation fails.
   */
  public async insertMarkdownWithAttachments(params: {
    requestId?: string
    markdownTemplate: string
    attachments: Array<{
      placeholder: string
      buffer: Buffer
      fileName: string
      mimeType?: string
    }>
    currentVaultPath: string | null
    sessionUnlocked: boolean
    verifyNote?: (noteId: string) => VerifiedNoteState | null
    findExistingBySha256: (sha256: string) => { id: string; relPath: string; isDeleted: boolean } | null
    saveAttachment: (
      buf: Buffer,
      fileName: string,
      mimeType: string
    ) => Promise<{ id: string; relPath: string } | null>
    rollbackUnreferencedAttachment: (attachmentId: string) => Promise<void> | void
    sendToRenderer: (request: PluginNoteInsertRequest) => boolean
    timeoutMs?: number
  }): Promise<{ ok: boolean; status: PluginNoteInsertResult; relPaths?: string[]; error?: string }> {
    const requestId = params.requestId?.trim() || randomUUID()

    const prior = this.lookupRequestResult(requestId)
    if (prior && (prior.status === 'inserted' || prior.status === 'duplicate')) {
      return { ok: true, status: 'duplicate' }
    }

    const pre = this.preflightInsert({
      currentVaultPath: params.currentVaultPath,
      sessionUnlocked: params.sessionUnlocked,
      verifyNote: params.verifyNote
    })
    if (!pre.ok) {
      return {
        ok: false,
        status: pre.response.status,
        error: formatPluginInsertError(pre.response.status)
      }
    }

    const newlyCreatedIds: string[] = []
    const relPaths: string[] = []
    let markdown = params.markdownTemplate

    const rollbackAllNew = async () => {
      for (const attId of newlyCreatedIds) {
        try {
          await params.rollbackUnreferencedAttachment(attId)
        } catch {
          // best effort rollback
        }
      }
    }

    for (const item of params.attachments) {
      const sha = sha256Buffer(item.buffer)
      const existing = params.findExistingBySha256(sha)
      const existedBefore = Boolean(existing && !existing.isDeleted)
      const saved = await params.saveAttachment(
        item.buffer,
        item.fileName,
        item.mimeType ?? 'application/octet-stream'
      )
      if (!saved) {
        await rollbackAllNew()
        return {
          ok: false,
          status: 'no-vault',
          error: formatPluginInsertError('no-vault')
        }
      }
      if (!existedBefore) newlyCreatedIds.push(saved.id)
      relPaths.push(saved.relPath)
      markdown = markdown.split(item.placeholder).join(saved.relPath)
    }

    const res = await this.dispatchInsert({
      requestId,
      markdown,
      mode: 'insert',
      currentVaultPath: params.currentVaultPath,
      sessionUnlocked: params.sessionUnlocked,
      verifyNote: params.verifyNote,
      sendToRenderer: params.sendToRenderer,
      timeoutMs: params.timeoutMs
    })

    if (res.status === 'inserted' || res.status === 'duplicate') {
      return { ok: true, status: res.status, relPaths }
    }

    await rollbackAllNew()
    return {
      ok: false,
      status: res.status,
      error: formatPluginInsertError(res.status)
    }
  }
}
