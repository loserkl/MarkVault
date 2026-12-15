// 编辑器的插件菜单可将选中文字交给所选工具处理。
import React, { useMemo, useRef, useState } from 'react'
import { ChevronDown, Puzzle, Settings2, Sparkles, Upload } from 'lucide-react'
import type { InstalledPluginRecord } from '@shared/types'
import { shortcut } from '../../data/shortcuts'
import { Button, MenuItem, MenuSection, MenuSeparator, PortalMenu, Tooltip } from '../../ui'
import { PluginIcon } from '../PluginIcon'

interface PluginToolbarMenuProps {
  plugins: InstalledPluginRecord[]
  onOpenPlugin: (pluginId: string) => void
  onOpenPluginCenter: () => void
  onInstallPluginFromFile?: () => void
}

export const PluginToolbarMenu: React.FC<PluginToolbarMenuProps> = React.memo(
  ({ plugins, onOpenPlugin, onOpenPluginCenter, onInstallPluginFromFile }) => {
    const [open, setOpen] = useState(false)
    const btnRef = useRef<HTMLButtonElement | null>(null)

    const enabledPlugins = useMemo(() => plugins.filter((p) => p.enabled), [plugins])

    return (
      <>
        <Tooltip label="选择与管理插件" shortcut={shortcut('plugins')}>
          <Button variant="plain" size="sm"
            ref={btnRef}
            type="button"
            aria-label="选择插件"
            aria-expanded={open}
            data-active={open || undefined}
            onClick={() => setOpen((v) => !v)}
            className={`mv-plugin-toolbar-trigger mv-editor-action h-7 px-2 rounded-md inline-flex items-center gap-1 text-caption font-medium transition-[color,transform,opacity] duration-[var(--mv-dur-fast)] active:scale-[0.97] shrink-0 ${
              open
                ? 'text-accent'
                : 'text-secondary hover:text-primary'
            }`}
          >
            <Puzzle
              className="w-3.5 h-3.5 text-[var(--mv-fill-important)] shrink-0"
              strokeWidth={2}
            />
            <span className="mv-editor-action-label">插件</span>
            <ChevronDown
              className={`w-3 h-3 opacity-70 transition-transform duration-[var(--mv-dur-fast)] ${
                open ? 'rotate-180' : ''
              }`}
              strokeWidth={2}
            />
          </Button>
        </Tooltip>

        <PortalMenu
          open={open}
          anchorEl={btnRef.current}
          align="right"
          widthClass="w-60"
          onClose={() => setOpen(false)}
        >
          <MenuSection title={`可用插件 (${enabledPlugins.length})`} />
          {enabledPlugins.length === 0 ? (
            <div className="px-3 py-2 text-caption text-tertiary">暂无已启用插件</div>
          ) : (
            enabledPlugins.map((rec) => (
              <MenuItem
                key={rec.manifest.id}
                icon={<PluginIcon icon={rec.manifest.icon} />}
                label={rec.manifest.name}
                shortcut={rec.manifest.shortcut}
                onSelect={() => onOpenPlugin(rec.manifest.id)}
              />
            ))
          )}

          <MenuSeparator />
          <MenuItem
            icon={<Sparkles className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />}
            label="AI 对话生成新扩展…"
            onSelect={() => {
              void window.api?.openPluginWindow?.('center', { initialText: '__ai_builder__' })
            }}
          />
          <MenuItem
            icon={<Settings2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
            label="插件中心（管理与市场）…"
            shortcut={shortcut('plugins')}
            onSelect={onOpenPluginCenter}
          />
          {onInstallPluginFromFile && (
            <MenuItem
              icon={<Upload className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label="从本地安装插件 (.json / .js)…"
              onSelect={onInstallPluginFromFile}
            />
          )}
        </PortalMenu>
      </>
    )
  }
)
PluginToolbarMenu.displayName = 'PluginToolbarMenu'
