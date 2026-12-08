import React, { useEffect, useRef, useState } from 'react'
import { ExternalLink, Globe, Loader2, RotateCw } from 'lucide-react'
import type { InstalledPluginRecord, PluginManifest } from '@shared/types'
import { Button, PluginSheet } from '../ui'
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
  const lastPluginRef = useRef<PluginManifest | null>(plugin)
  if (plugin && plugin.webUrl) lastPluginRef.current = plugin
  const displayPlugin = plugin?.webUrl ? plugin : lastPluginRef.current

  useEffect(() => {
    setReloadKey(0)
    setIframeLoaded(false)
  }, [plugin?.id])

  useEffect(() => {
    if (!open || iframeLoaded) return
    const timer = window.setTimeout(() => setIframeLoaded(true), 2500)
    return () => window.clearTimeout(timer)
  }, [open, iframeLoaded, reloadKey, displayPlugin?.id])

  if (!displayPlugin || !displayPlugin.webUrl) return null

  const headerExtra = (
    <div className="flex items-center gap-2">
      <PluginQuickSwitcher
        plugins={plugins}
        activeId={displayPlugin.id}
        onSwitchPlugin={onSwitchPlugin}
        onOpenPluginCenter={onOpenPluginCenter}
      />
      <Button
        variant="secondary"
        size="sm"
        icon={<RotateCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
        onClick={() => {
          setIframeLoaded(false)
          setReloadKey((k) => k + 1)
        }}
      >
        刷新
      </Button>
      <Button
        variant="secondary"
        size="sm"
        icon={<ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />}
        onClick={() => window.open(displayPlugin.webUrl!, '_blank', 'noopener,noreferrer')}
      >
        浏览器打开
      </Button>
    </div>
  )

  return (
    <PluginSheet
      pluginId={displayPlugin.id}
      onPrimary={() => setReloadKey((value) => value + 1)}
      open={open}
      title={displayPlugin.name}
      subtitle={`${displayPlugin.webUrl} · 在线 Web 工具插件（沙箱内嵌视图）`}
      icon={<Globe className="w-4 h-4 text-accent" strokeWidth={2} />}
      closeOnBackdrop={false}
      preventEscInEditable
      maximizable
      headerExtra={headerExtra}
      onClose={onClose}
    >
      <div className="relative flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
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
          onLoad={() => setIframeLoaded(true)}
          sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-popups allow-modals"
          className={`flex-1 w-full h-full border-0 bg-window transition-opacity duration-150 ${
            iframeLoaded ? 'opacity-100' : 'opacity-0'
          }`}
        />
      </div>
    </PluginSheet>
  )
}
