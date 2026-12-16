export type DataValue = null | boolean | number | string | DataValue[] | { [key: string]: DataValue }
export type DataRow = Record<string, DataValue>
export type DataFormat = 'json' | 'xml' | 'yaml' | 'csv' | 'tsv' | 'excel' | 'markdown'

export async function readTextFile(file: File): Promise<string> {
  if (file.size > LARGE_DATA_TEXT_LIMIT) throw new Error('文本文件超过 16 MiB 上限')
  return checkLargeDataText(await file.text())
}

export function detectDataFormat(text: string): DataFormat {
  const cleanHead = (text.startsWith('\uFEFF') ? text.slice(1) : text)
  const trimmedHead = cleanHead.slice(0, 8192).trimStart()
  if (!trimmedHead) return 'json'
  const firstChar = trimmedHead[0]
  if (firstChar === '{' || firstChar === '[') {
    const trimmedTail = cleanHead.slice(-64).trimEnd()
    const lastChar = trimmedTail[trimmedTail.length - 1]
    if ((firstChar === '{' && lastChar === '}') || (firstChar === '[' && lastChar === ']')) {
      if (cleanHead.length <= 256_000) {
        try {
          JSON.parse(cleanHead)
          return 'json'
        } catch {
          // fall through
        }
      } else {
        return 'json'
      }
    }
  }
  if (firstChar === '<') {
    const trimmedTail = cleanHead.slice(-64).trimEnd()
    if (trimmedTail.endsWith('>')) return 'xml'
  }
  const sampleLines: string[] = []
  let pos = 0
  const sampleLimit = Math.min(cleanHead.length, 8192)
  while (pos < sampleLimit && sampleLines.length < 3) {
    const nl = cleanHead.indexOf('\n', pos)
    const end = nl === -1 || nl > sampleLimit ? sampleLimit : nl
    const line = cleanHead.slice(pos, end).trim()
    if (line) sampleLines.push(line)
    if (nl === -1) break
    pos = nl + 1
  }
  if (
    sampleLines.length >= 2 &&
    sampleLines[0].includes('|') &&
    /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(sampleLines[1])
  ) {
    return 'markdown'
  }
  if (sampleLines.length >= 2 && sampleLines[0].includes('\t') && sampleLines[1].includes('\t')) return 'tsv'
  if (sampleLines.length >= 2 && sampleLines[0].includes(',') && !sampleLines[0].includes(': ')) return 'csv'
  return 'yaml'
}

export const TEXT_LIMIT = 2 * 1024 * 1024
export const LARGE_DATA_TEXT_LIMIT = 16 * 1024 * 1024
export const OFFICE_FILE_LIMIT = 16 * 1024 * 1024
const MAX_ROWS = 120_000
const MAX_CELLS = 2_400_000
const MAX_NODES = 2_400_000

export function checkText(text: string): string {
  if (text.length > TEXT_LIMIT) throw new Error('文本超出 2 Mi 字符的处理上限，请分批处理')
  return text
}

export function checkLargeDataText(text: string): string {
  if (text.length > LARGE_DATA_TEXT_LIMIT) throw new Error('文本超出 16 Mi 字符的处理上限，请分批处理')
  return text
}

function normalize(value: unknown, maxTextBudget = LARGE_DATA_TEXT_LIMIT): DataValue {
  let nodes = 0
  let textBudget = 0
  const ancestors = new Set<object>()
  const limitLabel = maxTextBudget <= TEXT_LIMIT ? '2 Mi' : '16 Mi'
  function visit(item: unknown, depth: number): DataValue {
    if (++nodes > MAX_NODES || depth > 80) throw new Error('数据结构过大或嵌套过深')
    if (typeof item === 'string') {
      if ((textBudget += item.length) > maxTextBudget) throw new Error(`数据展开后超过 ${limitLabel} 字符处理上限`)
      return item
    }
    if (item === null || typeof item === 'boolean') return item
    if (typeof item === 'number' && Number.isFinite(item)) return item
    if (typeof item !== 'object' || item === null || ancestors.has(item)) throw new Error('存在无法转换为 JSON 的值或循环引用')
    ancestors.add(item)
    try {
      if (Array.isArray(item)) return item.map((child) => visit(child, depth + 1))
      const result: DataRow = Object.create(null)
      for (const [key, child] of Object.entries(item)) {
        if ((textBudget += key.length) > maxTextBudget) throw new Error(`数据展开后超过 ${limitLabel} 字符处理上限`)
        result[key] = visit(child, depth + 1)
      }
      return result
    } finally {
      ancestors.delete(item)
    }
  }
  return visit(value, 0)
}

