import React, { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown, Copy, FilePlus2, FileText, X } from 'lucide-react'
import type { InstalledPluginRecord } from '@shared/types'
import hljs from '@shared/hljsCore'
import { Button, IconButton, MenuItem, PluginSheet, PortalMenu } from '../../ui'
import { PluginQuickSwitcher } from '../PluginQuickSwitcher'

export interface WorkbenchToolProps {
  pluginId: string
  plugins: InstalledPluginRecord[]
  hasActiveNote: boolean
  canCreateNote?: boolean
  onClose: () => void
  onSwitchPlugin: (id: string) => void
  onOpenPluginCenter: () => void
  onInsertToNote: (text: string) => void
  onCreateNoteWithText: (title: string, text: string) => void
  onToast: (message: string, kind?: 'info' | 'success' | 'error') => void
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
  onFind,
  headerActions,
  hideSwitcher = false,
  toolbar,
  statusBar,
  flush = false,
  preventEscInEditable = true,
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
  onFind?: () => void
  headerActions?: ReactNode
  hideSwitcher?: boolean
  toolbar?: ReactNode
  statusBar?: ReactNode
  flush?: boolean
  preventEscInEditable?: boolean
  children: ReactNode
  actions?: ReactNode
}) {
  return (
    <PluginSheet
      pluginId={pluginId}
      open
      title={title}
      subtitle={subtitle}
      icon={icon}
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
        <div className="mv-plugin-statusbar shrink-0 min-h-[42px] px-4 py-1.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0 text-caption text-tertiary tabular-nums">
            {statusBar}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-1.5 justify-end">{actions}</div>}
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
    className={`mv-plugin-pane-header h-[36px] shrink-0 px-3.5 flex items-center justify-between gap-2 ${className}`}
  >
    <div className="flex items-center gap-2 min-w-0 text-caption font-semibold tracking-[-0.01em] text-secondary">
      <span className="truncate">{title}</span>
      {badge}
    </div>
    {actions && <div className="flex items-center gap-1 shrink-0">{actions}</div>}
  </div>
)

export const PaneStatusBar: React.FC<{
  left?: ReactNode
  right?: ReactNode
  className?: string
}> = ({ left, right, className = '' }) => (
  <div
    className={`mv-plugin-statusbar h-[30px] shrink-0 px-3.5 flex items-center justify-between gap-2 text-caption text-tertiary tabular-nums ${className}`}
  >
    <div className="flex items-center gap-2 min-w-0 truncate">{left}</div>
    {right && <div className="flex items-center gap-2 shrink-0">{right}</div>}
  </div>
)

export const workbenchEditorClass =
  'min-h-36 min-w-0 w-full flex-1 resize-none rounded-lg bg-window border border-separator-strong p-3 text-body font-mono leading-relaxed text-primary focus:outline-none focus:ring-2 focus:ring-accent/30 disabled:opacity-50 disabled:cursor-not-allowed read-only:bg-subtle read-only:text-secondary select-text'

export const workbenchFlushEditorClass =
  'min-h-0 min-w-0 w-full flex-1 resize-none bg-[var(--mv-code-card-bg)] px-3.5 py-2.5 text-footnote font-mono leading-relaxed text-primary focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed read-only:text-secondary select-text mv-thin-scroll'

export const workbenchRowsEditorClass =
  'min-h-28 min-w-0 w-full resize-none rounded-lg bg-window border border-separator-strong p-3 text-footnote font-mono leading-relaxed text-primary focus:outline-none focus:ring-2 focus:ring-accent/30 disabled:opacity-50 disabled:cursor-not-allowed read-only:bg-subtle read-only:text-secondary select-text'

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

const MAX_HIGHLIGHT_CHARS = 120_000

export const CodeBlockViewer: React.FC<{
  code: string
  language?: string
  wrap?: boolean
  showLineNumbers?: boolean
  emptyText?: string
  className?: string
}> = React.memo(
  ({ code, language = 'plaintext', wrap = false, showLineNumbers = true, emptyText = '暂无内容', className = '' }) => {
    const highlightedLines = useMemo(() => {
      if (!code) return []
      const safeLang = language && hljs.getLanguage(language) ? language : 'plaintext'
      if (code.length > MAX_HIGHLIGHT_CHARS || safeLang === 'plaintext') {
        return code.split('\n').map((line) => ({ html: null as string | null, raw: line }))
      }
      try {
        const html = hljs.highlight(code, { language: safeLang, ignoreIllegals: true }).value
        // Split highlighted HTML carefully line-by-line keeping open spans balanced
        const rawLines = html.split('\n')
        const openTags: string[] = []
        return rawLines.map((line) => {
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
          return { html: prefix + line + suffix, raw: '' }
        })
      } catch {
        return code.split('\n').map((line) => ({ html: null as string | null, raw: line }))
      }
    }, [code, language])

    if (!code) {
      return (
        <div className={`flex-1 min-h-0 flex items-center justify-center text-caption text-tertiary ${className}`}>
          {emptyText}
        </div>
      )
    }

    return (
      <div
        className={`flex-1 min-h-0 overflow-auto mv-thin-scroll bg-[var(--mv-code-card-bg)] select-text ${className}`}
      >
        <pre
          className={`mv-rich-code-pre m-0 py-2.5 text-footnote font-mono leading-[21px] text-primary ${
            wrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
          }`}
        >
          {highlightedLines.map((line, idx) => (
            <div key={idx} className={wrap ? 'flex hover:bg-hover/40' : 'flex min-w-max hover:bg-hover/40'}>
              {showLineNumbers && (
                <span className="mv-code-gutter shrink-0 w-11 pr-2.5 mr-3 text-right text-caption select-none tabular-nums">
                  {idx + 1}
                </span>
              )}
              {line.html !== null ? (
                <span
                  className={`flex-1 pr-4 ${showLineNumbers ? '' : 'pl-3.5'}`}
                  dangerouslySetInnerHTML={{ __html: line.html || ' ' }}
                />
              ) : (
                <span className={`flex-1 pr-4 ${showLineNumbers ? '' : 'pl-3.5'}`}>
                  {line.raw || ' '}
                </span>
              )}
            </div>
          ))}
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
    'builtin.file-hash': 'text'
  }
  const language = languageOverride === '' ? '' : (languageOverride ?? languages[pluginId])
  if (!language) return text
  let backticks = 2
  let tildes = 2
  for (const match of text.matchAll(/`{3,}/g)) backticks = Math.max(backticks, match[0].length)
  for (const match of text.matchAll(/~{3,}/g)) tildes = Math.max(tildes, match[0].length)
  const fence = backticks <= tildes ? '`'.repeat(backticks + 1) : '~'.repeat(tildes + 1)
  return fence + language + '\n' + text + '\n' + fence
}

export function TextResultActions({
  text,
  title,
  tool,
  language,
  disabled = false,
  compact = false,
  copyLabel = '复制结果'
}: {
  text: string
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
  const blocked = disabled || !text
  const canInsert = tool.hasActiveNote
  const canCreate = tool.canCreateNote ?? tool.hasActiveNote
  const noInsertTip = !canInsert ? '请先在主窗口打开一篇可编辑的笔记' : undefined
  const noCreateTip = !canCreate ? '请先在主窗口打开笔记仓库' : undefined
  const noAnyNoteTip = !canInsert && !canCreate ? '请先在主窗口打开笔记仓库' : undefined

  const handleCopy = () => {
    void navigator.clipboard.writeText(text).then(
      () => {
        setCopied(true)
        tool.onToast('已复制到剪贴板', 'success')
        if (timerRef.current !== null) window.clearTimeout(timerRef.current)
        timerRef.current = window.setTimeout(() => setCopied(false), 1400)
      },
      () => tool.onToast('复制失败', 'error')
    )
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
          <ChevronDown className="w-3.5 h-3.5 opacity-75" strokeWidth={1.75} />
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
            label="插入当前笔记"
            disabled={!canInsert}
            onSelect={() => tool.onInsertToNote(resultForNote(text, tool.pluginId, language))}
          />
          <MenuItem
            icon={<FilePlus2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
            label="另存为新笔记"
            disabled={!canCreate}
            onSelect={() => tool.onCreateNoteWithText(title, resultForNote(text, tool.pluginId, language))}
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
        title={noInsertTip}
        onClick={() => tool.onInsertToNote(resultForNote(text, tool.pluginId, language))}
      >
        插入当前笔记
      </Button>
      <Button
        size="sm"
        variant="primary"
        disabled={blocked || !canCreate}
        title={noCreateTip}
        onClick={() => tool.onCreateNoteWithText(title, resultForNote(text, tool.pluginId, language))}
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

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    },
    []
  )

  const copyText = useCallback(
    async (text: string, key = 'default', toastMsg = '已复制到剪贴板') => {
      try {
        await navigator.clipboard.writeText(text)
        setCopiedKey(key)
        if (timerRef.current !== null) window.clearTimeout(timerRef.current)
        timerRef.current = window.setTimeout(() => setCopiedKey(null), 1400)
        if (toastMsg) onToast?.(toastMsg, 'success')
        return true
      } catch {
        onToast?.('复制失败，请检查剪贴板权限', 'error')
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
  onDismiss: () => void
}) {
  if (!error) return null
  return (
    <div
      role="alert"
      className="shrink-0 bg-danger-soft text-danger px-3.5 py-2 text-caption border-b border-danger/20 flex items-center justify-between gap-2"
    >
      <span className="min-w-0 break-words">{error}</span>
      <IconButton size="xs" label="关闭错误提示" onClick={onDismiss}>
        <X className="w-3.5 h-3.5" strokeWidth={1.75} />
      </IconButton>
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
