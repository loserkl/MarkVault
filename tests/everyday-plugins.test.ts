import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { EVERYDAY_PLUGINS, isWorkbenchPlugin, WORKBENCH_PLUGIN_MANIFESTS } from '../src/shared/workbenchPlugins'
import {
  base64UrlEncodeUtf8,
  buildFocusReviewMarkdown,
  decodeJwtToken,
  formatChineseTypography,
  formatJwtMarkdownSummary,
  formatPomodoroClock,
  generateMockDataset
} from '../src/shared/newPlugins'
import {
  calculateBatchTaxAmounts,
  calculateTaxAmount,
  countPastedText,
  discoverJsonPaths,
  extractJsonFields,
  htmlToCleanMarkdown,
  isValidChineseIdNumber,
  makePastedTable,
  normalizeHashDigest,
  reconcilePastedLists,
  redactPastedText
} from '../src/renderer/src/utils/everydayTools'
import {
  computeDateDifference,
  convertNumberBases,
  evaluateScratchpad,
  generateBatchIds,
  generateShadeScale,
  rgbToHsl
} from '../src/renderer/src/utils/workbenchExtras'
import {
  buildUrlFromParts,
  calculateIpv4Cidr,
  evaluateRegexLab,
  generateCodeFromJson,
  REGEX_INPUT_LIMIT
} from '../src/renderer/src/utils/workbenchExtras2'
import { nextCronRuns } from '../src/renderer/src/utils/workbenchAnalysis'

describe('Everyday High-Frequency Plugins', () => {
  it('registers the everyday plugins with concise labels and wires them in both plugin hosts', () => {
    expect(new Set(EVERYDAY_PLUGINS.map((plugin) => plugin.id)).size).toBe(EVERYDAY_PLUGINS.length)
    const standaloneSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/renderer/src/components/StandalonePluginHost.tsx'),
      'utf8'
    )
    const dataWorkbenchSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/renderer/src/components/workbench/DataWorkbenchTools.tsx'),
      'utf8'
    )
    for (const plugin of EVERYDAY_PLUGINS) {
      expect(isWorkbenchPlugin(plugin.id)).toBe(true)
      expect(WORKBENCH_PLUGIN_MANIFESTS.some((m) => m.id === plugin.id)).toBe(true)
      expect(plugin.name.length).toBeLessThanOrEqual(16)
      expect(plugin.description.length).toBeLessThanOrEqual(24)
      expect(standaloneSrc).toContain(`'${plugin.id}'`)
      expect(dataWorkbenchSrc).toContain(`'${plugin.id}'`)
    }
  })

  it('discovers JSON paths and extracts values/json/csv while preserving numeric literals', () => {
    const raw = '{"orders":[{"billNo":"SO1","amount":10.50},{"billNo":"SO2","amount":20.00}]}'
    const paths = discoverJsonPaths(raw)
    expect(paths).toContain('$.orders[*].billNo')
    expect(paths).toContain('$.orders[*].amount')

    const vals = extractJsonFields(raw, '$.orders[*].amount', 'values')
    expect(vals.text).toBe('10.50\n20.00')
    expect(vals.rows).toHaveLength(2)

    const csv = extractJsonFields(raw, '$.orders[*].billNo', 'csv')
    expect(csv.text).toContain('path,value')
    expect(csv.text).toContain('$.orders[0].billNo,SO1')
  })

  it('converts pasted Excel TSV/CSV into Markdown, HTML, CSV, and TSV tables', () => {
    const tsv = '单号\t数量\nSO01\t12\nSO02\t34'
    const md = makePastedTable(tsv, 'auto', true, { align: 'right', format: 'markdown' })
    expect(md.text).toContain('| ---: | ---: |')
    expect(md.rows).toEqual([
      ['SO01', '12'],
      ['SO02', '34']
    ])

    const html = makePastedTable(tsv, 'tsv', true, { align: 'center', format: 'html' })
    expect(html.text).toContain('<th style="text-align:center">单号</th>')
    expect(html.text).toContain('<td style="text-align:center">SO01</td>')
  })

  it('redacts sensitive fields while validating Chinese ID checksums to avoid false positives', () => {
    expect(isValidChineseIdNumber('11010519491231002X')).toBe(true)
    expect(isValidChineseIdNumber('202612090000123456')).toBe(false)

    const sample =
      '手机 13812345678，邮箱 dev@example.com，证件 11010519491231002X，单号 202612090000123456，IP 192.168.1.10'
    const out = redactPastedText(
      sample,
      { phone: true, email: true, identity: true, ip: true, customTerms: '内部代号' },
      false
    )
    expect(out.text).toContain('138****5678')
    expect(out.text).toContain('d***@example.com')
    expect(out.text).toContain('110105********002X')
    expect(out.text).toContain('202612090000123456') // non-ID 18-digit number untouched!
    expect(out.text).toContain('192.168.*.*')
    expect(out.totalHits).toBe(4)
  })

  it('counts text metrics, reconciles two lists, calculates exact tax & uppercase RMB, and converts HTML to Markdown', () => {
    const counted = countPastedText('你好世界 Hello world 2026\n\n第二段 MarkVault')
    expect(counted.metrics.han).toBe(7)
    expect(counted.metrics.words).toBe(3)
    expect(counted.metrics.paragraphs).toBe(2)

    const rec = reconcilePastedLists('A\nB\nB\nC', 'b\nC\nD', true, 'report')
    expect(rec.onlyA).toEqual(['A'])
    expect(rec.onlyB).toEqual(['D'])
    expect(rec.shared).toEqual(['B', 'C'])
    expect(rec.duplicates).toHaveLength(1)

    const single = calculateTaxAmount('11300.00', '13', true)
    expect(single.net).toBe('10,000.00')
    expect(single.tax).toBe('1,300.00')
    expect(single.gross).toBe('11,300.00')
    expect(single.uppercaseGross).toBe('壹万壹仟叁佰元整')

    const batch = calculateBatchTaxAmounts('服务费 1000\n托管费: ¥2000\n包装费¥500', '6', false)
    expect(batch.summary.net).toBe('3,500.00')
    expect(batch.summary.tax).toBe('210.00')
    expect(batch.summary.gross).toBe('3,710.00')

    // Reject >2 decimal places or >12 integer digits instead of silently chopping prefix digits into label
    expect(() => calculateBatchTaxAmounts('100.555', '6', false)).toThrow(/第 1 行金额格式无效/)
    expect(() => calculateBatchTaxAmounts('订单A 100.555', '6', false)).toThrow(/第 1 行金额格式无效/)
    expect(() => calculateBatchTaxAmounts('123456789012345', '6', false)).toThrow(/第 1 行金额格式无效/)

    const rich = htmlToCleanMarkdown('<h2>标题</h2><p>包含 <strong>加粗</strong> 与 <a href="https://a.com">链接</a></p><script>alert(1)</script>')
    expect(rich.markdown).toContain('## 标题')
    expect(rich.markdown).toContain('**加粗**')
    expect(rich.markdown).not.toContain('alert(1)')

    expect(normalizeHashDigest('0xAB:CD-ef 12')).toBe('abcdef12')
  })
})

