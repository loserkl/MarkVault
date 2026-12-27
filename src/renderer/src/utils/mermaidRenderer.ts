/**
 * Standalone lazy Mermaid renderer (zero static imports so Mermaid + ELK + Cytoscape
 * never load until a note actually renders a ```mermaid block).
 * Serialized queue + monotonic renderId + suppressErrorRendering prevents Mermaid v12
 * concurrent races, sibling SVG collisions, and document.body error DOM leaks.
 */

import { BoundedCache } from './boundedCache'
import { registerMemoryCache } from './cacheRegistry'
import {
  parseMermaidFlowchart,
  preprocessMermaidSource,
  repairPastedFlowchartForRender
} from './flowchartCodec'
import {
  renderFlowchartCanvasSvg,
  shouldRenderFlowchartCanvasSvg
} from './flowchartSvgRenderer'
import { scopeMermaidSvgIds } from './mermaidExport'

let mermaidLoader: Promise<typeof import('mermaid').default> | null = null
let mermaidRenderQueue: Promise<void> = Promise.resolve()
let mermaidRenderSeq = 0
let lastInitializedKey: string | null = null
const mermaidSvgCache = new BoundedCache<string, string>(24, 3 * 1024 * 1024)
const MAX_MERMAID_SVG_BYTES = 200_000
let cacheGeneration = 0

export function clearMermaidCache(): void {
  mermaidSvgCache.clear()
  cacheGeneration++
}

registerMemoryCache({
  id: 'mermaid-svg',
  label: 'Mermaid 图表 SVG 缓存',
  getStats: () => {
    const st = mermaidSvgCache.getStats()
    return { entries: st.entries, approxBytes: st.bytes }
  },
  trim: (mode) => {
    if (mode === 'gentle') {
      mermaidSvgCache.trimTo(6, 768 * 1024)
    } else {
      clearMermaidCache()
    }
  }
})

function escapeMermaidErrorHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export interface MermaidRenderOptions {
  htmlLabels?: boolean
  theme?: 'auto' | 'default' | 'neutral' | 'forest' | 'dark'
  look?: 'classic' | 'handDrawn'
}

function buildMermaidConfigKey(isDark: boolean, options?: MermaidRenderOptions): string {
  const htmlLabels = options?.htmlLabels ?? true
  const theme = options?.theme ?? 'auto'
  const look = options?.look ?? 'classic'
  return `${isDark ? 'd' : 'l'}:${htmlLabels ? 'h' : 's'}:${theme}:${look}`
}

export function getCachedMermaidSvg(
  code: string,
  isDark: boolean,
  options?: MermaidRenderOptions
): string | undefined {
  const prepared = preprocessMermaidSource(code)
  if (!prepared) return undefined
  const configKey = buildMermaidConfigKey(isDark, options)
  return mermaidSvgCache.get(`${configKey}\0${prepared}`)
}

/**
 * Synchronous zero-latency SVG fast-path: returns cached SVG OR renders 1:1 WYSIWYG canvas
 * flowcharts synchronously in pure JS (<1ms) without waiting for IntersectionObserver or async Mermaid chunks.
 */
export function getSyncFlowchartSvg(
  code: string,
  isDark: boolean,
  options?: MermaidRenderOptions
): string | undefined {
  const prepared = preprocessMermaidSource(code)
  if (!prepared) return undefined
  const configKey = buildMermaidConfigKey(isDark, options)
  const cacheKey = `${configKey}\0${prepared}`
  const cached = mermaidSvgCache.get(cacheKey)
  if (cached) return cached
  const parsedFlow = parseMermaidFlowchart(prepared)
  if (parsedFlow && shouldRenderFlowchartCanvasSvg(parsedFlow, options)) {
    const themeChoice = options?.theme ?? 'auto'
    const useDarkPalette = (themeChoice === 'auto' && isDark) || themeChoice === 'dark'
    const renderId = `mv-mermaid-${++mermaidRenderSeq}`
    const svg = renderFlowchartCanvasSvg(parsedFlow, useDarkPalette, renderId)
    if (svg.length <= MAX_MERMAID_SVG_BYTES) {
      mermaidSvgCache.set(cacheKey, svg, (cacheKey.length + svg.length) * 2)
    }
    return svg
  }
  return undefined
}

