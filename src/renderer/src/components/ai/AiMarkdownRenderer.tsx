import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Brain, ChevronDown, ChevronRight } from 'lucide-react'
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
  onCopySuccess?: (msg: string) => void
}

function isDarkThemeActive(): boolean {
  return typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
}

/**
 * Memoized chunk container so completed top sections of a long AI response are never
 * re-parsed, DOM-replaced, or re-decorated while the trailing paragraph streams.
 */
const AiMarkdownChunk = React.memo<{ html: string; canInsert: boolean }>(
  ({ html, canInsert }) => {
    const chunkRef = useRef<HTMLDivElement | null>(null)
    useEffect(() => {
      const el = chunkRef.current
      if (!el) return
      const headers = el.querySelectorAll<HTMLElement>('.code-card-header')
      headers.forEach((header) => {
        const existingInsert = header.querySelector<HTMLButtonElement>('.mv-ai-code-insert-btn')
        if (!canInsert) {
          existingInsert?.remove()
          return
        }
        if (existingInsert) return
        const copyBtn = header.querySelector<HTMLButtonElement>('.code-copy-btn')
        if (!copyBtn) return
        const encoded = copyBtn.getAttribute('data-copy-code') ?? ''
        const lang = header.querySelector('.code-lang')?.textContent?.trim() ?? ''
        const wrap = document.createElement('span')
        wrap.className = 'mv-ai-code-actions'
        const insertBtn = document.createElement('button')
        insertBtn.type = 'button'
        insertBtn.className = 'code-copy-btn mv-ai-code-insert-btn'
        insertBtn.textContent = '插入'
        insertBtn.setAttribute('data-insert-code', encoded)
        insertBtn.setAttribute('data-insert-lang', lang)
        copyBtn.parentNode?.insertBefore(wrap, copyBtn)
        wrap.appendChild(insertBtn)
        wrap.appendChild(copyBtn)
      })
    }, [html, canInsert])

    return <div ref={chunkRef} dangerouslySetInnerHTML={{ __html: html }} />
  }
)
AiMarkdownChunk.displayName = 'AiMarkdownChunk'

export const AiMarkdownRenderer: React.FC<AiMarkdownRendererProps> = React.memo(
  ({ text, reasoning = '', streaming = false, canInsert = false, onInsertCode, onCopySuccess }) => {
    const containerRef = useRef<HTMLDivElement | null>(null)
    const [katexTick, setKatexTick] = useState(() => (getLoadedKatex() ? 1 : 0))
    const [thinkExpanded, setThinkExpanded] = useState<boolean | null>(null)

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
        return { chunks: [] as Array<{ key: string; html: string }>, hasMermaid: false, hasMath: false, versionKey: '' }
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

    const handleContentClick = (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null
      if (!target) return

      const insertBtn = target.closest<HTMLButtonElement>('.mv-ai-code-insert-btn')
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
            <button
              type="button"
              data-composite-row
              onClick={() => setThinkExpanded(!effectiveThinkOpen)}
              className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-caption text-secondary hover:text-primary transition-[color,background-color]"
            >
              <span className="inline-flex items-center gap-1.5 min-w-0">
                <Brain className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
                <span className="font-medium truncate">
                  {parsed.thinkingInProgress
                    ? '正在深度思考…'
                    : `思考过程（${parsed.reasoning.length.toLocaleString()} 字）`}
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
            {effectiveThinkOpen && (
              <div className="px-3 py-2 border-t border-separator/60 text-caption text-secondary leading-relaxed whitespace-pre-wrap break-words max-h-56 overflow-y-auto mv-thin-scroll font-sans">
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
              <AiMarkdownChunk key={chunk.key} html={chunk.html} canInsert={showInsertButton} />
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
