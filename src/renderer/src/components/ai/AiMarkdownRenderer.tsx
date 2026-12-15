import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Brain, Check, ChevronDown, ChevronRight, Copy } from 'lucide-react'
import { splitReasoningAndAnswer } from '@shared/aiTextDiff'
import { renderMarkdownChunksWithToc } from '../../utils/markdown'
import { getLoadedKatex, loadKatex } from '../../utils/katexLoader'
import { copyTextToClipboard } from '../../utils/clipboardWrite'
import { renderMermaidBlocksInContainer } from '../../utils/mermaidRenderer'

interface AiMarkdownRendererProps {
  text: string
  reasoning?: string
  streaming?: boolean
  canInsert?: boolean
  onInsertCode?: (markdownFence: string) => void
  onOpenHtmlAsOfflinePlugin?: (htmlSource: string) => void
  onCopySuccess?: (msg: string) => void
}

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
        if (table.closest('.mv-ai-table-card')) return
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

    const parsed = useMemo(
      () => splitReasoningAndAnswer(text, reasoning, streaming),
      [text, reasoning, streaming]
    )

    // Throttle markdown re-compilation to ~80ms during active streaming to prevent O(N²) 30fps DOM thrash
    const [throttledAnswer, setThrottledAnswer] = useState(() => parsed.answer)
    const lastRenderAtRef = useRef(0)
    useEffect(() => {
      if (!streaming) {
        lastRenderAtRef.current = performance.now()
        setThrottledAnswer(parsed.answer)
        return
      }
      const now = performance.now()
      const elapsed = now - lastRenderAtRef.current
      if (elapsed >= 80) {
        lastRenderAtRef.current = now
        setThrottledAnswer(parsed.answer)
        return
      }
      const timer = window.setTimeout(() => {
        lastRenderAtRef.current = performance.now()
        setThrottledAnswer(parsed.answer)
      }, 80 - elapsed)
      return () => window.clearTimeout(timer)
    }, [parsed.answer, streaming])

    const effectiveAnswer = streaming ? throttledAnswer : parsed.answer

    // Auto-open thinking while actively reasoning with no answer yet; auto-collapse once answer arrives
    const effectiveThinkOpen =
      thinkExpanded !== null
        ? thinkExpanded
        : parsed.thinkingInProgress && !parsed.answer.trim()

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
      return renderMarkdownChunksWithToc(effectiveAnswer)
    }, [effectiveAnswer, katexTick])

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
          a.click()
          window.setTimeout(() => URL.revokeObjectURL(url), 1000)
          onCopySuccess?.('已导出 CSV 表格')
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

    return (
      <div className="space-y-2.5 select-text">
        {parsed.reasoning && (
          <div className="rounded-lg border border-separator/80 bg-subtle/60 overflow-hidden">
            <div className="flex items-center justify-between gap-1 pr-1.5">
              <button
                type="button"
                data-composite-row
                onClick={() => setThinkExpanded(!effectiveThinkOpen)}
                className="flex-1 min-w-0 px-2.5 py-1.5 flex items-center justify-between gap-2 text-caption text-secondary hover:text-primary transition-[color,background-color]"
              >
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <Brain className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
                  <span className="font-medium truncate">
                    {parsed.thinkingInProgress
                      ? '正在深度思考…'
                      : `深度思考（${parsed.reasoning.length.toLocaleString()} 字）`}
                  </span>
                  {parsed.thinkingInProgress && (
                    <span
                      aria-hidden="true"
                      className="w-1.5 h-1.5 rounded-full bg-accent mv-pulse-dot shrink-0"
                    />
                  )}
                </span>
                {effectiveThinkOpen ? (
                  <ChevronDown className="w-3.5 h-3.5 text-tertiary shrink-0" strokeWidth={1.75} />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-tertiary shrink-0" strokeWidth={1.75} />
                )}
              </button>
              {!parsed.thinkingInProgress && (
                <button
                  type="button"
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
                  className="p-1 text-tertiary hover:text-primary shrink-0"
                >
                  {copiedThink ? (
                    <Check className="w-3 h-3 text-success" strokeWidth={2} />
                  ) : (
                    <Copy className="w-3 h-3" strokeWidth={1.75} />
                  )}
                </button>
              )}
            </div>
            {effectiveThinkOpen && (
              <div className="px-3 py-2 border-t border-separator/60 text-caption text-secondary leading-relaxed whitespace-pre-wrap break-words max-h-60 overflow-y-auto mv-thin-scroll font-sans">
                {parsed.reasoning}
              </div>
            )}
          </div>
        )}

        {hasContent ? (
          <div
            ref={containerRef}
            onClick={handleContentClick}
            className="markdown-preview mv-ai-markdown text-body text-primary break-words"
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
              <span className="w-1.5 h-1.5 rounded-full bg-ink mv-pulse-dot" />
              <span>正在思考与构思…</span>
            </div>
          )
        ) : null}

        {streaming && hasContent && (
          <span
            aria-hidden="true"
            className="inline-block w-1.5 h-3.5 align-middle rounded-xs bg-ink mv-pulse-dot"
          />
        )}
      </div>
    )
  }
)
AiMarkdownRenderer.displayName = 'AiMarkdownRenderer'
