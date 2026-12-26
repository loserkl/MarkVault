import React, { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown, ClipboardPaste, Copy, FilePlus2, FileText, RotateCcw, X } from 'lucide-react'
import type { InstalledPluginRecord, PluginManifest } from '@shared/types'
import { isMarkdownFenceLanguage } from '@shared/markdownFence'
import type {
  PluginHandoffPayload,
  PluginInvocationContext,
  PluginNoteInsertOptions,
  PluginToAiTaskPreset
} from '@shared/workbenchTypes'
import { Button, IconButton, MenuItem, PluginSheet, PortalMenu } from '../../ui'
import { copyTextToClipboard, readTextFromClipboard } from '../../utils/clipboardWrite'
import { PluginQuickSwitcher } from '../PluginQuickSwitcher'

export interface WorkbenchToolProps {
  pluginId: string
  plugins: InstalledPluginRecord[]
  isMac?: boolean
  hasActiveNote: boolean
  activeNoteTitle?: string | null
  canCreateNote?: boolean
  initialText?: string | null
  invocationContext?: PluginInvocationContext | null
  handoff?: PluginHandoffPayload | null
  onConsumeHandoff?: (id: string) => void
  onOpenPluginWithHandoff?: (pluginId: string, handoff: PluginHandoffPayload) => Promise<boolean>
  onInstallManifest?: (manifest: PluginManifest) => Promise<boolean>
  onTogglePluginEnabled?: (pluginId: string, enabled: boolean) => Promise<void>
  onContentReady?: () => void
  onClose: () => void
  onSwitchPlugin: (id: string) => void
  onOpenPluginCenter: () => void
  onInsertToNote: (text: string, options?: PluginNoteInsertOptions) => Promise<boolean> | void
  onCreateNoteWithText: (title: string, text: string) => void
  onToast: (message: string, kind?: 'info' | 'success' | 'error') => void
}

/**
 * Applies editor-selected `initialText` into a workbench tool's primary input once per
 * distinct invocation without clobbering user edits on subsequent re-renders.
 */
export function useInitialToolText(
  initialText: string | null | undefined,
  apply: (text: string) => void
): void {
  const lastAppliedRef = useRef<string | null>(null)
  const applyRef = useRef(apply)
  applyRef.current = apply
  useEffect(() => {
    if (typeof initialText === 'string' && initialText.length > 0 && initialText !== lastAppliedRef.current) {
      lastAppliedRef.current = initialText
      applyRef.current(initialText)
    } else if (!initialText) {
      lastAppliedRef.current = null
    }
  }, [initialText])
}

