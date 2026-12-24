// 旧版偏好键仍可读取，损坏值会回退到默认设置。
import { afterEach, expect, it, vi } from 'vitest'
import { getPref, rememberPrefItem, resolveInitialWorkspaceView, setPref } from '../src/renderer/src/utils/prefs'

function installStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value)
  })
  return data
}

afterEach(() => vi.unstubAllGlobals())

it('validates persisted choices and numbers and reads the legacy outline key', () => {
  installStorage({ 'mv:accent': 'invalid', 'mv:fontSize': '100', 'mv:showOutline': '1' })
  expect(getPref('accent')).toBe('ice')
  expect(getPref('fontSize')).toBe(15)
  expect(getPref('showInspector')).toBe(true)
  setPref('showInspector', false)
  expect(getPref('showInspector')).toBe(false)
})

it('uses ice blue, wide document width, and labeled navigation by default while respecting saved choices', () => {
  installStorage()
  expect(getPref('accent')).toBe('ice')
  expect(getPref('docWidth')).toBe('wide')
  expect(getPref('railLabels')).toBe(true)
  setPref('accent', 'indigo')
  setPref('docWidth', 'standard')
  setPref('railLabels', false)
  expect(getPref('accent')).toBe('indigo')
  expect(getPref('docWidth')).toBe('standard')
  expect(getPref('railLabels')).toBe(false)
})

it('stores independent note goals and bounds recent history', () => {
  installStorage()
  setPref('goal:a', 250)
  expect(getPref('goal:a')).toBe(250)
  expect(getPref('goal:b')).toBe(0)
  rememberPrefItem('recentNotes', 'a', 2)
  rememberPrefItem('recentNotes', 'b', 2)
  rememberPrefItem('recentNotes', 'a', 2)
  rememberPrefItem('recentNotes', 'c', 2)
  expect(getPref('recentNotes')).toEqual(['c', 'a'])
})

it('opens the plugin-first homepage by default while preserving an explicit editor startup choice', () => {
  installStorage()
  expect(getPref('startupView')).toBe('home')
  expect(getPref('mainView')).toBe('home')
  setPref('startupView', 'editor')
  expect(getPref('startupView')).toBe('editor')
})

it('remembers that the welcome guide has been dismissed across launches', () => {
  const storage = installStorage()
  expect(getPref('welcomeGuideSeen')).toBe(false)
  setPref('welcomeGuideSeen', true)
  installStorage(Object.fromEntries(storage))
  expect(getPref('welcomeGuideSeen')).toBe(true)
})

it('opens homepage on cold launch and restores the last page when startupView is set to last page', () => {
  installStorage({ 'mv:mainView': 'editor' })
  expect(resolveInitialWorkspaceView('#workspace?theme=light')).toBe('home')
  expect(resolveInitialWorkspaceView('#workspace?theme=light&resume=1')).toBe('editor')

  setPref('mainView', 'home')
  expect(resolveInitialWorkspaceView('#workspace?theme=light&resume=1')).toBe('home')

  setPref('startupView', 'editor')
  expect(resolveInitialWorkspaceView('#workspace?theme=light')).toBe('home')

  setPref('mainView', 'editor')
  expect(resolveInitialWorkspaceView('#workspace?theme=light')).toBe('editor')
})
