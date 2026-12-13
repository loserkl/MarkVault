import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Document, Packer, Paragraph } from 'docx'
import {
  buildExcelForWorkbench,
  extractDocxTextForWorkbench,
  parseExcelForWorkbench
} from '../src/main/plugins/officeBridge'
import {
  asDataRows, buildExcelFile, dataToDelimited, dataToMarkdownTable, dataToXml, detectDataFormat,
  parseData, parseDelimited, parseMarkdownTable, readComparableDocument, readLocalDataFile, TEXT_LIMIT,
  type DataRow
} from '../src/renderer/src/utils/workbenchData'
import {
  aggregateLogErrors, compareDataRows, convertCronDialect, describeCronExpression, filterLog,
  filterLogAdvanced, formatSqlSafely, generateSql, minifySql, nextCronRuns, parseLog,
  parseMyBatisParameters, scanLogFile, substituteSqlParameters
} from '../src/renderer/src/utils/workbenchAnalysis'
import { buildCurlCommand, parseCurlCommand } from '../src/renderer/src/utils/apiWorkbenchRequest'
import { dedupeJsonArrays } from '../src/renderer/src/utils/jsonTool'

describe('Data workbench converters', () => {
  const prevWindow = (globalThis as Record<string, unknown>).window
  beforeAll(() => {
    ;(globalThis as Record<string, unknown>).window = {
      api: {
        workbenchParseExcel: async (bytes: Uint8Array, fileName: string, sheetIndex = 0) =>
          parseExcelForWorkbench(bytes, fileName, sheetIndex),
        workbenchBuildExcel: async (rows: string[][], sheetName = '数据') =>
          buildExcelForWorkbench(rows, sheetName),
        workbenchExtractDocx: async (bytes: Uint8Array) => extractDocxTextForWorkbench(bytes)
      }
    }
  })
  afterAll(() => {
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window
    } else {
      ;(globalThis as Record<string, unknown>).window = prevWindow
    }
  })

  it('preserves quoted CSV/TSV, BOM, Unicode, newlines, and empty quoted values', async () => {
    const text = '\uFEFFid,name,notes\r\n1,"内容,带逗号","第一行\n第二行"\r\n2,"A""B",\r\n'
    const value = await parseData(text, 'csv')
    expect(value).toEqual([{ id: '1', name: '内容,带逗号', notes: '第一行\n第二行' }, { id: '2', name: 'A"B', notes: '' }])
    expect(await parseData(dataToDelimited(value, '\t'), 'tsv')).toEqual(value)
    expect(parseDelimited('field\n""\n')).toEqual([['field'], ['']])
    expect(() => parseDelimited('x\n"unfinished')).toThrow('未闭合')
    await expect(parseData('id,id\n1,2', 'csv')).rejects.toThrow('不能重复')
  })

  it('converts YAML using JSON-like types and bounds expanded aliases', async () => {
    const input = 'items:\n  - id: 1\n    active: true\n    name: 示例'
    expect(await parseData(input, 'yaml')).toEqual({ items: [{ id: 1, active: true, name: '示例' }] })
    await expect(parseData('loop: &a [*a]', 'yaml')).rejects.toThrow('循环')
    const oversized = `long: &value "${'x'.repeat(50000)}"\nrows: [${Array.from({ length: 50 }, () => '*value').join(', ')}]`
    await expect(parseData(oversized, 'yaml')).rejects.toThrow('处理上限')
  })

  it('builds escaped XML and rejects DTD before parsing', async () => {
    expect(dataToXml({ order: { '@id': 'A&B', entry: ['first < second', '"quoted"'] } })).toBe('<?xml version="1.0" encoding="UTF-8"?>\n<order id="A&amp;B">\n  <entry>first &lt; second</entry>\n  <entry>&quot;quoted&quot;</entry>\n</order>')
    expect(() => dataToXml({ 'invalid name': 'value' })).toThrow('无效')
    await expect(parseData('<!DOCTYPE root><root/>', 'xml')).rejects.toThrow('DTD')
  })

  it('round trips an editable Excel preview and reads real local Word documents', async () => {
    const csv = 'id,value\n1,中文\n2,"a,b"'
    const workbook = await buildExcelFile(csv)
    const loaded = await readLocalDataFile(new File([workbook], 'Example.XLSX'))
    expect(loaded.format).toBe('json')
    expect(await parseData(loaded.text, 'json')).toEqual([{ id: '1', value: '中文' }, { id: '2', value: 'a,b' }])
    const document = new Document({ sections: [{ children: [new Paragraph('真实 Word 文本'), new Paragraph('Second paragraph')] }] })
    const docx = await Packer.toBuffer(document)
    expect(await readComparableDocument(new File([new Uint8Array(docx)], 'Example.DOCX'))).toContain('真实 Word 文本')
  })
})