export function WorkbenchLayout({
  pluginId,
  title,
  subtitle,
  icon,
  plugins,
  onClose,
  onSwitchPlugin,
  onOpenPluginCenter,
  onPrimary,
  onCopyResult,
  onFind,
  headerActions,
  hideSwitcher = false,
  hideHeaderPageGuide = false,
  toolbar,
  statusBar,
  flush = false,
  preventEscInEditable = false,
  children,
  actions
}: {
  pluginId: string
  title: string
  subtitle?: string
  icon?: ReactNode
  plugins: InstalledPluginRecord[]
  onClose: () => void
  onSwitchPlugin: (id: string) => void
  onOpenPluginCenter: () => void
  onPrimary?: () => void
  onCopyResult?: () => void
  onFind?: () => void
  headerActions?: ReactNode
  hideSwitcher?: boolean
  hideHeaderPageGuide?: boolean
  toolbar?: ReactNode
  statusBar?: ReactNode
  flush?: boolean
  preventEscInEditable?: boolean
  children: ReactNode
  actions?: ReactNode
}) {
  useEffect(() => {
    if (!onCopyResult) return
    const handleKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'c') {
        const sel = window.getSelection()?.toString() ?? ''
        if (sel.length > 0) return
        e.preventDefault()
        onCopyResult()
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [onCopyResult])

  return (
    <PluginSheet
      pluginId={pluginId}
      open
      title={title}
      subtitle={subtitle}
      icon={icon}
      hideHeaderPageGuide={hideHeaderPageGuide}
      preventEscInEditable={preventEscInEditable}
      onPrimary={onPrimary}
      onFind={onFind}
      onClose={onClose}
      headerExtra={
        hideSwitcher && !headerActions ? undefined : (
          <div className="flex items-center gap-2 min-w-0">
            {!hideSwitcher && (
              <PluginQuickSwitcher
                plugins={plugins}
                activeId={pluginId}
                compact={Boolean(headerActions)}
                onSwitchPlugin={onSwitchPlugin}
                onOpenPluginCenter={onOpenPluginCenter}
              />
            )}
            {headerActions}
          </div>
        )
      }
    >
      {toolbar && (
        <div className="mv-plugin-toolbar shrink-0 px-4 py-2 flex flex-wrap items-center gap-2">
          {toolbar}
        </div>
      )}
      {flush ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-window">{children}</div>
      ) : (
        <div className="mv-plugin-canvas flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-4 flex flex-col gap-3.5">
          {children}
        </div>
      )}
      {(actions || statusBar) && (
        <div className="mv-plugin-statusbar shrink-0 min-h-[38px] px-3.5 py-1.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex-1 min-w-[120px] flex items-center gap-2.5 text-caption text-tertiary tabular-nums overflow-hidden">
            {statusBar}
          </div>
          {actions && (
            <div data-guide-target="workbench-actions" className="ml-auto flex flex-wrap items-center gap-1.5 justify-end">
              {actions}
            </div>
          )}
        </div>
      )}
    </PluginSheet>
  )
}

export const PaneHeader: React.FC<{
  title: ReactNode
  badge?: ReactNode
  actions?: ReactNode
  className?: string
}> = ({ title, badge, actions, className = '' }) => (
  <div
    data-guide-pane={typeof title === 'string' ? title : undefined}
    className={`mv-plugin-pane-header h-[36px] shrink-0 px-3 flex items-center justify-between gap-2 overflow-hidden ${className}`}
  >
    <div className="flex items-center gap-1.5 min-w-0 flex-1 text-caption font-semibold tracking-[-0.01em] text-secondary">
      <span className="min-w-0 truncate">{title}</span>
      {badge !== undefined && badge !== null && badge !== false && (
        <span className="inline-flex items-center gap-1 shrink-0 whitespace-nowrap font-normal text-tertiary">
          {badge}
        </span>
      )}
    </div>
    {actions && <div className="flex items-center gap-1 shrink-0">{actions}</div>}
  </div>
)

export const workbenchFlushEditorClass =
  'min-h-0 min-w-0 w-full flex-1 resize-none bg-[var(--mv-code-card-bg)] px-3.5 py-2.5 text-footnote font-mono leading-relaxed text-primary focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed read-only:text-secondary select-text mv-thin-scroll'

export const workbenchFlushProseEditorClass =
  'min-h-0 min-w-0 w-full flex-1 resize-none bg-[var(--mv-code-card-bg)] px-3.5 py-2.5 text-body font-sans leading-relaxed text-primary focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed read-only:text-secondary select-text mv-thin-scroll'

export function formatWorkbenchError(error: unknown, fallback = '操作失败'): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  const cleaned = raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^(?:Type|Range|Syntax)?Error:\s*/i, '')
    .trim()
  return cleaned || fallback
}

