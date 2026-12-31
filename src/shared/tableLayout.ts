import type MarkdownIt from 'markdown-it'
import { parseCellBgMap, resolveNoteBgColor } from './noteColors'

export const TABLE_COLUMN_MIN = 72
export const TABLE_COLUMN_MAX = 4096
export type TableAlignment = 'left' | 'center' | 'right'

export interface TableLayout {
  position: TableAlignment | null
  widths: (number | null)[]
  cellBg?: Record<string, string>
}

export function tableAlignment(value: unknown): TableAlignment | null {
  return value === 'left' || value === 'center' || value === 'right' ? value : null
}

export function tableColumnWidth(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= TABLE_COLUMN_MIN && value <= TABLE_COLUMN_MAX
    ? value
    : null
}

function parseLayoutComment(comment: string, columns: number): TableLayout | null {
  const matched = /^<!-- markvault:table (\{[^\r\n]*\}) -->$/.exec(comment.trim())
  if (!matched) return null

  try {
    const data = JSON.parse(matched[1])
    const position = tableAlignment(data.position)
    const values: unknown[] = Array.isArray(data.widths) ? data.widths : []
    const widths = Array.from({ length: columns }, (_, index) => tableColumnWidth(values[index]))
    const cellBg = parseCellBgMap(data.cellBg)
    return position || widths.some((width) => width !== null) || cellBg
      ? { position, widths, ...(cellBg ? { cellBg } : {}) }
      : null
  } catch {
    return null
  }
}

export function withTableLayout(markdown: string, layout: TableLayout): string {
  const widths = [...layout.widths]
  while (widths.length && widths[widths.length - 1] === null) widths.pop()
  const cellBg = parseCellBgMap(layout.cellBg)
  if (!layout.position && !widths.length && !cellBg) return markdown
  const data = {
    position: layout.position || undefined,
    widths: widths.length ? widths : undefined,
    cellBg
  }
  return `<!-- markvault:table ${JSON.stringify(data)} -->\n${markdown}`
}

export function stripTableLayoutComments(markdown: string): string {
  return markdown.replace(/<!-- markvault:table \{[^\r\n]*?\} -->/g, '')
}

/** Keep the table body as GFM. Only apply MarkVault layout metadata to its adjacent table. */
export function tableLayoutPlugin(md: MarkdownIt, { editor = false } = {}) {
  md.core.ruler.after('block', 'mv_table_layout', ({ tokens }) => {
    for (let index = 1; index < tokens.length; index++) {
      const table = tokens[index]
      const comment = tokens[index - 1]
      if (table.type !== 'table_open' || comment.type !== 'html_block' ||
          comment.level !== table.level || comment.map?.[1] !== table.map?.[0]) continue

      let columns = 0
      for (let cell = index + 1; cell < tokens.length && tokens[cell].type !== 'tr_close'; cell++) {
        if (tokens[cell].type === 'th_open') columns++
      }
      const layout = parseLayoutComment(comment.content, columns)
      if (!layout) continue
      table.meta = layout
      if (layout.position) table.attrSet('data-mv-table-position', layout.position)
      if (layout.cellBg) {
        let rowIdx = -1
        let colIdx = -1
        for (let t = index + 1; t < tokens.length; t++) {
          const tok = tokens[t]
          if (tok.type === 'table_close') break
          if (tok.type === 'tr_open') {
            rowIdx++
            colIdx = -1
          } else if (tok.type === 'th_open' || tok.type === 'td_open') {
            colIdx++
            const rawBg = layout.cellBg[`${rowIdx},${colIdx}`]
            const resolved = resolveNoteBgColor(rawBg, 'cell')
            if (resolved) {
              tok.attrSet('data-mv-cell-bg', resolved.preset ?? resolved.hex)
              const prevStyle = (tok.attrGet('style') || '').trim().replace(/;$/, '')
              tok.attrSet(
                'style',
                prevStyle
                  ? `${prevStyle};background-color:${resolved.hex}`
                  : `background-color:${resolved.hex}`
              )
            }
          }
        }
      }
      if (!editor) {
        const styles: string[] = []
        const hasWidths = layout.widths.some((width) => width !== null)
        const fixedWidth = hasWidths && layout.widths.every((width) => width !== null)
        if (hasWidths) {
          const minWidth = layout.widths.reduce<number>((sum, width) => sum + (width ?? TABLE_COLUMN_MIN), 0)
          styles.push('table-layout:fixed', `min-width:${minWidth}px`)
          if (fixedWidth) styles.push(`width:${minWidth}px`)
        }
        if (layout.position) {
          if (!fixedWidth) styles.push('width:max-content')
          styles.push(`margin-left:${layout.position === 'left' ? '0' : 'auto'}`)
          styles.push(`margin-right:${layout.position === 'right' ? '0' : 'auto'}`)
        }
        if (styles.length) table.attrSet('style', styles.join(';'))
        for (let end = index + 1; end < tokens.length; end++) {
          if (tokens[end].type === 'table_close' && tokens[end].level === table.level) {
            tokens[end].meta = layout
            break
          }
        }
      }
    }
  })

  const openTable = md.renderer.rules.table_open
  const closeTable = md.renderer.rules.table_close
  md.renderer.rules.table_open = (tokens, index, options, env, renderer) => {
    const open = openTable?.(tokens, index, options, env, renderer) ?? renderer.renderToken(tokens, index, options)
    const layout = tokens[index].meta as TableLayout | null
    if (!layout) return open
    const columns = layout.widths.some((width) => width !== null)
      ? `<colgroup>${layout.widths.map((width) => width ? `<col width="${width}">` : '<col>').join('')}</colgroup>\n`
      : ''
    const wrapper = editor ? '' : '<div class="mv-table-scroll">\n'
    return wrapper + open + columns
  }
  md.renderer.rules.table_close = (tokens, index, options, env, renderer) => {
    const close = closeTable?.(tokens, index, options, env, renderer) ?? renderer.renderToken(tokens, index, options)
    return tokens[index].meta && !editor ? close + '</div>\n' : close
  }
}
