import { getPluginPageGuide } from '../data/pageGuides'
import React, { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AlertCircle, ArrowUpRight, Check, Copy, Globe, Loader2, RotateCw } from 'lucide-react'
import type { InstalledPluginRecord, PluginManifest } from '@shared/types'
import type { WebToolPageState } from '@shared/workbenchTypes'
import { Button, IconButton, PluginSheet, StandalonePluginContext } from '../ui'
import { PluginQuickSwitcher } from './PluginQuickSwitcher'

interface WebToolPluginModalProps {
  open: boolean
  plugin: PluginManifest | null
  loadPage?: boolean
  plugins?: InstalledPluginRecord[]
  onClose: () => void
  onSwitchPlugin?: (pluginId: string) => void
  onOpenPluginCenter?: () => void
}

export const WebToolPluginModal: React.FC<WebToolPluginModalProps> = ({
  open,
  plugin,
  loadPage = true,
  plugins,
  onClose,
  onSwitchPlugin,
  onOpenPluginCenter
}) => {
  const visible = useContext(StandalonePluginContext)?.visible ?? open
  const [pageState, setPageState] = useState<WebToolPageState>({ status: 'loading' })
  const [slow, setSlow] = useState(false)
  const [copiedUrl, setCopiedUrl] = useState(false)
  const viewportRef = useRef<HTMLDivElement>(null)
  const copyTimerRef = useRef<number | null>(null)
  const lastPluginRef = useRef<PluginManifest | null>(plugin)
  if (plugin && plugin.webUrl) lastPluginRef.current = plugin
  const displayPlugin = plugin?.webUrl ? plugin : lastPluginRef.current

  useEffect(() => () => {
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
  }, [])

  useLayoutEffect(() => window.api.onWebToolState(setPageState), [])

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
  const address = pageState.url ?? displayPlugin.webUrl

  const reload = () => {
    setSlow(false)
    void window.api.reloadWebTool().catch(() =>
      setPageState({ status: 'error', message: '网页视图不可用，请重新打开插件' })
    )
  }
  const openExternal = () => {
    try {
      const parsed = new URL(address)
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        window.open(parsed.toString(), '_blank', 'noopener,noreferrer')
      }
    } catch {
      // ignore invalid url
    }
  }
  const copyUrl = () => {
    void navigator.clipboard
      .writeText(address)
      .then(() => {
        setCopiedUrl(true)
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = window.setTimeout(() => setCopiedUrl(false), 1400)
      })
      .catch(() => undefined)
  }

  return (
    <PluginSheet
      pluginId={displayPlugin.id}
      pageGuide={getPluginPageGuide(displayPlugin.id, displayPlugin.name, displayPlugin)}
      open={open}
      title={displayPlugin.name}
      subtitle={displayPlugin.description || '在线工具'}
      icon={<Globe className="w-4 h-4 text-accent" strokeWidth={2} />}
      closeOnBackdrop={false}
      preventEscInEditable
      maximizable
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
          <IconButton size="xs" label="重新加载网页" onClick={reload}>
            <RotateCw className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          <div className="flex-1 min-w-0 h-6 px-2.5 rounded-md border border-separator/70 bg-window flex items-center gap-1.5 text-caption font-mono text-secondary">
            <Globe className="w-3 h-3 text-tertiary shrink-0" strokeWidth={1.75} />
            <span className="truncate select-text" title={address}>
              {address}
            </span>
          </div>
          <IconButton size="xs" label="复制网址" onClick={copyUrl}>
            {copiedUrl ? (
              <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
            ) : (
              <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
            )}
          </IconButton>
          <Button
            size="xs"
            variant="secondary"
            icon={<ArrowUpRight className="w-3 h-3" strokeWidth={1.75} />}
            onClick={openExternal}
          >
            浏览器打开
          </Button>
        </div>

        <div ref={viewportRef} className="relative flex-1 min-h-0 overflow-hidden">
          {pageState.status === 'loading' && (
            <div role="status" className="absolute inset-0 flex items-center justify-center gap-2 text-footnote text-secondary">
              <Loader2 className="w-4 h-4 animate-spin text-accent" strokeWidth={2} />
              <span>{slow ? '网页响应较慢，可尝试重新加载或在浏览器中打开' : '正在加载 ' + displayPlugin.name + '…'}</span>
            </div>
          )}
          {pageState.status === 'error' && (
            <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center">
              <AlertCircle className="w-5 h-5 text-warning" strokeWidth={1.75} />
              <p className="text-body font-medium text-primary">网页加载失败</p>
              <p className="text-caption text-secondary">{pageState.message}</p>
              <Button size="sm" variant="secondary" onClick={reload}>重试</Button>
            </div>
          )}
        </div>
      </div>
    </PluginSheet>
  )
}
