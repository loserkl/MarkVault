/**
 * 1:1 WYSIWYG pure-SVG renderer for canvas-designed MarkVault flowcharts & swimlanes.
 *
 * Replicates FlowchartCanvasEditor geometry, all 14 vector shapes, horizontal & vertical
 * swimlane containers, light/dark color palettes, custom border styles, smart-handle
 * smoothstep/bezier/straight edge routing, edge label pills, and CSS-driven live flow pulses
 * using 100% native SVG elements (zero <foreignObject>) so note previews, lightboxes, and
 * Retina PNG/SVG exports stay pixel-faithful and taint-free across macOS & Windows.
 */

import {
  computeAutoFlowLayout,
  computeSubgraphEnclosingBounds,
  getFlowEdgeStyle,
  getFlowShapeDefaultDimensions,
  getFlowVisualShapeKey,
  type FlowDirection,
  type FlowEdgeArrow,
  type FlowEdgeCurveMode,
  type FlowGraph,
  type FlowNode,
  type FlowNodeColor,
  type FlowNodePosition,
  type FlowSubgraph,
  type FlowVisualShapeKey
} from './flowchartCodec'

interface NodePalette {
  fill: string
  stroke: string
  text: string
}

interface LanePalette {
  bg: string
  headerBg: string
  stroke: string
  fg: string
  badgeBg: string
}

interface RectBox {
  x: number
  y: number
  w: number
  h: number
}

interface Point2D {
  x: number
  y: number
}

type HandleSide = 'top' | 'right' | 'bottom' | 'left'

const FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Microsoft YaHei", sans-serif'

const NODE_PALETTE_LIGHT: Record<FlowNodeColor, NodePalette> = {
  default: { fill: '#ffffff', stroke: '#cbd5e1', text: '#0f172a' },
  blue: { fill: '#eff6ff', stroke: '#60a5fa', text: '#1e3a8a' },
  green: { fill: '#ecfdf5', stroke: '#34d399', text: '#065f46' },
  amber: { fill: '#fffbeb', stroke: '#fbbf24', text: '#78350f' },
  rose: { fill: '#fff1f2', stroke: '#fb7185', text: '#881337' },
  purple: { fill: '#f5f3ff', stroke: '#a78bfa', text: '#4c1d95' }
}

const NODE_PALETTE_DARK: Record<FlowNodeColor, NodePalette> = {
  default: { fill: '#242830', stroke: '#4b5563', text: '#edf1f7' },
  blue: { fill: '#23334e', stroke: '#5180bc', text: '#dbeafe' },
  green: { fill: '#1e3a34', stroke: '#3a9877', text: '#d1fae5' },
  amber: { fill: '#3d3523', stroke: '#b58c34', text: '#fef3c7' },
  rose: { fill: '#3e262e', stroke: '#b8596c', text: '#ffe4e6' },
  purple: { fill: '#312b4a', stroke: '#826dc0', text: '#ede9fe' }
}

const LANE_PALETTE_LIGHT: Record<FlowNodeColor, LanePalette> = {
  default: {
    bg: 'rgba(241, 245, 249, 0.58)',
    headerBg: 'rgba(255, 255, 255, 0.84)',
    stroke: 'rgba(148, 163, 184, 0.62)',
    fg: '#1e293b',
    badgeBg: 'rgba(148, 163, 184, 0.22)'
  },
  blue: {
    bg: 'rgba(239, 246, 255, 0.56)',
    headerBg: 'rgba(219, 234, 254, 0.72)',
    stroke: 'rgba(96, 165, 250, 0.72)',
    fg: '#1e40af',
    badgeBg: 'rgba(96, 165, 250, 0.22)'
  },
  green: {
    bg: 'rgba(236, 253, 245, 0.56)',
    headerBg: 'rgba(209, 250, 229, 0.72)',
    stroke: 'rgba(52, 211, 153, 0.72)',
    fg: '#065f46',
    badgeBg: 'rgba(52, 211, 153, 0.22)'
  },
  amber: {
    bg: 'rgba(255, 251, 235, 0.62)',
    headerBg: 'rgba(254, 243, 199, 0.76)',
    stroke: 'rgba(251, 191, 36, 0.78)',
    fg: '#92400e',
    badgeBg: 'rgba(251, 191, 36, 0.24)'
  },
  rose: {
    bg: 'rgba(255, 241, 242, 0.58)',
    headerBg: 'rgba(255, 228, 230, 0.74)',
    stroke: 'rgba(251, 113, 133, 0.72)',
    fg: '#9f1239',
    badgeBg: 'rgba(251, 113, 133, 0.22)'
  },
  purple: {
    bg: 'rgba(245, 243, 255, 0.58)',
    headerBg: 'rgba(237, 233, 254, 0.74)',
    stroke: 'rgba(167, 139, 250, 0.74)',
    fg: '#5b21b6',
    badgeBg: 'rgba(167, 139, 250, 0.22)'
  }
}

const LANE_PALETTE_DARK: Record<FlowNodeColor, LanePalette> = {
  default: {
    bg: 'rgba(36, 40, 48, 0.52)',
    headerBg: 'rgba(43, 48, 58, 0.84)',
    stroke: 'rgba(100, 116, 139, 0.52)',
    fg: '#e2e8f0',
    badgeBg: 'rgba(148, 163, 184, 0.22)'
  },
  blue: {
    bg: 'rgba(59, 130, 246, 0.10)',
    headerBg: 'rgba(59, 130, 246, 0.20)',
    stroke: 'rgba(96, 165, 250, 0.52)',
    fg: '#bfdbfe',
    badgeBg: 'rgba(96, 165, 250, 0.22)'
  },
  green: {
    bg: 'rgba(16, 185, 129, 0.10)',
    headerBg: 'rgba(16, 185, 129, 0.20)',
    stroke: 'rgba(52, 211, 153, 0.52)',
    fg: '#a7f3d0',
    badgeBg: 'rgba(52, 211, 153, 0.22)'
  },
  amber: {
    bg: 'rgba(245, 158, 11, 0.10)',
    headerBg: 'rgba(245, 158, 11, 0.20)',
    stroke: 'rgba(251, 191, 36, 0.52)',
    fg: '#fde68a',
    badgeBg: 'rgba(251, 191, 36, 0.22)'
  },
  rose: {
    bg: 'rgba(244, 63, 94, 0.10)',
    headerBg: 'rgba(244, 63, 94, 0.20)',
    stroke: 'rgba(251, 113, 133, 0.52)',
    fg: '#fecdd3',
    badgeBg: 'rgba(251, 113, 133, 0.22)'
  },
  purple: {
    bg: 'rgba(139, 92, 246, 0.10)',
    headerBg: 'rgba(139, 92, 246, 0.20)',
    stroke: 'rgba(167, 139, 250, 0.52)',
    fg: '#ddd6fe',
    badgeBg: 'rgba(167, 139, 250, 0.22)'
  }
}

