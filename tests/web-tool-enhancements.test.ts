import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ConfigStore } from '../src/main/core/configStore'
import { buildExtractClipHtmlScript } from '../src/main/plugins/webToolClipperScripts'
import {
  assembleClippedArticleMarkdown,
  clampWebToolZoom,
  formatSelectionExcerptMarkdown,
  formatZoomPercent,
  isSameBookmarkUrl,
  normalizeBookmarkTitle,
  resolveWebToolAddressInput,
  stepWebToolZoom,
  WEB_TOOL_CLIP_MAX_CHARS
} from '../src/shared/webToolEnhancements'

const ROOT = path.resolve(__dirname, '..')
const tempDirs: string[] = []

function makeTempDir(prefix = 'mv-web-enh-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('WebTool enhancements pure helpers', () => {
  it('clamps, steps, and formats zoom factors cleanly', () => {
    expect(clampWebToolZoom(0.1)).toBe(0.5)
    expect(clampWebToolZoom(5)).toBe(2.0)
    expect(clampWebToolZoom(Number.NaN)).toBe(1.0)
    expect(stepWebToolZoom(1.0, 'in')).toBe(1.1)
    expect(stepWebToolZoom(1.1, 'in')).toBe(1.25)
    expect(stepWebToolZoom(1.0, 'out')).toBe(0.9)
    expect(stepWebToolZoom(0.5, 'out')).toBe(0.5)
    expect(stepWebToolZoom(1.5, 'reset')).toBe(1.0)
    expect(formatZoomPercent(0.85)).toBe('85%')
  })

  it('resolves address-bar URLs safely and rejects unsafe schemes', () => {
    expect(resolveWebToolAddressInput('https://devdocs.io/react')).toEqual({
      ok: true,
      url: 'https://devdocs.io/react'
    })
    expect(resolveWebToolAddressInput('devdocs.io/typescript')).toEqual({
      ok: true,
      url: 'https://devdocs.io/typescript'
    })
    expect(resolveWebToolAddressInput('localhost:3000/api')).toEqual({
      ok: true,
      url: 'http://localhost:3000/api'
    })
    expect(resolveWebToolAddressInput('erp.internal:8080/dashboard')).toEqual({
      ok: true,
      url: 'https://erp.internal:8080/dashboard'
    })
    expect(resolveWebToolAddressInput('192.168.1.20:8080/login')).toEqual({
      ok: true,
      url: 'http://192.168.1.20:8080/login'
    })
    expect(
      resolveWebToolAddressInput('/orders?status=open', 'https://erp.example.com/home')
    ).toEqual({
      ok: true,
      url: 'https://erp.example.com/orders?status=open'
    })

    for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,hi', '   ', 'bad url with space']) {
      expect(resolveWebToolAddressInput(bad, 'https://erp.example.com/').ok).toBe(false)
    }
  })

  it('normalizes bookmark titles, compares URLs, and formats selection/article markdown', () => {
    expect(normalizeBookmarkTitle('  订单管理  ', 'https://erp.example.com/orders')).toBe('订单管理')
    expect(normalizeBookmarkTitle('', 'https://erp.example.com/docs/orders')).toBe('orders')
    expect(isSameBookmarkUrl('https://ERP.example.com/orders/', 'https://erp.example.com/orders')).toBe(true)
    expect(isSameBookmarkUrl('https://erp.example.com/orders?a=1', 'https://erp.example.com/orders?a=2')).toBe(false)

    const excerpt = formatSelectionExcerptMarkdown({
      text: '第一行\n第二行',
      pageTitle: '系统手册',
      pageUrl: 'https://docs.example.com/guide'
    })
    expect(excerpt).toContain('> 第一行\n> 第二行')
    expect(excerpt).toContain('> —— [系统手册](https://docs.example.com/guide)')

    const clipped = assembleClippedArticleMarkdown({
      title: '接口文档',
      url: 'https://docs.example.com/api',
      bodyMarkdown: '## 概述\n\n\n\n正文内容',
      mode: 'article',
      now: new Date(2026, 11, 16, 18, 5)
    })
    expect(clipped.truncated).toBe(false)
    expect(clipped.markdown).toContain('> 来源：[接口文档](https://docs.example.com/api) · 网页正文剪藏（2026-12-16 18:05）')
    expect(clipped.markdown).toContain('## 概述\n\n正文内容')

    const huge = assembleClippedArticleMarkdown({
      title: '超长日志',
      url: 'https://ops.example.com/log',
      bodyMarkdown: 'a'.repeat(WEB_TOOL_CLIP_MAX_CHARS + 500),
      mode: 'article'
    })
    expect(huge.truncated).toBe(true)
    expect(huge.markdown).toContain('已自动截断')
  })
})

