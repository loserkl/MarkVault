import type { Node as PMNode } from '@tiptap/pm/model'
import type { EditorState } from '@tiptap/pm/state'
import { resolveNoteBgColor, resolveNoteFgColor } from '@shared/noteColors'
import { copyTextToClipboard } from './clipboardWrite'

export interface TableExportCell {
  text: string
  bold: boolean
  italic: boolean
  strike: boolean
  fgHex: string | null
  bgHex: string | null
  align: 'left' | 'center' | 'right'
  isHeader: boolean
}

export interface TableExportModel {
  colCount: number
  rows: TableExportCell[][]
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function extractCellModel(cellNode: PMNode, fallbackHeader: boolean): TableExportCell {
  const isHeader = cellNode.type.name === 'tableHeader' || fallbackHeader
  const rawAlign = cellNode.attrs.textAlign
  const align: 'left' | 'center' | 'right' =
    rawAlign === 'left' || rawAlign === 'right' || rawAlign === 'center' ? rawAlign : 'center'
  const resolvedCellBg = resolveNoteBgColor(cellNode.attrs.cellBg as string | null, 'cell')

  let bold = isHeader
  let italic = false
  let strike = false
  let fgHex: string | null = null
  let inlineBgHex: string | null = null

  const lines: string[] = []
  cellNode.forEach((block) => {
    lines.push(block.textContent)
  })
  const text = lines.join('\n').trim()

  cellNode.descendants((child) => {
    if (!child.isText || !child.text?.trim()) return true
    for (const mark of child.marks) {
      if (mark.type.name === 'bold') bold = true
      else if (mark.type.name === 'italic') italic = true
      else if (mark.type.name === 'strike') strike = true
      else if (mark.type.name === 'highlight' && !inlineBgHex) inlineBgHex = '#fef08a'
      else if (mark.type.name === 'textColor' && !fgHex) {
        fgHex = resolveNoteFgColor(mark.attrs.color as string | null)?.hex ?? null
      } else if (mark.type.name === 'textBg' && !inlineBgHex) {
        inlineBgHex = resolveNoteBgColor(mark.attrs.bg as string | null, 'text')?.hex ?? null
      }
    }
    return true
  })

  return {
    text,
    bold,
    italic,
    strike,
    fgHex,
    bgHex: resolvedCellBg?.hex ?? inlineBgHex,
    align,
    isHeader
  }
}

/** Extracts the enclosing ProseMirror table at the active selection into a clean export grid. */
export function extractActiveTableExportModel(state: EditorState): TableExportModel | null {
  const { selection } = state
  const $probe =
    '$anchorCell' in selection
      ? ((selection as unknown as { $anchorCell?: typeof selection.$from }).$anchorCell ??
        selection.$from)
      : selection.$from

  let tableNode: PMNode | null = null
  for (let d = $probe.depth; d > 0; d--) {
    if ($probe.node(d).type.name === 'table') {
      tableNode = $probe.node(d)
      break
    }
  }
  if (!tableNode || tableNode.childCount === 0) return null

  const rows: TableExportCell[][] = []
  let maxCols = 0
  for (let r = 0; r < tableNode.childCount; r++) {
    const rowNode = tableNode.child(r)
    const cells: TableExportCell[] = []
    for (let c = 0; c < rowNode.childCount; c++) {
      cells.push(extractCellModel(rowNode.child(c), r === 0))
    }
    if (cells.length > maxCols) maxCols = cells.length
    rows.push(cells)
  }
  if (maxCols === 0 || rows.length === 0) return null
  return { colCount: maxCols, rows }
}

/** Builds clean TSV + inline-styled HTML `<table>` for pasting directly into Excel, WPS, Feishu, or Notion. */
export function buildTableSpreadsheetPayloads(model: TableExportModel): {
  tsv: string
  html: string
} {
  const tsvLines = model.rows.map((row) =>
    row
      .map((cell) => {
        const clean = cell.text.replace(/\r\n?/g, '\n').replace(/\t/g, '  ')
        return clean.includes('\n') || clean.includes('"')
          ? `"${clean.replace(/"/g, '""')}"`
          : clean
      })
      .join('\t')
  )
  const tsv = tsvLines.join('\n')

  const htmlRows = model.rows.map((row, rIdx) => {
    const tag = rIdx === 0 ? 'th' : 'td'
    const cellsHtml = row
      .map((cell) => {
        const styles = [
          'border:1px solid #cbd5e1',
          'padding:8px 12px',
          `text-align:${cell.align}`,
          'vertical-align:middle',
          `font-weight:${cell.bold ? '600' : '400'}`
        ]
        if (cell.italic) styles.push('font-style:italic')
        if (cell.strike) styles.push('text-decoration:line-through')
        if (cell.fgHex) styles.push(`color:${cell.fgHex}`)
        else styles.push('color:#0f172a')
        if (cell.bgHex) styles.push(`background-color:${cell.bgHex}`)
        else if (rIdx === 0) styles.push('background-color:#f1f5f9')
        const inner = escapeHtml(cell.text).replace(/\n/g, '<br/>')
        return `<${tag} style="${styles.join(';')}">${inner}</${tag}>`
      })
      .join('')
    return `<tr>${cellsHtml}</tr>`
  })

  const html = `<table style="border-collapse:collapse;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif;font-size:13px;line-height:1.5">${htmlRows.join('')}</table>`
  return { tsv, html }
}

export async function copyTableForSpreadsheet(model: TableExportModel): Promise<boolean> {
  const { tsv, html } = buildTableSpreadsheetPayloads(model)
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.clipboard?.write === 'function' &&
    typeof ClipboardItem !== 'undefined'
  ) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([tsv], { type: 'text/plain' })
        })
      ])
      return true
    } catch {
      // fall through to Electron IPC fallback
    }
  }
  if (typeof window !== 'undefined' && typeof window.api?.writeStyledClipboard === 'function') {
    try {
      const ok = await window.api.writeStyledClipboard(html, tsv, 'apple')
      if (ok) return true
    } catch {
      // fall back to plain TSV
    }
  }
  return copyTextToClipboard(tsv)
}

function wrapCanvasCellLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const rawLines = (text || '').split('\n')
  const out: string[] = []
  for (const raw of rawLines) {
    if (!raw) {
      out.push('')
      continue
    }
    if (ctx.measureText(raw).width <= maxWidth) {
      out.push(raw)
      continue
    }
    let cur = ''
    for (const ch of raw) {
      const next = cur + ch
      if (cur && ctx.measureText(next).width > maxWidth) {
        out.push(cur)
        cur = ch
      } else {
        cur = next
      }
    }
    if (cur) out.push(cur)
  }
  return out.length > 0 ? out : ['']
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

/**
 * Renders the table onto a crisp 2x Retina PNG card and writes it to the system clipboard
 * so it can be pasted directly into WeChat, Feishu, DingTalk, or slides.
 */
export async function copyTableAsCardImage(model: TableExportModel): Promise<boolean> {
  if (typeof document === 'undefined') return false
  const scale = 2
  const fontFamily =
    "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Microsoft YaHei', sans-serif"
  const fontSize = 13
  const lineHeight = 20
  const cellPadX = 16
  const cellPadY = 10
  const outerPad = 20
  const minColW = 76
  const maxColW = 320

  const probe = document.createElement('canvas')
  const pctx = probe.getContext('2d')
  if (!pctx) return false

  const colWidths = new Array<number>(model.colCount).fill(minColW)
  for (const row of model.rows) {
    for (let c = 0; c < model.colCount; c++) {
      const cell = row[c]
      if (!cell) continue
      pctx.font = `${cell.bold ? 600 : 400} ${fontSize}px ${fontFamily}`
      for (const line of cell.text.split('\n')) {
        const w = Math.ceil(pctx.measureText(line).width) + cellPadX * 2 + 4
        if (w > colWidths[c]) colWidths[c] = Math.min(maxColW, w)
      }
    }
  }

  const wrappedGrid: string[][][] = []
  const rowHeights: number[] = []
  for (const row of model.rows) {
    const rowLines: string[][] = []
    let maxLines = 1
    for (let c = 0; c < model.colCount; c++) {
      const cell = row[c]
      if (!cell) {
        rowLines.push([''])
        continue
      }
      pctx.font = `${cell.bold ? 600 : 400} ${fontSize}px ${fontFamily}`
      const lines = wrapCanvasCellLines(pctx, cell.text, Math.max(40, colWidths[c] - cellPadX * 2))
      if (lines.length > maxLines) maxLines = lines.length
      rowLines.push(lines)
    }
    wrappedGrid.push(rowLines)
    rowHeights.push(maxLines * lineHeight + cellPadY * 2)
  }

  const tableW = colWidths.reduce((a, b) => a + b, 0)
  const tableH = rowHeights.reduce((a, b) => a + b, 0)
  const totalW = tableW + outerPad * 2
  const totalH = tableH + outerPad * 2
  probe.width = 0
  probe.height = 0

  const effectiveScale = Math.max(1, Math.min(scale, 8192 / Math.max(totalW, totalH, 1)))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(totalW * effectiveScale)
  canvas.height = Math.round(totalH * effectiveScale)
  const ctx = canvas.getContext('2d')
  if (!ctx) return false
  ctx.scale(effectiveScale, effectiveScale)

  // Clean light presentation backdrop (readable across both light & dark WeChat chat bubbles)
  ctx.fillStyle = '#f8fafc'
  ctx.fillRect(0, 0, totalW, totalH)

  // Card container with subtle border
  ctx.save()
  drawRoundedRect(ctx, outerPad, outerPad, tableW, tableH, 10)
  ctx.fillStyle = '#ffffff'
  ctx.fill()
  ctx.clip()

  let curY = outerPad
  for (let r = 0; r < model.rows.length; r++) {
    const row = model.rows[r]
    const rH = rowHeights[r]
    let curX = outerPad
    for (let c = 0; c < model.colCount; c++) {
      const cell = row[c]
      const cW = colWidths[c]
      const fill =
        cell?.bgHex ?? (r === 0 ? '#f1f5f9' : r % 2 === 1 ? '#ffffff' : '#fafcff')
      ctx.fillStyle = fill
      ctx.fillRect(curX, curY, cW, rH)

      if (cell) {
        const lines = wrappedGrid[r][c]
        ctx.font = `${cell.italic ? 'italic ' : ''}${cell.bold ? 600 : 400} ${fontSize}px ${fontFamily}`
        ctx.fillStyle = cell.fgHex ?? '#0f172a'
        ctx.textBaseline = 'middle'
        const blockH = lines.length * lineHeight
        const startY = curY + (rH - blockH) / 2 + lineHeight / 2
        for (let li = 0; li < lines.length; li++) {
          const line = lines[li]
          const y = startY + li * lineHeight
          let x = curX + cellPadX
          if (cell.align === 'center') {
            ctx.textAlign = 'center'
            x = curX + cW / 2
          } else if (cell.align === 'right') {
            ctx.textAlign = 'right'
            x = curX + cW - cellPadX
          } else {
            ctx.textAlign = 'left'
          }
          ctx.fillText(line, x, y)
          if (cell.strike && line) {
            const tw = ctx.measureText(line).width
            const sx =
              cell.align === 'center' ? x - tw / 2 : cell.align === 'right' ? x - tw : x
            ctx.strokeStyle = ctx.fillStyle
            ctx.lineWidth = 1
            ctx.beginPath()
            ctx.moveTo(sx, y)
            ctx.lineTo(sx + tw, y)
            ctx.stroke()
          }
        }
      }
      curX += cW
    }
    curY += rH
  }

  // Crisp grid dividers
  ctx.strokeStyle = '#e2e8f0'
  ctx.lineWidth = 1
  let lineY = outerPad
  for (let r = 0; r < model.rows.length - 1; r++) {
    lineY += rowHeights[r]
    ctx.beginPath()
    ctx.moveTo(outerPad, lineY + 0.5)
    ctx.lineTo(outerPad + tableW, lineY + 0.5)
    ctx.stroke()
  }
  let lineX = outerPad
  for (let c = 0; c < model.colCount - 1; c++) {
    lineX += colWidths[c]
    ctx.beginPath()
    ctx.moveTo(lineX + 0.5, outerPad)
    ctx.lineTo(lineX + 0.5, outerPad + tableH)
    ctx.stroke()
  }
  ctx.restore()

  drawRoundedRect(ctx, outerPad + 0.5, outerPad + 0.5, tableW - 1, tableH - 1, 10)
  ctx.strokeStyle = '#cbd5e1'
  ctx.lineWidth = 1
  ctx.stroke()

  const dataUrl = canvas.toDataURL('image/png')
  canvas.width = 0
  canvas.height = 0
  if (typeof window !== 'undefined' && typeof window.api?.writeClipboardImage === 'function') {
    return window.api.writeClipboardImage(dataUrl)
  }
  return false
}