function injectEmptySubgraphPlaceholdersForRender(source: string): string {
  if (!/^\s*(?:flowchart|graph)\b/im.test(source) || !/^\s*subgraph\b/im.test(source)) {
    return source
  }
  const lines = source.split(/\r?\n/)
  const out: string[] = []
  const placeholderIds: string[] = []
  const stack: Array<{ hasContent: boolean; indent: string }> = []

  for (const line of lines) {
    const trimmed = line.trim()
    if (/^subgraph\b/i.test(trimmed)) {
      const indentMatch = /^(\s*)/.exec(line)
      if (stack.length > 0) stack[stack.length - 1].hasContent = true
      stack.push({ hasContent: false, indent: indentMatch ? indentMatch[1] : '  ' })
      out.push(line)
      continue
    }
    if (/^end$/i.test(trimmed) && stack.length > 0) {
      const top = stack.pop()!
      if (!top.hasContent) {
        const pid = `__mv_empty_lane_${placeholderIds.length + 1}`
        placeholderIds.push(pid)
        out.push(`${top.indent}  ${pid}["拖入节点至此泳道"]`)
      }
      out.push(line)
      continue
    }
    if (
      stack.length > 0 &&
      trimmed &&
      !trimmed.startsWith('%%') &&
      !/^direction\b/i.test(trimmed)
    ) {
      stack[stack.length - 1].hasContent = true
    }
    out.push(line)
  }

  if (placeholderIds.length === 0) return source
  for (const pid of placeholderIds) {
    out.push(`  style ${pid} fill:transparent,stroke:transparent,color:#94a3b8`)
  }
  return out.join('\n')
}