export function shouldRenderFlowchartCanvasSvg(
  graph: FlowGraph,
  options?: { theme?: string; look?: string }
): boolean {
  if (graph.nodes.length === 0 && (graph.subgraphs?.length ?? 0) === 0) return false
  if (options?.look === 'handDrawn') return false
  const theme = options?.theme ?? 'auto'
  if (theme !== 'auto' && theme !== 'dark') return false

  const hasPositions = Boolean(graph.positions && Object.keys(graph.positions).length > 0)
  const hasSwimlaneMeta = Boolean(
    graph.subgraphs?.some((sg) =>
      Boolean(
        sg.laneOrientation ||
          sg.borderStyle ||
          (sg.textAlign && sg.textAlign !== 'center') ||
          (sg.dividers && sg.dividers.length > 0) ||
          (sg.color && sg.color !== 'default')
      )
    )
  )
  const hasNodeTextAlign = graph.nodes.some((n) => Boolean(n.textAlign && n.textAlign !== 'center'))
  const hasCurveMeta = Boolean(graph.curveMode)
  return hasPositions || hasSwimlaneMeta || hasNodeTextAlign || hasCurveMeta
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100)
}

function estimateCharWidth(ch: string, fontSize: number): number {
  const code = ch.charCodeAt(0)
  // CJK / fullwidth punctuation
  if (
    (code >= 0x2e80 && code <= 0x9fff) ||
    (code >= 0xac00 && code <= 0xd7af) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xff00 && code <= 0xffef)
  ) {
    return fontSize * 1.02
  }
  if (ch === ' ') return fontSize * 0.34
  if ('ijlI1.,:;!|\'"`'.includes(ch)) return fontSize * 0.36
  if ('mwMW@#%&'.includes(ch)) return fontSize * 0.84
  if (code >= 0x41 && code <= 0x5a) return fontSize * 0.68
  return fontSize * 0.56
}

function estimateTextWidth(text: string, fontSize: number): number {
  let w = 0
  for (const ch of text) {
    w += estimateCharWidth(ch, fontSize)
  }
  return w
}

function wrapTextLines(text: string, maxWidth: number, fontSize: number): string[] {
  const limit = Math.max(fontSize * 2.2, maxWidth)
  const paragraphs = (text || '').split(/\r?\n/)
  const lines: string[] = []

  for (const rawPara of paragraphs) {
    const para = rawPara.trim()
    if (!para) {
      if (paragraphs.length > 1) lines.push('')
      continue
    }
    if (estimateTextWidth(para, fontSize) <= limit) {
      lines.push(para)
      continue
    }
    let current = ''
    let currentW = 0
    for (const ch of para) {
      const cw = estimateCharWidth(ch, fontSize)
      if (current && currentW + cw > limit) {
        lines.push(current.trimEnd())
        current = ch === ' ' ? '' : ch
        currentW = ch === ' ' ? 0 : cw
      } else {
        current += ch
        currentW += cw
      }
    }
    if (current.trim()) lines.push(current.trimEnd())
  }

  return lines.length > 0 ? lines : ['']
}

function truncateText(text: string, maxWidth: number, fontSize: number): string {
  if (estimateTextWidth(text, fontSize) <= maxWidth) return text
  const ellipsisW = estimateTextWidth('…', fontSize)
  let acc = ''
  let w = 0
  for (const ch of text) {
    const cw = estimateCharWidth(ch, fontSize)
    if (w + cw + ellipsisW > maxWidth) break
    acc += ch
    w += cw
  }
  return `${acc}…`
}

