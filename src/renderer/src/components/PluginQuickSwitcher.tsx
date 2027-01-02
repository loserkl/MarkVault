import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, Puzzle, Search, Settings2 } from 'lucide-react'
import type { InstalledPluginRecord } from '@shared/types'
import { shortcut } from '../data/shortcuts'
import { Button, MenuItem, MenuSection, MenuSeparator, PortalMenu, Tooltip, dismissActiveTooltip } from '../ui'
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
    const [menuScope, setMenuScope] = useState<'overflow' | 'all' | null>(null)
    const [filterQuery, setFilterQuery] = useState('')
    const moreBtnRef = useRef<HTMLButtonElement | null>(null)
    const collapsedBtnRef = useRef<HTMLButtonElement | null>(null)
    const menuOpen = menuScope !== null

    useEffect(() => {
      setMenuScope(null)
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
    const menuPlugins = menuScope === 'all' ? enabledPlugins : overflowPlugins
    const filteredMenuPlugins = useMemo(() => {
      const q = filterQuery.trim().toLowerCase()
      if (!q) return menuPlugins
      return menuPlugins.filter((rec) => {
        const { name, shortName, description, id } = rec.manifest
        return (
          name.toLowerCase().includes(q) ||
          (shortName?.toLowerCase().includes(q) ?? false) ||
          description.toLowerCase().includes(q) ||
          id.toLowerCase().includes(q)
        )
      })
    }, [menuPlugins, filterQuery])
    const activeInOverflow = useMemo(
      () => overflowPlugins.some((p) => p.manifest.id === activeId),
      [overflowPlugins, activeId]
    )

    if (!onSwitchPlugin && !onOpenPluginCenter) return null

    const menuAnchor = menuScope === 'all' ? collapsedBtnRef.current : moreBtnRef.current

    return (
      <div
        role="group"
        aria-label="切换工具"
        data-compact={compact ? 'true' : undefined}
        className="mv-plugin-switcher inline-flex shrink-0 items-center gap-0.5 rounded-lg p-0.5"
      >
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
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  dismissActiveTooltip()
                  e.currentTarget.blur()
                  if (!isActive) onSwitchPlugin?.(rec.manifest.id)
                }}
                className={`mv-plugin-switcher-pill px-2 text-caption rounded-md font-medium ${
                  isActive
                    ? 'bg-window hover:bg-window dark:bg-elevated dark:hover:bg-elevated text-primary hover:text-primary shadow-control border border-separator/80'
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
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                dismissActiveTooltip()
                e.currentTarget.blur()
                if (activeId !== 'plugin-center') onOpenPluginCenter()
              }}
              className={`mv-plugin-switcher-pill px-2 text-caption rounded-md font-medium ${
                activeId === 'plugin-center'
                  ? 'bg-window hover:bg-window dark:bg-elevated dark:hover:bg-elevated text-accent hover:text-accent shadow-control border border-separator/80'
                  : 'text-secondary hover:text-primary hover:bg-window/60 dark:hover:bg-elevated/50 border border-transparent'
              }`}
            >
              <Puzzle className="w-3 h-3 shrink-0" strokeWidth={1.75} />
              <span className="mv-plugin-switcher-label">中心</span>
            </Button>
          </Tooltip>
        )}

        {hasOverflow && (
          <Tooltip label={`切换其余 ${overflowPlugins.length} 个插件`}>
            <Button
              variant="plain"
              size="xs"
              ref={moreBtnRef}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                dismissActiveTooltip()
                setMenuScope((prev) => (prev === 'overflow' ? null : 'overflow'))
              }}
              aria-expanded={menuScope === 'overflow'}
              aria-label="更多插件"
              className={`mv-plugin-switcher-pill px-1.5 gap-0.5 text-caption rounded-md font-medium ${
                menuScope === 'overflow' || activeInOverflow
                  ? 'bg-window hover:bg-window dark:bg-elevated dark:hover:bg-elevated text-accent hover:text-accent shadow-control border border-separator/80'
                  : 'text-secondary hover:text-primary hover:bg-window/60 dark:hover:bg-elevated/50 border border-transparent'
              }`}
            >
              <ChevronDown
                className={`w-3.5 h-3.5 opacity-80 transition-transform duration-[var(--mv-dur-fast)] ${menuScope === 'overflow' ? 'rotate-180' : ''}`}
                strokeWidth={2}
              />
            </Button>
          </Tooltip>
        )}

        <Tooltip label="切换插件或打开插件中心">
          <Button
            variant="plain"
            size="xs"
            ref={collapsedBtnRef}
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              dismissActiveTooltip()
              setMenuScope((prev) => (prev === 'all' ? null : 'all'))
            }}
            aria-expanded={menuScope === 'all'}
            aria-label="切换插件"
            className={`mv-plugin-switcher-collapsed px-1.5 gap-0.5 text-caption rounded-md font-medium ${
              menuScope === 'all'
                ? 'bg-window hover:bg-window dark:bg-elevated dark:hover:bg-elevated text-accent hover:text-accent shadow-control border border-separator/80'
                : 'text-secondary hover:text-primary hover:bg-window/60 dark:hover:bg-elevated/50 border border-transparent'
            }`}
          >
            <Puzzle className="w-3 h-3 shrink-0" strokeWidth={1.75} />
            <ChevronDown
              className={`w-3 h-3 opacity-75 transition-transform duration-[var(--mv-dur-fast)] ${menuScope === 'all' ? 'rotate-180' : ''}`}
              strokeWidth={2}
            />
          </Button>
        </Tooltip>

        <PortalMenu
          open={menuOpen}
          anchorEl={menuAnchor}
          align="right"
          widthClass="w-64"
          onClose={() => setMenuScope(null)}
        >
          {menuPlugins.length > 6 && (
            <div className="px-2 pt-1.5 pb-1">
              <div className="flex items-center gap-1.5 h-7 px-2 rounded-md border border-separator bg-chrome text-tertiary focus-within:border-accent focus-within:bg-window focus-within:ring-2 focus-within:ring-accent/15 transition-colors">
                <Search className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                <input
                  type="text"
                  value={filterQuery}
                  onChange={(e) => setFilterQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                    if (e.key === 'Escape' && filterQuery.length > 0) {
                      e.preventDefault()
                      e.stopPropagation()
                      setFilterQuery('')
                      return
                    }
                    if (e.key === 'Enter' && filteredMenuPlugins.length > 0) {
                      e.preventDefault()
                      const target = filteredMenuPlugins[0].manifest.id
                      setMenuScope(null)
                      if (target !== activeId) onSwitchPlugin?.(target)
                    }
                  }}
                  placeholder={`搜索 ${menuPlugins.length} 个插件…`}
                  className="w-full bg-transparent text-caption text-primary placeholder:text-tertiary focus:outline-none select-text"
                />
              </div>
            </div>
          )}
          <MenuSection
            title={
              filterQuery.trim()
                ? `匹配插件 (${filteredMenuPlugins.length})`
                : menuScope === 'all'
                  ? `切换已启用插件 (${menuPlugins.length})`
                  : `更多已启用插件 (${menuPlugins.length})`
            }
          />
          {filteredMenuPlugins.length === 0 ? (
            <div className="px-3 py-3 text-center text-caption text-tertiary">没有匹配的插件</div>
          ) : (
            filteredMenuPlugins.map((rec) => (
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
      </div>
    )
  }
)
PluginQuickSwitcher.displayName = 'PluginQuickSwitcher'
