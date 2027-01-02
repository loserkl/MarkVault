import fs from 'fs'
import path from 'path'
import { renameSyncWithRetry } from './fsRetry'
import type {
  GlobalShortcutEngine,
  GlobalShortcutEntry,
  GlobalShortcutId,
  GlobalShortcutLastTrigger,
  GlobalShortcutPrefix,
  GlobalShortcutsState,
  GlobalShortcutUpdatePatch,
  InstalledPluginRecord
} from '../../shared/types'
import { isPluginShortcutId, pluginShortcutId } from '../../shared/pluginShortcuts'
import {
  acceleratorToMacEventTapSpec,
  type MacEventTapBinding,
  type MacEventTapStatus
} from './macEventTapBridge'

export interface GlobalShortcutDefinition {
  id: GlobalShortcutId
  label: string
  description: string
  defaultKey: string
  defaultAccelerator: string
}

export const GLOBAL_SHORTCUT_DEFINITIONS: readonly GlobalShortcutDefinition[] = [
  {
    id: 'screenshotCapture',
    label: '区域截图',
    description: '截取屏幕区域，支持标注、贴屏与复制',
    defaultKey: 'A',
    defaultAccelerator: 'Alt+Shift+A'
  },
  {
    id: 'toggleWidget',
    label: '桌面悬浮小工具',
    description: '显示或隐藏待办、闪念与专注悬浮窗',
    defaultKey: 'Space',
    defaultAccelerator: 'Alt+Shift+Space'
  },
  {
    id: 'quickSearch',
    label: '搜索与命令面板',
    description: '打开全库搜索与命令面板',
    defaultKey: 'K',
    defaultAccelerator: 'Alt+Shift+K'
  },
  {
    id: 'newNote',
    label: '快速新建笔记',
    description: '快速新建一篇笔记',
    defaultKey: 'N',
    defaultAccelerator: 'Alt+Shift+N'
  },
  {
    id: 'openJsonTool',
    label: '打开 JSON 工具',
    description: '格式化、校验与结构树查看',
    defaultKey: 'J',
    defaultAccelerator: 'Alt+Shift+J'
  },
  {
    id: 'openSqlTool',
    label: '打开 SQL 转义工具',
    description: 'SQL IN 与批量列转义',
    defaultKey: 'E',
    defaultAccelerator: 'Alt+Shift+E'
  },
  {
    id: 'openDevToolbox',
    label: '打开开发工具箱',
    description: '时间戳、编解码、正则与文本对比',
    defaultKey: 'U',
    defaultAccelerator: 'Alt+Shift+U'
  },
  {
    id: 'openClipboardHistory',
    label: '打开剪贴板历史',
    description: '查看并粘贴近期剪贴板记录',
    defaultKey: 'C',
    defaultAccelerator: 'Alt+Shift+C'
  }
] as const

const DEFINITION_MAP = new Map<GlobalShortcutId, GlobalShortcutDefinition>(
  GLOBAL_SHORTCUT_DEFINITIONS.map((d) => [d.id, d])
)

interface PersistedShortcutItem {
  accelerator: string
  enabled: boolean
}

interface PersistedShortcutsFile {
  version: 1
  highPriorityEnabled?: boolean
  items: Partial<Record<GlobalShortcutId, PersistedShortcutItem>>
}

const MODIFIER_CANONICAL: Record<string, string> = {
  commandorcontrol: 'CommandOrControl',
  cmdorctrl: 'CommandOrControl',
  mod: 'CommandOrControl',
  command: 'Command',
  cmd: 'Command',
  control: 'Control',
  ctrl: 'Control',
  alt: 'Alt',
  option: 'Alt',
  shift: 'Shift',
  super: 'Super'
}

const MODIFIER_ORDER = ['CommandOrControl', 'Command', 'Control', 'Alt', 'Shift', 'Super']

const SPECIAL_KEY_CANONICAL: Record<string, string> = {
  space: 'Space',
  tab: 'Tab',
  enter: 'Enter',
  return: 'Return',
  escape: 'Escape',
  esc: 'Escape',
  backspace: 'Backspace',
  delete: 'Delete',
  insert: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
  plus: 'Plus',
  minus: '-',
  equal: '=',
  comma: ',',
  period: '.',
  slash: '/',
  backslash: '\\',
  bracketleft: '[',
  bracketright: ']',
  mousemiddle: 'MouseMiddle',
  middleclick: 'MouseMiddle',
  mouse4: 'Mouse4',
  xbutton1: 'Mouse4',
  mouseback: 'Mouse4',
  mouse5: 'Mouse5',
  xbutton2: 'Mouse5',
  mouseforward: 'Mouse5'
}