export function parseDelimited(text: string, delimiter = ','): string[][] {
  checkLargeDataText(text)
  const src = text.startsWith('\uFEFF') ? text.slice(1) : text
  const len = src.length
  const delimCode = delimiter.charCodeAt(0)
  const isTab = delimCode === 9
  const rows: string[][] = []
  let row: string[] = []
  let cells = 0
  let pos = 0

  const pushCell = (val: string) => {
    if (++cells > MAX_CELLS) throw new Error('表格单元格过多，请分批处理')
    row.push(val)
  }

  const flushRow = (quotedEmptyRow: boolean) => {
    if (quotedEmptyRow || row.length > 1 || (row.length === 1 && row[0] !== '')) {
      if (rows.length >= MAX_ROWS + 1) throw new Error(`表格最多支持 ${MAX_ROWS.toLocaleString()} 条数据，请分批处理`)
      rows.push(row)
    }
    row = []
  }

  let rowHasQuotedEmpty = false
  let expectCellAfterDelim = false

  while (pos < len) {
    const ch = src.charCodeAt(pos)
    // Skip leading spaces before an opening quote in non-tab CSV
    let quoteCheckPos = pos
    if (!isTab && (ch === 32 || ch === 9)) {
      while (quoteCheckPos < len) {
        const wc = src.charCodeAt(quoteCheckPos)
        if (wc !== 32 && wc !== 9) break
        quoteCheckPos++
      }
    }

    if (quoteCheckPos < len && src.charCodeAt(quoteCheckPos) === 34 /* " */ && (quoteCheckPos === pos || !isTab)) {
      pos = quoteCheckPos + 1
      let cell = ''
      let segStart = pos
      let closed = false
      while (pos < len) {
        const c = src.charCodeAt(pos)
        if (c === 34) {
          if (pos + 1 < len && src.charCodeAt(pos + 1) === 34) {
            cell += src.slice(segStart, pos + 1)
            pos += 2
            segStart = pos
            continue
          }
          cell += src.slice(segStart, pos)
          pos++
          closed = true
          break
        }
        pos++
      }
      if (!closed) throw new Error('表格字段中的双引号未闭合')
      if (cell === '' && row.length === 0) rowHasQuotedEmpty = true
      pushCell(cell)
      expectCellAfterDelim = false
      // Consume trailing spaces/tabs after closing quote before delimiter or newline
      while (pos < len) {
        const c = src.charCodeAt(pos)
        if (c === delimCode) {
          pos++
          expectCellAfterDelim = true
          break
        }
        if (c === 13 || c === 10) {
          if (c === 13 && pos + 1 < len && src.charCodeAt(pos + 1) === 10) pos += 2
          else pos++
          flushRow(rowHasQuotedEmpty && row.length === 1)
          rowHasQuotedEmpty = false
          break
        }
        if (c === 32 || c === 9) {
          pos++
          continue
        }
        throw new Error(`第 ${rows.length + 1} 行引号格式错误`)
      }
      continue
    }

    // Fast slice scan for unquoted cell
    const start = pos
    while (pos < len) {
      const c = src.charCodeAt(pos)
      if (c === delimCode || c === 13 || c === 10) break
      if (c === 34 && !isTab) throw new Error(`第 ${rows.length + 1} 行引号格式错误`)
      pos++
    }
    pushCell(src.slice(start, pos))
    expectCellAfterDelim = false

    if (pos < len) {
      const sep = src.charCodeAt(pos)
      if (sep === delimCode) {
        pos++
        expectCellAfterDelim = true
      } else {
        if (sep === 13 && pos + 1 < len && src.charCodeAt(pos + 1) === 10) pos += 2
        else pos++
        flushRow(rowHasQuotedEmpty && row.length === 1)
        rowHasQuotedEmpty = false
      }
    }
  }

  if (expectCellAfterDelim) {
    pushCell('')
  }
  if (row.length > 0) {
    flushRow(rowHasQuotedEmpty && row.length === 1)
  }
  return rows
}