describe('Workbench Plugin Bug-Fix Regressions', () => {
  it('generates strictly monotonic ULIDs within the same millisecond', () => {
    const ulids = generateBatchIds('ulid', 25)
    for (let i = 1; i < ulids.length; i++) {
      expect(ulids[i] > ulids[i - 1]).toBe(true)
    }
  })

  it('keeps neutral gray shade scales neutral without injecting red/pink saturation', () => {
    const shades = generateShadeScale({ r: 128, g: 128, b: 128 })
    for (const s of shades) {
      const hex = s.hex.slice(1)
      const r = parseInt(hex.slice(0, 2), 16)
      const g = parseInt(hex.slice(2, 4), 16)
      const b = parseInt(hex.slice(4, 6), 16)
      expect(rgbToHsl({ r, g, b }).s).toBeLessThanOrEqual(2)
    }
  })

  it('evaluates thousands-separated numbers, compound percentage terms, and multi-arg functions accurately', () => {
    const res = evaluateScratchpad('1,200 + 800\n100 + 2 * 10%\nround(3.14159, 2)\nmin(9, 2, 7)')
    expect(res.lines[0].value).toBe(2000)
    expect(res.lines[1].value).toBeCloseTo(100.2, 6)
    expect(res.lines[2].value).toBe(3.14)
    expect(res.lines[3].value).toBe(2)
  })

  it('auto-detects 0x/0b/0o prefixes in convertNumberBases and handles O(1) UTC date workdays', () => {
    expect(convertNumberBases('0xFF', 10)?.dec).toBe('255')
    expect(convertNumberBases('-0b1010', 10)?.dec).toBe('-10')

    const diff = computeDateDifference('2026-01-01', '2026-01-15')
    expect(diff?.totalDays).toBe(14)
    expect(diff?.workdays).toBe(10)
  })

  it('generates valid nested Java inner classes, ordered Python dataclasses, and safe MySQL DDL', () => {
    const sample = '{"note": null, "id": 1, "name": "ok", "child": {"code": "C1"}, "user_id": 2, "userId": 3}'
    const java = generateCodeFromJson(sample, 'java', 'OrderDto')
    // Inner class must appear BEFORE the final closing brace of OrderDto
    const outerIdx = java.indexOf('public class OrderDto {')
    const innerIdx = java.indexOf('  public static class Child {')
    expect(outerIdx).toBeGreaterThan(-1)
    expect(innerIdx).toBeGreaterThan(outerIdx)
    expect(java.endsWith('}')).toBe(true)

    const py = generateCodeFromJson(sample, 'python', 'OrderDto')
    const noteIdx = py.indexOf('note: Optional[str] = None')
    const nameIdx = py.indexOf('name: str')
    expect(nameIdx).toBeGreaterThan(-1)
    expect(noteIdx).toBeGreaterThan(nameIdx)

    const ddl = generateCodeFromJson('{"user_id": 1, "userId": 2, "o\'brien": "x"}', 'mysql', "o'table")
    expect(ddl).toContain('`user_id`')
    expect(ddl).toContain('`user_id_2`')
    expect(ddl).toContain("''")
  })

  it('enforces REGEX_INPUT_LIMIT, normalizes URL parts, classifies CGNAT/link-local CIDR, and evaluates Cron in IANA timezones', () => {
    const big = evaluateRegexLab('a', 'g', 'a'.repeat(REGEX_INPUT_LIMIT + 10))
    expect(big.valid).toBe(false)

    const built = buildUrlFromParts({
      protocol: 'https',
      host: 'api.example.com',
      pathname: 'v2/orders',
      hash: 'top',
      params: [{ key: 'k', value: '1', enabled: true }]
    })
    expect(built).toBe('https://api.example.com/v2/orders?k=1#top')

    expect(calculateIpv4Cidr('100.64.0.1/24')?.isPrivate).toBe(true)
    expect(calculateIpv4Cidr('169.254.1.1/16')?.isPrivate).toBe(true)

    // 09:00 in Asia/Shanghai (UTC+8) = 01:00 UTC; 09:00 in America/New_York (EST, UTC-5 in Jan) = 14:00 UTC
    const after = new Date('2026-01-05T00:00:00Z')
    const shanghaiRuns = nextCronRuns('0 9 * * *', 'unix', after, 1, false, 'Asia/Shanghai')
    const nyRuns = nextCronRuns('0 9 * * *', 'unix', after, 1, false, 'America/New_York')
    expect(shanghaiRuns[0].toISOString()).toBe('2026-01-05T01:00:00.000Z')
    expect(nyRuns[0].toISOString()).toBe('2026-01-05T14:00:00.000Z')
  })

  it('covers chinese typography, jwt decode, mock dataset, and pomodoro helpers', () => {
    const typo = formatChineseTypography('测试MarkVault2.0版本,支持中文排版!', {
      panguSpacing: true,
      normalizePunctuation: true,
      trimWhitespace: true,
      convertMode: 'none'
    })
    expect(typo.output).toBe('测试 MarkVault2.0 版本，支持中文排版！')

    const s2t = formatChineseTypography('软件开发', {
      panguSpacing: false,
      normalizePunctuation: false,
      trimWhitespace: false,
      convertMode: 's2t'
    })
    expect(s2t.output).toBe('軟件開發')

    const nowMs = 1_760_000_000_000
    const nowSec = Math.floor(nowMs / 1000)
    const segA = base64UrlEncodeUtf8(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
    const segB = base64UrlEncodeUtf8(JSON.stringify({ sub: 'u1', exp: nowSec + 7200 }))
    const decoded = decodeJwtToken([segA, segB, 'demo'].join('.'), nowMs)
    expect(decoded.ok).toBe(true)
    expect(decoded.status).toBe('valid')
    expect(formatJwtMarkdownSummary(decoded)).toContain('JWT')

    const mockData = generateMockDataset({ kind: 'bill-no', count: 2, format: 'lines', prefix: 'PO2026' })
    expect(mockData.output).toBe('PO20260001\nPO20260002')

    expect(formatPomodoroClock(1505)).toBe('25:05')
    expect(formatPomodoroClock(-10)).toBe('00:00')
    expect(formatPomodoroClock(Number.NaN)).toBe('00:00')
    expect(buildFocusReviewMarkdown([{ id: '1', task: '联调', minutes: 25, finishedAt: '10:30' }], '2026-12-10')).toContain('25 分钟')

    // Edge-case guards: non-object JWT payload, invalid base64url, count bounds, SQL escaping
    const arrSeg = base64UrlEncodeUtf8('[1,2,3]')
    expect(decodeJwtToken([arrSeg, segB, 'demo'].join('.'), nowMs).ok).toBe(false)
    expect(decodeJwtToken('bad$chars.abc.sig', nowMs).ok).toBe(false)

    const clamped = generateMockDataset({ kind: 'uuid', count: 9999, format: 'json' })
    expect(clamped.rows).toHaveLength(200)
    const minClamped = generateMockDataset({ kind: 'bill-no', count: -5, format: 'markdown', prefix: 'A|B' })
    expect(minClamped.rows).toHaveLength(1)
    expect(minClamped.output).toContain('A\\|B0001')
  })
})