const MOUSE_MAIN_KEYS = new Set(['MouseMiddle', 'Mouse4', 'Mouse5'])

export function isMouseShortcutAccelerator(accelerator: string): boolean {
  const main = accelerator.trim().split('+').pop()?.trim() ?? ''
  return MOUSE_MAIN_KEYS.has(main)
}

const VALID_PREFIXES = new Set<GlobalShortcutPrefix>([
  'Alt+Shift',
  'Control+Alt',
  'Control+Shift',
  'Command+Control',
  'Command+Shift'
])

/**
 * Fresh Windows installs default to Control+Alt to avoid Win32 Alt+Shift IME switching
 * and WeChat/Snipaste/QQ collisions; macOS keeps Alt+Shift (backed by CGEventTap).
 */
export function defaultGlobalShortcutPrefix(
  platform: NodeJS.Platform = process.platform
): GlobalShortcutPrefix {
  return platform === 'win32' ? 'Control+Alt' : 'Alt+Shift'
}

export function defaultAcceleratorForDefinition(
  def: Pick<GlobalShortcutDefinition, 'defaultKey' | 'defaultAccelerator'>,
  platform: NodeJS.Platform = process.platform
): string {
  if (!def.defaultKey) return def.defaultAccelerator
  return `${defaultGlobalShortcutPrefix(platform)}+${def.defaultKey}`
}

/**
 * Validates and normalizes an Electron globalShortcut accelerator string.
 * Throws a user-friendly Chinese Error if invalid.
 */
export function normalizeGlobalAccelerator(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 80) {
    throw new Error('快捷键不能为空，请按下组合键（如 Control+Alt+A 或 Command+Control+K）')
  }
  const tokens = trimmed
    .split('+')
    .map((t) => t.trim())
    .filter(Boolean)
  if (tokens.length === 0) {
    throw new Error('快捷键格式无效，请按下修饰键 + 主键组合')
  }

  const mods = new Set<string>()
  let mainKey: string | null = null

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    const lower = token.toLowerCase()
    const mod = MODIFIER_CANONICAL[lower]
    if (mod && i < tokens.length - 1) {
      mods.add(mod)
      continue
    }
    if (mod && i === tokens.length - 1) {
      throw new Error('请同时按下主键（不能只有修饰键），例如 Control+Alt+A')
    }
    if (mainKey !== null) {
      throw new Error(`快捷键「${trimmed}」包含多个主键，请只保留一个主键`)
    }
    if (/^[a-zA-Z0-9]$/.test(token)) {
      mainKey = token.toUpperCase()
    } else if (/^f([1-9]|1[0-2])$/i.test(token)) {
      mainKey = token.toUpperCase()
    } else if (SPECIAL_KEY_CANONICAL[lower]) {
      mainKey = SPECIAL_KEY_CANONICAL[lower]
    } else if (/^[,./\\\[\];'`=-]$/.test(token)) {
      mainKey = token
    } else {
      throw new Error(`不支持的按键「${token}」，请使用字母、数字、空格或 F1-F12`)
    }
  }

  if (!mainKey) {
    throw new Error('请按下完整快捷键组合，例如 Control+Alt+A')
  }

  const isStandaloneAllowed = /^F([1-9]|1[0-2])$/.test(mainKey) || MOUSE_MAIN_KEYS.has(mainKey)
  if (mods.size === 0 && !isStandaloneAllowed) {
    throw new Error('全局快捷键必须包含修饰键（如 Control+Alt / Command+Control）或使用 F1-F12 / 鼠标中键与侧键')
  }

  const orderedMods = MODIFIER_ORDER.filter((m) => mods.has(m))
  return orderedMods.length > 0 ? [...orderedMods, mainKey].join('+') : mainKey
}

/**
 * Canonical comparison key so `CmdOrCtrl+A` / `Command+A` (mac) / `Control+A` (win) compare accurately.
 */
function acceleratorKeyForPlatform(accelerator: string, platform: NodeJS.Platform): string {
  const normalized = accelerator.split('+').map((part) => {
    if (part === 'CommandOrControl') return platform === 'darwin' ? 'Command' : 'Control'
    return part
  })
  const mainKey = normalized[normalized.length - 1] ?? ''
  const mods = MODIFIER_ORDER.filter((m) => normalized.slice(0, -1).includes(m))
  return [...mods, mainKey].join('+').toLowerCase()
}

export interface HighPriorityTapAdapter {
  getStatus: () => MacEventTapStatus
  configure: (bindings: MacEventTapBinding[]) => void
  setPaused: (paused: boolean) => void
  reclaim: () => void
  refreshStatus: () => void
  suspend?: () => void
  stop: () => void
}

