import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { clipboard, ClipboardItem, nativeImage } from 'electron'
import type { BackgroundClipboardEntry, BackgroundClipboardState } from '../../shared/workbenchTypes'
import {
  clipboardItemsHaveMime,
  clipboardItemsMayCarryImage,
  formatsMayCarryClipboardImage,
  getAvailableClipboardFormatsFast,
  hasSystemClipboardImage,
  hashImageBuffer,
  readSystemClipboardImage
} from './clipboardImageIO'
import { writeSystemClipboardItems, writeSystemClipboardText } from './clipboardWrite'

export type { BackgroundClipboardEntry, BackgroundClipboardState } from '../../shared/workbenchTypes'

const DEFAULT_MAX_ITEMS = 80
const DEFAULT_MAX_TOTAL_CHARS = 4_800_000
const MAX_PERSIST_CHARS = 3_600_000
const MAX_PERSIST_UNPINNED_IMAGES = 10
const MAX_TEXT_CHARS = 250_000
const MAX_IMAGE_BYTES = 2_500_000
const THUMBNAIL_MAX_EDGE = 360
const LEGACY_INLINE_IMAGE_MIGRATE_CHARS = 96_000
const ACTIVE_POLL_INTERVAL_MS = 350
const WARM_POLL_INTERVAL_MS = 700
const IDLE_POLL_INTERVAL_MS = 1_200
const DEEP_IDLE_IMAGE_POLL_INTERVAL_MS = 2_400

// Windows OpenClipboard() is an OS-wide exclusive lock: keep polling calm so background
// monitoring never steals the clipboard mutex while the user presses Ctrl+C in other apps.
const WIN32_ACTIVE_POLL_INTERVAL_MS = 850
const WIN32_WARM_POLL_INTERVAL_MS = 1_800
const WIN32_IDLE_POLL_INTERVAL_MS = 3_200
const WIN32_IMAGE_OR_EMPTY_IDLE_POLL_INTERVAL_MS = 3_500
const WIN32_DEEP_IDLE_IMAGE_POLL_INTERVAL_MS = 6_000

const IMAGE_FILENAME_OR_URL_RE =
  /^(?:https?:\/\/\S+|file:\/\/\S+|[^\r\n]{1,240}\.(?:png|jpe?g|gif|webp|bmp|tiff?|heic|svg))$/i
const SAFE_FINGERPRINT_RE = /^[a-f0-9]{16,128}$/i

interface PersistedClipboardFile {
  version: 1
  monitoring: boolean
  items: BackgroundClipboardEntry[]
}

export interface ClipboardHistoryMemoryStats {
  itemCount: number
  imageCount: number
  inMemoryBytes: number
  diskBlobCount: number
  diskBlobBytes: number
  lastEvictedBytes: number
}

export class ClipboardHistoryService {
  private readonly filePath: string
  private readonly blobDir: string
  private readonly onChanged: (state: BackgroundClipboardState) => void
  private readonly platform: NodeJS.Platform
  private monitoring = true
  private items: BackgroundClipboardEntry[] = []
  private maxItems = DEFAULT_MAX_ITEMS
  private maxTotalChars = DEFAULT_MAX_TOTAL_CHARS
  private softKeepUnpinnedImages = 3
  private readonly blobMeta = new Map<string, { ext: 'png' | 'jpg'; byteLength: number }>()
  private readonly retentionCharsByFingerprint = new Map<string, number>()
  private lastPersistedImageFingerprints = new Set<string>()
  private dirty = false
  private tmpSeq = 0
  private lastEvictedBytes = 0
  private timer: NodeJS.Timeout | null = null
  private unchangedPollStreak = 0
  private lastTextSnapshot = ''
  private lastFingerprint = ''
  private lastQuickImageSignature = ''
  private lastClipboardEmpty = false
  private lastConvertedPng: { fingerprint: string; pngBuf: Buffer; pngFp: string } | null = null
  private suppressFingerprints = new Set<string>()
  private suppressUntil = 0
  private saveTimer: NodeJS.Timeout | null = null
  private pendingSyncPromise: Promise<BackgroundClipboardEntry | null> | null = null
  private pollInFlightPromise: Promise<unknown> | null = null
  private writeLockCount = 0
  private nextPollNotBefore = 0
  private saveInFlight = false
  private savePendingAgain = false
  private diskBlobStatsCache: { count: number; bytes: number } | null = null
  private polling = false
  private stopped = false

  constructor(
    userDataDir: string,
    onChanged: (state: BackgroundClipboardState) => void,
    initialCapacity?: {
      maxItems?: number
      maxTotalChars?: number
      softKeepImages?: number
      platform?: NodeJS.Platform
    }
  ) {
    this.filePath = path.join(userDataDir, 'clipboard-history.json')
    this.blobDir = path.join(userDataDir, 'clipboard-blobs')
    this.onChanged = onChanged
    this.platform = initialCapacity?.platform ?? process.platform
    if (typeof initialCapacity?.maxItems === 'number' || typeof initialCapacity?.maxTotalChars === 'number') {
      this.setHistoryCapacity(
        initialCapacity.maxItems ?? this.maxItems,
        initialCapacity.maxTotalChars ?? this.maxTotalChars
      )
    }
    if (typeof initialCapacity?.softKeepImages === 'number') {
      this.setHotCacheBudget(initialCapacity.softKeepImages)
    }
    this.loadFromDisk()
  }

  start(): void {
    this.stopped = false
    void this.seedInitialFingerprint().finally(() => {
      if (!this.stopped && this.monitoring) {
        this.startPolling()
      }
    })
  }

