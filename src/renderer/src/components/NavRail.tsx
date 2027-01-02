import React, { lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  House, AlertTriangle, ArrowUpRight, Bell, CalendarDays, Check, FolderOpen, FolderTree, Search,
  NotebookPen, PanelLeftClose, PanelLeftOpen, Pencil, Puzzle, Settings, Sparkles, Star, Tags, Trash2, X, ArrowLeftRight
} from 'lucide-react'
import type { InstalledPluginRecord, PluginUsageSnapshot } from '@shared/types'
import { shortcut } from '../data/shortcuts'
import { usePref } from '../utils/prefs'
import { resolveTagColor } from '../utils/tagColor'
import { useToast } from '../ui'
import { FeatureBoundary } from '../ui/FeatureBoundary'
import { PluginIcon } from './PluginIcon'
import { Button, IconButton, MenuItem, MenuSection, MenuSeparator, PortalMenu, Tooltip } from '../ui'
import type { UnifiedSidebarProps } from './UnifiedSidebar'

const PluginRenameDialog = lazy(() => import('./PluginRenameDialog'))

type NavRailProps = Pick<UnifiedSidebarProps,
  'isMac' | 'tags' | 'stats' | 'selection' | 'onSelectNav' |
  'onRenameTag' | 'onDeleteTag' | 'onManageTags' | 'homeActive' | 'onOpenHome' |
  'aiHubActive' | 'onOpenAiHub' | 'onSwitchVault' | 'onOpenVaultInOs' |
  'dueReminderCount' | 'pendingReminderCount' | 'onOpenDailyNote' |
  'onOpenDailyHub' | 'plugins' | 'onOpenPluginCenter' | 'onOpenPlugin' | 'onOpenSettings'>

interface RailButtonProps {
  icon: React.ReactNode
  label: string
  active?: boolean
  current?: boolean
  count?: number
  danger?: boolean
  shortcut?: string
  pluginId?: string
  expanded?: boolean
  onClick: () => void
  onContextMenu?: (e: React.MouseEvent<HTMLButtonElement>) => void
}

const RailButton = React.forwardRef<HTMLButtonElement, RailButtonProps>(
  ({ icon, label, active, current = active, count = 0, danger, shortcut, pluginId, expanded, onClick, onContextMenu }, ref) => (
    <IconButton
      ref={ref}
      label={label}
      shortcut={shortcut}
      tooltipSide="right"
      active={active}
      aria-current={current ? 'page' : undefined}
      aria-expanded={expanded}
      data-danger={Boolean(danger)}
      data-plugin-id={pluginId}
      className="mv-rail-button"
      onClick={onClick}
      onContextMenu={onContextMenu}
    >
      <span className="mv-rail-icon" aria-hidden="true">{icon}</span>
      <span className="mv-rail-label" aria-hidden="true">{label}</span>
      {count > 0 && <span className="mv-rail-badge" data-danger={Boolean(danger)}>{count > 99 ? '99+' : count}</span>}
    </IconButton>
  )
)
RailButton.displayName = 'RailButton'

