import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildPluginWorkbenchGuide,
  PLUGIN_WORKBENCH_GUIDE,
  PLUGIN_CENTER_GUIDES,
  SETTINGS_GUIDES
} from '../src/renderer/src/data/pageGuides'
import { searchSettingsIndex } from '../src/renderer/src/data/settingsSearchIndex'
import { getWorkbenchGuideTopics } from '../src/renderer/src/data/workbenchGuides'

const ROOT = path.resolve(__dirname, '..')
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('Workbench core operational guides', () => {
  it('provides concise, platform-aware guides strictly for the 5 non-obvious complex workflows', () => {
    const macTopics = getWorkbenchGuideTopics(true)
    const winTopics = getWorkbenchGuideTopics(false)

    expect(macTopics.map((t) => t.id)).toEqual([
      'right-click-shortcut',
      'shortcut-toggle',
      'custom-web',
      'local-html',
      'background-process'
    ])
    expect(winTopics.map((t) => t.id)).toEqual(macTopics.map((t) => t.id))

    for (const topic of macTopics) {
      expect(topic.shortLabel.trim().length).toBeGreaterThan(0)
      expect(topic.title.trim().length).toBeGreaterThan(0)
      expect(topic.steps).toHaveLength(2)
      expect(topic.steps.every((step) => step.trim().length > 0)).toBe(true)
    }

    const macBg = macTopics.find((t) => t.id === 'background-process')!
    const winBg = winTopics.find((t) => t.id === 'background-process')!
    expect(macBg.steps.join(' ')).toContain('⌘⇧W')
    expect(winBg.steps.join(' ')).toContain('Ctrl+Shift+W')

    const macShortcut = macTopics.find((t) => t.id === 'right-click-shortcut')!
    const winShortcut = winTopics.find((t) => t.id === 'right-click-shortcut')!
    expect(macShortcut.steps.join(' ')).toContain('⌃⌥')
    expect(winShortcut.steps.join(' ')).toContain('Ctrl+Alt')
  })

  it('unifies PLUGIN_WORKBENCH_GUIDE as a platform-aware 5-step spotlight tour derived from workbenchGuides', () => {
    expect(PLUGIN_WORKBENCH_GUIDE.autoStart).toBeUndefined()
    expect(PLUGIN_WORKBENCH_GUIDE.items).toHaveLength(5)

    const winGuide = buildPluginWorkbenchGuide(false)
    expect(winGuide.items).toHaveLength(5)
    expect(winGuide.items[4][1]).toContain('Ctrl+Shift+W')
    expect(PLUGIN_WORKBENCH_GUIDE.items[4][1]).toContain('⌘⇧W')

    const combined = PLUGIN_WORKBENCH_GUIDE.items.map(([title, desc]) => `${title} ${desc}`).join('\n')
    expect(combined).toContain('右键')
    expect(combined).toContain('快捷键')
    expect(combined).toContain('在线 Web')
    expect(combined).toContain('本地 HTML')
    expect(combined).toContain('后台插件进程')
    expect(combined).toContain('内存管理')
    expect(combined).not.toContain('默认与自定义分类')

    expect(SETTINGS_GUIDES.storage.items.map(([, desc]) => desc).join(' ')).toContain('后台插件进程')
    expect(PLUGIN_CENTER_GUIDES.create.items[0][2]).toContain('[data-guide-target="plugin-create-manual-menu"]')
  })

  it('delivers workbench core guides via interactive PageGuide spotlight tour (no permanent inline strip) with direct actions', () => {
    const board = read('src/renderer/src/components/home/HomePluginBoard.tsx')
    expect(board).toContain('buildPluginWorkbenchGuide')
    expect(board).toContain('stepActions={workbenchGuideActions}')
    expect(board).toContain('data-guide-target="home-plugin-create"')
    expect(board).toContain('__create_web_tool__')
    expect(board).toContain('__create_local_html__')
    expect(board).toContain('destroyAllWebTools')
    expect(board).toContain('clearMemoryCaches')
    expect(board).toContain('onOpenSettings')
    expect(board).not.toContain('mv-home-guide-strip')

    const tour = read('src/renderer/src/ui/PageGuideTour.tsx')
    expect(tour).toContain('stepActions')
    expect(tour).toContain('mv-page-guide-dots')
    expect(tour).toContain('ArrowRight')

    const center = read('src/renderer/src/components/PluginCenterModal.tsx')
    expect(center).toContain("initialBuilderDirective === '__create_web_tool__'")
    expect(center).toContain("initialBuilderDirective === '__create_local_html__'")

    const builder = read('src/renderer/src/components/ai/AiPluginBuilderPanel.tsx')
    expect(builder).toContain('data-guide-target="plugin-create-manual-menu"')

    const help = read('src/renderer/src/components/HelpGuideModal.tsx')
    expect(help).toContain('getWorkbenchGuideTopics')
    expect(help).toContain('onOpenCreatePlugin')
    expect(help).toContain('onOpenSettings')
    expect(help).not.toContain('工作台基础与分类管理')

    const memoryCard = read('src/renderer/src/components/MemoryMonitorCard.tsx')
    expect(memoryCard).toContain('后台空闲隐藏的插件窗口进程')
  })

  it('indexes background plugin process terms in Settings search', () => {
    const hits1 = searchSettingsIndex('后台插件进程')
    expect(hits1.some((h) => h.id === 'storage-memory')).toBe(true)

    const hits2 = searchSettingsIndex('结束 进程')
    expect(hits2.some((h) => h.id === 'storage-memory')).toBe(true)
  })
})