export interface GlobalShortcutManagerDeps {
  userDataDir: string
  platform?: NodeJS.Platform
  initialOverrides?: Partial<Record<GlobalShortcutId, string>>
  registerAccelerator: (accelerator: string, callback: () => void) => boolean
  unregisterAccelerator: (accelerator: string) => void
  onTrigger: (id: GlobalShortcutId) => void
  onChanged?: (state: GlobalShortcutsState) => void
  isAccessibilityTrusted?: () => boolean
  highPriorityTap?: HighPriorityTapAdapter
}

/**
 * 跨平台全局快捷键注册、冲突检测与持久化管理类。
 * 作者：Xuesong Tang
 */
export function formatPluginShortcutDescription(manifest: InstalledPluginRecord['manifest']): string {
  const trimmed = manifest.description?.trim() ?? ''
  if (trimmed.startsWith('本地 HTML 文件：')) {
    return '打开本地 HTML 页面'
  }
  if (trimmed.startsWith('内嵌在线工具：') || (manifest.kind === 'web-tool' && !trimmed)) {
    const candidate =
      manifest.webUrl?.trim() ||
      (trimmed.startsWith('内嵌在线工具：') ? trimmed.slice('内嵌在线工具：'.length).trim() : '')
    if (/^file:\/\//i.test(candidate)) {
      return '打开本地 HTML 页面'
    }
    if (candidate) {
      try {
        const parsed = new URL(candidate)
        if (parsed.host) return `网页工具 · ${parsed.host}`
      } catch {
        // Fallback below when URL is malformed
      }
    }
    return '打开网页工具'
  }
  return trimmed || '快速打开插件'
}

export class GlobalShortcutManager {
  private readonly filePath: string
  private readonly platform: NodeJS.Platform
  private readonly items = new Map<GlobalShortcutId, PersistedShortcutItem>()
  private readonly registeredAccelerators = new Map<GlobalShortcutId, string>()
  private readonly statusMap = new Map<
    GlobalShortcutId,
    { registered: boolean; conflictWith: string | null; error: string | null }
  >()
  private readonly lastTriggerAt = new Map<GlobalShortcutId, number>()
  private layoutDefinitions = new Map<GlobalShortcutId, GlobalShortcutDefinition>()
  private externalAppDefinitions = new Map<GlobalShortcutId, GlobalShortcutDefinition>()
  private pluginDefinitions = new Map<GlobalShortcutId, GlobalShortcutDefinition>()
  private disabledBuiltinShortcuts = new Set<GlobalShortcutId>()
  private pluginCatalogKey = ''
  private lastTriggered: GlobalShortcutLastTrigger | null = null
  private highPriorityEnabled: boolean
  private readonly pauseOwners = new Set<number | 'main'>()
  private lastTapSnapshot = ''

  constructor(private readonly deps: GlobalShortcutManagerDeps) {
    this.platform = deps.platform ?? process.platform
    this.filePath = path.join(deps.userDataDir, 'global-shortcuts.json')
    this.highPriorityEnabled = this.platform === 'darwin'
    this.loadFromDisk(deps.initialOverrides)
  }

  private defaultAcceleratorFor(def: GlobalShortcutDefinition): string {
    return DEFINITION_MAP.has(def.id)
      ? defaultAcceleratorForDefinition(def, this.platform)
      : def.defaultAccelerator
  }

  private loadFromDisk(initialOverrides?: Partial<Record<GlobalShortcutId, string>>): void {
    let parsed: PersistedShortcutsFile | null = null
    try {
      if (fs.existsSync(this.filePath)) {
        parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as PersistedShortcutsFile
      }
    } catch {
      parsed = null
    }

    if (typeof parsed?.highPriorityEnabled === 'boolean') {
      this.highPriorityEnabled = parsed.highPriorityEnabled
    }

    // 以当前定义为准，升级后忽略配置文件里已移除的快捷键。
    for (const def of GLOBAL_SHORTCUT_DEFINITIONS) {
      const saved = parsed?.items?.[def.id]
      const fallbackAccel = this.defaultAcceleratorFor(def)
      let accelerator = fallbackAccel
      let enabled = true
      if (saved && typeof saved.accelerator === 'string') {
        try {
          accelerator = normalizeGlobalAccelerator(saved.accelerator)
        } catch {
          accelerator = fallbackAccel
        }
        enabled = typeof saved.enabled === 'boolean' ? saved.enabled : true
      } else if (initialOverrides?.[def.id]) {
        try {
          accelerator = normalizeGlobalAccelerator(initialOverrides[def.id]!)
        } catch {
          accelerator = fallbackAccel
        }
      }
      this.items.set(def.id, { accelerator, enabled })
      this.statusMap.set(def.id, { registered: false, conflictWith: null, error: null })
    }
    for (const [id, saved] of Object.entries(parsed?.items ?? {})) {
      if (!isPluginShortcutId(id) || typeof saved?.accelerator !== 'string') continue
      try {
        this.items.set(id, {
          accelerator: normalizeGlobalAccelerator(saved.accelerator),
          enabled: saved.enabled !== false
        })
      } catch {
        // Skip invalid saved bindings.
      }
    }
  }

