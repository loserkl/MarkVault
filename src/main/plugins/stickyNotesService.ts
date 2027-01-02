import type { BrowserWindow, WebContents } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import {
  arrangeSticky,
  clampSticky,
  MAX_OPEN_STICKY_WINDOWS,
  stickyThemes,
  type StickyAction,
  type StickyNote,
  type StickyRect,
  type StickyState
} from '../../shared/stickyNotes'
import { PluginJsonStore } from './pluginJsonStore'

const MAX_BYTES = 8 * 1024 * 1024
const encodedSize = (value: unknown) => Buffer.byteLength(JSON.stringify(value))
type Recovery = { base: string; data: StickyState }

interface Options {
  create: (id: string, bounds: StickyRect) => BrowserWindow
  area: (rect?: StickyRect) => StickyRect
  changed: (state: StickyState) => void
  failure: () => void
}
export class StickyNotesService {
  private store
  private recovery: PluginJsonStore<Recovery | null>
  private hasRecovery = false
  private textBytes = 0
  private retiring = new Map<BrowserWindow, ReturnType<typeof setTimeout>>()
  private windows = new Map<string, BrowserWindow>()
  private timer?: ReturnType<typeof setTimeout>
  private data: StickyState
  private dirty = false
  constructor(
    root: string,
    private opts: Options
  ) {
    this.store = new PluginJsonStore<StickyState>(root, 'sticky-notes', () => ({
      notes: [],
      restore: false,
      openIds: []
    }), MAX_BYTES)
    this.recovery = new PluginJsonStore<Recovery | null>(root, 'sticky-notes-recovery', () => null, MAX_BYTES + 1024)
    this.data = this.store.load()
    const backup = this.recovery.load()
    if (backup && backup.base === this.baseHash() && Array.isArray(backup.data?.notes) &&
        Array.isArray(backup.data.openIds) && typeof backup.data.restore === 'boolean') {
      this.data = backup.data
      this.hasRecovery = true
      this.dirty = true
      this.flush()
    }
    this.recovery.unload()
    this.textBytes = this.data.notes.reduce((n, note) => n + encodedSize(note.text), 0)
  }
  get count() {
    return this.windows.size
  }
  bytes() {
    return this.store.getApproxBytes()
  }
  owner(wc: WebContents) {
    for (const [id, w] of this.windows) if (!w.isDestroyed() && w.webContents === wc) return id
  }
  state(id?: string): StickyState {
    const notes = id ? this.data.notes.filter((n) => n.id === id) : this.data.notes
    return { notes, restore: this.data.restore, openIds: id ? [id] : [...this.windows.keys()] }
  }
  private baseHash() {
    const file = this.store.filePath
    if (!fs.lstatSync(file, { throwIfNoEntry: false })) return 'missing'
    return createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  }
  // Keep the usual keystroke path proportional to this note, not the whole
  // archive. Near the capacity limit, check the precise UTF-8 JSON size.
  private checkText(text: string, note: StickyNote, adding = false) {
    const delta = encodedSize(text) - (adding ? 0 : encodedSize(note.text))
    if (delta > 0 && this.textBytes + delta + (this.data.notes.length + 1) * 1024 >= MAX_BYTES) {
      const estimate = encodedSize(this.data) + (adding ? encodedSize(note) + 1 : delta)
      // Leave room for the eight open IDs, coordinates and booleans to change.
      if (estimate + 1024 > MAX_BYTES) throw new Error('便签总容量已满，请缩短内容或转存到笔记')
    }
    return delta
  }
  private flush() {
    clearTimeout(this.timer)
    this.timer = undefined
    if (!this.dirty) return
    try {
      this.store.save(this.data)
    } catch (error) {
      // Bind the recovery snapshot to the previous disk revision. It must
      // never supersede a newer primary file even if cleanup later fails.
      try {
        this.recovery.save({ base: this.baseHash(), data: this.data })
        this.hasRecovery = true
      } catch {
        this.opts.failure()
        throw error
      } finally { this.recovery.unload() }
      this.opts.failure()
      return
    }
    this.dirty = false
    if (this.hasRecovery) {
      try {
        fs.unlinkSync(this.recovery.filePath)
        this.hasRecovery = false
      } catch { /* The hash prevents a stale recovery from replacing newer notes. */ }
    }
  }
  private save(ms = 0) {
    this.dirty = true
    this.data.openIds = [...this.windows.keys()]
    if (!ms) return this.flush()
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      try {
        this.flush()
      } catch { /* flush has already reported the write failure */ }
    }, ms)
  }
  private size(note: StickyNote, win: BrowserWindow) {
    if (win.isDestroyed()) return
    const area = this.opts.area(note.bounds)
    const compact = note.collapsed
    note.bounds = clampSticky(note.bounds, area)
    const targetBounds = compact ? clampSticky({ ...note.bounds, width: 260, height: 34 }, area) : note.bounds
    if (compact) {
      // Resize before locking WS_THICKFRAME on Windows so setResizable(false) never fights setBounds.
      win.setResizable(true)
      win.setMinimumSize(260, 34)
      win.setBounds(targetBounds, false)
      win.setResizable(false)
    } else {
      win.setMinimumSize(200, 140)
      win.setResizable(true)
      win.setBounds(targetBounds, false)
    }
  }
  reposition() {
    for (const [id, w] of Array.from(this.windows.entries())) {
      if (w.isDestroyed()) {
        this.windows.delete(id)
        continue
      }
      const note = this.data.notes.find((n) => n.id === id)
      if (note) this.size(note, w)
    }
  }
  private open(note: StickyNote) {
    const old = this.windows.get(note.id)
    if (old) {
      if (!old.isDestroyed()) {
        old.show()
        old.focus()
        return
      }
      this.windows.delete(note.id)
    }
    if (this.count >= MAX_OPEN_STICKY_WINDOWS) throw new Error('最多同时打开 8 张便签，请先归档一张')
    note.archived = note.deleted = false
    note.bounds = clampSticky(note.bounds, this.opts.area(note.bounds))
    const win = this.opts.create(note.id, note.bounds)
    this.windows.set(note.id, win)
    win.setAlwaysOnTop(note.pinned)
    win.setOpacity(note.opacity)
    this.size(note, win)
    const moved = () => {
      if (win.isDestroyed() || this.windows.get(note.id) !== win) return
      const b = win.getBounds()
      note.bounds = note.collapsed ? { ...note.bounds, x: b.x, y: b.y } : b
      this.save(400)
    }
    win.on('move', moved)
    win.on('resize', moved)
    win.on('close', (e) => {
      if (this.windows.get(note.id) !== win) return
      e.preventDefault()
      try { this.act({ type: 'archive', id: note.id }) } catch { /* already reported */ }
    })
    win.on('closed', () => {
      if (this.windows.get(note.id) === win) this.windows.delete(note.id)
    })
    win.once('ready-to-show', () => {
      if (!win.isDestroyed() && this.windows.get(note.id) === win) win.show()
    })
  }
  restore() {
    if (!this.data.restore) return
    for (const id of this.data.openIds.slice(0, MAX_OPEN_STICKY_WINDOWS)) {
      const n = this.data.notes.find((n) => n.id === id && !n.archived && !n.deleted)
      if (n) this.open(n)
    }
  }
  act(a: StickyAction) {
    const note = 'id' in a ? this.data.notes.find((n) => n.id === a.id) : undefined
    if (a.type === 'new') {
      const theme = a.theme ?? stickyThemes[this.count % 6]
      if (!stickyThemes.includes(theme) || typeof (a.text ?? '') !== 'string' || (a.text?.length ?? 0) > 250000)
        throw new Error('便签内容无效')
      const item: StickyNote = {
        id: randomUUID(),
        theme,
        text: a.text ?? '',
        pinned: false,
        opacity: 1,
        collapsed: false,
        checklist: false,
        archived: false,
        deleted: false,
        updatedAt: Date.now(),
        fontSize: 15,
        bounds: arrangeSticky(this.opts.area(), this.count + 1)[this.count]
      }
      const delta = this.checkText(item.text, item, true)
      this.open(item)
      this.data.notes.unshift(item)
      this.textBytes += delta
    } else if (a.type === 'restore') this.data.restore = a.enabled === true
    else if (a.type === 'show' || a.type === 'hide' || a.type === 'arrange') {
      for (const [id, w] of Array.from(this.windows.entries())) {
        if (w.isDestroyed()) this.windows.delete(id)
      }
      const bounds = arrangeSticky(this.opts.area(), this.count)
      let i = 0
      for (const [id, w] of Array.from(this.windows.entries())) {
        if (w.isDestroyed()) {
          this.windows.delete(id)
          continue
        }
        const n = this.data.notes.find((n) => n.id === id)
        if (!n) continue
        if (a.type === 'hide') w.hide()
        else {
          if (a.type === 'arrange') {
            n.bounds = bounds[i++]
            n.collapsed = false
            this.size(n, w)
          }
          if (!w.isDestroyed()) {
            w.show()
            if (!w.webContents?.isDestroyed?.()) {
              w.webContents.send('sticky:changed', this.state(id))
            }
          }
        }
      }
    } else if (note) {
      const rawWin = this.windows.get(note.id)
      let win = rawWin
      if (win && win.isDestroyed()) {
        this.windows.delete(note.id)
        win = undefined
      }
      if (a.type === 'open') this.open(note)
      if (a.type === 'archive' || a.type === 'delete' || a.type === 'recover') {
        note.archived = true
        note.deleted = a.type === 'delete'
        this.windows.delete(note.id)
        if (win && !win.isDestroyed()) {
          // One immediate can still overtake a renderer's IPC reply on macOS.
          win.hide()
          this.retiring.set(win, setTimeout(() => {
            this.retiring.delete(win)
            if (!win.isDestroyed()) win.destroy()
          }, 80))
        }
      }
      if (a.type === 'update') {
        const p = a.patch
        if (typeof p.text === 'string') {
          if (p.text.length > 250000) throw new Error('便签过长')
          this.textBytes += this.checkText(p.text, note)
          note.text = p.text
        }
        if (p.theme && stickyThemes.includes(p.theme)) note.theme = p.theme
        if (p.fontSize && [13, 15, 18].includes(p.fontSize)) note.fontSize = p.fontSize
        if (p.opacity && [1, 0.88, 0.75].includes(p.opacity)) {
          note.opacity = p.opacity
          if (win && !win.isDestroyed()) win.setOpacity(p.opacity)
        }
        if (typeof p.pinned === 'boolean') {
          note.pinned = p.pinned
          if (win && !win.isDestroyed()) win.setAlwaysOnTop(p.pinned)
        }
        if (typeof p.checklist === 'boolean') note.checklist = p.checklist
        if (typeof p.collapsed === 'boolean') {
          note.collapsed = p.collapsed
          if (win && !win.isDestroyed()) this.size(note, win)
        }
        note.updatedAt = Date.now()
        if (p.text === undefined && win && !win.isDestroyed() && !win.webContents?.isDestroyed?.()) {
          win.webContents.send('sticky:changed', this.state(note.id))
        }
      }
    } else throw new Error('便签已不存在')
    this.save(a.type === 'update' ? 300 : 0)
    this.opts.changed(this.state())
  }
  disable() {
    try {
      this.flush()
    } finally {
      for (const w of this.windows.values()) if (!w.isDestroyed()) w.destroy()
      this.windows.clear()
      for (const [w,timer] of this.retiring) {
        clearTimeout(timer)
        if (!w.isDestroyed()) w.destroy()
      }
      this.retiring.clear()
      this.store.unload()
      this.recovery.unload()
      this.textBytes = 0
      this.data = { notes: [], openIds: [], restore: false }
    }
  }
}