/**
 * O(1) fast column-header preview extractor for 100k-row CSV/TSV/JSON inputs
 * so workbench dropdowns never re-parse multi-MB payloads on every keystroke.
 */
export function extractPreviewColumnsFast(text: string, fmt: DataFormat): string[] {
  if (!text) return []
  const cleaned = text.startsWith('\uFEFF') ? text.slice(1) : text
  if (!cleaned.trimStart()) return []
  try {
    if (fmt === 'csv' || fmt === 'tsv') {
      const delim = fmt === 'tsv' ? '\t' : ','
      // Slice only the first ~16 KB containing the header row + a couple sample rows
      const maxLen = Math.min(cleaned.length, 16_384)
      let cut = maxLen
      let nlCount = 0
      for (let i = 0; i < maxLen; i++) {
        if (cleaned.charCodeAt(i) === 10) {
          nlCount++
          if (nlCount >= 4) {
            cut = i
            break
          }
        }
      }
      const headSlice = cleaned.slice(0, cut)
      const parsed = parseDelimited(headSlice, delim)
      if (!parsed.length) return []
      const seen = new Set<string>()
      for (const h of parsed[0]) {
        const trimmed = h.trim()
        if (trimmed) seen.add(trimmed)
      }
      return Array.from(seen)
    }
    if (fmt === 'json') {
      if (cleaned.length <= 128_000) {
        const rows = asDataRows(unwrapTabularRecords(JSON.parse(cleaned) as DataValue))
        const seen = new Set<string>()
        const limit = Math.min(rows.length, 40)
        for (let i = 0; i < limit; i++) {
          for (const k in rows[i]) seen.add(k)
        }
        return Array.from(seen)
      }
      // For huge JSON (>128 KB), locate and parse ONLY the first few flat record objects in the first 32 KB
      const head = cleaned.slice(0, 32_768)
      const arrStart = head.indexOf('[')
      const searchFrom = arrStart !== -1 ? arrStart + 1 : 0
      const objStart = head.indexOf('{', searchFrom)
      if (objStart === -1) return []
      let depth = 0
      let inStr = false
      let esc = false
      let objEnd = -1
      for (let i = objStart; i < head.length; i++) {
        const c = head.charCodeAt(i)
        if (inStr) {
          if (esc) { esc = false; continue }
          if (c === 92) { esc = true; continue }
          if (c === 34) inStr = false
          continue
        }
        if (c === 34) { inStr = true; continue }
        if (c === 123) depth++
        else if (c === 125) {
          depth--
          if (depth === 0) {
            objEnd = i + 1
            break
          }
        }
      }
      if (objEnd === -1) return []
      const firstObj = JSON.parse(head.slice(objStart, objEnd)) as unknown
      if (firstObj && typeof firstObj === 'object' && !Array.isArray(firstObj)) {
        return Object.keys(firstObj as Record<string, unknown>)
      }
      return []
    }
    return []
  } catch {
    return []
  }
}

export function rowsToData(rows: string[][]): DataRow[] {
  if (!rows.length) throw new Error('表格为空，第一行需要字段名')
  let colCount = rows[0].length
  while (colCount > 0) {
    let anyNonEmpty = false
    for (let r = 0; r < rows.length; r++) {
      const cell = rows[r][colCount - 1]
      if (cell && cell.trim()) {
        anyNonEmpty = true
        break
      }
    }
    if (anyNonEmpty) break
    colCount--
  }
  const headers: string[] = new Array(colCount)
  const headerSet = new Set<string>()
  for (let c = 0; c < colCount; c++) {
    const name = (rows[0][c] ?? '').trim()
    if (!name) throw new Error('表头包含空字段名')
    if (headerSet.has(name)) throw new Error('表头字段名不能重复')
    headerSet.add(name)
    headers[c] = name
  }
  if (!headers.length) throw new Error('表格为空，第一行需要字段名')
  if (rows.length > MAX_ROWS + 1 || rows.length * headers.length > MAX_CELLS) throw new Error('表格过大，请分批处理')
  const out: DataRow[] = new Array(rows.length - 1)
  for (let r = 1; r < rows.length; r++) {
    const values = rows[r]
    if (values.length > colCount) {
      for (let extra = colCount; extra < values.length; extra++) {
        if (values[extra] && values[extra].trim()) {
          throw new Error(`第 ${r + 1} 行字段数量超过表头`)
        }
      }
    }
    const row: DataRow = Object.create(null)
    for (let c = 0; c < colCount; c++) {
      row[headers[c]] = values[c] ?? ''
    }
    out[r - 1] = row
  }
  return out
}

