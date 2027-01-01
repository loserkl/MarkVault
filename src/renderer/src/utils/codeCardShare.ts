export const CODE_CARD_MAX_LINES = 80
export const CODE_CARD_MAX_CANVAS_DIM = 8192

export interface PreparedCodeCardLines {
  lines: string[]
  omittedLines: number
}

/**
 * Normalizes line endings, drops a single trailing newline, caps long lines safely,
 * and limits rendered card height to `maxLines` so generated PNG cards stay crisp and shareable.
 */
export function prepareCodeCardLines(
  code: string,
  maxLines = CODE_CARD_MAX_LINES,
  maxLineChars = 120
): PreparedCodeCardLines {
  const normalized = String(code ?? '').replace(/\r\n?/g, '\n').replace(/\n$/, '')
  const rawLines = normalized.length > 0 ? normalized.split('\n') : ['']
  const safeMax = Math.max(1, Math.floor(maxLines))
  const safeMaxChars = Math.max(20, Math.floor(maxLineChars))

  const sliced = rawLines.slice(0, safeMax).map((line) => {
    const expanded = line.replace(/\t/g, '  ')
    return expanded.length > safeMaxChars ? `${expanded.slice(0, safeMaxChars - 1)}…` : expanded
  })
  return {
    lines: sliced,
    omittedLines: Math.max(0, rawLines.length - safeMax)
  }
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rad, y)
  ctx.arcTo(x + w, y, x + w, y + h, rad)
  ctx.arcTo(x + w, y + h, x, y + h, rad)
  ctx.arcTo(x, y + h, x, y, rad)
  ctx.arcTo(x, y, x + w, y, rad)
  ctx.closePath()
}

export interface CopyCodeCardParams {
  code: string
  lang?: string
  title?: string
  isDark?: boolean
}

/**
 * Renders a crisp 2x Retina code snippet card to an offscreen `<canvas>` and copies it
 * as a PNG to the system clipboard (immediately releasing canvas VRAM).
 */
