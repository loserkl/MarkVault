import type { BrowserWindow, Display, WebContents, Rectangle, Point } from 'electron'
import { randomUUID } from 'node:crypto'
import { PluginJsonStore } from './pluginJsonStore'
import type { RulerAction, RulerState } from '../../shared/rulerWindow'
import { isPointInsideRect } from '../core/windowTogglePolicy'
import { clampSticky } from '../../shared/stickyNotes'

interface Options {
  cursor: () => Point
  display: (r?: Rectangle) => Display
  create: (route: string, options: Electron.BrowserWindowConstructorOptions) => BrowserWindow
  capture: (display: Display) => Promise<Buffer>
  notify: (state: RulerState) => void
}
function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v))
}
const defaults = () => ({
  opacity: 0.85,
  rootSize: 16,
  unit: 'px' as RulerState['unit'],
  preferred: 'bar' as RulerState['preferred']
})

export class ScreenRulerService {
  private win?: BrowserWindow
  private prefs
  private frame?: { id: string; buffer: Buffer }
  private operation = 0
  private vertical = false
  private error?: string
  private retired = new Map<BrowserWindow, ReturnType<typeof setTimeout>>()
  constructor(
    root: string,
    private opts: Options
  ) {
    this.prefs = new PluginJsonStore(root, 'screen-ruler', defaults)
  }
  get count() {
    return this.win && !this.win.isDestroyed() ? 1 : 0
  }
  bytes() {
    return (this.frame?.buffer.length ?? 0) + this.prefs.getApproxBytes()
  }
  owner(sender: WebContents) {
    return this.win && !this.win.isDestroyed() && this.win.webContents === sender
  }
  resource(id: string): { filePath?: string; buffer: Buffer; mime: string } | undefined {
    return this.frame?.id === id ? { buffer: this.frame.buffer, mime: 'image/bmp' } : undefined
  }
  state(): RulerState {
    const liveWin = this.win && !this.win.isDestroyed() ? this.win : undefined
    return {
      ...this.prefs.load(),
      mode: this.count ? (this.frame ? 'inspect' : 'bar') : null,
      vertical: this.vertical,
      scale: this.opts.display(liveWin?.getBounds()).scaleFactor,
      error: this.error,
      frameUrl: this.frame ? 'capture-frame://frame/' + this.frame.id : undefined
    }
  }
  private notify() {
    const s = this.state()
    this.opts.notify(s)
    if (this.win && !this.win.isDestroyed() && !this.win.webContents?.isDestroyed?.()) {
      this.win.webContents.send('ruler:changed', s)
    }
  }
  close(delay = false) {
    this.operation++
    const win = this.win
    this.win = undefined
    this.frame = undefined
    this.vertical = false
    if (win && !win.isDestroyed()) {
      if (!delay) win.destroy()
      else {
        win.hide()
        this.retired.set(
          win,
          setTimeout(() => {
            this.retired.delete(win)
            if (!win.isDestroyed()) win.destroy()
          }, 80)
        )
      }
    }
  }
  disable() {
    this.close()
    for (const [w, timer] of this.retired) {
      clearTimeout(timer)
      if (!w.isDestroyed()) w.destroy()
    }
    this.retired.clear()
    this.prefs.unload()
  }
  private applyBarBounds(win: BrowserWindow, bounds: { x: number; y: number; width: number; height: number }) {
    const cur = win.getBounds()
    const sizeChanged = cur.width !== bounds.width || cur.height !== bounds.height
    if (process.platform === 'win32' && sizeChanged && typeof (win as { setResizable?: (v: boolean) => void }).setResizable === 'function') {
      ;(win as { setResizable: (v: boolean) => void }).setResizable(true)
      win.setBounds(bounds)
      ;(win as { setResizable: (v: boolean) => void }).setResizable(false)
      return
    }
    win.setBounds(bounds)
  }
  reposition() {
    if (!this.win || this.win.isDestroyed()) {
      this.win = undefined
      return
    }
    if (this.frame) {
      this.close()
      this.notify()
      return
    }
    const b = this.win.getBounds()
    this.applyBarBounds(this.win, clampSticky(b, this.opts.display(b).workArea))
    this.notify()
  }
  async toggle() {
    const win = this.win
    if (!win || win.isDestroyed()) {
      const mode = this.prefs.load().preferred
      if (mode === 'panel') return false
      await this.act({ type: 'open', mode })
    } else if (
      win.isVisible() &&
      (win.isFocused() || win.isAlwaysOnTop()) &&
      isPointInsideRect(this.opts.cursor(), win.getBounds())
    ) {
      this.close()
      this.notify()
    } else {
      if (!this.frame) {
        const cursor = this.opts.cursor(),
          b = win.getBounds()
        this.applyBarBounds(win, clampSticky({ ...b, x: cursor.x - 32, y: cursor.y - 32 }, this.opts.display().workArea))
      }
      win.show()
      win.focus()
      this.notify()
    }
    return true
  }
  async act(a: RulerAction) {
    const win = this.win
    if (a.type === 'close') this.close(true)
    else if (a.type === 'open') {
      this.close(true)
      const operation = this.operation
      const display = this.opts.display()
      const cursor = this.opts.cursor()
      this.error = undefined
      if (a.mode === 'inspect') {
        try {
          const buffer = await this.opts.capture(display)
          if (this.operation !== operation) return
          this.frame = { id: randomUUID(), buffer }
        } catch {
          if (this.operation !== operation) return
          this.error = '无法冻结画面，请检查屏幕录制权限。已切换到直尺。'
        }
      }
      const frame = this.frame
      const b = frame
        ? display.bounds
        : clampSticky({ x: cursor.x - 60, y: cursor.y - 32, width: 520, height: 76 }, display.workArea)
      const w = this.opts.create('ruler?mode=' + (frame ? 'inspect' : 'bar'), {
        ...b,
        title: '屏幕标尺',
        transparent: true,
        alwaysOnTop: true,
        hasShadow: false,
        resizable: false,
        movable: !frame,
        fullscreenable: false,
        ...(process.platform === 'win32' ? { thickFrame: false } : {})
      })
      this.win = w
      w.setAlwaysOnTop(true, frame ? 'screen-saver' : 'floating')
      let rulerShown = false
      const showRuler = () => {
        if (rulerShown || this.win !== w || w.isDestroyed()) return
        rulerShown = true
        w.show()
        w.focus()
      }
      w.once('ready-to-show', showRuler)
      w.webContents?.once?.('did-finish-load', () => {
        setTimeout(showRuler, 30)
      })
      w.on('closed', () => {
        if (this.win === w) {
          this.close()
          this.notify()
        }
      })
    } else if (a.type === 'prefs') {
      const p = this.prefs.load(),
        v = a.patch
      if (v.unit && ['px', 'phys', 'pt', 'rem'].includes(v.unit)) p.unit = v.unit
      if (v.preferred && ['bar', 'inspect', 'panel'].includes(v.preferred)) p.preferred = v.preferred
      if (typeof v.opacity === 'number' && Number.isFinite(v.opacity)) p.opacity = clamp(v.opacity, 0.4, 0.95)
      if (typeof v.rootSize === 'number' && Number.isFinite(v.rootSize)) p.rootSize = clamp(v.rootSize, 1, 200)
      this.prefs.save(p)
    } else if (win && !win.isDestroyed() && !this.frame) {
      let b = win.getBounds()
      if (a.type === 'rotate') {
        b = { x: b.x, y: b.y, width: b.height, height: b.width }
        this.vertical = !this.vertical
      } else if (a.type === 'move' && Number.isFinite(a.dx) && Number.isFinite(a.dy)) {
        b.x += Math.round(a.dx)
        b.y += Math.round(a.dy)
      } else if (a.type === 'resize' && Number.isFinite(a.delta)) {
        const axis = this.vertical ? 'y' : 'x'
        const size = this.vertical ? 'height' : 'width'
        const length = Math.max(200, b[size] + Math.round(a.start ? -a.delta : a.delta))
        if (a.start) b[axis] += b[size] - length
        b[size] = length
      }
      const targetArea = a.type === 'move' ? this.opts.display().workArea : this.opts.display(b).workArea
      this.applyBarBounds(win, clampSticky(b, targetArea))
    }
    this.notify()
  }
}
