import React, { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Check, Copy, Globe, Loader2, RotateCw } from 'lucide-react'
import type { InstalledPluginRecord, PluginManifest } from '@shared/types'
import { Button, IconButton, PluginSheet } from '../ui'
import { PluginQuickSwitcher } from './PluginQuickSwitcher'

interface WebToolPluginModalProps {
  open: boolean
  plugin: PluginManifest | null
  plugins?: InstalledPluginRecord[]
  onClose: () => void
  onSwitchPlugin?: (pluginId: string) => void
  onOpenPluginCenter?: () => void
}

export const WebToolPluginModal: React.FC<WebToolPluginModalProps> = ({
  open,
  plugin,
  plugins,
  onClose,
  onSwitchPlugin,
  onOpenPluginCenter
}) => {
  const [reloadKey, setReloadKey] = useState(0)
  const [iframeLoaded, setIframeLoaded] = useState(false)
  const [timedOut, setTimedOut] = useState(false)
  const [copiedUrl, setCopiedUrl] = useState(false)
  const lastPluginRef = useRef<PluginManifest | null>(plugin)
  if (plugin && plugin.webUrl) lastPluginRef.current = plugin
  const displayPlugin = plugin?.webUrl ? plugin : lastPluginRef.current

  const reload = useCallback(() => {
    setIframeLoaded(false)
    setTimedOut(false)
    setReloadKey((k) => k + 1)
  }, [])

  useEffect(() => {
    setReloadKey(0)
    setIframeLoaded(false)
    setTimedOut(false)
  }, [plugin?.id])

  useEffect(() => {
    if (!open || iframeLoaded) return
    const timer = window.setTimeout(() => {
      setIframeLoaded(true)
      setTimedOut(true)
    }, 3500)
    return () => window.clearTimeout(timer)
  }, [open, iframeLoaded, reloadKey, displayPlugin?.id])

  if (!displayPlugin || !displayPlugin.webUrl) return null

  const openExternal = () => window.open(displayPlugin.webUrl!, '_blank', 'noopener,noreferrer')
  const copyUrl = () => {
    void navigator.clipboard.writeText(displayPlugin.webUrl!).then(() => {
      setCopiedUrl(true)
      window.setTimeout(() => setCopiedUrl(false), 1400)
    })
  }

  return (
    <PluginSheet
      pluginId={displayPlugin.id}
      onPrimary={reload}
      open={open}
      title={displayPlugin.name}
      subtitle="网页工具扩展"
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
        {/* Compact Browser Address Bar (eliminates duplicate ExternalLink collision in titlebar) */}
        <div className="h-9 shrink-0 px-3 border-b border-separator/70 bg-list/50 dark:bg-sidebar/40 flex items-center gap-1.5">
          <IconButton size="xs" label="重新加载网页" onClick={reload}>
            <RotateCw className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          <div className="flex-1 min-w-0 h-6 px-2.5 rounded-md border border-separator/70 bg-window flex items-center gap-1.5 text-caption font-mono text-secondary">
            <Globe className="w-3 h-3 text-tertiary shrink-0" strokeWidth={1.75} />
            <span className="truncate select-text" title={displayPlugin.webUrl}>
              {displayPlugin.webUrl}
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

        {timedOut && (
          <div className="shrink-0 px-3.5 py-1.5 border-b border-warning/25 bg-warning-soft/60 flex items-center justify-between gap-2 text-caption">
            <span className="text-secondary">
              如页面空白，可能该站点禁止内嵌（X-Frame-Options），可点击右侧在系统浏览器打开。
            </span>
            <Button size="xs" variant="secondary" onClick={openExternal}>
              立即在浏览器打开
            </Button>
          </div>
        )}

        <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
          {!iframeLoaded && (
            <div className="absolute inset-0 z-10 flex items-center justify-center gap-2 bg-window text-footnote text-secondary">
              <Loader2 className="w-4 h-4 animate-spin text-accent" strokeWidth={2} />
              <span>正在加载 {displayPlugin.name}…</span>
            </div>
          )}
          <iframe
            key={`${displayPlugin.id}-${reloadKey}`}
            src={displayPlugin.webUrl}
            title={displayPlugin.name}
            onLoad={() => {
              setIframeLoaded(true)
              setTimedOut(false)
            }}
            sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-popups allow-modals"
            className={`flex-1 w-full h-full border-0 bg-window transition-opacity duration-150 ${
              iframeLoaded ? 'opacity-100' : 'opacity-0'
            }`}
          />
        </div>
      </div>
    </PluginSheet>
  )
}