export async function copyCodeBlockAsPng(params: CopyCodeCardParams): Promise<boolean> {
  if (
    typeof document === 'undefined' ||
    typeof window === 'undefined' ||
    typeof window.api?.writeClipboardImage !== 'function'
  ) {
    return false
  }

  const isDark = Boolean(params.isDark)
  const displayLang = (params.lang || 'text').trim() || 'text'
  const displayTitle = (params.title || '').trim()
  const { lines, omittedLines } = prepareCodeCardLines(params.code)

  const palette = isDark
    ? {
        backdrop: '#0f172a',
        cardBg: '#1e293b',
        headerBg: '#172033',
        border: '#334155',
        divider: '#2d3b52',
        langBg: '#0f172a',
        langText: '#93c5fd',
        titleText: '#e2e8f0',
        gutterText: '#64748b',
        codeText: '#f1f5f9',
        mutedText: '#94a3b8'
      }
    : {
        backdrop: '#f1f5f9',
        cardBg: '#ffffff',
        headerBg: '#f8fafc',
        border: '#cbd5e1',
        divider: '#e2e8f0',
        langBg: '#e2e8f0',
        langText: '#1e3a8a',
        titleText: '#334155',
        gutterText: '#94a3b8',
        codeText: '#0f172a',
        mutedText: '#64748b'
      }

  const fontSize = 13
  const lineHeight = 22
  const monoFont = `${fontSize}px ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace`
  const uiFont = `600 12px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif`

  const outerPad = 24
  const headerH = 40
  const bodyPadY = 16
  const bodyPadX = 18
  const footerH = omittedLines > 0 ? 28 : 0

  const measureCanvas = document.createElement('canvas')
  const measureCtx = measureCanvas.getContext('2d')
  if (!measureCtx) return false
  measureCtx.font = monoFont

  const maxLineNumDigits = String(lines.length).length
  const gutterW = Math.max(24, Math.ceil(measureCtx.measureText('9'.repeat(maxLineNumDigits)).width) + 14)

  let maxCodeW = 280
  for (const line of lines) {
    const w = measureCtx.measureText(line || ' ').width
    if (w > maxCodeW) maxCodeW = w
  }
  measureCtx.font = uiFont
  const langPillW = Math.ceil(measureCtx.measureText(displayLang.toUpperCase()).width) + 16
  const titleW = displayTitle ? Math.ceil(measureCtx.measureText(displayTitle).width) + 16 : 0
  const headerMinW = 86 + langPillW + titleW + 24
  measureCanvas.width = 0
  measureCanvas.height = 0

  const cardW = Math.min(1160, Math.max(420, headerMinW, Math.ceil(bodyPadX * 2 + gutterW + maxCodeW + 20)))
  const cardH = headerH + bodyPadY * 2 + lines.length * lineHeight + footerH
  const totalW = cardW + outerPad * 2
  const totalH = cardH + outerPad * 2

  const maxScale = Math.min(
    2,
    CODE_CARD_MAX_CANVAS_DIM / Math.max(1, totalW),
    CODE_CARD_MAX_CANVAS_DIM / Math.max(1, totalH)
  )
  const scale = Math.max(1, maxScale)

  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(totalW * scale)
  canvas.height = Math.ceil(totalH * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    canvas.width = 0
    canvas.height = 0
    return false
  }

  try {
    ctx.scale(scale, scale)

    // Backdrop
    ctx.fillStyle = palette.backdrop
    ctx.fillRect(0, 0, totalW, totalH)

    // Card surface + clip
    ctx.save()
    drawRoundedRectPath(ctx, outerPad, outerPad, cardW, cardH, 12)
    ctx.fillStyle = palette.cardBg
    ctx.fill()
    ctx.clip()

    // Header bar
    ctx.fillStyle = palette.headerBg
    ctx.fillRect(outerPad, outerPad, cardW, headerH)
    ctx.strokeStyle = palette.divider
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(outerPad, outerPad + headerH + 0.5)
    ctx.lineTo(outerPad + cardW, outerPad + headerH + 0.5)
    ctx.stroke()

    // Window dots
    const dotColors = ['#ef4444', '#f59e0b', '#22c55e']
    for (let i = 0; i < dotColors.length; i++) {
      ctx.beginPath()
      ctx.arc(outerPad + 18 + i * 16, outerPad + headerH / 2, 4.5, 0, Math.PI * 2)
      ctx.fillStyle = dotColors[i]
      ctx.fill()
    }

    // Language badge
    let cursorX = outerPad + 72
    const badgeH = 20
    const badgeY = outerPad + (headerH - badgeH) / 2
    drawRoundedRectPath(ctx, cursorX, badgeY, langPillW, badgeH, 5)
    ctx.fillStyle = palette.langBg
    ctx.fill()
    ctx.font = `600 10.5px ui-monospace, "SF Mono", Menlo, monospace`
    ctx.fillStyle = palette.langText
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'center'
    ctx.fillText(displayLang.toUpperCase(), cursorX + langPillW / 2, outerPad + headerH / 2 + 0.5)
    cursorX += langPillW + 10

    // Optional filename title (clamped to remaining header width so long paths never overflow)
    if (displayTitle) {
      const titleMaxW = Math.max(40, outerPad + cardW - 18 - cursorX)
      let safeTitle = displayTitle
      ctx.font = monoFont
      ctx.fillStyle = palette.titleText
      ctx.textAlign = 'left'
      if (ctx.measureText(safeTitle).width > titleMaxW) {
        while (safeTitle.length > 1 && ctx.measureText(`${safeTitle}…`).width > titleMaxW) {
          safeTitle = safeTitle.slice(0, -1)
        }
        safeTitle = `${safeTitle}…`
      }
      ctx.fillText(safeTitle, cursorX, outerPad + headerH / 2 + 0.5, titleMaxW)
    }

    // Code lines + line numbers
    ctx.font = monoFont
    ctx.textBaseline = 'middle'
    const codeStartY = outerPad + headerH + bodyPadY
    for (let i = 0; i < lines.length; i++) {
      const cy = codeStartY + i * lineHeight + lineHeight / 2
      ctx.fillStyle = palette.gutterText
      ctx.textAlign = 'right'
      ctx.fillText(String(i + 1), outerPad + bodyPadX + gutterW - 14, cy)

      ctx.fillStyle = palette.codeText
      ctx.textAlign = 'left'
      ctx.fillText(lines[i], outerPad + bodyPadX + gutterW, cy)
    }

    // Optional truncation footer
    if (omittedLines > 0) {
      const footerY = outerPad + cardH - footerH
      ctx.strokeStyle = palette.divider
      ctx.beginPath()
      ctx.moveTo(outerPad, footerY + 0.5)
      ctx.lineTo(outerPad + cardW, footerY + 0.5)
      ctx.stroke()
      ctx.font = `500 11.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`
      ctx.fillStyle = palette.mutedText
      ctx.textAlign = 'center'
      ctx.fillText(
        `… 其余 ${omittedLines.toLocaleString('zh-CN')} 行已省略`,
        outerPad + cardW / 2,
        footerY + footerH / 2 + 0.5
      )
    }

    ctx.restore()

    // Crisp outer card stroke
    drawRoundedRectPath(ctx, outerPad + 0.5, outerPad + 0.5, cardW - 1, cardH - 1, 12)
    ctx.strokeStyle = palette.border
    ctx.lineWidth = 1
    ctx.stroke()

    const dataUrl = canvas.toDataURL('image/png')
    return await window.api.writeClipboardImage(dataUrl)
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}