function parseNodeCustomStyle(
  node: FlowNode,
  isDark: boolean
): {
  fill: string
  stroke: string
  text: string
  strokeWidth: number
  strokeDasharray: string
} {
  const palette = (isDark ? NODE_PALETTE_DARK : NODE_PALETTE_LIGHT)[node.color] ??
    (isDark ? NODE_PALETTE_DARK.default : NODE_PALETTE_LIGHT.default)
  const visualShape = getFlowVisualShapeKey(node)
  const isVector =
    visualShape === 'decision' ||
    visualShape === 'hexagon' ||
    visualShape === 'io' ||
    visualShape === 'ioAlt' ||
    visualShape === 'database' ||
    visualShape === 'subroutine' ||
    visualShape === 'trap' ||
    visualShape === 'trapAlt' ||
    visualShape === 'asymmetric'

  let fill = palette.fill
  let stroke = palette.stroke
  let text = palette.text
  let strokeWidth =
    node.borderStyle === 'thick' ? (isVector ? 2.6 : 2.5) : isVector ? 1.6 : 1.5
  let strokeDasharray = node.borderStyle === 'dashed' ? '6 4' : ''

  if (node.customStyle) {
    for (const rawPart of node.customStyle.split(',')) {
      const colonIdx = rawPart.indexOf(':')
      if (colonIdx <= 0) continue
      const k = rawPart.slice(0, colonIdx).trim().toLowerCase()
      const v = rawPart.slice(colonIdx + 1).trim()
      if (!v) continue
      if (k === 'fill' && /^[#a-zA-Z0-9(),.\s%-]+$/.test(v)) fill = v
      else if (k === 'stroke' && /^[#a-zA-Z0-9(),.\s%-]+$/.test(v)) stroke = v
      else if (k === 'color' && /^[#a-zA-Z0-9(),.\s%-]+$/.test(v)) text = v
      else if (k === 'stroke-width') {
        const parsed = parseFloat(v)
        if (Number.isFinite(parsed) && parsed > 0 && parsed <= 12) strokeWidth = parsed
      } else if (k === 'stroke-dasharray' && /^[0-9.\s,]+$/.test(v)) {
        strokeDasharray = v
      }
    }
  }

  return { fill, stroke, text, strokeWidth, strokeDasharray }
}

function getSafeTextBox(shapeKey: FlowVisualShapeKey, rect: RectBox): { cx: number; cy: number; maxW: number } {
  const cx = rect.x + rect.w / 2
  switch (shapeKey) {
    case 'decision':
      return { cx, cy: rect.y + rect.h / 2, maxW: Math.max(48, rect.w * 0.56) }
    case 'hexagon':
      return { cx, cy: rect.y + rect.h / 2, maxW: Math.max(60, rect.w - 48) }
    case 'io':
    case 'ioAlt':
    case 'trap':
    case 'trapAlt':
      return { cx, cy: rect.y + rect.h / 2, maxW: Math.max(60, rect.w - 44) }
    case 'asymmetric':
      return { cx: cx - rect.w * 0.01, cy: rect.y + rect.h / 2, maxW: Math.max(60, rect.w - 44) }
    case 'database': {
      const capRy = Math.min(18, rect.h * 0.13)
      const bodyTop = rect.y + capRy * 2
      return { cx, cy: bodyTop + (rect.y + rect.h - bodyTop) / 2, maxW: Math.max(60, rect.w - 26) }
    }
    case 'subroutine':
      return { cx, cy: rect.y + rect.h / 2, maxW: Math.max(56, rect.w * 0.72) }
    case 'circle':
    case 'doubleCircle':
      return { cx, cy: rect.y + rect.h / 2, maxW: Math.max(48, rect.w - 26) }
    case 'start':
      return { cx, cy: rect.y + rect.h / 2, maxW: Math.max(56, rect.w - 34) }
    default:
      return { cx, cy: rect.y + rect.h / 2, maxW: Math.max(60, rect.w - 24) }
  }
}

function renderNodeShapeSvg(
  shapeKey: FlowVisualShapeKey,
  rect: RectBox,
  style: {
    fill: string
    stroke: string
    strokeWidth: number
    strokeDasharray: string
  },
  shadowFilterId: string
): string {
  const { x, y, w, h } = rect
  const cx = x + w / 2
  const cy = y + h / 2
  const dashAttr = style.strokeDasharray ? ` stroke-dasharray="${escapeXml(style.strokeDasharray)}"` : ''
  const common = `fill="${escapeXml(style.fill)}" stroke="${escapeXml(style.stroke)}" stroke-width="${fmt(style.strokeWidth)}" stroke-linejoin="round"${dashAttr}`
  const filterAttr = ` filter="url(#${shadowFilterId})"`

  switch (shapeKey) {
    case 'process':
      return `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" rx="8" ry="8" ${common}${filterAttr}/>`
    case 'note':
      return `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" rx="16" ry="16" ${common}${filterAttr}/>`
    case 'start': {
      const r = Math.min(w, h) / 2
      return `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" rx="${fmt(r)}" ry="${fmt(r)}" ${common}${filterAttr}/>`
    }
    case 'circle':
      return `<ellipse cx="${fmt(cx)}" cy="${fmt(cy)}" rx="${fmt(w / 2)}" ry="${fmt(h / 2)}" ${common}${filterAttr}/>`
    case 'doubleCircle': {
      const innerRx = Math.max(8, w / 2 - 5)
      const innerRy = Math.max(8, h / 2 - 5)
      return [
        `<ellipse cx="${fmt(cx)}" cy="${fmt(cy)}" rx="${fmt(w / 2)}" ry="${fmt(h / 2)}" ${common}${filterAttr}/>`,
        `<ellipse cx="${fmt(cx)}" cy="${fmt(cy)}" rx="${fmt(innerRx)}" ry="${fmt(innerRy)}" fill="none" stroke="${escapeXml(style.stroke)}" stroke-width="${fmt(Math.min(style.strokeWidth, 1.8))}"${dashAttr}/>`
      ].join('')
    }
    case 'decision': {
      const pts = `${fmt(cx)},${fmt(y)} ${fmt(x + w)},${fmt(cy)} ${fmt(cx)},${fmt(y + h)} ${fmt(x)},${fmt(cy)}`
      return `<polygon points="${pts}" ${common}${filterAttr}/>`
    }
    case 'hexagon': {
      const inset = w * 0.14
      const pts = `${fmt(x + inset)},${fmt(y)} ${fmt(x + w - inset)},${fmt(y)} ${fmt(x + w)},${fmt(cy)} ${fmt(x + w - inset)},${fmt(y + h)} ${fmt(x + inset)},${fmt(y + h)} ${fmt(x)},${fmt(cy)}`
      return `<polygon points="${pts}" ${common}${filterAttr}/>`
    }
    case 'io': {
      const slant = w * 0.14
      const pts = `${fmt(x + slant)},${fmt(y)} ${fmt(x + w)},${fmt(y)} ${fmt(x + w - slant)},${fmt(y + h)} ${fmt(x)},${fmt(y + h)}`
      return `<polygon points="${pts}" ${common}${filterAttr}/>`
    }
    case 'ioAlt': {
      const slant = w * 0.14
      const pts = `${fmt(x)},${fmt(y)} ${fmt(x + w - slant)},${fmt(y)} ${fmt(x + w)},${fmt(y + h)} ${fmt(x + slant)},${fmt(y + h)}`
      return `<polygon points="${pts}" ${common}${filterAttr}/>`
    }
    case 'trap': {
      const inset = w * 0.12
      const pts = `${fmt(x + inset)},${fmt(y)} ${fmt(x + w - inset)},${fmt(y)} ${fmt(x + w)},${fmt(y + h)} ${fmt(x)},${fmt(y + h)}`
      return `<polygon points="${pts}" ${common}${filterAttr}/>`
    }
    case 'trapAlt': {
      const inset = w * 0.12
      const pts = `${fmt(x)},${fmt(y)} ${fmt(x + w)},${fmt(y)} ${fmt(x + w - inset)},${fmt(y + h)} ${fmt(x + inset)},${fmt(y + h)}`
      return `<polygon points="${pts}" ${common}${filterAttr}/>`
    }
    case 'asymmetric': {
      const pts = `${fmt(x)},${fmt(y)} ${fmt(x + w * 0.86)},${fmt(y)} ${fmt(x + w)},${fmt(cy)} ${fmt(x + w * 0.86)},${fmt(y + h)} ${fmt(x)},${fmt(y + h)} ${fmt(x + w * 0.10)},${fmt(cy)}`
      return `<polygon points="${pts}" ${common}${filterAttr}/>`
    }
    case 'database': {
      const rx = w / 2
      const ry = Math.min(18, Math.max(7, h * 0.13))
      const topY = y + ry
      const botY = y + h - ry
      const bodyPath = `M ${fmt(x)},${fmt(topY)} A ${fmt(rx)},${fmt(ry)} 0 0,1 ${fmt(x + w)},${fmt(topY)} L ${fmt(x + w)},${fmt(botY)} A ${fmt(rx)},${fmt(ry)} 0 0,1 ${fmt(x)},${fmt(botY)} Z`
      return [
        `<path d="${bodyPath}" ${common}${filterAttr}/>`,
        `<ellipse cx="${fmt(cx)}" cy="${fmt(topY)}" rx="${fmt(rx)}" ry="${fmt(ry)}" fill="${escapeXml(style.fill)}" stroke="none"/>`,
        `<ellipse cx="${fmt(cx)}" cy="${fmt(topY)}" rx="${fmt(rx)}" ry="${fmt(ry)}" fill="${escapeXml(style.stroke)}" fill-opacity="0.11" stroke="${escapeXml(style.stroke)}" stroke-width="${fmt(style.strokeWidth)}"${dashAttr}/>`
      ].join('')
    }
    case 'subroutine': {
      const divOffset = Math.max(12, Math.min(24, w * 0.11))
      const divStroke = `stroke="${escapeXml(style.stroke)}" stroke-width="${fmt(Math.max(1.2, style.strokeWidth * 0.88))}" stroke-opacity="0.72"`
      return [
        `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" rx="8" ry="8" ${common}${filterAttr}/>`,
        `<line x1="${fmt(x + divOffset)}" y1="${fmt(y)}" x2="${fmt(x + divOffset)}" y2="${fmt(y + h)}" ${divStroke}/>`,
        `<line x1="${fmt(x + w - divOffset)}" y1="${fmt(y)}" x2="${fmt(x + w - divOffset)}" y2="${fmt(y + h)}" ${divStroke}/>`
      ].join('')
    }
  }
}

function renderSwimlaneSvg(
  sg: FlowSubgraph,
  rect: RectBox,
  memberCount: number,
  isDark: boolean
): string {
  const palette = (isDark ? LANE_PALETTE_DARK : LANE_PALETTE_LIGHT)[sg.color ?? 'default'] ??
    (isDark ? LANE_PALETTE_DARK.default : LANE_PALETTE_LIGHT.default)
  const { x, y, w, h } = rect
  const r = 12
  const isHoriz = sg.laneOrientation === 'horizontal'
  const title = sg.title || sg.id
  const countText = String(memberCount)
  const parts: string[] = [`<g class="mv-wf-svg-lane" data-lane-id="${escapeXml(sg.id)}">`]

  // Main lane translucent body (mirrors solid / dashed / thick border styles 1:1)
  const laneStrokeW = sg.borderStyle === 'thick' ? '2.4' : '1.5'
  const laneDashAttr = sg.borderStyle === 'dashed' ? ' stroke-dasharray="7 5"' : ''
  parts.push(
    `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" rx="${r}" ry="${r}" fill="${palette.bg}" stroke="${palette.stroke}" stroke-width="${laneStrokeW}"${laneDashAttr}/>`
  )

  if (isHoriz) {
    const headerW = Math.min(38, Math.max(30, w * 0.25))
    const hr = Math.min(r - 0.75, headerW / 2, h / 2)
    // Left vertical header band with rounded top-left & bottom-left corners
    const headerPath = [
      `M ${fmt(x + headerW)},${fmt(y + 0.75)}`,
      `L ${fmt(x + hr)},${fmt(y + 0.75)}`,
      `A ${fmt(hr)},${fmt(hr)} 0 0,0 ${fmt(x + 0.75)},${fmt(y + hr)}`,
      `L ${fmt(x + 0.75)},${fmt(y + h - hr)}`,
      `A ${fmt(hr)},${fmt(hr)} 0 0,0 ${fmt(x + hr)},${fmt(y + h - 0.75)}`,
      `L ${fmt(x + headerW)},${fmt(y + h - 0.75)}`,
      'Z'
    ].join(' ')
    parts.push(`<path d="${headerPath}" fill="${palette.headerBg}" stroke="none"/>`)
    parts.push(
      `<line x1="${fmt(x + headerW)}" y1="${fmt(y + 0.75)}" x2="${fmt(x + headerW)}" y2="${fmt(y + h - 0.75)}" stroke="${palette.stroke}" stroke-width="1"/>`
    )

    const hcx = x + headerW / 2
    const badgeH = 18
    const badgeW = Math.max(18, countText.length * 7 + 8)
    const badgeCy = y + h - badgeH / 2 - 10
    const maxTitleH = Math.max(24, h - (badgeH + 20) * 2)
    const displayTitle = truncateText(title, maxTitleH, 12)
    const titleCy = y + h / 2

    parts.push(
      `<text x="${fmt(hcx)}" y="${fmt(titleCy)}" fill="${palette.fg}" font-family="${escapeXml(FONT_FAMILY)}" font-size="12" font-weight="600" text-anchor="middle" dominant-baseline="central" style="writing-mode:vertical-rl;text-orientation:mixed;letter-spacing:0.06em">${escapeXml(displayTitle)}</text>`
    )
    parts.push(
      `<rect x="${fmt(hcx - badgeW / 2)}" y="${fmt(badgeCy - badgeH / 2)}" width="${fmt(badgeW)}" height="${fmt(badgeH)}" rx="9" ry="9" fill="${palette.badgeBg}"/>`
    )
    parts.push(
      `<text x="${fmt(hcx)}" y="${fmt(badgeCy)}" fill="${palette.fg}" font-family="${escapeXml(FONT_FAMILY)}" font-size="10.5" font-weight="500" text-anchor="middle" dominant-baseline="central">${escapeXml(countText)}</text>`
    )
    // Internal vertical phase dividers splitting this horizontal swimlane into multiple compartments
    const divs = (sg.dividers ?? []).filter((d) => Number.isFinite(d) && d > 0.04 && d < 0.96)
    if (divs.length > 0) {
      const bodyX = x + headerW
      const bodyW = Math.max(1, w - headerW)
      for (const ratio of divs) {
        const dx = bodyX + bodyW * ratio
        parts.push(
          `<line x1="${fmt(dx)}" y1="${fmt(y + 1)}" x2="${fmt(dx)}" y2="${fmt(y + h - 1)}" stroke="${palette.stroke}" stroke-width="1.25" stroke-dasharray="5 4" opacity="0.88"/>`
        )
      }
      if (sg.sectionTitles && sg.sectionTitles.some((t) => Boolean(t?.trim()))) {
        const stops = [0, ...divs, 1]
        for (let i = 0; i < stops.length - 1; i++) {
          const secTitle = (sg.sectionTitles[i] ?? '').trim()
          if (!secTitle) continue
          const sx = bodyX + bodyW * stops[i]
          const sw = bodyW * (stops[i + 1] - stops[i])
          const label = truncateText(secTitle, Math.max(24, sw - 16), 11)
          parts.push(
            `<text x="${fmt(sx + sw / 2)}" y="${fmt(y + 15)}" fill="${palette.fg}" font-family="${escapeXml(FONT_FAMILY)}" font-size="11" font-weight="500" opacity="0.72" text-anchor="middle" dominant-baseline="central">${escapeXml(label)}</text>`
          )
        }
      }
    }
  } else {
    const headerH = Math.min(34, Math.max(28, h * 0.25))
    const hr = Math.min(r - 0.75, w / 2, headerH / 2)
    // Top horizontal header bar with rounded top-left & top-right corners
    const headerPath = [
      `M ${fmt(x + 0.75)},${fmt(y + headerH)}`,
      `L ${fmt(x + 0.75)},${fmt(y + hr)}`,
      `A ${fmt(hr)},${fmt(hr)} 0 0,1 ${fmt(x + hr)},${fmt(y + 0.75)}`,
      `L ${fmt(x + w - hr)},${fmt(y + 0.75)}`,
      `A ${fmt(hr)},${fmt(hr)} 0 0,1 ${fmt(x + w - 0.75)},${fmt(y + hr)}`,
      `L ${fmt(x + w - 0.75)},${fmt(y + headerH)}`,
      'Z'
    ].join(' ')
    parts.push(`<path d="${headerPath}" fill="${palette.headerBg}" stroke="none"/>`)
    parts.push(
      `<line x1="${fmt(x + 0.75)}" y1="${fmt(y + headerH)}" x2="${fmt(x + w - 0.75)}" y2="${fmt(y + headerH)}" stroke="${palette.stroke}" stroke-width="1"/>`
    )

    const hcy = y + headerH / 2
    const badgeH = 17
    const badgeW = Math.max(20, countText.length * 7 + 12)
    const badgeX = x + w - 12 - badgeW
    const laneAlign = sg.textAlign ?? 'center'
    const maxTitleW =
      laneAlign === 'center' ? Math.max(40, w - (badgeW + 24) * 2) : Math.max(40, w - badgeW - 36)
    const displayTitle = truncateText(title, maxTitleW, 12)
    const titleX =
      laneAlign === 'left' ? x + 14 : laneAlign === 'right' ? badgeX - 10 : x + w / 2
    const titleAnchor =
      laneAlign === 'left' ? 'start' : laneAlign === 'right' ? 'end' : 'middle'

    parts.push(
      `<text x="${fmt(titleX)}" y="${fmt(hcy)}" fill="${palette.fg}" font-family="${escapeXml(FONT_FAMILY)}" font-size="12" font-weight="600" text-anchor="${titleAnchor}" dominant-baseline="central">${escapeXml(displayTitle)}</text>`
    )
    parts.push(
      `<rect x="${fmt(badgeX)}" y="${fmt(hcy - badgeH / 2)}" width="${fmt(badgeW)}" height="${fmt(badgeH)}" rx="8.5" ry="8.5" fill="${palette.badgeBg}"/>`
    )
    parts.push(
      `<text x="${fmt(badgeX + badgeW / 2)}" y="${fmt(hcy)}" fill="${palette.fg}" font-family="${escapeXml(FONT_FAMILY)}" font-size="10.5" font-weight="500" text-anchor="middle" dominant-baseline="central">${escapeXml(countText)}</text>`
    )
    // Internal horizontal stage dividers splitting this vertical swimlane into multiple compartments
    const divs = (sg.dividers ?? []).filter((d) => Number.isFinite(d) && d > 0.04 && d < 0.96)
    if (divs.length > 0) {
      const bodyY = y + headerH
      const bodyH = Math.max(1, h - headerH)
      for (const ratio of divs) {
        const dy = bodyY + bodyH * ratio
        parts.push(
          `<line x1="${fmt(x + 1)}" y1="${fmt(dy)}" x2="${fmt(x + w - 1)}" y2="${fmt(dy)}" stroke="${palette.stroke}" stroke-width="1.25" stroke-dasharray="5 4" opacity="0.88"/>`
        )
      }
      if (sg.sectionTitles && sg.sectionTitles.some((t) => Boolean(t?.trim()))) {
        const stops = [0, ...divs, 1]
        for (let i = 0; i < stops.length - 1; i++) {
          const secTitle = (sg.sectionTitles[i] ?? '').trim()
          if (!secTitle) continue
          const sy = bodyY + bodyH * stops[i]
          const label = truncateText(secTitle, Math.max(24, w - 24), 11)
          parts.push(
            `<text x="${fmt(x + w / 2)}" y="${fmt(sy + 14)}" fill="${palette.fg}" font-family="${escapeXml(FONT_FAMILY)}" font-size="11" font-weight="500" opacity="0.72" text-anchor="middle" dominant-baseline="central">${escapeXml(label)}</text>`
          )
        }
      }
    }
  }

  parts.push('</g>')
  return parts.join('')
}

function defaultHandlesForDirection(direction: FlowDirection): {
  sourceHandle: HandleSide
  targetHandle: HandleSide
} {
  if (direction === 'TD') return { sourceHandle: 'bottom', targetHandle: 'top' }
  if (direction === 'BT') return { sourceHandle: 'top', targetHandle: 'bottom' }
  if (direction === 'RL') return { sourceHandle: 'left', targetHandle: 'right' }
  return { sourceHandle: 'right', targetHandle: 'left' }
}

/** Matches FlowchartCanvasEditor.tsx resolveSmartHandles 1:1 (true center-to-center delta). */
function resolveSmartHandles(
  fromPos: RectBox | undefined,
  toPos: RectBox | undefined,
  direction: FlowDirection
): { sourceHandle: HandleSide; targetHandle: HandleSide } {
  if (fromPos && toPos) {
    const dx = toPos.x + toPos.w / 2 - (fromPos.x + fromPos.w / 2)
    const dy = toPos.y + toPos.h / 2 - (fromPos.y + fromPos.h / 2)
    const absX = Math.abs(dx)
    const absY = Math.abs(dy)
    if (absY > absX * 1.15 && absY > 24) {
      return dy >= 0
        ? { sourceHandle: 'bottom', targetHandle: 'top' }
        : { sourceHandle: 'top', targetHandle: 'bottom' }
    }
    if (absX > absY * 1.15 && absX > 24) {
      return dx >= 0
        ? { sourceHandle: 'right', targetHandle: 'left' }
        : { sourceHandle: 'left', targetHandle: 'right' }
    }
  }
  return defaultHandlesForDirection(direction)
}

function handlePoint(rect: RectBox, side: HandleSide): Point2D {
  switch (side) {
    case 'top':
      return { x: rect.x + rect.w / 2, y: rect.y }
    case 'right':
      return { x: rect.x + rect.w, y: rect.y + rect.h / 2 }
    case 'bottom':
      return { x: rect.x + rect.w / 2, y: rect.y + rect.h }
    case 'left':
      return { x: rect.x, y: rect.y + rect.h / 2 }
  }
}

function sideDir(side: HandleSide): Point2D {
  switch (side) {
    case 'top':
      return { x: 0, y: -1 }
    case 'right':
      return { x: 1, y: 0 }
    case 'bottom':
      return { x: 0, y: 1 }
    case 'left':
      return { x: -1, y: 0 }
  }
}

function simplifyOrthogonalPoints(pts: Point2D[]): Point2D[] {
  const deduped: Point2D[] = []
  for (const p of pts) {
    const prev = deduped[deduped.length - 1]
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 0.5) {
      deduped.push(p)
    }
  }
  if (deduped.length <= 2) return deduped
  const out: Point2D[] = [deduped[0]]
  for (let i = 1; i < deduped.length - 1; i++) {
    const a = out[out.length - 1]
    const b = deduped[i]
    const c = deduped[i + 1]
    const sameX = Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - c.x) < 0.5
    const sameY = Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - c.y) < 0.5
    if (sameX || sameY) continue
    out.push(b)
  }
  out.push(deduped[deduped.length - 1])
  return out
}

function buildRoundedPolylinePath(rawPts: Point2D[], borderRadius = 12): {
  d: string
  labelX: number
  labelY: number
  boundsPts: Point2D[]
} {
  const pts = simplifyOrthogonalPoints(rawPts)
  if (pts.length < 2) {
    const p = pts[0] ?? { x: 0, y: 0 }
    return { d: `M ${fmt(p.x)},${fmt(p.y)}`, labelX: p.x, labelY: p.y, boundsPts: pts }
  }

  let d = `M ${fmt(pts[0].x)},${fmt(pts[0].y)}`
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1]
    const cur = pts[i]
    const next = pts[i + 1]
    const dx1 = cur.x - prev.x
    const dy1 = cur.y - prev.y
    const dx2 = next.x - cur.x
    const dy2 = next.y - cur.y
    const len1 = Math.hypot(dx1, dy1)
    const len2 = Math.hypot(dx2, dy2)
    const r = Math.min(borderRadius, len1 / 2, len2 / 2)
    if (r < 0.5) {
      d += ` L ${fmt(cur.x)},${fmt(cur.y)}`
      continue
    }
    const bx = cur.x - (dx1 / len1) * r
    const by = cur.y - (dy1 / len1) * r
    const ax = cur.x + (dx2 / len2) * r
    const ay = cur.y + (dy2 / len2) * r
    d += ` L ${fmt(bx)},${fmt(by)} Q ${fmt(cur.x)},${fmt(cur.y)} ${fmt(ax)},${fmt(ay)}`
  }
  const last = pts[pts.length - 1]
  d += ` L ${fmt(last.x)},${fmt(last.y)}`

  // Place label at the true arc-length midpoint of the polyline
  let totalLen = 0
  const segLens: number[] = []
  for (let i = 0; i < pts.length - 1; i++) {
    const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y)
    segLens.push(len)
    totalLen += len
  }
  let targetDist = totalLen / 2
  let labelX = (pts[0].x + last.x) / 2
  let labelY = (pts[0].y + last.y) / 2
  for (let i = 0; i < segLens.length; i++) {
    if (targetDist <= segLens[i] || i === segLens.length - 1) {
      const ratio = segLens[i] > 0.001 ? targetDist / segLens[i] : 0.5
      labelX = pts[i].x + (pts[i + 1].x - pts[i].x) * ratio
      labelY = pts[i].y + (pts[i + 1].y - pts[i].y) * ratio
      break
    }
    targetDist -= segLens[i]
  }

  return { d, labelX, labelY, boundsPts: pts }
}