export const NavRail: React.FC<NavRailProps> = React.memo(({
  isMac, tags, stats, selection, homeActive, onOpenHome, aiHubActive = false, onOpenAiHub, onSelectNav, onRenameTag, onDeleteTag, onManageTags,
  onSwitchVault, onOpenVaultInOs,
  dueReminderCount = 0, pendingReminderCount = 0, onOpenDailyNote, onOpenDailyHub,
  plugins, onOpenPluginCenter, onOpenPlugin, onOpenSettings
}) => {
  const toast = useToast()
  const [railLabels, setRailLabels] = usePref('railLabels')
  const [tagMenuOpen, setTagMenuOpen] = useState(false)
  const [vaultMenuOpen, setVaultMenuOpen] = useState(false)
  const [frequentIds, setFrequentIds] = useState<readonly string[]>([])
  const [renamingTagId, setRenamingTagId] = useState<string | null>(null)
  const [renameTagText, setRenameTagText] = useState('')
  const [tagFilterQuery, setTagFilterQuery] = useState('')
  const [pluginMenu, setPluginMenu] = useState<{ id: string; anchor: HTMLElement; point: { x: number; y: number } } | null>(null)
  const [renamePluginId, setRenamePluginId] = useState<string | null>(null)
  const tagBtnRef = useRef<HTMLButtonElement | null>(null)
  const vaultBtnRef = useRef<HTMLButtonElement | null>(null)
  const railRef = useRef<HTMLElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const indicatorRef = useRef<HTMLSpanElement | null>(null)
  const filteredTags = useMemo(() => {
    const q = tagFilterQuery.trim().toLowerCase()
    return q ? tags.filter((t) => t.name.toLowerCase().includes(q)) : tags
  }, [tags, tagFilterQuery])
  const activeTags = useMemo(() => filteredTags.filter((t) => (t.noteCount ?? 0) > 0), [filteredTags])
  const unusedTags = useMemo(() => filteredTags.filter((t) => (t.noteCount ?? 0) === 0), [filteredTags])
  const vaultName = stats?.vaultPath ? stats.vaultPath.split(/[\\/]/).filter(Boolean).pop() : '笔记仓库'

  useEffect(() => {
    let acceptSnapshot = true
    const applyUsage = ({ frequentPluginIds }: PluginUsageSnapshot) => {
      setFrequentIds((previous) => previous.length === frequentPluginIds.length &&
        previous.every((id, index) => id === frequentPluginIds[index]) ? previous : frequentPluginIds)
    }
    const unsubscribe = window.api.onPluginUsageChanged((usage) => {
      acceptSnapshot = false
      applyUsage(usage)
    })
    void window.api.getPluginUsage().then((usage) => {
      if (acceptSnapshot) applyUsage(usage)
    }).catch(() => undefined)
    return () => {
      acceptSnapshot = false
      unsubscribe()
    }
  }, [])

  const frequentPlugins = useMemo(() => {
    const enabled = new Map(plugins.filter((plugin) => plugin.enabled).map((plugin) => [plugin.manifest.id, plugin]))
    const ranked: InstalledPluginRecord[] = []
    for (const id of frequentIds) {
      const plugin = enabled.get(id)
      if (plugin) {
        ranked.push(plugin)
      }
      enabled.delete(id)
    }
    return [...ranked, ...enabled.values()].slice(0, 4)
  }, [frequentIds, plugins])

  useLayoutEffect(() => {
    const rail = railRef.current
    const indicator = indicatorRef.current
    const scroll = scrollRef.current
    if (!rail || !indicator || !scroll) return
    let activeEl = rail.querySelector<HTMLElement>('[aria-current="page"]')
    let scrollRaf: number | null = null
    let instantTimer: number | null = null
    const update = (reselect = false, instant = false) => {
      if (reselect || !activeEl || !activeEl.isConnected) {
        activeEl = rail.querySelector<HTMLElement>('[aria-current="page"]')
      }
      if (!activeEl) {
        indicator.dataset.visible = 'false'
        return
      }
      if (instant) {
        indicator.dataset.instant = 'true'
        if (instantTimer !== null) window.clearTimeout(instantTimer)
        instantTimer = window.setTimeout(() => {
          instantTimer = null
          delete indicator.dataset.instant
        }, 80)
      } else {
        if (instantTimer !== null) {
          window.clearTimeout(instantTimer)
          instantTimer = null
        }
        delete indicator.dataset.instant
      }
      // Batch ALL layout reads BEFORE any DOM write to prevent Forced Synchronous Layout thrash
      const rect = activeEl.getBoundingClientRect()
      const viewport = scroll.getBoundingClientRect()
      const railTop = rail.getBoundingClientRect().top
      const center = rect.top + rect.height / 2
      const visible = !scroll.contains(activeEl) || (center >= viewport.top && center <= viewport.bottom)
      indicator.dataset.visible = String(visible)
      indicator.style.transform = `translate3d(0, ${center - railTop - 10}px, 0)`
    }
    const onResize = () => update(true, true)
    const onScroll = () => {
      if (scrollRaf !== null) return
      scrollRaf = window.requestAnimationFrame(() => {
        scrollRaf = null
        update(false, true)
      })
    }
    update(true, false)
    const observer = new ResizeObserver(onResize)
    observer.observe(rail)
    observer.observe(scroll)
    for (const group of rail.querySelectorAll('.mv-rail-group, .mv-rail-brand')) observer.observe(group)
    scroll.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      if (scrollRaf !== null) window.cancelAnimationFrame(scrollRaf)
      if (instantTimer !== null) window.clearTimeout(instantTimer)
      observer.disconnect()
      scroll.removeEventListener('scroll', onScroll)
    }
  }, [selection.type, stats?.conflictCount, homeActive, aiHubActive, railLabels])

  const submitRenameTag = async () => {
    if (!renamingTagId || !onRenameTag) {
      setRenamingTagId(null)
      return
    }
    const trimmed = renameTagText.trim()
    if (trimmed) {
      try { await onRenameTag(renamingTagId, trimmed) } catch (error) {
        toast({ kind: 'error', message: `重命名标签失败：${String(error)}，请重试` })
        return
      }
    }
    setRenamingTagId(null)
    setRenameTagText('')
  }

  return (
    <nav ref={railRef} className="mv-nav-rail" aria-label="工作台导航">
      <div className={`mv-rail-drag titlebar-drag ${isMac ? 'is-mac' : ''}`} />
      <div className="mv-rail-brand">
        <Tooltip label="MarkVault" side="right">
          <span className="mv-rail-brand-mark mv-brand-mark" role="img" aria-label="MarkVault"><NotebookPen aria-hidden="true" /></span>
        </Tooltip>
        <span className="mv-rail-label mv-rail-wordmark">MarkVault</span>
        <IconButton
          ref={vaultBtnRef}
          label={`切换笔记仓库 · ${vaultName}`}
          aria-label="切换笔记仓库"
          aria-haspopup="menu"
          aria-expanded={vaultMenuOpen}
          tooltipSide="right"
          className="titlebar-no-drag"
          size="xs"
          onClick={() => setVaultMenuOpen((open) => !open)}
        >
          <FolderOpen strokeWidth={1.75} />
        </IconButton>
      </div>
      <div ref={scrollRef} className="mv-rail-scroll mv-thin-scroll">
        <div className="mv-rail-group" role="group" aria-label="笔记管理">
          <RailButton icon={<House />} label="首页" shortcut={shortcut('home')} active={homeActive && !aiHubActive} onClick={onOpenHome} />
          <RailButton icon={<FolderTree />} label="笔记目录" active={!homeActive && !aiHubActive && (selection.type === 'tree' || selection.type === 'folder')} onClick={() => onSelectNav({ type: 'tree' })} />
          <RailButton icon={<Star />} label="收藏夹" active={!homeActive && !aiHubActive && selection.type === 'favorites'} onClick={() => onSelectNav({ type: 'favorites' })} />
          <RailButton ref={tagBtnRef} icon={<Tags />} label="标签筛选" active={!homeActive && !aiHubActive && selection.type === 'tag'} expanded={tagMenuOpen} onClick={() => setTagMenuOpen(v => !v)} />
        </div>
        <div className="mv-rail-separator" />
        <div className="mv-rail-group" role="group" aria-label="日常记录">
          {onOpenDailyNote && <RailButton icon={<CalendarDays />} label="今日日记" shortcut={shortcut('daily')} onClick={onOpenDailyNote} />}
          {onOpenDailyHub && <RailButton icon={<Bell />} label="日程提醒" shortcut={shortcut('reminders')} count={dueReminderCount || pendingReminderCount} danger={dueReminderCount > 0} onClick={onOpenDailyHub} />}
        </div>
        <div className="mv-rail-separator" />
        <div className="mv-rail-group" role="group" aria-label="常用插件">
          {onOpenAiHub && (
            <RailButton icon={<Sparkles />} label="AI 中心" active={aiHubActive} onClick={onOpenAiHub} />
          )}
          <RailButton icon={<Puzzle />} label="插件中心" shortcut={shortcut('plugins')} onClick={onOpenPluginCenter} />
          {frequentPlugins.map((record) => {
            const { manifest, builtin } = record
            const canRenameWeb = !builtin && manifest.kind === 'web-tool' && !manifest.aiAppGenerated
            return (
              <RailButton
                key={manifest.id}
                pluginId={manifest.id}
                icon={<PluginIcon icon={manifest.icon} colored={false} />}
                label={manifest.name}
                shortcut={manifest.id === 'builtin.screenshot-pin' ? shortcut('screenshotPin') : manifest.shortcut}
                onClick={() => onOpenPlugin(manifest.id)}
                onContextMenu={
                  manifest.id === 'builtin.screenshot-pin'
                    ? (event) => {
                        event.preventDefault()
                        onOpenPlugin('builtin.screenshot-pin:manager')
                      }
                    : canRenameWeb
                      ? (event) => {
                          event.preventDefault()
                          setPluginMenu({
                            id: manifest.id,
                            anchor: event.currentTarget,
                            point: { x: event.clientX, y: event.clientY }
                          })
                        }
                      : undefined
                }
              />
            )
          })}
        </div>
      </div>
      <div className="mv-rail-spacer" />
      <div className="mv-rail-group mv-rail-footer">
        {(stats?.conflictCount ?? 0) > 0 && <RailButton icon={<AlertTriangle />} label="同步冲突" active={!homeActive && !aiHubActive && selection.type === 'conflicts'} count={stats?.conflictCount} danger onClick={() => onSelectNav({ type: 'conflicts' })} />}
        <RailButton icon={<Trash2 />} label="废纸篓" active={!homeActive && !aiHubActive && selection.type === 'trash'} onClick={() => onSelectNav({ type: 'trash' })} />
        <div className="mv-rail-footer-row">
          <RailButton icon={<Settings />} label="设置" shortcut={shortcut('settings')} onClick={onOpenSettings} />
          <IconButton
            label={railLabels ? '收起导航栏' : '展开导航栏'}
            aria-expanded={railLabels}
            tooltipSide="right"
            className="mv-rail-button mv-rail-collapse-btn"
            onClick={() => setRailLabels(!railLabels)}
          >
            <span className="mv-rail-icon" aria-hidden="true">
              {railLabels ? <PanelLeftClose /> : <PanelLeftOpen />}
            </span>
          </IconButton>
        </div>
      </div>
      <span ref={indicatorRef} className="mv-rail-indicator" aria-hidden="true" />

        {/* Portal: Tag Filter Popover (cleanly separates active vs unused 0-count tags + inline search & rename) */}
        <PortalMenu
          open={tagMenuOpen}
          anchorEl={tagBtnRef.current}
          placement="right-start"
          widthClass="w-72"
          onClose={() => {
            setTagMenuOpen(false)
            setRenamingTagId(null)
            setTagFilterQuery('')
          }}
        >
          <div className="px-2.5 pt-1.5 pb-1.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-caption font-semibold text-secondary">标签筛选</span>
              <span className="rounded-full bg-subtle px-1.5 py-0.5 text-caption text-tertiary tabular-nums leading-none">
                {tags.length}
              </span>
            </div>
            {selection.type === 'tag' && (
              <Button
                type="button"
                variant="plain"
                size="xs"
                onClick={() => {
                  onSelectNav({ type: 'tree' })
                  setTagMenuOpen(false)
                }}
                className="text-accent hover:bg-accent-soft"
              >
                清除筛选
              </Button>
            )}
          </div>

          {tags.length >= 6 && (
            <div className="px-2 pb-1.5">
              <label className="flex items-center gap-1.5 h-7 px-2 rounded-md border border-separator bg-chrome text-tertiary focus-within:border-accent focus-within:bg-window focus-within:ring-2 focus-within:ring-accent/15 transition-colors">
                <Search className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                <input
                  data-escape-local={tagFilterQuery ? 'true' : undefined}
                  aria-label="筛选标签"
                  placeholder="快速查找标签…"
                  value={tagFilterQuery}
                  onChange={(e) => setTagFilterQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                    if (e.key === 'Escape' && tagFilterQuery) {
                      e.preventDefault()
                      e.stopPropagation()
                      setTagFilterQuery('')
                    }
                  }}
                  className="min-w-0 flex-1 bg-transparent text-caption text-primary placeholder:text-tertiary focus:outline-none select-text"
                />
                {tagFilterQuery && (
                  <IconButton size="xs" label="清空筛选" onClick={() => setTagFilterQuery('')}>
                    <X className="w-3 h-3" strokeWidth={2} />
                  </IconButton>
                )}
              </label>
            </div>
          )}

          <div className="max-h-72 overflow-y-auto mv-thin-scroll">
          {tags.length === 0 ? (
            <div className="px-3 py-5 text-center text-caption text-tertiary">
              暂无标签，可在笔记顶部添加
            </div>
          ) : filteredTags.length === 0 ? (
            <div className="px-3 py-5 text-center text-caption text-tertiary">
              未找到匹配「{tagFilterQuery}」的标签
            </div>
          ) : (
            <>
              {activeTags.length > 0 && (
                <div className="space-y-0.5 pb-1">
                  <MenuSection title="使用中" />
                  {activeTags.map((tag) => {
                    const isSelected = selection.type === 'tag' && selection.tagId === tag.id
                    if (renamingTagId === tag.id) {
                      return (
                        <div key={tag.id} className="flex items-center gap-1 px-1.5 py-1">
                          <input
                            autoFocus
                            data-escape-local="true"
                            value={renameTagText}
                            onChange={(e) => setRenameTagText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.nativeEvent.isComposing || e.keyCode === 229) return
                              if (e.key === 'Enter') {
                                e.preventDefault()
                                void submitRenameTag()
                              } else if (e.key === 'Escape') {
                                e.preventDefault()
                                e.stopPropagation()
                                setRenamingTagId(null)
                              }
                            }}
                            className="flex-1 min-w-0 h-7 px-2 text-footnote rounded-md border border-accent bg-window text-primary focus:outline-none select-text"
                          />
                          <IconButton size="xs"
                            type="button"
                            label="确认重命名"
                            onClick={() => void submitRenameTag()}
                          >
                            <Check className="w-3.5 h-3.5 text-accent" strokeWidth={2} />
                          </IconButton>
                          <IconButton size="xs"
                            type="button"
                            label="取消重命名"
                            onClick={() => setRenamingTagId(null)}
                          >
                            <X className="w-3.5 h-3.5" strokeWidth={2} />
                          </IconButton>
                        </div>
                      )
                    }
                    return (
                      <div
                        key={tag.id}
                        className="group flex items-center gap-1.5 pr-1.5 rounded-md hover:bg-subtle transition-colors"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          data-composite-row
                          onClick={() => {
                            onSelectNav(
                              isSelected ? { type: 'tree' } : { type: 'tag', tagId: tag.id }
                            )
                            setTagMenuOpen(false)
                          }}
                          className={`mv-keyboard-focus flex-1 min-w-0 h-8 px-2.5 flex items-center gap-2 rounded-md text-footnote text-left text-primary ${
                            isSelected ? 'font-medium' : ''
                          }`}
                        >
                          <span
                            className="mv-tag-dot shrink-0"
                            style={{ '--tag-color': resolveTagColor(tag) } as React.CSSProperties}
                            aria-hidden="true"
                          />
                          <span className="truncate flex-1">{tag.name}</span>
                          {isSelected && (
                            <Check className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={2} />
                          )}
                        </button>
                        <div className="relative flex items-center justify-end shrink-0">
                          <span className="px-1.5 py-0.5 rounded-full bg-subtle text-caption tabular-nums text-secondary leading-none transition-opacity duration-[var(--mv-dur-fast)] group-hover:opacity-0 group-focus-within:opacity-0">
                            {tag.noteCount ?? 0}
                          </span>
                          <div className="absolute right-0 flex items-center gap-0.5 opacity-0 pointer-events-none transition-opacity duration-[var(--mv-dur-fast)] group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto">
                            {onRenameTag && (
                              <IconButton size="xs"
                                type="button"
                                label={`重命名标签 ${tag.name}`}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setRenamingTagId(tag.id)
                                  setRenameTagText(tag.name)
                                }}
                              >
                                <Pencil className="w-3 h-3" strokeWidth={1.75} />
                              </IconButton>
                            )}
                            <IconButton size="xs" danger
                              type="button"
                              label={`删除标签 ${tag.name}`}
                              onClick={(e) => {
                                e.stopPropagation()
                                setTagMenuOpen(false)
                                void onDeleteTag(tag.id)
                              }}
                            >
                              <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                            </IconButton>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}

              {unusedTags.length > 0 && (
                <div className="space-y-0.5 pb-1">
                  {activeTags.length > 0 && <MenuSeparator />}
                  <MenuSection title="未使用" />
                  {unusedTags.map((tag) => (
                    <div
                      key={tag.id}
                      className="group flex items-center gap-1.5 pr-1.5 rounded-md hover:bg-subtle transition-colors"
                    >
                      <span className="flex-1 min-w-0 h-8 px-2.5 flex items-center gap-2 opacity-75">
                        <span
                          className="mv-tag-dot shrink-0"
                          style={{ '--tag-color': resolveTagColor(tag) } as React.CSSProperties}
                          aria-hidden="true"
                        />
                        <span className="truncate text-footnote text-secondary">{tag.name}</span>
                      </span>
                      <IconButton size="xs" danger
                        type="button"
                        label={`删除未使用标签 ${tag.name}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          void onDeleteTag(tag.id)
                        }}
                      >
                        <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                      </IconButton>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
          </div>
          <MenuSeparator />
          <MenuItem icon={<Tags className="w-4 h-4" strokeWidth={1.75} />} label="管理全部标签…" onSelect={onManageTags} />
        </PortalMenu>

        {/* Portal: Vault Menu */}
        <PortalMenu
          open={vaultMenuOpen}
          anchorEl={vaultBtnRef.current}
          placement="right-start"
          widthClass="w-52"
          onClose={() => setVaultMenuOpen(false)}
        >
          <MenuItem
            icon={<FolderOpen className="w-4 h-4" strokeWidth={1.75} />}
            label={isMac ? '在访达中显示仓库' : '在资源管理器中显示'}
            onSelect={onOpenVaultInOs}
          />
          <MenuSeparator />
          <MenuItem
            icon={<ArrowLeftRight className="w-4 h-4" strokeWidth={1.75} />}
            label="切换或恢复仓库…"
            onSelect={onSwitchVault}
          />
        </PortalMenu>

        {/* Portal: Frequent Web Plugin Context Menu */}
        {(() => {
          const menuPlugin = pluginMenu
            ? plugins.find(
                (p) => !p.builtin && p.manifest.kind === 'web-tool' && !p.manifest.aiAppGenerated && p.manifest.id === pluginMenu.id
              )
            : undefined
          const renamePlugin = renamePluginId
            ? plugins.find(
                (p) => !p.builtin && p.manifest.kind === 'web-tool' && !p.manifest.aiAppGenerated && p.manifest.id === renamePluginId
              )
            : undefined
          return (
            <>
              <PortalMenu
                open={Boolean(menuPlugin)}
                anchorEl={pluginMenu?.anchor}
                point={pluginMenu?.point}
                onClose={() => setPluginMenu(null)}
              >
                {menuPlugin && (
                  <>
                    <MenuSection title={menuPlugin.manifest.name} />
                    <MenuItem
                      icon={<ArrowUpRight size={14} strokeWidth={1.75} />}
                      label="打开插件"
                      onSelect={() => {
                        setPluginMenu(null)
                        onOpenPlugin(menuPlugin.manifest.id)
                      }}
                    />
                    <MenuItem
                      icon={<Pencil size={14} strokeWidth={1.75} />}
                      label="修改名称…"
                      onSelect={() => {
                        setPluginMenu(null)
                        setRenamePluginId(menuPlugin.manifest.id)
                      }}
                    />
                  </>
                )}
              </PortalMenu>
              {renamePlugin && (
                <FeatureBoundary>
                  <PluginRenameDialog
                    key={renamePlugin.manifest.id}
                    plugin={renamePlugin.manifest}
                    onClose={() => setRenamePluginId(null)}
                  />
                </FeatureBoundary>
              )}
            </>
          )
        })()}

    </nav>
  )
})
NavRail.displayName = 'NavRail'
