import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import { PluginJsonStore } from './pluginJsonStore'
import {
  layoutLabels,
  layouts,
  layoutRect,
  mapDisplay,
  validRatio,
  WindowUndo,
  type LayoutAction,
  type LayoutSettings,
  type LayoutState,
  type Rect
} from '../../shared/windowManagerLayout'
const execute = promisify(execFile)
export interface NativeTarget extends Rect {
  pid: number
  windowId?: string
  appName: string
  title: string
  trusted: boolean
}
type Display = { id: number; workArea: Rect }
interface Options {
  root: string
  bin: string
  trusted: () => boolean
  bindings: (map: Record<string, string>) => void
  displays: () => Display[]
  display: (bounds: Rect) => Display
  own: (rect?: Rect) => Rect
  fromNative: (r: Rect) => Rect
  toNative: (r: Rect) => Rect
  permission: () => Promise<void>
}
function settings(): LayoutSettings {
  return { gapPx: 0, custom: [], center: [0.72, 0.82], bindings: {} }
}
export class WindowManagerService {
  private target?: NativeTarget
  private controller = new AbortController()
  private undo = new WindowUndo()
  private prefs
  private error?: string
  private capturing?: Promise<void>
  private pending = false
  constructor(private opts: Options) {
    this.prefs = new PluginJsonStore(opts.root, 'window-manager', settings)
  }
  restoreBindings() {
    try {
      this.opts.bindings(this.prefs.load().bindings)
    } catch (e) {
      this.error = String(e)
    }
  }
  private async run(args: string[]) {
    const win = process.platform === 'win32'
    const binary = win
      ? path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      : path.join(this.opts.bin, 'markvault-window-mgr')
    const argv = win
      ? ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(this.opts.bin, 'markvault-window-mgr.ps1'), ...args]
      : args
    let stdout = ''
    try {
      const child = execute(binary, argv, {
        signal: this.controller.signal,
        timeout: win ? 8000 : 2000,
        windowsHide: true,
        maxBuffer: 65536,
        encoding: 'utf8'
      })
      child.child.stdin?.end()
      stdout = (await child).stdout
    } catch (e) {
      const message = (e as { stdout?: string }).stdout?.trim()
      if (!message?.startsWith('{')) {
        throw new Error(
          win
            ? '窗口操作失败，目标窗口可能为管理员权限窗口或当前不可移动'
            : '窗口操作失败，请确认辅助功能权限和窗口状态'
        )
      }
      stdout = message
    }
    const parsed = JSON.parse(stdout.trim()) as NativeTarget & { error?: string }
    if (parsed.error) throw new Error(parsed.error)
    if (
      this.controller.signal.aborted ||
      !Number.isInteger(parsed.pid) ||
      parsed.pid === process.pid ||
      parsed.pid <= 0 ||
      ![parsed.x, parsed.y, parsed.width, parsed.height].every(Number.isFinite) ||
      parsed.width <= 0 ||
      parsed.height <= 0
    )
      throw new Error('请先聚焦其他应用，再用快捷键呼出窗口管理')
    const { x, y, width, height } = parsed
    return { ...parsed, ...this.opts.fromNative({ x, y, width, height }) }
  }
  capture() {
    if (this.pending) return Promise.resolve()
    if (this.capturing) return this.capturing
    if (!this.opts.trusted()) {
      this.target = undefined
      return Promise.resolve()
    }
    this.target = undefined
    const op = this.run(['get-frontmost'])
      .then((target) => {
        if (!this.controller.signal.aborted) {
          this.target = target
          this.error = undefined
        }
      })
      .catch((e) => {
        this.error = e.message
      })
      .finally(() => {
        this.capturing = undefined
      })
    this.capturing = op
    return op
  }
  async state(): Promise<LayoutState> {
    await this.capturing
    if (this.controller.signal.aborted) throw new Error('窗口管理已停用')
    return {
      ...this.prefs.load(),
      trusted: this.opts.trusted(),
      target: this.target?.appName,
      error: this.error,
      platform: process.platform
    }
  }
  private save(p: Partial<LayoutSettings>) {
    const old = this.prefs.load()
    const next = { ...old }
    if (p.gapPx !== undefined && [0, 6, 10, 14].includes(p.gapPx)) next.gapPx = p.gapPx
    if (p.custom) {
      if (
        !Array.isArray(p.custom) ||
        p.custom.length > 40 ||
        p.custom.some((c) => !validRatio(c.ratio) || !c.name?.trim() || c.name.length > 40)
      )
        throw new Error('请检查自定义布局')
      next.custom = p.custom
    }
    if (p.center) {
      if (p.center.length !== 2 || !p.center.every((n) => Number.isFinite(n) && n >= 0.2 && n <= 1))
        throw new Error('居中比例范围 20%–100%')
      next.center = p.center
    }
    if (p.bindings) {
      for (const [key, v] of Object.entries(p.bindings))
        if (!Object.hasOwn(layoutLabels, key) || typeof v !== 'string') throw new Error('快捷键无效')
      next.bindings = p.bindings
      this.opts.bindings(next.bindings)
      this.error = undefined
    }
    try {
      this.prefs.save(next)
    } catch (e) {
      if (p.bindings) this.opts.bindings(old.bindings)
      throw e
    }
  }
  async act(action: LayoutAction) {
    if (this.controller.signal.aborted) throw new Error('窗口管理已停用')
    if (this.pending) throw new Error('正在调整窗口')
    if (action.type === 'permission') {
      await this.opts.permission()
      return
    }
    if (action.type === 'settings') {
      this.save(action.patch)
      return
    }
    if (
      action.type !== 'apply' ||
      typeof action.own !== 'boolean' ||
      !(typeof action.key === 'string' ? Object.hasOwn(layoutLabels, action.key) : Number.isInteger(action.key))
    )
      throw new Error('排布参数无效')
    this.pending = true
    try {
      await this.capturing
      if (this.controller.signal.aborted) return
      const { key, own } = action
      const target = own ? undefined : this.target
      if (!own && (!target || !this.opts.trusted()))
        throw new Error('未选中外部窗口，请从目标应用按快捷键呼出，或试排主窗口')
      const current = target ?? this.opts.own()
      const id = target ? target.pid + ':' + (target.windowId || target.title) : 'workspace'
      const source = this.opts.display(current)
      const { gapPx, custom, center } = this.prefs.load()
      let rect: Rect
      if (key === 'restore') {
        const prev = this.undo.pop(id)
        if (!prev) throw new Error('此窗口暂无复原记录')
        const area = this.opts.display(prev).workArea
        const width = Math.min(area.width, prev.width),
          height = Math.min(area.height, prev.height)
        rect = {
          width,
          height,
          x: Math.max(area.x, Math.min(prev.x, area.x + area.width - width)),
          y: Math.max(area.y, Math.min(prev.y, area.y + area.height - height))
        }
      } else if (key === 'next-display' || key === 'prev-display') {
        const displays = this.opts.displays()
        if (displays.length < 2) throw new Error('未连接其他显示器')
        const index = displays.findIndex((d) => d.id === source.id)
        const dest = displays[(index + (key === 'next-display' ? 1 : -1) + displays.length) % displays.length]
        rect = mapDisplay(current, source.workArea, dest.workArea, gapPx)
      } else {
        const ratio =
          typeof key === 'number'
            ? custom[key]?.ratio
            : key === 'center'
              ? [(1 - center[0]) / 2, (1 - center[1]) / 2, ...center]
              : layouts[key]
        rect = layoutRect(source.workArea, ratio, gapPx)
      }
      try {
        if (target) {
          const b = this.opts.toNative(rect)
          const args = [
            'set-bounds',
            '--pid',
            String(target.pid),
            '--x',
            String(b.x),
            '--y',
            String(b.y),
            '--w',
            String(b.width),
            '--h',
            String(b.height)
          ]
          if (target.windowId) args.push('--windowId', String(target.windowId))
          this.target = await this.run(args)
        } else this.opts.own(rect)
      } catch (e) {
        if (key === 'restore' && !this.controller.signal.aborted) this.undo.push(id, rect)
        throw e
      }
      if (key !== 'restore' && !this.controller.signal.aborted) this.undo.push(id, current)
    } finally {
      this.pending = false
    }
  }
  get bytes() {
    return this.prefs.getApproxBytes() + this.undo.size * 320
  }
  disable() {
    this.controller.abort()
    this.undo.clear()
    this.target = undefined
    this.capturing = undefined
    this.prefs.unload()
    this.opts.bindings({})
  }
}
