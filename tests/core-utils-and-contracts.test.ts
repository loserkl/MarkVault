/// <reference path="../src/preload/index.d.ts" />
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import MarkdownIt from 'markdown-it'
import { cjkFriendlyEmphasisPlugin } from '../src/shared/markdownCjk'
import {
  TABLE_COLUMN_MAX,
  TABLE_COLUMN_MIN,
  stripTableLayoutComments,
  tableAlignment,
  tableColumnWidth,
  tableLayoutPlugin,
  withTableLayout
} from '../src/shared/tableLayout'
import {
  AI_PROVIDER_PRESETS,
  getAiProviderPreset,
  parseAiPasteInput
} from '../src/shared/aiPresets'
import hljs from '../src/shared/hljsCore'
import { normalizeOfficialPluginCopy, OFFICIAL_PLUGIN_COPY } from '../src/shared/officialPluginCopy'
import { fitWindowToWorkArea } from '../src/shared/windowLayout'
import type { Folder, NoteSummary, PluginManifest } from '../src/shared/types'
import { keyboardEventToAccelerator } from '../src/renderer/src/utils/hotkeyAccelerator'
import {
  extractHeadingsFromMarkdown,
  toggleTaskCheckboxInMarkdown
} from '../src/renderer/src/utils/markdownLight'
import {
  clearWikiPreviewCache,
  fetchCachedFolders,
  fetchWikiPreview
} from '../src/renderer/src/utils/wikiPreviewCache'
import { WriteGate } from '../src/main/sync/writeGate'

const ROOT = path.resolve(__dirname, '..')

describe('markdownLight: heading extraction & task checkbox toggling', () => {
  it('extracts H1-H6 headings while stripping inline formatting and skipping fences/math', () => {
    const md = [
      '# 一级标题 ###',
      '```text',
      '# 反引号围栏内的伪标题',
      '```',
      '~~~bash',
      '## 波浪号围栏内的伪标题',
      '~~~',
      '````text',
      '```',
      '### 嵌套四反引号内的伪标题',
      '````',
      '$$',
      '## 多行公式块内的伪标题',
      '$$',
      '$$E = mc^2$$',
      '## **加粗** *斜体* `代码` ~~删除~~ ==高亮== [链接](https://a.com) ![图](a.png)',
      '###### 六级标题'
    ].join('\n')

    expect(extractHeadingsFromMarkdown('')).toEqual([])
    const headings = extractHeadingsFromMarkdown(md)
    expect(headings.map((h) => ({ level: h.level, text: h.text, id: h.id }))).toEqual([
      { level: 1, text: '一级标题', id: 'heading-0' },
      { level: 2, text: '加粗 斜体 代码 删除 高亮 链接 图', id: 'heading-1' },
      { level: 6, text: '六级标题', id: 'heading-2' }
    ])
  })

  it('toggles task checkboxes across list styles while skipping both ``` and ~~~ and nested fences', () => {
    const md = [
      '```text',
      '- [ ] 反引号伪任务',
      '```',
      '~~~bash',
      '- [ ] 波浪号伪任务',
      '~~~',
      '````text',
      '```',
      '- [ ] 嵌套四反引号伪任务',
      '````',
      '- [ ] 任务 0',
      '  * [X] 任务 1',
      '+ [x] 任务 2',
      '1. [ ] 任务 3'
    ].join('\n')

    const t0 = toggleTaskCheckboxInMarkdown(md, 0)
    expect(t0).toContain('- [x] 任务 0')
    expect(t0).toContain('- [ ] 反引号伪任务')
    expect(t0).toContain('- [ ] 波浪号伪任务')
    expect(t0).toContain('- [ ] 嵌套四反引号伪任务')

    const t1 = toggleTaskCheckboxInMarkdown(md, 1)
    expect(t1).toContain('  * [ ] 任务 1')

    const t2 = toggleTaskCheckboxInMarkdown(md, 2)
    expect(t2).toContain('+ [ ] 任务 2')

    const t3 = toggleTaskCheckboxInMarkdown(md, 3)
    expect(t3).toContain('1. [x] 任务 3')

    // Out-of-bounds and negative indices leave markdown unchanged
    expect(toggleTaskCheckboxInMarkdown(md, -1)).toBe(md)
    expect(toggleTaskCheckboxInMarkdown(md, 99)).toBe(md)
  })
})

