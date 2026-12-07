import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Activity, House, AlertTriangle, Bell, BookmarkPlus, Braces, CalendarDays, Check, CheckSquare,
  CircleHelp, Clock, Code, Database, FileText, FolderInput, FolderOpen, FolderTree, Hash,
  LayoutGrid, LibraryBig, NotebookPen, Pencil, PictureInPicture2, Puzzle, Settings,
  Sparkles, Star, Table as TableIcon, Tags, Terminal, Trash2, Upload, Wand2, X,
  ArrowLeftRight
} from 'lucide-react'
import { shortcut } from '../data/shortcuts'
import { TagPill, useToast } from '../ui'
import type { PluginIconName } from '@shared/types'
import { IconButton, MenuItem, MenuSection, MenuSeparator, PortalMenu, Tooltip, useConfirm } from '../ui'
import { SyncStatusPill } from './SyncStatusPill'
import type { UnifiedSidebarProps } from './UnifiedSidebar'

type NavRailProps = Pick<UnifiedSidebarProps,
  'isMac' | 'tags' | 'stats' | 'syncStatus' | 'selection' | 'onSelectNav' |
  'onRenameTag' | 'onDeleteTag' | 'onManageTags' | 'homeActive' | 'onOpenHome' | 'onSwitchVault' | 'onOpenVaultInOs' |
  'onSyncNow' | 'onResumeSync' | 'onOpenSyncLogs' | 'onOpenHelp' |
  'dueReminderCount' | 'pendingReminderCount' | 'onOpenDailyNote' |
  'onOpenDailyHub' | 'onOpenInsights' | 'onOpenTasks' | 'pinnedPlugins' |
  'onOpenPluginCenter' | 'onOpenPlugin' | 'onToggleWidget' | 'onOpenSettings' |
  'onOpenTemplates' | 'onImportAny' | 'onImportFolder' | 'onImportZipFolder'>

function renderSidebarPluginIcon(icon: PluginIconName): React.ReactNode {
  const cls = 'w-3 h-3 shrink-0'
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
}

const RailButton = React.forwardRef<HTMLButtonElement, RailButtonProps>(
  ({ icon, label, active, current = active, count = 0, danger, shortcut, expanded, onClick }, ref) => (
    <IconButton
      ref={ref}
      label={label}
      shortcut={shortcut}
      tooltipSide="right"
      active={active}
      aria-current={current ? 'page' : undefined}
      aria-expanded={expanded}
      data-danger={Boolean(danger)}
      className="mv-rail-button titlebar-no-drag"
      onClick={onClick}
    >
      <span className="mv-rail-icon" aria-hidden="true">{icon}</span>
      <span className="mv-rail-label" aria-hidden="true">{label}</span>
      {count > 0 && <span className="mv-rail-badge" data-danger={Boolean(danger)}>{count > 99 ? '99+' : count}</span>}
    </IconButton>
  )
)
RailButton.displayName = 'RailButton'

