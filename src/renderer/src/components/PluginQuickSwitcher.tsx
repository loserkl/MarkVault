import { Button } from '../ui'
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
  Wand2
} from 'lucide-react'
import type { InstalledPluginRecord, PluginIconName } from '@shared/types'
import { MenuItem, MenuSection, MenuSeparator, PortalMenu } from '../ui'

export const PLUGIN_SHEET_MAX_KEY = 'mv:pluginSheet:maximized'

interface PluginQuickSwitcherProps {
  plugins?: InstalledPluginRecord[]
  activeId: string
  onSwitchPlugin?: (pluginId: string) => void
  onOpenPluginCenter?: () => void
}

function renderIcon(icon: PluginIconName, active: boolean): React.ReactNode {
  const cls = 'w-3 h-3 shrink-0'
  if (active) {
    switch (icon) {
      case 'braces':
        return <Braces className={`${cls} text-accent`} strokeWidth={2} />
      case 'database':
        return <Database className={`${cls} text-accent`} strokeWidth={2} />
      case 'code':
        return <Code className={`${cls} text-accent`} strokeWidth={2} />
      case 'hash':
        return <Hash className={`${cls} text-accent`} strokeWidth={2} />
      case 'clock':
        return <Clock className={`${cls} text-accent`} strokeWidth={2} />
      case 'table':
        return <TableIcon className={`${cls} text-accent`} strokeWidth={2} />
      case 'terminal':
        return <Terminal className={`${cls} text-accent`} strokeWidth={2} />
      case 'file-text':
        return <FileText className={`${cls} text-accent`} strokeWidth={2} />
      case 'sparkles':
        return <Sparkles className={`${cls} text-accent`} strokeWidth={2} />
      default:
        return <Wand2 className={`${cls} text-accent`} strokeWidth={2} />
    }
  }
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

/**
 * Compact header quick-switcher shared across all plugin workbenches so users
 * can hop between JSON / SQL IN / Dev Toolbox / installed plugins / Plugin Center
 * in 1 click without closing and reopening modals.
 */
export const PluginQuickSwitcher: React.FC<PluginQuickSwitcherProps> = React.memo(
  ({ plugins = [], activeId, onSwitchPlugin, onOpenPluginCenter }) => {
    const [menuOpen, setMenuOpen] = useState(false)
    const moreBtnRef = useRef<HTMLButtonElement | null>(null)

    const enabledPlugins = useMemo(() => plugins.filter((p) => p.enabled), [plugins])

    const quickPills = useMemo(() => {
      const ordered = [
        ...enabledPlugins.filter((p) => p.pinned),
        ...enabledPlugins.filter((p) => !p.pinned)
      ]
      const base = ordered.slice(0, 3)
      if (activeId !== 'plugin-center') {
        const activeRec = ordered.find((p) => p.manifest.id === activeId)
        if (activeRec && !base.some((p) => p.manifest.id === activeId)) {
          return [...base.slice(0, 2), activeRec]
        }
      }
      return base
    }, [enabledPlugins, activeId])

    if (!onSwitchPlugin && !onOpenPluginCenter) return null

    const hasOverflow = enabledPlugins.length > quickPills.length

    return (
      <div className="hidden md:inline-flex items-center p-0.5 rounded-lg bg-black/[0.045] dark:bg-white/[0.06] gap-0.5 shrink-0">
        {quickPills.map((rec) => {
          const isActive = rec.manifest.id === activeId
          const label = rec.manifest.shortName || rec.manifest.name
          return (
            <Button variant="plain" size="sm"
              key={rec.manifest.id}
              type="button"
              onClick={() => {
                if (!isActive) onSwitchPlugin?.(rec.manifest.id)
              }}
              title={
                isActive
                  ? `当前：${rec.manifest.name}`
                  : `切换到 ${rec.manifest.name}${rec.manifest.shortcut ? ` (${rec.manifest.shortcut.replace('Mod+', '⌘')})` : ''}`
              }
              className={`h-6 px-2 rounded-md inline-flex items-center gap-1 text-footnote font-medium transition-[color,background-color,border-color,box-shadow,transform,opacity] ${
                isActive
                  ? 'bg-window dark:bg-elevated text-primary shadow-card'
                  : 'text-secondary hover:text-primary hover:bg-window/60 dark:hover:bg-elevated/50'
              }`}
            >
              {renderIcon(rec.manifest.icon, isActive)}
              <span className="max-w-[78px] truncate">{label}</span>
            </Button>
          )
        })}

        <Button variant="plain" size="sm"
          ref={moreBtnRef}
          type="button"
          onClick={() => setMenuOpen((v) => !v)}
          aria-expanded={menuOpen}
          title="切换其他插件或打开插件中心 (⌘⇧P)"
          className={`h-6 px-1.5 rounded-md inline-flex items-center gap-0.5 text-footnote font-medium transition-[color,background-color,border-color,box-shadow,transform,opacity] ${
            activeId === 'plugin-center' || menuOpen
              ? 'bg-window dark:bg-elevated text-accent shadow-card'
              : 'text-secondary hover:text-primary hover:bg-window/60 dark:hover:bg-elevated/50'
          }`}
        >
          <Puzzle className="w-3 h-3 shrink-0" strokeWidth={2} />
          {hasOverflow && (
            <span className="text-caption tabular-nums opacity-80">+{enabledPlugins.length - quickPills.length}</span>
          )}
          <ChevronDown
            className={`w-3 h-3 opacity-75 transition-transform duration-[var(--mv-dur-fast)] ${menuOpen ? 'rotate-180' : ''}`}
            strokeWidth={2}
          />
        </Button>

        <PortalMenu
          open={menuOpen}
          anchorEl={moreBtnRef.current}
          align="right"
          widthClass="w-60"
          onClose={() => setMenuOpen(false)}
        >
          <MenuSection title={`快速切换插件 (${enabledPlugins.length})`} />
          {enabledPlugins.length === 0 ? (
            <div className="px-3 py-2 text-caption text-tertiary">暂无已启用插件</div>
          ) : (
            enabledPlugins.map((rec) => (
              <MenuItem
                key={rec.manifest.id}
                icon={renderIcon(rec.manifest.icon, rec.manifest.id === activeId)}
                label={rec.manifest.name}
                shortcut={rec.manifest.shortcut}
                checked={rec.manifest.id === activeId}
                onSelect={() => {
                  if (rec.manifest.id !== activeId) onSwitchPlugin?.(rec.manifest.id)
                }}
              />
            ))
          )}
          {onOpenPluginCenter && (
            <>
              <MenuSeparator />
              <MenuItem
                icon={<Settings2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="插件中心（管理与市场）…"
                shortcut="Mod+Shift+P"
                checked={activeId === 'plugin-center'}
                onSelect={() => {
                  if (activeId !== 'plugin-center') onOpenPluginCenter()
                }}
              />
            </>
          )}
        </PortalMenu>
      </div>
    )
  }
)
PluginQuickSwitcher.displayName = 'PluginQuickSwitcher'
