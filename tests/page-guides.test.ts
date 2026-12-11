import { afterEach, describe, expect, it, vi } from 'vitest'
import { BUILTIN_PLUGIN_MANIFESTS } from '../src/main/plugins/pluginStore'
import { BUILTIN_PLUGIN_GUIDES, getPluginPageGuide, PLUGIN_CENTER_GUIDES, SETTINGS_GUIDES } from '../src/renderer/src/data/pageGuides'
import { OFFICIAL_PLUGIN_CATALOG } from '../src/renderer/src/utils/officialPluginCatalog'

afterEach(() => vi.unstubAllGlobals())

describe('Page operation guides', () => {
  it('provides a specific guide for every built-in plugin and shares the screenshot manager guide', () => {
    expect(Object.keys(BUILTIN_PLUGIN_GUIDES).sort()).toEqual(BUILTIN_PLUGIN_MANIFESTS.map(({ id }) => id).sort())
    for (const manifest of BUILTIN_PLUGIN_MANIFESTS) {
      const content = getPluginPageGuide(manifest.id, manifest.name, manifest)
      expect(content).toBe(BUILTIN_PLUGIN_GUIDES[manifest.id])
      expect(content.items.length).toBeGreaterThanOrEqual(2)
      expect(content.items.every(([feature, instruction]) => feature.trim() && instruction.trim())).toBe(true)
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
      expect(content.items[0]).toEqual(['工具用途', manifest.description.trim()])
      if (manifest.kind === 'web-tool') expect(content.items.some(([feature]) => feature === '打开网页')).toBe(true)
    }
    expect(getPluginPageGuide('constructor', '自定义插件').id).toBe('plugin.constructor')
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
})
