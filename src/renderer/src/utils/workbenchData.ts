export type DataValue = null | boolean | number | string | DataValue[] | { [key: string]: DataValue }
export type DataRow = Record<string, DataValue>
export type DataFormat = 'json' | 'xml' | 'yaml' | 'csv' | 'tsv' | 'excel'

export const TEXT_LIMIT = 2 * 1024 * 1024
export const OFFICE_FILE_LIMIT = 8 * 1024 * 1024
const MAX_ROWS = 5000
const MAX_CELLS = 100_000
const MAX_NODES = 100_000

export function checkText(text: string): string {
  if (text.length > TEXT_LIMIT) throw new Error('文本超出 2 Mi 字符的处理上限，请分批处理')
  return text
}

function normalize(value: unknown): DataValue {
  let nodes = 0
  let textBudget = 0
  const ancestors = new Set<object>()
  function visit(item: unknown, depth: number): DataValue {
    if (++nodes > MAX_NODES || depth > 80) throw new Error('数据结构过大或嵌套过深')
    if (typeof item === 'string') {
      if ((textBudget += item.length) > TEXT_LIMIT) throw new Error('数据展开后超过 2 Mi 字符处理上限')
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
        if ((textBudget += key.length) > TEXT_LIMIT) throw new Error('数据展开后超过 2 Mi 字符处理上限')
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
  checkText(text)
  text = text.replace(/^\uFEFF/, '')
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoting = false
  let closedQuote = false
  let content = false
  let cells = 0
  const flushCell = () => {
    if (++cells > MAX_CELLS) throw new Error('表格单元格过多，请分批处理')
    row.push(cell)
    cell = ''
    closedQuote = false
    content = false
  }
  const flushRow = () => {
    const quotedEmpty = closedQuote && row.length === 0
    flushCell()
    if (quotedEmpty || row.some((value) => value !== '') || row.length > 1) {
      if (rows.length >= MAX_ROWS + 1) throw new Error('表格最多支持 5000 条数据，请分批处理')
      rows.push(row)
    }
    row = []
  }

  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (quoting) {
      if (char !== '"') cell += char
      else if (text[index + 1] === '"') { cell += '"'; index++ }
      else { quoting = false; closedQuote = true }
      continue
    }
    if (char === delimiter) flushCell()
    else if (char === '\r' || char === '\n') {
      if (char === '\r' && text[index + 1] === '\n') index++
      flushRow()
    } else if (char === '"' && !content && !closedQuote) {
      quoting = true
      content = true
    } else {
      if (char === '"' || closedQuote) throw new Error(`第 ${rows.length + 1} 行引号格式错误`)
      cell += char
      content = true
    }
  }
  if (quoting) throw new Error('表格字段中的双引号未闭合')
  if (content || closedQuote || row.length || cell.length) flushRow()
  return rows
}

export function rowsToData(rows: string[][]): DataRow[] {
  if (!rows.length) throw new Error('表格为空，第一行需要字段名')
  const headers = rows[0].map((name) => name.trim())
  if (headers.some((name) => !name)) throw new Error('表头包含空字段名')
  if (new Set(headers).size !== headers.length) throw new Error('表头字段名不能重复')
  if (rows.length > MAX_ROWS + 1 || rows.length * headers.length > MAX_CELLS) throw new Error('表格过大，请分批处理')
  return rows.slice(1).map((values, index) => {
    if (values.length > headers.length) throw new Error(`第 ${index + 2} 行字段数量超过表头`)
    const row: DataRow = Object.create(null)
    headers.forEach((header, column) => { row[header] = values[column] ?? '' })
    return row
  })
}

export function asDataRows(value: DataValue): DataRow[] {
  const records = Array.isArray(value) ? value : [value]
  if (records.length > MAX_ROWS) throw new Error('最多支持 5000 条记录，请分批处理')
  let cells = 0
  return records.map((row, index) => {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) throw new Error(`第 ${index + 1} 条记录需要是对象`)
    if ((cells += Object.keys(row).length) > MAX_CELLS) throw new Error('数据字段过多，请分批处理')
    return row
  })
}

export function rowHeaders(records: DataRow[]): string[] {
  return Array.from(new Set(records.flatMap((row) => Object.keys(row))))
}