function computeEdgeGeometry(
  fromRect: RectBox,
  toRect: RectBox,
  sourceHandle: HandleSide,
  targetHandle: HandleSide,
  curveMode: FlowEdgeCurveMode,
  isSelfLoop: boolean
): { d: string; labelX: number; labelY: number; boundsPts: Point2D[] } {
  if (isSelfLoop) {
    const sx = fromRect.x + fromRect.w
    const sy = fromRect.y + fromRect.h * 0.35
    const tx = fromRect.x + fromRect.w * 0.65
    const ty = fromRect.y
    const loopX = sx + 28
    const loopY = ty - 28
    return buildRoundedPolylinePath(
      [
        { x: sx, y: sy },
        { x: loopX, y: sy },
        { x: loopX, y: loopY },
        { x: tx, y: loopY },
        { x: tx, y: ty }
      ],
      10
    )
  }

  const s = handlePoint(fromRect, sourceHandle)
  const t = handlePoint(toRect, targetHandle)

  if (curveMode === 'straight') {
    return {
      d: `M ${fmt(s.x)},${fmt(s.y)} L ${fmt(t.x)},${fmt(t.y)}`,
      labelX: (s.x + t.x) / 2,
      labelY: (s.y + t.y) / 2,
      boundsPts: [s, t]
    }
  }

  const sDir = sideDir(sourceHandle)
  const tDir = sideDir(targetHandle)

  if (curveMode === 'bezier') {
    const dist = Math.hypot(t.x - s.x, t.y - s.y)
    const offset = Math.max(36, Math.min(180, dist * 0.38))
    const c1: Point2D = { x: s.x + sDir.x * offset, y: s.y + sDir.y * offset }
    const c2: Point2D = { x: t.x + tDir.x * offset, y: t.y + tDir.y * offset }
    // Cubic Bezier midpoint at t = 0.5
    const labelX = 0.125 * s.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * t.x
    const labelY = 0.125 * s.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * t.y
    return {
      d: `M ${fmt(s.x)},${fmt(s.y)} C ${fmt(c1.x)},${fmt(c1.y)} ${fmt(c2.x)},${fmt(c2.y)} ${fmt(t.x)},${fmt(t.y)}`,
      labelX,
      labelY,
      boundsPts: [s, c1, c2, t]
    }
  }

  // Smoothstep rounded orthogonal routing (matching @xyflow/react getSmoothStepPath with borderRadius=12)
  const stepOffset = 22
  const s1: Point2D = { x: s.x + sDir.x * stepOffset, y: s.y + sDir.y * stepOffset }
  const t1: Point2D = { x: t.x + tDir.x * stepOffset, y: t.y + tDir.y * stepOffset }

  const isHorizontalSource = sourceHandle === 'left' || sourceHandle === 'right'
  const isHorizontalTarget = targetHandle === 'left' || targetHandle === 'right'

  if (isHorizontalSource && isHorizontalTarget) {
    if (sourceHandle !== targetHandle) {
      // Opposite horizontal handles (right -> left or left -> right)
      const forward = (t.x - s.x) * sDir.x
      if (forward >= 2) {
        if (Math.abs(t.y - s.y) < 1) {
          return buildRoundedPolylinePath([s, t], 12)
        }
        const midX = (s.x + t.x) / 2
        return buildRoundedPolylinePath([s, { x: midX, y: s.y }, { x: midX, y: t.y }, t], 12)
      }
      // Backward / retry loop: route cleanly around the nodes without crossing bodies
      const verticalOverlap =
        Math.min(fromRect.y + fromRect.h, toRect.y + toRect.h) - Math.max(fromRect.y, toRect.y)
      const detourY =
        verticalOverlap < -28
          ? (Math.max(fromRect.y, toRect.y) + Math.min(fromRect.y + fromRect.h, toRect.y + toRect.h)) / 2
          : Math.max(fromRect.y + fromRect.h, toRect.y + toRect.h) + 28
      return buildRoundedPolylinePath(
        [s, s1, { x: s1.x, y: detourY }, { x: t1.x, y: detourY }, t1, t],
        12
      )
    }
    // Same-side horizontal handles (right -> right or left -> left)
    const railX = sourceHandle === 'right' ? Math.max(s1.x, t1.x) : Math.min(s1.x, t1.x)
    return buildRoundedPolylinePath([s, { x: railX, y: s.y }, { x: railX, y: t.y }, t], 12)
  }

  if (!isHorizontalSource && !isHorizontalTarget) {
    if (sourceHandle !== targetHandle) {
      // Opposite vertical handles (bottom -> top or top -> bottom)
      const forward = (t.y - s.y) * sDir.y
      if (forward >= 2) {
        if (Math.abs(t.x - s.x) < 1) {
          return buildRoundedPolylinePath([s, t], 12)
        }
        const midY = (s.y + t.y) / 2
        return buildRoundedPolylinePath([s, { x: s.x, y: midY }, { x: t.x, y: midY }, t], 12)
      }
      const horizOverlap =
        Math.min(fromRect.x + fromRect.w, toRect.x + toRect.w) - Math.max(fromRect.x, toRect.x)
      const detourX =
        horizOverlap < -28
          ? (Math.max(fromRect.x, toRect.x) + Math.min(fromRect.x + fromRect.w, toRect.x + toRect.w)) / 2
          : Math.max(fromRect.x + fromRect.w, toRect.x + toRect.w) + 28
      return buildRoundedPolylinePath(
        [s, s1, { x: detourX, y: s1.y }, { x: detourX, y: t1.y }, t1, t],
        12
      )
    }
    const railY = sourceHandle === 'bottom' ? Math.max(s1.y, t1.y) : Math.min(s1.y, t1.y)
    return buildRoundedPolylinePath([s, { x: s.x, y: railY }, { x: t.x, y: railY }, t], 12)
  }

  // Perpendicular handles (horizontal -> vertical or vertical -> horizontal)
  if (isHorizontalSource && !isHorizontalTarget) {
    const corner: Point2D = { x: t.x, y: s.y }
    if ((corner.x - s.x) * sDir.x >= 10 && (corner.y - t.y) * tDir.y >= 10) {
      return buildRoundedPolylinePath([s, corner, t], 12)
    }
    return buildRoundedPolylinePath([s, s1, { x: s1.x, y: t1.y }, t1, t], 12)
  } else {
    const corner: Point2D = { x: s.x, y: t.y }
    if ((corner.y - s.y) * sDir.y >= 10 && (corner.x - t.x) * tDir.x >= 10) {
      return buildRoundedPolylinePath([s, corner, t], 12)
    }
    return buildRoundedPolylinePath([s, s1, { x: t1.x, y: s1.y }, t1, t], 12)
  }
}

