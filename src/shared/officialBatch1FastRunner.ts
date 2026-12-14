import type { PluginManifest } from './types'
import { normalizeScriptForHash, OFFICIAL_BATCH1_UPGRADED_MANIFESTS } from './officialPluginUpgrades'

export type OfficialBatch1FastResult =
  | { ok: true; output: string; info?: string; meta?: Record<string, unknown> }
  | { ok: false; error: string; meta?: Record<string, unknown> }

interface DelimitedRecord {
  line: number
  cells: string[]
}

const OFFICIAL_BATCH1_FAST_IDS = new Set([
  'ext.excel-to-sql-insert',
  'ext.excel-to-md-table',
  'ext.radix-unit-calc',
  'ext.md-table-to-tsv',
  'ext.json-api-doc',
  'ext.batch-tpl-generator'
])

const NORMALIZED_OFFICIAL_HASH_BY_ID = new Map<string, string>(
  Object.entries(OFFICIAL_BATCH1_UPGRADED_MANIFESTS).map(([id, m]) => [
    id,
    normalizeScriptForHash(m.scriptCode)
  ])
)

function canonicalBatch1Id(pluginId: string): string {
  return pluginId.endsWith('.official') ? pluginId.slice(0, -'.official'.length) : pluginId
}

/**
 * Returns true strictly when `plugin` is an unmodified official Batch 1 extension.
 * If the user has customized the script in any way, returns false so execution falls back
 * to the zero-privilege sandboxed worker_threads runner.
 */
export function isUnmodifiedBatch1OfficialExtension(plugin: PluginManifest | null | undefined): boolean {
  if (!plugin || plugin.kind !== 'script') return false
  const canonical = canonicalBatch1Id(plugin.id)
  if (!OFFICIAL_BATCH1_FAST_IDS.has(canonical)) return false
  const expected = NORMALIZED_OFFICIAL_HASH_BY_ID.get(canonical)
  if (!expected) return false
  return normalizeScriptForHash(plugin.scriptCode) === expected
}

function detectDelimiter(rawText: string): '\t' | ',' {
  const src = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText
  let inQuotes = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') i++
        else inQuotes = false
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
      continue
    }
    if (ch === '\r' || ch === '\n') break
    if (ch === '\t') return '\t'
  }
  return ','
}

function parseDelimitedRecords(rawText: string, delimiter: string, baseLine = 1): DelimitedRecord[] {
  const text = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText
  const records: DelimitedRecord[] = []
  let row: string[] = []
  let cell = ''
  let quoting = false
  let closedQuote = false
  let content = false
  let lineNo = baseLine || 1
  let rowStartLine = lineNo
  let quoteStartLine = lineNo

  const flushCell = () => {
    row.push(cell)
    cell = ''
    closedQuote = false
    content = false
  }
  const flushRow = () => {
    const quotedEmpty = closedQuote && row.length === 0
    flushCell()
    if (quotedEmpty || row.some((v) => v !== '') || row.length > 1) {
      records.push({ line: rowStartLine, cells: row })
    }
    row = []
  }

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (row.length === 0 && !content && !quoting && !closedQuote && ch !== '\r' && ch !== '\n') {
      rowStartLine = lineNo
    }
    if (quoting) {
      if (ch === '\r') {
        if (text[i + 1] === '\n') i++
        cell += '\n'
        lineNo++
      } else if (ch === '\n') {
        cell += '\n'
        lineNo++
      } else if (ch !== '"') {
        cell += ch
      } else if (text[i + 1] === '"') {
        cell += '"'
        i++
      } else {
        quoting = false
        closedQuote = true
      }
      continue
    }
    if (ch === delimiter) {
      if (row.length === 0 && !content && !closedQuote) rowStartLine = lineNo
      flushCell()
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      flushRow()
      lineNo++
      rowStartLine = lineNo
    } else if (ch === '"' && !closedQuote && (!content || (delimiter !== '\t' && !cell.trim()))) {
      cell = ''
      quoting = true
      content = true
      quoteStartLine = lineNo
    } else if (closedQuote) {
      if (ch === ' ' || ch === '\t') continue
      throw new Error(`第 ${lineNo} 行双引号格式错误`)
    } else {
      if (ch === '"' && delimiter !== '\t') {
        throw new Error(`第 ${lineNo} 行双引号格式错误`)
      }
      cell += ch
      content = true
    }
  }
  if (quoting) {
    throw new Error(`第 ${quoteStartLine} 行双引号未闭合`)
  }
  if (content || closedQuote || row.length || cell.length) {
    flushRow()
  }
  return records
}

