import { getPluginPageGuide } from '../data/pageGuides'
import React, { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  BookmarkPlus,
  Check,
  Copy,
  FileCode2,
  FileInput,
  FilePlus2,
  FolderOpen,
  Globe,
  Loader2,
  Power,
  RotateCw,
  X,
  Zap
} from 'lucide-react'
import type { InstalledPluginRecord, PluginManifest } from '@shared/types'
import type { PluginHandoffPayload, WebToolPageState } from '@shared/workbenchTypes'
import { formatLocalHtmlDisplayPath, isLocalHtmlFileUrl } from '@shared/localHtmlUrl'
import { formatWebDocLinkMarkdown, isSameAsHomepageUrl } from '@shared/pluginCandidateHelpers'
import { getWebToolActionMeta } from '@shared/webToolActions'
import { Button, IconButton, PluginSheet, StandalonePluginContext } from '../ui'
import { copyTextToClipboard } from '../utils/clipboardWrite'
import { PluginQuickSwitcher } from './PluginQuickSwitcher'
import { WebToolActionDrawer } from './WebToolActionDrawer'

interface WebToolPluginModalProps {
  open: boolean
  plugin: PluginManifest | null
  loadPage?: boolean
  initialText?: string | null
  plugins?: InstalledPluginRecord[]
  hasActiveNote?: boolean
  activeNoteTitle?: string | null
  canCreateNote?: boolean
  onClose: () => void
  onSwitchPlugin?: (pluginId: string) => void
  onOpenPluginWithHandoff?: (targetId: string, payload: PluginHandoffPayload) => Promise<boolean>
  onOpenPluginCenter?: () => void
  onInsertToNote?: (markdown: string) => void | Promise<boolean | void>
  onCreateNoteWithText?: (title: string, contentMd: string) => void | Promise<boolean | void>
  onToast?: (message: string, kind?: 'info' | 'success' | 'error') => void
}

