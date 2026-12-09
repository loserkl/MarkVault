import React, { useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Activity, House, AlertTriangle, Bell, BookmarkPlus, CalendarDays, Camera, Check, CheckSquare,
  CircleHelp, FolderInput, FolderOpen, FolderTree, Hash,
  LayoutDashboard, LibraryBig, NotebookPen, Pencil, PictureInPicture2, Puzzle, Settings,
  SlidersHorizontal, Star, Tags, Trash2, Upload, Wrench, X,
  ArrowLeftRight, PanelLeftClose, PanelLeftOpen
} from 'lucide-react'
import { shortcut } from '../data/shortcuts'
import { TagPill, useToast } from '../ui'
import { PluginIcon } from './PluginIcon'
import { IconButton, MenuItem, MenuSection, MenuSeparator, PortalMenu, Tooltip } from '../ui'
import { usePref } from '../utils/prefs'
import type { UnifiedSidebarProps } from './UnifiedSidebar'

type NavRailProps = Pick<UnifiedSidebarProps,
  'isMac' | 'tags' | 'stats' | 'selection' | 'onSelectNav' |
  'onRenameTag' | 'onDeleteTag' | 'onManageTags' | 'homeActive' | 'onOpenHome' | 'onSwitchVault' | 'onOpenVaultInOs' |
  'onOpenHelp' |
  'dueReminderCount' | 'pendingReminderCount' | 'onOpenDailyNote' |
  'onOpenDailyHub' | 'onOpenVisualCenter' | 'onOpenInsights' | 'onOpenTasks' | 'pinnedPlugins' |
  'onOpenPluginCenter' | 'onOpenPlugin' | 'onToggleWidget' | 'onOpenSettings' |
  'onOpenTemplates' | 'onImportAny' | 'onImportFolder' | 'onImportZipFolder'>

interface RailButtonProps {
  icon: React.ReactNode
  label: string
  active?: boolean
  current?: boolean
  count?: number
  danger?: boolean
  shortcut?: string
  expanded?: boolean
  onClick: () => void
  onContextMenu?: (e: React.MouseEvent<HTMLButtonElement>) => void
}

