/**
 * Shared Mermaid SVG inspection, ID scoping, XHTML-safe rasterization, PNG download,
 * and clipboard image copy utilities.
 *
 * Handles Mermaid v12 `<foreignObject>` HTML labels that contain HTML5 void tags (`<br>`)
 * by normalizing through an HTML5 parser + XMLSerializer (producing valid XHTML `<br/>`)
 * and loading `<foreignObject>` SVGs via `data:image/svg+xml` so Chromium never taints the
 * `<canvas>`, with automatic `htmlLabels: false` pure-SVG fallback if rasterization ever fails.
 */

import {
  extractMermaidCodeBlocks,
  inferMermaidDiagramLabel,
  normalizeMermaidBlockKey
} from '@shared/mermaidExportMap'
import { renderMermaidSvg } from './mermaidRenderer'

export interface MermaidSvgDimensions {
  width: number
  height: number
}

export interface MermaidExportInput {
  rawSvg: string
  code?: string
  isDark?: boolean
  scale?: number
  transparent?: boolean
  fileName?: string
}

const DEFAULT_WIDTH = 720
const DEFAULT_HEIGHT = 360
const MAX_CANVAS_EDGE = 4096
const MAX_CANVAS_PIXELS = 16_000_000
const XHTML_VOID_TAG_RE = /<(br|hr|img|input|meta|link|col|area|base|embed|param|source|track|wbr)(\s[^<>]*?)?>/gi

export function hasSvgForeignObject(rawSvg: string): boolean {
  return /<foreignObject\b/i.test(rawSvg)
}