export function formatByteCount(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

const MAX_HIGHLIGHT_CHARS = 32_000
const MAX_HIGHLIGHT_LINES = 500
const VIRTUALIZE_LINE_THRESHOLD = 350
const WRAP_PREVIEW_PAGE_LINES = 2_000
const CODE_LINE_HEIGHT = 21
const VIRTUAL_OVERSCAN = 24

function countCodeLinesFast(code: string): number {
  if (!code) return 0
  let count = 1
  let idx = -1
  while ((idx = code.indexOf('\n', idx + 1)) !== -1) count++
  return count
}

function sliceFirstLinesFast(code: string, maxLines: number): string {
  if (!code || maxLines <= 0) return ''
  let count = 0
  let pos = 0
  while (pos < code.length) {
    const nl = code.indexOf('\n', pos)
    if (nl === -1) return code
    count++
    if (count >= maxLines) return code.slice(0, nl)
    pos = nl + 1
  }
  return code
}

export const CodeBlockViewer: React.FC<{
  code: string
  language?: string
  wrap?: boolean
  showLineNumbers?: boolean
  emptyText?: string
  className?: string
}> = React.memo(
  ({ code, language = 'plaintext', wrap = false, showLineNumbers = true, emptyText = '暂无内容', className = '' }) => {
    const scrollRef = useRef<HTMLDivElement>(null)
    const [viewport, setViewport] = useState<{ scrollTop: number; height: number }>({
      scrollTop: 0,
      height: 560
    })
    const [wrapLineLimit, setWrapLineLimit] = useState(WRAP_PREVIEW_PAGE_LINES)

    const totalLineCount = useMemo(() => countCodeLinesFast(code), [code])
    const isLargeOutput = totalLineCount > VIRTUALIZE_LINE_THRESHOLD || code.length > MAX_HIGHLIGHT_CHARS
    const useSinglePreWrap = isLargeOutput && wrap
    const useVirtualizedRows = isLargeOutput && !wrap

    const rawLines = useMemo(() => {
      if (!code || useSinglePreWrap) return []
      return code.split('\n')
    }, [code, useSinglePreWrap])

    // Non-code tools share this layout. Load the syntax grammars only when
    // the current viewer actually needs them, leaving plain output usable.
    const [hljs, setHighlighter] = useState<typeof import('@shared/hljsCore').default>()
    const needsHighlight = !!code && !isLargeOutput && !!language && language !== 'plaintext' && totalLineCount <= MAX_HIGHLIGHT_LINES
    useEffect(() => {
      if (!needsHighlight || hljs) return
      let live = true
      void import('@shared/hljsCore').then(module => {
        if (live) setHighlighter(() => module.default)
      }).catch(() => undefined)
      return () => { live = false }
    }, [needsHighlight, hljs])
    const highlightedLines = useMemo(() => {
      if (!needsHighlight || !hljs) return null
      const safeLang = language && hljs.getLanguage(language) ? language : 'plaintext'
      if (safeLang === 'plaintext' || totalLineCount > MAX_HIGHLIGHT_LINES) {
        return null
      }
      try {
        const html = hljs.highlight(code, { language: safeLang, ignoreIllegals: true }).value
        // Split highlighted HTML carefully line-by-line keeping open spans balanced
        const htmlLines = html.split('\n')
        const openTags: string[] = []
        return htmlLines.map((line) => {
          const prefix = openTags.join('')
          const tagRe = /<(\/)?span(?:\s+class="([^"]*)")?>/g
          let match: RegExpExecArray | null
          while ((match = tagRe.exec(line)) !== null) {
            if (match[1]) {
              openTags.pop()
            } else {
              openTags.push(`<span class="${match[2] ?? ''}">`)
            }
          }
          const suffix = '</span>'.repeat(openTags.length)
          return prefix + line + suffix
        })
      } catch {
        return null
      }
    }, [code, language, needsHighlight, hljs, totalLineCount])

    useEffect(() => {
      if (!useVirtualizedRows) return
      const el = scrollRef.current
      if (!el) return
      let rafId: number | null = null
      const sync = () => {
        rafId = null
        setViewport((prev) =>
          prev.scrollTop === el.scrollTop && prev.height === el.clientHeight
            ? prev
            : { scrollTop: el.scrollTop, height: el.clientHeight || 560 }
        )
      }
      const onScroll = () => {
        if (rafId === null) rafId = window.requestAnimationFrame(sync)
      }
      sync()
      el.addEventListener('scroll', onScroll, { passive: true })
      const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onScroll) : null
      ro?.observe(el)
      return () => {
        el.removeEventListener('scroll', onScroll)
        ro?.disconnect()
        if (rafId !== null) window.cancelAnimationFrame(rafId)
      }
    }, [useVirtualizedRows])

    useEffect(() => {
      setWrapLineLimit(WRAP_PREVIEW_PAGE_LINES)
      if (scrollRef.current) {
        scrollRef.current.scrollTop = 0
      }
    }, [code])

    if (!code) {
      return (
        <div className={`flex-1 min-h-0 flex items-center justify-center text-caption text-tertiary ${className}`}>
          {emptyText}
        </div>
      )
    }

    // Large wrapped outputs progressively paginate lines (preventing 100k-line Chromium wrap layout stall)
    if (useSinglePreWrap) {
      const isTruncatedWrap = totalLineCount > wrapLineLimit
      const wrappedDisplay = isTruncatedWrap ? sliceFirstLinesFast(code, wrapLineLimit) : code
      return (
        <div
          ref={scrollRef}
          className={`flex-1 min-h-0 overflow-auto mv-thin-scroll bg-[var(--mv-code-card-bg)] select-text ${className}`}
        >
          <div className="sticky top-0 px-3.5 py-1 border-b border-separator/50 bg-list text-caption text-tertiary tabular-nums flex items-center justify-between gap-2">
            <span>
              大结果极速模式 · {totalLineCount.toLocaleString()} 行
              {isTruncatedWrap ? `（换行模式已显示前 ${wrapLineLimit.toLocaleString()} 行，关闭换行可 60fps 虚拟滚动浏览全部）` : ''}
            </span>
          </div>
          <pre className="mv-rich-code-pre m-0 px-3.5 py-2.5 text-footnote font-mono leading-[21px] text-primary whitespace-pre-wrap break-words">
            {wrappedDisplay}
          </pre>
          {isTruncatedWrap && (
            <div className="px-3.5 py-3 flex justify-center border-t border-separator/50">
              <Button
                size="xs"
                variant="secondary"
                onClick={() => setWrapLineLimit((n) => n + WRAP_PREVIEW_PAGE_LINES)}
              >
                加载更多（已显示 {wrapLineLimit.toLocaleString()} / {totalLineCount.toLocaleString()} 行）
              </Button>
            </div>
          )}
        </div>
      )
    }

    // Large unwrapped outputs use true fixed-height virtualized row windowing (60fps scroll, ~50 DOM nodes)
    if (useVirtualizedRows) {
      const startIdx = Math.max(0, Math.floor(viewport.scrollTop / CODE_LINE_HEIGHT) - VIRTUAL_OVERSCAN)
      const visibleCount = Math.ceil(viewport.height / CODE_LINE_HEIGHT) + VIRTUAL_OVERSCAN * 2
      const endIdx = Math.min(rawLines.length, startIdx + visibleCount)
      const topPad = startIdx * CODE_LINE_HEIGHT
      const bottomPad = Math.max(0, (rawLines.length - endIdx) * CODE_LINE_HEIGHT)
      const slice = rawLines.slice(startIdx, endIdx)

      return (
        <div
          ref={scrollRef}
          className={`flex-1 min-h-0 overflow-auto mv-thin-scroll bg-[var(--mv-code-card-bg)] select-text ${className}`}
        >
          <pre
            style={{ paddingTop: `${10 + topPad}px`, paddingBottom: `${10 + bottomPad}px` }}
            className="mv-rich-code-pre m-0 text-footnote font-mono leading-[21px] text-primary whitespace-pre"
          >
            {slice.map((rawLine, offset) => {
              const lineIdx = startIdx + offset
              return (
                <div key={lineIdx} className="flex h-[21px] min-w-max hover:bg-subtle-hover/50">
                  {showLineNumbers && (
                    <span className="mv-code-gutter shrink-0 w-12 pr-2.5 mr-3 text-right text-caption select-none tabular-nums">
                      {lineIdx + 1}
                    </span>
                  )}
                  <span className={`flex-1 min-w-0 pr-4 ${showLineNumbers ? '' : 'pl-3.5'}`}>
                    {rawLine || ' '}
                  </span>
                </div>
              )
            })}
          </pre>
        </div>
      )
    }

    return (
      <div
        ref={scrollRef}
        className={`flex-1 min-h-0 overflow-auto mv-thin-scroll bg-[var(--mv-code-card-bg)] select-text ${className}`}
      >
        <pre
          className={`mv-rich-code-pre m-0 py-2.5 text-footnote font-mono leading-[21px] text-primary ${
            wrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
          }`}
        >
          {rawLines.map((rawLine, idx) => {
            const html = highlightedLines?.[idx] ?? null
            return (
              <div key={idx} className={wrap ? 'flex hover:bg-subtle-hover/50' : 'flex min-w-max hover:bg-subtle-hover/50'}>
                {showLineNumbers && (
                  <span className="mv-code-gutter shrink-0 w-11 pr-2.5 mr-3 text-right text-caption select-none tabular-nums">
                    {idx + 1}
                  </span>
                )}
                {html !== null ? (
                  <span
                    className={`flex-1 min-w-0 pr-4 ${showLineNumbers ? '' : 'pl-3.5'}`}
                    dangerouslySetInnerHTML={{ __html: html || ' ' }}
                  />
                ) : (
                  <span className={`flex-1 min-w-0 pr-4 ${showLineNumbers ? '' : 'pl-3.5'}`}>
                    {rawLine || ' '}
                  </span>
                )}
              </div>
            )
          })}
        </pre>
      </div>
    )
  }
)
CodeBlockViewer.displayName = 'CodeBlockViewer'