describe('markdownCjk: CJK-friendly emphasis & strikethrough flanking', () => {
  it('enables * and ~ emphasis adjacent to CJK chars/punctuation while keeping ASCII math and underscores intact', () => {
    const md = new MarkdownIt()
    md.use(cjkFriendlyEmphasisPlugin)

    expect(md.renderInline('**测试：**内容')).toBe('<strong>测试：</strong>内容')
    expect(md.renderInline('请使用**“微信登录”**功能')).toBe('请使用<strong>“微信登录”</strong>功能')
    expect(md.renderInline('中文*斜体*测试')).toBe('中文<em>斜体</em>测试')
    expect(md.renderInline('价格~~原价：~~现价')).toBe('价格<s>原价：</s>现价')

    // Must not corrupt ASCII math, snake_case identifiers, or spaced asterisks
    expect(md.renderInline('2 * 3 * 4')).toBe('2 * 3 * 4')
    expect(md.renderInline('foo_bar_baz')).toBe('foo_bar_baz')
    expect(md.renderInline('* not italic *')).toBe('* not italic *')
  })
})

describe('tableLayout: metadata serialization, validation, and markdown-it rendering', () => {
  it('validates alignment and column width bounds strictly', () => {
    expect(tableAlignment('left')).toBe('left')
    expect(tableAlignment('center')).toBe('center')
    expect(tableAlignment('right')).toBe('right')
    expect(tableAlignment('justify')).toBeNull()
    expect(tableAlignment(null)).toBeNull()

    expect(tableColumnWidth(TABLE_COLUMN_MIN - 1)).toBeNull()
    expect(tableColumnWidth(TABLE_COLUMN_MIN)).toBe(TABLE_COLUMN_MIN)
    expect(tableColumnWidth(TABLE_COLUMN_MAX)).toBe(TABLE_COLUMN_MAX)
    expect(tableColumnWidth(TABLE_COLUMN_MAX + 1)).toBeNull()
    expect(tableColumnWidth(120.5)).toBeNull()
    expect(tableColumnWidth('120')).toBeNull()
  })

  it('serializes and strips layout comments without touching normal HTML comments', () => {
    const raw = '| A | B |\n| --- | --- |\n| 1 | 2 |'
    expect(withTableLayout(raw, { position: null, widths: [null, null] })).toBe(raw)

    const withPartial = withTableLayout(raw, { position: 'right', widths: [180, null] })
    expect(withPartial).toBe(`<!-- markvault:table {"position":"right","widths":[180]} -->\n${raw}`)

    const mixed = `<!-- normal comment -->\n${withPartial}`
    const stripped = stripTableLayoutComments(mixed)
    expect(stripped).toContain('<!-- normal comment -->')
    expect(stripped).not.toContain('markvault:table')
  })

  it('renders colgroup, alignment styles, editor mode, and ignores invalid/non-adjacent comments', () => {
    const raw = '| Col1 | Col2 |\n| --- | --- |\n| a | b |'
    const fixedMd = withTableLayout(raw, { position: 'center', widths: [160, 240] })
    const partialMd = withTableLayout(raw, { position: 'left', widths: [160, null] })

    const mdView = new MarkdownIt({ html: true })
    mdView.use(tableLayoutPlugin)

    const fixedHtml = mdView.render(fixedMd)
    expect(fixedHtml).toContain('<div class="mv-table-scroll">')
    expect(fixedHtml).toContain('<colgroup><col width="160"><col width="240"></colgroup>')
    expect(fixedHtml).toContain('data-mv-table-position="center"')
    expect(fixedHtml).toContain('table-layout:fixed;min-width:400px;width:400px;margin-left:auto;margin-right:auto')

    const partialHtml = mdView.render(partialMd)
    expect(partialHtml).toContain('<colgroup><col width="160"><col></colgroup>')
    expect(partialHtml).toContain('width:max-content;margin-left:0;margin-right:auto')

    const mdEditor = new MarkdownIt({ html: true })
    mdEditor.use(tableLayoutPlugin, { editor: true })
    const editorHtml = mdEditor.render(fixedMd)
    expect(editorHtml).not.toContain('mv-table-scroll')
    expect(editorHtml).toContain('data-mv-table-position="center"')
    expect(editorHtml).not.toContain('margin-left:auto')

    // Malformed JSON or non-adjacent comment must be safely ignored
    const malformed = `<!-- markvault:table {bad json} -->\n${raw}`
    expect(mdView.render(malformed)).not.toContain('mv-table-scroll')

    const nonAdjacent = `<!-- markvault:table {"position":"center"} -->\n\nparagraph\n\n${raw}`
    expect(mdView.render(nonAdjacent)).not.toContain('mv-table-scroll')
  })
})

