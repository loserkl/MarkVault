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
  HardDrive
} from 'lucide-react'
import type { Folder, Tag, VaultStats } from '@shared/types'

export type NavSelection =
  | { type: 'all' }
  | { type: 'favorites' }
  | { type: 'conflicts' }
  | { type: 'trash' }
  | { type: 'folder'; folderId: string }
  | { type: 'tag'; tagId: string }

interface SidebarProps {
  width: number
  folders: Folder[]
  tags: Tag[]
  stats: VaultStats | null
  selection: NavSelection
  onSelect: (sel: NavSelection) => void
  onCreateFolder: (name: string, parentId: string | null) => Promise<void>
  onRenameFolder: (id: string, name: string) => Promise<void>
  onDeleteFolder: (id: string) => Promise<void>
  onDeleteTag: (tagId: string) => Promise<void>
  onMoveNoteToFolder: (noteId: string, folderId: string | null) => Promise<void>
  onDropFilesToFolder: (paths: string[], folderId: string | null) => Promise<void>
  onSwitchVault: () => void
  onOpenVaultInOs: () => void
}

export const Sidebar: React.FC<SidebarProps> = ({
  width,
  folders,
  tags,
  stats,
  selection,
  onSelect,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onDeleteTag,
  onMoveNoteToFolder,
  onDropFilesToFolder,
  onSwitchVault,
  onOpenVaultInOs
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
    // Support moving a note into this folder via drag-and-drop!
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
                  className="flex items-center gap-1 py-1 pr-2"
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
                    className="flex-1 min-w-0 text-xs px-2 py-1 rounded-lg border border-indigo-500 bg-white dark:bg-slate-900 focus:outline-none select-text"
                  />
                  <button
                    onClick={() => void submitRename()}
                    className="p-1 text-emerald-600 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => setRenamingId(null)}
                    className="p-1 text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md"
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
                  className={`group flex items-center gap-1.5 pr-2.5 py-1.5 mx-2 rounded-lg cursor-pointer text-[13px] transition-all ${
                    isDragTarget
                      ? 'bg-indigo-100 dark:bg-indigo-900/50 ring-1 ring-indigo-500'
                      : isSelected
                        ? 'bg-indigo-600/12 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 font-semibold'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/55 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      toggleExpand(folder.id)
                    }}
                    className={`w-4 h-4 flex items-center justify-center shrink-0 ${
                      hasChildren ? 'opacity-60 hover:opacity-100' : 'opacity-0 pointer-events-none'
                    }`}
                  >
                    {isExp ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                  </button>
                  {isSelected || isExp ? (
                    <FolderOpen
                      className={`w-4 h-4 shrink-0 ${
                        isSelected ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'
                      }`}
                    />
                  ) : (
                    <FolderIcon className="w-4 h-4 shrink-0 text-slate-400" />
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
                      className="p-0.5 rounded hover:bg-slate-300/70 dark:hover:bg-slate-700"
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
                      className="p-0.5 rounded hover:bg-slate-300/70 dark:hover:bg-slate-700"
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
                      className="p-0.5 rounded hover:bg-rose-100 dark:hover:bg-rose-900/50 hover:text-rose-600"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>

                  <span
                    className={`group-hover:hidden text-[11px] tabular-nums shrink-0 ${
                      isSelected ? 'text-indigo-600/80 dark:text-indigo-300/80' : 'text-slate-400'
                    }`}
                  >
                    {folder.noteCount || 0}
                  </span>
                </div>
              )}

              {creatingParentId === folder.id && (
                <div
                  className="flex items-center gap-1 py-1 pr-2.5"
                  style={{ paddingLeft: `${24 + depth * 14}px` }}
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
                    className="flex-1 min-w-0 text-xs px-2 py-1 rounded-lg border border-indigo-500 bg-white dark:bg-slate-900 focus:outline-none select-text"
                  />
                  <button
                    onClick={() => void submitCreateFolder()}
                    className="p-1 text-emerald-600 hover:bg-slate-200 dark:hover:bg-slate-700 rounded"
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
    `flex items-center gap-2.5 px-2.5 py-1.5 mx-2 rounded-lg cursor-pointer text-[13px] transition-all ${
      active
        ? 'bg-indigo-600/12 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 font-semibold'
        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/55 dark:hover:bg-slate-800/60'
    }`

  const vaultName = stats?.vaultPath
    ? stats.vaultPath.split(/[\\/]/).filter(Boolean).pop()
    : '笔记仓库'

  return (
    <aside
      style={{ width: `${width}px` }}
      className="shrink-0 h-full flex flex-col bg-[#f6f7f9] dark:bg-[#11151e] border-r border-slate-200/80 dark:border-slate-800/80"
    >
      <div className="flex-1 overflow-y-auto py-3 space-y-5">
        {/* Smart Views */}
        <div className="space-y-0.5">
          <div
            onClick={() => onSelect({ type: 'all' })}
            className={navItemClass(selection.type === 'all')}
          >
            <FileText
              className={`w-4 h-4 shrink-0 ${
                selection.type === 'all' ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'
              }`}
            />
            <span className="flex-1 truncate">全部笔记</span>
            <span className="text-[11px] tabular-nums opacity-70">{stats?.noteCount ?? 0}</span>
          </div>

          <div
            onClick={() => onSelect({ type: 'favorites' })}
            className={navItemClass(selection.type === 'favorites')}
          >
            <Star
              className={`w-4 h-4 shrink-0 ${
                selection.type === 'favorites' ? 'text-amber-500 fill-amber-500' : 'text-slate-400'
              }`}
            />
            <span className="flex-1 truncate">收藏夹</span>
          </div>

          {(stats?.conflictCount ?? 0) > 0 && (
            <div
              onClick={() => onSelect({ type: 'conflicts' })}
              className={`flex items-center gap-2.5 px-2.5 py-1.5 mx-2 rounded-lg cursor-pointer text-[13px] transition-colors ${
                selection.type === 'conflicts'
                  ? 'bg-amber-500 text-white font-semibold'
                  : 'bg-amber-500/12 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20'
              }`}
            >
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span className="flex-1 truncate">冲突副本</span>
              <span className="text-[11px] font-semibold px-1.5 rounded-full bg-amber-500/20">
                {stats?.conflictCount}
              </span>
            </div>
          )}

          <div
            onClick={() => onSelect({ type: 'trash' })}
            className={navItemClass(selection.type === 'trash')}
          >
            <Trash2
              className={`w-4 h-4 shrink-0 ${
                selection.type === 'trash' ? 'text-rose-500' : 'text-slate-400'
              }`}
            />
            <span className="flex-1 truncate">回收站</span>
            {(stats?.trashCount ?? 0) > 0 && (
              <span className="text-[11px] tabular-nums opacity-70">{stats?.trashCount}</span>
            )}
          </div>
        </div>

        {/* Folders Tree */}
        <div>
          <div className="px-4 mb-1.5 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              目录
            </span>
            <button
              title="新建文件夹"
              onClick={() => {
                setCreatingParentId(null)
                setNewFolderName('')
              }}
              className="p-1 rounded-md hover:bg-slate-200/80 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
          </div>

          {creatingParentId === null && (
            <div className="flex items-center gap-1 px-3 py-1">
              <input
                autoFocus
                placeholder="新文件夹名称..."
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void submitCreateFolder()
                  if (e.key === 'Escape') setCreatingParentId(undefined)
                }}
                className="flex-1 min-w-0 text-xs px-2.5 py-1 rounded-lg border border-indigo-500 bg-white dark:bg-slate-950 focus:outline-none select-text"
              />
              <button
                onClick={() => void submitCreateFolder()}
                className="p-1 text-emerald-600 hover:bg-slate-200 dark:hover:bg-slate-700 rounded"
              >
                <Check className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="space-y-0.5">
            {renderFolderTree(null, 0)}
            {folders.length === 0 && creatingParentId === undefined && (
              <div className="px-4 py-2 text-xs text-slate-400">点击右上角 + 创建目录</div>
            )}
          </div>
        </div>

        {/* Tags */}
        <div>
          <div className="px-4 mb-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              标签
            </span>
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
                    className="w-3.5 h-3.5 shrink-0"
                    style={{ color: isSelected ? undefined : tag.color || '#6366f1' }}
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
                    className="hidden group-hover:block p-0.5 rounded hover:bg-rose-100 dark:hover:bg-rose-900/50 text-slate-400 hover:text-rose-600"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                  <span className="group-hover:hidden text-[11px] tabular-nums opacity-70">
                    {tag.noteCount ?? 0}
                  </span>
                </div>
              )
            })}
            {tags.length === 0 && (
              <div className="px-4 py-1 text-xs text-slate-400">在笔记顶部添加标签</div>
            )}
          </div>
        </div>
      </div>

      {/* Vault Switcher Footer */}
      <div className="p-2.5 border-t border-slate-200/80 dark:border-slate-800/80 flex items-center gap-1">
        <button
          onClick={onSwitchVault}
          title={`当前仓库: ${stats?.vaultPath || ''}\n点击切换或克隆其他仓库`}
          className="flex-1 min-w-0 flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800/80 transition-colors"
        >
          <HardDrive className="w-3.5 h-3.5 shrink-0 text-indigo-500" />
          <span className="truncate font-medium">{vaultName}</span>
        </button>
        <button
          onClick={onOpenVaultInOs}
          title="在 Finder / 资源管理器中打开仓库文件夹"
          className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800/80 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
        >
          <FolderOpen className="w-3.5 h-3.5" />
        </button>
      </div>
    </aside>
  )
}
