import React, { useRef, useState } from 'react'
import {
  FileText,
  Star,
  AlertTriangle,
  Trash2,
  Folder as FolderIcon,
  FolderOpen,
  FolderPlus,
  ChevronRight,
  ChevronDown,
  Hash,
  Pencil,
  X,
  Check,
  HardDrive,
  Settings,
  PanelLeftClose,
  ArrowLeftRight
} from 'lucide-react'
import type { Folder, SyncStatus, Tag, VaultStats } from '@shared/types'
import type { NavSelection } from '../hooks/useVault'
import { IconButton, MenuItem, MenuSeparator, PortalMenu, useConfirm } from '../ui'
import { SyncStatusPill } from './SyncStatusPill'

export type { NavSelection }

interface SidebarProps {
  width: number
  isMac: boolean
  folders: Folder[]
  tags: Tag[]
  stats: VaultStats | null
  syncStatus: SyncStatus
  selection: NavSelection
  onSelect: (sel: NavSelection) => void
  onCollapseSidebar: () => void
  onCreateFolder: (name: string, parentId: string | null) => Promise<void>
  onRenameFolder: (id: string, name: string) => Promise<void>
  onDeleteFolder: (id: string) => Promise<void>
  onDeleteTag: (tagId: string) => Promise<void>
  onMoveNoteToFolder: (noteId: string, folderId: string | null) => Promise<void>
  onDropFilesToFolder: (paths: string[], folderId: string | null) => Promise<void>
  onSwitchVault: () => void
  onOpenVaultInOs: () => void
  onSyncNow: () => void
  onResumeSync: () => void
  onOpenSettings: (tab?: 'general' | 'appearance' | 'sync' | 'storage' | 'about', highlightIssue?: boolean) => void
}

