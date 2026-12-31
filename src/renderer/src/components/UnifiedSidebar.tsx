// 导航栏负责切换视图，列表负责展示和操作当前视图中的笔记。
import React, { useEffect, useRef, useState } from 'react'
import type { Folder, InstalledPluginRecord, NoteSummary, Tag, VaultStats } from '@shared/types'
import type { NavSelection, NoteSortBy, NoteSortDir } from '../hooks/useVault'
import { NavRail } from './NavRail'
import { NoteListPanel } from './NoteListPanel'

export type NoteBatchAction =
  | { type: 'move'; folderId: string | null }
  | { type: 'tag'; name: string }
  | { type: 'pin'; value: boolean }
  | { type: 'favorite'; value: boolean }
  | { type: 'delete' }

export interface UnifiedSidebarProps {
  width: number
  narrowWidth: number
  visible: boolean
  dragging?: boolean
  onToggleList: () => void
  onOpenGlobalSearch: () => void
  onResizeStart: () => void
  onResizeStep?: (delta: number) => { width: number; boundary: 'min' | 'max' | null } | void
  isMac: boolean
  title: string
  folders: Folder[]
  tags: Tag[]
  notes: NoteSummary[]
  notesLoading: boolean
  loadedSelection?: NavSelection
  loadedFilter?: string
  isScopePending?: boolean
  homeActive: boolean
  onOpenHome: () => void
  aiHubActive?: boolean
  onOpenAiHub?: () => void
  onBatchNotes: (ids: string[], action: NoteBatchAction) => Promise<void>
  onManageTags: () => void
  stats: VaultStats | null
  selection: NavSelection
  selectedNoteId: string | null
  filterText: string
  sortBy: NoteSortBy
  sortDir?: NoteSortDir
  onSelectNav: (sel: NavSelection) => void
  onFilterTextChange: (val: string) => void
  onCommitFilterNow?: () => void
  onSortByChange: (val: NoteSortBy, dir?: NoteSortDir) => void
  onReorderNotes?: (orderedIds: string[]) => Promise<void>
  onReorderFolders?: (orderedIds: string[]) => Promise<void>
  onSortFoldersByName?: () => Promise<void>
  onSelectNote: (id: string, reuseTab?: boolean) => void
  onOpenNoteBeside?: (id: string) => void
  onFocusEditor: () => void
  onCreateNote: (folderId?: string | null) => void
  onCreateSecretNote?: (folderId?: string | null) => void
  onOpenTemplates: () => void
  onImportFiles: (folderId?: string | null) => void
  onImportFolder: (folderId?: string | null) => void
  onMoveNotePicker?: (note: NoteSummary, anchor: HTMLElement) => void
  onSetNoteReminder?: (id: string) => void
  onCreateFolder: (name: string, parentId: string | null) => Promise<void>
  onRenameFolder: (id: string, name: string) => Promise<void>
  onMoveFolder?: (id: string, parentId: string | null) => Promise<void>
  onDeleteFolder: (id: string) => Promise<void>
  onExportFolderZip?: (folderId: string) => void
  onRenameNote?: (noteId: string, newTitle: string) => Promise<void>
  onLocateNoteInTree?: (noteId: string) => void
  locateNoteRequest?: { noteId: string; seq: number } | null
  onRenameTag?: (tagId: string, newName: string) => Promise<void>
  onDeleteTag: (tagId: string) => Promise<void>
  onTogglePin: (note: NoteSummary) => void
  onToggleFavorite: (note: NoteSummary) => void
  onToggleLock?: (note: NoteSummary) => void
  onToggleSecret?: (note: NoteSummary) => void
  onDuplicateNote: (id: string) => void
  onCopyNoteFile: (id: string) => Promise<void>
  onCopyNoteFiles?: (ids: string[]) => Promise<void>
  onCopyFolderFiles?: (folderId: string) => Promise<void>
  onCopyWikiLink?: (note: NoteSummary) => void
  onSaveAsTemplate?: (noteId: string) => void
  onMoveNoteToFolder: (noteId: string, folderId: string | null) => Promise<void>
  onDropFilesToFolder: (paths: string[], folderId: string | null) => Promise<void>
  onPasteFilesToFolder?: (
    folderId: string | null,
    hintedPaths?: string[],
    options?: { explicit?: boolean }
  ) => Promise<boolean>
  onDeleteNote: (note: NoteSummary) => void
  onRestoreNote: (id: string) => void
  onEmptyTrash: () => void
  emptyingTrash?: boolean
  onSwitchVault: () => void
  onOpenVaultInOs: () => void
  dueReminderCount?: number
  pendingReminderCount?: number
  onOpenDailyNote?: () => void
  onOpenDailyHub?: () => void
  plugins: InstalledPluginRecord[]
  onOpenPluginCenter: () => void
  onOpenPlugin: (pluginId: string) => void
  onOpenSettings: () => void
}

