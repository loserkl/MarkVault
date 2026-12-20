import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  compileWebToolFindPlan,
  formatFindMatchesAsMarkdown,
  formatFindMatchesAsPlainText,
  normalizeSelectionForFind,
  parseMultiTermQuery,
  pushFindHistory,
  WEB_TOOL_FIND_MAX_QUERY_LENGTH,
  WEB_TOOL_FIND_MAX_TERMS
} from '../src/shared/webToolFind'
import {
  buildCheckFindDirtyScript,
  buildClearFindScript,
  buildExecuteFindScript,
  buildJumpFindScript,
  buildReadSelectionForFindScript,
  WEB_TOOL_FIND_HIGHLIGHT_CSS
} from '../src/main/plugins/webToolFindScripts'
import type { WebToolFindMatchItem } from '../src/shared/workbenchTypes'

const ROOT = path.resolve(__dirname, '..')

describe('WebTool Find pure query compiler & multi-term parser', () => {
  it('parses multi-term queries with quoted phrases, dedupe, and 5-term cap', () => {
    expect(parseMultiTermQuery('error timeout 504')).toEqual(['error', 'timeout', '504'])
    expect(parseMultiTermQuery('"connection reset" timeout ERROR error')).toEqual([
      'connection reset',
      'timeout',
      'ERROR'
    ])
    expect(parseMultiTermQuery('"connection reset" ERROR error', true)).toEqual([
      'connection reset',
      'ERROR',
      'error'
    ])
    expect(parseMultiTermQuery('a b c d e f g')).toHaveLength(WEB_TOOL_FIND_MAX_TERMS)
  })

  it('compiles plain, case-sensitive, whole-word, multi-term, and regex plans safely', () => {
    const empty = compileWebToolFindPlan({ query: '   ' })
    expect(empty).toEqual({ ok: true, empty: true, patterns: [], canFallbackNative: false })

    const plain = compileWebToolFindPlan({ query: 'api.v2' })
    expect(plain.ok).toBe(true)
    if (plain.ok && !plain.empty) {
      expect(plain.canFallbackNative).toBe(true)
      expect(plain.patterns).toHaveLength(1)
      const re = new RegExp(plain.patterns[0].source, plain.patterns[0].flags)
      expect('call api.v2 now'.match(re)).toEqual(['api.v2'])
      expect('call apiXv2 now'.match(re)).toBeNull()
    }

    const whole = compileWebToolFindPlan({ query: 'id', wholeWord: true })
    expect(whole.ok).toBe(true)
    if (whole.ok && !whole.empty) {
      expect(whole.canFallbackNative).toBe(false)
      const re = new RegExp(whole.patterns[0].source, whole.patterns[0].flags)
      expect('user id = 12, width = 10, video'.match(re)).toEqual(['id'])
    }

    // Whole-word with CJK / symbols must not break matching
    const wholeCjk = compileWebToolFindPlan({ query: '超时', wholeWord: true })
    expect(wholeCjk.ok).toBe(true)
    if (wholeCjk.ok && !wholeCjk.empty) {
      const re = new RegExp(wholeCjk.patterns[0].source, wholeCjk.patterns[0].flags)
      expect('请求超时重试'.match(re)).toEqual(['超时'])
    }

    const multi = compileWebToolFindPlan({ query: 'error timeout', multiTerm: true })
    expect(multi.ok).toBe(true)
    if (multi.ok && !multi.empty) {
      expect(multi.patterns).toHaveLength(2)
      expect(multi.patterns[0].termIndex).toBe(0)
      expect(multi.patterns[1].termIndex).toBe(1)
      expect(multi.canFallbackNative).toBe(false)
    }

    const regexOk = compileWebToolFindPlan({ query: 'ERR-\\d+', useRegex: true, matchCase: true })
    expect(regexOk.ok).toBe(true)
    if (regexOk.ok && !regexOk.empty) {
      expect(regexOk.patterns[0].flags).toBe('g')
      expect(regexOk.canFallbackNative).toBe(false)
    }

    const regexBad = compileWebToolFindPlan({ query: '[unclosed', useRegex: true })
    expect(regexBad.ok).toBe(false)
    if (!regexBad.ok) expect(regexBad.error).toContain('正则错误')

    const regexRedos = compileWebToolFindPlan({ query: '(a+)+b', useRegex: true })
    expect(regexRedos.ok).toBe(false)
    if (!regexRedos.ok) expect(regexRedos.error).toContain('回溯风险')

    const tooLong = compileWebToolFindPlan({ query: 'x'.repeat(WEB_TOOL_FIND_MAX_QUERY_LENGTH + 1) })
    expect(tooLong.ok).toBe(false)
  })

  it('normalizes webpage selections safely for Cmd/Ctrl+F prefill', () => {
    expect(normalizeSelectionForFind('  timeout  ')).toBe('timeout')
    expect(normalizeSelectionForFind('line1\nline2')).toBe('')
    expect(normalizeSelectionForFind('x'.repeat(121))).toBe('')
    expect(normalizeSelectionForFind('   ')).toBe('')
    expect(normalizeSelectionForFind(null)).toBe('')
  })

  it('maintains deduplicated search history and formats clean text/markdown exports', () => {
    let hist = pushFindHistory([], 'timeout')
    hist = pushFindHistory(hist, '504')
    hist = pushFindHistory(hist, 'timeout')
    expect(hist).toEqual(['timeout', '504'])

    const items: WebToolFindMatchItem[] = [
      {
        index: 0,
        termIndex: 0,
        matchedText: 'timeout',
        beforeText: 'Gateway ',
        afterText: ' after 30s',
        lineText: 'Gateway timeout after 30s on /api/order',
        heading: '错误日志'
      },
      // Duplicate match on the same line should be deduplicated in export
      {
        index: 1,
        termIndex: 1,
        matchedText: '30s',
        beforeText: 'timeout after ',
        afterText: ' on /api/order',
        lineText: 'Gateway timeout after 30s on /api/order',
        heading: '错误日志'
      },
      {
        index: 2,
        termIndex: 0,
        matchedText: 'timeout',
        beforeText: 'Retry ',
        afterText: ' succeeded',
        lineText: 'Retry timeout succeeded',
        heading: ''
      }
    ]

    const plain = formatFindMatchesAsPlainText(items)
    expect(plain.split('\n')).toEqual([
      '[错误日志] Gateway timeout after 30s on /api/order',
      'Retry timeout succeeded'
    ])

    const md = formatFindMatchesAsMarkdown({
      pageTitle: '订单网关监控',
      pageUrl: 'https://ops.example.com/logs',
      query: 'timeout 30s',
      total: 3,
      items
    })
    expect(md).toContain('### 页内搜索摘录：`timeout 30s`（共 3 处命中）')
    expect(md).toContain('> 来源：[订单网关监控](https://ops.example.com/logs)')
    expect(md).toContain('- **错误日志**：Gateway timeout after 30s on /api/order')
    expect(md).toContain('- Retry timeout succeeded')
  })
})

