import { describe, expect, it } from 'vitest'
import {
  WEB_TOOL_ACTION_META,
  analyzeSvgStatic,
  analyzeWebCronExpression,
  compareSvgOptimization,
  convertMeetingTimezones,
  decomposeUnicodeString,
  extractJsonSchemaOnly,
  formatSqlimeExcerpt,
  formatSquooshComparison,
  formatTableConvertOutput,
  inspectCyberChefShareUrl,
  isJsCompatibleRegexFlavor,
  matchItToolsLocalFallback,
  validateMermaidSource
} from '../src/shared/webToolActions'
import { PluginWritebackCoordinator } from '../src/main/core/pluginWriteback'

describe('Wave A — All 22 Web Plugin Dedicated Host Actions', () => {
  it('registers dedicated actions for all 22 remaining official web plugins', () => {
    expect(Object.keys(WEB_TOOL_ACTION_META)).toHaveLength(22)
    expect(WEB_TOOL_ACTION_META['web.crontab-guru'].actionLabel).toBe('保存调度说明')
    expect(WEB_TOOL_ACTION_META['web.excalidraw'].actionLabel).toBe('保存画板资料')
    expect(WEB_TOOL_ACTION_META['web.tailwind-play'].actionLabel).toBe('保存界面样例')
  })

  it('web.crontab-guru rejects 6-field cron and accepts 5-field cron', () => {
    expect(analyzeWebCronExpression('0 9 * * 1')).toMatchObject({ ok: true, fieldCount: 5, isSixField: false })
    const six = analyzeWebCronExpression('0 0 9 * * 1')
    expect(six.ok).toBe(false)
    expect(six.isSixField).toBe(true)
  })

  it('web.world-time-buddy converts 2026-12-13 Shanghai 09:00 to New York 2026-12-12 20:00 with UTC offsets', () => {
    const res = convertMeetingTimezones({
      baseDate: '2026-12-13',
      baseTime: '09:00',
      baseTimezone: 'Asia/Shanghai',
      zones: [
        { timezone: 'Asia/Shanghai', label: '上海' },
        { timezone: 'America/New_York', label: '纽约' }
      ]
    })
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.rows[0]).toMatchObject({ dateStr: '2026-12-13', timeStr: '09:00', utcOffset: 'UTC+08:00' })
      expect(res.rows[1]).toMatchObject({ dateStr: '2026-12-12', timeStr: '20:00', utcOffset: 'UTC-05:00' })
    }
  })

  it('web.unicode-lookup decomposes space, NBSP, and combining accent characters accurately', () => {
    const entries = decomposeUnicodeString(' \u00A0e\u0301')
    expect(entries.map((e) => e.codePointHex)).toEqual(['U+0020', 'U+00A0', 'U+0065', 'U+0301'])
    expect(entries[0].jsEscape).toBe('\\u0020')
    expect(entries[1].jsEscape).toBe('\\u00A0')
    expect(entries[3].jsEscape).toBe('\\u0301')
  })

  it('web.svgomg detects viewBox changes and never fabricates savings for single file', () => {
    const orig = analyzeSvgStatic('<svg width="24" height="24" viewBox="0 0 24 24"><path d="M0 0"/></svg>', 'orig.svg')
    const opt = analyzeSvgStatic('<svg viewBox="0 0 48 48"><path d="M0 0"/></svg>', 'opt.svg')
    const diff = compareSvgOptimization(opt, orig)
    expect(diff.viewBoxChanged).toBe(true)
    expect(diff.summaryLines.join('\n')).toContain('0 0 24 24')
    expect(diff.summaryLines.join('\n')).toContain('0 0 48 48')

    const single = compareSvgOptimization(opt, null)
    expect(single.savingsPercent).toBeNull()
    expect(single.deltaBytes).toBeNull()
  })

  it('web.json-crack schema-only mode strips all sample values', () => {
    const res = extractJsonSchemaOnly('{"id":"secret-123","title":"confidential","count":5}')
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.fields).toEqual([
        { path: 'id', types: ['string'] },
        { path: 'title', types: ['string'] },
        { path: 'count', types: ['number'] }
      ])
      expect(JSON.stringify(res.fields)).not.toContain('secret-123')
      expect(JSON.stringify(res.fields)).not.toContain('confidential')
    }
  })

  it('web.mermaid-live rejects incomplete syntax and accepts valid flowchart', () => {
    expect(validateMermaidSource('flowchart TD').ok).toBe(false)
    expect(validateMermaidSource('not a diagram\nfoo').ok).toBe(false)
    expect(validateMermaidSource('flowchart TD\n  A --> B').ok).toBe(true)
  })

  it('web.squoosh, web.cyberchef, web.regex101, web.table-convert, web.sqlime, and web.it-tools helpers work as specified', () => {
    const sq = formatSquooshComparison({ originalBytes: 100 * 1024, compressedBytes: 40 * 1024, format: 'webp' })
    expect(sq.savedPercent).toBe(60)
    expect(sq.largerThanOriginal).toBe(false)

    expect(inspectCyberChefShareUrl('https://gchq.github.io/CyberChef/#recipe=To_Base64&input=aGVsbG8').hasEmbeddedData).toBe(true)
    expect(isJsCompatibleRegexFlavor('JavaScript')).toBe(true)
    expect(isJsCompatibleRegexFlavor('PCRE2')).toBe(false)

    expect(formatTableConvertOutput({ raw: '| A | B |\n| --- | --- |\n| 1 | 2 |', format: 'markdown' }).ok).toBe(true)
    expect(formatTableConvertOutput({ raw: '| A | B |\n| --- | --- |\n| 1 |', format: 'markdown' }).ok).toBe(false)
    expect(formatTableConvertOutput({ raw: '\\begin{tabular}{ll}1&2\\end{tabular}', format: 'latex' })).toMatchObject({
      ok: true,
      markdown: '```latex\n\\begin{tabular}{ll}1&2\\end{tabular}\n```'
    })

    const sqlRes = formatSqlimeExcerpt({ sql: 'SELECT 1 AS n', resultText: 'n\n1', includeResult: true })
    expect(sqlRes.ok).toBe(true)
    if (sqlRes.ok) {
      expect(sqlRes.markdown).toContain('SELECT 1 AS n')
      expect(sqlRes.resultRowCount).toBe(2)
    }

    expect(matchItToolsLocalFallback('https://it-tools.tech/jwt-parser', 'JWT')?.pluginId).toBe('builtin.jwt-inspector')
  })

  it('PluginWritebackCoordinator.insertMarkdownWithAttachments rolls back all freshly created attachments on insert failure', async () => {
    const coord = new PluginWritebackCoordinator()
    coord.setActiveTarget(
      {
        vaultPath: '/vault',
        noteId: 'n1',
        noteTitle: '设计评审',
        isLocked: false,
        sessionUnlocked: true,
        revision: 1
      },
      '/vault'
    )
    const rolledBack: string[] = []
    let counter = 0
    const res = await coord.insertMarkdownWithAttachments({
      requestId: 'multi-att-fail',
      markdownTemplate: '![preview]({{ATT_0}})\n[src]({{ATT_1}})',
      attachments: [
        { placeholder: '{{ATT_0}}', buffer: Buffer.from('png-1'), fileName: 'a.png', mimeType: 'image/png' },
        { placeholder: '{{ATT_1}}', buffer: Buffer.from('src-2'), fileName: 'a.excalidraw', mimeType: 'application/json' }
      ],
      currentVaultPath: '/vault',
      sessionUnlocked: true,
      findExistingBySha256: () => null,
      saveAttachment: async (_buf, name) => ({ id: `att-${++counter}`, relPath: `assets/${name}` }),
      rollbackUnreferencedAttachment: (id) => {
        rolledBack.push(id)
      },
      sendToRenderer: () => false
    })
    expect(res.ok).toBe(false)
    expect(rolledBack).toEqual(['att-1', 'att-2'])
  })
})