describe('ConfigStore per-plugin zoom & sub-bookmarks persistence', () => {
  it('persists zoom factors and sub-bookmarks cleanly across reloads and cleans up on plugin removal', () => {
    const dir = makeTempDir()
    const store1 = new ConfigStore(dir)

    expect(store1.getWebToolZoomFactor('web.devdocs')).toBe(1.0)
    expect(store1.setWebToolZoomFactor('web.devdocs', 0.85)).toBe(0.85)
    expect(store1.getWebToolZoomFactor('web.devdocs')).toBe(0.85)

    const list1 = store1.upsertWebToolBookmark('web.devdocs', {
      title: 'React Hooks',
      url: 'https://devdocs.io/react/hooks'
    })
    expect(list1).toHaveLength(1)
    expect(list1[0].title).toBe('React Hooks')

    // Same URL updates title instead of duplicating
    const list2 = store1.upsertWebToolBookmark('web.devdocs', {
      title: 'React Hooks 手册',
      url: 'https://devdocs.io/react/hooks/'
    })
    expect(list2).toHaveLength(1)
    expect(list2[0].title).toBe('React Hooks 手册')

    // Rejects non-http(s) bookmarks
    expect(() =>
      store1.upsertWebToolBookmark('web.devdocs', { title: 'Bad', url: 'javascript:alert(1)' })
    ).toThrow(/http/)

    // Reload from disk
    const store2 = new ConfigStore(dir)
    expect(store2.getWebToolZoomFactor('web.devdocs')).toBe(0.85)
    expect(store2.listWebToolBookmarks('web.devdocs')).toHaveLength(1)
    expect(store2.listWebToolBookmarks('web.devdocs')[0].title).toBe('React Hooks 手册')

    // Resetting zoom to 1.0 cleans stored entry
    expect(store2.setWebToolZoomFactor('web.devdocs', 1.0)).toBe(1.0)
    expect(new ConfigStore(dir).getWebToolZoomFactor('web.devdocs')).toBe(1.0)

    // Delete bookmark
    const afterDel = store2.deleteWebToolBookmark('web.devdocs', list2[0].id)
    expect(afterDel).toEqual([])

    // Uninstall cleanup clears zoom & bookmarks too
    store2.setWebToolZoomFactor('web.devdocs', 1.25)
    store2.upsertWebToolBookmark('web.devdocs', { title: 'TS', url: 'https://devdocs.io/typescript' })
    store2.clearWebToolCredentialsForPlugin('web.devdocs')
    expect(store2.getWebToolZoomFactor('web.devdocs')).toBe(1.0)
    expect(store2.listWebToolBookmarks('web.devdocs')).toEqual([])
  })
})

describe('WebTool clipper script & IPC/context-menu wiring', () => {
  it('generates syntactically valid clipper scripts and wires all IPC handlers cleanly', () => {
    expect(() => new Function(buildExtractClipHtmlScript('article'))).not.toThrow()
    expect(() => new Function(buildExtractClipHtmlScript('selection'))).not.toThrow()

    const viewSrc = fs.readFileSync(path.join(ROOT, 'src/main/plugins/webToolView.ts'), 'utf8')
    expect(viewSrc).toContain("contents.on('context-menu'")
    expect(viewSrc).toContain('摘录到当前笔记')
    expect(viewSrc).toContain('发给 AI 助手解释 / 总结')
    expect(viewSrc).toContain('用 OCR 识别图片文字')
    expect(viewSrc).toContain('goForward()')
    expect(viewSrc).toContain('navigateTo(')
    expect(viewSrc).toContain('stepZoom(')
    expect(viewSrc).toContain('extractClipHtml(')

    const mainSrc = fs.readFileSync(path.join(ROOT, 'src/main/index.ts'), 'utf8')
    expect(mainSrc).toContain("'web-tool:go-forward'")
    expect(mainSrc).toContain("'web-tool:navigate'")
    expect(mainSrc).toContain("'web-tool:step-zoom'")
    expect(mainSrc).toContain("'web-tool:list-bookmarks'")
    expect(mainSrc).toContain("'web-tool:save-bookmark'")
    expect(mainSrc).toContain("'web-tool:clip-markdown'")
    expect(mainSrc).toContain('isWebToolEntry(senderEntry)')

    const preloadSrc = fs.readFileSync(path.join(ROOT, 'src/preload/index.ts'), 'utf8')
    expect(preloadSrc).toContain('goForwardWebTool:')
    expect(preloadSrc).toContain('navigateWebTool:')
    expect(preloadSrc).toContain('stepWebToolZoom:')
    expect(preloadSrc).toContain('clipWebToolMarkdown:')
    expect(preloadSrc).toContain('onWebToolContextAction:')
  })
})
