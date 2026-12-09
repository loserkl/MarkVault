import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, Puzzle, Settings2 } from 'lucide-react'
import type { InstalledPluginRecord } from '@shared/types'
import { shortcut } from '../data/shortcuts'
import { Button, MenuItem, MenuSection, MenuSeparator, PortalMenu, Tooltip } from '../ui'
import { PluginIcon } from './PluginIcon'

interface PluginQuickSwitcherProps {
  plugins?: InstalledPluginRecord[]
  activeId: string
  compact?: boolean
  onSwitchPlugin?: (pluginId: string) => void
  onOpenPluginCenter?: () => void
}

/**
 * Compact header quick-switcher shared across all plugin workbenches so users
 * can hop between JSON / SQL IN / Dev Toolbox / installed plugins / Plugin Center
 * in 1 click without closing and reopening modals.
 */
const EMPTY_PLUGINS: InstalledPluginRecord[] = []

export const PluginQuickSwitcher: React.FC<PluginQuickSwitcherProps> = React.memo(
  ({ plugins = EMPTY_PLUGINS, activeId, compact = false, onSwitchPlugin, onOpenPluginCenter }) => {
    const [menuOpen, setMenuOpen] = useState(false)
    const moreBtnRef = useRef<HTMLButtonElement | null>(null)

    useEffect(() => {
      setMenuOpen(false)
    }, [activeId])

    const enabledPlugins = useMemo(() => plugins.filter((p) => p.enabled), [plugins])

    // Promote active plugin into visible strip whenever it would otherwise be hidden in overflow
    const quickPills = useMemo(() => {
      const limit = compact ? 4 : 5
      const ordered = [
        ...enabledPlugins.filter((p) => p.pinned),
        ...enabledPlugins.filter((p) => !p.pinned)
      ]
      const slice = ordered.slice(0, limit)
      if (slice.length >= limit && !slice.some((p) => p.manifest.id === activeId)) {
        const activeRecord = ordered.find((p) => p.manifest.id === activeId)
        if (activeRecord) {
          return [...slice.slice(0, limit - 1), activeRecord]
        }
      }
      return slice
    }, [enabledPlugins, activeId, compact])

    const overflowPlugins = useMemo(() => {
      if (enabledPlugins.length <= quickPills.length) return EMPTY_PLUGINS
      const quickIds = new Set(quickPills.map((q) => q.manifest.id))
      return enabledPlugins.filter((p) => !quickIds.has(p.manifest.id))
    }, [enabledPlugins, quickPills])
    const hasOverflow = overflowPlugins.length > 0
    const activeInOverflow = useMemo(
      () => overflowPlugins.some((p) => p.manifest.id === activeId),
      [overflowPlugins, activeId]
    )

    if (!onSwitchPlugin && !onOpenPluginCenter) return null

    return (
      <div role="group" aria-label="切换工具" className="mv-plugin-switcher inline-flex min-w-0 max-w-full items-center gap-0.5 overflow-x-auto rounded-md bg-subtle p-0.5 mv-thin-scroll">
        {quickPills.map((rec) => {
          const isActive = rec.manifest.id === activeId
          const label = rec.manifest.shortName || rec.manifest.name
          return (
            <Tooltip
              key={rec.manifest.id}
              label={isActive ? `当前：${rec.manifest.name}` : `切换到 ${rec.manifest.name}`}
              shortcut={isActive ? undefined : rec.manifest.shortcut}
            >
              <Button
                variant="plain"
                size="xs"
                type="button"
                aria-label={label}
                aria-pressed={isActive}
                onClick={() => {
                  if (!isActive) onSwitchPlugin?.(rec.manifest.id)
                }}
                className={`px-2 text-footnote ${
                  isActive
                    ? 'bg-window hover:bg-window dark:bg-elevated dark:hover:bg-elevated text-primary hover:text-primary shadow-card'
                    : 'text-secondary hover:text-primary hover:bg-window/60 dark:hover:bg-elevated/50'
                }`}
              >
                <PluginIcon icon={rec.manifest.icon} className="w-3 h-3 shrink-0" active={isActive} />
                <span className="mv-plugin-switcher-label max-w-[78px] truncate">{label}</span>
              </Button>
            </Tooltip>
          )
        })}

        {onOpenPluginCenter && (
          <Tooltip label="插件中心（管理与市场）" shortcut={shortcut('plugins')}>
            <Button
              variant="plain"
              size="xs"
              type="button"
              aria-label="插件中心"
              aria-pressed={activeId === 'plugin-center'}
              onClick={() => {
                if (activeId !== 'plugin-center') onOpenPluginCenter()
              }}
              className={`px-1.5 text-footnote ${
                activeId === 'plugin-center'
                  ? 'bg-window hover:bg-window dark:bg-elevated dark:hover:bg-elevated text-accent hover:text-accent shadow-card'
                  : 'text-secondary hover:text-primary hover:bg-window/60 dark:hover:bg-elevated/50'
              }`}
            >
              <Puzzle className="w-3 h-3 shrink-0" strokeWidth={2} />
              <span className="mv-plugin-switcher-label">插件</span>
            </Button>
          </Tooltip>
        )}

        {hasOverflow && (
          <>
            <Tooltip label={`切换其余 ${overflowPlugins.length} 个插件`}>
              <Button
                variant="plain"
                size="xs"
                ref={moreBtnRef}
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                aria-expanded={menuOpen}
                aria-label="更多插件"
                className={`px-1.5 gap-0.5 text-footnote ${
                  menuOpen || activeInOverflow
                    ? 'bg-window hover:bg-window dark:bg-elevated dark:hover:bg-elevated text-accent hover:text-accent shadow-card'
                    : 'text-secondary hover:text-primary hover:bg-window/60 dark:hover:bg-elevated/50'
                }`}
              >
                <span className="text-caption tabular-nums opacity-85">+{overflowPlugins.length}</span>
                <ChevronDown
                  className={`w-3 h-3 opacity-75 transition-transform duration-[var(--mv-dur-fast)] ${menuOpen ? 'rotate-180' : ''}`}
                  strokeWidth={2}
                />
              </Button>
            </Tooltip>

            <PortalMenu
              open={menuOpen}
              anchorEl={moreBtnRef.current}
              align="right"
              widthClass="w-60"
              onClose={() => setMenuOpen(false)}
            >
              <MenuSection title={`更多已启用插件 (${overflowPlugins.length})`} />
              {overflowPlugins.map((rec) => (
                <MenuItem
                  key={rec.manifest.id}
                  icon={<PluginIcon icon={rec.manifest.icon} className="w-3 h-3 shrink-0" active={rec.manifest.id === activeId} />}
                  label={rec.manifest.name}
                  shortcut={rec.manifest.shortcut}
                  checked={rec.manifest.id === activeId}
                  onSelect={() => {
                    if (rec.manifest.id !== activeId) onSwitchPlugin?.(rec.manifest.id)
                  }}
                />
              ))}
              {onOpenPluginCenter && (
                <>
                  <MenuSeparator />
                  <MenuItem
                    icon={<Settings2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    label="插件中心（管理与市场）…"
                    shortcut={shortcut('plugins')}
                    checked={activeId === 'plugin-center'}
                    onSelect={() => {
                      if (activeId !== 'plugin-center') onOpenPluginCenter()
                    }}
                  />
                </>
              )}
            </PortalMenu>
          </>
        )}
      </div>
    )
  }
)
PluginQuickSwitcher.displayName = 'PluginQuickSwitcher'
