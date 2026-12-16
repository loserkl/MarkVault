import { parseDelimited } from './workbenchData'

const TABLE_OUTPUT_LIMIT = 1_000_000

export type TablePasteAlign = 'left' | 'center' | 'right'
export type TablePasteFormat = 'markdown' | 'html' | 'csv' | 'tsv'

export interface TablePasteOptions {
  align?: TablePasteAlign
  format?: TablePasteFormat
  trimCells?: boolean
  skipEmptyRows?: boolean
}

export function makePastedTable(
  source: string,
  mode: string,
  header: boolean,
  options: TablePasteOptions = {}
) {
  if (!source.trim()) throw new Error('请粘贴 Excel、CSV 或制表符文本')
  let delimiter = mode === 'tsv' ? '\t' : ','
  if (mode === 'auto') {
    let inQuotes = false
    for (const char of source) {
      if (char === '"') inQuotes = !inQuotes
      if (inQuotes) continue
      if (char === '\t') {
        delimiter = '\t'
        break
      }
      if (char === '\r' || char === '\n') break
    }
  }
  const trimCells = options.trimCells ?? true
  const skipEmptyRows = options.skipEmptyRows ?? true
  const align = options.align ?? 'left'
  const format = options.format ?? 'markdown'

  let rows = parseDelimited(source, delimiter)
  if (trimCells) {
    rows = rows.map((row) => row.map((cell) => cell.trim()))
  }
  if (skipEmptyRows) {
    rows = rows.filter((row) => row.some((cell) => cell.trim().length > 0))
  }
  const columns = rows.reduce((width, row) => Math.max(row.length, width), 0)
  if (!columns) throw new Error('没有可转换的单元格')
  if (columns > 100 || columns * rows.length > 50_000) throw new Error('表格过大，请分批粘贴')

  const padRow = (row: string[]) => Array.from({ length: columns }, (_, index) => row[index] ?? '')
  const headings = padRow(header ? rows[0] : Array.from({ length: columns }, (_, index) => '列 ' + (index + 1)))
  const data = (header ? rows.slice(1) : rows).map(padRow)

  let text = ''
  if (format === 'markdown') {
    const formatRow = (row: string[]) =>
      '| ' +
      row
        .map((cell) =>
          cell
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/[\\|*_[\]~\x60]/g, '\\$&')
            .replace(/\r\n?|\n/g, '<br>')
        )
        .join(' | ') +
      ' |'
    const sepCell = align === 'center' ? ':---:' : align === 'right' ? '---:' : '---'
    const separator = '| ' + Array.from({ length: columns }, () => sepCell).join(' | ') + ' |'
    text = [formatRow(headings), separator, ...data.map(formatRow)].join('\n')
  } else if (format === 'html') {
    const escHtml = (s: string) =>
      s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/\r\n?|\n/g, '<br>')
    const alignAttr = align === 'left' ? '' : ` style="text-align:${align}"`
    const thead = `  <thead>\n    <tr>${headings.map((h) => `<th${alignAttr}>${escHtml(h)}</th>`).join('')}</tr>\n  </thead>`
    const tbody = `  <tbody>\n${data
      .map((row) => `    <tr>${row.map((c) => `<td${alignAttr}>${escHtml(c)}</td>`).join('')}</tr>`)
      .join('\n')}\n  </tbody>`
    text = `<table>\n${thead}\n${tbody}\n</table>`
  } else if (format === 'csv') {
    const escCsv = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
    text = [headings, ...data].map((row) => row.map(escCsv).join(',')).join('\n')
  } else {
    const escTsv = (s: string) => s.replace(/\t/g, ' ').replace(/\r\n?|\n/g, ' ')
    text = [headings, ...data].map((row) => row.map(escTsv).join('\t')).join('\n')
  }

  if (text.length > TABLE_OUTPUT_LIMIT) throw new Error('输出表格过大，请分批粘贴')
  return {
    text,
    headers: headings,
    rows: data,
    detectedDelimiter: delimiter === '\t' ? 'TSV' : 'CSV',
    status: data.length + ' 行数据 · ' + columns + ' 列 · ' + (delimiter === '\t' ? 'Tab 分隔' : '逗号分隔')
  }
}

export interface TabularPasteCandidate {
  rows: number
  cols: number
  delimiter: 'tsv'
  oversized?: boolean
}

