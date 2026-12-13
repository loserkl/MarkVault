import { describe, expect, it } from 'vitest'
import {
  analyzeListReconcileProvenance,
  buildAesInputFingerprint,
  buildQrInsertDefaults,
  buildReconcileProvenanceReport,
  buildRedactionAuditSummary,
  buildSqlEscapeAuditRows,
  buildTextSessionChangeSummary,
  createSavedContrastGroup,
  extractScratchpadDependencyTrace,
  formatContrastGroupsMarkdown,
  formatMockRowsBatch,
  formatSelectedTableColumns,
  inspectDataConversionDiff,
  isAesEnvelopeFresh,
  isImageRenderFresh,
  isQrRenderFresh,
  locateRedactionMatches,
  parseBatchTaxLenient,
  resolveDiagramPreviewState,
  validateSqlBatchRecords
} from '../src/shared/waveEBuiltinHelpers'
import { evaluateScratchpad } from '../src/renderer/src/utils/workbenchExtras'
import { makePastedTable } from '../src/renderer/src/utils/everydayTools'

describe('Wave E — 15 table, SQL, reconcile, calc, text, image, diagram, QR, color & crypto builtin helpers', () => {
  it('1. builtin.table-paste: preserves RFC-4180 quoted CSV cells and excludes unchecked columns cleanly', () => {
    const csv = '客户,内部备注,数量\n"华东,一部",勿外发,100\n华南二部,审核中,250'
    const parsed = makePastedTable(csv, 'csv', true, { align: 'left', format: 'markdown' })
    const out = formatSelectedTableColumns({
      headers: parsed.headers,
      rows: parsed.rows,
      selectedIndices: [0, 2],
      align: 'left',
      format: 'markdown'
    })
    expect(out.selectedCount).toBe(2)
    expect(out.totalColumns).toBe(3)
    expect(out.rowCount).toBe(2)
    expect(out.text).toContain('华东,一部')
    expect(out.text).toContain('100')
    expect(out.text).not.toContain('内部备注')
    expect(out.text).not.toContain('勿外发')
  })

  it('2. builtin.data-converter: flags null vs empty string merge and leading-zero ID preservation risk', () => {
    const diff = inspectDataConversionDiff({
      sourceRows: [
        { id: '001', memo: null, empty: '' },
        { id: '002', memo: '', empty: 'ok' }
      ],
      targetFormat: 'csv'
    })
    expect(diff.issues.some((i) => i.field === 'memo' && i.kind === 'null-empty-merge')).toBe(true)
    expect(diff.issues.some((i) => i.field === 'id' && i.kind === 'leading-zero')).toBe(true)
  })

  it('3. builtin.sql-escape: audits 1-based line numbers, skips header/blank/duplicate, preserves 001 and O\'\'Neil', () => {
    const raw = "单号\n001\n\nO'Neil\n001"
    const rows = buildSqlEscapeAuditRows(raw, {
      columnIndex: 0,
      trim: true,
      stripOuterQuotes: false,
      ignoreEmpty: true,
      dedupe: true,
      skipFirstLineHeader: true,
      quoteChar: "'",
      quoteEscape: 'double'
    })
    expect(rows.map((r) => [r.lineNo, r.status, r.skipReason ?? '', r.formattedPreview])).toEqual([
      [1, 'skipped', '表头', ''],
      [2, 'included', '', "'001'"],
      [3, 'skipped', '空白', ''],
      [4, 'included', '', "'O''Neil'"],
      [5, 'skipped', '重复', "'001'"]
    ])
  })

  it('4. builtin.sql-workbench: blocks UPDATE/UPSERT/DELETE when any row has blank key and reports exact 1-based row', () => {
    const res = validateSqlBatchRecords({
      records: [
        { id: 1001, status: 'paid' },
        { id: '', status: 'pending' },
        { id: null, status: 'shipped' }
      ],
      operation: 'update',
      keyCol: 'id',
      allColumns: ['id', 'status'],
      excludedCols: new Set()
    })
    expect(res.missingKeyRows).toEqual([2, 3])
    expect(res.blockingError).toContain('第 2 行')
    expect(res.blockingError).toContain('第 3 行')
  })

  it('5. builtin.list-reconcile: tracks exact 1-based line provenance per side and swaps side labels cleanly', () => {
    const left = 'A\nB\nA'
    const right = 'A\nB'
    const map = analyzeListReconcileProvenance(left, right, { ignoreCase: false, stripQuotes: false })
    expect(map.get('A')?.leftHits.map((h) => h.lineNo)).toEqual([1, 3])
    expect(map.get('A')?.rightHits.map((h) => h.lineNo)).toEqual([1])

    const report = buildReconcileProvenanceReport({
      leftRaw: right,
      rightRaw: left,
      ignoreCase: false,
      stripQuotes: false,
      leftLabel: '清单 B',
      rightLabel: '清单 A'
    })
    expect(report).toContain('清单 B vs 清单 A')
    expect(report).toContain('2 次 (L1, L3)')
  })

  it('6. builtin.amount-tax: leniently computes valid-row subtotal while flagging invalid line and gating formal report', () => {
    const badBatch = 'A 113.00\nB 待确认\nC 226.00'
    const res = parseBatchTaxLenient(badBatch, '13', true)
    expect(res.rateOk).toBe(true)
    expect(res.hasErrors).toBe(true)
    expect(res.validRows.map((r) => r.lineNo)).toEqual([1, 3])
    expect(res.invalidRows).toHaveLength(1)
    expect(res.invalidRows[0].lineNo).toBe(2)
    expect(res.subtotal.gross).toBe('339.00')
    expect(res.subtotal.net).toBe('300.00')
    expect(res.subtotal.tax).toBe('39.00')
    expect(res.formalReportMarkdown).toBe('')

    const fixed = parseBatchTaxLenient('A 113.00\nB 113.00\nC 226.00', '13', true)
    expect(fixed.hasErrors).toBe(false)
    expect(fixed.formalReportMarkdown).toContain('税率：13%')
    expect(fixed.formalReportMarkdown).toContain('逐行四舍五入至分')
    expect(fixed.formalReportMarkdown).toContain('¥452.00')
  })

  it('7. builtin.calc-converter: extracts ONLY transitive variable dependencies excluding unrelated lines/comments', () => {
    const sheet = [
      '// 无关备注',
      'unrelated = 999',
      'price = 80',
      'qty = 3',
      'price * qty'
    ].join('\n')
    const evaluated = evaluateScratchpad(sheet)
    const trace = extractScratchpadDependencyTrace(evaluated.lines, 5)
    expect(trace.ok).toBe(true)
    if (!trace.ok) return
    expect(trace.includedLineNumbers).toEqual([3, 4, 5])
    expect(trace.markdown).toContain('price = 80')
    expect(trace.markdown).toContain('qty = 3')
    expect(trace.markdown).toContain('240')
    expect(trace.markdown).not.toContain('unrelated')
    expect(trace.markdown).not.toContain('无关备注')
  })

  it('8. builtin.uuid-mock: reformats identical batch across CSV / JSON / SQL without regenerating IDs', () => {
    const batch = [
      { order_no: 'SO2026-0001', amount: 120 },
      { order_no: 'SO2026-0002', amount: 240 }
    ]
    const csv = formatMockRowsBatch(batch, 'csv', 'orders_a')
    const json = formatMockRowsBatch(batch, 'json', 'orders_a')
    const sql1 = formatMockRowsBatch(batch, 'sql', 'orders_a')
    const sql2 = formatMockRowsBatch(batch, 'sql', 'orders_b')
    expect(csv).toContain('SO2026-0001')
    expect(json).toContain('SO2026-0001')
    expect(sql1).toContain('INSERT INTO `orders_a`')
    expect(sql2).toContain('INSERT INTO `orders_b`')
    expect(sql2).toContain('SO2026-0001')
    expect(sql2).toContain('SO2026-0002')
  })

  it('9. builtin.text-studio: summarizes session baseline vs current changes with original 1-based line numbers', () => {
    const summary = buildTextSessionChangeSummary('A\na\n B ', 'A\nB', ['去首尾空格', '忽略大小写去重'])
    expect(summary.beforeLines).toBe(3)
    expect(summary.afterLines).toBe(2)
    expect(summary.removedCount).toBe(1)
    expect(summary.modifiedCount).toBe(1)
    expect(summary.rows.some((r) => r.kind === 'removed' && r.origLineNo === 2 && r.before === 'a')).toBe(true)
    expect(summary.rows.some((r) => r.kind === 'modified' && r.origLineNo === 3 && r.before === ' B ' && r.after === 'B')).toBe(true)
  })

  it('10. builtin.text-redact: locates hits with line/col and builds secret-free audit summary', () => {
    const src = '联系 a@example.com\n抄送 b@example.com'
    const hits = locateRedactionMatches(src, { email: true })
    expect(hits).toHaveLength(2)
    expect(hits.map((h) => h.lineNo)).toEqual([1, 2])
    const audit = buildRedactionAuditSummary({
      totalHits: 2,
      breakdown: [{ label: '邮箱', count: 2 }],
      enabledRuleLabels: ['邮箱']
    })
    expect(audit).toContain('邮箱 2 处')
    expect(audit).not.toContain('a@example.com')

    const zeroAudit = buildRedactionAuditSummary({
      totalHits: 0,
      breakdown: [],
      enabledRuleLabels: ['手机号', '邮箱']
    })
    expect(zeroAudit).toContain('未命中任何敏感项')
    expect(zeroAudit).toContain('手机号、邮箱')
  })

  it('11. builtin.image-studio: rejects stale render when settings change during encoding', () => {
    expect(isImageRenderFresh({ sourceToken: 1, settingsKey: 'webp|82|75||1' }, 1, 'webp|82|75||1')).toBe(true)
    expect(isImageRenderFresh({ sourceToken: 1, settingsKey: 'webp|82|75||1' }, 1, 'webp|82|50||1')).toBe(false)
    expect(isImageRenderFresh(null, 1, 'webp|82|50||1')).toBe(false)
  })

  it('12. builtin.diagram-tool: accurately reports fresh / stale / error preview states', () => {
    expect(resolveDiagramPreviewState({ source: 'graph TD\nA-->B', renderedSource: 'graph TD\nA-->B', hasSvg: true, busy: false, error: '' }).status).toBe('fresh')
    expect(resolveDiagramPreviewState({ source: 'graph TD\nA-->C', renderedSource: 'graph TD\nA-->B', hasSvg: true, busy: false, error: '' }).status).toBe('stale')
    const errState = resolveDiagramPreviewState({ source: 'broken', renderedSource: 'graph TD\nA-->B', hasSvg: true, busy: false, error: 'syntax error' })
    expect(errState.status).toBe('error')
    expect(errState.label).toContain('保留上次成功预览')
  })

  it('13. builtin.qr-tool: Wi-Fi default caption omits password, carries security notice, and blocks stale QR on error', () => {
    const wifiDef = buildQrInsertDefaults({
      builder: 'wifi',
      rawText: '',
      wifiSsid: 'Corp-5G',
      vcardName: '',
      contactTarget: '',
      customCaption: ''
    })
    expect(wifiDef.defaultCaption).toBe('Wi-Fi：Corp-5G')
    expect(wifiDef.securityNotice).toContain('凭据')

    expect(isQrRenderFresh('key-1', 'key-1', true, '')).toBe(true)
    expect(isQrRenderFresh('key-1', 'key-2', true, '')).toBe(false)
    expect(isQrRenderFresh('key-1', 'key-1', true, '内容超过二维码容量上限')).toBe(false)
  })

  it('14. builtin.color-studio: saves contrast pair with WCAG verdicts and formats specification table', () => {
    const g = createSavedContrastGroup({
      id: 'p1',
      name: '正文默认',
      fgHex: '#000000',
      bgHex: '#ffffff',
      ratio: 21
    })
    expect(g.aaLarge).toBe(true)
    expect(g.aaBody).toBe(true)
    expect(g.aaa).toBe(true)
    const md = formatContrastGroupsMarkdown([g])
    expect(md).toContain('| 正文默认 | `#000000` | `#FFFFFF` | 21:1 | 通过 | 通过 | 通过 |')
  })

  it('15. builtin.password-crypto: invalidates AES result immediately on input or passphrase change', () => {
    const fp = buildAesInputFingerprint('MV1:cipher', 'right-pass')
    const env = { mode: 'decrypt' as const, value: 'secret-plaintext', fingerprint: fp }
    expect(isAesEnvelopeFresh(env, 'MV1:cipher', 'right-pass')).toBe(true)
    expect(isAesEnvelopeFresh(env, 'MV1:cipher', 'wrong-pass')).toBe(false)
    expect(isAesEnvelopeFresh(env, 'MV1:other', 'right-pass')).toBe(false)
    expect(isAesEnvelopeFresh(null, 'MV1:cipher', 'wrong-pass')).toBe(false)
  })
})