function sortSubgraphsOuterFirst(subgraphs: readonly FlowSubgraph[]): FlowSubgraph[] {
  const depthMap = new Map<string, number>()
  const byId = new Map(subgraphs.map((s) => [s.id, s]))
  const getDepth = (sg: FlowSubgraph, seen = new Set<string>()): number => {
    if (depthMap.has(sg.id)) return depthMap.get(sg.id)!
    if (!sg.parentId || !byId.has(sg.parentId) || seen.has(sg.id)) {
      depthMap.set(sg.id, 0)
      return 0
    }
    seen.add(sg.id)
    const d = getDepth(byId.get(sg.parentId)!, seen) + 1
    depthMap.set(sg.id, d)
    return d
  }
  return [...subgraphs].sort((a, b) => getDepth(a) - getDepth(b))
}

export function renderFlowchartCanvasSvg(
  graph: FlowGraph,
  isDark: boolean,
  scopeId = 'mv-wf-svg'
): string {
  const safeScope = scopeId.replace(/[^A-Za-z0-9_-]/g, '') || 'mv-wf-svg'
  const shadowId = `${safeScope}-shadow`
  const arrowId = `${safeScope}-arrow`

  const subgraphs = graph.subgraphs ?? []
  const missingAnyPos =
    graph.nodes.some((n) => !graph.positions?.[n.id]) ||
    subgraphs.some((sg) => !graph.positions?.[sg.id]?.w)
  const autoLayout = missingAnyPos ? computeAutoFlowLayout(graph) : null

  const resolvedPosRecord: Record<string, FlowNodePosition> = {}
  const nodeRectMap = new Map<string, RectBox>()
  const endpointRectMap = new Map<string, RectBox>()

  for (const node of graph.nodes) {
    const p = graph.positions?.[node.id] ?? autoLayout?.[node.id] ?? { x: 64, y: 64 }
    const visualShape = getFlowVisualShapeKey(node)
    const def = getFlowShapeDefaultDimensions(visualShape)
    const rect: RectBox = {
      x: p.x,
      y: p.y,
      w: p.w ?? def.w,
      h: p.h ?? def.h
    }
    resolvedPosRecord[node.id] = rect
    nodeRectMap.set(node.id, rect)
    endpointRectMap.set(node.id, rect)
  }

  const sgCountMap = new Map<string, number>()
  for (const n of graph.nodes) {
    if (n.subgraphId) sgCountMap.set(n.subgraphId, (sgCountMap.get(n.subgraphId) ?? 0) + 1)
  }

  const laneRectMap = new Map<string, RectBox>()
  for (const sg of subgraphs) {
    const saved = graph.positions?.[sg.id] ?? autoLayout?.[sg.id]
    const rect: RectBox =
      saved && saved.w && saved.h
        ? { x: saved.x, y: saved.y, w: saved.w, h: saved.h }
        : computeSubgraphEnclosingBounds(sg, graph.nodes, resolvedPosRecord)
    laneRectMap.set(sg.id, rect)
    if (!endpointRectMap.has(sg.id)) endpointRectMap.set(sg.id, rect)
  }

  // Track tight visual bounding box across lanes, nodes, routed edges, and edge pills
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const includeRect = (r: RectBox) => {
    minX = Math.min(minX, r.x)
    minY = Math.min(minY, r.y)
    maxX = Math.max(maxX, r.x + r.w)
    maxY = Math.max(maxY, r.y + r.h)
  }
  const includePoint = (p: Point2D, pad = 10) => {
    minX = Math.min(minX, p.x - pad)
    minY = Math.min(minY, p.y - pad)
    maxX = Math.max(maxX, p.x + pad)
    maxY = Math.max(maxY, p.y + pad)
  }

  // 1. Render swimlanes (outer-to-inner)
  const laneParts: string[] = []
  for (const sg of sortSubgraphsOuterFirst(subgraphs)) {
    const rect = laneRectMap.get(sg.id)!
    includeRect(rect)
    laneParts.push(renderSwimlaneSvg(sg, rect, sgCountMap.get(sg.id) ?? 0, isDark))
  }

  // 2. Render edges & collect edge pills
  const curveMode: FlowEdgeCurveMode = graph.curveMode ?? 'smoothstep'
  const edgeStrokeColor = isDark ? '#788496' : '#94a3b8'
  const flowAccentColor = isDark ? '#60a5fa' : '#3b82f6'
  const pillFill = isDark ? '#1c1e22' : '#ffffff'
  const pillStroke = isDark ? '#3a4252' : '#e2e8f0'
  const pillTextColor = isDark ? '#cbd5e1' : '#475569'

  const edgeParts: string[] = []
  const pillParts: string[] = []

  // Detect parallel / bidirectional edge pairs so opposite edges never overlap labels identically
  const pairGroups = new Map<string, number[]>()
  graph.edges.forEach((edge, idx) => {
    if (edge.from === edge.to) return
    const key = edge.from < edge.to ? `${edge.from}\0${edge.to}` : `${edge.to}\0${edge.from}`
    const arr = pairGroups.get(key)
    if (arr) arr.push(idx)
    else pairGroups.set(key, [idx])
  })

  for (let edgeIdx = 0; edgeIdx < graph.edges.length; edgeIdx++) {
    const edge = graph.edges[edgeIdx]
    const fromRect = endpointRectMap.get(edge.from)
    const toRect = endpointRectMap.get(edge.to)
    if (!fromRect || !toRect) continue

    const isSelfLoop = edge.from === edge.to
    const pairKey = edge.from < edge.to ? `${edge.from}\0${edge.to}` : `${edge.to}\0${edge.from}`
    const siblings = !isSelfLoop ? pairGroups.get(pairKey) ?? [edgeIdx] : [edgeIdx]
    const pairRank = siblings.indexOf(edgeIdx)
    const pairCount = siblings.length
    const handles = resolveSmartHandles(fromRect, toRect, graph.direction)
    let geom = computeEdgeGeometry(
      fromRect,
      toRect,
      handles.sourceHandle,
      handles.targetHandle,
      curveMode,
      isSelfLoop
    )
    if (pairCount > 1 && pairRank >= 0) {
      const shift = (pairRank - (pairCount - 1) / 2) * 26
      const horizontal =
        handles.sourceHandle === 'left' || handles.sourceHandle === 'right'
      geom = {
        ...geom,
        labelX: horizontal ? geom.labelX : geom.labelX + shift,
        labelY: horizontal ? geom.labelY + shift : geom.labelY
      }
    }
    for (const bp of geom.boundsPts) includePoint(bp, 12)

    const edgeStyle = getFlowEdgeStyle(edge)
    const arrow: FlowEdgeArrow = edge.arrow ?? 'arrow'
    const strokeWidth = edgeStyle === 'thick' ? 2.6 : 1.75
    const dashAttr = edgeStyle === 'dashed' ? ' stroke-dasharray="6 4"' : ''
    const markerEnd = arrow === 'arrow' || arrow === 'bi' ? ` marker-end="url(#${arrowId})"` : ''
    const markerStart = arrow === 'bi' ? ` marker-start="url(#${arrowId})"` : ''

    edgeParts.push(
      `<path d="${geom.d}" fill="none" stroke="${edgeStrokeColor}" stroke-width="${fmt(strokeWidth)}" stroke-linecap="round" stroke-linejoin="round"${dashAttr}${markerStart}${markerEnd} class="mv-wf-svg-edge-base"/>`
    )

    if (arrow !== 'open') {
      const flowSw = edgeStyle === 'thick' ? 2.8 : 2
      const flowDash = edgeStyle === 'thick' ? '7 17' : edgeStyle === 'dashed' ? '4 20' : '5 19'
      edgeParts.push(
        `<path d="${geom.d}" fill="none" stroke="${flowAccentColor}" stroke-opacity="0.78" stroke-width="${fmt(flowSw)}" stroke-linecap="round" stroke-dasharray="${flowDash}" class="mv-wf-svg-edge-flow"/>`
      )
      if (arrow === 'bi') {
        edgeParts.push(
          `<path d="${geom.d}" fill="none" stroke="${flowAccentColor}" stroke-opacity="0.48" stroke-width="${fmt(flowSw)}" stroke-linecap="round" stroke-dasharray="4 20" class="mv-wf-svg-edge-flow mv-wf-svg-edge-flow-rev"/>`
        )
      }
    }

    const labelText = edge.label.trim()
    if (labelText) {
      const lines = labelText.split(/\r?\n/).filter((l) => l.length > 0)
      const fontSize = 11.5
      const lineH = 15
      const maxLineW = Math.max(...lines.map((l) => estimateTextWidth(l, fontSize)), 16)
      const pillW = Math.ceil(maxLineW + 16)
      const pillH = Math.max(22, lines.length * lineH + 6)
      const px = geom.labelX - pillW / 2
      const py = geom.labelY - pillH / 2
      includeRect({ x: px, y: py, w: pillW, h: pillH })

      const pillLines: string[] = [
        `<rect x="${fmt(px)}" y="${fmt(py)}" width="${fmt(pillW)}" height="${fmt(pillH)}" rx="${fmt(pillH / 2)}" ry="${fmt(pillH / 2)}" fill="${pillFill}" stroke="${pillStroke}" stroke-width="1"/>`
      ]
      const startY = geom.labelY - ((lines.length - 1) * lineH) / 2
      lines.forEach((line, idx) => {
        pillLines.push(
          `<text x="${fmt(geom.labelX)}" y="${fmt(startY + idx * lineH)}" fill="${pillTextColor}" font-family="${escapeXml(FONT_FAMILY)}" font-size="${fontSize}" font-weight="500" text-anchor="middle" dominant-baseline="central">${escapeXml(line)}</text>`
        )
      })
      pillParts.push(`<g class="mv-wf-svg-edge-label">${pillLines.join('')}</g>`)
    }
  }

  // 3. Render nodes
  const nodeParts: string[] = []
  const nodeFontSize = 13
  const nodeLineH = 18

  for (const node of graph.nodes) {
    const rect = nodeRectMap.get(node.id)!
    includeRect(rect)
    const visualShape = getFlowVisualShapeKey(node)
    const style = parseNodeCustomStyle(node, isDark)
    const shapeMarkup = renderNodeShapeSvg(visualShape, rect, style, shadowId)
    const safeBox = getSafeTextBox(visualShape, rect)
    const lines = wrapTextLines(node.label || node.id, safeBox.maxW, nodeFontSize)
    const startY = safeBox.cy - ((lines.length - 1) * nodeLineH) / 2
    const align = node.textAlign ?? 'center'
    const textX =
      align === 'left'
        ? safeBox.cx - safeBox.maxW / 2
        : align === 'right'
          ? safeBox.cx + safeBox.maxW / 2
          : safeBox.cx
    const textAnchor = align === 'left' ? 'start' : align === 'right' ? 'end' : 'middle'
    const tspans = lines
      .map(
        (line, idx) =>
          `<tspan x="${fmt(textX)}" y="${fmt(startY + idx * nodeLineH)}">${escapeXml(line)}</tspan>`
      )
      .join('')
    const textMarkup = `<text fill="${escapeXml(style.text)}" font-family="${escapeXml(FONT_FAMILY)}" font-size="${nodeFontSize}" font-weight="500" text-anchor="${textAnchor}" dominant-baseline="central">${tspans}</text>`
    nodeParts.push(`<g class="mv-wf-svg-node" data-node-id="${escapeXml(node.id)}">${shapeMarkup}${textMarkup}</g>`)
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    minX = 0
    minY = 0
    maxX = 320
    maxY = 160
  }

  const pad = 24
  const vbX = Math.floor(minX - pad)
  const vbY = Math.floor(minY - pad)
  const vbW = Math.max(120, Math.ceil(maxX - minX + pad * 2))
  const vbH = Math.max(80, Math.ceil(maxY - minY + pad * 2))

  const shadowOpacity = isDark ? '0.24' : '0.07'

  return [
    `<svg id="${safeScope}" xmlns="http://www.w3.org/2000/svg" width="${vbW}" height="${vbH}" viewBox="${vbX} ${vbY} ${vbW} ${vbH}" data-mv-renderer="flowchart-wysiwyg" role="img" aria-label="流程图">`,
    '<defs>',
    `<filter id="${shadowId}" x="-12%" y="-12%" width="124%" height="132%"><feDropShadow dx="0" dy="2" stdDeviation="2.5" flood-color="#0f172a" flood-opacity="${shadowOpacity}"/></filter>`,
    `<marker id="${arrowId}" viewBox="0 0 10 10" refX="8.8" refY="5" markerWidth="9.5" markerHeight="9.5" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M 0.5 1.2 L 9.5 5 L 0.5 8.8 Z" fill="${edgeStrokeColor}"/></marker>`,
    '</defs>',
    '<style>.mv-wf-svg-edge-flow{display:none;pointer-events:none;}</style>',
    `<g class="mv-wf-svg-lanes">${laneParts.join('')}</g>`,
    `<g class="mv-wf-svg-edges">${edgeParts.join('')}</g>`,
    `<g class="mv-wf-svg-nodes">${nodeParts.join('')}</g>`,
    `<g class="mv-wf-svg-labels">${pillParts.join('')}</g>`,
    '</svg>'
  ].join('')
}