const MAX_TABLE_COLUMNS = 100
const MAX_TABLE_CELLS = 50_000

/**
 * Detect whether a plain-text clipboard payload represents tabular data (2+ rows x 2+ cols)
 * copied from Excel, Numbers, Feishu Sheets, SQL clients, or TSV tables.
 * Intentionally conservative: only auto-triggers on tab-separated multi-line text so prose
 * containing commas or single tabs is never misclassified.
 */
export function detectTabularPaste(source: string): TabularPasteCandidate | null {
  if (!source || !source.includes('\t') || !/\r|\n/.test(source)) {
    return null
  }
  const trimmedLines = source
    .replace(/^\uFEFF/, '')
    .split(/\r\n?|\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (trimmedLines.length < 2) {
    return null
  }
  // Skip text that is already formatted as a Markdown pipe table
  if (
    trimmedLines[0].startsWith('|') &&
    /^\|?[\s:-]+\|[\s|:-]*$/.test(trimmedLines[1])
  ) {
    return null
  }

  let parsedRows: string[][]
  try {
    parsedRows = parseDelimited(source, '\t')
  } catch {
    // 超过 parseDelimited 硬上限（如 > 5000 行、> 100,000 格或 > 2 MiB）但明显是多列 TSV 时，
    // 明确标记为 oversized，避免被静默当成普通文本放行导致编辑器卡死。
    let approxMaxCols = 0
    let approxMultiCol = 0
    for (let i = 0; i < Math.min(trimmedLines.length, 50); i++) {
      const colCount = trimmedLines[i].split('\t').length
      if (colCount > approxMaxCols) approxMaxCols = colCount
      if (colCount >= 2) approxMultiCol++
    }
    if (approxMaxCols >= 2 && approxMultiCol >= 2) {
      return {
        rows: trimmedLines.length,
        cols: approxMaxCols,
        delimiter: 'tsv',
        oversized: true
      }
    }
    return null
  }

  const nonEmpty = parsedRows.filter((row) => row.some((cell) => cell.trim().length > 0))
  if (nonEmpty.length < 2) {
    return null
  }

  let maxCols = 0
  let multiColRows = 0
  for (const row of nonEmpty) {
    if (row.length > maxCols) maxCols = row.length
    if (row.length >= 2) multiColRows += 1
  }
  if (maxCols < 2 || multiColRows < 2) {
    return null
  }

  const oversized = maxCols > MAX_TABLE_COLUMNS || maxCols * nonEmpty.length > MAX_TABLE_CELLS
  return {
    rows: nonEmpty.length,
    cols: maxCols,
    delimiter: 'tsv',
    ...(oversized ? { oversized: true } : {})
  }
}

export function convertTabularPasteToMarkdown(
  source: string,
  hasHeader: boolean,
  mode: 'tsv' | 'csv' | 'auto' = 'tsv'
): { markdown: string; rows: number; cols: number } {
  const result = makePastedTable(source, mode, hasHeader, {
    align: 'left',
    format: 'markdown'
  })
  return {
    markdown: result.text,
    rows: hasHeader ? result.rows.length + 1 : result.rows.length,
    cols: result.headers.length
  }
}

/**
 * Determine whether a character offset in a Markdown source document lies inside an open
 * fenced code block (``` or ~~~), so code pastes never trigger Markdown table suggestions.
 */
export function isInsideMarkdownCodeFence(markdown: string, offset: number): boolean {
  if (!markdown || offset <= 0) return false
  const prefix = markdown.slice(0, offset)
  const lines = prefix.split(/\r\n?|\n/)
  let fenceChar: '`' | '~' | null = null
  let fenceLen = 0
  // Only scan lines strictly before or up to the current line; the opening fence line itself counts as inside
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trimStart()
    if (!fenceChar) {
      const open = /^(`{3,}|~{3,})/.exec(trimmed)
      if (open) {
        const marker = open[1][0] as '`' | '~'
        if (marker === '`' && trimmed.slice(open[0].length).includes('`')) continue
        fenceChar = marker
        fenceLen = open[1].length
      }
    } else if (i < lines.length - 1) {
      const close = /^(`{3,}|~{3,})\s*$/.exec(trimmed)
      if (close && close[1][0] === fenceChar && close[1].length >= fenceLen) {
        fenceChar = null
        fenceLen = 0
      }
    }
  }
  return fenceChar !== null
}
