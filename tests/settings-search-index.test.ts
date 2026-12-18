import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  SETTINGS_SEARCH_INDEX,
  searchSettingsIndex
} from '../src/renderer/src/data/settingsSearchIndex'
import { SETTINGS_GUIDES } from '../src/renderer/src/data/pageGuides'

const SETTINGS_MODAL_SRC = fs.readFileSync(
  path.resolve(__dirname, '../src/renderer/src/components/SettingsModal.tsx'),
  'utf8'
)
const GLOBAL_SHORTCUTS_SRC = fs.readFileSync(
  path.resolve(__dirname, '../src/renderer/src/components/GlobalShortcutsPanel.tsx'),
  'utf8'
)
const COMBINED_SETTINGS_SRC = `${SETTINGS_MODAL_SRC}\n${GLOBAL_SHORTCUTS_SRC}`

describe('Settings static search index & section anchors', () => {
  it('finds key settings sections for required keywords', () => {
    const cases: Array<[string, string, string]> = [
      ['间隔', 'notifications', '新建提醒的默认值'],
      ['提示音', 'notifications', '通知方式'],
      ['字号', 'editor', '编辑器偏好'],
      ['打字机', 'editor', '编辑器偏好'],
      ['同步日志', 'sync', '高级与同步日志'],
      ['Git', 'sync', '远程仓库'],
      ['内存', 'storage', '内存管理'],
      ['恢复', 'storage', '完整性检查与备份'],
      ['快捷键', 'shortcuts', '全局快捷键'],
      ['离线', 'about', '隐私与网络透明'],
      ['更新', 'about', '软件更新']
    ]

    for (const [query, expectedTab, expectedSection] of cases) {
      const hits = searchSettingsIndex(query)
      expect(hits.length, `query "${query}" should match`).toBeGreaterThan(0)
      expect(
        hits.some((h) => h.tab === expectedTab && h.sectionTitle === expectedSection),
        `query "${query}" should include ${expectedTab}/${expectedSection}`
      ).toBe(true)
    }

    expect(searchSettingsIndex('字号')[0]?.id).toBe('editor-font-size')
    expect(searchSettingsIndex('打字机')[0]?.id).toBe('editor-typewriter')
    expect(searchSettingsIndex('同步日志')[0]?.expandKey).toBe('advancedSync')
    expect(searchSettingsIndex('暖纸')[0]?.expandKey).toBe('moreLightThemes')
    expect(searchSettingsIndex('松林绿')[0]?.expandKey).toBe('moreDarkThemes')
    expect(searchSettingsIndex('曜黑')[0]?.expandKey).toBe('moreDarkThemes')
  })

  it('handles empty, whitespace, and unmatched queries cleanly and caps results', () => {
    expect(searchSettingsIndex('')).toEqual([])
    expect(searchSettingsIndex('   ')).toEqual([])
    expect(searchSettingsIndex('不存在的随机词xyz')).toEqual([])
    expect(searchSettingsIndex('同步').length).toBeLessThanOrEqual(8)
  })

  it('maps every indexed sectionTitle to a real SettingsGroup or data-guide-section anchor', () => {
    for (const item of SETTINGS_SEARCH_INDEX) {
      const hasGroupTitle = COMBINED_SETTINGS_SRC.includes(`title="${item.sectionTitle}"`)
      const hasExplicitAnchor = COMBINED_SETTINGS_SRC.includes(
        `data-guide-section="${item.sectionTitle}"`
      )
      const hasToolGroupTitle = COMBINED_SETTINGS_SRC.includes(`title: '${item.sectionTitle}'`)
      expect(
        hasGroupTitle || hasExplicitAnchor || hasToolGroupTitle,
        `Missing anchor in SettingsModal for sectionTitle "${item.sectionTitle}" (${item.id})`
      ).toBe(true)
    }
  })

  it('keeps all SETTINGS_GUIDES data-guide-section targets synced with rendered titles', () => {
    const sectionMatches: string[] = []
    for (const guide of Object.values(SETTINGS_GUIDES)) {
      for (const [, , target] of guide.items) {
        const list = Array.isArray(target) ? target : target ? [target] : []
        for (const selector of list) {
          const match = /\[data-guide-section="([^"]+)"\]/.exec(selector)
          if (match) sectionMatches.push(match[1])
        }
      }
    }

    expect(sectionMatches.length).toBeGreaterThan(0)
    for (const title of sectionMatches) {
      const hasGroupTitle = COMBINED_SETTINGS_SRC.includes(`title="${title}"`)
      const hasExplicitAnchor = COMBINED_SETTINGS_SRC.includes(`data-guide-section="${title}"`)
      const hasToolGroupTitle = COMBINED_SETTINGS_SRC.includes(`title: '${title}'`)
      expect(
        hasGroupTitle || hasExplicitAnchor || hasToolGroupTitle,
        `SETTINGS_GUIDES selector [data-guide-section="${title}"] has no matching rendered section`
      ).toBe(true)
    }
  })
})