export function resultForNote(text: string, pluginId: string, languageOverride?: string): string {
  const languages: Record<string, string> = {
    'builtin.sql-workbench': 'sql',
    'builtin.api-client': 'text',
    'builtin.log-analyzer': 'text',
    'builtin.data-converter': 'text',
    'builtin.data-compare': 'json',
    'builtin.cron-tool': 'text',
    'builtin.command-library': 'text',
    'builtin.document-diff': 'diff',
    'builtin.password-crypto': 'text',
    'builtin.color-studio': 'css',
    'builtin.text-studio': 'text',
    'builtin.calc-converter': 'text',
    'builtin.code-gen': 'java',
    'builtin.image-studio': 'text',
    'builtin.regex-lab': 'text',
    'builtin.net-url-studio': 'text',
    'builtin.json-extract': 'json',
    'builtin.table-paste': '',
    'builtin.image-stitch': '',
    'builtin.rich-paste': '',
    'builtin.text-redact': 'text',
    'builtin.scratch-note': '',
    'builtin.text-count': '',
    'builtin.list-reconcile': 'text',
    'builtin.amount-tax': 'text',
    'builtin.file-hash': 'text',
    'builtin.pomodoro-focus': '',
    'builtin.chinese-typography': '',
    'builtin.jwt-inspector': '',
    'builtin.uuid-mock': 'text'
  }
  const language = languageOverride === '' ? '' : (languageOverride ?? languages[pluginId])
  if (!language || isMarkdownFenceLanguage(language)) return text
  let backticks = 2
  let tildes = 2
  if (text.includes('```')) {
    for (const match of text.matchAll(/`{3,}/g)) backticks = Math.max(backticks, match[0].length)
  }
  if (text.includes('~~~')) {
    for (const match of text.matchAll(/~{3,}/g)) tildes = Math.max(tildes, match[0].length)
  }
  const fence = backticks <= tildes ? '`'.repeat(backticks + 1) : '~'.repeat(tildes + 1)
  return fence + language + '\n' + text + '\n' + fence
}

export function TextResultActions({
  text,
  getText,
  title,
  tool,
  language,
  disabled = false,
  compact = false,
  copyLabel = '复制结果'
}: {
  text: string
  /** Optional lazy text builder for 100k+ row outputs so export strings are built only on user click. */
  getText?: () => string
  title: string
  tool: WorkbenchToolProps
  language?: string
  disabled?: boolean
  compact?: boolean
  copyLabel?: string
}) {
  const [copied, setCopied] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const moreBtnRef = useRef<HTMLButtonElement | null>(null)
  const timerRef = useRef<number | null>(null)
  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
  }, [])
  const blocked = disabled || (!getText && !text)
  const resolvePayload = () => (getText ? getText() : text)
  const canInsert = tool.hasActiveNote
  const canCreate = tool.canCreateNote ?? tool.hasActiveNote
  const targetNoteLabel = tool.activeNoteTitle?.trim()
    ? `插入《${tool.activeNoteTitle.trim()}》`
    : '插入当前笔记'
  const noInsertTip = !canInsert ? '请先在主窗口打开一篇可编辑的笔记' : undefined
  const noCreateTip = !canCreate ? '请先在主窗口打开笔记仓库' : undefined
  const noAnyNoteTip = !canInsert && !canCreate ? '请先在主窗口打开笔记仓库' : undefined

  const handleCopy = () => {
    const payload = resolvePayload()
    if (!payload) return
    void copyTextToClipboard(payload).then((ok) => {
      if (!ok) {
        tool.onToast('复制失败', 'error')
        return
      }
      setCopied(true)
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => setCopied(false), 1400)
    })
  }

  if (compact) {
    return (
      <>
        <Button
          size="sm"
          variant="primary"
          disabled={blocked}
          icon={
            copied ? (
              <Check className="w-3.5 h-3.5" strokeWidth={2} />
            ) : (
              <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
            )
          }
          onClick={handleCopy}
        >
          {copied ? '已复制' : copyLabel}
        </Button>
        <Button
          ref={moreBtnRef}
          size="sm"
          variant="secondary"
          disabled={blocked || (!canInsert && !canCreate)}
          title={noAnyNoteTip ?? '发送到笔记'}
          onClick={() => setMenuOpen((v) => !v)}
        >
          <span>发到笔记</span>
          <ChevronDown
            className={`w-3.5 h-3.5 opacity-75 transition-transform duration-[var(--mv-dur-fast)] ${menuOpen ? 'rotate-180' : ''}`}
            strokeWidth={1.75}
          />
        </Button>
        <PortalMenu
          open={menuOpen}
          anchorEl={moreBtnRef.current}
          align="right"
          widthClass="w-44"
          onClose={() => setMenuOpen(false)}
        >
          <MenuItem
            icon={<FileText className="w-3.5 h-3.5" strokeWidth={1.75} />}
            label={targetNoteLabel}
            disabled={!canInsert}
            onSelect={() => {
              const payload = resolvePayload()
              if (payload) tool.onInsertToNote(resultForNote(payload, tool.pluginId, language))
            }}
          />
          <MenuItem
            icon={<FilePlus2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
            label="另存为新笔记"
            disabled={!canCreate}
            onSelect={() => {
              const payload = resolvePayload()
              if (payload) tool.onCreateNoteWithText(title, resultForNote(payload, tool.pluginId, language))
            }}
          />
        </PortalMenu>
      </>
    )
  }

  return (
    <>
      <Button
        size="sm"
        disabled={blocked}
        icon={
          copied ? (
            <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
          ) : (
            <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
          )
        }
        onClick={handleCopy}
      >
        {copied ? '已复制' : copyLabel}
      </Button>
      <Button
        size="sm"
        disabled={blocked || !canInsert}
        title={noInsertTip ?? targetNoteLabel}
        onClick={() => {
          const payload = resolvePayload()
          if (payload) tool.onInsertToNote(resultForNote(payload, tool.pluginId, language))
        }}
      >
        {targetNoteLabel}
      </Button>
      <Button
        size="sm"
        variant="primary"
        disabled={blocked || !canCreate}
        title={noCreateTip}
        onClick={() => {
          const payload = resolvePayload()
          if (payload) tool.onCreateNoteWithText(title, resultForNote(payload, tool.pluginId, language))
        }}
      >
        另存笔记
      </Button>
    </>
  )
}

export function downloadLocalFile(data: Blob, fileName: string) {
  const url = URL.createObjectURL(data)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 15_000)
}