export function parseMermaidSvgDimensions(rawSvg: string): MermaidSvgDimensions {
  if (!rawSvg) return { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT }
  const viewBoxMatch = /\bviewBox\s*=\s*["']([^"']+)["']/i.exec(rawSvg)
  if (viewBoxMatch) {
    const parts = viewBoxMatch[1].trim().split(/[\s,]+/).map(Number)
    if (
      parts.length === 4 &&
      Number.isFinite(parts[2]) &&
      parts[2] > 0 &&
      Number.isFinite(parts[3]) &&
      parts[3] > 0
    ) {
      return { width: parts[2], height: parts[3] }
    }
  }
  const widthMatch = /<svg\b[^>]*\bwidth\s*=\s*["']([0-9.]+)(?:px)?["']/i.exec(rawSvg)
  const heightMatch = /<svg\b[^>]*\bheight\s*=\s*["']([0-9.]+)(?:px)?["']/i.exec(rawSvg)
  const w = widthMatch ? parseFloat(widthMatch[1]) : 0
  const h = heightMatch ? parseFloat(heightMatch[1]) : 0
  if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0) {
    return { width: w, height: h }
  }
  return { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Rewrites all DOM `id` attributes and their internal references (`url(#...)`, `href="#..."`,
 * `aria-labelledby`, and `<style>` `#id` selectors) with a unique suffix so rendering the same
 * Mermaid SVG simultaneously in an editor card and a lightbox never collides in the DOM.
 */
export function scopeMermaidSvgIds(rawSvg: string, suffix: string): string {
  if (!rawSvg || !suffix) return rawSvg
  const cleanSuffix = suffix.replace(/[^A-Za-z0-9_-]/g, '')
  if (!cleanSuffix) return rawSvg

  const idSet = new Set<string>()
  const idAttrRe = /\bid\s*=\s*(?:"([^"]+)"|'([^']+)')/g
  let match: RegExpExecArray | null
  while ((match = idAttrRe.exec(rawSvg)) !== null) {
    const id = (match[1] ?? match[2] ?? '').trim()
    if (id) idSet.add(id)
  }
  if (idSet.size === 0) return rawSvg

  // Sort longest IDs first so prefix IDs (e.g. `mv-mermaid-1`) never clobber longer IDs (`mv-mermaid-1_pointEnd`)
  const ids = Array.from(idSet).sort((a, b) => b.length - a.length)
  const idMap = new Map<string, string>()
  for (const id of ids) {
    idMap.set(id, `${id}-${cleanSuffix}`)
  }

  const altPattern = ids.map(escapeRegExp).join('|')

  // 1. Rewrite `id="..."` / `id='...'`
  let scoped = rawSvg.replace(
    new RegExp(`(\\bid\\s*=\\s*)(["'])(${altPattern})\\2`, 'g'),
    (_full, prefix: string, quote: string, id: string) => `${prefix}${quote}${idMap.get(id) ?? id}${quote}`
  )

  // 2. Rewrite `url(#id)` / `url('#id')` / `url("#id")`
  scoped = scoped.replace(
    new RegExp(`(url\\(\\s*["']?#)(${altPattern})(["']?\\s*\\))`, 'g'),
    (_full, prefix: string, id: string, tail: string) => `${prefix}${idMap.get(id) ?? id}${tail}`
  )

  // 3. Rewrite `href="#id"` / `xlink:href="#id"`
  scoped = scoped.replace(
    new RegExp(`((?:xlink:)?href\\s*=\\s*["']#)(${altPattern})(["'])`, 'g'),
    (_full, prefix: string, id: string, quote: string) => `${prefix}${idMap.get(id) ?? id}${quote}`
  )

  // 4. Rewrite `aria-labelledby="..."` space-separated ID tokens
  scoped = scoped.replace(
    /(\baria-labelledby\s*=\s*)(["'])([^"']+)\2/g,
    (_full, prefix: string, quote: string, value: string) => {
      const next = value
        .split(/\s+/)
        .map((tok) => idMap.get(tok) ?? tok)
        .join(' ')
      return `${prefix}${quote}${next}${quote}`
    }
  )

  // 5. Rewrite `#id` selectors inside `<style>...</style>` blocks
  const styleIdRe = new RegExp(`#(${altPattern})(?![A-Za-z0-9_-])`, 'g')
  scoped = scoped.replace(
    /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi,
    (_full, open: string, css: string, close: string) =>
      `${open}${css.replace(styleIdRe, (_m, id: string) => `#${idMap.get(id) ?? id}`)}${close}`
  )

  return scoped
}

/**
 * Self-closes HTML5 void elements (`<br>`, `<hr>`, etc.) that Mermaid v12 emits inside
 * `<foreignObject>` so strict XML parsers (`image/svg+xml`) never fail on `p != br`.
 */
export function repairXhtmlVoidTagsInSvg(rawSvg: string): string {
  if (!hasSvgForeignObject(rawSvg)) return rawSvg
  return rawSvg.replace(
    /(<foreignObject\b[^>]*>)([\s\S]*?)(<\/foreignObject>)/gi,
    (_full, open: string, inner: string, close: string) => {
      const repaired = inner.replace(
        XHTML_VOID_TAG_RE,
        (tagMatch: string, tagName: string, attrs = '') => {
          if (/\/\s*>$/.test(tagMatch)) return tagMatch
          return `<${tagName.toLowerCase()}${attrs}/>`
        }
      )
      return `${open}${repaired}${close}`
    }
  )
}

function parseSvgElement(rawSvg: string): SVGSVGElement {
  const parser = new DOMParser()

  // 1. Try strict XML parsing first (preserves exact XML namespaces & case when already well-formed)
  const xmlDoc = parser.parseFromString(rawSvg, 'image/svg+xml')
  if (!xmlDoc.querySelector('parsererror') && xmlDoc.documentElement?.tagName.toLowerCase() === 'svg') {
    return xmlDoc.documentElement as unknown as SVGSVGElement
  }

  // 2. Repair unclosed HTML5 void tags inside <foreignObject> and retry strict XML parsing
  const repaired = repairXhtmlVoidTagsInSvg(rawSvg)
  if (repaired !== rawSvg) {
    const repairedDoc = parser.parseFromString(repaired, 'image/svg+xml')
    if (
      !repairedDoc.querySelector('parsererror') &&
      repairedDoc.documentElement?.tagName.toLowerCase() === 'svg'
    ) {
      return repairedDoc.documentElement as unknown as SVGSVGElement
    }
  }

  // 3. Fall back to the browser's HTML5 foreign-content parser (handles arbitrary HTML inside <foreignObject>
  // while preserving SVG camelCase in Chromium/Blink) and serialize back via XMLSerializer
  if (typeof document !== 'undefined') {
    const host = document.createElement('div')
    host.innerHTML = rawSvg
    const svgEl = host.querySelector('svg')
    if (svgEl) {
      return svgEl as unknown as SVGSVGElement
    }
  }

  throw new Error('SVG 解析失败')
}

export function normalizeMermaidSvgForRaster(rawSvg: string): {
  svg: string
  width: number
  height: number
} {
  const el = parseSvgElement(rawSvg)
  if (!el.getAttribute('xmlns')) {
    el.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  }
  if (!el.getAttribute('xmlns:xlink')) {
    el.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink')
  }
  const vb = el.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number)
  const vbW = vb && vb.length === 4 && Number.isFinite(vb[2]) && vb[2] > 0 ? vb[2] : 0
  const vbH = vb && vb.length === 4 && Number.isFinite(vb[3]) && vb[3] > 0 ? vb[3] : 0
  const attrW = parseFloat(el.getAttribute('width') ?? '')
  const attrH = parseFloat(el.getAttribute('height') ?? '')
  const width = vbW || (Number.isFinite(attrW) && attrW > 0 ? attrW : DEFAULT_WIDTH)
  const height = vbH || (Number.isFinite(attrH) && attrH > 0 ? attrH : DEFAULT_HEIGHT)
  el.setAttribute('width', String(Math.ceil(width)))
  el.setAttribute('height', String(Math.ceil(height)))
  // Remove responsive width/max-width inline constraints so canvas renders at full natural vector size
  const styleAttr = el.getAttribute('style')
  if (styleAttr) {
    const cleaned = styleAttr
      .replace(/\bmax-width\s*:[^;]+;?/gi, '')
      .replace(/\bwidth\s*:[^;]+;?/gi, '')
      .trim()
    if (cleaned) el.setAttribute('style', cleaned)
    else el.removeAttribute('style')
  }
  // Ensure standalone rasterization never clips <foreignObject> HTML labels or adds default <p> margins
  if (hasSvgForeignObject(rawSvg) && el.ownerDocument) {
    const exportStyle = el.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'style')
    exportStyle.textContent = 'foreignObject{overflow:visible;}foreignObject p,foreignObject div{margin:0;}'
    el.insertBefore(exportStyle, el.firstChild)
  }
  return {
    svg: new XMLSerializer().serializeToString(el),
    width: Math.ceil(width),
    height: Math.ceil(height)
  }
}

function resolveRasterBackground(isDark: boolean): string {
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const appIsDark = document.documentElement.classList.contains('dark')
    if (appIsDark === isDark) {
      const token = getComputedStyle(document.documentElement)
        .getPropertyValue('--mv-bg-window')
        .trim()
      if (token) return token
    }
  }
  return isDark ? '#1c1e22' : '#ffffff'
}

function computeSafeRasterScale(totalWidth: number, totalHeight: number, requestedScale: number): number {
  const maxEdge = Math.max(totalWidth, totalHeight, 1)
  const edgeLimit = MAX_CANVAS_EDGE / maxEdge
  const areaLimit = Math.sqrt(MAX_CANVAS_PIXELS / Math.max(totalWidth * totalHeight, 1))
  return Math.max(0.5, Math.min(requestedScale, edgeLimit, areaLimit))
}

function loadImageSrc(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new window.Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('SVG 渲染为图片失败'))
    img.src = src
  })
}

