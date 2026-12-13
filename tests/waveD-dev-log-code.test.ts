import { describe, expect, it } from 'vitest'
import {
  analyzeJsonModelEvidence,
  buildJwtDiagnosticSummary,
  buildLogEventExcerpt,
  diffUrlParamSnapshots,
  formatCommandTemplateForNote,
  formatInstantInTimezone,
  formatRegexRuleExample,
  generateEvidenceModelCode,
  inspectJsonArrayWildcard,
  offsetToLineCol
} from '../src/shared/waveDBuiltinHelpers'
import { buildUrlFromParts, parseUrlParts } from '../src/renderer/src/utils/workbenchExtras2'

describe('Wave D — 9 dev, log, regex, cron, JWT, and URL builtin helpers', () => {
  it('1. builtin.json-extract: distinguishes 0 / missing / null / empty and copies only missing paths', () => {
    const jsonText = JSON.stringify([{ qty: 0 }, {}, { qty: null }, { qty: '' }])
    const res = inspectJsonArrayWildcard(jsonText, '$[*].qty')
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.rows.map((r) => r.status)).toEqual(['value', 'missing', 'null', 'empty'])
    expect(res.rows[0].displayValue).toBe('0')
    expect(res.rows[1].concretePath).toBe('$[1].qty')
    const missingPaths = res.rows.filter((r) => r.status === 'missing').map((r) => r.concretePath)
    expect(missingPaths).toEqual(['$[1].qty'])
  })

  it('2. builtin.log-analyzer: excerpts exact ±N context around target line and clamps to bounds', () => {
    const lines = Array.from({ length: 100 }, (_, i) => {
      const no = i + 1
      const ts = `2026-12-13 10:00:${String(no % 60).padStart(2, '0')}`
      if (no === 20) {
        return { lineNo: no, level: 'ERROR', timestamp: ts, raw: `${ts} ERROR [svc] order failed at line 20` }
      }
      if (no === 90) {
        return { lineNo: no, level: 'ERROR', timestamp: ts, raw: `${ts} ERROR [svc] unrelated error at line 90` }
      }
      return { lineNo: no, level: 'INFO', timestamp: ts, raw: `${ts} INFO [svc] msg ${no}` }
    })
    const excerpt = buildLogEventExcerpt({
      allLines: lines,
      targetLineNo: 20,
      contextCount: 2,
      sourceLabel: 'app.log',
      coverageNote: '已加载全部 100 行'
    })
    expect(excerpt).not.toBeNull()
    expect(excerpt!.fromLine).toBe(18)
    expect(excerpt!.toLine).toBe(22)
    expect(excerpt!.markdown).toContain('order failed at line 20')
    expect(excerpt!.markdown).not.toContain('line 90')
    expect(excerpt!.markdown).toContain('L18–L22')

    const clamped = buildLogEventExcerpt({
      allLines: lines,
      targetLineNo: 1,
      contextCount: 5
    })
    expect(clamped).not.toBeNull()
    expect(clamped!.fromLine).toBe(1)
    expect(clamped!.toLine).toBe(6)
  })

  it('3. builtin.code-gen: captures missing/null evidence and emits consistent TS + Markdown table', () => {
    const ev = analyzeJsonModelEvidence('[{"id":1,"memo":null},{"id":2,"memo":"hi"},{"id":3}]')
    expect(ev.ok).toBe(true)
    if (!ev.ok) return
    const memo = ev.fields.find((f) => f.key === 'memo')
    expect(memo).toBeDefined()
    expect(memo?.present).toBe(2)
    expect(memo?.missing).toBe(1)
    expect(memo?.nullCount).toBe(1)

    const ts = generateEvidenceModelCode({ fields: ev.fields, target: 'ts', rootName: 'OrderItem' })
    expect(ts).toContain('id: number;')
    expect(ts).toContain('memo?: string | null;')

    const md = generateEvidenceModelCode({ fields: ev.fields, target: 'markdown', rootName: 'OrderItem' })
    expect(md).toContain('| `memo` | 2/3 | 1 | 1 |')
  })

  it('4. builtin.command-library: inserts reusable template keeping {{param}} slots without filled values', () => {
    const md = formatCommandTemplateForNote({
      title: '查看容器日志',
      category: 'Docker',
      description: '按行查看最近日志',
      templateContent: 'docker logs --tail {{count:20}} {{container}}',
      templateParams: [
        { name: 'count', defaultValue: '20' },
        { name: 'container', defaultValue: '' }
      ]
    })
    expect(md).toContain('docker logs --tail {{count:20}} {{container}}')
    expect(md).not.toContain('--tail 8')
    expect(md).toContain('`{{container}}`')
    expect(md).toContain('必填（无默认值）')
  })

  it('5. builtin.cron-tool: renders comparison timezone on the exact same UTC instant with UTC offsets', () => {
    // 2026-12-14 09:00:00 Asia/Shanghai == 2026-12-14 01:00:00 UTC
    const instant = new Date('2026-12-14T01:00:00.000Z')
    const shanghai = formatInstantInTimezone(instant, 'Asia/Shanghai')
    const utc = formatInstantInTimezone(instant, 'UTC')
    expect(shanghai.text).toBe('2026-12-14 09:00:00')
    expect(shanghai.offset).toBe('UTC+08:00')
    expect(utc.text).toBe('2026-12-14 01:00:00')
    expect(utc.offset).toBe('UTC+00:00')
  })

  it('6. builtin.jwt-inspector: diagnostic summary reports explicit verify state and omits secrets/tokens/subjects', () => {
    const unverified = buildJwtDiagnosticSummary({
      alg: 'HS256',
      statusLabel: '有效',
      issuedAt: '2026-12-13 09:00:00',
      expiresAt: '2026-12-13 11:00:00',
      verifyState: 'idle',
      claimNames: ['sub', 'role', 'exp']
    })
    expect(unverified).toContain('未验证')
    expect(unverified).toContain('`sub`')
    expect(unverified).not.toContain('user_10086')
    expect(unverified).not.toContain('super-secret')
    expect(unverified).not.toContain('eyJ')

    const verified = buildJwtDiagnosticSummary({
      alg: 'HS256',
      statusLabel: '有效',
      verifyState: 'valid',
      claimNames: ['role']
    })
    expect(verified).toContain('通过')

    const rs256 = buildJwtDiagnosticSummary({
      alg: 'RS256',
      statusLabel: '有效',
      verifyState: 'idle',
      claimNames: ['role']
    })
    expect(rs256).toContain('仅支持本地 HS256 验签')
  })

  it('7. builtin.regex-lab: locates exact line/col and exports single-match & negative rule examples', () => {
    const sample = 'first unrelated line\norder SKU-42 shipped\nthird unrelated line'
    const idx = sample.indexOf('SKU-42')
    const loc = offsetToLineCol(sample, idx)
    expect(loc.line).toBe(2)
    expect(loc.col).toBe(7)
    expect(loc.lineText).toBe('order SKU-42 shipped')

    const positive = formatRegexRuleExample({
      pattern: 'SKU-(\\d+)',
      flags: 'g',
      sampleLine: loc.lineText,
      lineNo: loc.line,
      matchedValue: 'SKU-42',
      groups: ['42']
    })
    expect(positive).toContain('第 2 行')
    expect(positive).toContain('`SKU-42`')
    expect(positive).toContain('`$1` = `42`')
    expect(positive).not.toContain('first unrelated line')
    expect(positive).not.toContain('third unrelated line')

    const negative = formatRegexRuleExample({
      pattern: 'SKU-(\\d+)',
      flags: 'g',
      sampleLine: 'plain-text-no-code',
      isNegativeExample: true
    })
    expect(negative).toContain('负例（预期无命中）')
    expect(negative).toContain('plain-text-no-code')
  })

  it('8. builtin.net-url-studio: disabling first duplicate key preserves second, + space encoding, and #hash', () => {
    const raw = 'https://api.example.com/search?tag=A&tag=B&q=A+B#spec'
    const parsed = parseUrlParts(raw)
    expect(parsed).not.toBeNull()
    const baseline = {
      hash: parsed!.hash,
      params: parsed!.params.map((p) => ({ ...p }))
    }
    const edited = {
      ...parsed!,
      params: parsed!.params.map((p, idx) => (idx === 0 ? { ...p, enabled: false } : p))
    }
    const rebuilt = buildUrlFromParts(edited)
    expect(rebuilt).toBe('https://api.example.com/search?tag=B&q=A+B#spec')

    const diff = diffUrlParamSnapshots(baseline, edited)
    expect(diff.hashChanged).toBe(false)
    expect(diff.items).toHaveLength(1)
    expect(diff.items[0].kind).toBe('disabled')
    expect(diff.items[0].detail).toContain('tag=A')
  })
})
