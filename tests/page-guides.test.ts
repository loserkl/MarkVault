// 覆盖指引的页面隔离、浏览记录和窗口边缘定位。
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BUILTIN_PLUGIN_MANIFESTS } from '../src/main/plugins/pluginStore'
import type { AppConfig } from '../src/shared/types'
import {
  BUILTIN_PLUGIN_GUIDES, EDITOR_GUIDES, getPluginPageGuide, INSIGHTS_GUIDES, LIBRARY_GUIDES,
  MANAGEMENT_GUIDES, PAGE_GUIDES, PLUGIN_CENTER_GUIDES, SETTINGS_GUIDES, WIDGET_GUIDES,
  WORKSPACE_GUIDES, type PageGuideContent
} from '../src/renderer/src/data/pageGuides'
import { OFFICIAL_PLUGIN_CATALOG } from '../src/renderer/src/utils/officialPluginCatalog'
import { positionPageGuide } from '../src/renderer/src/utils/pageGuideLayout'

afterEach(() => vi.unstubAllGlobals())

const noVaultHistory: Pick<AppConfig, 'currentVaultPath' | 'recentVaults'> = {
  currentVaultPath: null, recentVaults: []
}

function useGuideStorage(entries: Record<string, string> = {}) {
  const storage = new Map(Object.entries(entries))
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value)
  })
}