describe('SQL, log and data comparison workbenches', () => {
  it('formats common SQL while preserving literals and rejecting unsupported rewrites', async () => {
    const sql = " select id, 'a''b' from orders where id = 1; -- literal select "
    const output = await formatSqlSafely(sql, 'standard')
    expect(output).toContain("'a''b'")
    expect(output).toContain('SELECT')
    expect(output).toContain('-- literal select')
    await expect(formatSqlSafely("select value->>'name' from orders", 'standard')).rejects.toThrow('无法安全处理')
  })

  it('quotes identifier/value data and requires a non-null key for UPDATE or DELETE', async () => {
    const records = asDataRows(await parseData('[{"id":7,"name":"O\u0027Reilly","status":null}]', 'json'))
    expect(generateSql(records, 'sales.orders', 'id', 'insert', 'standard')).toBe(`INSERT INTO "sales"."orders" ("id", "name", "status") VALUES (7, 'O''Reilly', NULL);`)
    expect(generateSql(records, 'orders', 'id', 'update', 'mysql')).toBe("UPDATE `orders` SET `name` = 'O''Reilly', `status` = NULL WHERE `id` = 7;")
    expect(() => generateSql([{ id: null }], 'orders', 'id', 'delete', 'standard')).toThrow('有效主键')
    expect(substituteSqlParameters("SELECT ':id', name FROM orders WHERE id=:id; -- :id", { id: "O'Reilly" }, 'standard')).toBe("SELECT ':id', name FROM orders WHERE id='O''Reilly'; -- :id")
    expect(substituteSqlParameters('SELECT ? AS id', [5], 'standard')).toBe('SELECT 5 AS id')
    expect(() => substituteSqlParameters('SELECT ?', [5, 6], 'standard')).toThrow('不一致')
    expect(() => substituteSqlParameters('SELECT ' + ':value, '.repeat(8), { value: 'x'.repeat(TEXT_LIMIT / 4) }, 'standard')).toThrow('输出超过')
  })

  it('compares by keys across source formats, handles reordered fields and rejects duplicates', () => {
    const before: DataRow[] = [{ id: 1, name: 'A', extra: { a: 1, b: 2 } }, { id: 2, name: 'B' }, { id: 3, name: 'C' }]
    const after: DataRow[] = [{ id: '1', name: 'A', extra: { b: 2, a: '1' } }, { id: 2, name: 'Updated' }, { id: 4, name: 'D' }]
    const result = compareDataRows(before, after, 'id')
    expect(result.map((entry) => entry.kind)).toEqual(['same', 'changed', 'removed', 'added'])
    expect(result[1].fields).toEqual([{ field: 'name', oldValue: 'B', newValue: 'Updated' }])
    expect(() => compareDataRows([{ id: 1 }, { id: '1' }], [], 'id')).toThrow('重复')
  })

  it('classifies log levels and extracts Java and JSON exception lines', () => {
    const rows = parseLog('2026-01-01 INFO started\n2026-01-01 ERROR JavaException: failed\n    at Service.run(Service.java:2)\n{"level":"WARN","message":"slow"}\n')
    expect(rows.map((line) => line.level)).toEqual(['INFO', 'ERROR', 'ERROR', 'WARN'])
    expect(filterLog(rows, 'ALL', '', true).map((line) => line.number)).toEqual([2, 3])
    expect(filterLog(rows, 'ALL', 'SLOW', false).map((line) => line.number)).toEqual([4])
  })

  it('streams a large log with accurate level counts, filters, pages and bounded editable output', async () => {
    const entry = `INFO start ${'x'.repeat(500)}\r\nERROR SampleException needle ${'y'.repeat(500)}\r\n`
    const block = new TextEncoder().encode(entry.repeat(1024))
    const repetitions = 64
    const file = new File(Array.from({ length: repetitions }, () => block), 'large.log')
    expect(file.size).toBeGreaterThan(50 * 1024 * 1024)
    const expected = 1024 * repetitions
    const result = await scanLogFile(file, { level: 'ERROR', query: 'needle', exceptionsOnly: true, page: 3, pageSize: 10 })
    expect(result.total).toBe(expected * 2)
    expect(result.counts).toEqual({ INFO: expected, ERROR: expected })
    expect(result.matched).toBe(expected)
    expect(result.rows).toHaveLength(10)
    expect(result.rows[0].number).toBe(62)
    expect(result.output.length).toBeLessThanOrEqual(TEXT_LIMIT)
    expect(result.truncated).toBe(true)
  }, 15000)

  it('handles UTF-8 and CRLF chunk boundaries and cancellation without whole-file reads', async () => {
    const text = new TextEncoder().encode('INFO hello\r\nERROR 中文needle\r\n    at Service.run\nWARN done')
    const mock = {
      size: text.byteLength,
      stream: () => new ReadableStream<Uint8Array>({ start(controller) {
        for (let i = 0; i < text.length; i++) controller.enqueue(text.slice(i, i + 1))
        controller.close()
      } })
    } as File
    const result = await scanLogFile(mock, { level: 'ALL', query: '中文needle', exceptionsOnly: false })
    expect(result.total).toBe(4)
    expect(result.rows.map((line) => line.text)).toEqual(['ERROR 中文needle'])
    const controller = new AbortController()
    await expect(scanLogFile(mock, { level: 'ALL', query: '', exceptionsOnly: false, signal: controller.signal, onProgress: () => controller.abort() })).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('still counts matching exceptions in long file lines beyond the retained text budget', async () => {
    const file = new File(['INFO ', 'x'.repeat(TEXT_LIMIT + 200), ' ImportantException unique-needle\nINFO done'], 'long-line.log')
    const result = await scanLogFile(file, { level: 'ALL', query: 'unique-needle', exceptionsOnly: true })
    expect(result.total).toBe(2)
    expect(result.matched).toBe(1)
    expect(result.rows[0].number).toBe(1)
    expect(result.rows[0].text.length).toBeLessThanOrEqual(4001)
    expect(result.output.length).toBeLessThanOrEqual(TEXT_LIMIT)
    expect(result.truncated).toBe(true)
  })
})

describe('Cron workbench', () => {
  it('computes Unix time lists, ranges, steps and day-of-week names', () => {
    const after = new Date('2026-12-07T08:59:30Z')
    const runs = nextCronRuns('0,30 9-10 * * MON-FRI', 'unix', after, 3, true)
    expect(runs.map((date) => date.toISOString())).toEqual(['2026-12-07T09:00:00.000Z', '2026-12-07T09:30:00.000Z', '2026-12-07T10:00:00.000Z'])
    const sundayOrFirst = nextCronRuns('0 9 1 * SUN', 'unix', new Date('2026-12-05T10:00:00Z'), 1, true)
    expect(sundayOrFirst[0].toISOString()).toBe('2026-12-06T09:00:00.000Z')
  })

  it('computes Quartz seconds with an optional year and rejects invalid fields', () => {
    const after = new Date('2026-12-07T09:00:00Z')
    expect(nextCronRuns('10/20 0 9 ? DEC MON 2026', 'quartz', after, 3, true).map((date) => date.toISOString())).toEqual([
      '2026-12-07T09:00:10.000Z', '2026-12-07T09:00:30.000Z', '2026-12-07T09:00:50.000Z'
    ])
    expect(() => nextCronRuns('60 * * * *', 'unix', after)).toThrow('范围')
    expect(() => nextCronRuns('0 0 9 * * *', 'quartz', after)).toThrow('需要')
    expect(() => nextCronRuns('*/0 * * * *', 'unix', after)).toThrow('步长')
  })

  it('handles BOM/empty YAML/XML-to-CSV/trailing blank columns, SQL parameter & dialect edge cases, and Vixie Cron */2 OR semantics', async () => {
    // UTF-8 BOM stripped in JSON/YAML/XML and empty/comment-only YAML rejected
    expect(await parseData('\uFEFF{"ok":true}', 'json')).toEqual({ ok: true })
    await expect(parseData('# comment only\n', 'yaml')).rejects.toThrow('YAML 内容为空')

    // Trailing blank columns from Excel CSV/TSV trimmed cleanly; unquoted quotes in TSV preserved
    expect(await parseData('id,name,\n1,Alpha,\n2,Beta,\n', 'csv')).toEqual([
      { id: '1', name: 'Alpha' },
      { id: '2', name: 'Beta' }
    ])
    expect(await parseData('id\tlabel\n1\t24" Monitor\n', 'tsv')).toEqual([
      { id: '1', label: '24" Monitor' }
    ])

    // Single-root XML record list unwraps cleanly to CSV/TSV
    const xml = { root: { item: [{ id: '1', name: 'A' }, { id: '2', name: 'B' }] } }
    expect(dataToDelimited(xml, ',')).toBe('id,name\n1,A\n2,B')
    expect(() => dataToDelimited([], ',')).toThrow('没有可转换')

    // SQL parameter mismatch & MySQL backtick escaping & strict key typing in DataCompare
    expect(() => substituteSqlParameters('SELECT * FROM orders WHERE id = ?', { id: 1 }, 'standard')).toThrow('数组')
    expect(await formatSqlSafely('\uFEFFselect `path\\` from orders where id = 1', 'mysql')).toContain('`path\\`')
    const cmp = compareDataRows([{ id: '1', v: 'a' }], [{ id: '1', v: 'b' }], ' id ')
    expect(cmp.map((e) => e.kind)).toEqual(['changed'])

    // Linux Cron `*/2` on DOM with explicit DOW uses Vixie OR semantics (does NOT treat `*/2` as `*`)
    const after = new Date('2026-12-01T00:00:00Z') // Tuesday Dec 1 -> odd days (1,3,5...) OR Monday (7)
    const dates = nextCronRuns('0 9 */2 * 1', 'unix', after, 5, true).map((d) => d.getUTCDate())
    expect(dates).toEqual([1, 3, 5, 7, 9])
  })

  it('supports pro workbench helpers: cURL round-trip, JSON array dedupe, MyBatis/UPSERT SQL, Markdown tables, Cron humanizer, and log aggregation', () => {
    // 1. cURL parse + build
    const parsedCurl = parseCurlCommand(
      `curl -X POST 'https://api.example.com/v1/orders' -H 'Authorization: Bearer tok_1' -H 'Content-Type: application/json' --data-raw '{"id":1}'`
    )
    expect(parsedCurl).not.toBeNull()
    expect(parsedCurl!.method).toBe('POST')
    expect(parsedCurl!.url).toBe('https://api.example.com/v1/orders')
    expect(parsedCurl!.headerRows).toEqual([
      { key: 'Authorization', value: 'Bearer tok_1' },
      { key: 'Content-Type', value: 'application/json' }
    ])
    expect(parsedCurl!.body).toBe('{"id":1}')
    expect(
      buildCurlCommand({
        method: parsedCurl!.method,
        url: parsedCurl!.url,
        headers: parsedCurl!.headerRows.map((r): [string, string] => [r.key, r.value]),
        body: parsedCurl!.body
      })
    ).toContain('curl -X POST')

    // 2. Recursive deep JSON array deduplication
    const deduped = dedupeJsonArrays(
      JSON.stringify({
        tags: ['a', 'b', 'a', 'c'],
        users: [
          { id: 1, name: 'Ada' },
          { name: 'Ada', id: 1 },
          { id: 2, name: 'Linus' }
        ]
      })
    )
    expect(deduped.ok).toBe(true)
    if (deduped.ok) {
      expect(deduped.removedCount).toBe(2)
      expect(JSON.parse(deduped.text)).toEqual({
        tags: ['a', 'b', 'c'],
        users: [
          { id: 1, name: 'Ada' },
          { id: 2, name: 'Linus' }
        ]
      })
    }

    // 3. MyBatis parameter parser, SQL minify, UPSERT & SELECT IN with transaction
    expect(parseMyBatisParameters('Parameters: 1001(Long), paid(String), null, true(Boolean)')).toEqual([
      1001,
      'paid',
      null,
      true
    ])
    // 64-bit Snowflake IDs (> 2^53 - 1) and leading-zero codes must never lose precision
    const snowflakeParams = parseMyBatisParameters(
      'Parameters: 1866391029384756224(Long), 00128'
    )
    expect(snowflakeParams).toEqual(['1866391029384756224', '00128'])
    expect(
      substituteSqlParameters('SELECT * FROM ord_bill WHERE id = ? AND code = ?', snowflakeParams, 'mysql')
    ).toBe("SELECT * FROM ord_bill WHERE id = '1866391029384756224' AND code = '00128'")
    expect(minifySql('SELECT  id,\n  name\n-- comment\nFROM users\nWHERE id = 1', 'mysql')).toBe('SELECT id, name FROM users WHERE id = 1')
    const upsertSql = generateSql(
      [{ id: 1, status: 'paid' }],
      'orders',
      'id',
      'upsert',
      'mysql',
      { wrapTransaction: true }
    )
    expect(upsertSql).toContain('BEGIN;')
    expect(upsertSql).toContain('ON DUPLICATE KEY UPDATE')
    expect(upsertSql).toContain('COMMIT;')
    const selectInSql = generateSql([{ id: 1 }, { id: 2 }], 'orders', 'id', 'select_in', 'mysql')
    expect(selectInSql).toContain('IN (1, 2)')

    // 4. Markdown table round-trip & auto-format detection
    const mdTable = dataToMarkdownTable([{ id: 1, name: 'Ada' }, { id: 2, name: 'Bob' }])
    expect(detectDataFormat(mdTable)).toBe('markdown')
    expect(parseMarkdownTable(mdTable)).toEqual([{ id: '1', name: 'Ada' }, { id: '2', name: 'Bob' }])

    // 5. Cron Chinese semantic description & Unix ⇄ Quartz conversion
    expect(describeCronExpression('0 9 * * 1-5', 'unix')).toContain('09:00')
    expect(convertCronDialect('0 9 * * 1-5', 'unix', 'quartz')).toBe('0 0 9 ? * 2-6')
    expect(convertCronDialect('0 0 9 ? * MON-FRI', 'quartz', 'unix')).toBe('0 9 * * MON-FRI')

    // 6. Advanced log filtering & error aggregation
    const parsedLogs = parseLog([
      '2026-12-09 10:00:01 INFO boot ok',
      '2026-12-09 10:00:02 ERROR Timeout connecting to order 10001',
      '2026-12-09 10:00:03 WARN slow query',
      '2026-12-09 10:00:04 ERROR Timeout connecting to order 10002'
    ].join('\n'))
    const filtered = filterLogAdvanced(parsedLogs, {
      levels: new Set(['ERROR', 'WARN']),
      query: '',
      exclude: 'slow',
      exceptionsOnly: false
    })
    expect(filtered.rows).toHaveLength(2)
    const buckets = aggregateLogErrors(parsedLogs)
    expect(buckets[0].count).toBe(2)
  })
})