describe('hotkeyAccelerator: DOM KeyboardEvent to Electron accelerator', () => {
  it('maps macOS and Windows modifiers, digits, numpad, space, and F-keys accurately', () => {
    expect(keyboardEventToAccelerator({ key: 'k', code: 'KeyK', metaKey: true }, true)).toBe('Command+K')
    expect(keyboardEventToAccelerator({ key: 'k', code: 'KeyK', metaKey: true }, false)).toBe('Super+K')
    expect(keyboardEventToAccelerator({ key: '1', code: 'Digit1', ctrlKey: true, altKey: true }, false)).toBe('Control+Alt+1')
    expect(keyboardEventToAccelerator({ key: '5', code: 'Numpad5', shiftKey: true, ctrlKey: true }, true)).toBe('Control+Shift+5')
    expect(keyboardEventToAccelerator({ key: ' ', code: 'Space', altKey: true }, true)).toBe('Alt+Space')
    expect(keyboardEventToAccelerator({ key: '\u00a0', altKey: true }, true)).toBe('Alt+Space')
    expect(keyboardEventToAccelerator({ key: 'F1', code: 'F1' }, true)).toBe('F1')
    expect(keyboardEventToAccelerator({ key: 'F12', code: 'F12', metaKey: true }, true)).toBe('Command+F12')
    expect(keyboardEventToAccelerator({ key: 'z', ctrlKey: true }, false)).toBe('Control+Z')
  })

  it('rejects modifier-only events, bare alphanumeric keys, and unsupported control keys', () => {
    expect(keyboardEventToAccelerator({ key: 'Shift', code: 'ShiftLeft', shiftKey: true }, true)).toBeNull()
    expect(keyboardEventToAccelerator({ key: 'Meta', code: 'MetaLeft', metaKey: true }, true)).toBeNull()
    expect(keyboardEventToAccelerator({ key: 'a', code: 'KeyA' }, true)).toBeNull()
    expect(keyboardEventToAccelerator({ key: 'Enter', code: 'Enter', metaKey: true }, true)).toBeNull()
    expect(keyboardEventToAccelerator({ key: 'Escape', code: 'Escape', ctrlKey: true }, false)).toBeNull()
  })
})