  refreshPluginBindings(plugins: readonly InstalledPluginRecord[]): void {
    const definitions = new Map<GlobalShortcutId, GlobalShortcutDefinition>()
    const disabled = new Set<GlobalShortcutId>()
    for (const { manifest, enabled } of plugins) {
      const id = pluginShortcutId(manifest.id)
      if (!enabled && !isPluginShortcutId(id)) disabled.add(id)
      if (enabled && isPluginShortcutId(id)) {
        definitions.set(id, {
          id,
          label: `打开 ${manifest.name}`,
          description: formatPluginShortcutDescription(manifest),
          defaultKey: '',
          defaultAccelerator: ''
        })
      }
    }
    const key = JSON.stringify(
      [...definitions.values()].map(({ id, label, description }) => [id, label, description])
    )
    if (key === this.pluginCatalogKey && disabled.size === this.disabledBuiltinShortcuts.size &&
        [...disabled].every(id => this.disabledBuiltinShortcuts.has(id))) return
    this.disabledBuiltinShortcuts = disabled
    this.pluginCatalogKey = key
    this.pluginDefinitions = definitions
    this.syncRegistrations()
  }

  // Layout accelerators are owned by their plugin. They participate in the same
  // conflict checks, pause and event tap, without writing global-shortcuts.json.
  setLayoutBindings(bindings: Record<string,string>): void {
    const prepared = new Map<GlobalShortcutId, GlobalShortcutDefinition>()
    const keys = new Set<string>()
    for(const def of this.configuredDefinitions()){
      if(this.layoutDefinitions.has(def.id))continue
      const item=this.items.get(def.id)
      if(item?.enabled)keys.add(acceleratorKeyForPlatform(item.accelerator,this.platform))
    }
    for(const [action, raw] of Object.entries(bindings)){
      const id:GlobalShortcutId='plugin:layout.' + action as GlobalShortcutId
      if(this.pluginDefinitions.has(id))throw new Error('已存在同名快捷键')
      const accelerator=normalizeGlobalAccelerator(raw)
      const key=acceleratorKeyForPlatform(accelerator,this.platform)
      if(keys.has(key))throw new Error('快捷键冲突：'+accelerator)
      keys.add(key)
      prepared.set(id,{id,label:'窗口管理 · '+action,description:'窗口分屏',defaultKey:'',defaultAccelerator:accelerator})
    }
    if(!prepared.size&&!this.layoutDefinitions.size)return
    const previous=this.layoutDefinitions
    const replace=(next:Map<GlobalShortcutId,GlobalShortcutDefinition>)=>{
      for(const id of this.layoutDefinitions.keys()){this.items.delete(id);this.lastTriggerAt.delete(id)}
      this.layoutDefinitions=next
      for(const [id,def] of next)this.items.set(id,{enabled:true,accelerator:def.defaultAccelerator})
      this.syncRegistrations()
    }
    replace(prepared)
    const blocked=[...prepared.keys()].find(id=>!this.statusMap.get(id)?.registered)
    if(blocked&&!this.isPaused()){
      replace(previous)
      throw new Error('系统无法注册 '+prepared.get(blocked)?.defaultAccelerator+'，请更换组合键')
    }
  }