async function loadSvgIntoImage(
  serializedSvg: string
): Promise<{ image: HTMLImageElement; revoke: () => void }> {
  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serializedSvg)}`

  // IMPORTANT: In Chromium/Electron, drawing an SVG with `<foreignObject>` loaded via a `blob:`
  // URL taints the `<canvas>` (`SecurityError`), whereas loading the exact same XHTML SVG via
  // `data:image/svg+xml` renders cleanly WITHOUT tainting the canvas!
  if (hasSvgForeignObject(serializedSvg)) {
    const img = await loadImageSrc(dataUrl)
    return { image: img, revoke: () => undefined }
  }

  const blobUrl = URL.createObjectURL(
    new Blob([serializedSvg], { type: 'image/svg+xml;charset=utf-8' })
  )
  try {
    const img = await loadImageSrc(blobUrl)
    return { image: img, revoke: () => URL.revokeObjectURL(blobUrl) }
  } catch {
    URL.revokeObjectURL(blobUrl)
    const fallbackImg = await loadImageSrc(dataUrl)
    return { image: fallbackImg, revoke: () => undefined }
  }
}

async function rasterizeSvgString(
  rawSvg: string,
  options: { isDark: boolean; scale: number; transparent: boolean }
): Promise<{ blob: Blob; dataUrl: string }> {
  const normalized = normalizeMermaidSvgForRaster(rawSvg)
  const pad = 24
  const totalW = normalized.width + pad * 2
  const totalH = normalized.height + pad * 2
  const effectiveScale = computeSafeRasterScale(totalW, totalH, options.scale)

  const { image, revoke } = await loadSvgIntoImage(normalized.svg)
  const canvas = document.createElement('canvas')
  try {
    canvas.width = Math.max(1, Math.round(totalW * effectiveScale))
    canvas.height = Math.max(1, Math.round(totalH * effectiveScale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('无法创建画布上下文')
    if (!options.transparent) {
      ctx.fillStyle = resolveRasterBackground(options.isDark)
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
    ctx.scale(effectiveScale, effectiveScale)
    ctx.drawImage(image, pad, pad, normalized.width, normalized.height)
    const dataUrl = canvas.toDataURL('image/png')
    if (!dataUrl || !dataUrl.startsWith('data:image/png;base64,')) {
      throw new Error('无法生成 PNG 图片')
    }
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob || blob.size === 0) throw new Error('无法生成 PNG 图片')
    return { blob, dataUrl }
  } finally {
    revoke()
    canvas.width = 0
    canvas.height = 0
  }
}

export async function renderMermaidDiagramToPng(
  input: MermaidExportInput
): Promise<{ blob: Blob; dataUrl: string }> {
  const isDark =
    input.isDark ??
    (typeof document !== 'undefined' && document.documentElement.classList.contains('dark'))
  const scale = input.scale ?? 2
  const transparent = input.transparent ?? false

  // 1. Primary path: rasterize the exact displayed SVG (normalized to valid XHTML & loaded via
  // data URI for `<foreignObject>`) so the exported PNG matches on-screen typography 1:1.
  let primaryError: unknown = null
  try {
    return await rasterizeSvgString(input.rawSvg, { isDark, scale, transparent })
  } catch (err) {
    primaryError = err
  }

  // 2. Fallback path: re-render with pure native SVG `<text>` (`htmlLabels: false`) if the
  // displayed `<foreignObject>` SVG fails or taints on any engine.
  if (input.code?.trim() && hasSvgForeignObject(input.rawSvg)) {
    try {
      const pureSvg = await renderMermaidSvg(input.code, isDark, undefined, { htmlLabels: false })
      if (pureSvg.svg) {
        return await rasterizeSvgString(pureSvg.svg, { isDark, scale, transparent })
      }
    } catch (err) {
      primaryError = err
    }
  }

  throw primaryError instanceof Error ? primaryError : new Error('导出 PNG 失败')
}

export async function copyMermaidDiagramAsPng(
  input: MermaidExportInput
): Promise<{ ok: boolean; error?: string }> {
  let png: { blob: Blob; dataUrl: string }
  try {
    png = await renderMermaidDiagramToPng(input)
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : '图表转图片失败'
    }
  }

  let ipcError = ''
  // 1. Primary path: Electron main-process clipboard (works in main editor & standalone windows,
  // write-locked with ClipboardHistoryService, retried on Win32 OpenClipboard contention).
  if (typeof window !== 'undefined' && typeof window.api?.writeClipboardImage === 'function') {
    try {
      const ok = await window.api.writeClipboardImage(png.dataUrl)
      if (ok) return { ok: true }
      ipcError = '写入系统剪贴板失败'
    } catch (err) {
      ipcError = err instanceof Error ? err.message : String(err)
    }
  }

  // 2. Fallback: Web Clipboard API in renderer
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.clipboard?.write === 'function' &&
    typeof ClipboardItem !== 'undefined'
  ) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png.blob })])
      return { ok: true }
    } catch {
      // fall through
    }
  }

  return { ok: false, error: ipcError || '写入系统剪贴板失败' }
}

export async function downloadMermaidDiagramPng(
  input: MermaidExportInput
): Promise<{ ok: boolean; error?: string }> {
  try {
    const png = await renderMermaidDiagramToPng(input)
    const safeName =
      (input.fileName || `markvault-flowchart-${Date.now()}`)
        .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '-')
        .replace(/\s+/g, '-')
        .slice(0, 64)
        .replace(/^-+|-+$/g, '') || 'markvault-flowchart'
    const url = URL.createObjectURL(png.blob)
    const a = document.createElement('a')
    a.href = url
    a.download = safeName.endsWith('.png') ? safeName : `${safeName}.png`
    document.body.appendChild(a)
    a.click()
    a.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    return { ok: true }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : '导出 PNG 失败'
    }
  }
}

/**
 * Renders every unique ```mermaid block in a Markdown note to a high-DPI (2x Retina)
 * light-background PNG data URL, keyed by `normalizeMermaidBlockKey(code)`.
 * Uses the 1:1 WYSIWYG pure-SVG renderer for canvas flowcharts/swimlanes and Mermaid v12
 * for sequence/gantt/ER/pie/class/state/mindmap diagrams.
 */