const SAFE_NUM_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/

function isSafeSqlNum(raw: string): boolean {
  if (!SAFE_NUM_RE.test(raw)) return false
  if (raw.includes('.')) {
    let digits = raw.length - 1
    if (raw.charCodeAt(0) === 45) digits -= 1
    return digits <= 15
  }
  return Number.isSafeInteger(Number(raw))
}

function runExcelToSqlInsert(input: string): OfficialBatch1FastResult {
  const sep = detectDelimiter(input)
  let records: DelimitedRecord[]
  try {
    records = parseDelimitedRecords(input, sep, 1)
  } catch (err) {
    return { ok: false, error: err instanceof Error && err.message ? err.message : '表格解析失败' }
  }
  if (records.length < 2) {
    return { ok: false, error: '至少需要 2 行（首行为表头，次行起为数据，支持 Tab 或逗号分隔）' }
  }
  const headerCells = records[0].cells
  const headerLen = headerCells.length
  const cols: Array<{ name: string; idx: number; sql: string }> = []
  for (let i = 0; i < headerLen; i++) {
    const name = (headerCells[i] ?? '').trim()
    if (name) {
      cols.push({ name, idx: i, sql: `\`${name.replace(/`/g, '``')}\`` })
    }
  }
  if (cols.length === 0) {
    return { ok: false, error: '首行未识别到有效字段名' }
  }
  const dataCount = records.length - 1
  for (let r = 1; r < records.length; r++) {
    const rec = records[r]
    if (rec.cells.length !== headerLen) {
      return {
        ok: false,
        error: `第 ${rec.line} 行列数不符（表头 ${headerLen} 列，当前 ${rec.cells.length} 列），请修正后再复制`
      }
    }
  }
  const colSql = cols.map((c) => c.sql).join(', ')
  const colLen = cols.length
  const values = new Array<string>(dataCount)
  const formatted = new Array<string>(colLen)
  for (let r = 0; r < dataCount; r++) {
    const cells = records[r + 1].cells
    for (let c = 0; c < colLen; c++) {
      const raw = (cells[cols[c].idx] ?? '').trim()
      if (!raw || raw.toUpperCase() === 'NULL') {
        formatted[c] = 'NULL'
      } else if (isSafeSqlNum(raw)) {
        formatted[c] = raw
      } else {
        formatted[c] = raw.indexOf("'") >= 0 ? `'${raw.replace(/'/g, "''")}'` : `'${raw}'`
      }
    }
    values[r] = `  (${formatted.join(', ')})`
  }
  const firstRow = records[1].cells
  const delimLabel = sep === '\t' ? 'Tab (\\t)' : '逗号 (,)'
  return {
    ok: true,
    output: `INSERT INTO \`your_table\` (${colSql}) VALUES\n${values.join(',\n')};`,
    info: `分隔符：${sep === '\t' ? 'Tab' : '逗号'} · ${colLen} 列 · ${dataCount} 条记录`,
    meta: {
      kind: 'excel-to-sql-insert',
      delimiter: delimLabel,
      rowCount: dataCount,
      colCount: colLen,
      columns: cols.map((c) => ({
        source: c.name,
        sql: c.sql,
        sample: (firstRow[c.idx] ?? '').trim()
      }))
    }
  }
}

