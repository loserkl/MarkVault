import { afterEach, expect, it, vi } from 'vitest'
import { getPref, rememberPrefItem, setPref } from '../src/renderer/src/utils/prefs'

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

it('uses ice blue and labeled navigation by default while respecting saved choices', () => {
  installStorage()
  expect(getPref('accent')).toBe('ice')
  expect(getPref('railLabels')).toBe(true)
  setPref('accent', 'indigo')
  setPref('railLabels', false)
  expect(getPref('accent')).toBe('indigo')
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