export async function renderNoteMermaidImagesToPngMap(
  markdown: string,
  options?: { scale?: number }
): Promise<Record<string, string>> {
  const blocks = extractMermaidCodeBlocks(markdown)
  if (blocks.length === 0) return {}

  const scale = options?.scale ?? 2
  const out: Record<string, string> = {}
  for (const block of blocks) {
    try {
      const rendered = await renderMermaidSvg(block.code, false)
      if (!rendered.svg) continue
      const png = await renderMermaidDiagramToPng({
        rawSvg: rendered.svg,
        code: block.code,
        isDark: false,
        scale,
        transparent: false
      })
      if (png.dataUrl.startsWith('data:image/png;base64,')) {
        out[block.key] = png.dataUrl
      }
    } catch {
      // Skip malformed diagrams cleanly so remaining diagrams and export still succeed.
    }
  }
  return out
}

/**
 * Replaces `<div class="mermaid-block" ... data-mermaid="...">...</div>` placeholders in
 * rendered preview HTML with inline PNG `<img>` elements (for WeChat/Feishu/Word rich copy).
 */
export function replaceMermaidBlocksInHtmlWithPngs(
  html: string,
  pngMap: Readonly<Record<string, string>>
): string {
  if (!html || Object.keys(pngMap).length === 0) return html
  return html.replace(
    /<div\b[^>]*class="[^"]*\bmermaid-block\b[^"]*"[^>]*\bdata-mermaid="([^"]+)"[^>]*>[\s\S]*?<\/div>\s*<\/div>|<div\b[^>]*class="[^"]*\bmermaid-block\b[^"]*"[^>]*\bdata-mermaid="([^"]+)"[^>]*>[\s\S]*?<\/div>/gi,
    (match, enc1?: string, enc2?: string) => {
      const encoded = enc1 ?? enc2 ?? ''
      if (!encoded) return match
      let decoded = ''
      try {
        decoded = decodeURIComponent(encoded)
      } catch {
        return match
      }
      const key = normalizeMermaidBlockKey(decoded)
      const dataUrl = pngMap[key]
      if (!dataUrl) return match
      const alt = inferMermaidDiagramLabel(decoded).replace(/"/g, '&quot;')
      return `<p><img src="${dataUrl}" alt="${alt}" /></p>`
    }
  )
}