  stop(): void {
    this.stopped = true
    this.stopPolling()
    this.lastConvertedPng = null
    let saved = !this.dirty
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
      saved = this.saveToDiskSync()
    } else if (this.dirty) {
      saved = this.saveToDiskSync()
    }
    if (saved) {
      this.pruneOrphanBlobsSync(true)
    }
  }

  getState(): BackgroundClipboardState {
    return {
      monitoring: this.monitoring,
      items: this.items
    }
  }

  /**
   * Read the lossless full-resolution image dataUrl from disk blob cache on demand
   * (e.g. for 100% zoom preview or local PNG/JPG download in Split editor mode).
   */
  async getFullImageDataUrl(id: string): Promise<string | null> {
    const target = this.items.find((item) => item.id === id && item.kind === 'image')
    if (!target) {
      return null
    }
    const diskBlob = await this.readFullImageBlobAsync(target.fingerprint)
    if (diskBlob) {
      const mime = diskBlob.ext === 'jpg' ? 'image/jpeg' : 'image/png'
      return `data:${mime};base64,${diskBlob.buffer.toString('base64')}`
    }
    return target.value
  }

  /**
   * Configure bounded history retention capacity (enforced when adding new items or loading disk state).
   * Never immediately truncates existing visible history.
   */
  setHistoryCapacity(maxItems: number, maxTotalChars: number): void {
    this.maxItems = Math.max(16, Math.min(200, Math.round(maxItems)))
    this.maxTotalChars = Math.max(800_000, Math.round(maxTotalChars))
  }

  /**
   * Dynamically adjust hot in-memory cache budget when switching MemoryPolicy (eco / balanced / performance).
   * Never shortens history retention or deletes entries.
   */
  setHotCacheBudget(softKeepImages: number): void {
    this.softKeepUnpinnedImages = Math.max(0, Math.min(20, Math.round(softKeepImages)))
  }

  /**
   * Separate accounting for in-process memory vs on-disk full image blobs.
   */
  getMemoryStats(): ClipboardHistoryMemoryStats {
    let imageCount = 0
    let inMemoryBytes = 0
    for (const item of this.items) {
      if (item.kind === 'image') imageCount += 1
      inMemoryBytes += item.value.length
    }
    let diskBlobCount = 0
    let diskBlobBytes = 0
    if (this.diskBlobStatsCache) {
      diskBlobCount = this.diskBlobStatsCache.count
      diskBlobBytes = this.diskBlobStatsCache.bytes
    } else {
      try {
        if (fs.existsSync(this.blobDir)) {
          for (const name of fs.readdirSync(this.blobDir)) {
            if (name.endsWith('.tmp')) continue
            try {
              const st = fs.statSync(path.join(this.blobDir, name))
              if (st.isFile()) {
                diskBlobCount += 1
                diskBlobBytes += st.size
              }
            } catch {
              // ignore concurrent unlink
            }
          }
        }
      } catch {
        // ignore disk read error
      }
      this.diskBlobStatsCache = { count: diskBlobCount, bytes: diskBlobBytes }
    }
    return {
      itemCount: this.items.length,
      imageCount,
      inMemoryBytes,
      diskBlobCount,
      diskBlobBytes,
      lastEvictedBytes: this.lastEvictedBytes
    }
  }

  /**
   * Reclaim reloadable in-memory image payloads under memory pressure without deleting ANY history items.
   * Preserves ID, order, pinned state, dimensions, fingerprint, and lightweight thumbnails.
   * Only evicts inline full-resolution payloads after confirming the disk blob is written, renamed, and readable.
   * Returns approximate in-process bytes evicted (distinct from on-disk blob size).
   */
  trimForMemoryPressure(mode: 'gentle' | 'deep'): number {
    const keepUnpinnedInline = mode === 'deep' ? 0 : this.softKeepUnpinnedImages
    let seenUnpinnedInline = 0
    let evictedBytes = 0
    let mutatedItems = false

    const next = this.items.map((item) => {
      if (item.kind !== 'image' || item.value.length < LEGACY_INLINE_IMAGE_MIGRATE_CHARS) {
        return item
      }
      if (!item.pinned && seenUnpinnedInline < keepUnpinnedInline) {
        seenUnpinnedInline += 1
        return item
      }
      if (item.pinned && mode === 'gentle') {
        return item
      }
      const migrated = this.offloadInlineImageToDisk(item)
      if (migrated !== item && migrated.value.length < item.value.length) {
        evictedBytes += item.value.length - migrated.value.length
        mutatedItems = true
        return migrated
      }
      return item
    })

    if (
      this.lastTextSnapshot.length > 4096 &&
      !next.some((item) => item.kind === 'text' && item.value === this.lastTextSnapshot)
    ) {
      evictedBytes += this.lastTextSnapshot.length
      this.lastTextSnapshot = ''
    }
    if (this.lastConvertedPng) {
      evictedBytes += this.lastConvertedPng.pngBuf.length
      this.lastConvertedPng = null
    }

    this.lastEvictedBytes = evictedBytes
    if (mutatedItems) {
      this.items = next
      this.scheduleSave()
      this.onChanged(this.getState())
    }
    return evictedBytes
  }

  setMonitoring(enabled: boolean): BackgroundClipboardState {
    if (this.monitoring === enabled) {
      return this.getState()
    }
    this.monitoring = enabled
    if (enabled) {
      void this.seedInitialFingerprint().finally(() => {
        if (!this.stopped && this.monitoring) {
          this.startPolling()
        }
      })
    } else {
      this.stopPolling()
    }
    this.scheduleSave()
    const state = this.getState()
    this.onChanged(state)
    return state
  }

  togglePin(id: string): BackgroundClipboardState {
    const idx = this.items.findIndex((i) => i.id === id)
    if (idx < 0) {
      return this.getState()
    }
    const next = [...this.items]
    next[idx] = { ...next[idx], pinned: !next[idx].pinned }
    this.items = this.sortAndTrim(next)
    this.scheduleSave()
    const state = this.getState()
    this.onChanged(state)
    return state
  }

  deleteItem(id: string): BackgroundClipboardState {
    const removed = this.items.find((i) => i.id === id)
    if (!removed) {
      return this.getState()
    }
    if (removed.kind === 'image' && this.lastConvertedPng?.fingerprint === removed.fingerprint) {
      this.lastConvertedPng = null
    }
    this.items = this.items.filter((i) => i.id !== id)
    this.dirty = true
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    // Persist updated index BEFORE pruning orphan blobs so failed saves never strand old index refs
    if (this.saveToDiskSync() && removed.kind === 'image') {
      this.pruneOrphanBlobsSync()
    }
    const state = this.getState()
    this.onChanged(state)
    return state
  }

  clearUnpinned(): BackgroundClipboardState {
    this.items = this.items.filter((i) => i.pinned)
    if (
      this.lastConvertedPng &&
      !this.items.some((i) => i.kind === 'image' && i.fingerprint === this.lastConvertedPng?.fingerprint)
    ) {
      this.lastConvertedPng = null
    }
    this.dirty = true
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    if (this.saveToDiskSync()) {
      this.pruneOrphanBlobsSync()
    }
    const state = this.getState()
    this.onChanged(state)
    return state
  }

  updateText(id: string, text: string): BackgroundClipboardState {
    if (!text || text.length > MAX_TEXT_CHARS) {
      return this.getState()
    }
    const idx = this.items.findIndex((i) => i.id === id && i.kind === 'text')
    if (idx < 0) {
      return this.getState()
    }
    const fingerprint = this.hashText(text)
    const next = this.items.filter((item, i) => i === idx || item.fingerprint !== fingerprint)
    const targetIdx = next.findIndex((item) => item.id === id)
    if (targetIdx < 0) {
      return this.getState()
    }
    next[targetIdx] = { ...next[targetIdx], value: text, fingerprint }
    this.items = this.sortAndTrim(next)
    this.scheduleSave()
    const state = this.getState()
    this.onChanged(state)
    return state
  }

  hasItem(id: string): boolean {
    return this.items.some((i) => i.id === id)
  }

  /**
   * Coordinate MarkVault's own clipboard writes with background polling so we never race
   * against Win32's exclusive `OpenClipboard()` mutex during in-app/plugin copy operations.
   */
  async runWithClipboardWriteLock<T>(fn: () => Promise<T>): Promise<T> {
    this.writeLockCount += 1
    this.stopPolling()
    if (this.pollInFlightPromise) {
      await Promise.race([
        this.pollInFlightPromise.catch(() => undefined),
        new Promise<void>((resolve) => setTimeout(resolve, 160))
      ])
    }
    try {
      return await fn()
    } finally {
      this.writeLockCount = Math.max(0, this.writeLockCount - 1)
      const cooldownMs = this.platform === 'win32' ? 380 : 140
      this.nextPollNotBefore = Math.max(this.nextPollNotBefore, Date.now() + cooldownMs)
      if (this.writeLockCount === 0 && !this.stopped && this.monitoring) {
        this.scheduleNextPoll()
      }
    }
  }

  async copyItem(id: string, overrideText?: string): Promise<boolean> {
    const target = this.items.find((i) => i.id === id)
    if (!target) {
      return false
    }
    if (target.kind === 'image') {
      const resolved = await this.resolveCopyablePngBuffer(target)
      if (!resolved || resolved.pngBuf.length === 0) {
        return false
      }
      const { pngBuf, pngFp } = resolved
      return this.runWithClipboardWriteLock(async () => {
        this.suppressFingerprints = new Set([pngFp, target.fingerprint])
        this.suppressUntil = Date.now() + 5000
        const view = new Uint8Array(pngBuf.buffer as ArrayBuffer, pngBuf.byteOffset, pngBuf.byteLength)
        const ok = await writeSystemClipboardItems(
          () => [
            new ClipboardItem({
              'image/png': new Blob([view], { type: 'image/png' })
            })
          ],
          { platform: this.platform }
        )
        if (!ok) {
          this.suppressUntil = 0
          return false
        }
        this.lastFingerprint = pngFp
        this.lastQuickImageSignature = ''
        this.lastTextSnapshot = ''
        this.lastClipboardEmpty = false
        this.promoteUsedItem(id)
        return true
      })
    }
    const hasOverride = typeof overrideText === 'string' && overrideText.length > 0 && overrideText !== target.value
    const value = hasOverride ? overrideText : target.value
    const fp = hasOverride ? this.hashText(value) : target.fingerprint
    return this.runWithClipboardWriteLock(async () => {
      this.suppressFingerprints = new Set([fp, target.fingerprint])
      this.suppressUntil = Date.now() + 5000
      const ok = await writeSystemClipboardText(value, { platform: this.platform })
      if (!ok) {
        this.suppressUntil = 0
        return false
      }
      this.lastTextSnapshot = value
      this.lastFingerprint = fp
      this.lastQuickImageSignature = ''
      this.lastClipboardEmpty = false
      this.promoteUsedItem(id)
      return true
    })
  }

  /**
   * Moves an unpinned entry to the top of the unpinned list (immediately after pinned items)
   * whenever the user copies or pastes it, so recently used entries stay right at hand.
   */
  private promoteUsedItem(id: string): void {
    const idx = this.items.findIndex((i) => i.id === id)
    if (idx < 0) return
    const target = this.items[idx]
    if (target.pinned) return
    let maxUnpinnedSavedAt = 0
    for (const item of this.items) {
      if (!item.pinned && item.savedAt > maxUnpinnedSavedAt) {
        maxUnpinnedSavedAt = item.savedAt
      }
    }
    const nextSavedAt = Math.max(Date.now(), maxUnpinnedSavedAt + 1)
    const next = [...this.items]
    next[idx] = { ...target, savedAt: nextSavedAt }
    this.items = this.sortAndTrim(next)
    this.scheduleSave()
    this.onChanged(this.getState())
  }

  /** Lightweight incremental sync when opening Clipboard History (coalesces concurrent calls). */
  async syncNow(): Promise<BackgroundClipboardEntry | null> {
    if (this.pendingSyncPromise) {
      return this.pendingSyncPromise
    }
    const p = this.pollOnce(false).finally(() => {
      if (this.pendingSyncPromise === p) {
        this.pendingSyncPromise = null
      }
    })
    this.pendingSyncPromise = p
    return p
  }

  /** Wait briefly for an in-flight syncNow() so initial popup state never jumps after open. */
  async awaitPendingSync(timeoutMs = 120): Promise<void> {
    const p = this.pendingSyncPromise
    if (!p) return
    await Promise.race([
      p.catch(() => null),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs))
    ])
  }

  async captureNow(): Promise<BackgroundClipboardEntry | null> {
    return this.pollOnce(true)
  }

  /** Record a PNG/JPEG dataUrl directly (e.g. immediately after MarkVault's own screenshot copy). */
  recordImageDataUrl(dataUrl: string, width?: number, height?: number): BackgroundClipboardEntry | null {
    try {
      if (!dataUrl || !dataUrl.startsWith('data:image/')) {
        return null
      }
      const img = nativeImage.createFromDataURL(dataUrl)
      if (img.isEmpty()) {
        return null
      }
      const encoded = this.encodeImageForHistory(img)
      if (!encoded) {
        return null
      }
      this.lastFingerprint = encoded.fingerprint
      this.lastQuickImageSignature = ''
      this.lastTextSnapshot = ''
      this.lastClipboardEmpty = false
      this.suppressFingerprints = new Set([encoded.fingerprint])
      this.suppressUntil = Date.now() + 2500
      return this.recordEntry({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        kind: 'image',
        value: encoded.thumbnailDataUrl,
        fingerprint: encoded.fingerprint,
        savedAt: Date.now(),
        pinned: false,
        width: width && width > 0 ? width : encoded.width,
        height: height && height > 0 ? height : encoded.height
      })
    } catch {
      return null
    }
  }

  private async resolveCopyablePngBuffer(
    target: BackgroundClipboardEntry
  ): Promise<{ pngBuf: Buffer; pngFp: string } | null> {
    const diskBlob = await this.readFullImageBlobAsync(target.fingerprint)
    if (diskBlob) {
      if (diskBlob.ext === 'png') {
        // Disk PNG blob's content hash is already stored as target.fingerprint -> skip multi-MB SHA-256!
        return { pngBuf: diskBlob.buffer, pngFp: target.fingerprint }
      }
      if (this.lastConvertedPng && this.lastConvertedPng.fingerprint === target.fingerprint) {
        return { pngBuf: this.lastConvertedPng.pngBuf, pngFp: this.lastConvertedPng.pngFp }
      }
      const decoded = nativeImage.createFromBuffer(diskBlob.buffer)
      if (decoded.isEmpty()) return null
      const pngBuf = decoded.toPNG()
      if (pngBuf.length === 0) return null
      const pngFp = hashImageBuffer(pngBuf)
      this.lastConvertedPng = { fingerprint: target.fingerprint, pngBuf, pngFp }
      return { pngBuf, pngFp }
    }
    const pngPrefix = 'data:image/png;base64,'
    if (target.value.startsWith(pngPrefix)) {
      const pngBuf = Buffer.from(target.value.slice(pngPrefix.length), 'base64')
      return pngBuf.length > 0 ? { pngBuf, pngFp: target.fingerprint } : null
    }
    const img = nativeImage.createFromDataURL(target.value)
    if (img.isEmpty()) return null
    const pngBuf = img.toPNG()
    return pngBuf.length > 0 ? { pngBuf, pngFp: hashImageBuffer(pngBuf) } : null
  }

  private resolveBlobPath(fingerprint: string, ext: 'png' | 'jpg'): string | null {
    if (!SAFE_FINGERPRINT_RE.test(fingerprint)) {
      return null
    }
    return path.join(this.blobDir, `${fingerprint}.${ext}`)
  }

  private approxDataUrlChars(byteLength: number, ext: 'png' | 'jpg'): number {
    const prefixLen = ext === 'jpg' ? 'data:image/jpeg;base64,'.length : 'data:image/png;base64,'.length
    return prefixLen + Math.ceil(byteLength / 3) * 4
  }

  private verifyBlobReadableSync(filePath: string, expectedBytes?: number): { ok: boolean; byteLength: number } {
    let fd: number | null = null
    try {
      const stat = fs.statSync(filePath)
      if (!stat.isFile() || stat.size <= 0) {
        return { ok: false, byteLength: 0 }
      }
      if (typeof expectedBytes === 'number' && expectedBytes > 0 && stat.size !== expectedBytes) {
        return { ok: false, byteLength: 0 }
      }
      fd = fs.openSync(filePath, 'r')
      const probe = Buffer.allocUnsafe(Math.min(16, stat.size))
      const bytesRead = fs.readSync(fd, probe, 0, probe.length, 0)
      if (bytesRead <= 0) {
        return { ok: false, byteLength: 0 }
      }
      return { ok: true, byteLength: stat.size }
    } catch {
      return { ok: false, byteLength: 0 }
    } finally {
      if (fd !== null) {
        try {
          fs.closeSync(fd)
        } catch {
          // ignore close error
        }
      }
    }
  }

  private hasReadableDiskBlobSync(
    fingerprint: string
  ): { ext: 'png' | 'jpg'; filePath: string; byteLength: number } | null {
    for (const ext of ['png', 'jpg'] as const) {
      const filePath = this.resolveBlobPath(fingerprint, ext)
      if (!filePath) continue
      const check = this.verifyBlobReadableSync(filePath)
      if (check.ok) {
        this.blobMeta.set(fingerprint, { ext, byteLength: check.byteLength })
        return { ext, filePath, byteLength: check.byteLength }
      }
    }
    return null
  }

  private getEntryRetentionChars(item: BackgroundClipboardEntry): number {
    if (item.kind !== 'image') {
      return item.value.length
    }
    let recorded = this.retentionCharsByFingerprint.get(item.fingerprint) ?? 0
    if (recorded === 0) {
      const meta = this.blobMeta.get(item.fingerprint) ?? this.hasReadableDiskBlobSync(item.fingerprint)
      if (meta) {
        recorded = this.approxDataUrlChars(meta.byteLength, meta.ext)
        this.retentionCharsByFingerprint.set(item.fingerprint, Math.max(recorded, item.value.length))
      }
    }
    return Math.max(item.value.length, recorded)
  }

  private writeFullImageBlobSync(fingerprint: string, ext: 'png' | 'jpg', buffer: Buffer): boolean {
    const filePath = this.resolveBlobPath(fingerprint, ext)
    if (!filePath || buffer.length === 0) {
      return false
    }
    const tmp = `${filePath}.${process.pid}.${++this.tmpSeq}.tmp`
    try {
      fs.mkdirSync(this.blobDir, { recursive: true })
      const existing = this.verifyBlobReadableSync(filePath, buffer.length)
      if (existing.ok) {
        this.blobMeta.set(fingerprint, { ext, byteLength: existing.byteLength })
        this.retentionCharsByFingerprint.set(
          fingerprint,
          Math.max(
            this.retentionCharsByFingerprint.get(fingerprint) ?? 0,
            this.approxDataUrlChars(existing.byteLength, ext)
          )
        )
        return true
      }
      fs.writeFileSync(tmp, buffer)
      fs.renameSync(tmp, filePath)
      const verified = this.verifyBlobReadableSync(filePath, buffer.length)
      if (!verified.ok) {
        return false
      }
      this.blobMeta.set(fingerprint, { ext, byteLength: verified.byteLength })
      this.diskBlobStatsCache = null
      this.retentionCharsByFingerprint.set(
        fingerprint,
        Math.max(
          this.retentionCharsByFingerprint.get(fingerprint) ?? 0,
          this.approxDataUrlChars(verified.byteLength, ext)
        )
      )
      return true
    } catch {
      try {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
      } catch {
        // ignore temp cleanup failure
      }
      return false
    }
  }

  private async readFullImageBlobAsync(
    fingerprint: string
  ): Promise<{ ext: 'png' | 'jpg'; buffer: Buffer } | null> {
    for (const ext of ['png', 'jpg'] as const) {
      const filePath = this.resolveBlobPath(fingerprint, ext)
      if (!filePath) {
        continue
      }
      try {
        const buf = await fs.promises.readFile(filePath)
        if (buf.length > 0) {
          return { ext, buffer: buf }
        }
      } catch {
        // try next extension
      }
    }
    return null
  }

  private pruneOrphanBlobsSync(persistedOnly = false): void {
    try {
      if (!fs.existsSync(this.blobDir)) {
        return
      }
      const protectedFingerprints = new Set<string>(this.lastPersistedImageFingerprints)
      if (!persistedOnly) {
        for (const item of this.items) {
          if (item.kind === 'image') {
            protectedFingerprints.add(item.fingerprint)
          }
        }
      }
      for (const name of fs.readdirSync(this.blobDir)) {
        if (name.endsWith('.tmp')) continue
        const dotIdx = name.lastIndexOf('.')
        const fp = dotIdx > 0 ? name.slice(0, dotIdx) : name
        if (!protectedFingerprints.has(fp)) {
          try {
            fs.unlinkSync(path.join(this.blobDir, name))
            this.blobMeta.delete(fp)
            this.retentionCharsByFingerprint.delete(fp)
            this.diskBlobStatsCache = null
          } catch {
            // ignore unlink race
          }
        }
      }
    } catch {
      // ignore cleanup error
    }
  }

  private async pruneOrphanBlobsAsync(persistedOnly = false): Promise<void> {
    try {
      let names: string[]
      try {
        names = await fs.promises.readdir(this.blobDir)
      } catch {
        return
      }
      const protectedFingerprints = new Set<string>(this.lastPersistedImageFingerprints)
      if (!persistedOnly) {
        for (const item of this.items) {
          if (item.kind === 'image') {
            protectedFingerprints.add(item.fingerprint)
          }
        }
      }
      for (const name of names) {
        if (name.endsWith('.tmp')) continue
        const dotIdx = name.lastIndexOf('.')
        const fp = dotIdx > 0 ? name.slice(0, dotIdx) : name
        if (!protectedFingerprints.has(fp)) {
          try {
            await fs.promises.unlink(path.join(this.blobDir, name))
            this.blobMeta.delete(fp)
            this.retentionCharsByFingerprint.delete(fp)
            this.diskBlobStatsCache = null
          } catch {
            // ignore unlink race
          }
        }
      }
    } catch {
      // ignore cleanup error
    }
  }

  computeNextPollDelayMs(): number {
    const isImageOrEmpty = !this.lastTextSnapshot && (Boolean(this.lastFingerprint) || this.lastClipboardEmpty)
    if (this.platform === 'win32') {
      if (isImageOrEmpty && this.unchangedPollStreak >= 14) {
        return WIN32_DEEP_IDLE_IMAGE_POLL_INTERVAL_MS
      }
      if (isImageOrEmpty && this.unchangedPollStreak >= 4) {
        return WIN32_IMAGE_OR_EMPTY_IDLE_POLL_INTERVAL_MS
      }
      if (this.unchangedPollStreak >= 18) {
        return WIN32_IDLE_POLL_INTERVAL_MS
      }
      if (this.unchangedPollStreak >= 6) {
        return WIN32_WARM_POLL_INTERVAL_MS
      }
      return WIN32_ACTIVE_POLL_INTERVAL_MS
    }
    if (isImageOrEmpty && this.unchangedPollStreak >= 30) {
      return DEEP_IDLE_IMAGE_POLL_INTERVAL_MS
    }
    if (this.unchangedPollStreak >= 45) {
      return IDLE_POLL_INTERVAL_MS
    }
    if (this.unchangedPollStreak >= 15) {
      return WARM_POLL_INTERVAL_MS
    }
    return ACTIVE_POLL_INTERVAL_MS
  }

  private scheduleNextPoll(): void {
    if (this.timer || this.stopped || !this.monitoring || this.writeLockCount > 0) {
      return
    }
    const baseDelay = this.computeNextPollDelayMs()
    const cooldownRemaining = Math.max(0, this.nextPollNotBefore - Date.now())
    const delay = Math.max(baseDelay, cooldownRemaining)
    this.timer = setTimeout(() => {
      this.timer = null
      if (this.stopped || !this.monitoring || this.writeLockCount > 0) {
        return
      }
      if (this.polling) {
        this.scheduleNextPoll()
        return
      }
      this.polling = true
      const p = this.pollOnce(false)
        .then((captured) => {
          if (captured) {
            this.unchangedPollStreak = 0
          } else {
            this.unchangedPollStreak = Math.min(200, this.unchangedPollStreak + 1)
          }
        })
        .finally(() => {
          this.polling = false
          if (this.pollInFlightPromise === p) {
            this.pollInFlightPromise = null
          }
          this.scheduleNextPoll()
        })
      this.pollInFlightPromise = p
    }, delay)
    this.timer.unref?.()
  }

  private startPolling(): void {
    this.unchangedPollStreak = 0
    this.scheduleNextPoll()
  }

  private stopPolling(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }

  private hashText(text: string): string {
    return createHash('sha256').update('t:').update(text).digest('hex')
  }

  private isSuppressed(fp: string): boolean {
    return Date.now() < this.suppressUntil && this.suppressFingerprints.has(fp)
  }

  private async hasClipboardImage(): Promise<boolean> {
    return hasSystemClipboardImage()
  }

  private async readClipboardImage(
    skipFingerprint?: string,
    skipQuickSignature?: string,
    preloadedItems?: Electron.ClipboardItem[]
  ) {
    return readSystemClipboardImage(skipFingerprint, skipQuickSignature, preloadedItems)
  }

  private buildThumbnailDataUrl(img: Electron.NativeImage, format: 'png' | 'jpg'): string {
    const size = img.getSize()
    let thumbImg = img
    if (Math.max(size.width, size.height) > THUMBNAIL_MAX_EDGE) {
      const scale = THUMBNAIL_MAX_EDGE / Math.max(size.width, size.height)
      thumbImg = img.resize({
        width: Math.max(1, Math.round(size.width * scale)),
        height: Math.max(1, Math.round(size.height * scale))
      })
    }
    if (format === 'jpg') {
      return `data:image/jpeg;base64,${thumbImg.toJPEG(84).toString('base64')}`
    }
    const thumbPng = thumbImg.toPNG()
    if (thumbPng.length > 64_000) {
      const thumbJpg = thumbImg.toJPEG(84)
      if (thumbJpg.length > 0 && thumbJpg.length < thumbPng.length) {
        return `data:image/jpeg;base64,${thumbJpg.toString('base64')}`
      }
    }
    return `data:image/png;base64,${thumbPng.toString('base64')}`
  }

  private encodeImageForHistory(
    sourceImg: Electron.NativeImage
  ): { thumbnailDataUrl: string; fingerprint: string; width: number; height: number } | null {
    const origSize = sourceImg.getSize()
    if (origSize.width <= 0 || origSize.height <= 0) {
      return null
    }
    let img = sourceImg
    const maxEdge = 1600
    if (Math.max(origSize.width, origSize.height) > maxEdge) {
      const scale = maxEdge / Math.max(origSize.width, origSize.height)
      img = img.resize({
        width: Math.max(1, Math.round(origSize.width * scale)),
        height: Math.max(1, Math.round(origSize.height * scale))
      })
    }
    let png = img.toPNG()
    if (png.length > MAX_IMAGE_BYTES) {
      const s = img.getSize()
      const scale = Math.min(1, 1100 / Math.max(s.width, s.height))
      img = img.resize({
        width: Math.max(1, Math.round(s.width * scale)),
        height: Math.max(1, Math.round(s.height * scale))
      })
      png = img.toPNG()
    }
    if (png.length <= MAX_IMAGE_BYTES) {
      const fingerprint = hashImageBuffer(png)
      const originalChars = this.approxDataUrlChars(png.length, 'png')
      this.retentionCharsByFingerprint.set(
        fingerprint,
        Math.max(this.retentionCharsByFingerprint.get(fingerprint) ?? 0, originalChars)
      )
      const persistedToDisk = this.writeFullImageBlobSync(fingerprint, 'png', png)
      return {
        thumbnailDataUrl: persistedToDisk
          ? this.buildThumbnailDataUrl(img, 'png')
          : `data:image/png;base64,${png.toString('base64')}`,
        fingerprint,
        width: origSize.width,
        height: origSize.height
      }
    }
    // Retina high-detail photos/screenshots: fall back to crisp JPEG so images are NEVER silently dropped
    const jpg = img.toJPEG(88)
    if (jpg.length > MAX_IMAGE_BYTES) {
      return null
    }
    const fingerprint = hashImageBuffer(jpg)
    const originalChars = this.approxDataUrlChars(jpg.length, 'jpg')
    this.retentionCharsByFingerprint.set(
      fingerprint,
      Math.max(this.retentionCharsByFingerprint.get(fingerprint) ?? 0, originalChars)
    )
    const persistedToDisk = this.writeFullImageBlobSync(fingerprint, 'jpg', jpg)
    return {
      thumbnailDataUrl: persistedToDisk
        ? this.buildThumbnailDataUrl(img, 'jpg')
        : `data:image/jpeg;base64,${jpg.toString('base64')}`,
      fingerprint,
      width: origSize.width,
      height: origSize.height
    }
  }

  /**
   * Fast synchronous heuristic (0 clipboard calls) for obviously rich/tabular text copies
   * vs image filename/URL placeholders.
   */
  private isObviouslyRichText(text: string): boolean {
    const trimmed = text.trim()
    if (!trimmed || IMAGE_FILENAME_OR_URL_RE.test(trimmed)) {
      return false
    }
    return /\t/.test(trimmed) || trimmed.includes('\n') || trimmed.length > 200
  }

  /**
   * Decide whether a clipboard containing both text and image is actually a rich-document / Excel
   * text copy (which attaches a preview TIFF/PNG) vs an actual image copy (which attaches filename/URL).
   * Reuses pre-fetched formats or ClipboardItems whenever available to avoid extra Win32 OpenClipboard() locks.
   */
  private async shouldPreferTextOverImage(
    text: string,
    fastFormats?: readonly string[] | null,
    preloadedItems?: readonly Electron.ClipboardItem[] | null
  ): Promise<boolean> {
    const trimmed = text.trim()
    if (!trimmed) {
      return false
    }
    if (IMAGE_FILENAME_OR_URL_RE.test(trimmed)) {
      return false
    }
    if (this.isObviouslyRichText(trimmed)) {
      return true
    }
    if (fastFormats !== undefined && fastFormats !== null) {
      return fastFormats.includes('text/rtf')
    }
    if (preloadedItems !== undefined && preloadedItems !== null) {
      return clipboardItemsHaveMime(preloadedItems, 'text/rtf')
    }
    try {
      if (await clipboard.has('text/rtf')) {
        return true
      }
    } catch {
      // ignore
    }
    return false
  }

  private async readClipboardItemsOnce(): Promise<Electron.ClipboardItem[] | null> {
    if (typeof clipboard.read !== 'function') {
      return null
    }
    try {
      return await clipboard.read()
    } catch {
      return null
    }
  }

  private async seedInitialFingerprint(): Promise<void> {
    try {
      const fastFormats = getAvailableClipboardFormatsFast()
      const text = await clipboard.readText()
      const obviouslyRich = this.isObviouslyRichText(text)
      let preloadedItems: Electron.ClipboardItem[] | null = null
      if (!obviouslyRich && fastFormats === null) {
        preloadedItems = await this.readClipboardItemsOnce()
      }
      const hasImage =
        fastFormats !== null
          ? formatsMayCarryClipboardImage(fastFormats)
          : preloadedItems !== null
            ? clipboardItemsMayCarryImage(preloadedItems)
            : await this.hasClipboardImage()
      const preferText =
        obviouslyRich || (await this.shouldPreferTextOverImage(text, fastFormats, preloadedItems))
      const shouldCheckImage =
        (hasImage || !text || IMAGE_FILENAME_OR_URL_RE.test(text.trim())) && !preferText
      if (shouldCheckImage) {
        const imageResult = await this.readClipboardImage(undefined, undefined, preloadedItems ?? undefined)
        if (imageResult.status === 'image') {
          this.lastFingerprint = imageResult.rawFp
          this.lastQuickImageSignature = imageResult.quickSignature ?? ''
          this.lastTextSnapshot = ''
          this.lastClipboardEmpty = false
          return
        }
      }
      if (text) {
        this.lastQuickImageSignature = ''
        this.lastClipboardEmpty = false
        if (text.length <= MAX_TEXT_CHARS) {
          this.lastTextSnapshot = text
          this.lastFingerprint = this.hashText(text)
        } else {
          this.lastTextSnapshot = `oversized:${text.length}:${text.slice(0, 64)}`
        }
      } else {
        this.lastClipboardEmpty = true
      }
    } catch {
      // ignore
    }
  }

  private async pollOnce(force: boolean): Promise<BackgroundClipboardEntry | null> {
    if (!force && this.writeLockCount > 0) {
      return null
    }
    try {
      const fastFormats = getAvailableClipboardFormatsFast()
      if (!force && fastFormats !== null && fastFormats.length === 0) {
        this.lastClipboardEmpty = true
        return null
      }
      const text = await clipboard.readText()
      // Zero-cost fast path: unchanged non-image plain text avoids native pasteboard image probes
      if (!force && text && text === this.lastTextSnapshot && !IMAGE_FILENAME_OR_URL_RE.test(text.trim())) {
        this.lastClipboardEmpty = false
        return null
      }

      // Single-read optimization: inspect `text/rtf` + image MIME types + image blobs from ONE
      // `clipboard.read()` call instead of 3 separate Win32 OpenClipboard() locks per tick!
      const obviouslyRich = this.isObviouslyRichText(text)
      let preloadedItems: Electron.ClipboardItem[] | null = null
      if (!obviouslyRich && fastFormats === null) {
        preloadedItems = await this.readClipboardItemsOnce()
        if (!force && !text && preloadedItems !== null && preloadedItems.length === 0) {
          this.lastClipboardEmpty = true
          return null
        }
      }

      const preferText =
        obviouslyRich || (await this.shouldPreferTextOverImage(text, fastFormats, preloadedItems))
      let shouldCheckImage = false
      if (!preferText) {
        if (fastFormats !== null) {
          shouldCheckImage = formatsMayCarryClipboardImage(fastFormats) || force
        } else if (preloadedItems !== null) {
          shouldCheckImage = clipboardItemsMayCarryImage(preloadedItems)
        } else if (force || !text || IMAGE_FILENAME_OR_URL_RE.test(text.trim())) {
          shouldCheckImage = true
        } else {
          shouldCheckImage = await this.hasClipboardImage()
        }
      }

      // Check image FIRST whenever clipboard carries an image (and isn't an Excel/Word rich-text copy),
      // because macOS/Chrome/WeChat/Finder frequently put a filename or URL in text/plain alongside the image!
      if (shouldCheckImage) {
        const imageResult = await this.readClipboardImage(
          force ? undefined : this.lastFingerprint,
          force ? undefined : this.lastQuickImageSignature || undefined,
          preloadedItems ?? undefined
        )
        if (imageResult.status === 'unchanged') {
          this.lastClipboardEmpty = false
          if (imageResult.quickSignature) {
            this.lastQuickImageSignature = imageResult.quickSignature
          }
          return null
        }
        if (imageResult.status === 'image') {
          const { rawFp, img, quickSignature } = imageResult
          this.lastQuickImageSignature = quickSignature ?? ''
          this.lastClipboardEmpty = false
          if (!force && this.isSuppressed(rawFp)) {
            this.lastFingerprint = rawFp
            this.lastTextSnapshot = ''
            return null
          }
          const encoded = this.encodeImageForHistory(img)
          if (encoded) {
            this.lastFingerprint = rawFp
            this.lastTextSnapshot = ''
            if (!force && this.isSuppressed(encoded.fingerprint)) {
              return null
            }
            return this.recordEntry({
              id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
              kind: 'image',
              value: encoded.thumbnailDataUrl,
              fingerprint: encoded.fingerprint,
              savedAt: Date.now(),
              pinned: false,
              width: encoded.width,
              height: encoded.height
            })
          }
        }
      }

      // Text path
      if (text) {
        this.lastQuickImageSignature = ''
        this.lastClipboardEmpty = false
        if (text.length > MAX_TEXT_CHARS) {
          this.lastTextSnapshot = `oversized:${text.length}:${text.slice(0, 64)}`
          return null
        }
        if (!force && text === this.lastTextSnapshot) {
          return null
        }
        const fp = this.hashText(text)
        if (!force && fp === this.lastFingerprint) {
          this.lastTextSnapshot = text
          return null
        }
        this.lastTextSnapshot = text
        this.lastFingerprint = fp
        if (!force && this.isSuppressed(fp)) {
          return null
        }
        return this.recordEntry({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          kind: 'text',
          value: text,
          fingerprint: fp,
          savedAt: Date.now(),
          pinned: false
        })
      }
      this.lastClipboardEmpty = true
    } catch {
      // ignore clipboard busy/locked errors on OS
    }
    return null
  }

  private recordEntry(entry: BackgroundClipboardEntry): BackgroundClipboardEntry {
    const existing = this.items.find((i) => i.fingerprint === entry.fingerprint)
    const merged: BackgroundClipboardEntry = existing
      ? { ...existing, savedAt: Date.now() }
      : entry
    const next = [merged, ...this.items.filter((i) => i.fingerprint !== entry.fingerprint)]
    this.items = this.sortAndTrim(next)
    this.scheduleSave()
    this.onChanged(this.getState())
    return merged
  }

  private sortAndTrim(entries: BackgroundClipboardEntry[]): BackgroundClipboardEntry[] {
    const ordered = [
      ...entries.filter((i) => i.pinned).sort((a, b) => b.savedAt - a.savedAt),
      ...entries.filter((i) => !i.pinned).sort((a, b) => b.savedAt - a.savedAt)
    ]
    const kept: BackgroundClipboardEntry[] = []
    let chars = 0
    for (const item of ordered) {
      if (kept.length >= this.maxItems) {
        break
      }
      const itemChars = this.getEntryRetentionChars(item)
      if (chars + itemChars > this.maxTotalChars && !item.pinned) {
        continue
      }
      chars += itemChars
      kept.push(item)
    }
    return kept
  }

  private offloadInlineImageToDisk(item: BackgroundClipboardEntry): BackgroundClipboardEntry {
    if (item.kind !== 'image' || item.value.length < LEGACY_INLINE_IMAGE_MIGRATE_CHARS) {
      return item
    }
    // If a verified full-resolution disk blob already exists for this fingerprint,
    // `item.value` is already a thumbnail (never overwrite/duplicate disk blobs from a thumbnail).
    if (this.hasReadableDiskBlobSync(item.fingerprint)) {
      return item
    }
    try {
      const isJpeg = item.value.startsWith('data:image/jpeg;base64,')
      const commaIdx = item.value.indexOf(',')
      if (commaIdx < 0) {
        return item
      }
      const rawBuf = Buffer.from(item.value.slice(commaIdx + 1), 'base64')
      if (rawBuf.length === 0) {
        return item
      }
      const ext = isJpeg ? 'jpg' : 'png'
      // Keep original record size accounted even after shrinking inline dataUrl to thumbnail
      this.retentionCharsByFingerprint.set(
        item.fingerprint,
        Math.max(
          this.retentionCharsByFingerprint.get(item.fingerprint) ?? 0,
          item.value.length,
          this.approxDataUrlChars(rawBuf.length, ext)
        )
      )
      // Must verify write + rename + readable before evicting sole inline copy
      if (!this.writeFullImageBlobSync(item.fingerprint, ext, rawBuf)) {
        return item
      }
      if (!this.hasReadableDiskBlobSync(item.fingerprint)) {
        return item
      }
      const img = nativeImage.createFromBuffer(rawBuf)
      if (img.isEmpty()) {
        return item
      }
      const thumb = this.buildThumbnailDataUrl(img, ext)
      if (!thumb || thumb.length >= item.value.length) {
        return item
      }
      return {
        ...item,
        value: thumb
      }
    } catch {
      return item
    }
  }

  private migrateLegacyInlineImageEntry(item: BackgroundClipboardEntry): BackgroundClipboardEntry {
    return this.offloadInlineImageToDisk(item)
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.filePath)) {
        return
      }
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<PersistedClipboardFile>
      if (typeof raw.monitoring === 'boolean') {
        this.monitoring = raw.monitoring
      }
      if (Array.isArray(raw.items)) {
        let migratedAny = false
        const parsedValid = raw.items.filter(
          (i): i is BackgroundClipboardEntry =>
            Boolean(i) &&
            typeof i.id === 'string' &&
            (i.kind === 'text' || i.kind === 'image') &&
            typeof i.value === 'string' &&
            typeof i.fingerprint === 'string' &&
            typeof i.savedAt === 'number' &&
            typeof i.pinned === 'boolean'
        )
        this.lastPersistedImageFingerprints = new Set(
          parsedValid.filter((i) => i.kind === 'image').map((i) => i.fingerprint)
        )
        const validItems = parsedValid.map((item) => {
          const migrated = this.migrateLegacyInlineImageEntry(item)
          if (migrated !== item) {
            migratedAny = true
          }
          return migrated
        })
        this.items = this.sortAndTrim(validItems)
        if (migratedAny) {
          this.scheduleSave()
        }
      }
    } catch {
      // ignore corrupted file
    }
  }

  private scheduleSave(): void {
    this.dirty = true
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
    }
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      if (this.stopped) return
      void this.flushAsyncSave()
    }, 600)
    this.saveTimer.unref?.()
  }

  private buildPersistedPayload(): { payload: PersistedClipboardFile; persisted: BackgroundClipboardEntry[] } {
    const persisted: BackgroundClipboardEntry[] = []
    let chars = 0
    let unpinnedImages = 0
    for (const item of this.items) {
      const itemChars = this.getEntryRetentionChars(item)
      if (item.kind === 'image' && !item.pinned) {
        if (unpinnedImages >= MAX_PERSIST_UNPINNED_IMAGES) {
          continue
        }
        if (chars + itemChars > MAX_PERSIST_CHARS) {
          continue
        }
        unpinnedImages++
      }
      chars += itemChars
      persisted.push(item)
    }
    return {
      persisted,
      payload: {
        version: 1,
        monitoring: this.monitoring,
        items: persisted
      }
    }
  }

  private async flushAsyncSave(): Promise<void> {
    if (this.saveInFlight) {
      this.savePendingAgain = true
      return
    }
    this.saveInFlight = true
    try {
      const ok = await this.saveToDiskAsync()
      if (ok && !this.stopped) {
        await this.pruneOrphanBlobsAsync()
      }
    } finally {
      this.saveInFlight = false
      if (this.savePendingAgain && !this.stopped && this.dirty) {
        this.savePendingAgain = false
        void this.flushAsyncSave()
      }
    }
  }

  private async saveToDiskAsync(): Promise<boolean> {
    const tmp = `${this.filePath}.${process.pid}.${++this.tmpSeq}.tmp`
    try {
      const { payload, persisted } = this.buildPersistedPayload()
      await fs.promises.mkdir(path.dirname(this.filePath), { recursive: true })
      await fs.promises.writeFile(tmp, JSON.stringify(payload), 'utf8')
      await fs.promises.rename(tmp, this.filePath)
      this.lastPersistedImageFingerprints = new Set(
        persisted.filter((i) => i.kind === 'image').map((i) => i.fingerprint)
      )
      this.dirty = false
      return true
    } catch {
      try {
        await fs.promises.unlink(tmp)
      } catch {
        // ignore temp cleanup failure
      }
      return false
    }
  }

  private saveToDiskSync(): boolean {
    const tmp = `${this.filePath}.${process.pid}.${++this.tmpSeq}.tmp`
    try {
      const { payload, persisted } = this.buildPersistedPayload()
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
      fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8')
      fs.renameSync(tmp, this.filePath)
      this.lastPersistedImageFingerprints = new Set(
        persisted.filter((i) => i.kind === 'image').map((i) => i.fingerprint)
      )
      this.dirty = false
      return true
    } catch {
      try {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
      } catch {
        // ignore temp cleanup failure
      }
      return false
    }
  }
}
