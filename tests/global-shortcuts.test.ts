import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  GLOBAL_SHORTCUT_DEFINITIONS,
  GlobalShortcutManager,
  normalizeGlobalAccelerator,
  type HighPriorityTapAdapter
} from '../src/main/core/globalShortcutManager'
import { acceleratorToMacEventTapSpec, type MacEventTapBinding } from '../src/main/core/macEventTapBridge'
import { matchesHotkey } from '../src/renderer/src/utils/hotkeyMatch'
import { keyboardEventToAccelerator } from '../src/renderer/src/utils/screenshotAnnotation'
import { pluginShortcutId } from '../src/shared/pluginShortcuts'
import { formatShortcut } from '../src/shared/shortcutFormat'
import type { GlobalShortcutId, InstalledPluginRecord } from '../src/shared/types'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `mv-shortcuts-${prefix}-`))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('GlobalShortcutManager & Cross-IME Hotkey Matching', () => {
  it('normalizes valid global accelerators and rejects invalid combinations', () => {
    expect(normalizeGlobalAccelerator('option+shift+a')).toBe('Alt+Shift+A')
    expect(normalizeGlobalAccelerator('ctrl+alt+k')).toBe('Control+Alt+K')
    expect(normalizeGlobalAccelerator('cmd+ctrl+space')).toBe('Command+Control+Space')
    expect(normalizeGlobalAccelerator('f1')).toBe('F1')

    expect(() => normalizeGlobalAccelerator('')).toThrow()
    expect(() => normalizeGlobalAccelerator('Alt+Shift')).toThrow()
    expect(() => normalizeGlobalAccelerator('A')).toThrow()
    expect(() => normalizeGlobalAccelerator('Alt+A+B')).toThrow()
  })

  it('registers all global shortcuts, triggers actions, persists updates, and rejects duplicates', () => {
    const dir = makeTempDir('manager')
    const registered = new Map<string, () => void>()
    const triggered: GlobalShortcutId[] = []

    const createManager = () =>
      new GlobalShortcutManager({
        userDataDir: dir,
        platform: 'darwin',
        registerAccelerator: (accel, cb) => {
          if (registered.has(accel)) return false
          registered.set(accel, cb)
          return true
        },
        unregisterAccelerator: (accel) => {
          registered.delete(accel)
        },
        onTrigger: (id) => {
          triggered.push(id)
        }
      })

    const manager = createManager()
    const initial = manager.registerAll()
    expect(initial.items).toHaveLength(GLOBAL_SHORTCUT_DEFINITIONS.length)
    expect(initial.items.every((item) => item.enabled && item.registered)).toBe(true)
    expect(registered.size).toBe(GLOBAL_SHORTCUT_DEFINITIONS.length)

    // Trigger via OS callback
    registered.get('Alt+Shift+K')?.()
    registered.get('Alt+Shift+J')?.()
    registered.get('Alt+Shift+C')?.()
    expect(triggered).toEqual(['quickSearch', 'openJsonTool', 'openClipboardHistory'])

    // Reject duplicate accelerator against another enabled shortcut
    expect(() => manager.updateItem('newNote', { accelerator: 'Alt+Shift+K' })).toThrow(/冲突|已被/)

    // Prefix presets preserve each shortcut's main key.
    const switched = manager.applyPrefixPreset('Control+Alt')
    expect(switched.items.find((i) => i.id === 'screenshotCapture')?.accelerator).toBe('Control+Alt+A')
    expect(switched.items.find((i) => i.id === 'toggleWidget')?.accelerator).toBe('Control+Alt+Space')
    expect(switched.items.find((i) => i.id === 'quickSearch')?.accelerator).toBe('Control+Alt+K')
    expect(registered.has('Control+Alt+K')).toBe(true)
    expect(registered.has('Alt+Shift+K')).toBe(false)

    // Pause during key recording unregisters all OS hotkeys; resume restores them
    const paused = manager.setPaused(true)
    expect(paused.paused).toBe(true)
    expect(registered.size).toBe(0)

    const resumed = manager.setPaused(false)
    expect(resumed.paused).toBe(false)
    expect(registered.size).toBe(GLOBAL_SHORTCUT_DEFINITIONS.length)

    // Reload from disk preserves custom preset & disabled state
    manager.updateItem('openSqlTool', { enabled: false })
    manager.destroy()
    expect(registered.size).toBe(0)

    const reloaded = createManager()
    const reloadedState = reloaded.registerAll()
    expect(reloadedState.items.find((i) => i.id === 'quickSearch')?.accelerator).toBe('Control+Alt+K')
    expect(reloadedState.items.find((i) => i.id === 'openSqlTool')?.enabled).toBe(false)
    expect(reloadedState.items.find((i) => i.id === 'openSqlTool')?.registered).toBe(false)
    reloaded.destroy()
  })

  it.each(['darwin', 'win32'] as const)('ignores the old clipboard-pin shortcut after an upgrade on %s', (platform) => {
    const dir = makeTempDir('upgrade')
    const removedId = 'screenshotPinClipboard'
    const legacyKey = 'Alt+Shift+V'
    const configPath = path.join(dir, 'global-shortcuts.json')
    fs.writeFileSync(configPath, JSON.stringify({
      version: 1,
      items: {
        [removedId]: { accelerator: legacyKey, enabled: true },
        screenshotCapture: { accelerator: 'Alt+F2', enabled: true }
      }
    }))

    const registered = new Set<string>()
    const triggered: GlobalShortcutId[] = []
    const manager = new GlobalShortcutManager({
      userDataDir: dir,
      platform,
      registerAccelerator: (accelerator) => { registered.add(accelerator); return true },
      unregisterAccelerator: (accelerator) => { registered.delete(accelerator) },
      onTrigger: (id) => triggered.push(id)
    })
    const state = manager.registerAll()
    expect(state.items.map(({ id }) => id)).not.toContain(removedId)
    expect(registered.has(legacyKey)).toBe(false)
    expect(registered.has('Alt+F2')).toBe(true)
    expect(manager.trigger(removedId as GlobalShortcutId)).toBe(false)
    expect(triggered).toEqual([])

    manager.updateItem('quickSearch', { accelerator: legacyKey })
    const saved = JSON.parse(fs.readFileSync(configPath, 'utf8'))
    expect(saved.items[removedId]).toBeUndefined()
    expect(saved.items.quickSearch.accelerator).toBe(legacyKey)
    manager.destroy()
  })

  it('reports OS-occupied accelerators cleanly without blocking remaining shortcuts', () => {
    const dir = makeTempDir('conflict')
    const manager = new GlobalShortcutManager({
      userDataDir: dir,
      platform: 'darwin',
      registerAccelerator: (accel) => accel !== 'Alt+Shift+A',
      unregisterAccelerator: () => undefined,
      onTrigger: () => undefined
    })
    const state = manager.registerAll()
    const capture = state.items.find((i) => i.id === 'screenshotCapture')
    const search = state.items.find((i) => i.id === 'quickSearch')
    expect(capture?.registered).toBe(false)
    expect(capture?.error).toBeTruthy()
    expect(search?.registered).toBe(true)
    manager.destroy()
  })

  it('registers custom plugin shortcuts, preserves them across restart, and releases them for inactive plugins', () => {
    const dir = makeTempDir('plugins')
    const registered = new Map<string, () => void>()
    const triggered: GlobalShortcutId[] = []
    const plugin: InstalledPluginRecord = {
      manifest: {
        id: 'web.example', kind: 'web-tool', name: '示例网站', webUrl: 'https://example.test/',
        version: '1.0.0', author: 'Xuesong Tang', description: '', icon: 'code', category: 'developer'
      },
      installedAt: 1, enabled: true, pinned: false, builtin: false
    }
    const makeManager = () => new GlobalShortcutManager({
      userDataDir: dir,
      platform: 'darwin',
      registerAccelerator: (accelerator, callback) => {
        registered.set(accelerator, callback)
        return true
      },
      unregisterAccelerator: (accelerator) => { registered.delete(accelerator) },
      onTrigger: (id) => triggered.push(id)
    })
    const id = pluginShortcutId(plugin.manifest.id)
    const accelerator = 'Control+Alt+K'
    const manager = makeManager()
    expect(pluginShortcutId('builtin.json-workbench')).toBe('openJsonTool')
    expect(() => manager.updateItem(id, { accelerator, enabled: true })).toThrow()
    manager.refreshPluginBindings([plugin])
    // Enabled plugins appear in GlobalShortcutsState even before a shortcut is recorded
    expect(manager.getState().items.find((i) => i.id === id)).toMatchObject({
      id,
      label: '打开 示例网站',
      accelerator: '',
      enabled: false,
      registered: false
    })
    expect(() => manager.updateItem(id, { accelerator: 'Alt+Shift+K', enabled: true })).toThrow(/已被/)
    manager.updateItem(id, { accelerator, enabled: true })
    expect(() => manager.applyPrefixPreset('Control+Alt')).toThrow(/示例网站/)
    registered.get(accelerator)?.()
    expect(triggered).toEqual([id])
    manager.destroy()

    const reopened = makeManager()
    reopened.refreshPluginBindings([plugin])
    expect(reopened.getEntry(id)).toMatchObject({ accelerator, registered: true })
    reopened.refreshPluginBindings([{ ...plugin, enabled: false }])
    expect(registered.has(accelerator)).toBe(false)
    expect(reopened.getState().items.some((i) => i.id === id)).toBe(false)
    reopened.refreshPluginBindings([plugin])
    expect(registered.has(accelerator)).toBe(true)
    // Clearing a plugin shortcut unregisters it while keeping the enabled plugin visible
    const cleared = reopened.updateItem(id, { accelerator: '', enabled: false })
    expect(registered.has(accelerator)).toBe(false)
    expect(cleared.items.find((i) => i.id === id)).toMatchObject({
      id,
      accelerator: '',
      enabled: false,
      registered: false
    })
    reopened.updateItem(id, { accelerator, enabled: true })
    reopened.resetDefaults()
    expect(registered.has(accelerator)).toBe(false)
    reopened.destroy()
  })

  it('resumes shortcuts after every shortcut recorder has released its pause', () => {
    const dir = makeTempDir('pause')
    const manager = new GlobalShortcutManager({
      userDataDir: dir,
      registerAccelerator: () => true,
      unregisterAccelerator: () => undefined,
      onTrigger: () => undefined
    })
    manager.registerAll()
    manager.setPaused(true, 1)
    manager.setPaused(true, 2)
    expect(manager.setPaused(false, 1).paused).toBe(true)
    const resumed = manager.setPaused(false, 2)
    expect(resumed.paused).toBe(false)
    expect(resumed.items.every((item) => item.registered)).toBe(true)
    manager.destroy()
  })

  it('matches in-app hotkeys via physical KeyboardEvent.code under Chinese IME (Sogou) and macOS Option symbols', () => {
    const makeEvt = (init: Partial<KeyboardEvent>) =>
      ({
        key: '',
        code: '',
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        ...init
      }) as KeyboardEvent

    // Sogou Pinyin fullwidth comma: Cmd+, -> key === '，', code === 'Comma'
    expect(matchesHotkey(makeEvt({ key: '，', code: 'Comma', metaKey: true }), 'Mod+,')).toBe(true)
    // Sogou Pinyin fullwidth slash: Cmd+/ -> key === '、', code === 'Slash'
    expect(matchesHotkey(makeEvt({ key: '、', code: 'Slash', metaKey: true }), 'Mod+/')).toBe(true)
    // Sogou Pinyin fullwidth backslash: Cmd+\ -> key === '、', code === 'Backslash'
    expect(matchesHotkey(makeEvt({ key: '、', code: 'Backslash', metaKey: true }), 'Mod+\\')).toBe(true)
    // Sogou Pinyin fullwidth bracket: Cmd+[ -> key === '【', code === 'BracketLeft'
    expect(matchesHotkey(makeEvt({ key: '【', code: 'BracketLeft', metaKey: true }), 'Mod+[')).toBe(true)
    // macOS Option+I -> key === 'ˆ', code === 'KeyI'
    expect(matchesHotkey(makeEvt({ key: 'ˆ', code: 'KeyI', metaKey: true, altKey: true }), 'Mod+Alt+I')).toBe(true)
    // macOS non-breaking space
    expect(matchesHotkey(makeEvt({ key: '\u00a0', code: 'Space' }), 'Space')).toBe(true)
  })

  it('records Electron accelerators cleanly even when Chinese IME emits key="Process"', () => {
    expect(
      keyboardEventToAccelerator(
        { key: 'Process', code: 'KeyK', ctrlKey: true, altKey: true },
        true
      )
    ).toBe('Control+Alt+K')
    expect(
      keyboardEventToAccelerator({ key: 'Process', code: 'F1' }, true)
    ).toBe('F1')
    expect(
      keyboardEventToAccelerator({ key: 'Process', code: 'ShiftLeft', shiftKey: true }, true)
    ).toBeNull()
  })

  it('maps accelerators to macOS CGEventTap physical virtual keyCodes accurately', () => {
    expect(acceleratorToMacEventTapSpec('screenshotCapture', 'Control+Alt+A')).toEqual({
      id: 'screenshotCapture',
      kind: 'key',
      keyCode: 0,
      cmd: false,
      ctrl: true,
      alt: true,
      shift: false
    })
    expect(acceleratorToMacEventTapSpec('toggleWidget', 'Command+Control+Space')).toEqual({
      id: 'toggleWidget',
      kind: 'key',
      keyCode: 49,
      cmd: true,
      ctrl: true,
      alt: false,
      shift: false
    })
    expect(acceleratorToMacEventTapSpec('quickSearch', 'F1')).toEqual({
      id: 'quickSearch',
      kind: 'key',
      keyCode: 122,
      cmd: false,
      ctrl: false,
      alt: false,
      shift: false
    })
  })

  it('upgrades to macOS CGEventTap highest-priority engine without double-registering Electron globalShortcut, and falls back seamlessly', () => {
    const dir = makeTempDir('tap-engine')
    const electronRegistered = new Set<string>()
    const triggered: GlobalShortcutId[] = []
    let tapTrusted = false
    let tapActive = false
    let tapPaused = false
    let tapBindingsCount = 0
    let reclaimCalls = 0

    const mockTap: HighPriorityTapAdapter = {
      getStatus: () => ({
        available: true,
        trusted: tapTrusted,
        active: tapActive && !tapPaused,
        paused: tapPaused,
        count: tapActive && !tapPaused ? tapBindingsCount : 0
      }),
      configure: (bindings) => {
        tapBindingsCount = bindings.length
        tapActive = tapTrusted && bindings.length > 0
      },
      setPaused: (paused) => {
        tapPaused = paused
      },
      reclaim: () => {
        reclaimCalls++
        tapActive = tapTrusted && tapBindingsCount > 0
      },
      refreshStatus: () => undefined,
      stop: () => {
        tapActive = false
      }
    }

    const manager = new GlobalShortcutManager({
      userDataDir: dir,
      platform: 'darwin',
      registerAccelerator: (accel) => {
        electronRegistered.add(accel)
        return true
      },
      unregisterAccelerator: (accel) => {
        electronRegistered.delete(accel)
      },
      onTrigger: (id) => triggered.push(id),
      isAccessibilityTrusted: () => tapTrusted,
      highPriorityTap: mockTap
    })

    // Without Accessibility permission: seamlessly falls back to Electron globalShortcut
    const fallbackState = manager.registerAll()
    expect(fallbackState.engine).toBe('electron')
    expect(fallbackState.highPrioritySupported).toBe(true)
    expect(fallbackState.accessibilityTrusted).toBe(false)
    expect(electronRegistered.size).toBe(GLOBAL_SHORTCUT_DEFINITIONS.length)

    // User grants Accessibility -> refreshHighPriorityStatus immediately auto-wakes CGEventTap with zero restart
    tapTrusted = true
    manager.refreshHighPriorityStatus()
    expect(manager.getState().engine).toBe('event-tap')
    expect(electronRegistered.size).toBe(0)

    // Manual reclaim still works cleanly
    const upgradedState = manager.reclaimAll()
    expect(reclaimCalls).toBe(1)
    expect(upgradedState.engine).toBe('event-tap')
    expect(upgradedState.accessibilityTrusted).toBe(true)
    expect(upgradedState.items.every((i) => i.registered)).toBe(true)
    expect(electronRegistered.size).toBe(0)

    // Command+Control preset applies cleanly
    const ccState = manager.applyPrefixPreset('Command+Control')
    expect(ccState.items.find((i) => i.id === 'quickSearch')?.accelerator).toBe('Command+Control+K')

    // Deduplicates rapid double-triggers within 180ms
    manager.handleTapTriggered('quickSearch')
    manager.handleTapTriggered('quickSearch')
    expect(triggered).toEqual(['quickSearch'])

    // Disabling high-priority mode falls back to Electron cleanly
    const standardState = manager.setHighPriorityEnabled(false)
    expect(standardState.engine).toBe('electron')
    expect(electronRegistered.size).toBe(GLOBAL_SHORTCUT_DEFINITIONS.length)
    manager.destroy()
  })

  it('normalizes, formats, maps, and registers mouse shortcuts without Electron globalShortcut', () => {
    expect(normalizeGlobalAccelerator('MouseMiddle')).toBe('MouseMiddle')
    expect(normalizeGlobalAccelerator('middleclick')).toBe('MouseMiddle')
    expect(normalizeGlobalAccelerator('xbutton1')).toBe('Mouse4')
    expect(normalizeGlobalAccelerator('xbutton2')).toBe('Mouse5')
    expect(normalizeGlobalAccelerator('cmd+mouse4')).toBe('Command+Mouse4')
    expect(normalizeGlobalAccelerator('ctrl+shift+mouse5')).toBe('Control+Shift+Mouse5')
    expect(() => normalizeGlobalAccelerator('MouseLeft')).toThrow()
    expect(() => normalizeGlobalAccelerator('MouseRight')).toThrow()

    expect(acceleratorToMacEventTapSpec('quickSearch', 'MouseMiddle')).toEqual({
      id: 'quickSearch',
      kind: 'mouse',
      keyCode: -1,
      mouseButton: 2,
      cmd: false,
      ctrl: false,
      alt: false,
      shift: false
    })
    expect(acceleratorToMacEventTapSpec('quickSearch', 'Command+Mouse4')).toEqual({
      id: 'quickSearch',
      kind: 'mouse',
      keyCode: -1,
      mouseButton: 3,
      cmd: true,
      ctrl: false,
      alt: false,
      shift: false
    })
    expect(acceleratorToMacEventTapSpec('quickSearch', 'Control+Shift+Mouse5')).toEqual({
      id: 'quickSearch',
      kind: 'mouse',
      keyCode: -1,
      mouseButton: 4,
      cmd: false,
      ctrl: true,
      alt: false,
      shift: true
    })
    expect(acceleratorToMacEventTapSpec('quickSearch', 'CommandOrControl+Mouse4', 'win32')).toEqual({
      id: 'quickSearch',
      kind: 'mouse',
      keyCode: -1,
      mouseButton: 3,
      cmd: false,
      ctrl: true,
      alt: false,
      shift: false
    })

    expect(formatShortcut('MouseMiddle', true)).toBe('鼠标中键')
    expect(formatShortcut('Command+Mouse4', true)).toBe('⌘鼠标侧键1')
    expect(formatShortcut('Control+Shift+Mouse5', false)).toBe('Ctrl+Shift+鼠标侧键2')

    const dir = makeTempDir('mouse')
    const electronRegistered = new Set<string>()
    let tapTrusted = false
    let tapBindings: MacEventTapBinding[] = []
    let tapActive = false
    const mockTap: HighPriorityTapAdapter = {
      getStatus: () => ({
        available: true,
        trusted: tapTrusted,
        active: tapActive,
        paused: false,
        count: tapActive ? tapBindings.length : 0
      }),
      configure: (bindings) => {
        tapBindings = bindings
        tapActive = tapTrusted && bindings.length > 0
      },
      setPaused: () => undefined,
      reclaim: () => {
        tapActive = tapTrusted && tapBindings.length > 0
      },
      refreshStatus: () => undefined,
      stop: () => {
        tapActive = false
      }
    }

    const manager = new GlobalShortcutManager({
      userDataDir: dir,
      platform: 'darwin',
      registerAccelerator: (accel) => {
        electronRegistered.add(accel)
        return true
      },
      unregisterAccelerator: (accel) => {
        electronRegistered.delete(accel)
      },
      onTrigger: () => undefined,
      isAccessibilityTrusted: () => tapTrusted,
      highPriorityTap: mockTap
    })

    manager.registerAll()
    const unavailableState = manager.updateItem('quickSearch', { accelerator: 'Command+Mouse4' })
    const unavailableItem = unavailableState.items.find((i) => i.id === 'quickSearch')
    expect(unavailableItem?.registered).toBe(false)
    expect(unavailableItem?.error).toBeTruthy()
    expect(electronRegistered.has('Command+Mouse4')).toBe(false)

    tapTrusted = true
    manager.refreshHighPriorityStatus()
    const activeState = manager.getState()
    const activeItem = activeState.items.find((i) => i.id === 'quickSearch')
    expect(activeItem?.registered).toBe(true)
    expect(activeItem?.error).toBeNull()
    expect(electronRegistered.has('Command+Mouse4')).toBe(false)
    expect(
      tapBindings.some(
        (b) => b.id === 'quickSearch' && b.kind === 'mouse' && b.mouseButton === 3 && b.cmd
      )
    ).toBe(true)

    manager.destroy()
  })
})