export function asDataRows(value: DataValue): DataRow[] {
  const records = Array.isArray(value) ? value : [value]
  if (records.length > MAX_ROWS) throw new Error(`最多支持 ${MAX_ROWS.toLocaleString()} 条记录，请分批处理`)
  let cells = 0
  const out: DataRow[] = new Array(records.length)
  for (let index = 0; index < records.length; index++) {
    const row = records[index]
    if (row === null || typeof row !== 'object' || Array.isArray(row)) throw new Error(`第 ${index + 1} 条记录需要是对象`)
    for (const _k in row) {
      if (++cells > MAX_CELLS) throw new Error('数据字段过多，请分批处理')
    }
    out[index] = row as DataRow
  }
  return out
}

export function rowHeaders(records: DataRow[]): string[] {
  const seen = new Set<string>()
  for (let i = 0; i < records.length; i++) {
    const row = records[i]
    for (const key in row) {
      seen.add(key)
    }
  }
  return Array.from(seen)
}

function cellText(value: DataValue | undefined): string {
  if (value == null) return ''
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

export function unwrapTabularRecords(value: DataValue): DataValue {
  if (Array.isArray(value) || value === null || typeof value !== 'object') return value
  const entries = Object.entries(value)
  if (entries.length !== 1) return value
  const inner = entries[0][1]
  if (Array.isArray(inner) && inner.length > 0 && inner.every((item) => item !== null && typeof item === 'object' && !Array.isArray(item))) {
    return inner
  }
  if (inner !== null && typeof inner === 'object' && !Array.isArray(inner)) {
    const nested = Object.entries(inner)
    if (nested.length === 1 && Array.isArray(nested[0][1]) && nested[0][1].length > 0 &&
        nested[0][1].every((item) => item !== null && typeof item === 'object' && !Array.isArray(item))) {
      return nested[0][1]
    }
  }
  return value
}

export function flattenDataRows(records: DataRow[]): DataRow[] {
  const flattenObj = (obj: DataRow, prefix = '', out: DataRow = Object.create(null)): DataRow => {
    for (const [k, v] of Object.entries(obj)) {
      const key = prefix ? `${prefix}.${k}` : k
      if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
        flattenObj(v as DataRow, key, out)
      } else {
        out[key] = v
      }
    }
    return out
  }
  return records.map((r) => flattenObj(r))
}

function sortDataKeys(value: DataValue): DataValue {
  if (Array.isArray(value)) return value.map(sortDataKeys)
  if (value !== null && typeof value === 'object') {
    const out: DataRow = Object.create(null)
    for (const key of Object.keys(value).sort()) {
      out[key] = sortDataKeys(value[key])
    }
    return out
  }
  return value
}

export function parseMarkdownTable(text: string): DataRow[] {
  checkText(text)
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  if (lines.length < 2) throw new Error('Markdown 表格至少需要表头行与分隔行')
  const splitRow = (line: string): string[] => {
    const stripped = line.replace(/^\|/, '').replace(/\|$/, '')
    return stripped.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, '|').trim())
  }
  const headerIdx = lines.findIndex(
    (l, i) => l.includes('|') && i + 1 < lines.length && /^\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
  )
  if (headerIdx < 0) throw new Error('未识别到有效的 Markdown 表格（需要 | 列1 | 列2 | 与 | --- | --- |）')
  const headers = splitRow(lines[headerIdx])
  const dataLines = lines.slice(headerIdx + 2).filter((l) => l.includes('|'))
  const rows: string[][] = [headers, ...dataLines.map(splitRow)]
  return rowsToData(rows)
}