/** Shared temporary checkmark copy feedback hook with automatic unmount cleanup */
export function useCopyFeedback(onToast?: (message: string, kind?: 'info' | 'success' | 'error') => void) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const timerRef = useRef<number | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }
  }, [])

  const copyText = useCallback(
    async (text: string, key = 'default', toastMsg = '') => {
      try {
        const ok = await copyTextToClipboard(text)
        if (!ok) {
          onToast?.('复制失败', 'error')
          return false
        }
        if (!mountedRef.current) {
          return true
        }
        setCopiedKey(key)
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current)
        }
        timerRef.current = window.setTimeout(() => {
          if (mountedRef.current) {
            setCopiedKey(null)
          }
        }, 1400)
        if (toastMsg) {
          onToast?.(toastMsg, 'success')
        }
        return true
      } catch {
        if (mountedRef.current) {
          onToast?.('复制失败，请检查剪贴板权限', 'error')
        }
        return false
      }
    },
    [onToast]
  )

  return { copiedKey, copyText }
}

/** Dismissible inline alert banner used across workbench tools */
export function WorkbenchErrorBanner({
  error,
  onDismiss
}: {
  error: string
  onDismiss?: () => void
}) {
  if (!error) return null
  return (
    <div
      role="alert"
      className="mv-slide-down shrink-0 bg-danger-soft text-danger px-3.5 py-2 text-caption border-b border-danger/20 flex items-center justify-between gap-2"
    >
      <span className="min-w-0 break-words">{error}</span>
      {onDismiss && (
        <IconButton size="xs" label="关闭错误提示" onClick={onDismiss}>
          <X className="w-3.5 h-3.5" strokeWidth={1.75} />
        </IconButton>
      )}
    </div>
  )
}