function runExcelToMdTable(input: string): OfficialBatch1FastResult {
  const sep = detectDelimiter(input)
  let records: DelimitedRecord[]
  try {
    records = parseDelimitedRecords(input, sep, 1)
  } catch (err) {
    return { ok: false, error: err instanceof Error && err.message ? err.message : '表格解析失败' }
  }
  if (records.length === 0) return { ok: true, output: '' }
  const escCell = (c: string) => String(c ?? '').trim().replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')
  let colCount = 0
  for (const r of records) {
    if (r.cells.length > colCount) colCount = r.cells.length
  }
  const padRaw = (cells: string[]) => Array.from({ length: colCount }, (_, i) => (cells[i] ?? '').trim())
  const padEsc = (cells: string[]) => Array.from({ length: colCount }, (_, i) => escCell(cells[i] ?? ''))
  const headerCells = padEsc(records[0].cells)
  const bodyRecords = records.slice(1)
  const header = `| ${headerCells.join(' | ')} |`
  const divider = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`
  const body = bodyRecords.map((r) => `| ${padEsc(r.cells).join(' | ')} |`)
  const summary = `1 行表头 · ${bodyRecords.length} 行数据 · ${colCount} 列`
  return {
    ok: true,
    output: [header, divider, ...body].join('\n'),
    info: summary,
    meta: {
      kind: 'excel-to-md-table',
      delimiter: sep === '\t' ? 'Tab (\\t)' : '逗号 (,)',
      summary,
      colCount,
      headerLine: records[0].line,
      headers: padRaw(records[0].cells),
      rows: bodyRecords.slice(0, 60).map((r) => ({ line: r.line, cells: padRaw(r.cells) }))
    }
  }
}

function runRadixUnitCalc(input: string): OfficialBatch1FastResult {
  const rawLines = input
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  let legacy1024 = false
  const lines: string[] = []
  for (const l of rawLines) {
    if (l === '#mode:legacy1024') {
      legacy1024 = true
      continue
    }
    if (l === '#mode:si') {
      legacy1024 = false
      continue
    }
    lines.push(l)
  }
  const SI_UNITS: Record<string, number> = { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12, PB: 1e15 }
  const IEC_UNITS: Record<string, number> = {
    B: 1,
    KIB: 1024,
    MIB: 1024 ** 2,
    GIB: 1024 ** 3,
    TIB: 1024 ** 4,
    PIB: 1024 ** 5
  }
  const LEGACY_UNITS: Record<string, number> = {
    B: 1,
    KB: 1024,
    MB: 1024 ** 2,
    GB: 1024 ** 3,
    TB: 1024 ** 4,
    PB: 1024 ** 5
  }
  const fmtInt = (num: number) => Math.round(num).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  const fmtDec = (num: number, digits: number) =>
    num.toFixed(digits).replace(/\.0+$/, '').replace(/(\.\d*?[1-9])0+$/, '$1')

  let hasStorageUnits = false
  const out: string[] = []
  for (const line of lines) {
    const unitM = /^([\d.,_]+)\s*(PiB|TiB|GiB|MiB|KiB|PB|TB|GB|MB|KB|B)$/i.exec(line)
    if (unitM) {
      hasStorageUnits = true
      const val = parseFloat(unitM[1].replace(/[,_]/g, ''))
      const upper = unitM[2].toUpperCase()
      const isIec = upper.endsWith('IB')
      const factor = isIec ? IEC_UNITS[upper] : legacy1024 ? LEGACY_UNITS[upper] : SI_UNITS[upper]
      if (Number.isFinite(val) && factor) {
        const bytes = val * factor
        const standardNote = isIec ? 'IEC 二进制 1024' : legacy1024 ? '旧 1024 口径' : 'SI 十进制 1000'
        out.push(
          `${line} [${standardNote}] => ${fmtInt(bytes)} B | SI: ${fmtDec(bytes / 1e3, 2)} KB / ${fmtDec(bytes / 1e6, 4)} MB / ${fmtDec(bytes / 1e9, 4)} GB | IEC: ${fmtDec(bytes / 1024, 2)} KiB / ${fmtDec(bytes / 1024 ** 2, 4)} MiB / ${fmtDec(bytes / 1024 ** 3, 4)} GiB`
        )
        continue
      }
    }
    const cleanNum = line.replace(/_/g, '')
    let bi: bigint | null = null
    try {
      if (/^-?0[xbo][0-9a-f]+$/i.test(cleanNum)) {
        const neg = cleanNum.startsWith('-')
        const body = neg ? cleanNum.slice(1) : cleanNum
        if (
          /^0x[0-9a-f]+$/i.test(body) ||
          /^0b[01]+$/i.test(body) ||
          /^0o[0-7]+$/i.test(body)
        ) {
          bi = neg ? -BigInt(body) : BigInt(body)
        }
      } else if (/^-?\d+$/.test(cleanNum)) {
        bi = BigInt(cleanNum)
      }
    } catch {
      bi = null
    }
    if (bi !== null) {
      const sign = bi < 0n ? '-' : ''
      const abs = bi < 0n ? -bi : bi
      const binStr = abs.toString(2)
      const bits = abs === 0n ? 1 : binStr.length
      out.push(
        `${line} => DEC: ${bi.toString(10)} | HEX: ${sign}0x${abs.toString(16).toUpperCase()} | OCT: ${sign}0o${abs.toString(8)} | BIN: ${sign}0b${binStr} (${bits} bit)`
      )
    } else {
      out.push(`${line} => （未识别的数值或单位）`)
    }
  }
  return {
    ok: true,
    output: out.join('\n'),
    info: `BigInt 完整精度 · ${legacy1024 ? '旧 1024 口径' : 'SI 十进制 (MB) / IEC 二进制 (MiB)'}`,
    meta: {
      kind: 'radix-unit-calc',
      legacy1024,
      hasStorageUnits
    }
  }
}

function runMdTableToTsv(input: string): OfficialBatch1FastResult {
  let raw = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  let format: 'tsv' | 'csv' = 'tsv'
  if (raw.startsWith('@format:csv\n')) {
    format = 'csv'
    raw = raw.slice('@format:csv\n'.length)
  } else if (raw.startsWith('@format:tsv\n')) {
    format = 'tsv'
    raw = raw.slice('@format:tsv\n'.length)
  }
  const allLines = raw.split('\n')

  const splitMdRow = (line: string): string[] => {
    const trimmed = line.trim()
    const start = trimmed.startsWith('|') ? 1 : 0
    let end = trimmed.length
    if (end > start && trimmed[end - 1] === '|') {
      let slashes = 0
      for (let k = end - 2; k >= start && trimmed[k] === '\\'; k--) slashes++
      if (slashes % 2 === 0) end -= 1
    }
    const cells: string[] = []
    let buf = ''
    for (let i = start; i < end; i++) {
      const ch = trimmed[i]
      if (ch === '\\' && i + 1 < end && trimmed[i + 1] === '|') {
        buf += '|'
        i++
      } else if (ch === '|') {
        cells.push(buf.trim())
        buf = ''
      } else {
        buf += ch
      }
    }
    cells.push(buf.trim())
    return cells
  }

  const isDividerRow = (cells: string[]) => cells.length > 0 && cells.every((c) => /^:?-{1,}:?$/.test(c))
  const parsedRows: Array<{ line: number; cells: string[] }> = []
  for (let idx = 0; idx < allLines.length; idx++) {
    const line = allLines[idx]
    if (!line.trim() || !line.includes('|')) continue
    const cells = splitMdRow(line)
    if (isDividerRow(cells)) continue
    parsedRows.push({ line: idx + 1, cells })
  }
  if (parsedRows.length === 0) {
    return { ok: false, error: '未检测到有效 Markdown 表格行' }
  }
  const headerCount = parsedRows[0].cells.length
  for (let r = 1; r < parsedRows.length; r++) {
    if (parsedRows[r].cells.length !== headerCount) {
      return {
        ok: false,
        error: `第 ${parsedRows[r].line} 行列数与表头不一致（表头 ${headerCount} 列，当前 ${parsedRows[r].cells.length} 列）`
      }
    }
  }
  const plainRows = parsedRows.map((r) => r.cells)
  const tsv = plainRows
    .map((r) => r.map((c) => c.replace(/\t/g, ' ').replace(/\r?\n/g, ' ')).join('\t'))
    .join('\n')
  const csv = plainRows
    .map((r) => r.map((c) => (/[",\n\r]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(','))
    .join('\n')

  return {
    ok: true,
    output: format === 'csv' ? csv : tsv,
    info: `${format === 'csv' ? 'CSV' : 'TSV'} · ${headerCount} 列 · ${plainRows.length - 1} 行数据`,
    meta: {
      kind: 'md-table-to-tsv',
      colCount: headerCount,
      headers: plainRows[0],
      rows: parsedRows.slice(1),
      tsv,
      csv
    }
  }
}

function runJsonApiDoc(input: string): OfficialBatch1FastResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(input)
  } catch (err) {
    return { ok: false, error: `JSON 格式有误：${err instanceof Error ? err.message : String(err)}` }
  }
  const isObj = (v: unknown): v is Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v)
  const rootSamples = isObj(parsed)
    ? [parsed]
    : Array.isArray(parsed)
      ? parsed.filter(isObj)
      : []
  if (rootSamples.length === 0) {
    return { ok: false, error: '请输入非空 JSON 对象或对象数组' }
  }
  const esc = (s: string) => String(s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
  const maskSample = (fieldName: string, val: unknown): string => {
    if (val === null || val === undefined) return 'null'
    const raw = String(val)
    if (/phone|mobile|tel/i.test(fieldName) && /^\d{7,}$/.test(raw)) {
      return `${raw.slice(0, 3)}****${raw.slice(-4)}`
    }
    if (/email|mail/i.test(fieldName) && raw.includes('@')) {
      const [u, d] = raw.split('@')
      return `${u.slice(0, 2) || '*'}***@${d}`
    }
    if (/token|secret|password|passwd|apikey|api_key|auth|idcard|id_card/i.test(fieldName)) {
      return raw.length <= 4 ? '****' : `${raw.slice(0, 2)}****${raw.slice(-2)}`
    }
    return raw.slice(0, 48)
  }

  const fields: Array<{
    path: string
    typeName: string
    presentCount: number
    totalCount: number
    occurrence: string
    required: string
    sample: string
    maskedSample: string
    note: string
  }> = []

  const analyzeObjects = (objs: Record<string, unknown>[], prefix: string) => {
    const total = objs.length
    const keyOrder: string[] = []
    const keySet = new Set<string>()
    for (const obj of objs) {
      for (const k of Object.keys(obj)) {
        if (!keySet.has(k)) {
          keySet.add(k)
          keyOrder.push(k)
        }
      }
    }
    for (const k of keyOrder) {
      const path = prefix ? `${prefix}.${k}` : k
      let presentCount = 0
      let nullCount = 0
      const types = new Set<string>()
      const childObjs: Record<string, unknown>[] = []
      const childArrObjs: Record<string, unknown>[] = []
      let sampleVal: unknown
      let hasSample = false

      for (const obj of objs) {
        if (!Object.prototype.hasOwnProperty.call(obj, k)) continue
        presentCount++
        const v = obj[k]
        if (v === null || v === undefined) {
          nullCount++
          if (!hasSample) {
            sampleVal = null
            hasSample = true
          }
        } else if (isObj(v)) {
          types.add('Object')
          childObjs.push(v)
          if (!hasSample) {
            sampleVal = '-'
            hasSample = true
          }
        } else if (Array.isArray(v)) {
          const objElems = v.filter(isObj)
          if (objElems.length > 0) {
            types.add('Array<Object>')
            for (const el of objElems) childArrObjs.push(el)
            if (!hasSample) {
              sampleVal = `[${v.length}项]`
              hasSample = true
            }
          } else {
            const firstNonNull = v.find((x) => x !== null && x !== undefined)
            const elemType =
              firstNonNull === undefined
                ? 'any'
                : typeof firstNonNull === 'number'
                  ? Number.isInteger(firstNonNull)
                    ? 'Long'
                    : 'Decimal'
                  : typeof firstNonNull === 'boolean'
                    ? 'Boolean'
                    : 'String'
            types.add(`Array<${elemType}>`)
            if (!hasSample) {
              sampleVal = JSON.stringify(v.slice(0, 3))
              hasSample = true
            }
          }
        } else if (typeof v === 'boolean') {
          types.add('Boolean')
          if (!hasSample || sampleVal === null) {
            sampleVal = v
            hasSample = true
          }
        } else if (typeof v === 'number') {
          types.add(Number.isInteger(v) ? 'Long' : 'Decimal')
          if (!hasSample || sampleVal === null) {
            sampleVal = v
            hasSample = true
          }
        } else {
          types.add('String')
          if (!hasSample || sampleVal === null) {
            sampleVal = v
            hasSample = true
          }
        }
      }

      const typeName = types.size === 0 ? 'null' : Array.from(types).join(' | ')
      const sampleStr = sampleVal === null || sampleVal === undefined ? 'null' : esc(String(sampleVal).slice(0, 48))
      const maskedSample = esc(maskSample(k, sampleVal))
      const note = types.has('Object')
        ? '嵌套对象'
        : types.has('Array<Object>')
          ? '对象列表'
          : nullCount > 0
            ? '含 null 样本'
            : ''

      fields.push({
        path,
        typeName,
        presentCount,
        totalCount: total,
        occurrence: `${presentCount}/${total}`,
        required: '待确认',
        sample: sampleStr,
        maskedSample,
        note
      })

      if (childObjs.length > 0) analyzeObjects(childObjs, path)
      if (childArrObjs.length > 0) analyzeObjects(childArrObjs, `${path}[]`)
    }
  }

  analyzeObjects(rootSamples, '')
  const rows = [
    '| 字段路径 | 类型 | 样本出现 | 契约必填 | 示例值 | 说明 |',
    '| --- | --- | :---: | :---: | --- | --- |'
  ]
  for (const f of fields) {
    rows.push(
      `| \`${esc(f.path)}\` | ${esc(f.typeName)} | ${f.occurrence} | ${f.required} | \`${f.maskedSample}\` | ${esc(f.note)} |`
    )
  }
  return {
    ok: true,
    output: rows.join('\n'),
    info: `共 ${rootSamples.length} 条样本 · ${fields.length} 个字段（契约必填默认待确认）`,
    meta: {
      kind: 'json-api-doc',
      sampleCount: rootSamples.length,
      fields
    }
  }
}

