import { Button } from '../../ui'
import React, { useMemo, useRef, useState } from 'react'
import {
  Braces,
  ChevronDown,
  Clock,
  Code,
  Database,
  FileText,
  Hash,
  Puzzle,
  Settings2,
  Sparkles,
  Table as TableIcon,
  Terminal,
  Upload,
  Wand2
} from 'lucide-react'
import type { InstalledPluginRecord, PluginIconName } from '@shared/types'
import { MenuItem, MenuSection, MenuSeparator, PortalMenu } from '../../ui'

interface PluginToolbarMenuProps {
  plugins: InstalledPluginRecord[]
  onOpenPlugin: (pluginId: string) => void
  onOpenPluginCenter: () => void
  onInstallPluginFromFile?: () => void
}

function renderMenuPluginIcon(icon: PluginIconName): React.ReactNode {
  const cls = 'w-3.5 h-3.5 shrink-0'
  switch (icon) {
    case 'braces':
      return <Braces className={`${cls} text-[var(--mv-fill-important)]`} strokeWidth={2} />
    case 'database':
      return <Database className={`${cls} text-accent`} strokeWidth={2} />
    case 'code':
      return <Code className={`${cls} text-accent`} strokeWidth={2} />
    case 'hash':
      return <Hash className={`${cls} text-warning`} strokeWidth={2} />
    case 'clock':
      return <Clock className={`${cls} text-secondary`} strokeWidth={2} />
    case 'table':
      return <TableIcon className={`${cls} text-success`} strokeWidth={2} />
    case 'terminal':
      return <Terminal className={`${cls} text-secondary`} strokeWidth={2} />
    case 'file-text':
      return <FileText className={`${cls} text-secondary`} strokeWidth={2} />
    case 'sparkles':
      return <Sparkles className={`${cls} text-accent`} strokeWidth={2} />
    default:
      return <Wand2 className={`${cls} text-[var(--mv-fill-important)]`} strokeWidth={2} />
  }
}

export const PluginToolbarMenu: React.FC<PluginToolbarMenuProps> = React.memo(
  ({ plugins, onOpenPlugin, onOpenPluginCenter, onInstallPluginFromFile }) => {
    const [open, setOpen] = useState(false)
    const btnRef = useRef<HTMLButtonElement | null>(null)

    const enabledPlugins = useMemo(() => plugins.filter((p) => p.enabled), [plugins])

    return (
      <>
        <Button variant="plain" size="sm"
          ref={btnRef}
          type="button"
          title="选择与管理插件 (⌘⇧P)"
          aria-label="选择插件"
          aria-expanded={open}
          data-active={open || undefined}
          onClick={() => setOpen((v) => !v)}
          className={`mv-plugin-toolbar-trigger h-7 px-2 rounded-md inline-flex items-center gap-1 text-caption font-medium transition-[color,background-color,border-color,box-shadow,transform,opacity] duration-[var(--mv-dur-fast)] active:scale-[0.97] shrink-0 ${
            open
              ? 'bg-accent-soft text-accent ring-1 ring-accent/25'
              : 'bg-subtle/75 text-secondary hover:bg-subtle-hover hover:text-primary'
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
                icon={renderMenuPluginIcon(rec.manifest.icon)}
                label={rec.manifest.name}
                shortcut={rec.manifest.shortcut}
                onSelect={() => onOpenPlugin(rec.manifest.id)}
              />
            ))
          )}

          <MenuSeparator />
          <MenuItem
            icon={<Settings2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
            label="插件中心（管理与市场）…"
            shortcut="Mod+Shift+P"
            onSelect={onOpenPluginCenter}
          />
          {onInstallPluginFromFile && (
            <MenuItem
              icon={<Upload className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label="从本地安装插件 (.json)…"
              onSelect={onInstallPluginFromFile}
            />
          )}
        </PortalMenu>
      </>
    )
  }
)
PluginToolbarMenu.displayName = 'PluginToolbarMenu'
