import React, { useState } from 'react'
import { ExternalLink, Globe, RotateCw } from 'lucide-react'
import type { InstalledPluginRecord, PluginManifest } from '@shared/types'
import { Button, Sheet } from '../ui'
import { PLUGIN_SHEET_MAX_KEY, PluginQuickSwitcher } from './PluginQuickSwitcher'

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

  if (!plugin || !plugin.webUrl) return null

  const headerExtra = (
    <div className="flex items-center gap-2">
      <PluginQuickSwitcher
        plugins={plugins}
        activeId={plugin.id}
        onSwitchPlugin={onSwitchPlugin}
        onOpenPluginCenter={onOpenPluginCenter}
      />
      <Button
        variant="secondary"
        size="sm"
        icon={<RotateCw className="w-3.5 h-3.5" strokeWidth={1.85} />}
        onClick={() => setReloadKey((k) => k + 1)}
      >
        刷新
      </Button>
      <Button
        variant="secondary"
        size="sm"
        icon={<ExternalLink className="w-3.5 h-3.5" strokeWidth={1.85} />}
        onClick={() => window.open(plugin.webUrl!, '_blank', 'noopener,noreferrer')}
      >
        浏览器打开
      </Button>
    </div>
  )

  return (
    <Sheet
      open={open}
      title={plugin.name}
      subtitle={`${plugin.webUrl} · 在线 Web 工具插件（沙箱内嵌视图）`}
      icon={<Globe className="w-4 h-4 text-accent" strokeWidth={2} />}
      widthClass="max-w-[1240px] w-[94vw]"
      heightClass="h-[86vh]"
      closeOnBackdrop={false}
      preventEscInEditable
      maximizable
      maximizeStorageKey={PLUGIN_SHEET_MAX_KEY}
      headerExtra={headerExtra}
      onClose={onClose}
    >
      <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
        <iframe
          key={`${plugin.id}-${reloadKey}`}
          src={plugin.webUrl}
          title={plugin.name}
          sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-popups allow-modals"
          className="flex-1 w-full h-full border-0 bg-window"
        />
      </div>
    </Sheet>
  )
}