  // External system apps launched from the floating orb share conflict checks,
  // pause-for-recording, and native macOS CGEventTap priority without polluting global-shortcuts.json.
  setExternalAppBindings(
    apps: ReadonlyArray<{ id: string; name: string; shortcut?: string }>,
    options?: { strict?: boolean }
  ): void {
    const prepared = new Map<GlobalShortcutId, GlobalShortcutDefinition>()
    const keys = new Set<string>()
    for (const def of this.configuredDefinitions()) {
      if (this.externalAppDefinitions.has(def.id)) continue
      const item = this.items.get(def.id)
      if (item?.enabled) keys.add(acceleratorKeyForPlatform(item.accelerator, this.platform))
    }
    for (const appItem of apps) {
      const raw = appItem.shortcut?.trim()
      if (!raw) continue
      const id = `plugin:sysapp.${appItem.id}` as GlobalShortcutId
      let accelerator: string
      try {
        accelerator = normalizeGlobalAccelerator(raw)
      } catch (err) {
        if (options?.strict) throw err
        continue
      }
      const key = acceleratorKeyForPlatform(accelerator, this.platform)
      if (keys.has(key)) {
        if (options?.strict) throw new Error(`快捷键冲突：${accelerator}`)
        continue
      }
      keys.add(key)
      prepared.set(id, {
        id,
        label: `应用 · ${appItem.name}`,
        description: '快捷工作台系统应用',
        defaultKey: '',
        defaultAccelerator: accelerator
      })
    }
    if (!prepared.size && !this.externalAppDefinitions.size) return
    const previous = this.externalAppDefinitions
    const replace = (next: Map<GlobalShortcutId, GlobalShortcutDefinition>) => {
      for (const id of this.externalAppDefinitions.keys()) {
        this.items.delete(id)
        this.lastTriggerAt.delete(id)
      }
      this.externalAppDefinitions = next
      for (const [id, def] of next) {
        this.items.set(id, { enabled: true, accelerator: def.defaultAccelerator })
      }
      this.syncRegistrations()
    }
    replace(prepared)
    if (options?.strict && !this.isPaused()) {
      const blocked = [...prepared.keys()].find((id) => !this.statusMap.get(id)?.registered)
      if (blocked) {
        const failed = prepared.get(blocked)
        replace(previous)
        throw new Error(`系统无法注册 ${failed?.defaultAccelerator ?? ''}，可能已被其他软件占用`)
      }
    }
  }

  private getDefinition(id: GlobalShortcutId): GlobalShortcutDefinition | undefined {
    return (
      DEFINITION_MAP.get(id) ??
      this.pluginDefinitions.get(id) ??
      this.layoutDefinitions.get(id) ??
      this.externalAppDefinitions.get(id)
    )
  }

  private *configuredDefinitions(): IterableIterator<GlobalShortcutDefinition> {
    for (const def of GLOBAL_SHORTCUT_DEFINITIONS) if (!this.disabledBuiltinShortcuts.has(def.id)) yield def
    yield* this.layoutDefinitions.values()
    yield* this.externalAppDefinitions.values()
    for (const def of this.pluginDefinitions.values()) {
      if (this.items.has(def.id)) yield def
    }
  }