export const WebToolPluginModal: React.FC<WebToolPluginModalProps> = ({
  open,
  plugin,
  loadPage = true,
  initialText,
  plugins,
  hasActiveNote = false,
  activeNoteTitle = null,
  canCreateNote = false,
  onClose,
  onSwitchPlugin,
  onOpenPluginWithHandoff,
  onOpenPluginCenter,
  onInsertToNote,
  onCreateNoteWithText,
  onToast
}) => {
  const visible = useContext(StandalonePluginContext)?.visible ?? open
  const [pageState, setPageState] = useState<WebToolPageState>({ status: 'loading' })
  const [slow, setSlow] = useState(false)
  const [copiedUrl, setCopiedUrl] = useState(false)
  const [saveOpen, setSaveOpen] = useState(false)
  const [actionDrawerOpen, setActionDrawerOpen] = useState(false)
  const [drawerSnapshot, setDrawerSnapshot] = useState<{ url: string; title: string }>({ url: '', title: '' })
  const [saveTitle, setSaveTitle] = useState('')
  const [saveUrl, setSaveUrl] = useState('')
  const [saveVersion, setSaveVersion] = useState('')
  const [saveError, setSaveError] = useState('')
  const [saving, setSaving] = useState(false)
  const [keepAlive, setKeepAlive] = useState(false)
  const viewportRef = useRef<HTMLDivElement>(null)
  const copyTimerRef = useRef<number | null>(null)
  const lastPluginRef = useRef<PluginManifest | null>(plugin)
  if (plugin && plugin.webUrl) lastPluginRef.current = plugin
  const displayPlugin = plugin?.webUrl ? plugin : lastPluginRef.current

  useEffect(() => () => {
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
  }, [])

  useLayoutEffect(() => window.api.onWebToolState(setPageState), [])

  useEffect(() => {
    const id = displayPlugin?.id
    if (!id) return
    let active = true
    void window.api?.getWebToolKeepAlive?.(id)
      .then((value) => {
        if (active) setKeepAlive(Boolean(value))
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [displayPlugin?.id])

  useEffect(() => {
    if (!open || !visible) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
      const mod = (event.metaKey && !event.ctrlKey) || (event.ctrlKey && !event.metaKey)
      if (mod && event.shiftKey && !event.altKey && event.code === 'KeyW') {
        event.preventDefault()
        event.stopPropagation()
        void window.api?.destroyWebTool?.()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, visible])

  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (!open || !loadPage || !visible || !viewport) return
    let frame = 0
    let previousLayout = ''
    const update = () => {
      frame = 0
      const { x, y, width, height } = viewport.getBoundingClientRect()
      if (width <= 0 || height <= 0) return
      // 原生网页区域位于 DOM 上方，打开指引和菜单时让出该区域。
      const uncovered = !document.body.querySelector('#mv-boot-splash, [data-page-guide], .mv-portal-menu, [aria-modal="true"]')
      const layout = `${x},${y},${width},${height},${uncovered}`
      if (layout === previousLayout) return
      previousLayout = layout
      window.api.setWebToolLayout({ x, y, width, height }, uncovered)
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    const resize = new ResizeObserver(schedule)
    resize.observe(viewport)
    const overlays = new MutationObserver(schedule)
    overlays.observe(document.body, { childList: true, subtree: true })
    window.addEventListener('resize', schedule)
    update()
    return () => {
      if (frame) cancelAnimationFrame(frame)
      resize.disconnect()
      overlays.disconnect()
      window.removeEventListener('resize', schedule)
      window.api.setWebToolLayout(null, false)
    }
  }, [open, loadPage, visible])

  useEffect(() => {
    if (!loadPage || pageState.status !== 'loading') {
      setSlow(false)
      return
    }
    const timer = window.setTimeout(() => setSlow(true), 6000)
    return () => window.clearTimeout(timer)
  }, [loadPage, pageState])

  if (!displayPlugin || !displayPlugin.webUrl) return null
  const isLocalHtml = isLocalHtmlFileUrl(displayPlugin.webUrl)
  const address = pageState.url ?? displayPlugin.webUrl
  const displayAddress = isLocalHtml ? formatLocalHtmlDisplayPath(address) : address
  const isDevDocs = displayPlugin.id === 'web.devdocs'
  const dedicatedAction = getWebToolActionMeta(displayPlugin.id)
  const isHomepage = !isLocalHtml && isSameAsHomepageUrl(saveUrl || address, displayPlugin.webUrl)
  const saveActionLabel = isDevDocs ? '保存本条文档到…' : isLocalHtml ? '保存路径到笔记…' : '保存本页链接到…'
  const targetNoteLabel = activeNoteTitle ? `插入《${activeNoteTitle}》` : '插入笔记'

  const openDedicatedDrawer = async () => {
    setSaveOpen(false)
    let liveUrl = address
    let liveTitle = pageState.title?.trim() || displayPlugin.name
    try {
      const info = await window.api.getWebToolPageInfo?.()
      if (info?.url) liveUrl = info.url
      if (info?.title?.trim()) liveTitle = info.title.trim()
    } catch {
      // fallback
    }
    setDrawerSnapshot({ url: liveUrl, title: liveTitle })
    setActionDrawerOpen(true)
  }

  const openSavePanel = async () => {
    setActionDrawerOpen(false)
    setSaveError('')
    let liveUrl = address
    let liveTitle = pageState.title?.trim() || displayPlugin.name
    try {
      const info = await window.api.getWebToolPageInfo?.()
      if (info?.url) liveUrl = info.url
      if (info?.title?.trim()) liveTitle = info.title.trim()
    } catch {
      // fall back to latest pageState
    }
    setSaveUrl(liveUrl)
    setSaveTitle(liveTitle)
    setSaveVersion('')
    setSaveOpen(true)
  }

  const buildSaveResult = () =>
    formatWebDocLinkMarkdown({
      title: saveTitle,
      url: saveUrl,
      version: isDevDocs ? saveVersion : '',
      isHomepageSource: isHomepage
    })

  const handleCopyDocLink = async () => {
    const res = buildSaveResult()
    if (!res.ok) {
      setSaveError(res.error)
      return
    }
    setSaveError('')
    try {
      const ok = await copyTextToClipboard(res.markdown)
      if (!ok) {
        setSaveError('复制链接失败')
        return
      }
      onToast?.('已复制 Markdown 链接', 'success')
    } catch {
      setSaveError('复制链接失败')
    }
  }

  const handleInsertDocLink = async () => {
    if (!onInsertToNote || !hasActiveNote || saving) return
    const res = buildSaveResult()
    if (!res.ok) {
      setSaveError(res.error)
      return
    }
    setSaveError('')
    setSaving(true)
    try {
      const ok = await onInsertToNote(res.markdown)
      if (ok !== false) {
        setSaveOpen(false)
      }
    } finally {
      setSaving(false)
    }
  }

  const handleCreateNoteWithDocLink = async () => {
    if (!onCreateNoteWithText || !canCreateNote || saving) return
    const res = buildSaveResult()
    if (!res.ok) {
      setSaveError(res.error)
      return
    }
    setSaveError('')
    setSaving(true)
    try {
      const noteTitle = saveTitle.trim() || displayPlugin.name
      const body = `# ${noteTitle}\n\n${res.markdown}\n`
      const ok = await onCreateNoteWithText(noteTitle, body)
      if (ok !== false) {
        setSaveOpen(false)
      }
    } finally {
      setSaving(false)
    }
  }

  const reload = () => {
    setSlow(false)
    void window.api.reloadWebTool().catch(() =>
      setPageState({ status: 'error', message: '网页视图不可用，请重新打开插件' })
    )
  }
  const goBack = () => {
    void window.api?.goBackWebTool?.().catch(() => undefined)
  }
  const openExternal = async () => {
    if (window.api?.openWebToolExternal) {
      try {
        const opened = await window.api.openWebToolExternal()
        if (!opened && isLocalHtml) {
          onToast?.('找不到本地 HTML 文件，无法在外部打开', 'error')
        }
        return
      } catch {
        if (isLocalHtml) {
          onToast?.('外部打开本地 HTML 文件失败', 'error')
          return
        }
      }
    }
    try {
      const parsed = new URL(address)
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        window.open(parsed.toString(), '_blank', 'noopener,noreferrer')
      }
    } catch {
      // ignore invalid url
    }
  }
  const handleRevealLocalFile = async () => {
    try {
      const ok = await window.api?.revealWebToolLocalFile?.()
      if (!ok) {
        onToast?.('找不到该本地文件或其所在目录', 'error')
      }
    } catch {
      onToast?.('定位本地文件失败', 'error')
    }
  }
  const copyUrl = () => {
    void copyTextToClipboard(displayAddress).then((ok) => {
      if (!ok) return
      setCopiedUrl(true)
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => setCopiedUrl(false), 1400)
    })
  }

  const toggleKeepAlive = async () => {
    if (!displayPlugin?.id) return
    try {
      const next = await window.api.setWebToolKeepAlive(displayPlugin.id, !keepAlive)
      setKeepAlive(next)
      onToast?.(
        next ? '已开启后台保活，点 × 仅隐藏' : '已关闭后台保活，点 × 立即释放内存',
        'info'
      )
    } catch {
      onToast?.('更新保活设置失败', 'error')
    }
  }

  const destroyCurrentWebTool = () => {
    void window.api?.destroyWebTool?.()
  }

  return (
    <PluginSheet
      pluginId={displayPlugin.id}
      pageGuide={getPluginPageGuide(displayPlugin.id, displayPlugin.name, displayPlugin)}
      open={open}
      title={displayPlugin.name}
      icon={
        isLocalHtml ? (
          <FileCode2 className="w-4 h-4 text-accent" strokeWidth={2} />
        ) : (
          <Globe className="w-4 h-4 text-accent" strokeWidth={2} />
        )
      }
      closeOnBackdrop={false}
      preventEscInEditable
      maximizable
      closeLabel={keepAlive ? '隐藏到后台（保活中）' : '关闭并释放内存'}
      headerExtra={
        <PluginQuickSwitcher
          plugins={plugins}
          activeId={displayPlugin.id}
          onSwitchPlugin={onSwitchPlugin}
          onOpenPluginCenter={onOpenPluginCenter}
        />
      }
      onClose={onClose}
    >
      <div className="relative flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
        <div data-guide-target="web-tool-navigation" className="h-9 shrink-0 px-3 border-b border-separator/70 bg-list/50 dark:bg-sidebar/40 flex items-center gap-1.5">
          {pageState.canGoBack && (
            <IconButton size="xs" label="返回上一页" onClick={goBack}>
              <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          )}
          <IconButton size="xs" label={isLocalHtml ? '重新加载本地 HTML' : '重新加载网页'} onClick={reload}>
            <RotateCw className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          <div className="flex-1 min-w-0 h-6 px-2.5 rounded-md border border-separator/70 bg-window flex items-center gap-1.5 text-caption font-mono text-secondary">
            {isLocalHtml ? (
              <FileCode2 className="w-3 h-3 text-accent shrink-0" strokeWidth={1.75} />
            ) : (
              <Globe className="w-3 h-3 text-tertiary shrink-0" strokeWidth={1.75} />
            )}
            <span className="truncate select-text" title={displayAddress}>
              {displayAddress}
            </span>
          </div>
          <IconButton size="xs" label={isLocalHtml ? '复制本地文件路径' : '复制网址'} onClick={copyUrl}>
            {copiedUrl ? (
              <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
            ) : (
              <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
            )}
          </IconButton>
          {isLocalHtml && (
            <IconButton size="xs" label="在文件夹中显示本地 HTML" onClick={() => void handleRevealLocalFile()}>
              <FolderOpen className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          )}
          {dedicatedAction && (
            <Button
              size="xs"
              variant={actionDrawerOpen ? 'primary' : 'secondary'}
              icon={<BookmarkPlus className="w-3 h-3" strokeWidth={1.75} />}
              onClick={() => (actionDrawerOpen ? setActionDrawerOpen(false) : void openDedicatedDrawer())}
            >
              {dedicatedAction.actionLabel}
            </Button>
          )}
          <Button
            size="xs"
            variant={saveOpen ? 'primary' : 'secondary'}
            icon={<BookmarkPlus className="w-3 h-3" strokeWidth={1.75} />}
            onClick={() => (saveOpen ? setSaveOpen(false) : void openSavePanel())}
          >
            {saveActionLabel}
          </Button>
          <Button
            size="xs"
            variant="secondary"
            icon={<ArrowUpRight className="w-3 h-3" strokeWidth={1.75} />}
            onClick={() => void openExternal()}
          >
            浏览器打开
          </Button>
          <span className="h-3.5 w-px bg-separator/80 mx-0.5 shrink-0" aria-hidden="true" />
          <IconButton
            size="xs"
            active={keepAlive}
            label={keepAlive ? '后台保活：开（点 × 仅隐藏，下次秒开）' : '后台保活：关（点 × 立即释放内存）'}
            aria-pressed={keepAlive}
            data-web-tool-keep-alive={keepAlive ? 'on' : 'off'}
            onClick={() => void toggleKeepAlive()}
          >
            <Zap className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          {keepAlive && (
            <IconButton
              size="xs"
              danger
              label="彻底关闭并释放内存"
              shortcut="Mod+Shift+W"
              data-web-tool-force-close
              onClick={destroyCurrentWebTool}
            >
              <Power className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          )}
        </div>

        {actionDrawerOpen && dedicatedAction && (
          <WebToolActionDrawer
            pluginId={displayPlugin.id}
            pluginName={displayPlugin.name}
            homepageUrl={displayPlugin.webUrl}
            currentUrl={drawerSnapshot.url || address}
            currentTitle={drawerSnapshot.title || pageState.title || displayPlugin.name}
            initialText={initialText}
            hasActiveNote={hasActiveNote}
            activeNoteTitle={activeNoteTitle}
            canCreateNote={canCreateNote}
            onClose={() => setActionDrawerOpen(false)}
            onInsertToNote={onInsertToNote}
            onCreateNoteWithText={onCreateNoteWithText}
            onSwitchPlugin={onSwitchPlugin}
            onOpenPluginWithHandoff={onOpenPluginWithHandoff}
            onToast={onToast}
          />
        )}

        {saveOpen && (
          <div className="shrink-0 border-b border-separator bg-list/70 dark:bg-sidebar/60 px-3 py-2.5 space-y-2 text-caption">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-primary">
                {isDevDocs ? '保存文档条目到笔记' : isLocalHtml ? '保存本地 HTML 引用到笔记' : '保存网页链接到笔记'}
              </span>
              <IconButton size="xs" label="关闭保存面板" onClick={() => setSaveOpen(false)}>
                <X className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
            </div>
            {isHomepage && (
              <div className="rounded-md border border-warning/40 bg-warning-soft/60 px-2.5 py-1.5 text-warning">
                当前地址仍停留在站点首页，可手动粘贴具体条目链接，或仅作为「参考站点来源」保存（不会标为具体条目直达）。
              </div>
            )}
            {saveError && (
              <div className="rounded-md border border-danger/40 bg-danger-soft/60 px-2.5 py-1.5 text-danger">
                {saveError}
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 min-w-0">
                <span className="text-secondary">条目名称（可编辑）</span>
                <input
                  type="text"
                  value={saveTitle}
                  onChange={(e) => setSaveTitle(e.target.value)}
                  placeholder="输入文档标题…"
                  className="h-7 px-2 rounded-md border border-separator bg-window text-primary focus:outline-none focus:border-accent"
                />
              </label>
              <label className="flex flex-col gap-1 min-w-0">
                <span className="text-secondary">页面地址（含锚点片段）</span>
                <input
                  type="text"
                  value={saveUrl}
                  onChange={(e) => {
                    setSaveUrl(e.target.value)
                    setSaveError('')
                  }}
                  placeholder="https://…"
                  className="h-7 px-2 rounded-md border border-separator bg-window font-mono text-primary focus:outline-none focus:border-accent"
                />
              </label>
            </div>
            {isDevDocs && (
              <label className="flex items-center gap-2">
                <span className="text-secondary shrink-0">文档版本（可选，留空表示不标版本）：</span>
                <input
                  type="text"
                  value={saveVersion}
                  onChange={(e) => setSaveVersion(e.target.value)}
                  placeholder="例如 React 19 / PostgreSQL 16"
                  className="w-56 max-w-full h-7 px-2 rounded-md border border-separator bg-window text-primary focus:outline-none focus:border-accent"
                />
              </label>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <span className="text-tertiary truncate">
                目标：{hasActiveNote ? (activeNoteTitle ? `《${activeNoteTitle}》` : '当前笔记') : '主窗口当前无解锁笔记（可复制或新建笔记）'}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="xs"
                  variant="secondary"
                  icon={<Copy className="w-3 h-3" strokeWidth={1.75} />}
                  onClick={() => void handleCopyDocLink()}
                >
                  复制链接
                </Button>
                {canCreateNote && onCreateNoteWithText && (
                  <Button
                    size="xs"
                    variant="secondary"
                    disabled={saving}
                    icon={<FilePlus2 className="w-3 h-3" strokeWidth={1.75} />}
                    onClick={() => void handleCreateNoteWithDocLink()}
                  >
                    另存为新笔记
                  </Button>
                )}
                <Button
                  size="xs"
                  variant="primary"
                  disabled={!hasActiveNote || !onInsertToNote || saving}
                  title={hasActiveNote ? `保存到${activeNoteTitle ? `《${activeNoteTitle}》` : '当前笔记'}` : '请先在主窗口打开或解锁一篇笔记'}
                  icon={<FileInput className="w-3 h-3" strokeWidth={1.75} />}
                  onClick={() => void handleInsertDocLink()}
                >
                  {saving ? '保存中…' : targetNoteLabel}
                </Button>
              </div>
            </div>
          </div>
        )}

        <div ref={viewportRef} className="relative flex-1 min-h-0 overflow-hidden">
          {pageState.status === 'loading' && (
            <div role="status" className="absolute inset-0 flex items-center justify-center gap-2 px-4 text-center text-footnote text-secondary">
              <Loader2 className="w-4 h-4 shrink-0 animate-spin text-accent" strokeWidth={2} />
              <span>
                {slow
                  ? isLocalHtml
                    ? '本地页面加载较慢，可尝试重新加载或在浏览器中打开'
                    : '网页响应较慢，可尝试重新加载或在浏览器中打开'
                  : (isLocalHtml ? '正在加载本地 HTML：' : '正在加载 ') + displayPlugin.name + '…'}
              </span>
            </div>
          )}
          {pageState.status === 'error' && (
            <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center">
              <AlertCircle className="w-5 h-5 text-warning" strokeWidth={1.75} />
              <p className="text-body font-medium text-primary">
                {isLocalHtml ? '本地 HTML 加载失败' : '网页加载失败'}
              </p>
              <p className="text-caption text-secondary max-w-md break-all">{pageState.message}</p>
              <div className="flex items-center gap-2 pt-1">
                <Button size="sm" variant="secondary" onClick={reload}>重试</Button>
                {isLocalHtml && (
                  <Button
                    size="sm"
                    variant="plain"
                    icon={<FolderOpen className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    onClick={() => void handleRevealLocalFile()}
                  >
                    定位文件目录
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </PluginSheet>
  )
}