export function dataToMarkdownTable(value: DataValue, flatten = false): string {
  const rawRecords = asDataRows(unwrapTabularRecords(value))
  const records = flatten ? flattenDataRows(rawRecords) : rawRecords
  const headers = rowHeaders(records)
  if (!records.length || !headers.length) throw new Error('没有可转换为 Markdown 表格的数据行')
  const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')
  const head = `| ${headers.map(esc).join(' | ')} |`
  const sep = `| ${headers.map(() => '---').join(' | ')} |`
  const body = records.map((row) => `| ${headers.map((h) => esc(cellText(row[h]))).join(' | ')} |`)
  return checkText([head, sep, ...body].join('\n'))
}

export function dataToDelimited(value: DataValue, delimiter = ',', flatten = false): string {
  const rawRecords = asDataRows(unwrapTabularRecords(value))
  const records = flatten ? flattenDataRows(rawRecords) : rawRecords
  const headers = rowHeaders(records)
  if (headers.length * (records.length + 1) > MAX_CELLS) throw new Error('输出表格过大，请分批处理')
  if (!records.length || !headers.length) throw new Error('没有可转换为表格的数据行')
  const quote = (field: string) => field.includes(delimiter) || /["\r\n]/.test(field) ? `"${field.replaceAll('"', '""')}"` : field
  const outLines: string[] = new Array(records.length + 1)
  outLines[0] = headers.map(quote).join(delimiter)
  for (let i = 0; i < records.length; i++) {
    const row = records[i]
    const cells: string[] = new Array(headers.length)
    for (let c = 0; c < headers.length; c++) {
      cells[c] = quote(cellText(row[headers[c]]))
    }
    outLines[i + 1] = cells.join(delimiter)
  }
  return checkLargeDataText(outLines.join('\n'))
}

function xmlToData(text: string): DataValue {
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(text)) throw new Error('XML 不支持 DTD 或实体声明')
  const document = new DOMParser().parseFromString(text, 'application/xml')
  if (!document.documentElement || document.querySelector('parsererror')) throw new Error('XML 格式无效，请检查标签和命名空间')
  let nodes = 0
  function convert(element: Element, depth: number): DataValue {
    if (++nodes > MAX_NODES || depth > 80) throw new Error('XML 结构过大或嵌套过深')
    const result: DataRow = Object.create(null)
    for (const attr of Array.from(element.attributes)) result[`@${attr.name}`] = attr.value
    const children = new Map<string, DataValue[]>()
    for (const child of Array.from(element.children)) {
      const values = children.get(child.tagName) ?? []
      values.push(convert(child, depth + 1))
      children.set(child.tagName, values)
    }
    const textContent = Array.from(element.childNodes).filter((node) => node.nodeType === 3 || node.nodeType === 4).map((node) => node.nodeValue ?? '').join('')
    if (!children.size && !element.attributes.length) return textContent
    if (textContent.trim()) result['#text'] = textContent
    for (const [name, values] of children) result[name] = values.length === 1 ? values[0] : values
    return result
  }
  return { [document.documentElement.tagName]: convert(document.documentElement, 0) }
}