describe('WriteGate: concurrent writes, exclusive drain, FIFO resume & error recovery', () => {
  it('drains in-flight writes before exclusive section and resumes queued writes in FIFO order', async () => {
    const gate = new WriteGate()
    const trace: string[] = []

    const w1 = gate.runWrite(async () => {
      trace.push('w1:start')
      await new Promise((r) => setTimeout(r, 25))
      trace.push('w1:end')
    })
    const w2 = gate.runWrite(async () => {
      trace.push('w2:start')
      await new Promise((r) => setTimeout(r, 15))
      trace.push('w2:end')
    })

    const ex1 = gate.withExclusive(async () => {
      expect(gate.isExclusive()).toBe(true)
      trace.push('ex1:start')
      await new Promise((r) => setTimeout(r, 15))
      trace.push('ex1:end')
    })

    const ex2 = gate.withExclusive(async () => {
      trace.push('ex2:start')
      await new Promise((r) => setTimeout(r, 10))
      trace.push('ex2:end')
    })

    const w3 = gate.runWrite(() => {
      trace.push('w3')
    })
    const w4 = gate.runWrite(() => {
      trace.push('w4')
    })

    await Promise.all([w1, w2, ex1, ex2, w3, w4])

    // Both w1 and w2 must finish before ex1 starts
    expect(trace.indexOf('w1:end')).toBeLessThan(trace.indexOf('ex1:start'))
    expect(trace.indexOf('w2:end')).toBeLessThan(trace.indexOf('ex1:start'))
    // ex1 finishes before ex2 starts
    expect(trace.indexOf('ex1:end')).toBeLessThan(trace.indexOf('ex2:start'))
    // Queued writes resume only after ex2 finishes, in strict FIFO order
    expect(trace.indexOf('ex2:end')).toBeLessThan(trace.indexOf('w3'))
    expect(trace.indexOf('w3')).toBeLessThan(trace.indexOf('w4'))
    expect(gate.isExclusive()).toBe(false)
  })

  it('releases locks cleanly when either runWrite or withExclusive throws', async () => {
    const gate = new WriteGate()

    await expect(
      gate.runWrite(() => {
        throw new Error('write-err')
      })
    ).rejects.toThrow('write-err')

    await expect(
      gate.withExclusive(() => {
        throw new Error('exclusive-err')
      })
    ).rejects.toThrow('exclusive-err')

    expect(gate.isExclusive()).toBe(false)
    expect(await gate.runWrite(() => 'recovered')).toBe('recovered')
  })
})