export async function renderMermaidSvg(
  code: string,
  isDark: boolean,
  signal?: AbortSignal,
  options?: MermaidRenderOptions
): Promise<{ svg?: string; error?: string }> {
  if (signal?.aborted) return {}
  const prepared = preprocessMermaidSource(code)
  if (!prepared) return { error: '请输入 Mermaid 图表代码' }

  const htmlLabels = options?.htmlLabels ?? true
  const themeChoice = options?.theme ?? 'auto'
  const look = options?.look ?? 'classic'
  const configKey = buildMermaidConfigKey(isDark, options)
  const cacheKey = `${configKey}\0${prepared}`
  const cached = mermaidSvgCache.get(cacheKey)
  if (cached) return { svg: cached }
  const requestedGeneration = cacheGeneration

  // Fast 1:1 WYSIWYG pure-SVG path for canvas-designed flowcharts & swimlanes
  const parsedFlow = parseMermaidFlowchart(prepared)
  if (parsedFlow && shouldRenderFlowchartCanvasSvg(parsedFlow, options)) {
    const useDarkPalette = (themeChoice === 'auto' && isDark) || themeChoice === 'dark'
    const renderId = `mv-mermaid-${++mermaidRenderSeq}`
    const svg = renderFlowchartCanvasSvg(parsedFlow, useDarkPalette, renderId)
    if (requestedGeneration === cacheGeneration && svg.length <= MAX_MERMAID_SVG_BYTES) {
      mermaidSvgCache.set(cacheKey, svg, (cacheKey.length + svg.length) * 2)
    }
    return { svg }
  }

  if (!mermaidLoader) {
    mermaidLoader = import('mermaid').then(
      (m) => m.default,
      (error) => {
        mermaidLoader = null
        throw error
      }
    )
  }
  const loader = mermaidLoader

  let result: { svg?: string; error?: string } = {}
  const run = async () => {
    if (signal?.aborted) return
    const mermaid = await loader
    if (signal?.aborted) return
    if (lastInitializedKey !== configKey) {
      const useCustomDark = (themeChoice === 'auto' && isDark) || themeChoice === 'dark'
      const useCustomLight = themeChoice === 'auto' && !isDark
      const resolvedTheme: 'base' | 'default' | 'neutral' | 'forest' =
        themeChoice === 'auto' || themeChoice === 'dark' ? 'base' : themeChoice
      mermaid.initialize({
        startOnLoad: false,
        theme: resolvedTheme,
        look,
        htmlLabels,
        ...(useCustomDark
          ? {
              themeVariables: {
                darkMode: true,
                background: '#1c1e22',
                primaryColor: '#272b33',
                primaryTextColor: '#edf1f7',
                primaryBorderColor: '#526075',
                lineColor: '#8b99af',
                secondaryColor: '#232730',
                tertiaryColor: '#1e222a',
                clusterBkg: '#191c22',
                clusterBorder: '#3c4556',
                titleColor: '#edf1f7',
                edgeLabelBackground: '#1c1e22',
                fontSize: '13px'
              }
            }
          : useCustomLight
            ? {
                themeVariables: {
                  darkMode: false,
                  background: '#ffffff',
                  primaryColor: '#ffffff',
                  primaryTextColor: '#1e293b',
                  primaryBorderColor: '#cbd5e1',
                  lineColor: '#64748b',
                  secondaryColor: '#f8fafc',
                  tertiaryColor: '#f1f5f9',
                  clusterBkg: '#f8fafc',
                  clusterBorder: '#cbd5e1',
                  titleColor: '#0f172a',
                  edgeLabelBackground: '#ffffff',
                  fontSize: '13px'
                }
              }
            : {}),
        themeCSS:
          '.node rect, .node polygon { stroke-width: 1.4px; } .node rect { rx: 8px; ry: 8px; } .cluster rect { rx: 10px; ry: 10px; stroke-width: 1.5px; } .cluster-label span, .cluster-label p { font-weight: 600; } .edgePath .path { stroke-width: 1.5px; } .edgeLabel { font-size: 12px; }',
        securityLevel: 'strict',
        suppressErrorRendering: true,
        flowchart: {
          useMaxWidth: true,
          htmlLabels,
          curve: 'basis',
          padding: 14,
          nodeSpacing: 36,
          rankSpacing: 46
        },
        fontFamily:
          '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Microsoft YaHei", sans-serif'
      })
      lastInitializedKey = configKey
    }

    const renderId = `mv-mermaid-${++mermaidRenderSeq}`
    const cleanupRenderDom = (id: string) => {
      document.getElementById(`d${id}`)?.remove()
      document.getElementById(id)?.remove()
    }
    const renderSource = injectEmptySubgraphPlaceholdersForRender(prepared)
    try {
      const rendered = await mermaid.render(renderId, renderSource)
      result = { svg: rendered.svg }
      if (requestedGeneration === cacheGeneration && rendered.svg.length <= MAX_MERMAID_SVG_BYTES) {
        mermaidSvgCache.set(cacheKey, rendered.svg, (cacheKey.length + rendered.svg.length) * 2)
      }
    } catch (err) {
      cleanupRenderDom(renderId)
      // Fallback retry for complex pasted Markdown flowcharts with unquoted parens/punctuation in labels
      const repaired = repairPastedFlowchartForRender(prepared)
      if (repaired && !signal?.aborted) {
        const retryId = `mv-mermaid-${++mermaidRenderSeq}`
        try {
          const retried = await mermaid.render(
            retryId,
            injectEmptySubgraphPlaceholdersForRender(repaired)
          )
          result = { svg: retried.svg }
          if (requestedGeneration === cacheGeneration && retried.svg.length <= MAX_MERMAID_SVG_BYTES) {
            mermaidSvgCache.set(cacheKey, retried.svg, (cacheKey.length + retried.svg.length) * 2)
          }
        } catch {
          result = { error: err instanceof Error ? err.message : String(err) }
        } finally {
          cleanupRenderDom(retryId)
        }
      } else {
        result = { error: err instanceof Error ? err.message : String(err) }
      }
    } finally {
      // Clean up any stray temp containers Mermaid v12 may attach to document.body
      cleanupRenderDom(renderId)
    }
  }

  const next = mermaidRenderQueue.then(run, run)
  mermaidRenderQueue = next.catch(() => {})
  try {
    await next
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
  return result
}

export async function renderMermaidBlocksInContainer(
  container: HTMLElement,
  isDark: boolean,
  signal?: AbortSignal
): Promise<void> {
  const selector = '.mermaid-block[data-mermaid]'
  const blocks = container.matches(selector) ? [container] : Array.from(container.querySelectorAll<HTMLElement>(selector))
  if (blocks.length === 0) return

  const token = String(++mermaidRenderSeq)
  for (const block of blocks) {
    block.setAttribute('data-render-token', token)
  }

  for (const block of blocks) {
    if (signal?.aborted) return
    if (!block.isConnected || block.getAttribute('data-render-token') !== token) continue
    const encoded = block.getAttribute('data-mermaid')
    if (!encoded) continue
    let code = ''
    try {
      code = decodeURIComponent(encoded)
    } catch {
      code = encoded
    }
    const { svg, error } = await renderMermaidSvg(code, isDark, signal)
    // Skip stale writes if container unmounted or a newer render superseded this block
    if (signal?.aborted) return
    if (!block.isConnected || block.getAttribute('data-render-token') !== token) continue

    if (svg) {
      block.innerHTML = scopeMermaidSvgIds(svg, `blk-${++mermaidRenderSeq}`)
      block.classList.add('mermaid-rendered')
    } else {
      block.classList.remove('mermaid-rendered')
      block.innerHTML = `<pre class="mermaid-error">Mermaid 语法错误：${escapeMermaidErrorHtml(
        error || '无法解析图表语法'
      )}</pre>`
    }
  }
}
