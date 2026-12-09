import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { clipboard, ClipboardItem, nativeImage } from 'electron'

export interface BackgroundClipboardEntry {
  id: string
  kind: 'text' | 'image'
  value: string
  fingerprint: string
  savedAt: number
  pinned: boolean
  width?: number
  height?: number
}

export interface BackgroundClipboardState {
  monitoring: boolean
  items: BackgroundClipboardEntry[]
}

const MAX_ITEMS = 80
const MAX_TOTAL_CHARS = 3_500_000
const MAX_TEXT_CHARS = 250_000
const MAX_IMAGE_BYTES = 1_200_000
const POLL_INTERVAL_MS = 900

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
  private timer: NodeJS.Timeout | null = null
  private lastTextSnapshot = ''
  private lastFingerprint = ''
  private suppressFingerprint = ''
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
      const img = nativeImage.createFromDataURL(target.value)
      if (img.isEmpty()) return false
      const pngBuf = img.toPNG()
      const pngFp = this.hashBuffer(pngBuf)
      this.suppressFingerprint = pngFp
      this.suppressUntil = Date.now() + 3000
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
      this.suppressFingerprint = fp
      this.suppressUntil = Date.now() + 3000
      this.lastTextSnapshot = value
      this.lastFingerprint = fp
      await clipboard.writeText(value)
    }
    return true
  }

  async captureNow(): Promise<BackgroundClipboardEntry | null> {
    return this.pollOnce(true)
  }

  private startPolling(): void {
    if (this.timer) return
    this.timer = setInterval(() => {
      if (this.polling || !this.monitoring) return
      this.polling = true
      void this.pollOnce(false).finally(() => {
        this.polling = false
      })
    }, POLL_INTERVAL_MS)
  }

  private stopPolling(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  private hashText(text: string): string {
    return createHash('sha256').update('t:').update(text).digest('hex')
  }

  private hashBuffer(buf: Buffer): string {
    return createHash('sha256').update('i:').update(buf).digest('hex')
  }

  private async seedInitialFingerprint(): Promise<void> {
    try {
      const text = await clipboard.readText()
      if (text) {
        if (text.length <= MAX_TEXT_CHARS) {
          this.lastTextSnapshot = text
          this.lastFingerprint = this.hashText(text)
        } else {
          this.lastTextSnapshot = `oversized:${text.length}:${text.slice(0, 64)}`
        }
        return
      }
      for (const item of await clipboard.read()) {
        const type =
          item.types.find((value) => value === 'image/png') ??
          item.types.find((value) => value.startsWith('image/'))
        if (!type) continue
        const blob = await item.getType(type)
        if (!(blob instanceof Blob) || blob.size > 25 * 1024 * 1024) continue
        this.lastFingerprint = this.hashBuffer(Buffer.from(await blob.arrayBuffer()))
        break
      }
    } catch {
      // ignore
    }
  }

  private async pollOnce(force: boolean): Promise<BackgroundClipboardEntry | null> {
    try {
      // Fast path: text clipboard check (avoids image decoding on every poll)
      const text = await clipboard.readText()
      if (text) {
        if (text.length > MAX_TEXT_CHARS) {
          this.lastTextSnapshot = `oversized:${text.length}:${text.slice(0, 64)}`
          return null
        }
        if (!force && text === this.lastTextSnapshot) return null
        const fp = this.hashText(text)
        if (!force && fp === this.lastFingerprint) return null
        this.lastTextSnapshot = text
        this.lastFingerprint = fp
        if (!force && fp === this.suppressFingerprint && Date.now() < this.suppressUntil) {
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

      // Image path via Electron 45 async Clipboard API
      for (const item of await clipboard.read()) {
        const type =
          item.types.find((value) => value === 'image/png') ??
          item.types.find((value) => value.startsWith('image/'))
        if (!type) continue
        const blob = await item.getType(type)
        if (!(blob instanceof Blob) || blob.size > 25 * 1024 * 1024) continue
        const raw = Buffer.from(await blob.arrayBuffer())
        const rawFp = this.hashBuffer(raw)
        if (!force && rawFp === this.lastFingerprint) return null
        if (!force && rawFp === this.suppressFingerprint && Date.now() < this.suppressUntil) {
          this.lastFingerprint = rawFp
          this.lastTextSnapshot = ''
          return null
        }
        let img = nativeImage.createFromBuffer(raw)
        if (img.isEmpty()) continue
        const origSize = img.getSize()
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
          const scale = Math.min(1, 900 / Math.max(s.width, s.height))
          png = img
            .resize({
              width: Math.max(1, Math.round(s.width * scale)),
              height: Math.max(1, Math.round(s.height * scale))
            })
            .toPNG()
        }
        if (png.length > MAX_IMAGE_BYTES) return null
        const pngFp = this.hashBuffer(png)
        this.lastFingerprint = rawFp
        this.lastTextSnapshot = ''
        if (!force && pngFp === this.suppressFingerprint && Date.now() < this.suppressUntil) {
          return null
        }
        return this.recordEntry({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          kind: 'image',
          value: `data:image/png;base64,${png.toString('base64')}`,
          fingerprint: pngFp,
          savedAt: Date.now(),
          pinned: false,
          width: origSize.width,
          height: origSize.height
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
      if (kept.length >= MAX_ITEMS) break
      if (chars + item.value.length > MAX_TOTAL_CHARS && !item.pinned) continue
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
      const payload: PersistedClipboardFile = {
        version: 1,
        monitoring: this.monitoring,
        // Persist all text items + pinned items (keep unpinned large images in RAM only to keep startup fast)
        items: this.items.filter((i) => i.kind === 'text' || i.pinned)
      }
      const tmp = `${this.filePath}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8')
      fs.renameSync(tmp, this.filePath)
    } catch {
      // ignore disk write errors
    }
  }
}