export const NavRail: React.FC<NavRailProps> = React.memo(({
  isMac, tags, stats, syncStatus, selection, homeActive, onOpenHome, onSelectNav, onRenameTag, onDeleteTag, onManageTags,
  onSwitchVault, onOpenVaultInOs, onSyncNow, onResumeSync, onOpenSyncLogs, onOpenHelp,
  dueReminderCount = 0, pendingReminderCount = 0, onOpenDailyNote, onOpenDailyHub,
  onOpenInsights, onOpenTasks, pinnedPlugins = [], onOpenPluginCenter, onOpenPlugin,
  onToggleWidget, onOpenSettings, onOpenTemplates, onImportAny, onImportFolder, onImportZipFolder
}) => {
  const confirm = useConfirm()
  const toast = useToast()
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
    const update = () => {
      const active = rail.querySelector<HTMLElement>('[aria-current="page"]')
      if (!active) {
        indicator.dataset.visible = 'false'
        return
      }
      const rect = active.getBoundingClientRect()
      const viewport = scroll.getBoundingClientRect()
      const center = rect.top + rect.height / 2
      const visible = !scroll.contains(active) || (center >= viewport.top && center <= viewport.bottom)
      indicator.dataset.visible = String(visible)
      indicator.style.transform = `translateY(${center - rail.getBoundingClientRect().top - 10}px)`
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(rail)
    observer.observe(scroll)
    for (const group of rail.querySelectorAll('.mv-rail-group, .mv-rail-brand')) observer.observe(group)
    scroll.addEventListener('scroll', update, { passive: true })
    return () => {
      observer.disconnect()
      scroll.removeEventListener('scroll', update)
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
          <span className="mv-brand-mark mv-rail-brand-mark" aria-label="MarkVault"><NotebookPen /></span>
        </Tooltip>
        <span className="mv-rail-label mv-rail-wordmark">MarkVault</span>
        <Tooltip label={`当前仓库：${vaultName || 'MarkVault'}`} side="right">
          <button ref={vaultBtnRef} className="mv-rail-vault mv-keyboard-focus titlebar-no-drag" type="button" aria-label="切换笔记仓库" aria-expanded={vaultMenuOpen} onClick={() => setVaultMenuOpen(v => !v)}>
            {(vaultName || 'M').slice(0, 1).toUpperCase()}
          </button>
        </Tooltip>
      </div>
      <div ref={scrollRef} className="mv-rail-scroll mv-thin-scroll">
        <div className="mv-rail-group" role="group" aria-label="笔记管理">
          <RailButton icon={<House />} label="首页" shortcut={shortcut('home')} active={homeActive} onClick={onOpenHome} />
          <RailButton icon={<LibraryBig />} label="全部笔记" active={!homeActive && selection.type === 'all'} onClick={() => onSelectNav({ type: 'all' })} />
          <RailButton icon={<FolderTree />} label="文件目录" active={!homeActive && (selection.type === 'tree' || selection.type === 'folder')} onClick={() => onSelectNav({ type: 'tree' })} />
          <RailButton icon={<Star />} label="收藏夹" active={!homeActive && selection.type === 'favorites'} onClick={() => onSelectNav({ type: 'favorites' })} />
          <RailButton ref={tagBtnRef} icon={<Tags />} label="标签筛选" active={!homeActive && selection.type === 'tag'} expanded={tagMenuOpen} onClick={() => setTagMenuOpen(v => !v)} />
        </div>
        <div className="mv-rail-separator" />
        <div className="mv-rail-group" role="group" aria-label="日程与统计">
          {onOpenDailyNote && <RailButton icon={<CalendarDays />} label="今日日记" shortcut={shortcut('daily')} onClick={onOpenDailyNote} />}
          {onOpenDailyHub && <RailButton icon={<Bell />} label="日程提醒" shortcut={shortcut('reminders')} count={dueReminderCount || pendingReminderCount} danger={dueReminderCount > 0} onClick={onOpenDailyHub} />}
          {onOpenTasks && <RailButton icon={<CheckSquare />} label="笔记待办" onClick={onOpenTasks} />}
          {onOpenInsights && <RailButton icon={<Activity />} label="写作统计" onClick={onOpenInsights} />}
        </div>
      </div>
      <div className="mv-rail-group shrink-0">
        <div className="mv-rail-separator" />
        <RailButton ref={toolboxBtnRef} icon={<LayoutGrid />} label="工具箱" active={toolboxOpen} current={false} expanded={toolboxOpen} onClick={() => setToolboxOpen(v => !v)} />
      </div>
      <div className="mv-rail-spacer" />
      <div className="mv-rail-group mv-rail-footer">
        {(stats?.conflictCount ?? 0) > 0 && <RailButton icon={<AlertTriangle />} label="同步冲突" active={!homeActive && selection.type === 'conflicts'} count={stats?.conflictCount} danger onClick={() => onSelectNav({ type: 'conflicts' })} />}
        <RailButton icon={<Trash2 />} label="废纸篓" active={!homeActive && selection.type === 'trash'} onClick={() => onSelectNav({ type: 'trash' })} />
        {onOpenHelp && <RailButton icon={<CircleHelp />} label="使用指南" shortcut="Mod+/" onClick={onOpenHelp} />}
        <RailButton icon={<Settings />} label="偏好设置" shortcut={shortcut('settings')} onClick={() => onOpenSettings('general', false)} />
        <SyncStatusPill compact status={syncStatus} onSyncNow={onSyncNow} onResumeSync={onResumeSync}
          onOpenConflicts={() => onSelectNav({ type: 'conflicts' })}
          onOpenSyncSettings={issue => onOpenSettings('sync', issue)}
          onOpenSyncLogs={() => onOpenSyncLogs ? onOpenSyncLogs() : onOpenSettings('sync', false)} />
      </div>
      <span ref={indicatorRef} className="mv-rail-indicator" aria-hidden="true" />

      <PortalMenu open={toolboxOpen} anchorEl={toolboxBtnRef.current} placement="right-start" widthClass="w-[220px]" onClose={() => setToolboxOpen(false)}>
        <MenuSection title="新建与导入" />
        <MenuItem icon={<BookmarkPlus className="w-4 h-4" />} label="笔记模板" onSelect={onOpenTemplates} />
        <MenuItem icon={<Upload className="w-4 h-4" />} label="导入文件…" onSelect={onImportAny} />
        <MenuItem icon={<FolderInput className="w-4 h-4" />} label="导入文件夹…" onSelect={onImportFolder} />
        {onImportZipFolder && <MenuItem icon={<Upload className="w-4 h-4" />} label="导入 ZIP…" onSelect={onImportZipFolder} />}
        {(onOpenPlugin || onOpenPluginCenter) && <>
          <MenuSeparator />
          <MenuSection title="插件" />
          {onOpenPlugin && pinnedPlugins.map(rec => <MenuItem key={rec.manifest.id} icon={renderSidebarPluginIcon(rec.manifest.icon)} label={rec.manifest.name} shortcut={rec.manifest.shortcut} onSelect={() => onOpenPlugin(rec.manifest.id)} />)}
          {onOpenPluginCenter && <MenuItem icon={<Puzzle className="w-4 h-4" />} label="插件中心" shortcut="Mod+Shift+P" onSelect={onOpenPluginCenter} />}
        </>}
        {onToggleWidget && <><MenuSeparator /><MenuSection title="其他" /><MenuItem icon={<PictureInPicture2 className="w-4 h-4" />} label="桌面小工具" shortcut={shortcut('widget')} onSelect={onToggleWidget} /></>}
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
                          <button
                            type="button"
                            aria-label="确认重命名"
                            onClick={() => void submitRenameTag()}
                            className="p-1 rounded-sm text-accent hover:bg-accent-soft"
                          >
                            <Check className="w-3.5 h-3.5" strokeWidth={2} />
                          </button>
                          <button
                            type="button"
                            aria-label="取消重命名"
                            onClick={() => setRenamingTagId(null)}
                            className="p-1 rounded-sm text-tertiary hover:bg-subtle hover:text-primary"
                          >
                            <X className="w-3.5 h-3.5" strokeWidth={2} />
                          </button>
                        </div>
                      )
                    }
                    return (
                      <div
                        key={tag.id}
                        className="group flex items-center gap-0.5 pr-1 rounded-md hover:bg-subtle"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onSelectNav(
                              isSelected ? { type: 'tree' } : { type: 'tag', tagId: tag.id }
                            )
                            setTagMenuOpen(false)
                          }}
                          className="flex-1 min-w-0 h-7 px-2 flex items-center gap-1.5 text-footnote text-left text-primary"
                        >
                          <Hash className="w-3.5 h-3.5 text-secondary shrink-0" strokeWidth={1.75} />
                          <span className="truncate flex-1"><TagPill tag={tag}/></span>
                          <span className="text-caption tabular-nums text-tertiary">
                            {tag.noteCount ?? 0}
                          </span>
                          {isSelected && (
                            <Check className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={2.2} />
                          )}
                        </button>
                        {onRenameTag && (
                          <button
                            type="button"
                            title="重命名标签"
                            aria-label={`重命名标签 ${tag.name}`}
                            onClick={(e) => {
                              e.stopPropagation()
                              setRenamingTagId(tag.id)
                              setRenameTagText(tag.name)
                            }}
                            className="opacity-0 group-hover:opacity-100 p-1 rounded-sm text-tertiary hover:text-primary hover:bg-subtle-hover transition-all"
                          >
                            <Pencil className="w-3 h-3" strokeWidth={1.75} />
                          </button>
                        )}
                        <button
                          type="button"
                          title="删除标签"
                          aria-label={`删除标签 ${tag.name}`}
                          onClick={(e) => {
                            e.stopPropagation()
                            setTagMenuOpen(false)
                            void confirm({
                              title: `删除标签「#${tag.name}」？`,
                              message: '将从所有关联笔记中移除此标签，笔记正文不会受影响。',
                              confirmText: '删除标签',
                              destructive: true
                            }).then((ok) => {
                              if (ok) void onDeleteTag(tag.id)
                            })
                          }}
                          className="opacity-0 group-hover:opacity-100 p-1 rounded-sm text-tertiary hover:text-danger hover:bg-danger-soft transition-all"
                        >
                          <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                        </button>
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
                      <button
                        type="button"
                        aria-label={`删除未使用标签 ${tag.name}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          void onDeleteTag(tag.id)
                        }}
                        className="p-1 rounded-sm text-tertiary hover:text-danger hover:bg-danger-soft transition-colors"
                      >
                        <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                      </button>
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