/** Shared Tab / Shift+Tab 2-space indentation handler for plain <textarea> code editors */
export function handleCodeEditorKeyDown(
  e: React.KeyboardEvent<HTMLTextAreaElement>,
  value: string,
  onChange: (next: string) => void
) {
  if (e.key !== 'Tab' || e.metaKey || e.ctrlKey || e.altKey) return
  e.preventDefault()
  const el = e.currentTarget
  const start = el.selectionStart
  const end = el.selectionEnd
  if (e.shiftKey) {
    const lineStart = value.lastIndexOf('\n', start - 1) + 1
    const prefix = value.slice(lineStart, lineStart + 2)
    const remove = prefix === '  ' ? 2 : prefix.startsWith(' ') || prefix.startsWith('\t') ? 1 : 0
    if (remove > 0) {
      const next = value.slice(0, lineStart) + value.slice(lineStart + remove)
      onChange(next)
      requestAnimationFrame(() => {
        el.selectionStart = Math.max(lineStart, start - remove)
        el.selectionEnd = Math.max(lineStart, end - remove)
      })
    }
    return
  }
  const next = `${value.slice(0, start)}  ${value.slice(end)}`
  onChange(next)
  requestAnimationFrame(() => {
    el.selectionStart = start + 2
    el.selectionEnd = start + 2
  })
}