describe('Shared utilities: aiPresets, hljsCore, officialPluginCopy, windowLayout & wikiPreviewCache', () => {
  afterEach(() => {
    clearWikiPreviewCache()
    vi.restoreAllMocks()
    // @ts-expect-error clean up test global
    delete globalThis.window
  })

  it('AI_PROVIDER_PRESETS, getAiProviderPreset & parseAiPasteInput work cleanly', () => {
    expect(AI_PROVIDER_PRESETS.length).toBeGreaterThan(0)
    const ids = new Set<string>()
    for (const preset of AI_PROVIDER_PRESETS) {
      expect(preset.id).toBeTruthy()
      expect(ids.has(preset.id)).toBe(false)
      ids.add(preset.id)
      expect(preset.label).toBeTruthy()
      expect(typeof preset.baseUrl).toBe('string')
      expect(typeof preset.defaultModel).toBe('string')
      expect(typeof preset.requiresKey).toBe('boolean')
      expect(preset.hint).toBeTruthy()
    }

    expect(getAiProviderPreset('ollama').requiresKey).toBe(false)
    expect(getAiProviderPreset('deepseek').id).toBe('deepseek')

    expect(parseAiPasteInput('')).toEqual({})
    expect(parseAiPasteInput('https://relay.example.com/v1, sk-abc123456789')).toEqual({
      url: 'https://relay.example.com/v1',
      apiKey: 'sk-abc123456789'
    })
    expect(parseAiPasteInput('Base URL: https://api.openai.com/v1；\nKey: gsk_1234567890abcd')).toEqual({
      url: 'https://api.openai.com/v1',
      apiKey: 'gsk_1234567890abcd'
    })
  })

  it('hljsCore registers all core languages and aliases and highlights code cleanly', () => {
    const expectedAliases = [
      'javascript', 'js', 'jsx',
      'typescript', 'ts', 'tsx',
      'python', 'py',
      'java', 'go', 'golang', 'rust', 'rs',
      'c', 'cpp', 'c++', 'csharp', 'cs',
      'sql', 'mysql', 'postgresql', 'postgres',
      'bash', 'sh', 'zsh', 'shell',
      'json', 'yaml', 'yml', 'xml', 'html', 'vue',
      'css', 'scss', 'markdown', 'md', 'diff',
      'dockerfile', 'docker', 'nginx', 'kotlin', 'swift',
      'php', 'ruby', 'ini', 'toml', 'plaintext', 'text'
    ]
    for (const lang of expectedAliases) {
      expect(hljs.getLanguage(lang), `missing hljs language: ${lang}`).toBeDefined()
    }
    const res = hljs.highlight('const x: number = 42', { language: 'ts' })
    expect(res.value).toContain('hljs-keyword')
    expect(res.value).toContain('hljs-number')
  })

  it('normalizeOfficialPluginCopy updates official plugins only and preserves third-party plugins', () => {
    const sampleId = Object.keys(OFFICIAL_PLUGIN_COPY)[0]
    const expected = OFFICIAL_PLUGIN_COPY[sampleId]

    const officialOutdated: PluginManifest = {
      id: sampleId,
      name: 'Old Name',
      description: 'Old Desc',
      version: '1.0.0',
      author: 'MarkVault 官方扩展',
      icon: 'code',
      category: 'developer',
      kind: 'script',
      compatibility: 'markvault'
    }
    const normalized = normalizeOfficialPluginCopy(officialOutdated)
    expect(normalized.name).toBe(expected.name)
    expect(normalized.description).toBe(expected.description)
    expect(normalized.author).toBe('Xuesong Tang')

    // Already normalized returns same reference
    expect(normalizeOfficialPluginCopy(normalized)).toBe(normalized)

    // Third-party author is not overwritten
    const thirdParty: PluginManifest = { ...officialOutdated, author: 'Community Author' }
    expect(normalizeOfficialPluginCopy(thirdParty)).toBe(thirdParty)
  })

  it('fitWindowToWorkArea centers, clamps margins/minimums, and handles multi-monitor offsets', () => {
    // Normal display with multi-monitor offset
    expect(
      fitWindowToWorkArea(
        { x: 1440, y: 25, width: 1920, height: 1055 },
        { width: 1200, height: 800 },
        { width: 800, height: 600 },
        40
      )
    ).toEqual({
      x: 1800,
      y: 153,
      width: 1200,
      height: 800,
      minWidth: 800,
      minHeight: 600
    })

    // Small screen clamps both width/height and minWidth/minHeight
    expect(
      fitWindowToWorkArea(
        { x: 0, y: 0, width: 700, height: 500 },
        { width: 1200, height: 800 },
        { width: 800, height: 600 },
        20
      )
    ).toEqual({
      x: 0,
      y: 0,
      width: 700,
      height: 500,
      minWidth: 700,
      minHeight: 500
    })
  })

  it('wikiPreviewCache caches previews/folders, normalizes keys, and respects clearWikiPreviewCache', async () => {
    const previewSpy = vi.fn(async (title: string): Promise<NoteSummary | null> => ({
      id: `id-${title}`,
      folderId: null,
      title,
      summary: 'summary',
      wordCount: 42,
      isPinned: false,
      isFavorite: false,
      isLocked: false,
      isConflictCopy: false,
      conflictSourceId: null,
      isDeleted: false,
      deletedAt: null,
      createdAt: 1,
      updatedAt: 2,
      updatedBy: 'test-device',
      tags: []
    }))
    const foldersSpy = vi.fn(async (): Promise<Folder[]> => [
      {
        id: 'f1',
        name: 'Work',
        parentId: null,
        sortOrder: 0,
        isDeleted: false,
        createdAt: 1,
        updatedAt: 1,
        updatedBy: 'test-device'
      }
    ])

    // @ts-expect-error minimal browser global for cache test
    globalThis.window = { api: { previewNoteByTitle: previewSpy, listFolders: foldersSpy } }

    expect(await fetchWikiPreview('   ')).toBeNull()
    expect(previewSpy).not.toHaveBeenCalled()

    const p1 = await fetchWikiPreview('Project Plan')
    const p2 = await fetchWikiPreview('  project plan  ')
    expect(p1?.id).toBe('id-Project Plan')
    expect(p2).toBe(p1)
    expect(previewSpy).toHaveBeenCalledTimes(1)

    const f1 = await fetchCachedFolders()
    const f2 = await fetchCachedFolders()
    expect(f1).toEqual(f2)
    expect(foldersSpy).toHaveBeenCalledTimes(1)

    clearWikiPreviewCache()
    await fetchWikiPreview('Project Plan')
    await fetchCachedFolders()
    expect(previewSpy).toHaveBeenCalledTimes(2)
    expect(foldersSpy).toHaveBeenCalledTimes(2)
  })
})

