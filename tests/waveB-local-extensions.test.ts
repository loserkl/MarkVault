import { describe, expect, it } from 'vitest'
import {
  WAVE_B_OFFICIAL_EXT_IDS,
  generateUuidBatch,
  runWaveBOfficialExtension
} from '../src/shared/localExtensionEngine'

describe('Wave B — All 28 Remaining Official Local Extensions Acceptance Suite', () => {
  it('registers all 28 Wave B official extension IDs', () => {
    expect(WAVE_B_OFFICIAL_EXT_IDS).toHaveLength(28)
  })

  it('1. ext.json-to-java-ts merges all samples, separates Java/TS views, flags null-only optional memo', () => {
    const res = runWaveBOfficialExtension('ext.json-to-java-ts', '[{"id":1},{"id":2,"memo":null}]')!
    expect(res.ok).toBe(true)
    const ts = res.views!.find((v) => v.id === 'ts')!.output
    const java = res.views!.find((v) => v.id === 'java')!.output
    expect(ts).toContain('id: number;')
    expect(ts).toContain('memo?: unknown | null;')
    expect(ts).toContain('非空类型待确认')
    expect(ts).not.toContain('public class')
    expect(java).toContain('private Long id;')
  })

  it('2. ext.excel-two-col-case supports custom column name and blocks duplicate code conflict', () => {
    const okRes = runWaveBOfficialExtension('ext.excel-two-col-case', '83\t借入\n84\t归还', {
      caseColumnName: 'status'
    })!
    expect(okRes.blockingConflict).toBeFalsy()
    expect(okRes.output).toContain('CASE status')
    expect(okRes.output).toContain("WHEN 83 THEN '借入'")

    const conflictRes = runWaveBOfficialExtension('ext.excel-two-col-case', '83\t借入\n84\t归还\n83\t其他', {
      caseColumnName: 'status'
    })!
    expect(conflictRes.blockingConflict).toBe(true)
    expect(conflictRes.conflicts![0].message).toContain('1、3')
    expect(conflictRes.output).toBe('')
  })

  it('3. ext.uuid-batch keeps one shared batch across UUID / 32-char and enforces 200 cap', () => {
    const batch = generateUuidBatch(3)
    const res = runWaveBOfficialExtension('ext.uuid-batch', '3', { uuidSeedBatch: batch })!
    const uuidLines = res.views!.find((v) => v.id === 'uuid')!.output.split('\n')
    const hexLines = res.views!.find((v) => v.id === 'hex32')!.output.split('\n')
    expect(uuidLines).toHaveLength(3)
    expect(hexLines).toEqual(uuidLines.map((u) => u.replace(/-/g, '')))

    const over = runWaveBOfficialExtension('ext.uuid-batch', '201')!
    expect(over.ok).toBe(false)
    expect(over.error).toContain('200')
  })

  it('4. ext.log-extract-ids tracks occurrences per ID and keeps pure ID copy clean', () => {
    const log = 'INFO SO2026001 created\nINFO PO2026002 paid\nWARN SO2026001 retry'
    const res = runWaveBOfficialExtension('ext.log-extract-ids', log)!
    const pure = res.views!.find((v) => v.id === 'pure')!.output
    expect(pure).toBe('SO2026001\nPO2026002')
    expect(res.table!.rows[0].cells).toEqual(['SO2026001', '2', 'L1'])
    expect(res.table!.rows[0].expandDetail).toContain('L3')
  })

  it('5. ext.line-dedupe-sort toggles preserve first-seen order vs ascending with blank/dup counts', () => {
    const sample = 'B\nA\nB\n\n'
    const preserved = runWaveBOfficialExtension('ext.line-dedupe-sort', sample, { dedupePreserveOrder: true })!
    expect(preserved.output).toBe('B\nA')
    const sorted = runWaveBOfficialExtension('ext.line-dedupe-sort', sample, { dedupePreserveOrder: false })!
    expect(sorted.output).toBe('A\nB')
  })

  it('6. ext.snake-to-camel preserves leading underscores and detects collisions until renamed', () => {
    const lead = runWaveBOfficialExtension('ext.snake-to-camel', '_order_id', { snakePreserveLeading: true })!
    expect(lead.output).toBe('_orderId')

    const collide = runWaveBOfficialExtension('ext.snake-to-camel', 'order_id\norder__id')!
    expect(collide.blockingConflict).toBe(true)

    const fixed = runWaveBOfficialExtension('ext.snake-to-camel', 'order_id\norder__id', {
      snakeRenameOverrides: { 1: 'orderIdAlt' }
    })!
    expect(fixed.blockingConflict).toBe(false)
    expect(fixed.output).toBe('orderId\norderIdAlt')
  })

  it('7. ext.camel-to-snake splits acronyms accurately (userID, HTTPServerURL, line2Count)', () => {
    const res = runWaveBOfficialExtension('ext.camel-to-snake', 'userID\nHTTPServerURL\nline2Count')!
    expect(res.output).toBe('user_id\nhttp_server_url\nline2_count')
  })

  it('8-9. ext.base64-encode and ext.base64-decode handle UTF-8 byte counts, trailing newlines, and binary non-UTF-8', () => {
    const enc = runWaveBOfficialExtension('ext.base64-encode', 'A中')!
    expect(enc.output).toBe('QeS4rQ==')
    expect(enc.badges![0].label).toContain('4 字节')

    const encNl = runWaveBOfficialExtension('ext.base64-encode', 'A中\n')!
    expect(encNl.badges![0].label).toContain('5 字节')
    const roundTrip = runWaveBOfficialExtension('ext.base64-decode', encNl.output)!
    expect(roundTrip.output).toBe('A中\n')

    const cn = runWaveBOfficialExtension('ext.base64-decode', '5Lit')!
    expect(cn.output).toBe('中')

    const bin = runWaveBOfficialExtension('ext.base64-decode', '/w==')!
    expect(bin.binaryPreview?.hexPreview).toBe('FF')
    expect(bin.views![0].allowInsert).toBe(false)
  })

  it('10. ext.url-decode distinguishes component (+) vs form (space), multi-layer, and malformed % offset', () => {
    const comp = runWaveBOfficialExtension('ext.url-decode', 'a+b%2520c', { urlDecodeFormMode: false, urlDecodeDepth: 1 })!
    expect(comp.output).toBe('a+b%20c')
    const form = runWaveBOfficialExtension('ext.url-decode', 'a+b%2520c', { urlDecodeFormMode: true, urlDecodeDepth: 1 })!
    expect(form.output).toBe('a b%20c')
    const layer2 = runWaveBOfficialExtension('ext.url-decode', 'a+b%2520c', { urlDecodeFormMode: false, urlDecodeDepth: 2 })!
    expect(layer2.output).toBe('a+b c')

    const bad = runWaveBOfficialExtension('ext.url-decode', 'foo%2')!
    expect(bad.ok).toBe(false)
    expect(bad.error).toContain('位置 4')
  })

  it('11. ext.lines-to-todo is idempotent and respects explicit dedupe toggle', () => {
    const sample = '- [x] 发布\n复盘\n复盘'
    const first = runWaveBOfficialExtension('ext.lines-to-todo', sample, {
      todoPreserveExisting: true,
      todoDedupe: false
    })!
    expect(first.output).toBe('- [x] 发布\n- [ ] 复盘\n- [ ] 复盘')
    const second = runWaveBOfficialExtension('ext.lines-to-todo', first.output, {
      todoPreserveExisting: true,
      todoDedupe: false
    })!
    expect(second.output).toBe(first.output)
  })

  it('12-13. ext.jwt-decoder marks unverified + safe summary; ext.cron-offline validates 5/6 fields with Shanghai base', () => {
    const b64u = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
    const futureExp = Math.floor(Date.now() / 1000) + 3600
    const token = `${b64u({ alg: 'HS256', typ: 'JWT' })}.${b64u({ sub: 'secret-user-id', exp: futureExp })}.sig`
    const jwtRes = runWaveBOfficialExtension('ext.jwt-decoder', token)!
    expect(jwtRes.badges!.some((b) => b.label === '签名未验证')).toBe(true)
    expect(jwtRes.badges!.some((b) => b.label === '尚未到期')).toBe(true)
    expect(jwtRes.views![0].output).not.toContain('secret-user-id')
    expect(jwtRes.views![0].output).not.toContain(token)

    const cron5 = runWaveBOfficialExtension('ext.cron-offline', '0 0 * * *', {
      cronTimezone: 'Asia/Shanghai',
      cronBaseIso: '2026-12-13T15:59:00Z' // 2026-12-13 23:59 Asia/Shanghai
    })!
    const cron6 = runWaveBOfficialExtension('ext.cron-offline', '0 0 0 * * *', {
      cronTimezone: 'Asia/Shanghai',
      cronBaseIso: '2026-12-13T15:59:00Z'
    })!
    expect(cron5.output).toContain('2026-12-14 00:00:00')
    expect(cron6.output).toContain('2026-12-14 00:00:00')
    const cronErr = runWaveBOfficialExtension('ext.cron-offline', '61 0 * * *')!
    expect(cronErr.ok).toBe(false)
    expect(cronErr.error).toContain('分钟字段')
  })

  it('14-18. sql-formatter, list-set-compare, curl-parser, color-converter, xml-formatter satisfy acceptance criteria', () => {
    const sqlRes = runWaveBOfficialExtension(
      'ext.sql-formatter',
      "SELECT 'a;  b', id -- keep comment\nFROM orders WHERE status = 'ok'"
    )!
    const mini = sqlRes.views!.find((v) => v.id === 'minify')!.output
    expect(mini).toContain("'a;  b'")
    expect(mini).toContain('-- keep comment\nFROM orders')

    const cmp = runWaveBOfficialExtension('ext.list-set-compare', 'X\nX\nY', { listSplitB: 'Y\nZ' })!
    expect(cmp.views!.find((v) => v.id === 'onlyA')!.output).toBe('X')
    expect(cmp.views!.find((v) => v.id === 'onlyB')!.output).toBe('Z')
    expect(cmp.views!.find((v) => v.id === 'both')!.output).toBe('Y')
    expect(cmp.views!.find((v) => v.id === 'union')!.output.split('\n')).toHaveLength(3)

    const curl = runWaveBOfficialExtension(
      'ext.curl-parser',
      `curl -X POST https://api.example.test/v1 -H "Content-Type: application/json" -H "Authorization: Bearer demo-secret" -d '{"k":1}'`
    )!
    expect(curl.output).toContain('Content-Type')
    expect(curl.output).not.toContain('demo-secret')

    const color = runWaveBOfficialExtension('ext.color-converter', '#FF0000')!
    expect(color.colorButtons!.find((b) => b.label === 'RGB')!.value).toBe('rgb(255, 0, 0)')
    expect(color.colorButtons!.find((b) => b.label === 'HEX')!.value).toBe('#FF0000')
    expect(runWaveBOfficialExtension('ext.color-converter', 'not-a-color')!.ok).toBe(false)

    const xml = runWaveBOfficialExtension('ext.xml-formatter', '<p>Hello <b>Mark</b> Vault</p>')!
    expect(xml.output.replace(/<[^>]+>/g, '')).toBe('Hello Mark Vault')
    expect(runWaveBOfficialExtension('ext.xml-formatter', '<p>Hello <b>Mark</p>')!.ok).toBe(false)
  })

  it('19-28. env-json, text-stats, mybatis, ddl, query-json, props-yaml, number-stats, log-ts, stacktrace, rmb', () => {
    const envInf = runWaveBOfficialExtension('ext.env-json-convert', 'CODE="001"\nENABLED=true', { envAllStrings: false })!
    expect(JSON.parse(envInf.output)).toEqual({ CODE: '001', ENABLED: true })
    const envStr = runWaveBOfficialExtension('ext.env-json-convert', 'CODE="001"\nENABLED=true', { envAllStrings: true })!
    expect(JSON.parse(envStr.output)).toEqual({ CODE: '001', ENABLED: 'true' })

    const stats = runWaveBOfficialExtension('ext.text-stats-clean', '访问 https://example.test/doc。联系 dev@example.test\n\n\n下一段')!
    expect(stats.views!.find((v) => v.id === 'urls')!.output).toBe('https://example.test/doc')
    expect(stats.views!.find((v) => v.id === 'emails')!.output).toBe('dev@example.test')

    const mbLog = [
      "Preparing: SELECT '?' AS q, name FROM t WHERE id = ?",
      'Parameters: 42(Integer)',
      'Preparing: SELECT * FROM t WHERE a = ? AND b = ?',
      'Parameters: 1(Integer)'
    ].join('\n')
    const mb = runWaveBOfficialExtension('ext.mybatis-sql-stitcher', mbLog)!
    expect(mb.output).toContain("SELECT '?' AS q, name FROM t WHERE id = 42;")
    expect(mb.conflicts![0].message).toContain('缺 1 个参数')

    const ddl = `CREATE TABLE order_item (
      order_id BIGINT NOT NULL COMMENT '订单,主号',
      line_no INT NOT NULL,
      amount DECIMAL(12,2) DEFAULT 0.00 COMMENT '金额',
      PRIMARY KEY (order_id, line_no)
    );`
    const ddlRes = runWaveBOfficialExtension('ext.ddl-dict-table', ddl)!
    expect(ddlRes.output).toContain('DECIMAL(12,2)')
    expect(ddlRes.output).toContain('订单,主号')
    expect(ddlRes.output).toContain('PK #1')
    expect(ddlRes.output).toContain('PK #2')

    const qRes = runWaveBOfficialExtension('ext.query-json-bridge', 'a=1&b=&a=2')!
    expect(qRes.views!.find((v) => v.id === 'roundtrip')!.output).toBe('a=1&b=&a=2')
    expect(JSON.parse(qRes.views!.find((v) => v.id === 'json')!.output)).toEqual({ a: ['1', '2'], b: '' })

    const propConflict = runWaveBOfficialExtension('ext.props-yaml-bridge', 'db.host=local\ndb.host.port=5432')!
    expect(propConflict.blockingConflict).toBe(true)
    const propFixed = runWaveBOfficialExtension('ext.props-yaml-bridge', 'db.host=local\ndb.port=5432')!
    expect(propFixed.blockingConflict).toBeFalsy()
    expect(propFixed.output).toContain('host: local')
    expect(propFixed.output).toContain('port: 5432')

    const numSample = '甲 2 件 12.30\n乙 1 件 0.70\n待核价'
    const numAmt = runWaveBOfficialExtension('ext.number-batch-stats', numSample, { numberColumnIndex: 1 })!
    expect(numAmt.output).toContain('合计 (SUM)：13')
    expect(numAmt.output).toContain('有效行：2 · 跳过行：1')
    const numQty = runWaveBOfficialExtension('ext.number-batch-stats', numSample, { numberColumnIndex: 0 })!
    expect(numQty.output).toContain('合计 (SUM)：3')

    const tsRes = runWaveBOfficialExtension(
      'ext.log-timestamp-human',
      'ts=1735689600 orderId=1735689600 tsMs=1735689600000',
      { logTsUseUtc: true, logTsSelectedFields: ['ts', 'tsMs'] }
    )!
    expect(tsRes.output).toContain('ts=1735689600 [2025-01-01 00:00:00 UTC]')
    expect(tsRes.output).toContain('tsMs=1735689600000 [2025-01-01 00:00:00 UTC]')
    expect(tsRes.output).toContain('orderId=1735689600 ')

    const stack = [
      'com.app.OrderException: failed',
      '\tat com.app.OrderService.create(OrderService.java:42)',
      '\tat org.springframework.web.Filter.doFilter(Filter.java:99)',
      'Caused by: java.lang.IllegalStateException: empty',
      '\tat com.app.StockRepo.lock(StockRepo.java:18)',
      '\tat java.base/java.lang.reflect.Method.invoke(Method.java:568)'
    ].join('\n')
    const stRes = runWaveBOfficialExtension('ext.stacktrace-cleaner', stack)!
    expect(stRes.output).toContain('OrderService.create')
    expect(stRes.output).toContain('StockRepo.lock')
    expect(stRes.output).not.toContain('Filter.doFilter')

    const rmbOk = runWaveBOfficialExtension('ext.rmb-invoice-convert', '0.05\n10001.00')!
    expect(rmbOk.blockingConflict).toBe(false)
    const upperOut = rmbOk.views!.find((v) => v.id === 'upper')!.output
    expect(upperOut).toContain('伍分')
    expect(upperOut).toContain('壹万零壹元整')
    const rmbBack = runWaveBOfficialExtension('ext.rmb-invoice-convert', upperOut)!
    expect(rmbBack.views!.find((v) => v.id === 'numeric')!.output).toBe('0.05\n10001.00')

    const rmbBad = runWaveBOfficialExtension('ext.rmb-invoice-convert', '0.05\n1.005')!
    expect(rmbBad.blockingConflict).toBe(true)
    expect(rmbBad.conflicts![0].message).toContain('超过两位小数')
  })
})
