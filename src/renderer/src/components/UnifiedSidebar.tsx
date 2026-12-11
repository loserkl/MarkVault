// 导航栏负责切换视图，列表负责展示和操作当前视图中的笔记。
import React from 'react'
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
  onSortByChange: (val: NoteSortBy) => void
  onSelectNote: (id: string, reuseTab?: boolean) => void
  onFocusEditor: () => void
  onCreateNote: (folderId?: string | null) => void
  onOpenTemplates: () => void
  onMoveNotePicker?: (note: NoteSummary, anchor: HTMLElement) => void
  onSetNoteReminder?: (id: string) => void
  onImportAny: () => void
  onImportFolder: () => void
  onImportZipFolder?: () => void
  onCreateFolder: (name: string, parentId: string | null) => Promise<void>
  onRenameFolder: (id: string, name: string) => Promise<void>
  onDeleteFolder: (id: string) => Promise<void>
  onRenameTag?: (tagId: string, newName: string) => Promise<void>
  onDeleteTag: (tagId: string) => Promise<void>
  onTogglePin: (note: NoteSummary) => void
  onToggleFavorite: (note: NoteSummary) => void
  onToggleLock?: (note: NoteSummary) => void
  onDuplicateNote: (id: string) => void
  onCopyNoteFile: (id: string) => Promise<void>
  onCopyWikiLink?: (note: NoteSummary) => void
  onSaveAsTemplate?: (noteId: string) => void
  onMoveNoteToFolder: (noteId: string, folderId: string | null) => Promise<void>
  onDropFilesToFolder: (paths: string[], folderId: string | null) => Promise<void>
  onDeleteNote: (note: NoteSummary) => void
  onRestoreNote: (id: string) => void
  onEmptyTrash: () => void
  emptyingTrash?: boolean
  onSwitchVault: () => void
  onOpenVaultInOs: () => void
  onOpenHelp?: () => void
  dueReminderCount?: number
  pendingReminderCount?: number
  onOpenDailyNote?: () => void
  onOpenDailyHub?: () => void
  onOpenVisualCenter?: (tab?: 'memory' | 'storage' | 'insights' | 'extensions') => void
  onOpenInsights?: () => void
  onOpenTasks?: () => void
  pinnedPlugins?: InstalledPluginRecord[]
  onOpenPluginCenter?: () => void
  onOpenPlugin?: (pluginId: string) => void
  onToggleWidget?: () => void
  onOpenSettings: (
    tab?: 'general' | 'appearance' | 'ai' | 'sync' | 'storage' | 'about',
    highlightIssue?: boolean
  ) => void
}

export const UnifiedSidebar: React.FC<UnifiedSidebarProps> = React.memo((props) => {
  const {
    width, narrowWidth, visible, dragging, onResizeStart, isMac, stats, selection, tags, homeActive, onOpenHome,
    onSelectNav, onRenameTag, onDeleteTag, onManageTags, onSwitchVault, onOpenVaultInOs,
    onOpenHelp, dueReminderCount, pendingReminderCount,
    onOpenDailyNote, onOpenDailyHub, onOpenVisualCenter, onOpenInsights, onOpenTasks, pinnedPlugins,
    onOpenPluginCenter, onOpenPlugin, onToggleWidget, onOpenSettings,
    onOpenTemplates, onImportAny, onImportFolder, onImportZipFolder,
    ...listProps
  } = props
  return (
    <>
      <NavRail homeActive={homeActive} onOpenHome={onOpenHome} isMac={isMac} stats={stats} selection={selection} tags={tags}
        onSelectNav={onSelectNav} onManageTags={onManageTags} onRenameTag={onRenameTag} onDeleteTag={onDeleteTag}
        onSwitchVault={onSwitchVault} onOpenVaultInOs={onOpenVaultInOs} onOpenHelp={onOpenHelp}
        dueReminderCount={dueReminderCount} pendingReminderCount={pendingReminderCount}
        onOpenDailyNote={onOpenDailyNote} onOpenDailyHub={onOpenDailyHub}
        onOpenVisualCenter={onOpenVisualCenter}
        onOpenInsights={onOpenInsights} onOpenTasks={onOpenTasks} pinnedPlugins={pinnedPlugins}
        onOpenPluginCenter={onOpenPluginCenter} onOpenPlugin={onOpenPlugin} onToggleWidget={onToggleWidget}
        onOpenSettings={onOpenSettings} onOpenTemplates={onOpenTemplates} onImportAny={onImportAny}
        onImportFolder={onImportFolder} onImportZipFolder={onImportZipFolder} />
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
          className={`pane-resizer mv-list-resizer ${dragging ? 'dragging' : ''}`}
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
