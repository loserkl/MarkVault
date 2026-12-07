import type MarkdownIt from 'markdown-it'

export const TABLE_COLUMN_MIN = 72
export const TABLE_COLUMN_MAX = 4096
export type TableAlignment = 'left' | 'center' | 'right'

export interface TableLayout {
  position: TableAlignment | null
  widths: (number | null)[]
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
    return position || widths.some((width) => width !== null) ? { position, widths } : null
  } catch {
    return null
  }
}

export function withTableLayout(markdown: string, layout: TableLayout): string {
  const widths = [...layout.widths]
  while (widths.length && widths[widths.length - 1] === null) widths.pop()
  if (!layout.position && !widths.length) return markdown
  const data = { position: layout.position || undefined, widths: widths.length ? widths : undefined }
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