export const Sidebar: React.FC<SidebarProps> = ({
  width,
  isMac,
  folders,
  tags,
  stats,
  syncStatus,
  selection,
  onSelect,
  onCollapseSidebar,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onDeleteTag,
  onMoveNoteToFolder,
  onDropFilesToFolder,
  onSwitchVault,
  onOpenVaultInOs,
  onSyncNow,
  onResumeSync,
  onOpenSettings
}) => {
  const confirm = useConfirm()
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [creatingParentId, setCreatingParentId] = useState<string | null | undefined>(undefined)
  const [newFolderName, setNewFolderName] = useState('')
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameText, setRenameText] = useState('')
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null)
  const [vaultMenuOpen, setVaultMenuOpen] = useState(false)
  const vaultBtnRef = useRef<HTMLButtonElement | null>(null)

  const toggleExpand = (id: string) => {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  const submitCreateFolder = async () => {
    if (creatingParentId === undefined) return
    const trimmed = newFolderName.trim()
    if (trimmed) {
      await onCreateFolder(trimmed, creatingParentId)
      if (creatingParentId) {
        setExpanded((prev) => ({ ...prev, [creatingParentId]: true }))
      }
    }
    setCreatingParentId(undefined)
    setNewFolderName('')
  }

  const submitRename = async () => {
    if (!renamingId) return
    const trimmed = renameText.trim()
    if (trimmed) {
      await onRenameFolder(renamingId, trimmed)
    }
    setRenamingId(null)
    setRenameText('')
  }

  const handleFolderDrop = async (e: React.DragEvent, folderId: string | null) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOverFolderId(null)
    const draggedNoteId = e.dataTransfer.getData('application/x-markvault-note')
    if (draggedNoteId) {
      await onMoveNoteToFolder(draggedNoteId, folderId)
      return
    }
    const files = Array.from(e.dataTransfer.files)
    const paths = files.map((f) => window.api.getPathForFile(f)).filter(Boolean)
    if (paths.length > 0) {
      await onDropFilesToFolder(paths, folderId)
    }
  }

  const navItemClass = (active: boolean) =>
    `h-7 flex items-center gap-2 px-2 mx-2 rounded-md cursor-pointer text-body transition-colors select-none ${
      active
        ? 'bg-active-nav text-on-accent font-medium'
        : 'text-primary hover:bg-subtle'
    }`

  const renderFolderTree = (parentId: string | null, depth: number) => {
    const children = folders.filter((f) => f.parentId === parentId)
    return (
      <>
        {children.map((folder) => {
          const hasChildren = folders.some((f) => f.parentId === folder.id)
          const isExp = expanded[folder.id] ?? true
          const isSelected = selection.type === 'folder' && selection.folderId === folder.id
          const isDragTarget = dragOverFolderId === folder.id

          return (
            <div key={folder.id}>
              {renamingId === folder.id ? (
                <div
                  className="flex items-center gap-1 py-1 pr-2"
                  style={{ paddingLeft: `${8 + depth * 12}px` }}
                >
                  <input
                    autoFocus
                    value={renameText}
                    onChange={(e) => setRenameText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void submitRename()
                      if (e.key === 'Escape') setRenamingId(null)
                    }}
                    className="flex-1 min-w-0 h-7 text-body px-2 rounded-sm border border-accent bg-window text-primary focus:outline-none select-text"
                  />
                  <IconButton label="确认" onClick={() => void submitRename()}>
                    <Check className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                  </IconButton>
                  <IconButton label="取消" onClick={() => setRenamingId(null)}>
                    <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                </div>
              ) : (
                <div
                  onClick={() => onSelect({ type: 'folder', folderId: folder.id })}
                  onDragOver={(e) => {
                    e.preventDefault()
                    setDragOverFolderId(folder.id)
                  }}
                  onDragLeave={() => setDragOverFolderId(null)}
                  onDrop={(e) => void handleFolderDrop(e, folder.id)}
                  style={{ paddingLeft: `${8 + depth * 12}px` }}
                  className={`group h-7 flex items-center gap-1.5 pr-2 mx-2 rounded-md cursor-pointer text-body transition-colors select-none ${
                    isDragTarget
                      ? 'bg-accent-soft ring-1 ring-accent'
                      : isSelected
                        ? 'bg-active-nav text-on-accent font-medium'
                        : 'text-primary hover:bg-subtle'
                  }`}
                >
                  <button
                    type="button"
                    aria-label={isExp ? '收起子文件夹' : '展开子文件夹'}
                    onClick={(e) => {
                      e.stopPropagation()
                      toggleExpand(folder.id)
                    }}
                    className={`w-4 h-4 flex items-center justify-center shrink-0 ${
                      hasChildren ? 'opacity-65 hover:opacity-100' : 'opacity-0 pointer-events-none'
                    }`}
                  >
                    {isExp ? (
                      <ChevronDown className="w-3 h-3" strokeWidth={1.75} />
                    ) : (
                      <ChevronRight className="w-3 h-3" strokeWidth={1.75} />
                    )}
                  </button>
                  {isSelected || isExp ? (
                    <FolderOpen
                      className={`w-4 h-4 shrink-0 ${isSelected ? 'text-on-accent' : 'text-secondary'}`}
                      strokeWidth={1.75}
                    />
                  ) : (
                    <FolderIcon
                      className="w-4 h-4 shrink-0 text-secondary"
                      strokeWidth={1.75}
                    />
                  )}
                  <span className="truncate flex-1">{folder.name}</span>

                  <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      aria-label="新建子文件夹"
                      onClick={(e) => {
                        e.stopPropagation()
                        setCreatingParentId(folder.id)
                        setNewFolderName('')
                      }}
                      className="p-1 rounded-sm hover:bg-subtle-hover"
                    >
                      <FolderPlus className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      aria-label="重命名文件夹"
                      onClick={(e) => {
                        e.stopPropagation()
                        setRenamingId(folder.id)
                        setRenameText(folder.name)
                      }}
                      className="p-1 rounded-sm hover:bg-subtle-hover"
                    >
                      <Pencil className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      aria-label="删除文件夹"
                      onClick={(e) => {
                        e.stopPropagation()
                        void confirm({
                          title: `删除文件夹「${folder.name}」？`,
                          message: '此文件夹下的笔记将移到废纸篓，之后可在废纸篓中恢复。',
                          confirmText: '删除文件夹',
                          destructive: true
                        }).then((ok) => {
                          if (ok) void onDeleteFolder(folder.id)
                        })
                      }}
                      className={`p-1 rounded-sm ${
                        isSelected ? 'hover:bg-subtle-hover' : 'hover:bg-danger-soft hover:text-danger'
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </button>
                  </div>

                  <span
                    className={`group-hover:hidden text-caption tabular-nums shrink-0 ${
                      isSelected ? 'opacity-80' : 'text-secondary'
                    }`}
                  >
                    {folder.noteCount || 0}
                  </span>
                </div>
              )}

              {creatingParentId === folder.id && (
                <div
                  className="flex items-center gap-1 py-1 pr-2"
                  style={{ paddingLeft: `${24 + depth * 12}px` }}
                >
                  <input
                    autoFocus
                    placeholder="子文件夹名称"
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void submitCreateFolder()
                      if (e.key === 'Escape') setCreatingParentId(undefined)
                    }}
                    className="flex-1 min-w-0 h-7 text-footnote px-2 rounded-sm border border-accent bg-window text-primary focus:outline-none select-text"
                  />
                  <IconButton label="确认" onClick={() => void submitCreateFolder()}>
                    <Check className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                  </IconButton>
                </div>
              )}

              {hasChildren && isExp && renderFolderTree(folder.id, depth + 1)}
            </div>
          )
        })}
      </>
    )
  }

  const vaultName = stats?.vaultPath
    ? stats.vaultPath.split(/[\\/]/).filter(Boolean).pop()
    : '笔记仓库'

  return (
    <aside
      style={{ width: `${width}px` }}
      className="shrink-0 h-full flex flex-col bg-sidebar border-r border-separator"
    >
      {/* 52px Unified macOS Sidebar Header */}
      <div
        className={`h-[52px] shrink-0 titlebar-drag flex items-center justify-between ${
          isMac ? 'pl-20 pr-2' : 'px-3'
        }`}
      >
        {!isMac && <span className="text-body font-semibold text-primary">MarkVault</span>}
        <div className="flex-1" />
        <div className="titlebar-no-drag">
          <IconButton label="收起侧边栏" onClick={onCollapseSidebar}>
            <PanelLeftClose className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
        </div>
      </div>

      {/* Navigation Tree */}
      <div className="flex-1 overflow-y-auto pb-3 space-y-5">
        <div className="space-y-0.5">
          <div
            onClick={() => onSelect({ type: 'all' })}
            className={navItemClass(selection.type === 'all')}
          >
            <FileText
              className={`w-4 h-4 shrink-0 ${
                selection.type === 'all' ? 'text-on-accent' : 'text-secondary'
              }`}
              strokeWidth={1.75}
            />
            <span className="flex-1 truncate">全部笔记</span>
            <span
              className={`text-caption tabular-nums ${
                selection.type === 'all' ? 'opacity-80' : 'text-secondary'
              }`}
            >
              {stats?.noteCount ?? 0}
            </span>
          </div>

          <div
            onClick={() => onSelect({ type: 'favorites' })}
            className={navItemClass(selection.type === 'favorites')}
          >
            <Star
              className={`w-4 h-4 shrink-0 ${
                selection.type === 'favorites' ? 'text-on-accent fill-current' : 'text-warning'
              }`}
              strokeWidth={1.75}
            />
            <span className="flex-1 truncate">收藏夹</span>
          </div>

          {(stats?.conflictCount ?? 0) > 0 && (
            <div
              onClick={() => onSelect({ type: 'conflicts' })}
              className={`h-7 flex items-center gap-2 px-2 mx-2 rounded-md cursor-pointer text-body transition-colors select-none ${
                selection.type === 'conflicts'
                  ? 'bg-warning text-white font-medium'
                  : 'bg-warning-soft text-primary hover:opacity-90'
              }`}
            >
              <AlertTriangle
                className={`w-4 h-4 shrink-0 ${selection.type === 'conflicts' ? 'text-white' : 'text-warning'}`}
                strokeWidth={1.75}
              />
              <span className="flex-1 truncate">冲突副本</span>
              <span className="text-caption font-semibold tabular-nums">{stats?.conflictCount}</span>
            </div>
          )}

          <div
            onClick={() => onSelect({ type: 'trash' })}
            className={navItemClass(selection.type === 'trash')}
          >
            <Trash2
              className={`w-4 h-4 shrink-0 ${
                selection.type === 'trash' ? 'text-on-accent' : 'text-secondary'
              }`}
              strokeWidth={1.75}
            />
            <span className="flex-1 truncate">废纸篓</span>
            {(stats?.trashCount ?? 0) > 0 && (
              <span
                className={`text-caption tabular-nums ${
                  selection.type === 'trash' ? 'opacity-80' : 'text-secondary'
                }`}
              >
                {stats?.trashCount}
              </span>
            )}
          </div>
        </div>

        {/* Folders */}
        <div>
          <div className="px-4 mb-1 flex items-center justify-between">
            <span className="text-caption font-semibold text-secondary">文件夹</span>
            <IconButton
              label="新建文件夹"
              onClick={() => {
                setCreatingParentId(null)
                setNewFolderName('')
              }}
            >
              <FolderPlus className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          </div>

          {creatingParentId === null && (
            <div className="flex items-center gap-1 px-3 py-1">
              <input
                autoFocus
                placeholder="文件夹名称"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void submitCreateFolder()
                  if (e.key === 'Escape') setCreatingParentId(undefined)
                }}
                className="flex-1 min-w-0 h-7 text-footnote px-2 rounded-sm border border-accent bg-window text-primary focus:outline-none select-text"
              />
              <IconButton label="确认" onClick={() => void submitCreateFolder()}>
                <Check className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
              </IconButton>
            </div>
          )}

          <div className="space-y-0.5">
            {renderFolderTree(null, 0)}
            {folders.length === 0 && creatingParentId === undefined && (
              <div className="px-4 py-1 text-footnote text-tertiary">暂无文件夹</div>
            )}
          </div>
        </div>

        {/* Tags */}
        <div>
          <div className="px-4 mb-1">
            <span className="text-caption font-semibold text-secondary">标签</span>
          </div>
          <div className="space-y-0.5">
            {tags.map((tag) => {
              const isSelected = selection.type === 'tag' && selection.tagId === tag.id
              return (
                <div
                  key={tag.id}
                  onClick={() => onSelect({ type: 'tag', tagId: tag.id })}
                  className={`group ${navItemClass(isSelected)}`}
                >
                  <Hash
                    className={`w-4 h-4 shrink-0 ${
                      isSelected ? 'text-on-accent' : 'text-secondary'
                    }`}
                    strokeWidth={1.75}
                  />
                  <span className="flex-1 truncate">{tag.name}</span>
                  <button
                    type="button"
                    aria-label="删除标签"
                    onClick={(e) => {
                      e.stopPropagation()
                      void confirm({
                        title: `删除标签「#${tag.name}」？`,
                        message: '仅移除该标签，不会删除相关笔记。',
                        confirmText: '删除标签',
                        destructive: true
                      }).then((ok) => {
                        if (ok) void onDeleteTag(tag.id)
                      })
                    }}
                    className={`hidden group-hover:block p-1 rounded-sm ${
                      isSelected ? 'hover:bg-subtle-hover' : 'hover:bg-danger-soft hover:text-danger'
                    }`}
                  >
                    <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </button>
                  <span
                    className={`group-hover:hidden text-caption tabular-nums ${
                      isSelected ? 'opacity-80' : 'text-secondary'
                    }`}
                  >
                    {tag.noteCount ?? 0}
                  </span>
                </div>
              )
            })}
            {tags.length === 0 && (
              <div className="px-4 py-1 text-footnote text-tertiary">暂无标签</div>
            )}
          </div>
        </div>
      </div>

      {/* Minimal 3-Element Apple Footer: Vault Switcher · Sync Status Pill · Settings */}
      <div className="p-2 border-t border-separator space-y-1">
        <button
          ref={vaultBtnRef}
          type="button"
          onClick={() => setVaultMenuOpen((v) => !v)}
          className="w-full h-7 px-2 rounded-md flex items-center gap-2 text-footnote font-medium text-primary hover:bg-subtle transition-colors select-none"
        >
          <HardDrive className="w-4 h-4 text-secondary shrink-0" strokeWidth={1.75} />
          <span className="truncate flex-1 text-left">{vaultName}</span>
          <ChevronDown className="w-3.5 h-3.5 text-tertiary shrink-0" strokeWidth={1.75} />
        </button>

        <div className="flex items-center gap-1">
          <SyncStatusPill
            status={syncStatus}
            onSyncNow={onSyncNow}
            onResumeSync={onResumeSync}
            onOpenSyncSettings={(highlightIssue) => onOpenSettings('sync', highlightIssue)}
            onOpenSyncLogs={() => onOpenSettings('sync', false)}
          />

          <IconButton
            label="偏好设置"
            shortcut="Mod+,"
            tooltipSide="top"
            onClick={() => onOpenSettings('general', false)}
          >
            <Settings className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
        </div>
      </div>

      <PortalMenu
        open={vaultMenuOpen}
        anchorEl={vaultBtnRef.current}
        align="left"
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
    </aside>
  )
}
