import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { clipboard, ClipboardItem, nativeImage } from 'electron'
import type { BackgroundClipboardEntry, BackgroundClipboardState } from '../../shared/workbenchTypes'
import {
  formatsMayCarryClipboardImage,
  getAvailableClipboardFormatsFast,
  hasSystemClipboardImage,
  hashImageBuffer,
  readSystemClipboardImage
} from './clipboardImageIO'

export type { BackgroundClipboardEntry, BackgroundClipboardState } from '../../shared/workbenchTypes'

const DEFAULT_MAX_ITEMS = 80
const DEFAULT_MAX_TOTAL_CHARS = 4_800_000
const MAX_PERSIST_CHARS = 3_600_000
const MAX_PERSIST_UNPINNED_IMAGES = 10
const MAX_TEXT_CHARS = 250_000
const MAX_IMAGE_BYTES = 2_500_000
const ACTIVE_POLL_INTERVAL_MS = 350
const WARM_POLL_INTERVAL_MS = 700
const IDLE_POLL_INTERVAL_MS = 1_200

const IMAGE_FILENAME_OR_URL_RE =
  /^(?:https?:\/\/\S+|file:\/\/\S+|[^\r\n]{1,240}\.(?:png|jpe?g|gif|webp|bmp|tiff?|heic|svg))$/i

interface PersistedClipboardFile {
  version: 1
  monitoring: boolean
  items: BackgroundClipboardEntry[]
}

export class ClipboardHistoryService {
  private readonly filePath: string
  private readonly onChanged: (state: BackgroundClipboardState) => void
  private monitoring = true
  private items: BackgroundClipboardEntry[] = []
  private maxItems = DEFAULT_MAX_ITEMS
  private maxTotalChars = DEFAULT_MAX_TOTAL_CHARS
  private softKeepUnpinnedImages = 3
  private timer: NodeJS.Timeout | null = null
  private unchangedPollStreak = 0
  private lastTextSnapshot = ''
  private lastFingerprint = ''
  private suppressFingerprints = new Set<string>()
  private suppressUntil = 0
  private saveTimer: NodeJS.Timeout | null = null
  private polling = false
  private stopped = false

  constructor(userDataDir: string, onChanged: (state: BackgroundClipboardState) => void) {
    this.filePath = path.join(userDataDir, 'clipboard-history.json')
    this.onChanged = onChanged
    this.loadFromDisk()
  }

  start(): void {
    this.stopped = false
    void this.seedInitialFingerprint().finally(() => {
      if (!this.stopped && this.monitoring) this.startPolling()
    })
  }

