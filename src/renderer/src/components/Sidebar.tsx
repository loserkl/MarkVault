import React, { useState } from 'react'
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
  HelpCircle,
  Upload,
  RefreshCw,
  Sun,
  Moon,
  PanelLeftClose
} from 'lucide-react'
import type { Folder, SyncStatus, Tag, VaultStats } from '@shared/types'

export type NavSelection =
  | { type: 'all' }
  | { type: 'favorites' }
  | { type: 'conflicts' }
  | { type: 'trash' }
  | { type: 'folder'; folderId: string }
  | { type: 'tag'; tagId: string }

interface SidebarProps {
  width: number
  isMac: boolean
  isDark: boolean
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
  onOpenImport: () => void
  onToggleTheme: () => void
  onOpenHelp: () => void
  onOpenSettings: () => void
}

export const Sidebar: React.FC<SidebarProps> = ({
  width,
  isMac,
  isDark,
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
  onOpenImport,
  onToggleTheme,
  onOpenHelp,
  onOpenSettings
}) => {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [creatingParentId, setCreatingParentId] = useState<string | null | undefined>(undefined)
  const [newFolderName, setNewFolderName] = useState('')
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameText, setRenameText] = useState('')
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null)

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
                  className="flex items-center gap-1 py-1 pr-2.5"
                  style={{ paddingLeft: `${10 + depth * 14}px` }}
                >
                  <input
                    autoFocus
                    value={renameText}
                    onChange={(e) => setRenameText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void submitRename()
                      if (e.key === 'Escape') setRenamingId(null)
                    }}
                    className="flex-1 min-w-0 text-[12.5px] px-2 py-1 rounded-md border border-[#007AFF] bg-white dark:bg-[#2c2c2e] focus:outline-none select-text"
                  />
                  <button
                    onClick={() => void submitRename()}
                    className="p-1 text-[#007AFF] hover:bg-black/5 dark:hover:bg-white/10 rounded"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => setRenamingId(null)}
                    className="p-1 text-[#86868b] hover:bg-black/5 dark:hover:bg-white/10 rounded"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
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
                  style={{ paddingLeft: `${8 + depth * 14}px` }}
                  className={`group flex items-center gap-1.5 pr-2.5 py-[6px] mx-2.5 rounded-[8px] cursor-pointer text-[13px] transition-colors ${
                    isDragTarget
                      ? 'bg-[#007AFF]/15 ring-1 ring-[#007AFF]'
                      : isSelected
                        ? 'bg-[#007AFF] text-white font-medium'
                        : 'text-[#1d1d1f] dark:text-[#e5e5ea] hover:bg-black/[0.045] dark:hover:bg-white/[0.06]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      toggleExpand(folder.id)
                    }}
                    className={`w-4 h-4 flex items-center justify-center shrink-0 ${
                      hasChildren ? 'opacity-65 hover:opacity-100' : 'opacity-0 pointer-events-none'
                    }`}
                  >
                    {isExp ? (
                      <ChevronDown className="w-3 h-3" />
                    ) : (
                      <ChevronRight className="w-3 h-3" />
                    )}
                  </button>
                  {isSelected || isExp ? (
                    <FolderOpen
                      className={`w-[15px] h-[15px] shrink-0 ${
                        isSelected ? 'text-white' : 'text-[#007AFF] dark:text-[#0A84FF]'
                      }`}
                    />
                  ) : (
                    <FolderIcon className="w-[15px] h-[15px] shrink-0 text-[#007AFF] dark:text-[#0A84FF]" />
                  )}
                  <span className="truncate flex-1">{folder.name}</span>

                  <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                    <button
                      title="新建子文件夹"
                      onClick={(e) => {
                        e.stopPropagation()
                        setCreatingParentId(folder.id)
                        setNewFolderName('')
                      }}
                      className={`p-0.5 rounded ${
                        isSelected ? 'hover:bg-white/20' : 'hover:bg-black/10 dark:hover:bg-white/10'
                      }`}
                    >
                      <FolderPlus className="w-3 h-3" />
                    </button>
                    <button
                      title="重命名"
                      onClick={(e) => {
                        e.stopPropagation()
                        setRenamingId(folder.id)
                        setRenameText(folder.name)
                      }}
                      className={`p-0.5 rounded ${
                        isSelected ? 'hover:bg-white/20' : 'hover:bg-black/10 dark:hover:bg-white/10'
                      }`}
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    <button
                      title="删除文件夹"
                      onClick={(e) => {
                        e.stopPropagation()
                        if (
                          window.confirm(
                            `确定删除文件夹「${folder.name}」吗？文件夹下的笔记将移入回收站。`
                          )
                        ) {
                          void onDeleteFolder(folder.id)
                        }
                      }}
                      className={`p-0.5 rounded ${
                        isSelected
                          ? 'hover:bg-white/20'
                          : 'hover:bg-rose-500/15 hover:text-[#FF3B30]'
                      }`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>

                  <span
                    className={`group-hover:hidden text-[11.5px] tabular-nums shrink-0 ${
                      isSelected ? 'text-white/80' : 'text-[#86868b]'
                    }`}
                  >
                    {folder.noteCount || 0}
                  </span>
                </div>
              )}

              {creatingParentId === folder.id && (
                <div
                  className="flex items-center gap-1 py-1 pr-2.5"
                  style={{ paddingLeft: `${26 + depth * 14}px` }}
                >
                  <input
                    autoFocus
                    placeholder="子文件夹名称..."
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void submitCreateFolder()
                      if (e.key === 'Escape') setCreatingParentId(undefined)
                    }}
                    className="flex-1 min-w-0 text-[12px] px-2 py-1 rounded-md border border-[#007AFF] bg-white dark:bg-[#2c2c2e] focus:outline-none select-text"
                  />
                  <button
                    onClick={() => void submitCreateFolder()}
                    className="p-1 text-[#007AFF] rounded"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {hasChildren && isExp && renderFolderTree(folder.id, depth + 1)}
            </div>
          )
        })}
      </>
    )
  }

  const navItemClass = (active: boolean) =>
    `flex items-center gap-2.5 px-2.5 py-[6px] mx-2.5 rounded-[8px] cursor-pointer text-[13px] transition-colors ${
      active
        ? 'bg-[#007AFF] text-white font-medium'
        : 'text-[#1d1d1f] dark:text-[#e5e5ea] hover:bg-black/[0.045] dark:hover:bg-white/[0.06]'
    }`

  const vaultName = stats?.vaultPath
    ? stats.vaultPath.split(/[\\/]/).filter(Boolean).pop()
    : '笔记仓库'

  const syncDotClass =
    syncStatus.state === 'syncing'
      ? 'bg-[#007AFF] animate-pulse'
      : syncStatus.state === 'synced'
        ? 'bg-[#34C759]'
        : syncStatus.state === 'pending'
          ? 'bg-[#FF9F0A]'
          : syncStatus.state === 'error'
            ? 'bg-[#FF3B30]'
            : 'bg-[#aeaeb2]'

  return (
    <aside
      style={{ width: `${width}px` }}
      className="shrink-0 h-full flex flex-col bg-[#f2f2f7] dark:bg-[#1c1c1e] border-r border-black/[0.08] dark:border-white/[0.08]"
    >
      {/* Unified 52px macOS Sidebar Header aligned with Traffic Lights */}
      <div
        className={`h-[52px] shrink-0 titlebar-drag flex items-center justify-between ${
          isMac ? 'pl-[78px] pr-2.5' : 'px-3.5'
        }`}
      >
        {!isMac && (
          <span className="text-[13px] font-semibold tracking-tight text-[#1d1d1f] dark:text-white">
            MarkVault
          </span>
        )}
        <div className="flex-1" />
        <button
          title="收起侧边栏"
          onClick={onCollapseSidebar}
          className="titlebar-no-drag p-1.5 rounded-lg text-[#6e6e73] dark:text-[#98989d] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors"
        >
          <PanelLeftClose className="w-[15px] h-[15px]" />
        </button>
      </div>

      {/* Navigation Sections */}
      <div className="flex-1 overflow-y-auto pb-3 space-y-5">
        {/* Core Views */}
        <div className="space-y-0.5">
          <div
            onClick={() => onSelect({ type: 'all' })}
            className={navItemClass(selection.type === 'all')}
          >
            <FileText
              className={`w-[15px] h-[15px] shrink-0 ${
                selection.type === 'all' ? 'text-white' : 'text-[#007AFF] dark:text-[#0A84FF]'
              }`}
            />
            <span className="flex-1 truncate">全部笔记</span>
            <span
              className={`text-[11.5px] tabular-nums ${
                selection.type === 'all' ? 'text-white/80' : 'text-[#86868b]'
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
              className={`w-[15px] h-[15px] shrink-0 ${
                selection.type === 'favorites'
                  ? 'text-white fill-white'
                  : 'text-[#FF9F0A]'
              }`}
            />
            <span className="flex-1 truncate">收藏夹</span>
          </div>

          {(stats?.conflictCount ?? 0) > 0 && (
            <div
              onClick={() => onSelect({ type: 'conflicts' })}
              className={`flex items-center gap-2.5 px-2.5 py-[6px] mx-2.5 rounded-[8px] cursor-pointer text-[13px] transition-colors ${
                selection.type === 'conflicts'
                  ? 'bg-[#FF9F0A] text-white font-medium'
                  : 'bg-[#FF9F0A]/15 text-[#b25000] dark:text-[#FFD60A] hover:bg-[#FF9F0A]/22'
              }`}
            >
              <AlertTriangle className="w-[15px] h-[15px] shrink-0" />
              <span className="flex-1 truncate">冲突副本</span>
              <span className="text-[11px] font-semibold tabular-nums">{stats?.conflictCount}</span>
            </div>
          )}

          <div
            onClick={() => onSelect({ type: 'trash' })}
            className={navItemClass(selection.type === 'trash')}
          >
            <Trash2
              className={`w-[15px] h-[15px] shrink-0 ${
                selection.type === 'trash' ? 'text-white' : 'text-[#86868b]'
              }`}
            />
            <span className="flex-1 truncate">废纸篓</span>
            {(stats?.trashCount ?? 0) > 0 && (
              <span
                className={`text-[11.5px] tabular-nums ${
                  selection.type === 'trash' ? 'text-white/80' : 'text-[#86868b]'
                }`}
              >
                {stats?.trashCount}
              </span>
            )}
          </div>
        </div>

        {/* Folders */}
        <div>
          <div className="px-4 mb-1.5 flex items-center justify-between">
            <span className="text-[11px] font-semibold text-[#86868b] tracking-wide">文件夹</span>
            <button
              title="新建文件夹"
              onClick={() => {
                setCreatingParentId(null)
                setNewFolderName('')
              }}
              className="p-0.5 rounded-md text-[#86868b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
          </div>

          {creatingParentId === null && (
            <div className="flex items-center gap-1 px-3 py-1">
              <input
                autoFocus
                placeholder="输入文件夹名称..."
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void submitCreateFolder()
                  if (e.key === 'Escape') setCreatingParentId(undefined)
                }}
                className="flex-1 min-w-0 text-[12px] px-2 py-1 rounded-md border border-[#007AFF] bg-white dark:bg-[#2c2c2e] focus:outline-none select-text"
              />
              <button
                onClick={() => void submitCreateFolder()}
                className="p-1 text-[#007AFF] rounded"
              >
                <Check className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="space-y-0.5">
            {renderFolderTree(null, 0)}
            {folders.length === 0 && creatingParentId === undefined && (
              <div className="px-4 py-1.5 text-[12px] text-[#86868b]">暂无文件夹</div>
            )}
          </div>
        </div>

        {/* Tags */}
        <div>
          <div className="px-4 mb-1.5">
            <span className="text-[11px] font-semibold text-[#86868b] tracking-wide">标签</span>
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
                    className={`w-[14px] h-[14px] shrink-0 ${
                      isSelected ? 'text-white/90' : 'text-[#86868b]'
                    }`}
                  />
                  <span className="flex-1 truncate">{tag.name}</span>
                  <button
                    title="删除标签"
                    onClick={(e) => {
                      e.stopPropagation()
                      if (window.confirm(`确定删除标签「#${tag.name}」吗？（不会删除笔记本身）`)) {
                        void onDeleteTag(tag.id)
                      }
                    }}
                    className={`hidden group-hover:block p-0.5 rounded ${
                      isSelected ? 'hover:bg-white/20' : 'hover:bg-rose-500/15 hover:text-[#FF3B30]'
                    }`}
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                  <span
                    className={`group-hover:hidden text-[11.5px] tabular-nums ${
                      isSelected ? 'text-white/80' : 'text-[#86868b]'
                    }`}
                  >
                    {tag.noteCount ?? 0}
                  </span>
                </div>
              )
            })}
            {tags.length === 0 && (
              <div className="px-4 py-1 text-[12px] text-[#86868b]">在笔记中可随时添加标签</div>
            )}
          </div>
        </div>
      </div>

      {/* Unified Calm Apple Footer inside Sidebar */}
      <div className="p-2.5 border-t border-black/[0.07] dark:border-white/[0.08] space-y-1.5">
        <div className="flex items-center gap-1">
          <button
            onClick={onSwitchVault}
            title={`当前仓库: ${stats?.vaultPath || ''}\n点击切换或克隆其他 Git 仓库`}
            className="flex-1 min-w-0 flex items-center gap-2 px-2 py-1.5 rounded-lg text-[12px] text-[#1d1d1f] dark:text-[#e5e5ea] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors"
          >
            <HardDrive className="w-3.5 h-3.5 shrink-0 text-[#6e6e73] dark:text-[#98989d]" />
            <span className="truncate font-medium">{vaultName}</span>
          </button>
          <button
            onClick={onOpenVaultInOs}
            title="在访达 / 资源管理器中打开本地仓库文件夹"
            className="p-1.5 rounded-lg text-[#6e6e73] dark:text-[#98989d] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors"
          >
            <FolderOpen className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center justify-between px-1 pt-0.5">
          <button
            onClick={syncStatus.state === 'unconfigured' ? onOpenSettings : onSyncNow}
            disabled={syncStatus.state === 'syncing'}
            title={
              syncStatus.state === 'unconfigured'
                ? '点击绑定 Gitee / GitHub 远程仓库'
                : syncStatus.state === 'error' && syncStatus.lastError
                  ? `同步异常：${syncStatus.lastError}\n点击重试`
                  : '点击立即同步 SQLite 与图片到 Git (Cmd/Ctrl + Shift + S)'
            }
            className="flex items-center gap-1.5 px-2 py-1 rounded-md text-[11.5px] text-[#515154] dark:text-[#aeaeb2] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors disabled:opacity-50"
          >
            <span className={`w-2 h-2 rounded-full shrink-0 ${syncDotClass}`} />
            <RefreshCw
              className={`w-3 h-3 ${syncStatus.state === 'syncing' ? 'animate-spin' : ''}`}
            />
            <span>
              {syncStatus.state === 'syncing'
                ? '同步中'
                : syncStatus.state === 'synced'
                  ? '已同步'
                  : syncStatus.state === 'error'
                    ? '同步异常'
                    : '同步'}
            </span>
          </button>

          <div className="flex items-center gap-0.5">
            <button
              onClick={onOpenImport}
              title="万能导入文档 (Word / Excel / PDF / HTML / RTF / MD)"
              className="p-1.5 rounded-md text-[#6e6e73] dark:text-[#98989d] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] hover:text-[#1d1d1f] dark:hover:text-white transition-colors"
            >
              <Upload className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={onToggleTheme}
              title={isDark ? '切换浅色外观' : '切换深色外观'}
              className="p-1.5 rounded-md text-[#6e6e73] dark:text-[#98989d] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] hover:text-[#1d1d1f] dark:hover:text-white transition-colors"
            >
              {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>
            <button
              onClick={onOpenHelp}
              title="新手使用指南与 Markdown 语法速查"
              className="p-1.5 rounded-md text-[#6e6e73] dark:text-[#98989d] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] hover:text-[#1d1d1f] dark:hover:text-white transition-colors"
            >
              <HelpCircle className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={onOpenSettings}
              title="偏好设置、Git 定时同步与数据体检"
              className="p-1.5 rounded-md text-[#6e6e73] dark:text-[#98989d] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] hover:text-[#1d1d1f] dark:hover:text-white transition-colors"
            >
              <Settings className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </aside>
  )
}
