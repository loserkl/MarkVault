import { makePastedTable } from './everydayTools'
import { parseDelimited } from './workbenchData'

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
