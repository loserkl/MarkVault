import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronRight, Copy, Download, Maximize2 } from 'lucide-react'
import { splitReasoningAndAnswer } from '@shared/aiTextDiff'
import { Button, CloseButton } from '../../ui'
import { renderMarkdownChunksWithToc } from '../../utils/markdown'
import { getLoadedKatex, loadKatex } from '../../utils/katexLoader'
import { copyTextToClipboard } from '../../utils/clipboardWrite'
import { renderMermaidBlocksInContainer } from '../../utils/mermaidRenderer'

interface AiMarkdownRendererProps {
  text: string
  reasoning?: string
  thinkingMs?: number
  streaming?: boolean
  canInsert?: boolean
  onInsertCode?: (markdownFence: string) => void
  onOpenHtmlAsOfflinePlugin?: (htmlSource: string) => void
  onCopySuccess?: (msg: string) => void
}

type LightboxContent =
  | { kind: 'table'; title: string; rows: string[][] }
  | { kind: 'mermaid'; title: string; svgHtml: string; code: string }
  | null

function isDarkThemeActive(): boolean {
  return typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
}

function tableElementToMatrix(table: HTMLTableElement): string[][] {
  const rows: string[][] = []
  const trs = table.querySelectorAll('tr')
  trs.forEach((tr) => {
    const cells: string[] = []
    tr.querySelectorAll('th, td').forEach((cell) => {
      cells.push((cell.textContent ?? '').replace(/\s+/g, ' ').trim())
    })
    if (cells.length > 0) rows.push(cells)
  })
  return rows
}

function matrixToMarkdownTable(rows: string[][]): string {
  if (rows.length === 0) return ''
  const colCount = Math.max(...rows.map((r) => r.length))
  const padRow = (r: string[]) =>
    `| ${Array.from({ length: colCount }, (_, i) => (r[i] ?? '').replace(/\|/g, '\\|')).join(' | ')} |`
  const header = padRow(rows[0])
  const sep = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`
  const body = rows.slice(1).map(padRow)
  return [header, sep, ...body].join('\n')
}

function matrixToCsv(rows: string[][]): string {
  const esc = (v: string) => {
    if (/[",\r\n]/.test(v)) return `"${v.replace(/"/g, '""')}"`
    return v
  }
  return '\uFEFF' + rows.map((r) => r.map(esc).join(',')).join('\r\n')
}

function looksLikeStandaloneHtmlTool(lang: string, encodedCode: string): boolean {
  if (!/^html?$/i.test(lang.trim())) return false
  let decoded = ''
  try {
    decoded = decodeURIComponent(encodedCode)
  } catch {
    decoded = encodedCode
  }
  return decoded.length >= 120 && /(?:<!doctype\s+html|<html\b|<script\b|<style\b)/i.test(decoded)
}

/**
 * Memoized chunk container so completed top sections of a long AI response are never
 * re-parsed, DOM-replaced, or re-decorated while the trailing paragraph streams.
 */