const MAX_UNDO_SNAPSHOT_CHARS = 512_000

/** One-click clipboard paste button with subtle inline checkmark & unmount-safe async handling */
export function PasteClipboardButton({
  onPaste,
  onToast,
  label = '粘贴',
  title = '从剪贴板一键粘贴',
  size = 'xs',
  variant = 'plain'
}: {
  onPaste: (text: string) => void
  onToast?: (message: string, kind?: 'info' | 'success' | 'error') => void
  label?: string
  title?: string
  size?: 'xs' | 'sm'
  variant?: 'plain' | 'secondary'
}) {
  const [pasted, setPasted] = useState(false)
  const timerRef = useRef<number | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }
  }, [])

  const handlePaste = useCallback(async () => {
    try {
      const text = await readTextFromClipboard()
      if (!mountedRef.current) {
        return
      }
      if (!text || !text.trim()) {
        onToast?.('剪贴板暂无文本内容', 'info')
        return
      }
      onPaste(text)
      setPasted(true)
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
      }
      timerRef.current = window.setTimeout(() => {
        if (mountedRef.current) {
          setPasted(false)
        }
      }, 1200)
    } catch {
      if (mountedRef.current) {
        onToast?.('读取剪贴板失败，请直接使用 Cmd/Ctrl+V 粘贴', 'error')
      }
    }
  }, [onPaste, onToast])

  return (
    <Button
      size={size}
      variant={variant}
      title={title}
      icon={
        pasted ? (
          <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
        ) : (
          <ClipboardPaste className="w-3.5 h-3.5" strokeWidth={1.75} />
        )
      }
      onClick={() => void handlePaste()}
    >
      {pasted ? '已粘贴' : label}
    </Button>
  )
}