const RailButton = React.forwardRef<HTMLButtonElement, RailButtonProps>(
  ({ icon, label, active, current = active, count = 0, danger, shortcut, expanded, onClick, onContextMenu }, ref) => (
    <IconButton
      ref={ref}
      label={label}
      shortcut={shortcut}
      tooltipSide="right"
      active={active}
      aria-current={current ? 'page' : undefined}
      aria-expanded={expanded}
      data-danger={Boolean(danger)}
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
  isMac, tags, stats, selection, homeActive, onOpenHome, onSelectNav, onRenameTag, onDeleteTag, onManageTags,
  onSwitchVault, onOpenVaultInOs, onOpenHelp,
  dueReminderCount = 0, pendingReminderCount = 0, onOpenDailyNote, onOpenDailyHub,
  onOpenVisualCenter, onOpenInsights, onOpenTasks, pinnedPlugins = [], onOpenPluginCenter, onOpenPlugin,
  onToggleWidget, onOpenSettings, onOpenTemplates, onImportAny, onImportFolder, onImportZipFolder
}) => {
  const toast = useToast()
  const [railLabels, setRailLabels] = usePref('railLabels')
  const [tagMenuOpen, setTagMenuOpen] = useState(false)
  const [vaultMenuOpen, setVaultMenuOpen] = useState(false)
  const [toolboxOpen, setToolboxOpen] = useState(false)
  const [renamingTagId, setRenamingTagId] = useState<string | null>(null)
  const [renameTagText, setRenameTagText] = useState('')
  const tagBtnRef = useRef<HTMLButtonElement | null>(null)
  const vaultBtnRef = useRef<HTMLButtonElement | null>(null)
  const toolboxBtnRef = useRef<HTMLButtonElement | null>(null)
  const railRef = useRef<HTMLElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const indicatorRef = useRef<HTMLSpanElement | null>(null)
  const activeTags = useMemo(() => tags.filter((t) => (t.noteCount ?? 0) > 0), [tags])
  const unusedTags = useMemo(() => tags.filter((t) => (t.noteCount ?? 0) === 0), [tags])
  const vaultName = stats?.vaultPath ? stats.vaultPath.split(/[\\/]/).filter(Boolean).pop() : '笔记仓库'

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
  }, [selection.type, stats?.conflictCount, homeActive])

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
          <span className="mv-rail-caption" aria-hidden="true">笔记</span>
          <RailButton icon={<House />} label="首页" shortcut={shortcut('home')} active={homeActive} onClick={onOpenHome} />
          <RailButton icon={<LibraryBig />} label="全部笔记" active={!homeActive && selection.type === 'all'} onClick={() => onSelectNav({ type: 'all' })} />
          <RailButton icon={<FolderTree />} label="文件目录" active={!homeActive && (selection.type === 'tree' || selection.type === 'folder')} onClick={() => onSelectNav({ type: 'tree' })} />
          <RailButton icon={<Star />} label="收藏夹" active={!homeActive && selection.type === 'favorites'} onClick={() => onSelectNav({ type: 'favorites' })} />
          <RailButton ref={tagBtnRef} icon={<Tags />} label="标签筛选" active={!homeActive && selection.type === 'tag'} expanded={tagMenuOpen} onClick={() => setTagMenuOpen(v => !v)} />
        </div>
        <div className="mv-rail-separator" />
        <div className="mv-rail-group" role="group" aria-label="日常记录">
          <span className="mv-rail-caption" aria-hidden="true">日常</span>
          {onOpenDailyNote && <RailButton icon={<CalendarDays />} label="今日日记" shortcut={shortcut('daily')} onClick={onOpenDailyNote} />}
          {onOpenDailyHub && <RailButton icon={<Bell />} label="日程提醒" shortcut={shortcut('reminders')} count={dueReminderCount || pendingReminderCount} danger={dueReminderCount > 0} onClick={onOpenDailyHub} />}
        </div>
        <div className="mv-rail-separator" />
        <div className="mv-rail-group" role="group" aria-label="管理与工具">
          <span className="mv-rail-caption" aria-hidden="true">管理</span>
          {onOpenVisualCenter && (
            <RailButton
              icon={<LayoutDashboard />}
              label="可视化管理"
              current={false}
              onClick={() => onOpenVisualCenter('memory')}
            />
          )}
          {onOpenPlugin && pinnedPlugins.some((p) => p.manifest.id === 'builtin.screenshot-pin') && (
            <RailButton
              icon={<Camera />}
              label="立即截图"
              shortcut={shortcut('screenshotPin')}
              current={false}
              onClick={() => onOpenPlugin('builtin.screenshot-pin')}
              onContextMenu={(e) => {
                e.preventDefault()
                onOpenPlugin('builtin.screenshot-pin:manager')
              }}
            />
          )}
          {onOpenPlugin && (
            <RailButton
              icon={<Wrench />}
              label="实用工具"
              current={false}
              onClick={() => onOpenPlugin('__last__')}
            />
          )}
          <RailButton ref={toolboxBtnRef} icon={<SlidersHorizontal />} label="辅助功能" active={toolboxOpen} current={false} expanded={toolboxOpen} onClick={() => setToolboxOpen(v => !v)} />
        </div>
      </div>
      <div className="mv-rail-spacer" />
      <div className="mv-rail-group mv-rail-footer">
        {(stats?.conflictCount ?? 0) > 0 && <RailButton icon={<AlertTriangle />} label="同步冲突" active={!homeActive && selection.type === 'conflicts'} count={stats?.conflictCount} danger onClick={() => onSelectNav({ type: 'conflicts' })} />}
        <RailButton icon={<Trash2 />} label="废纸篓" active={!homeActive && selection.type === 'trash'} onClick={() => onSelectNav({ type: 'trash' })} />
        <RailButton icon={<Settings />} label="偏好设置" shortcut={shortcut('settings')} onClick={() => onOpenSettings('general', false)} />
      </div>
      <span ref={indicatorRef} className="mv-rail-indicator" aria-hidden="true" />

      <PortalMenu open={toolboxOpen} anchorEl={toolboxBtnRef.current} placement="right-start" widthClass="w-[236px]" onClose={() => setToolboxOpen(false)}>
        <MenuSection title="辅助工具与看板" />
        {onToggleWidget && <MenuItem icon={<PictureInPicture2 className="w-4 h-4" />} label="桌面小工具" shortcut={shortcut('widget')} onSelect={onToggleWidget} />}
        {onOpenTasks && <MenuItem icon={<CheckSquare className="w-4 h-4" />} label="跨笔记待办汇总" onSelect={onOpenTasks} />}
        {onOpenInsights && <MenuItem icon={<Activity className="w-4 h-4" />} label="写作热力图与统计" onSelect={onOpenInsights} />}
        {(onOpenPlugin || onOpenPluginCenter) && <>
          <MenuSeparator />
          <MenuSection title="插件" />
          {onOpenPlugin && pinnedPlugins.map(rec => <MenuItem key={rec.manifest.id} icon={<PluginIcon icon={rec.manifest.icon} className="w-3.5 h-3.5 shrink-0" />} label={rec.manifest.id === 'builtin.screenshot-pin' ? '管理截图与贴图' : rec.manifest.name} shortcut={rec.manifest.id === 'builtin.screenshot-pin' ? undefined : rec.manifest.shortcut} onSelect={() => onOpenPlugin(rec.manifest.id === 'builtin.screenshot-pin' ? 'builtin.screenshot-pin:manager' : rec.manifest.id)} />)}
          {onOpenPluginCenter && <MenuItem icon={<Puzzle className="w-4 h-4" />} label="插件中心" shortcut={shortcut('plugins')} onSelect={onOpenPluginCenter} />}
        </>}
        <MenuSeparator />
        <MenuSection title="模板与导入" />
        <MenuItem icon={<BookmarkPlus className="w-4 h-4" />} label="笔记模板" onSelect={onOpenTemplates} />
        <MenuItem icon={<Upload className="w-4 h-4" />} label="导入文件…" onSelect={onImportAny} />
        <MenuItem icon={<FolderInput className="w-4 h-4" />} label="导入文件夹…" onSelect={onImportFolder} />
        {onImportZipFolder && <MenuItem icon={<Upload className="w-4 h-4" />} label="导入 ZIP…" onSelect={onImportZipFolder} />}
        <MenuSeparator />
        <MenuSection title="界面与帮助" />
        <MenuItem
          icon={railLabels ? <PanelLeftClose className="w-4 h-4" /> : <PanelLeftOpen className="w-4 h-4" />}
          label={railLabels ? '收起左侧导航文字' : '显示左侧导航文字'}
          onSelect={() => setRailLabels(!railLabels)}
        />
        {onOpenHelp && <MenuItem icon={<CircleHelp className="w-4 h-4" />} label="使用指南与快捷键" onSelect={onOpenHelp} />}
      </PortalMenu>

        {/* Portal: Tag Filter Popover (cleanly separates active vs unused 0-count tags + inline rename) */}
        <PortalMenu
          open={tagMenuOpen}
          anchorEl={tagBtnRef.current}
          placement="right-start"
          widthClass="w-56"
          onClose={() => {
            setTagMenuOpen(false)
            setRenamingTagId(null)
          }}
        >
          <div className="max-h-64 overflow-y-auto mv-thin-scroll">
          {tags.length === 0 ? (
            <div className="px-3 py-3 text-center text-caption text-tertiary">
              暂无标签，可在笔记顶部添加
            </div>
          ) : (
            <>
              {selection.type === 'tag' && (
                <>
                  <MenuItem
                    label="清除标签筛选"
                    onSelect={() => onSelectNav({ type: 'tree' })}
                  />
                  <MenuSeparator />
                </>
              )}
              {activeTags.length > 0 && (
                <>
                  <MenuSection title="按标签筛选" />
                  {activeTags.map((tag) => {
                    const isSelected = selection.type === 'tag' && selection.tagId === tag.id
                    if (renamingTagId === tag.id) {
                      return (
                        <div key={tag.id} className="flex items-center gap-1 px-1 py-0.5">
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
                            <Check className="w-3.5 h-3.5" strokeWidth={2} />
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
                        className="group flex items-center gap-1 pr-1 rounded-md hover:bg-subtle"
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
                          className="mv-keyboard-focus flex-1 min-w-0 h-7 px-2 flex items-center gap-1.5 rounded-md text-footnote text-left text-primary"
                        >
                          <span className="truncate flex-1"><TagPill tag={tag}/></span>
                          {isSelected && (
                            <Check className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={2} />
                          )}
                        </button>
                        <span className="group-hover:hidden group-focus-within:hidden pr-1.5 text-caption tabular-nums text-tertiary shrink-0">
                          {tag.noteCount ?? 0}
                        </span>
                        <div className="hidden group-hover:flex group-focus-within:flex items-center gap-0.5 shrink-0">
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
                    )
                  })}
                </>
              )}

              {unusedTags.length > 0 && (
                <>
                  {activeTags.length > 0 && <MenuSeparator />}
                  <MenuSection title="未使用标签" />
                  {unusedTags.map((tag) => (
                    <div
                      key={tag.id}
                      className="group flex items-center gap-1 pr-1 rounded-md hover:bg-subtle"
                    >
                      <span className="flex-1 min-w-0 h-7 px-2 flex items-center gap-1.5 text-caption text-tertiary">
                        <Hash className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                        <span className="truncate flex-1"><TagPill tag={tag}/></span>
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
                </>
              )}
            </>
          )}
          </div>
          <MenuSeparator />
          <MenuItem icon={<Tags size={16} />} label="管理标签…" onSelect={onManageTags} />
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

    </nav>
  )
})
NavRail.displayName = 'NavRail'