const AiMarkdownChunk = React.memo<{
  html: string
  canInsert: boolean
  canOpenOfflinePlugin: boolean
  streaming: boolean
}>(({ html, canInsert, canOpenOfflinePlugin, streaming }) => {
  const chunkRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const el = chunkRef.current
    if (!el) return

    // 1. Decorate code blocks with Insert & HTML-to-Offline-Plugin actions
    const headers = el.querySelectorAll<HTMLElement>('.code-card-header')
    headers.forEach((header) => {
      const copyBtn = header.querySelector<HTMLButtonElement>('.code-copy-btn[data-copy-code]')
      if (!copyBtn) return
      const encoded = copyBtn.getAttribute('data-copy-code') ?? ''
      const lang = header.querySelector('.code-lang')?.textContent?.trim() ?? ''

      let wrap = header.querySelector<HTMLSpanElement>('.mv-ai-code-actions')
      if (!wrap) {
        wrap = document.createElement('span')
        wrap.className = 'mv-ai-code-actions'
        copyBtn.parentNode?.insertBefore(wrap, copyBtn)
        wrap.appendChild(copyBtn)
      }

      const existingHtmlBtn = wrap.querySelector<HTMLButtonElement>('.mv-ai-code-offline-btn')
      const showHtmlBtn =
        !streaming && canOpenOfflinePlugin && looksLikeStandaloneHtmlTool(lang, encoded)
      if (!showHtmlBtn) {
        existingHtmlBtn?.remove()
      } else if (!existingHtmlBtn) {
        const htmlBtn = document.createElement('button')
        htmlBtn.type = 'button'
        htmlBtn.className = 'code-copy-btn mv-ai-code-offline-btn'
        htmlBtn.textContent = '存为 AI 扩展'
        htmlBtn.setAttribute('data-offline-html', encoded)
        wrap.insertBefore(htmlBtn, wrap.firstChild)
      }

      const existingInsert = wrap.querySelector<HTMLButtonElement>('.mv-ai-code-insert-btn')
      if (!canInsert) {
        existingInsert?.remove()
      } else if (!existingInsert) {
        const insertBtn = document.createElement('button')
        insertBtn.type = 'button'
        insertBtn.className = 'code-copy-btn mv-ai-code-insert-btn'
        insertBtn.textContent = '插入'
        insertBtn.setAttribute('data-insert-code', encoded)
        insertBtn.setAttribute('data-insert-lang', lang)
        wrap.insertBefore(insertBtn, copyBtn)
      }
    })

    // 2. Decorate tables with scrollable frame + Copy Markdown & Export CSV actions
    if (!streaming) {
      const tables = el.querySelectorAll<HTMLTableElement>('table')
      tables.forEach((table) => {
        if (table.closest('.mv-ai-table-card')) {
          const card = table.closest('.mv-ai-table-card')!
          const actions = card.querySelector('.mv-ai-code-actions')
          const existingInsert = actions?.querySelector('.mv-ai-table-insert-btn')
          if (!canInsert) {
            existingInsert?.remove()
          } else if (actions && !existingInsert) {
            const insertTblBtn = document.createElement('button')
            insertTblBtn.type = 'button'
            insertTblBtn.className = 'code-copy-btn mv-ai-table-insert-btn'
            insertTblBtn.textContent = '插入'
            actions.insertBefore(insertTblBtn, actions.firstChild)
          }
          return
        }
        const parent = table.parentNode
        if (!parent) return
        const card = document.createElement('div')
        card.className = 'mv-ai-table-card'

        const bar = document.createElement('div')
        bar.className = 'mv-ai-block-bar'

        const title = document.createElement('span')
        title.className = 'mv-ai-block-title'
        const rowCount = Math.max(0, table.querySelectorAll('tbody tr').length || table.querySelectorAll('tr').length - 1)
        title.textContent = rowCount > 0 ? `表格 · ${rowCount} 行` : '表格'

        const actions = document.createElement('span')
        actions.className = 'mv-ai-code-actions'

        if (canInsert) {
          const insertTblBtn = document.createElement('button')
          insertTblBtn.type = 'button'
          insertTblBtn.className = 'code-copy-btn mv-ai-table-insert-btn'
          insertTblBtn.textContent = '插入'
          actions.appendChild(insertTblBtn)
        }

        const copyMdBtn = document.createElement('button')
        copyMdBtn.type = 'button'
        copyMdBtn.className = 'code-copy-btn mv-ai-table-copy-btn'
        copyMdBtn.textContent = '复制'
        actions.appendChild(copyMdBtn)

        const csvBtn = document.createElement('button')
        csvBtn.type = 'button'
        csvBtn.className = 'code-copy-btn mv-ai-table-csv-btn'
        csvBtn.textContent = 'CSV'
        actions.appendChild(csvBtn)

        const expandTblBtn = document.createElement('button')
        expandTblBtn.type = 'button'
        expandTblBtn.className = 'code-copy-btn mv-ai-table-expand-btn'
        expandTblBtn.textContent = '放大'
        actions.appendChild(expandTblBtn)

        bar.appendChild(title)
        bar.appendChild(actions)

        const scrollWrap = document.createElement('div')
        scrollWrap.className = 'mv-ai-table-scroll mv-thin-scroll'

        parent.insertBefore(card, table)
        scrollWrap.appendChild(table)
        card.appendChild(bar)
        card.appendChild(scrollWrap)
      })

      // 3. Decorate Mermaid blocks with Chart header + Copy & Insert actions
      const mermaidBlocks = el.querySelectorAll<HTMLElement>('.mermaid-block[data-mermaid]')
      mermaidBlocks.forEach((block) => {
        if (block.closest('.mv-ai-mermaid-card')) {
          const card = block.closest('.mv-ai-mermaid-card')!
          const actions = card.querySelector('.mv-ai-code-actions')
          const existingInsert = actions?.querySelector('.mv-ai-mermaid-insert-btn')
          if (!canInsert) existingInsert?.remove()
          return
        }
        const parent = block.parentNode
        if (!parent) return
        const encoded = block.getAttribute('data-mermaid') ?? ''
        const card = document.createElement('div')
        card.className = 'mv-ai-mermaid-card'

        const bar = document.createElement('div')
        bar.className = 'mv-ai-block-bar'

        const title = document.createElement('span')
        title.className = 'mv-ai-block-title'
        title.textContent = 'Mermaid 图表'

        const actions = document.createElement('span')
        actions.className = 'mv-ai-code-actions'

        if (canInsert) {
          const insertBtn = document.createElement('button')
          insertBtn.type = 'button'
          insertBtn.className = 'code-copy-btn mv-ai-mermaid-insert-btn'
          insertBtn.textContent = '插入笔记'
          insertBtn.setAttribute('data-insert-code', encoded)
          insertBtn.setAttribute('data-insert-lang', 'mermaid')
          actions.appendChild(insertBtn)
        }

        const copyBtn = document.createElement('button')
        copyBtn.type = 'button'
        copyBtn.className = 'code-copy-btn'
        copyBtn.textContent = '复制代码'
        copyBtn.setAttribute('data-copy-code', encoded)
        actions.appendChild(copyBtn)

        const expandBtn = document.createElement('button')
        expandBtn.type = 'button'
        expandBtn.className = 'code-copy-btn mv-ai-mermaid-expand-btn'
        expandBtn.textContent = '放大'
        expandBtn.setAttribute('data-mermaid-code', encoded)
        actions.appendChild(expandBtn)

        bar.appendChild(title)
        bar.appendChild(actions)

        parent.insertBefore(card, block)
        card.appendChild(bar)
        card.appendChild(block)
      })
    }
  }, [html, canInsert, canOpenOfflinePlugin, streaming])

  return <div ref={chunkRef} dangerouslySetInnerHTML={{ __html: html }} />
})
AiMarkdownChunk.displayName = 'AiMarkdownChunk'