function runBatchTplGenerator(input: string): OfficialBatch1FastResult {
  const normalized = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const allLines = normalized.split('\n')
  const dividerIdx = allLines.findIndex((l) => /^\s*---+\s*$/.test(l))
  if (dividerIdx < 0) {
    return { ok: false, error: '请使用 --- 分隔上方模板（含 {{1}}、{{2}} 占位符）与下方多行数据' }
  }
  const tpl = allLines.slice(0, dividerIdx).join('\n').replace(/^\n+|\n+$/g, '')
  const dataText = allLines.slice(dividerIdx + 1).join('\n')
  const dataStartLine = dividerIdx + 2
  if (!tpl.trim() || !dataText.trim()) {
    return { ok: false, error: '模板或数据行不能为空' }
  }

  const placeholderTokens: string[] = []
  const placeholderSet = new Set<string>()
  const numericCols: number[] = []
  const numericColSet = new Set<number>()
  tpl.replace(/\{\{\s*(i|\d+)\s*\}\}/g, (_, token: string) => {
    const label = `{{${token}}}`
    if (!placeholderSet.has(label)) {
      placeholderSet.add(label)
      placeholderTokens.push(label)
    }
    if (token !== 'i') {
      const n = parseInt(token, 10)
      if (n >= 1 && !numericColSet.has(n)) {
        numericColSet.add(n)
        numericCols.push(n)
      }
    }
    return label
  })
  numericCols.sort((a, b) => a - b)

  const sep = detectDelimiter(dataText)
  let records: DelimitedRecord[]
  try {
    records = parseDelimitedRecords(dataText, sep, dataStartLine)
  } catch (err) {
    return { ok: false, error: err instanceof Error && err.message ? err.message : '数据行解析失败' }
  }
  if (records.length === 0) {
    return { ok: false, error: '未检测到有效数据行' }
  }

  const validOutputs: string[] = []
  const invalidRows: Array<{
    recordIndex: number
    line: number
    missingCols: number[]
    actualCols: number
    preview: string
  }> = []
  let firstValidPreview = ''

  records.forEach((rec, idx) => {
    const trimmedCells = rec.cells.map((c) => c.trim())
    const missingCols = numericCols.filter((colIdx) => trimmedCells.length < colIdx)
    if (missingCols.length > 0) {
      invalidRows.push({
        recordIndex: idx + 1,
        line: rec.line,
        missingCols,
        actualCols: trimmedCells.length,
        preview: trimmedCells.join(' | ').slice(0, 60)
      })
      return
    }
    const rawLine = trimmedCells.join(sep)
    const outLine = tpl.replace(/\{\{\s*(i|\d+)\s*\}\}/g, (_, token: string) => {
      if (token === 'i') return String(idx + 1)
      const colIdx = parseInt(token, 10)
      if (colIdx === 0) return rawLine
      return trimmedCells[colIdx - 1] ?? ''
    })
    if (!firstValidPreview) firstValidPreview = outLine
    validOutputs.push(outLine)
  })

  const meta = {
    kind: 'batch-tpl-generator',
    delimiter: sep === '\t' ? 'Tab (\\t)' : '逗号 (,)',
    placeholders: placeholderTokens,
    totalRows: records.length,
    validCount: validOutputs.length,
    invalidRows,
    validOutput: validOutputs.join('\n'),
    firstValidPreview
  }

  if (invalidRows.length > 0) {
    const detail = invalidRows
      .slice(0, 5)
      .map((r) => `第 ${r.recordIndex} 条（第 ${r.line} 行）缺少第 ${r.missingCols.join('、')} 列`)
      .join('；')
    const suffix = invalidRows.length > 5 ? ` 等共 ${invalidRows.length} 条` : ''
    return {
      ok: false,
      error: `存在缺列数据，已阻止不完整批量输出：${detail}${suffix}`,
      meta
    }
  }

  return {
    ok: true,
    output: validOutputs.join('\n'),
    info: `已生成 ${validOutputs.length} 条 · 占位符 ${placeholderTokens.join(', ') || '无'}`,
    meta
  }
}

/**
 * Executes unmodified official Batch 1 scripts synchronously in-process (< 1-3ms even for thousands of rows),
 * completely eliminating IPC serialization, worker_threads cold boot, and vm.createContext compilation overhead.
 */
export function runOfficialBatch1Fast(
  pluginId: string,
  input: string
): OfficialBatch1FastResult | null {
  const canonical = canonicalBatch1Id(pluginId)
  switch (canonical) {
    case 'ext.excel-to-sql-insert':
      return runExcelToSqlInsert(input)
    case 'ext.excel-to-md-table':
      return runExcelToMdTable(input)
    case 'ext.radix-unit-calc':
      return runRadixUnitCalc(input)
    case 'ext.md-table-to-tsv':
      return runMdTableToTsv(input)
    case 'ext.json-api-doc':
      return runJsonApiDoc(input)
    case 'ext.batch-tpl-generator':
      return runBatchTplGenerator(input)
    default:
      return null
  }
}
