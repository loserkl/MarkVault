// 结构化草稿保留 Markdown 表格的对齐、内容和宽度设置。
import MarkdownIt from 'markdown-it'
import { tableAlignment, tableColumnWidth, tableLayoutPlugin, withTableLayout, type TableAlignment, type TableLayout } from '@shared/tableLayout'

export interface TableColumnDraft {
  label: string
  align: TableAlignment | null
  width: string
}

export interface TableDraft {
  position: TableAlignment | null
  columns: TableColumnDraft[]
  rows: string[][]
  cellBg?: Record<string, string>
}

const parser = new MarkdownIt({ html: true }).use(tableLayoutPlugin, { editor: true })

export function parseTableDraft(markdown: string): TableDraft | null {
  const tokens = parser.parse(markdown, {})
  const start = tokens.findIndex((token) => token.type === 'table_open')
  if (start < 0) return null

  const layout = tokens[start].meta as TableLayout | null
  const columns: TableColumnDraft[] = []
  const rows: string[][] = []
  let row: string[] = []
  let body = false
  for (let index = start + 1; index < tokens.length; index++) {
    const token = tokens[index]
    if (token.type === 'table_close') break
    if (token.type === 'tbody_open') body = true
    if (token.type === 'tr_open') row = []
    if (token.type === 'th_open') {
      const align = tableAlignment(
        /(?:^|;)\s*text-align\s*:\s*(left|center|right)/i.exec(token.attrGet('style') || '')?.[1]
      )
      columns.push({ label: tokens[index + 1].content, align, width: String(layout?.widths[columns.length] ?? '') })
    }
    if (token.type === 'td_open') row.push(tokens[index + 1].content)
    if (token.type === 'tr_close' && body) rows.push(row)
  }
  return columns.length
    ? { position: layout?.position ?? null, columns, rows, ...(layout?.cellBg ? { cellBg: layout.cellBg } : {}) }
    : null
}

const alignmentMarkers = { left: ':---', center: ':---:', right: '---:' }

export function buildTableMarkdown({ position, columns, rows, cellBg }: TableDraft): string {
  const markdownRow = (cells: string[]) =>
    `| ${cells.map((cell) => cell.trim().replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')).join(' | ')} |`
  const markdown = [
    markdownRow(columns.map((column) => column.label)),
    markdownRow(columns.map((column) => column.align ? alignmentMarkers[column.align] : '---')),
    ...rows.map(markdownRow)
  ].join('\n')
  return withTableLayout(markdown, {
    position,
    widths: columns.map((column) => tableColumnWidth(Number(column.width))),
    cellBg
  })
}
