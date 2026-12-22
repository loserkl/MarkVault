/**
 * Shared Mermaid SVG inspection, rasterization, PNG download, and clipboard image copy utilities.
 * Handles Mermaid v12 `<foreignObject>` HTML labels by re-rendering with `htmlLabels: false` before
 * rasterizing to canvas so exported PNGs never taint the canvas or drop text labels.
 */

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

export function hasSvgForeignObject(rawSvg: string): boolean {
  return /<foreignObject\b/i.test(rawSvg)
}

export function parseMermaidSvgDimensions(rawSvg: string): MermaidSvgDimensions {
  if (!rawSvg) return { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT }
  const viewBoxMatch = /\bviewBox\s*=\s*["']([^"']+)["']/i.exec(rawSvg)
  if (viewBoxMatch) {
    const parts = viewBoxMatch[1].trim().split(/[\s,]+/).map(Number)
    if (parts.length === 4 && Number.isFinite(parts[2]) && parts[2] > 0 && Number.isFinite(parts[3]) && parts[3] > 0) {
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

export function normalizeMermaidSvgForRaster(rawSvg: string): {
  svg: string
  width: number
  height: number
} {
  const doc = new DOMParser().parseFromString(rawSvg, 'image/svg+xml')
  const el = doc.documentElement
  const parseError = doc.querySelector('parsererror')
  if (parseError || el.tagName.toLowerCase() !== 'svg') {
    throw new Error('SVG 解析失败')
  }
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
  return {
    svg: new XMLSerializer().serializeToString(el),
    width: Math.ceil(width),
    height: Math.ceil(height)
  }
}

function resolveRasterBackground(isDark: boolean): string {
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const token = getComputedStyle(document.documentElement)
      .getPropertyValue('--mv-bg-window')
      .trim()
    if (token) return token
  }
  return isDark ? '#1c1e22' : '#ffffff'
}

function computeSafeRasterScale(totalWidth: number, totalHeight: number, requestedScale: number): number {
  const maxEdge = Math.max(totalWidth, totalHeight, 1)
  const edgeLimit = MAX_CANVAS_EDGE / maxEdge
  const areaLimit = Math.sqrt(MAX_CANVAS_PIXELS / Math.max(totalWidth * totalHeight, 1))
  return Math.max(0.5, Math.min(requestedScale, edgeLimit, areaLimit))
}

async function loadSvgIntoImage(serializedSvg: string): Promise<{ image: HTMLImageElement; revoke: () => void }> {
  const blobUrl = URL.createObjectURL(new Blob([serializedSvg], { type: 'image/svg+xml;charset=utf-8' }))
  const img = new window.Image()
  img.crossOrigin = 'anonymous'
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('SVG 渲染为图片失败'))
      img.src = blobUrl
    })
    return { image: img, revoke: () => URL.revokeObjectURL(blobUrl) }
  } catch {
    URL.revokeObjectURL(blobUrl)
    // Fallback to encoded data URI in case blob SVG loading is restricted
    const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serializedSvg)}`
    const fallbackImg = new window.Image()
    fallbackImg.crossOrigin = 'anonymous'
    await new Promise<void>((resolve, reject) => {
      fallbackImg.onload = () => resolve()
      fallbackImg.onerror = () => reject(new Error('SVG 渲染为图片失败'))
      fallbackImg.src = dataUrl
    })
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
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob) throw new Error('无法生成 PNG 图片')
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

  // Prefer native SVG <text> (htmlLabels: false) when source code is available and the displayed
  // SVG contains <foreignObject>, avoiding Chromium canvas tainting and broken HTML label styling.
  const candidates: string[] = []
  if (input.code?.trim() && hasSvgForeignObject(input.rawSvg)) {
    try {
      const pureSvg = await renderMermaidSvg(input.code, isDark, undefined, { htmlLabels: false })
      if (pureSvg.svg) {
        candidates.push(pureSvg.svg)
      }
    } catch {
      // fall through to displayed SVG
    }
  }
  candidates.push(input.rawSvg)

  let lastError: unknown = null
  for (const svgCandidate of candidates) {
    try {
      return await rasterizeSvgString(svgCandidate, { isDark, scale, transparent })
    } catch (err) {
      lastError = err
    }
  }
  throw lastError instanceof Error ? lastError : new Error('导出 PNG 失败')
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

  // 1. Primary path: Electron main-process clipboard (works in main editor & standalone windows,
  // write-locked with ClipboardHistoryService, retried on Win32 OpenClipboard contention).
  if (typeof window !== 'undefined' && typeof window.api?.writeClipboardImage === 'function') {
    try {
      const ok = await window.api.writeClipboardImage(png.dataUrl)
      if (ok) return { ok: true }
    } catch {
      // fall through to fallbacks below
    }
  }

  // 2. Fallback: Web Clipboard API in renderer
  if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.write === 'function' && typeof ClipboardItem !== 'undefined') {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png.blob })])
      return { ok: true }
    } catch {
      // fall through
    }
  }

  return { ok: false, error: '写入系统剪贴板失败' }
}

export async function downloadMermaidDiagramPng(
  input: MermaidExportInput
): Promise<{ ok: boolean; error?: string }> {
  try {
    const png = await renderMermaidDiagramToPng(input)
    const safeName = (input.fileName || `markvault-flowchart-${Date.now()}`)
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