  private saveToDisk(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
      const payload: PersistedShortcutsFile = {
        version: 1,
        highPriorityEnabled: this.highPriorityEnabled,
        items: {}
      }
      for (const [id, item] of this.items.entries()) {
        if (this.layoutDefinitions.has(id) || this.externalAppDefinitions.has(id)) continue
        payload.items[id] = { accelerator: item.accelerator, enabled: item.enabled }
      }
      const tmp = `${this.filePath}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8')
      try {
        renameSyncWithRetry(tmp, this.filePath)
      } catch (err) {
        try {
          if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
        } catch {
          // ignore temp cleanup failure
        }
        throw err
      }
    } catch {
      // ignore persistence errors in read-only edge cases
    }
  }

  private isTapActive(): boolean {
    if (this.platform !== 'darwin' || !this.highPriorityEnabled || !this.deps.highPriorityTap) return false
    const st = this.deps.highPriorityTap.getStatus()
    return st.available && st.trusted && st.active && !this.isPaused()
  }

  private dispatchTrigger(id: GlobalShortcutId, engine: GlobalShortcutEngine): void {
    const def = this.getDefinition(id)
    if (this.isPaused() || this.disabledBuiltinShortcuts.has(id) || !def || !this.items.get(id)?.enabled) return
    const now = Date.now()
    const prev = this.lastTriggerAt.get(id) ?? 0
    if (now - prev < 180) return
    this.lastTriggerAt.set(id, now)
    // Always execute the user's hotkey action FIRST with zero synchronous menu/IPC overhead
    this.deps.onTrigger(id)
    this.lastTriggered = { id, label: def.label, engine, at: now }
    setImmediate(() => {
      this.deps.onChanged?.(this.getState())
    })
  }

  private unregisterElectronInternal(): void {
    for (const accel of this.registeredAccelerators.values()) {
      try {
        this.deps.unregisterAccelerator(accel)
      } catch {
        // ignore
      }
    }
    this.registeredAccelerators.clear()
    this.statusMap.clear()
  }

  private collectTapBindings(): {
    bindings: MacEventTapBinding[]
    duplicates: Map<GlobalShortcutId, GlobalShortcutDefinition>
    unmapped: Set<GlobalShortcutId>
  } {
    const claimedKeys = new Map<string, GlobalShortcutDefinition>()
    const duplicates = new Map<GlobalShortcutId, GlobalShortcutDefinition>()
    const unmapped = new Set<GlobalShortcutId>()
    const bindings: MacEventTapBinding[] = []

    for (const def of this.configuredDefinitions()) {
      const item = this.items.get(def.id)
      if (!item || !item.enabled || !item.accelerator) continue
      const cmpKey = acceleratorKeyForPlatform(item.accelerator, this.platform)
      const dup = claimedKeys.get(cmpKey)
      if (dup) {
        duplicates.set(def.id, dup)
        continue
      }
      claimedKeys.set(cmpKey, def)
      const spec = acceleratorToMacEventTapSpec(def.id, item.accelerator, this.platform)
      if (spec) {
        bindings.push(spec)
      } else {
        unmapped.add(def.id)
      }
    }
    return { bindings, duplicates, unmapped }
  }

  private syncRegistrations(recreateTap = false): GlobalShortcutsState {
    this.unregisterElectronInternal()

    if (this.isPaused()) {
      this.deps.highPriorityTap?.setPaused(true)
      const state = this.getState()
      this.deps.onChanged?.(state)
      return state
    }

    const tap = this.deps.highPriorityTap
    const { bindings, duplicates, unmapped } = this.collectTapBindings()

    if (tap) {
      const trusted = this.deps.isAccessibilityTrusted ? this.deps.isAccessibilityTrusted() : true
      const hasMouseBinding = bindings.some((b) => b.kind === 'mouse')
      const shouldRunTap =
        this.platform === 'win32'
          ? hasMouseBinding
          : this.highPriorityEnabled && trusted
      if (shouldRunTap) {
        tap.setPaused(false)
        tap.configure(this.platform === 'win32' ? bindings.filter((b) => b.kind === 'mouse') : bindings)
        if (recreateTap) {
          tap.reclaim()
        }
      } else {
        if (typeof tap.suspend === 'function') {
          tap.suspend()
        } else {
          tap.configure([])
          tap.setPaused(true)
        }
      }
    }

    const useTap = this.isTapActive()
    const tapStatus = tap?.getStatus()
    const mouseTapUsable = Boolean(
      tap &&
        tapStatus?.available &&
        (this.platform === 'win32' ? true : this.highPriorityEnabled && tapStatus.trusted && tapStatus.active)
    )
    const claimedKeys = new Map<string, GlobalShortcutDefinition>()

    for (const def of this.configuredDefinitions()) {
      const item = this.items.get(def.id)
      if (!item || !item.enabled || !item.accelerator) {
        this.statusMap.set(def.id, { registered: false, conflictWith: null, error: null })
        continue
      }

      const dup = duplicates.get(def.id)
      if (dup) {
        this.statusMap.set(def.id, {
          registered: false,
          conflictWith: dup.label,
          error: `与「${dup.label}」冲突`
        })
        continue
      }

      const isMouse = isMouseShortcutAccelerator(item.accelerator)
      if (isMouse) {
        if (mouseTapUsable && !unmapped.has(def.id)) {
          this.statusMap.set(def.id, { registered: true, conflictWith: null, error: null })
        } else {
          const msg =
            this.platform === 'darwin'
              ? '鼠标快捷键需开启「增强快捷键监听」并授权辅助功能'
              : this.platform === 'win32'
                ? 'Windows 鼠标热键辅助进程未就绪'
                : '当前系统暂不支持全局鼠标快捷键'
          this.statusMap.set(def.id, {
            registered: false,
            conflictWith: null,
            error: msg
          })
        }
        continue
      }

      if (useTap && this.platform !== 'win32' && !unmapped.has(def.id)) {
        this.statusMap.set(def.id, { registered: true, conflictWith: null, error: null })
        continue
      }

      const cmpKey = acceleratorKeyForPlatform(item.accelerator, this.platform)
      const duplicateOwner = claimedKeys.get(cmpKey)
      if (duplicateOwner) {
        this.statusMap.set(def.id, {
          registered: false,
          conflictWith: duplicateOwner.label,
          error: `与「${duplicateOwner.label}」冲突`
        })
        continue
      }

      let ok = false
      let errMsg: string | null = null
      try {
        ok = this.deps.registerAccelerator(item.accelerator, () => {
          this.dispatchTrigger(def.id, 'electron')
        })
      } catch (err) {
        ok = false
        errMsg = err instanceof Error ? err.message : String(err)
      }

      if (ok) {
        claimedKeys.set(cmpKey, def)
        this.registeredAccelerators.set(def.id, item.accelerator)
        this.statusMap.set(def.id, { registered: true, conflictWith: null, error: null })
      } else {
        this.statusMap.set(def.id, {
          registered: false,
          conflictWith: null,
          error: errMsg || '可能被其他软件或系统占用，请更换组合键'
        })
      }
    }

    const state = this.getState()
    this.deps.onChanged?.(state)
    return state
  }

  registerAll(): GlobalShortcutsState {
    return this.syncRegistrations(false)
  }

  /**
   * Actively re-claims top priority: recreates CGEventTap at kCGHeadInsertEventTap on macOS
   * and re-registers Electron globalShortcut fallback (useful after wake/unlock or app launches).
   */
  reclaimAll(): GlobalShortcutsState {
    return this.syncRegistrations(true)
  }

  handleTapTriggered(id: GlobalShortcutId): void {
    this.dispatchTrigger(id, 'event-tap')
  }

  handleTapStatusChanged(): GlobalShortcutsState {
    const st = this.deps.highPriorityTap?.getStatus()
    const snap = st ? `${st.available}:${st.trusted}:${st.active}` : ''
    if (snap === this.lastTapSnapshot) {
      return this.getState()
    }
    this.lastTapSnapshot = snap
    return this.syncRegistrations(false)
  }

  refreshHighPriorityStatus(): void {
    if (!this.highPriorityEnabled || this.isPaused()) return
    if (this.deps.isAccessibilityTrusted && !this.deps.isAccessibilityTrusted()) {
      if (this.isTapActive()) {
        // Accessibility permission was revoked while tap was running -> fall back to Electron shortcuts immediately
        this.deps.highPriorityTap?.suspend?.()
      }
      return
    }
    if (!this.isTapActive()) {
      // Accessibility was just granted while running -> immediately spawn & configure the native helper
      this.syncRegistrations(false)
      return
    }
    this.deps.highPriorityTap?.refreshStatus()
  }

  /** Fast O(1) pause check without querying macOS Accessibility XPC or allocating state objects. */
  isPaused(): boolean {
    return this.pauseOwners.size > 0
  }

  /** Returns true if any enabled global shortcut is bound to the given accelerator on this platform. */
  hasActiveAccelerator(accelerator: string): boolean {
    if (this.isPaused()) return false
    let targetKey: string
    try {
      targetKey = acceleratorKeyForPlatform(normalizeGlobalAccelerator(accelerator), this.platform)
    } catch {
      return false
    }
    for (const def of this.configuredDefinitions()) {
      const item = this.items.get(def.id)
      if (!item?.enabled || !item.accelerator) continue
      if (acceleratorKeyForPlatform(item.accelerator, this.platform) === targetKey) {
        return true
      }
    }
    return false
  }

  /** Returns true when at least one enabled shortcut failed OS registration (excluding internal duplicates). */
  hasFailedEnabledRegistrations(): boolean {
    if (this.isPaused()) return false
    for (const def of this.configuredDefinitions()) {
      const item = this.items.get(def.id)
      if (!item?.enabled || !item.accelerator) continue
      const st = this.statusMap.get(def.id)
      if (!st?.registered && !st?.conflictWith) return true
    }
    return false
  }

  setHighPriorityEnabled(enabled: boolean): GlobalShortcutsState {
    this.highPriorityEnabled = Boolean(enabled)
    this.saveToDisk()
    return this.syncRegistrations(this.highPriorityEnabled)
  }

  getState(): GlobalShortcutsState {
    const tapStatus = this.deps.highPriorityTap?.getStatus()
    const highPrioritySupported = Boolean(this.platform === 'darwin' && tapStatus?.available)
    const accessibilityTrusted = Boolean(
      this.deps.isAccessibilityTrusted?.() ?? tapStatus?.trusted ?? false
    )
    const engine: GlobalShortcutEngine = this.isTapActive() ? 'event-tap' : 'electron'

    const entries: GlobalShortcutEntry[] = []
    const seen = new Set<GlobalShortcutId>()
    for (const def of GLOBAL_SHORTCUT_DEFINITIONS) {
      if (this.disabledBuiltinShortcuts.has(def.id)) continue
      seen.add(def.id)
      entries.push(this.createEntry(def))
    }
    for (const def of this.pluginDefinitions.values()) {
      if (seen.has(def.id)) continue
      seen.add(def.id)
      entries.push(this.createEntry(def))
    }
    return {
      items: entries,
      paused: this.isPaused(),
      platform: this.platform,
      engine,
      highPrioritySupported,
      highPriorityEnabled: this.highPriorityEnabled,
      accessibilityTrusted,
      lastTriggered: this.lastTriggered
    }
  }

  getEntry(id: GlobalShortcutId): GlobalShortcutEntry | undefined {
    const def = this.getDefinition(id)
    return def ? this.createEntry(def) : undefined
  }

  private createEntry(def: GlobalShortcutDefinition): GlobalShortcutEntry {
    const defaultAccel = this.defaultAcceleratorFor(def)
    const item = this.items.get(def.id) ?? {
      accelerator: defaultAccel,
      enabled: Boolean(defaultAccel)
    }
    const st = this.statusMap.get(def.id) ?? {
      registered: false,
      conflictWith: null,
      error: null
    }
    return {
      id: def.id,
      label: def.label,
      description: def.description,
      accelerator: item.accelerator,
      defaultAccelerator: defaultAccel,
      enabled: item.enabled,
      registered: st.registered,
      conflictWith: st.conflictWith,
      error: st.error
    }
  }

  updateItem(id: GlobalShortcutId, patch: GlobalShortcutUpdatePatch): GlobalShortcutsState {
    if (this.layoutDefinitions.has(id)) throw new Error('请在窗口管理面板修改分屏快捷键')
    if (this.externalAppDefinitions.has(id)) throw new Error('请在快捷工作台设置中修改应用快捷键')
    if (!this.getDefinition(id)) {
      throw new Error(`未知全局快捷键项：${id}`)
    }
    if (patch.accelerator === '' && isPluginShortcutId(id)) {
      this.items.delete(id)
      this.saveToDisk()
      return this.syncRegistrations(false)
    }
    const prev = this.items.get(id) ?? { accelerator: '', enabled: false }
    const nextAccelerator =
      patch.accelerator !== undefined
        ? normalizeGlobalAccelerator(patch.accelerator)
        : prev.accelerator
    const nextEnabled = patch.enabled !== undefined ? Boolean(patch.enabled) : prev.enabled

    if (nextEnabled) {
      if (!nextAccelerator) throw new Error('请先录制快捷键')
      const nextKey = acceleratorKeyForPlatform(nextAccelerator, this.platform)
      for (const def of this.configuredDefinitions()) {
        if (def.id === id) continue
        const other = this.items.get(def.id)
        if (other && other.enabled) {
          if (acceleratorKeyForPlatform(other.accelerator, this.platform) === nextKey) {
            throw new Error(`该快捷键已被「${def.label}」使用，请换一个组合键`)
          }
        }
      }
    }

    if (!nextAccelerator) return this.getState()
    this.items.set(id, { accelerator: nextAccelerator, enabled: nextEnabled })
    this.saveToDisk()
    return this.syncRegistrations(false)
  }

  syncExternalAccelerator(id: GlobalShortcutId, accelerator: string): GlobalShortcutsState {
    return this.updateItem(id, { accelerator, enabled: true })
  }

  applyPrefixPreset(prefix: GlobalShortcutPrefix): GlobalShortcutsState {
    if (!VALID_PREFIXES.has(prefix)) {
      throw new Error(`不支持的快捷键前缀：${prefix}`)
    }
    const bindings = GLOBAL_SHORTCUT_DEFINITIONS.map((def) => ({
      id: def.id, accelerator: normalizeGlobalAccelerator(`${prefix}+${def.defaultKey}`),
      enabled: this.items.get(def.id)?.enabled ?? true
    }))
    const presetKeys = new Set(bindings.filter((item) => item.enabled)
      .map(({ accelerator }) => acceleratorKeyForPlatform(accelerator, this.platform)))
    for (const def of [
      ...this.pluginDefinitions.values(),
      ...this.layoutDefinitions.values(),
      ...this.externalAppDefinitions.values()
    ]) {
      const item = this.items.get(def.id)
      if (item?.enabled && presetKeys.has(acceleratorKeyForPlatform(item.accelerator, this.platform))) {
        throw new Error(`该前缀与「${def.label}」的快捷键冲突`)
      }
    }
    for (const { id, accelerator, enabled } of bindings) this.items.set(id, { accelerator, enabled })
    this.saveToDisk()
    return this.syncRegistrations(false)
  }

  resetDefaults(): GlobalShortcutsState {
    this.items.clear()
    for (const [id, def] of this.layoutDefinitions) {
      this.items.set(id, { enabled: true, accelerator: def.defaultAccelerator })
    }
    for (const [id, def] of this.externalAppDefinitions) {
      this.items.set(id, { enabled: true, accelerator: def.defaultAccelerator })
    }
    for (const def of GLOBAL_SHORTCUT_DEFINITIONS) {
      this.items.set(def.id, {
        accelerator: this.defaultAcceleratorFor(def),
        enabled: true
      })
    }
    this.saveToDisk()
    return this.syncRegistrations(false)
  }

  setPaused(paused: boolean, owner: number | 'main' = 'main'): GlobalShortcutsState {
    const wasPaused = this.isPaused()
    if (paused) this.pauseOwners.add(owner)
    else this.pauseOwners.delete(owner)
    if (wasPaused === this.isPaused()) {
      return this.getState()
    }
    return this.syncRegistrations(false)
  }

  trigger(id: GlobalShortcutId): boolean {
    if (!this.getDefinition(id)) return false
    this.deps.onTrigger(id)
    return true
  }

  destroy(): void {
    this.pauseOwners.add('main')
    this.unregisterElectronInternal()
    this.deps.highPriorityTap?.stop()
  }
}