export const UnifiedSidebar: React.FC<UnifiedSidebarProps> = React.memo((props) => {
  const {
    width, narrowWidth, visible, dragging, onResizeStart, onResizeStep, isMac, stats, selection, tags, homeActive, onOpenHome,
    aiHubActive, onOpenAiHub,
    onSelectNav, onRenameTag, onDeleteTag, onManageTags, onSwitchVault, onOpenVaultInOs,
    dueReminderCount, pendingReminderCount, onOpenDailyNote, onOpenDailyHub,
    plugins, onOpenPluginCenter, onOpenPlugin, onOpenSettings, onOpenTemplates,
    ...listProps
  } = props
  const [boundaryHit, setBoundaryHit] = useState<'min' | 'max' | null>(null)
  const boundaryTimerRef = useRef<number | null>(null)
  useEffect(() => () => {
    if (boundaryTimerRef.current !== null) window.clearTimeout(boundaryTimerRef.current)
  }, [])
  const currentWidth = typeof window !== 'undefined' && window.innerWidth < 1100 ? narrowWidth : width
  const triggerResizeStep = (delta: number) => {
    const res = onResizeStep?.(delta)
    if (boundaryTimerRef.current !== null) {
      window.clearTimeout(boundaryTimerRef.current)
      boundaryTimerRef.current = null
    }
    if (res?.boundary) {
      setBoundaryHit(res.boundary)
      boundaryTimerRef.current = window.setTimeout(() => {
        boundaryTimerRef.current = null
        setBoundaryHit(null)
      }, 280)
    } else {
      setBoundaryHit(null)
    }
  }
  return (
    <>
      <NavRail homeActive={homeActive} onOpenHome={onOpenHome} aiHubActive={aiHubActive} onOpenAiHub={onOpenAiHub} isMac={isMac} stats={stats} selection={selection} tags={tags}
        onSelectNav={onSelectNav} onManageTags={onManageTags} onRenameTag={onRenameTag} onDeleteTag={onDeleteTag}
        onSwitchVault={onSwitchVault} onOpenVaultInOs={onOpenVaultInOs}
        dueReminderCount={dueReminderCount} pendingReminderCount={pendingReminderCount}
        onOpenDailyNote={onOpenDailyNote} onOpenDailyHub={onOpenDailyHub}
        plugins={plugins} onOpenPluginCenter={onOpenPluginCenter} onOpenPlugin={onOpenPlugin} onOpenSettings={onOpenSettings} />
      <div
        className="mv-sidebar-shell mv-note-list-shell h-full shrink-0 overflow-hidden"
        aria-hidden={!visible}
        inert={!visible}
        data-visible={visible}
        data-dragging={Boolean(dragging)}
        style={{ '--mv-list-width': `${width}px`, '--mv-list-narrow-width': `${narrowWidth}px` } as React.CSSProperties}
      >
        <NoteListPanel {...listProps} visible={visible} isMac={isMac} stats={stats} selection={selection} tags={tags}
          onSelectNav={onSelectNav} onOpenTemplates={onOpenTemplates} />
      </div>
      {visible && (
        <div
          role="separator"
          aria-label="调整侧边栏宽度"
          aria-orientation="vertical"
          aria-valuemin={160}
          aria-valuemax={380}
          aria-valuenow={currentWidth}
          aria-valuetext={
            boundaryHit === 'min'
              ? `${currentWidth}px（已达最窄）`
              : boundaryHit === 'max'
                ? `${currentWidth}px（已达最宽）`
                : `${currentWidth}px`
          }
          tabIndex={0}
          data-boundary-hit={boundaryHit ? 'true' : undefined}
          className={`pane-resizer mv-list-resizer ${dragging ? 'dragging' : ''}`}
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
              event.preventDefault()
              triggerResizeStep(event.key === 'ArrowRight' ? 10 : -10)
            } else if (event.key === 'Home') {
              event.preventDefault()
              triggerResizeStep(-1000)
            } else if (event.key === 'End') {
              event.preventDefault()
              triggerResizeStep(1000)
            }
          }}
          onMouseDown={(event) => {
            event.preventDefault()
            onResizeStart()
          }}
        />
      )}
    </>
  )
})
UnifiedSidebar.displayName = 'UnifiedSidebar'