describe('IPC & Built-in Plugin Wiring Contracts', () => {
  it('every preload invoke/send channel is registered in main with zero duplicates', () => {
    const preload = fs.readFileSync(path.join(ROOT, 'src/preload/index.ts'), 'utf8')
    const main = [
      fs.readFileSync(path.join(ROOT, 'src/main/index.ts'), 'utf8'),
      fs.readFileSync(path.join(ROOT, 'src/main/ai/aiIpc.ts'), 'utf8')
    ].join('\n')

    const preloadInvokes = [...new Set([...preload.matchAll(/ipcRenderer\.invoke\('([^']+)'/g)].map((m) => m[1]))]
    const preloadSends = [...new Set([...preload.matchAll(/ipcRenderer\.send\('([^']+)'/g)].map((m) => m[1]))]

    const mainHandles = [...main.matchAll(/\bhandle(?:Ipc)?\(\s*'([^']+)'/g)].map((m) => m[1])
    const mainOns = new Set([...main.matchAll(/ipcMain\.on\(\s*'([^']+)'/g)].map((m) => m[1]))

    const handleCounts = new Map<string, number>()
    for (const ch of mainHandles) {
      handleCounts.set(ch, (handleCounts.get(ch) ?? 0) + 1)
    }
    const duplicates = [...handleCounts.entries()].filter(([, count]) => count > 1).map(([ch]) => ch)
    expect(duplicates).toEqual([])

    const mainHandleSet = new Set(mainHandles)
    const missingInvokes = preloadInvokes.filter((ch) => !mainHandleSet.has(ch))
    expect(missingInvokes).toEqual([])

    const missingSends = preloadSends.filter((ch) => !mainOns.has(ch))
    expect(missingSends).toEqual([])
  })

  it('every built-in plugin manifest ID is wired in StandalonePluginHost', () => {
    const pluginStore = fs.readFileSync(path.join(ROOT, 'src/main/plugins/pluginStore.ts'), 'utf8')
    const workbenchPlugins = fs.readFileSync(path.join(ROOT, 'src/shared/workbenchPlugins.ts'), 'utf8')
    const standaloneHost = fs.readFileSync(
      path.join(ROOT, 'src/renderer/src/components/StandalonePluginHost.tsx'),
      'utf8'
    )

    const allIds = [
      ...new Set([
        ...[...pluginStore.matchAll(/id:\s*'(builtin\.[a-z0-9-]+)'/g)].map((m) => m[1]),
        ...[...workbenchPlugins.matchAll(/id:\s*'(builtin\.[a-z0-9-]+)'/g)].map((m) => m[1])
      ])
    ]
    expect(allIds.length).toBeGreaterThanOrEqual(34)

    const unwired = allIds.filter((id) => !standaloneHost.includes(id))
    expect(unwired).toEqual([])
  })
})