describe('Page operation guides', () => {
  it('provides a specific guide for every built-in plugin and shares the screenshot manager guide', () => {
    expect(Object.keys(BUILTIN_PLUGIN_GUIDES).sort()).toEqual(BUILTIN_PLUGIN_MANIFESTS.map(({ id }) => id).sort())
    for (const manifest of BUILTIN_PLUGIN_MANIFESTS) {
      const content = getPluginPageGuide(manifest.id, manifest.name, manifest)
      expect(content).toBe(BUILTIN_PLUGIN_GUIDES[manifest.id])
      expect(content.items.length).toBeGreaterThanOrEqual(2)
      expect(content.items.every(([feature, instruction, target]) => feature.trim() && instruction.trim() && target)).toBe(true)
    }
    expect(getPluginPageGuide('builtin.screenshot-pin:manager', '截图')).toBe(BUILTIN_PLUGIN_GUIDES['builtin.screenshot-pin'])
  })

  it('keeps settings pages, plugin center tabs and extension guides independent', () => {
    const guides = [...Object.values(SETTINGS_GUIDES), ...Object.values(PLUGIN_CENTER_GUIDES),
      ...OFFICIAL_PLUGIN_CATALOG.map((manifest) => getPluginPageGuide(manifest.id, manifest.name, manifest))]
    expect(new Set(guides.map(({ id }) => id)).size).toBe(guides.length)
    for (const manifest of OFFICIAL_PLUGIN_CATALOG) {
      const content = getPluginPageGuide(manifest.id, manifest.name, manifest)
      expect(content.title).toBe(manifest.name)
      expect(content.items[0].slice(0, 2)).toEqual(['工具用途', manifest.description.trim()])
      if (manifest.kind === 'web-tool') expect(content.items.some(([feature]) => feature === '打开网页')).toBe(true)
    }
    expect(getPluginPageGuide('constructor', '自定义插件').id).toBe('plugin.constructor')
  })

  it('starts only the home and writing tours automatically', () => {
    const groups: Record<string, PageGuideContent>[] = [
      WORKSPACE_GUIDES, EDITOR_GUIDES, LIBRARY_GUIDES, PAGE_GUIDES, SETTINGS_GUIDES,
      INSIGHTS_GUIDES, MANAGEMENT_GUIDES, WIDGET_GUIDES, PLUGIN_CENTER_GUIDES, BUILTIN_PLUGIN_GUIDES
    ]
    const automatic = groups.flatMap((group) => Object.values(group)).filter((guide) => guide.autoStart)
    expect(automatic.map(({ id }) => id)).toEqual(['home', 'editor.edit'])
    expect(getPluginPageGuide('user.custom', '自定义插件').autoStart).toBeUndefined()
  })

  it('persists only the viewed page and reads it again in a new renderer session', async () => {
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value)
    })
    const first = await import('../src/renderer/src/utils/pageGuideSeen')
    expect(first.hasSeenPageGuide('plugin.json')).toBe(false)
    first.markPageGuideSeen('plugin.json')
    expect(first.hasSeenPageGuide('plugin.json')).toBe(true)
    expect(first.hasSeenPageGuide('plugin.sql')).toBe(false)
    vi.resetModules()
    const reopened = await import('../src/renderer/src/utils/pageGuideSeen')
    expect(reopened.hasSeenPageGuide('plugin.json')).toBe(true)
    expect(reopened.hasSeenPageGuide('plugin.sql')).toBe(false)
  })

  it('remembers a viewed guide during a session when storage cannot be written', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => { throw new Error('storage unavailable') }
    })
    const { hasSeenPageGuide, markPageGuideSeen } = await import('../src/renderer/src/utils/pageGuideSeen')
    markPageGuideSeen('storage-failure')
    expect(hasSeenPageGuide('storage-failure')).toBe(true)
  })

  it('honors the welcome guide seen flag from older installations', async () => {
    vi.stubGlobal('localStorage', { getItem: (key: string) => key === 'mv:welcomeGuideSeen' ? '1' : null })
    const { hasSeenPageGuide } = await import('../src/renderer/src/utils/pageGuideSeen')
    expect(hasSeenPageGuide('welcome')).toBe(true)
    expect(hasSeenPageGuide('home')).toBe(false)
  })

  it('keeps first-use tours available across a restart before the first edit', async () => {
    useGuideStorage()
    vi.resetModules()
    const first = await import('../src/renderer/src/utils/pageGuideSeen')
    first.initializePageGuideAutoStart(noVaultHistory)
    expect(first.shouldAutoStartPageGuide('home')).toBe(true)
    first.markPageGuideSeen('home')

    vi.resetModules()
    const reopened = await import('../src/renderer/src/utils/pageGuideSeen')
    reopened.initializePageGuideAutoStart({ currentVaultPath: '/vault', recentVaults: ['/vault'] })
    expect(reopened.shouldAutoStartPageGuide('home')).toBe(false)
    expect(reopened.shouldAutoStartPageGuide('editor.edit')).toBe(true)
  })

  it.each<{ name: string; config?: typeof noVaultHistory; storage?: Record<string, string> }>([
    { name: 'an open vault', config: { currentVaultPath: '/vault', recentVaults: [] } },
    { name: 'a recent vault', config: { currentVaultPath: null, recentVaults: ['/vault'] } },
    { name: 'an old welcome flag', storage: { 'mv:welcomeGuideSeen': '1' } },
    { name: 'an older editor tour', storage: { 'mv:pageGuideSeen:editor.preview': '1' } },
    { name: 'recent notes', storage: { 'mv:recentNotes': '["note-id"]' } }
  ])('keeps upgraded profiles with $name on manual help', async ({ config, storage }) => {
    useGuideStorage(storage)
    vi.resetModules()
    const guides = await import('../src/renderer/src/utils/pageGuideSeen')
    guides.initializePageGuideAutoStart(config ?? noVaultHistory)

    expect(guides.shouldAutoStartPageGuide('home')).toBe(false)
    expect(guides.shouldAutoStartPageGuide('editor.edit')).toBe(false)
    expect(guides.hasSeenPageGuide('home')).toBe(false)
    expect(guides.hasSeenPageGuide('editor.edit')).toBe(false)
  })

  it('points to controls near the top or bottom without clipping the guide card', () => {
    const card = { width: 332, height: 168 }
    const viewport = { width: 420, height: 500 }
    expect(positionPageGuide({ left: 360, top: 24, width: 34, height: 24 }, card, viewport)).toEqual({
      side: 'below', left: 76, top: 61, arrowOffset: 301
    })
    expect(positionPageGuide({ left: 230, top: 425, width: 90, height: 28 }, card, viewport)).toEqual({
      side: 'above', left: 76, top: 244, arrowOffset: 199
    })
  })

  it('switches to a side when the guide cannot fit vertically and centers untargeted steps', () => {
    const card = { width: 250, height: 125 }
    const viewport = { width: 520, height: 240 }
    expect(positionPageGuide({ left: 35, top: 95, width: 40, height: 48 }, card, viewport)).toEqual({
      side: 'right', left: 88, top: 56.5, arrowOffset: 62.5
    })
    expect(positionPageGuide(null, card, viewport)).toEqual({ left: 135, top: 57.5 })
    expect(positionPageGuide({ left: 0, top: 0, width: 520, height: 240 }, card, viewport)).toEqual({ left: 135, top: 103 })
  })
})