function cellText(value: DataValue | undefined): string {
  if (value == null) return ''
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

export function dataToDelimited(value: DataValue, delimiter = ','): string {
  const records = asDataRows(value)
  const headers = rowHeaders(records)
  if (headers.length * (records.length + 1) > MAX_CELLS) throw new Error('输出表格过大，请分批处理')
  if (!headers.length) return ''
  const quote = (field: string) => field.includes(delimiter) || /["\r\n]/.test(field) ? `"${field.replaceAll('"', '""')}"` : field
  return checkText([headers, ...records.map((row) => headers.map((header) => cellText(row[header])))].map((row) => row.map(quote).join(delimiter)).join('\n'))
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

export function dataToXml(value: DataValue): string {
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
  const isRecord = value !== null && typeof value === 'object' && !Array.isArray(value)
  const entries = isRecord ? Object.entries(value) : []
  const preserveRoot = entries.length === 1 && !Array.isArray(entries[0][1]) && !entries[0][0].startsWith('@') && entries[0][0] !== '#text'
  const body = preserveRoot ? tag(entries[0][0], entries[0][1], 0) : tag('root', Array.isArray(value) ? { item: value } : value, 0)
  return checkText(`<?xml version="1.0" encoding="UTF-8"?>\n${body.trimEnd()}`)
}

export async function parseData(text: string, format: DataFormat): Promise<DataValue> {
  checkText(text)
  if (!text.trim()) throw new Error('请先输入数据')
  if (format === 'json') return normalize(JSON.parse(text.replace(/^\uFEFF/, '')))
  if (format === 'xml') return xmlToData(text)
  if (format === 'yaml') {
    const yaml = await import('js-yaml')
    return normalize(yaml.load(text, { schema: yaml.JSON_SCHEMA }))
  }
  return rowsToData(parseDelimited(text, format === 'tsv' ? '\t' : ','))
}

export async function stringifyData(value: DataValue, format: DataFormat): Promise<string> {
  if (format === 'json') return checkText(JSON.stringify(value, null, 2))
  if (format === 'xml') return dataToXml(value)
  if (format === 'yaml') {
    const yaml = await import('js-yaml')
    return checkText(yaml.dump(value, { noRefs: true, lineWidth: -1 }))
  }
  return dataToDelimited(value, format === 'tsv' ? '\t' : ',')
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
    if (size > 16 * 1024 * 1024 || total > 32 * 1024 * 1024) throw new Error('Office 文档解压体积过大，请分批处理')
    entry += 46 + bytes.getUint16(entry + 28, true) + bytes.getUint16(entry + 30, true) + bytes.getUint16(entry + 32, true)
  }
  if (entry !== end) throw new Error('Office 文件目录损坏')
}

export async function readLocalDataFile(file: File): Promise<{ text: string; format: DataFormat; info: string }> {
  const extension = file.name.toLowerCase().split('.').pop()
  if (extension === 'xlsx' || extension === 'xls') {
    if (file.size > OFFICE_FILE_LIMIT) throw new Error('Excel 文件超过 8 MiB 上限')
    const buffer = await file.arrayBuffer()
    if (extension === 'xlsx') validateOfficeArchive(buffer)
    const xlsx = await import('xlsx')
    const workbook = xlsx.read(buffer, { sheetRows: MAX_ROWS + 2, sheets: 0, cellHTML: false, cellFormula: false })
    const name = workbook.SheetNames[0]
    const sheet = workbook.Sheets[name]
    if (!sheet) throw new Error('Excel 工作簿为空')
    const range = sheet['!fullref'] ?? sheet['!ref']
    if (range) {
      const dimensions = xlsx.utils.decode_range(range)
      const rows = dimensions.e.r - dimensions.s.r + 1
      const columns = dimensions.e.c - dimensions.s.c + 1
      if (rows > MAX_ROWS + 1 || rows * columns > MAX_CELLS) throw new Error('Excel 工作表过大，请分批处理')
    }
    const rows = xlsx.utils.sheet_to_json<string[]>(sheet, { header: 1, raw: false, defval: '', blankrows: false })
    return { text: checkText(JSON.stringify(rowsToData(rows), null, 2)), format: 'json', info: `${file.name} · ${name} 工作表${workbook.SheetNames.length > 1 ? '（首张）' : ''}` }
  }
  if (file.size > TEXT_LIMIT) throw new Error('文本文件超过 2 MiB 上限')
  const formats: Record<string, DataFormat> = { json: 'json', yaml: 'yaml', yml: 'yaml', xml: 'xml', csv: 'csv', tsv: 'tsv' }
  if (!extension || !formats[extension]) throw new Error('请选择 JSON、XML、YAML、CSV、TSV 或 Excel 文件')
  return { text: checkText(await file.text()), format: formats[extension], info: file.name }
}

export async function buildExcelFile(csvText: string): Promise<Blob> {
  const rows = parseDelimited(csvText)
  if (!rows.length) throw new Error('没有可以导出的表格数据')
  const xlsx = await import('xlsx')
  const workbook = xlsx.utils.book_new()
  xlsx.utils.book_append_sheet(workbook, xlsx.utils.aoa_to_sheet(rows), '数据')
  const bytes = xlsx.write(workbook, { bookType: 'xlsx', type: 'array', compression: true }) as ArrayBuffer
  return new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

export async function readComparableDocument(file: File): Promise<string> {
  if (/\.docx$/i.test(file.name)) {
    if (file.size > OFFICE_FILE_LIMIT) throw new Error('Word 文件超过 8 MiB 上限')
    const buffer = await file.arrayBuffer()
    validateOfficeArchive(buffer)
    const mammoth = await import('mammoth')
    const input = typeof Buffer === 'undefined' ? { arrayBuffer: buffer } : { arrayBuffer: buffer, buffer: Buffer.from(buffer) }
    const result = await mammoth.extractRawText(input)
    return checkText(result.value)
  }
  if (!/\.(?:md|markdown|txt)$/i.test(file.name)) throw new Error('请选择 Markdown、TXT 或 .docx 文件')
  if (file.size > TEXT_LIMIT) throw new Error('文本文件超过 2 MiB 上限')
  return checkText(await file.text())
}