export function dataToXml(value: DataValue, options?: { rootTag?: string; itemTag?: string }): string {
  const namePattern = /^[:_\p{L}][:_\p{L}\p{N}.\-]*$/u
  const escape = (text: string) => {
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/u.test(text)) throw new Error('数据包含 XML 不允许的字符')
    return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;')
  }
  function tag(name: string, item: DataValue, depth: number): string {
    if (!namePattern.test(name) || depth > 80) throw new Error(`无效的 XML 标签 ${name}`)
    if (Array.isArray(item)) return item.map((part) => tag(name, part, depth)).join('')
    const pad = '  '.repeat(depth)
    if (item === null) return `${pad}<${name}/>\n`
    if (typeof item !== 'object') return `${pad}<${name}>${escape(String(item))}</${name}>\n`
    let attrs = ''
    let text = ''
    const children: string[] = []
    for (const [key, entry] of Object.entries(item)) {
      if (key.startsWith('@')) {
        if (!namePattern.test(key.slice(1)) || typeof entry === 'object') throw new Error(`无效的 XML 属性 ${key}`)
        attrs += ` ${key.slice(1)}="${escape(String(entry))}"`
      } else if (key === '#text') {
        if (entry !== null && typeof entry === 'object') throw new Error('XML #text 需要是简单值')
        text = escape(cellText(entry))
      } else children.push(tag(key, entry, depth + 1))
    }
    const body = children.join('')
    if (!body) return `${pad}<${name}${attrs}>${text}</${name}>\n`
    if (text) return `${pad}<${name}${attrs}>${text}${body.trim()}</${name}>\n`
    return `${pad}<${name}${attrs}>\n${body}${pad}</${name}>\n`
  }
  const rootTag = options?.rootTag?.trim() || 'root'
  const itemTag = options?.itemTag?.trim() || 'item'
  const isRecord = value !== null && typeof value === 'object' && !Array.isArray(value)
  const entries = isRecord ? Object.entries(value) : []
  const preserveRoot = !options?.rootTag && entries.length === 1 && !Array.isArray(entries[0][1]) && !entries[0][0].startsWith('@') && entries[0][0] !== '#text'
  const body = preserveRoot ? tag(entries[0][0], entries[0][1], 0) : tag(rootTag, Array.isArray(value) ? { [itemTag]: value } : value, 0)
  return checkText(`<?xml version="1.0" encoding="UTF-8"?>\n${body.trimEnd()}`)
}

export async function parseData(text: string, format: DataFormat): Promise<DataValue> {
  if (format === 'yaml' || format === 'xml') checkText(text)
  else checkLargeDataText(text)
  const cleaned = text.startsWith('\uFEFF') ? text.slice(1) : text
  if (!cleaned.trim()) throw new Error('请先输入数据')
  if (format === 'json') return normalize(JSON.parse(cleaned), LARGE_DATA_TEXT_LIMIT)
  if (format === 'xml') return xmlToData(cleaned)
  if (format === 'markdown') return parseMarkdownTable(cleaned)
  if (format === 'yaml') {
    const yaml = await import('js-yaml')
    const loaded = yaml.load(cleaned, { schema: yaml.JSON_SCHEMA })
    if (loaded === undefined || (loaded === null && cleaned.trim() !== 'null')) {
      throw new Error('YAML 内容为空')
    }
    return normalize(loaded, TEXT_LIMIT)
  }
  return rowsToData(parseDelimited(cleaned, format === 'tsv' ? '\t' : ','))
}

export interface StringifyDataOptions {
  jsonIndent?: number
  sortKeys?: boolean
  flatten?: boolean
  csvDelimiter?: string
  xmlRoot?: string
  xmlItem?: string
}

export async function stringifyData(
  value: DataValue,
  format: DataFormat,
  options?: StringifyDataOptions
): Promise<string> {
  const prepared = options?.sortKeys ? sortDataKeys(value) : value
  if (format === 'json') {
    const indent = options?.jsonIndent ?? 2
    return checkLargeDataText(JSON.stringify(prepared, null, indent > 0 ? indent : undefined))
  }
  if (format === 'xml') {
    return dataToXml(prepared, { rootTag: options?.xmlRoot, itemTag: options?.xmlItem })
  }
  if (format === 'markdown') {
    return dataToMarkdownTable(prepared, Boolean(options?.flatten))
  }
  if (format === 'yaml') {
    const yaml = await import('js-yaml')
    return checkText(yaml.dump(prepared, { noRefs: true, lineWidth: -1 }))
  }
  const delimiter = format === 'tsv' ? '\t' : (options?.csvDelimiter || ',')
  return dataToDelimited(prepared, delimiter, Boolean(options?.flatten))
}