describe('WebTool Find isolated-world script generation & host wiring', () => {
  it('generates syntactically valid isolated-world scripts and CSS custom highlights', () => {
    expect(WEB_TOOL_FIND_HIGHLIGHT_CSS).toContain('::highlight(mv-find-term-0)')
    expect(WEB_TOOL_FIND_HIGHLIGHT_CSS).toContain('::highlight(mv-find-term-4)')
    expect(WEB_TOOL_FIND_HIGHLIGHT_CSS).toContain('::highlight(mv-find-active)')

    const plan = compileWebToolFindPlan({ query: 'error timeout', multiTerm: true })
    expect(plan.ok && !plan.empty).toBe(true)
    if (!plan.ok || plan.empty) return

    const scripts = [
      buildReadSelectionForFindScript(),
      buildExecuteFindScript({ query: 'error timeout', patterns: plan.patterns }),
      buildExecuteFindScript({ query: 'error timeout', patterns: plan.patterns, silent: true, stepDelta: 1 }),
      buildCheckFindDirtyScript(),
      buildJumpFindScript({ mode: 'step', delta: 1, termFilter: 0 }),
      buildJumpFindScript({ mode: 'index', index: 2 }),
      buildClearFindScript()
    ]
    for (const code of scripts) {
      // Syntax check every generated IIFE via Function parser
      expect(() => new Function(code)).not.toThrow()
    }
    // Never searches password inputs
    expect(scripts[1]).not.toContain("'password'")
    // Installs MutationObserver for dynamic page refresh and scrolls inner containers synchronously
    expect(scripts[1]).toContain('MutationObserver')
    expect(scripts[1]).toContain('parent.scrollTop = nextTop')
    expect(scripts[1]).toContain('parent.scrollLeft = nextLeft')
    expect(scripts[1]).not.toContain("behavior: 'smooth'")
    // Never calls native scrollIntoView() (which forcibly scrolls overflow:hidden ERP headers off-screen)
    expect(scripts[1]).not.toContain('.scrollIntoView(')
    expect(scripts[1]).toContain('__mvCanScrollDocument')
    expect(scripts[1]).toContain('handledByInnerY')
    expect(scripts[1]).toContain('lockedAppShellY')
    expect(scripts[1]).toContain('hasNativeFallbackSurface')
    // Detects domDirty during step navigation
    expect(scripts[4]).toContain('state.domDirty')
  })

  it('prevents ERP header squeeze by gating native findInPage and rescanning silently on route changes', () => {
    const viewSrc = fs.readFileSync(path.join(ROOT, 'src/main/plugins/webToolView.ts'), 'utf8')
    expect(viewSrc).toContain('domResult.hasNativeFallbackSurface')
    expect(viewSrc).toContain('const canTryNative = Boolean(')

    const modalSrc = fs.readFileSync(
      path.join(ROOT, 'src/renderer/src/components/WebToolPluginModal.tsx'),
      'utf8'
    )
    expect(modalSrc).toContain('executeFindNow({ silent: true })')
  })

  it('wires Cmd/Ctrl+F, F3, Cmd/Ctrl+G, focus handoff, and IPC across WebToolView, main, preload, and modal', () => {
    const viewSrc = fs.readFileSync(path.join(ROOT, 'src/main/plugins/webToolView.ts'), 'utf8')
    expect(viewSrc).toContain("input.code === 'KeyF'")
    expect(viewSrc).toContain("input.code === 'KeyG'")
    expect(viewSrc).toContain("input.code === 'F3'")
    expect(viewSrc).toContain('this.owner.webContents.focus()')
    expect(viewSrc).toContain("wc.findInPage(text, options)")
    expect(viewSrc).toContain("insertCSS(WEB_TOOL_FIND_HIGHLIGHT_CSS")
    expect(viewSrc).toContain('ensureFindDomWatcher')
    expect(viewSrc).toContain("action: 'results-updated'")

    const mainSrc = fs.readFileSync(path.join(ROOT, 'src/main/index.ts'), 'utf8')
    expect(mainSrc).toContain("'web-tool:find-query'")
    expect(mainSrc).toContain("'web-tool:find-jump'")
    expect(mainSrc).toContain("'web-tool:find-clear'")
    expect(mainSrc).toContain("'web-tool:read-selection'")
    expect(mainSrc).toContain("'web-tool:focus-page'")

    const preloadSrc = fs.readFileSync(path.join(ROOT, 'src/preload/index.ts'), 'utf8')
    expect(preloadSrc).toContain('findInWebTool:')
    expect(preloadSrc).toContain('jumpWebToolFind:')
    expect(preloadSrc).toContain('clearWebToolFind:')
    expect(preloadSrc).toContain('onWebToolFindCommand:')

    const modalSrc = fs.readFileSync(
      path.join(ROOT, 'src/renderer/src/components/WebToolPluginModal.tsx'),
      'utf8'
    )
    expect(modalSrc).toContain('onFind={() => void openFindFromHost()}')
    expect(modalSrc).toContain('WebToolFindBar')
    expect(modalSrc).toContain('WebToolFindListPanel')
    expect(modalSrc).toContain("action === 'results-updated'")
    expect(modalSrc).toContain("window.addEventListener('keydown', handleKeyDown, true)")
    // Find bar renders inline inside the h-9 top navigation bar (zero layout shift on WebContentsView)
    expect(modalSrc).toMatch(/data-guide-target="web-tool-navigation"[\s\S]*?findOpen \? \([\s\S]*?<WebToolFindBar/)
  })
})