export const AiMarkdownRenderer: React.FC<AiMarkdownRendererProps> = React.memo(
  ({
    text,
    reasoning = '',
    thinkingMs,
    streaming = false,
    canInsert = false,
    onInsertCode,
    onOpenHtmlAsOfflinePlugin,
    onCopySuccess
  }) => {
    const containerRef = useRef<HTMLDivElement | null>(null)
    const [katexTick, setKatexTick] = useState(() => (getLoadedKatex() ? 1 : 0))
    const [thinkExpanded, setThinkExpanded] = useState<boolean | null>(null)
    const [copiedThink, setCopiedThink] = useState(false)
    const [lightbox, setLightbox] = useState<LightboxContent>(null)
    const thinkStartRef = useRef<number | null>(null)
    const [liveThinkMs, setLiveThinkMs] = useState(0)

    const parsed = useMemo(
      () => splitReasoningAndAnswer(text, reasoning, streaming),
      [text, reasoning, streaming]
    )

    useEffect(() => {
      if (parsed.thinkingInProgress) {
        if (thinkStartRef.current === null) {
          thinkStartRef.current = Date.now()
        }
        const timer = window.setInterval(() => {
          if (thinkStartRef.current !== null) {
            setLiveThinkMs(Date.now() - thinkStartRef.current)
          }
        }, 200)
        return () => window.clearInterval(timer)
      }
      if (thinkStartRef.current !== null) {
        setLiveThinkMs(Date.now() - thinkStartRef.current)
        thinkStartRef.current = null
      }
      return undefined
    }, [parsed.thinkingInProgress])

    useEffect(() => {
      if (!lightbox) return
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          setLightbox(null)
        }
      }
      window.addEventListener('keydown', onKey, true)
      return () => window.removeEventListener('keydown', onKey, true)
    }, [lightbox])

    // Throttle markdown re-compilation to ~50ms during active streaming for silky cadence without DOM thrash
    const [throttledAnswer, setThrottledAnswer] = useState(() => parsed.answer)
    const lastRenderAtRef = useRef(0)
    useEffect(() => {
      if (!streaming || !parsed.answer || parsed.answer.length < throttledAnswer.length) {
        lastRenderAtRef.current = performance.now()
        setThrottledAnswer(parsed.answer)
        return
      }
      const now = performance.now()
      const elapsed = now - lastRenderAtRef.current
      if (elapsed >= 50) {
        lastRenderAtRef.current = now
        setThrottledAnswer(parsed.answer)
        return
      }
      const timer = window.setTimeout(() => {
        lastRenderAtRef.current = performance.now()
        setThrottledAnswer(parsed.answer)
      }, 50 - elapsed)
      return () => window.clearTimeout(timer)
    }, [parsed.answer, streaming, throttledAnswer.length])

    const effectiveAnswer = streaming ? throttledAnswer : parsed.answer

    // Keep thinking collapsed by default (with a live single-line preview while thinking)
    // to eliminate the abrupt 240px upward jump when the first answer token arrives.
    const effectiveThinkOpen = thinkExpanded === true
    const liveThinkExcerpt = useMemo(() => {
      if (!parsed.thinkingInProgress || !parsed.reasoning) return ''
      const lines = parsed.reasoning
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
      return lines[lines.length - 1] ?? ''
    }, [parsed.reasoning, parsed.thinkingInProgress])

    const compiled = useMemo(() => {
      void katexTick
      if (!effectiveAnswer.trim()) {
        return {
          chunks: [] as Array<{ key: string; html: string }>,
          hasMermaid: false,
          hasMath: false,
          versionKey: ''
        }
      }
      return renderMarkdownChunksWithToc(effectiveAnswer, {
        streaming,
        cacheable: !streaming
      })
    }, [effectiveAnswer, katexTick, streaming])

    // Lazy-load KaTeX when math expressions appear
    useEffect(() => {
      if (!compiled.hasMath || getLoadedKatex()) return
      let alive = true
      void loadKatex()
        .then(() => {
          if (alive) setKatexTick((n) => n + 1)
        })
        .catch(() => undefined)
      return () => {
        alive = false
      }
    }, [compiled.hasMath])

    // Render Mermaid diagrams after streaming finishes
    useEffect(() => {
      if (streaming || !compiled.hasMermaid) return
      const el = containerRef.current
      if (!el) return
      const controller = new AbortController()
      void renderMermaidBlocksInContainer(el, isDarkThemeActive(), controller.signal)
      return () => {
        controller.abort()
      }
    }, [compiled.hasMermaid, compiled.versionKey, streaming])

    const hasContent = compiled.chunks.length > 0
    const showInsertButton = Boolean(canInsert && onInsertCode && !streaming)
    const canOpenOfflinePlugin = Boolean(onOpenHtmlAsOfflinePlugin)

    const handleContentClick = (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null
      if (!target) return

      const offlineBtn = target.closest<HTMLButtonElement>('.mv-ai-code-offline-btn')
      if (offlineBtn && onOpenHtmlAsOfflinePlugin) {
        e.preventDefault()
        e.stopPropagation()
        const rawEncoded = offlineBtn.getAttribute('data-offline-html') ?? ''
        let decoded = ''
        try {
          decoded = decodeURIComponent(rawEncoded)
        } catch {
          decoded = rawEncoded
        }
        if (decoded.trim()) onOpenHtmlAsOfflinePlugin(decoded)
        return
      }

      const tableInsertBtn = target.closest<HTMLButtonElement>('.mv-ai-table-insert-btn')
      if (tableInsertBtn && onInsertCode) {
        e.preventDefault()
        e.stopPropagation()
        const table = tableInsertBtn.closest('.mv-ai-table-card')?.querySelector('table')
        if (table) {
          const md = matrixToMarkdownTable(tableElementToMatrix(table))
          if (md) onInsertCode(md)
        }
        return
      }

      const tableCopyBtn = target.closest<HTMLButtonElement>('.mv-ai-table-copy-btn')
      if (tableCopyBtn) {
        e.preventDefault()
        e.stopPropagation()
        const table = tableCopyBtn.closest('.mv-ai-table-card')?.querySelector('table')
        if (table) {
          const md = matrixToMarkdownTable(tableElementToMatrix(table))
          if (md) {
            void copyTextToClipboard(md).then((ok) => {
              if (!ok) return
              tableCopyBtn.textContent = '已复制'
              tableCopyBtn.classList.add('copied')
              onCopySuccess?.('已复制 Markdown 表格')
              window.setTimeout(() => {
                if (tableCopyBtn.isConnected) {
                  tableCopyBtn.textContent = '复制'
                  tableCopyBtn.classList.remove('copied')
                }
              }, 1400)
            })
          }
        }
        return
      }

      const tableCsvBtn = target.closest<HTMLButtonElement>('.mv-ai-table-csv-btn')
      if (tableCsvBtn) {
        e.preventDefault()
        e.stopPropagation()
        const table = tableCsvBtn.closest('.mv-ai-table-card')?.querySelector('table')
        if (table) {
          const csv = matrixToCsv(tableElementToMatrix(table))
          const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
          const url = URL.createObjectURL(blob)
          const a = document.createElement('a')
          a.href = url
          a.download = `markvault-table-${Date.now()}.csv`
          document.body.appendChild(a)
          a.click()
          a.remove()
          window.setTimeout(() => URL.revokeObjectURL(url), 1000)
          onCopySuccess?.('已导出 CSV 表格')
        }
        return
      }

      const tableExpandBtn = target.closest<HTMLButtonElement>('.mv-ai-table-expand-btn')
      if (tableExpandBtn) {
        e.preventDefault()
        e.stopPropagation()
        const card = tableExpandBtn.closest('.mv-ai-table-card')
        const table = card?.querySelector('table')
        if (table) {
          const rows = tableElementToMatrix(table)
          if (rows.length > 0) {
            const title = card?.querySelector('.mv-ai-block-title')?.textContent?.trim() || '表格预览'
            setLightbox({ kind: 'table', title, rows })
          }
        }
        return
      }

      const mermaidExpandBtn = target.closest<HTMLButtonElement>('.mv-ai-mermaid-expand-btn')
      if (mermaidExpandBtn) {
        e.preventDefault()
        e.stopPropagation()
        const card = mermaidExpandBtn.closest('.mv-ai-mermaid-card')
        const svg = card?.querySelector('.mermaid-block svg')
        const rawEncoded = mermaidExpandBtn.getAttribute('data-mermaid-code') ?? ''
        let code = ''
        try {
          code = decodeURIComponent(rawEncoded)
        } catch {
          code = rawEncoded
        }
        if (svg) {
          setLightbox({
            kind: 'mermaid',
            title: 'Mermaid 图表全屏预览',
            svgHtml: svg.outerHTML,
            code
          })
        }
        return
      }

      const insertBtn = target.closest<HTMLButtonElement>(
        '.mv-ai-code-insert-btn, .mv-ai-mermaid-insert-btn'
      )
      if (insertBtn && onInsertCode) {
        e.preventDefault()
        e.stopPropagation()
        const rawEncoded = insertBtn.getAttribute('data-insert-code') ?? ''
        const lang = insertBtn.getAttribute('data-insert-lang') ?? ''
        let code = ''
        try {
          code = decodeURIComponent(rawEncoded)
        } catch {
          code = rawEncoded
        }
        const fenceLang = lang && lang !== 'text' ? lang : ''
        onInsertCode(`\`\`\`${fenceLang}\n${code.replace(/\n$/, '')}\n\`\`\``)
        return
      }

      const copyBtn = target.closest<HTMLButtonElement>('.code-copy-btn[data-copy-code]')
      if (copyBtn) {
        e.preventDefault()
        e.stopPropagation()
        const rawEncoded = copyBtn.getAttribute('data-copy-code') ?? ''
        let code = ''
        try {
          code = decodeURIComponent(rawEncoded)
        } catch {
          code = rawEncoded
        }
        void copyTextToClipboard(code).then((ok) => {
          if (!ok) return
          const prev = copyBtn.textContent
          copyBtn.textContent = '已复制'
          copyBtn.classList.add('copied')
          onCopySuccess?.('已复制代码块')
          window.setTimeout(() => {
            if (copyBtn.isConnected) {
              copyBtn.textContent = prev || '复制'
              copyBtn.classList.remove('copied')
            }
          }, 1400)
        })
        return
      }

      const link = target.closest<HTMLAnchorElement>('a[href]')
      if (link) {
        const href = link.getAttribute('href') || ''
        if (/^https?:\/\//i.test(href)) {
          e.preventDefault()
          window.open(href, '_blank', 'noopener,noreferrer')
        }
      }
    }

    const effectiveThinkMs = thinkingMs && thinkingMs > 0 ? thinkingMs : liveThinkMs
    const thinkSecLabel =
      effectiveThinkMs >= 100 ? `${(effectiveThinkMs / 1000).toFixed(1)}s` : ''

    return (
      <div className="space-y-2 select-text">
        {parsed.reasoning && (
          <div>
            <div className="group flex items-center justify-between gap-1.5">
              <button
                type="button"
                onClick={() => setThinkExpanded(!effectiveThinkOpen)}
                aria-expanded={effectiveThinkOpen}
                className="flex-1 min-w-0 flex items-center gap-1.5 py-0.5 text-caption text-tertiary hover:text-primary transition-colors text-left"
              >
                {parsed.thinkingInProgress ? (
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-accent mv-pulse-dot shrink-0"
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-tertiary/50 shrink-0"
                  />
                )}
                <span className="font-medium text-secondary shrink-0 tabular-nums">
                  {parsed.thinkingInProgress
                    ? `正在思考${thinkSecLabel ? ` · ${thinkSecLabel}` : ''}`
                    : `已思考 ${thinkSecLabel || '片刻'} · ${parsed.reasoning.length.toLocaleString()} 字`}
                </span>
                {parsed.thinkingInProgress && !effectiveThinkOpen && liveThinkExcerpt && (
                  <span className="min-w-0 flex-1 truncate text-micro text-tertiary">
                    — {liveThinkExcerpt}
                  </span>
                )}
                <ChevronRight
                  className="mv-chevron w-3 h-3 text-tertiary shrink-0"
                  data-open={effectiveThinkOpen ? 'true' : undefined}
                  strokeWidth={1.75}
                />
              </button>
              {!parsed.thinkingInProgress && (
                <button
                  type="button"
                  data-composite-row
                  aria-label="复制思考过程"
                  title="复制思考过程"
                  onClick={() => {
                    void copyTextToClipboard(parsed.reasoning).then((ok) => {
                      if (!ok) return
                      setCopiedThink(true)
                      onCopySuccess?.('已复制思考过程')
                      window.setTimeout(() => setCopiedThink(false), 1400)
                    })
                  }}
                  className="p-1 rounded-md text-tertiary hover:text-primary opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-[opacity,color] shrink-0"
                >
                  {copiedThink ? (
                    <Check className="w-3 h-3 text-success" strokeWidth={2} />
                  ) : (
                    <Copy className="w-3 h-3" strokeWidth={1.75} />
                  )}
                </button>
              )}
            </div>
            <div className="mv-accordion" data-open={effectiveThinkOpen ? 'true' : 'false'}>
              <div className="mv-accordion-inner">
                <div className="mt-1 border-l-2 border-hairline ml-1 pl-3 py-1 text-caption text-tertiary leading-relaxed whitespace-pre-wrap break-words max-h-60 overflow-y-auto mv-thin-scroll font-sans">
                  {parsed.reasoning}
                </div>
              </div>
            </div>
          </div>
        )}

        {hasContent ? (
          <div
            ref={containerRef}
            onClick={handleContentClick}
            className={`markdown-preview mv-ai-markdown text-body text-primary break-words ${
              streaming ? 'mv-ai-streaming' : ''
            }`}
          >
            {compiled.chunks.map((chunk) => (
              <AiMarkdownChunk
                key={chunk.key}
                html={chunk.html}
                canInsert={showInsertButton}
                canOpenOfflinePlugin={canOpenOfflinePlugin}
                streaming={streaming}
              />
            ))}
          </div>
        ) : streaming ? (
          !parsed.reasoning && (
            <div className="flex items-center gap-2 text-caption text-tertiary py-1">
              <span className="w-1.5 h-1.5 rounded-full bg-accent mv-pulse-dot" />
              <span>正在思考与构思…</span>
            </div>
          )
        ) : null}

        {lightbox &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label={lightbox.title}
              className="fixed inset-0 z-modal bg-overlay flex items-center justify-center p-6 mv-backdrop-in"
              onClick={() => setLightbox(null)}
            >
              <div
                className="mv-sheen w-full max-w-[min(1040px,90vw)] max-h-[86vh] rounded-xl border border-separator bg-window shadow-modal flex flex-col overflow-hidden mv-sheet-in"
                onClick={(e) => e.stopPropagation()}
              >
              <div className="shrink-0 px-4 py-2.5 border-b border-hairline bg-chrome flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Maximize2 className="w-4 h-4 text-accent shrink-0" strokeWidth={1.75} />
                  <span className="text-callout font-semibold text-primary truncate">
                    {lightbox.title}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {lightbox.kind === 'table' ? (
                    <>
                      <Button
                        size="xs"
                        variant="secondary"
                        icon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
                        onClick={() => {
                          const md = matrixToMarkdownTable(lightbox.rows)
                          if (md) {
                            void copyTextToClipboard(md).then((ok) => {
                              if (ok) onCopySuccess?.('已复制 Markdown 表格')
                            })
                          }
                        }}
                      >
                        复制 Markdown
                      </Button>
                      <Button
                        size="xs"
                        variant="secondary"
                        icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
                        onClick={() => {
                          const csv = matrixToCsv(lightbox.rows)
                          const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
                          const url = URL.createObjectURL(blob)
                          const a = document.createElement('a')
                          a.href = url
                          a.download = `markvault-table-${Date.now()}.csv`
                          document.body.appendChild(a)
                          a.click()
                          a.remove()
                          window.setTimeout(() => URL.revokeObjectURL(url), 1000)
                          onCopySuccess?.('已导出 CSV 表格')
                        }}
                      >
                        导出 CSV
                      </Button>
                      {canInsert && onInsertCode && (
                        <Button
                          size="xs"
                          variant="primary"
                          onClick={() => {
                            const md = matrixToMarkdownTable(lightbox.rows)
                            if (md) onInsertCode(md)
                            setLightbox(null)
                          }}
                        >
                          插入笔记
                        </Button>
                      )}
                    </>
                  ) : (
                    <>
                      {lightbox.code && (
                        <Button
                          size="xs"
                          variant="secondary"
                          icon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
                          onClick={() => {
                            void copyTextToClipboard(lightbox.code).then((ok) => {
                              if (ok) onCopySuccess?.('已复制 Mermaid 代码')
                            })
                          }}
                        >
                          复制代码
                        </Button>
                      )}
                      {canInsert && onInsertCode && lightbox.code && (
                        <Button
                          size="xs"
                          variant="primary"
                          onClick={() => {
                            onInsertCode(`\`\`\`mermaid\n${lightbox.code.replace(/\n$/, '')}\n\`\`\``)
                            setLightbox(null)
                          }}
                        >
                          插入笔记
                        </Button>
                      )}
                    </>
                  )}
                  <CloseButton size="xs" label="关闭预览" onClick={() => setLightbox(null)} />
                </div>
              </div>
              <div className="flex-1 min-h-0 overflow-auto mv-thin-scroll p-5 bg-window">
                {lightbox.kind === 'table' ? (
                  <table className="w-full border-collapse text-body text-primary">
                    <thead>
                      <tr>
                        {(lightbox.rows[0] ?? []).map((cell, ci) => (
                          <th
                            key={ci}
                            className="sticky top-0 z-10 text-left font-semibold text-secondary bg-chrome px-3 py-2 border-b border-separator whitespace-nowrap"
                          >
                            {cell}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {lightbox.rows.slice(1).map((row, ri) => (
                        <tr key={ri} className="hover:bg-subtle/50">
                          {row.map((cell, ci) => (
                            <td key={ci} className="px-3 py-2 border-b border-hairline align-top">
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <div
                    className="mv-ai-lightbox-mermaid flex items-center justify-center min-h-full"
                    dangerouslySetInnerHTML={{ __html: lightbox.svgHtml }}
                  />
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
      </div>
    )
  }
)
AiMarkdownRenderer.displayName = 'AiMarkdownRenderer'
