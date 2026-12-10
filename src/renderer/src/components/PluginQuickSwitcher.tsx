import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, Puzzle, Search, Settings2 } from 'lucide-react'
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
    const [filterQuery, setFilterQuery] = useState('')
    const moreBtnRef = useRef<HTMLButtonElement | null>(null)

    useEffect(() => {
      setMenuOpen(false)
      setFilterQuery('')
    }, [activeId])

    useEffect(() => {
      if (!menuOpen) setFilterQuery('')
    }, [menuOpen])

    const enabledPlugins = useMemo(() => plugins.filter((p) => p.enabled), [plugins])

    // Keep the visible strip in the user's configured order. Opening a plugin must not
    // reshuffle the switcher; active tools outside the strip remain available in overflow.
    const quickPills = useMemo(() => {
      const limit = compact ? 2 : 3
      const ordered = [
        ...enabledPlugins.filter((p) => p.pinned),
        ...enabledPlugins.filter((p) => !p.pinned)
      ]
      return ordered.slice(0, limit)
    }, [enabledPlugins, compact])

    const overflowPlugins = useMemo(() => {
      if (enabledPlugins.length <= quickPills.length) return EMPTY_PLUGINS
      const quickIds = new Set(quickPills.map((q) => q.manifest.id))
      return enabledPlugins.filter((p) => !quickIds.has(p.manifest.id))
    }, [enabledPlugins, quickPills])
    const hasOverflow = overflowPlugins.length > 0
    const filteredOverflow = useMemo(() => {
      const q = filterQuery.trim().toLowerCase()
      if (!q) return overflowPlugins
      return overflowPlugins.filter((rec) => {
        const { name, shortName, description, id } = rec.manifest
        return (
          name.toLowerCase().includes(q) ||
          (shortName?.toLowerCase().includes(q) ?? false) ||
          description.toLowerCase().includes(q) ||
          id.toLowerCase().includes(q)
        )
      })
    }, [overflowPlugins, filterQuery])
    const activeInOverflow = useMemo(
      () => overflowPlugins.some((p) => p.manifest.id === activeId),
      [overflowPlugins, activeId]
    )

    if (!onSwitchPlugin && !onOpenPluginCenter) return null

    return (
      <div role="group" aria-label="切换工具" className="mv-plugin-switcher inline-flex min-w-0 max-w-full items-center gap-0.5 overflow-x-auto rounded-lg p-0.5 mv-thin-scroll">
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
                className={`px-2 text-caption rounded-md ${
                  isActive
                    ? 'bg-window hover:bg-window dark:bg-elevated dark:hover:bg-elevated text-primary hover:text-primary shadow-card border border-separator/80 font-semibold'
                    : 'text-secondary hover:text-primary hover:bg-window/60 dark:hover:bg-elevated/50 border border-transparent'
                }`}
              >
                <PluginIcon icon={rec.manifest.icon} className="w-3 h-3 shrink-0" active={isActive} />
                <span className="mv-plugin-switcher-label max-w-[74px] truncate">{label}</span>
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
              className={`px-2 text-caption rounded-md ${
                activeId === 'plugin-center'
                  ? 'bg-window hover:bg-window dark:bg-elevated dark:hover:bg-elevated text-accent hover:text-accent shadow-card border border-separator/80 font-semibold'
                  : 'text-secondary hover:text-primary hover:bg-window/60 dark:hover:bg-elevated/50 border border-transparent'
              }`}
            >
              <Puzzle className="w-3 h-3 shrink-0" strokeWidth={2} />
              <span className="mv-plugin-switcher-label">中心</span>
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
                className={`px-1.5 gap-0.5 text-caption rounded-md ${
                  menuOpen || activeInOverflow
                    ? 'bg-window hover:bg-window dark:bg-elevated dark:hover:bg-elevated text-accent hover:text-accent shadow-card border border-separator/80 font-semibold'
                    : 'text-secondary hover:text-primary hover:bg-window/60 dark:hover:bg-elevated/50 border border-transparent'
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
              widthClass="w-64"
              onClose={() => setMenuOpen(false)}
            >
              {overflowPlugins.length > 6 && (
                <div className="px-2 pt-1.5 pb-1">
                  <div className="flex items-center gap-1.5 h-7 px-2 rounded-md bg-subtle border border-separator/80 focus-within:border-accent/60 transition-colors duration-[var(--mv-dur-fast)]">
                    <Search className="w-3 h-3 text-tertiary shrink-0" strokeWidth={1.75} />
                    <input
                      type="text"
                      value={filterQuery}
                      onChange={(e) => setFilterQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && filteredOverflow.length > 0) {
                          e.preventDefault()
                          const target = filteredOverflow[0].manifest.id
                          setMenuOpen(false)
                          if (target !== activeId) onSwitchPlugin?.(target)
                        }
                      }}
                      placeholder={`搜索 ${overflowPlugins.length} 个插件…`}
                      className="w-full bg-transparent text-caption text-primary placeholder:text-tertiary focus:outline-none"
                      autoFocus
                    />
                  </div>
                </div>
              )}
              <MenuSection title={filterQuery.trim() ? `匹配插件 (${filteredOverflow.length})` : `更多已启用插件 (${overflowPlugins.length})`} />
              {filteredOverflow.length === 0 ? (
                <div className="px-3 py-3 text-center text-caption text-tertiary">没有匹配的插件</div>
              ) : (
                filteredOverflow.map((rec) => (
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
                ))
              )}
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