// Office files are ZIP containers. Validate their declared sizes before invoking decompression.
export function validateOfficeArchive(buffer: ArrayBuffer): void {
  const bytes = new DataView(buffer)
  let offset = bytes.byteLength - 22
  while (offset >= Math.max(0, bytes.byteLength - 65557) && bytes.getUint32(offset, true) !== 0x06054b50) offset--
  if (offset < Math.max(0, bytes.byteLength - 65557)) throw new Error('Office 文件损坏或不受支持')
  const count = bytes.getUint16(offset + 10, true)
  const centralSize = bytes.getUint32(offset + 12, true)
  let entry = bytes.getUint32(offset + 16, true)
  const end = entry + centralSize
  if (count > 4096 || end > offset || entry > offset) throw new Error('Office 文件包含过多内容或已损坏')
  let total = 0
  for (let index = 0; index < count; index++) {
    if (entry + 46 > end || bytes.getUint32(entry, true) !== 0x02014b50) throw new Error('Office 文件目录损坏')
    const size = bytes.getUint32(entry + 24, true)
    total += size
    if (size > 64 * 1024 * 1024 || total > 96 * 1024 * 1024) throw new Error('Office 文档解压体积过大，请分批处理')
    entry += 46 + bytes.getUint16(entry + 28, true) + bytes.getUint16(entry + 30, true) + bytes.getUint16(entry + 32, true)
  }
  if (entry !== end) throw new Error('Office 文件目录损坏')
}

export async function readLocalDataFile(
  file: File,
  sheetIndex = 0
): Promise<{ text: string; format: DataFormat; info: string; sheets?: string[] }> {
  const extension = file.name.toLowerCase().split('.').pop()
  if (extension === 'xlsx' || extension === 'xls') {
    if (file.size > OFFICE_FILE_LIMIT) throw new Error('Excel 文件超过 16 MiB 上限')
    const buffer = await file.arrayBuffer()
    if (extension === 'xlsx') validateOfficeArchive(buffer)
    const parser = typeof window !== 'undefined' ? window.api?.workbenchParseExcel : undefined
    if (!parser) throw new Error('当前环境不支持解析 Excel 文件')
    const { rows, sheetName, sheets } = await parser(new Uint8Array(buffer), file.name, sheetIndex)
    const dataRows = rowsToData(rows)
    // Large sheets (> 5,000 rows) serialize compactly as TSV instead of multi-MB pretty JSON to stay snappy
    if (dataRows.length > 5_000) {
      return {
        text: dataToDelimited(dataRows, '\t', false),
        format: 'tsv',
        info: `${file.name} · ${sheetName}`,
        sheets
      }
    }
    return {
      text: checkLargeDataText(JSON.stringify(dataRows, null, 2)),
      format: 'json',
      info: `${file.name} · ${sheetName}`,
      sheets
    }
  }
  if (file.size > LARGE_DATA_TEXT_LIMIT) throw new Error('文本文件超过 16 MiB 上限')
  const formats: Record<string, DataFormat> = {
    json: 'json',
    yaml: 'yaml',
    yml: 'yaml',
    xml: 'xml',
    csv: 'csv',
    tsv: 'tsv',
    md: 'markdown',
    markdown: 'markdown'
  }
  if (!extension || !formats[extension]) throw new Error('请选择 JSON、XML、YAML、CSV、TSV、Markdown 或 Excel 文件')
  return { text: checkLargeDataText(await file.text()), format: formats[extension], info: file.name }
}

export async function buildExcelFile(csvText: string, sheetName = '数据'): Promise<Blob> {
  const rows = parseDelimited(csvText)
  if (!rows.length) throw new Error('没有可以导出的表格数据')
  const builder = typeof window !== 'undefined' ? window.api?.workbenchBuildExcel : undefined
  if (!builder) throw new Error('当前环境不支持导出 Excel 文件')
  const bytes = await builder(rows, sheetName)
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return new Blob([copy], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

export async function readComparableDocument(file: File): Promise<string> {
  if (/\.docx$/i.test(file.name)) {
    if (file.size > OFFICE_FILE_LIMIT) throw new Error('Word 文件超过 16 MiB 上限')
    const buffer = await file.arrayBuffer()
    validateOfficeArchive(buffer)
    const extractor = typeof window !== 'undefined' ? window.api?.workbenchExtractDocx : undefined
    if (!extractor) throw new Error('当前环境不支持读取 Word 文档')
    const text = await extractor(new Uint8Array(buffer))
    return checkLargeDataText(text)
  }
  if (!/\.(?:md|markdown|txt)$/i.test(file.name)) throw new Error('请选择 Markdown、TXT 或 .docx 文件')
  if (file.size > LARGE_DATA_TEXT_LIMIT) throw new Error('文本文件超过 16 MiB 上限')
  return checkLargeDataText(await file.text())
}