  stop(): void {
    this.stopped = true
    this.stopPolling()
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
      this.saveToDiskSync()
    }
  }

  getState(): BackgroundClipboardState {
    return {
      monitoring: this.monitoring,
      items: this.items
    }
  }

  /** Dynamically adjust memory budget according to active MemoryPolicy (eco / balanced / performance). */
  setMemoryBudget(maxItems: number, maxTotalChars: number, softKeepImages: number): void {
    this.maxItems = Math.max(16, Math.min(200, Math.round(maxItems)))
    this.maxTotalChars = Math.max(800_000, Math.round(maxTotalChars))
    this.softKeepUnpinnedImages = Math.max(0, Math.min(20, Math.round(softKeepImages)))
    const trimmed = this.sortAndTrim(this.items)
    if (trimmed.length !== this.items.length) {
      this.items = trimmed
      this.scheduleSave()
      this.onChanged(this.getState())
    }
  }

  /**
   * Reclaim in-memory unpinned base64 image buffers under memory pressure while keeping
   * all pinned items and text entries intact. Returns approximate freed bytes.
   */
  trimForMemoryPressure(mode: 'gentle' | 'deep'): number {
    const keepUnpinnedImages = mode === 'deep' ? 0 : this.softKeepUnpinnedImages
    let seenUnpinnedImages = 0
    let freedChars = 0
    const next: BackgroundClipboardEntry[] = []
    for (const item of this.items) {
      if (item.kind === 'image' && !item.pinned) {
        if (seenUnpinnedImages >= keepUnpinnedImages) {
          freedChars += item.value.length
          continue
        }
        seenUnpinnedImages += 1
      }
      next.push(item)
    }
    if (
      this.lastTextSnapshot.length > 4096 &&
      !next.some((item) => item.kind === 'text' && item.value === this.lastTextSnapshot)
    ) {
      this.lastTextSnapshot = ''
    }
    if (freedChars > 0) {
      this.items = next
      this.scheduleSave()
      this.onChanged(this.getState())
    }
    return freedChars
  }

  setMonitoring(enabled: boolean): BackgroundClipboardState {
    if (this.monitoring === enabled) return this.getState()
    this.monitoring = enabled
    if (enabled) {
      void this.seedInitialFingerprint().finally(() => {
        if (!this.stopped && this.monitoring) this.startPolling()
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
    if (idx < 0) return this.getState()
    const next = [...this.items]
    next[idx] = { ...next[idx], pinned: !next[idx].pinned }
    this.items = this.sortAndTrim(next)
    this.scheduleSave()
    const state = this.getState()
    this.onChanged(state)
    return state
  }

  deleteItem(id: string): BackgroundClipboardState {
    const next = this.items.filter((i) => i.id !== id)
    if (next.length === this.items.length) return this.getState()
    this.items = next
    this.scheduleSave()
    const state = this.getState()
    this.onChanged(state)
    return state
  }

  clearUnpinned(): BackgroundClipboardState {
    this.items = this.items.filter((i) => i.pinned)
    this.scheduleSave()
    const state = this.getState()
    this.onChanged(state)
    return state
  }

  updateText(id: string, text: string): BackgroundClipboardState {
    if (!text || text.length > MAX_TEXT_CHARS) return this.getState()
    const idx = this.items.findIndex((i) => i.id === id && i.kind === 'text')
    if (idx < 0) return this.getState()
    const fingerprint = this.hashText(text)
    const next = this.items.filter((item, i) => i === idx || item.fingerprint !== fingerprint)
    const targetIdx = next.findIndex((item) => item.id === id)
    if (targetIdx < 0) return this.getState()
    next[targetIdx] = { ...next[targetIdx], value: text, fingerprint }
    this.items = this.sortAndTrim(next)
    this.scheduleSave()
    const state = this.getState()
    this.onChanged(state)
    return state
  }

  async copyItem(id: string, overrideText?: string): Promise<boolean> {
    const target = this.items.find((i) => i.id === id)
    if (!target) return false
    if (target.kind === 'image') {
      let pngBuf: Buffer
      const pngPrefix = 'data:image/png;base64,'
      if (target.value.startsWith(pngPrefix)) {
        // Fast path: already stored as PNG — avoid redundant decode + PNG re-encode (~80-150ms savings)
        pngBuf = Buffer.from(target.value.slice(pngPrefix.length), 'base64')
        if (pngBuf.length === 0) return false
      } else {
        const img = nativeImage.createFromDataURL(target.value)
        if (img.isEmpty()) return false
        pngBuf = img.toPNG()
      }
      const pngFp = hashImageBuffer(pngBuf)
      this.suppressFingerprints = new Set([pngFp, target.fingerprint])
      this.suppressUntil = Date.now() + 5000
      this.lastFingerprint = pngFp
      this.lastTextSnapshot = ''
      await clipboard.write([
        new ClipboardItem({
          'image/png': new Blob([new Uint8Array(pngBuf)], { type: 'image/png' })
        })
      ])
    } else {
      const value = typeof overrideText === 'string' && overrideText.length > 0 ? overrideText : target.value
      const fp = this.hashText(value)
      this.suppressFingerprints = new Set([fp, target.fingerprint])
      this.suppressUntil = Date.now() + 5000
      this.lastTextSnapshot = value
      this.lastFingerprint = fp
      await clipboard.writeText(value)
    }
    return true
  }

  async captureNow(): Promise<BackgroundClipboardEntry | null> {
    return this.pollOnce(true)
  }

  /** Record a PNG/JPEG dataUrl directly (e.g. immediately after MarkVault's own screenshot copy). */
  recordImageDataUrl(dataUrl: string, width?: number, height?: number): BackgroundClipboardEntry | null {
    try {
      if (!dataUrl || !dataUrl.startsWith('data:image/')) return null
      const img = nativeImage.createFromDataURL(dataUrl)
      if (img.isEmpty()) return null
      const encoded = this.encodeImageForHistory(img)
      if (!encoded) return null
      this.lastFingerprint = encoded.fingerprint
      this.lastTextSnapshot = ''
      this.suppressFingerprints = new Set([encoded.fingerprint])
      this.suppressUntil = Date.now() + 2500
      return this.recordEntry({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        kind: 'image',
        value: encoded.dataUrl,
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

  private computeNextPollDelayMs(): number {
    if (this.unchangedPollStreak >= 45) {
      return IDLE_POLL_INTERVAL_MS
    }
    if (this.unchangedPollStreak >= 15) {
      return WARM_POLL_INTERVAL_MS
    }
    return ACTIVE_POLL_INTERVAL_MS
  }

  private scheduleNextPoll(): void {
    if (this.timer || this.stopped || !this.monitoring) {
      return
    }
    const delay = this.computeNextPollDelayMs()
    this.timer = setTimeout(() => {
      this.timer = null
      if (this.stopped || !this.monitoring) {
        return
      }
      if (this.polling) {
        this.scheduleNextPoll()
        return
      }
      this.polling = true
      void this.pollOnce(false)
        .then((captured) => {
          if (captured) {
            this.unchangedPollStreak = 0
          } else {
            this.unchangedPollStreak = Math.min(200, this.unchangedPollStreak + 1)
          }
        })
        .finally(() => {
          this.polling = false
          this.scheduleNextPoll()
        })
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

  private async readClipboardImage(skipFingerprint?: string) {
    return readSystemClipboardImage(skipFingerprint)
  }

  private encodeImageForHistory(
    sourceImg: Electron.NativeImage
  ): { dataUrl: string; fingerprint: string; width: number; height: number } | null {
    const origSize = sourceImg.getSize()
    if (origSize.width <= 0 || origSize.height <= 0) return null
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
      return {
        dataUrl: `data:image/png;base64,${png.toString('base64')}`,
        fingerprint: hashImageBuffer(png),
        width: origSize.width,
        height: origSize.height
      }
    }
    // Retina high-detail photos/screenshots: fall back to crisp JPEG so images are NEVER silently dropped
    const jpg = img.toJPEG(88)
    if (jpg.length > MAX_IMAGE_BYTES) return null
    return {
      dataUrl: `data:image/jpeg;base64,${jpg.toString('base64')}`,
      fingerprint: hashImageBuffer(jpg),
      width: origSize.width,
      height: origSize.height
    }
  }

  /**
   * Decide whether a clipboard containing both text and image is actually a rich-document / Excel
   * text copy (which attaches a preview TIFF/PNG) vs an actual image copy (which attaches filename/URL).
   */
  private async shouldPreferTextOverImage(text: string): Promise<boolean> {
    const trimmed = text.trim()
    if (!trimmed) return false
    if (IMAGE_FILENAME_OR_URL_RE.test(trimmed)) return false
    if (/\t/.test(trimmed) || trimmed.includes('\n') || trimmed.length > 200) return true
    try {
      if (await clipboard.has('text/rtf')) return true
    } catch {
      // ignore
    }
    return false
  }

  private async seedInitialFingerprint(): Promise<void> {
    try {
      const hasImage = await this.hasClipboardImage()
      const text = await clipboard.readText()
      const shouldCheckImage =
        (hasImage || !text || IMAGE_FILENAME_OR_URL_RE.test(text.trim())) &&
        !(await this.shouldPreferTextOverImage(text))
      if (shouldCheckImage) {
        const imageResult = await this.readClipboardImage()
        if (imageResult.status === 'image') {
          this.lastFingerprint = imageResult.rawFp
          this.lastTextSnapshot = ''
          return
        }
      }
      if (text) {
        if (text.length <= MAX_TEXT_CHARS) {
          this.lastTextSnapshot = text
          this.lastFingerprint = this.hashText(text)
        } else {
          this.lastTextSnapshot = `oversized:${text.length}:${text.slice(0, 64)}`
        }
      }
    } catch {
      // ignore
    }
  }

  private async pollOnce(force: boolean): Promise<BackgroundClipboardEntry | null> {
    try {
      const fastFormats = getAvailableClipboardFormatsFast()
      if (!force && fastFormats !== null && fastFormats.length === 0) {
        return null
      }
      const text = await clipboard.readText()
      // Zero-cost fast path: unchanged non-image plain text avoids native pasteboard image probes
      if (!force && text && text === this.lastTextSnapshot && !IMAGE_FILENAME_OR_URL_RE.test(text.trim())) {
        return null
      }
      const preferText = await this.shouldPreferTextOverImage(text)
      let shouldCheckImage = false
      if (!preferText) {
        if (force || !text || IMAGE_FILENAME_OR_URL_RE.test(text.trim())) {
          shouldCheckImage = fastFormats !== null ? formatsMayCarryClipboardImage(fastFormats) || force : true
        } else {
          shouldCheckImage =
            fastFormats !== null ? formatsMayCarryClipboardImage(fastFormats) : await this.hasClipboardImage()
        }
      }

      // Check image FIRST whenever clipboard carries an image (and isn't an Excel/Word rich-text copy),
      // because macOS/Chrome/WeChat/Finder frequently put a filename or URL in text/plain alongside the image!
      if (shouldCheckImage) {
        const imageResult = await this.readClipboardImage(force ? undefined : this.lastFingerprint)
        if (imageResult.status === 'unchanged') {
          return null
        }
        if (imageResult.status === 'image') {
          const { rawFp, img } = imageResult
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
              value: encoded.dataUrl,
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
      if (chars + item.value.length > this.maxTotalChars && !item.pinned) {
        continue
      }
      chars += item.value.length
      kept.push(item)
    }
    return kept
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.filePath)) return
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<PersistedClipboardFile>
      if (typeof raw.monitoring === 'boolean') this.monitoring = raw.monitoring
      if (Array.isArray(raw.items)) {
        this.items = this.sortAndTrim(
          raw.items.filter(
            (i): i is BackgroundClipboardEntry =>
              Boolean(i) &&
              typeof i.id === 'string' &&
              (i.kind === 'text' || i.kind === 'image') &&
              typeof i.value === 'string' &&
              typeof i.fingerprint === 'string' &&
              typeof i.savedAt === 'number' &&
              typeof i.pinned === 'boolean'
          )
        )
      }
    } catch {
      // ignore corrupted file
    }
  }

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      this.saveToDiskSync()
    }, 600)
  }

  private saveToDiskSync(): void {
    try {
      // Persist all text items, all pinned items, and up to 12 most recent unpinned images within byte budget
      const persisted: BackgroundClipboardEntry[] = []
      let chars = 0
      let unpinnedImages = 0
      for (const item of this.items) {
        if (item.kind === 'image' && !item.pinned) {
          if (unpinnedImages >= MAX_PERSIST_UNPINNED_IMAGES) continue
          if (chars + item.value.length > MAX_PERSIST_CHARS) continue
          unpinnedImages++
        }
        chars += item.value.length
        persisted.push(item)
      }
      const payload: PersistedClipboardFile = {
        version: 1,
        monitoring: this.monitoring,
        items: persisted
      }
      const tmp = `${this.filePath}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8')
      fs.renameSync(tmp, this.filePath)
    } catch {
      // ignore disk write errors
    }
  }
}