/** Reversible clear helper with bounded memory snapshot and immediate release once new input arrives */
export function useUndoableClear(
  value: string,
  onChange: (next: string) => void,
  onToast?: (message: string, kind?: 'info' | 'success' | 'error') => void
) {
  const [undoSnapshot, setUndoSnapshot] = useState<string | null>(null)
  const timerRef = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
    },
    []
  )

  // Release retained undo snapshot immediately once the user enters new content
  useEffect(() => {
    if (value && undoSnapshot !== null) {
      setUndoSnapshot(null)
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }
  }, [value, undoSnapshot])

  const clearWithUndo = useCallback(() => {
    if (!value) {
      return
    }
    onChange('')
    if (value.length > MAX_UNDO_SNAPSHOT_CHARS) {
      setUndoSnapshot(null)
      onToast?.('已清空大段内容（超出撤销缓存上限）', 'info')
      return
    }
    setUndoSnapshot(value)
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
    }
    timerRef.current = window.setTimeout(() => {
      setUndoSnapshot(null)
      timerRef.current = null
    }, 10_000)
  }, [value, onChange, onToast])

  const restoreCleared = useCallback(() => {
    if (undoSnapshot === null) {
      return
    }
    onChange(undoSnapshot)
    setUndoSnapshot(null)
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [undoSnapshot, onChange])

  const undoButton =
    undoSnapshot !== null ? (
      <Button
        size="xs"
        variant="plain"
        icon={<RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />}
        onClick={restoreCleared}
      >
        撤销清空
      </Button>
    ) : null

  return { clearWithUndo, restoreCleared, canUndoClear: undoSnapshot !== null, undoButton }
}

/**
 * Sends sanitized text material from a workbench plugin to the main AI Assistant panel
 * with explicit user confirmation before model transmission.
 */
export async function sendWorkbenchTextToAi(params: {
  sourcePluginId: string
  sourceLabel: string
  localSourceDetail?: string
  taskPreset: PluginToAiTaskPreset
  instruction: string
  itemLabel: string
  text: string
  onToast?: (message: string, kind?: 'info' | 'success' | 'error') => void
}): Promise<boolean> {
  const trimmed = params.text.trim()
  if (!trimmed) {
    params.onToast?.('当前没有可发送给 AI 的内容', 'info')
    return false
  }
  if (!window.api?.sendPluginMaterialToAi) {
    params.onToast?.('当前环境暂不支持发送到 AI 助手', 'error')
    return false
  }
  try {
    await window.api.sendPluginMaterialToAi({
      id: `wb-ai-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      sourcePluginId: params.sourcePluginId,
      sourceLabel: params.sourceLabel,
      ...(params.localSourceDetail ? { localSourceDetail: params.localSourceDetail } : {}),
      taskPreset: params.taskPreset,
      instruction: params.instruction,
      items: [
        {
          id: 'wb-item-1',
          label: params.itemLabel,
          text: trimmed.slice(0, 11_500)
        }
      ],
      createdAt: Date.now()
    })
    params.onToast?.('已送入 AI 助手，确认后即可发送', 'success')
    return true
  } catch (err) {
    params.onToast?.(err instanceof Error ? err.message : '发送到 AI 失败', 'error')
    return false
  }
}
