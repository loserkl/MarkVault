import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import { Upload } from 'lucide-react'
import type { AppConfig, ImportProgress, ImportResult, Note, NoteSummary } from '@shared/types'
import { UnifiedSidebar } from './components/UnifiedSidebar'
import { MarkdownEditor, type EditorViewMode } from './components/MarkdownEditor'
import { ImportProgressCard } from './components/ImportProgressCard'
import type { SettingsTab } from './components/SettingsModal'
import type { HelpTab } from './components/HelpGuideModal'
import type { NoteTemplate } from './data/templates'
import { useVault, type NavSelection } from './hooks/useVault'
import { useNoteAutosave } from './hooks/useNoteAutosave'
import { useSyncStatus } from './hooks/useSyncStatus'
import { clearMermaidCache } from './utils/mermaidRenderer'
import { clearCodeHighlightCache } from './components/editor/codeHighlightPlugin'
import { commitFocusedNodeViewDraft } from './components/editor/nodeViewDraft'
import { useConfirm, useToast } from './ui'

// Lazy-load secondary screens & modals so initial startup bundle stays lean
const WelcomeScreen = lazy(() =>
  import('./components/WelcomeScreen').then((m) => ({ default: m.WelcomeScreen }))
)
const QuickSearchModal = lazy(() =>
  import('./components/QuickSearchModal').then((m) => ({ default: m.QuickSearchModal }))
)
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
)
const TemplateModal = lazy(() =>
  import('./components/TemplateModal').then((m) => ({ default: m.TemplateModal }))
)
const HelpGuideModal = lazy(() =>
  import('./components/HelpGuideModal').then((m) => ({ default: m.HelpGuideModal }))
)
const VersionHistoryModal = lazy(() =>
  import('./components/VersionHistoryModal').then((m) => ({ default: m.VersionHistoryModal }))
)
const ConflictResolveSheet = lazy(() =>
  import('./components/ConflictResolveSheet').then((m) => ({ default: m.ConflictResolveSheet }))
)
const DailyHubModal = lazy(() =>
  import('./components/DailyHubModal').then((m) => ({ default: m.DailyHubModal }))
)

export default function App() {
  const toast = useToast()
  const confirm = useConfirm()

  const [appConfig, setAppConfig] = useState<AppConfig | null>(null)
  const [isDark, setIsDark] = useState(false)

  // Layout state (single unified Apple sidebar + spacious editor)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [viewMode, setViewModeState] = useState<EditorViewMode>('edit')
  const setViewMode = useCallback((mode: EditorViewMode) => {
    commitFocusedNodeViewDraft()
    setViewModeState(mode)
  }, [])
  const [sidebarWidth, setSidebarWidth] = useState<number>(
    () => Number(localStorage.getItem('mv:unifiedSidebarW')) || 284
  )
  const sidebarWidthRef = useRef(sidebarWidth)
  sidebarWidthRef.current = sidebarWidth
  const [draggingSidebar, setDraggingSidebar] = useState(false)
  const [editorFocusTrigger, setEditorFocusTrigger] = useState(0)

  // Sheets & Overlays
  const [searchOpen, setSearchOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [dailyHubOpen, setDailyHubOpen] = useState(false)
  const [reminderBadge, setReminderBadge] = useState<{ pendingCount: number; dueCount: number }>({
    pendingCount: 0,
    dueCount: 0
  })
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('sync')
  const [highlightSyncIssue, setHighlightSyncIssue] = useState(false)
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [helpTab, setHelpTab] = useState<HelpTab>('quickstart')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [conflictCopyId, setConflictCopyId] = useState<string | null>(null)
  const [importProgress, setImportProgress] = useState<ImportProgress | null>(null)
  const handleDismissImportProgress = useCallback(() => setImportProgress(null), [])
  const [emptyingTrash, setEmptyingTrash] = useState(false)
  const emptyingTrashRef = useRef(false)
  const [globalDragOver, setGlobalDragOver] = useState(false)
  const dragDepthRef = useRef(0)

  const vaultPath = appConfig?.currentVaultPath ?? null

  const {
    folders,
    tags,
    notes,
    stats,
    selection,
    setSelection,
    filterText,
    setFilterText,
    sortBy,
    setSortBy,
    activeListTitle,
    refreshMetadata,
    refreshNotesList,
    patchNoteInList
  } = useVault(vaultPath)

  const openSettings = useCallback((tab: SettingsTab = 'sync', highlightIssue = false) => {
    setSettingsTab(tab)
    setHighlightSyncIssue(highlightIssue)
    setSettingsOpen(true)
  }, [])

  const { syncStatus, refreshSyncStatus } = useSyncStatus(vaultPath, (errMsg) => {
    toast({
      kind: 'error',
      message: errMsg,
      action: { label: '去处理', onClick: () => openSettings('sync', true) },
      durationMs: 6000
    })
  })

  const refreshVaultLists = useCallback(async () => {
    await Promise.all([refreshMetadata(), refreshNotesList()])
  }, [refreshMetadata, refreshNotesList])

  const handleOpenConflictCopy = useCallback(
    (copyId: string) => {
      setSelection({ type: 'conflicts' })
      setConflictCopyId(copyId)
    },
    [setSelection]
  )

  const {
    activeNote,
    setActiveNote,
    backlinks,
    saving,
    markDirty,
    flushPendingSave,
    selectNote,
    handleChangeTitle,
    handleChangeContent,
    handleVaultReloaded
  } = useNoteAutosave({
    onAfterSave: refreshVaultLists,
    onNoteSaved: patchNoteInList,
    onOpenConflictCopy: handleOpenConflictCopy
  })

  // Stable refs prevent callbacks & IPC listeners from churning on every keystroke/note edit
  const activeNoteRef = useRef<Note | null>(activeNote)
  activeNoteRef.current = activeNote
  const notesRef = useRef(notes)
  notesRef.current = notes
  const foldersRef = useRef(folders)
  foldersRef.current = folders
  const selectionRef = useRef(selection)
  selectionRef.current = selection
  const platformRef = useRef(appConfig?.platform)
  platformRef.current = appConfig?.platform
  const isDarkRef = useRef(isDark)
  isDarkRef.current = isDark
  const syncStateRef = useRef(syncStatus.state)
  syncStateRef.current = syncStatus.state

  // Auto-select first note when opening vault with no active note
  useEffect(() => {
    if (!vaultPath || activeNote || notes.length === 0) return
    void window.api.getNote(notes[0].id).then(setActiveNote)
  }, [vaultPath, activeNote, notes, setActiveNote])

  // Global dragend/drop cleanup so the file-drop overlay can NEVER stay stuck on screen
  useEffect(() => {
    const clearDrag = () => {
      dragDepthRef.current = 0
      setGlobalDragOver(false)
    }
    window.addEventListener('dragend', clearDrag)
    window.addEventListener('drop', clearDrag)
    return () => {
      window.removeEventListener('dragend', clearDrag)
      window.removeEventListener('drop', clearDrag)
    }
  }, [])

  // Native macOS inactive window state (.window-inactive dims sidebar/list selection)
  useEffect(() => {
    const onBlur = () => document.documentElement.classList.add('window-inactive')
    const onFocus = () => document.documentElement.classList.remove('window-inactive')
    window.addEventListener('blur', onBlur)
    window.addEventListener('focus', onFocus)
    return () => {
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('focus', onFocus)
    }
  }, [])

  // Resizable unified sidebar divider (rAF-coalesced + single localStorage write on mouseup)
  useEffect(() => {
    if (!draggingSidebar) return
    let rafId: number | null = null
    let pendingWidth = sidebarWidthRef.current
    const onMove = (e: MouseEvent) => {
      pendingWidth = Math.max(240, Math.min(380, e.clientX))
      if (rafId === null) {
        rafId = requestAnimationFrame(() => {
          rafId = null
          setSidebarWidth(pendingWidth)
        })
      }
    }
    const onUp = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId)
        rafId = null
      }
      setSidebarWidth(pendingWidth)
      localStorage.setItem('mv:unifiedSidebarW', String(pendingWidth))
      setDraggingSidebar(false)
    }
    document.body.style.cursor = 'col-resize'
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId)
      document.body.style.cursor = ''
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [draggingSidebar])

  // System / Light / Dark theme sync
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const mode = appConfig?.theme || 'system'
      const dark = mode === 'dark' || (mode === 'system' && mq.matches)
      setIsDark(dark)
      document.documentElement.classList.toggle('dark', dark)
    }
    apply()
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [appConfig?.theme])

  useEffect(() => {
    void window.api.getAppConfig().then(setAppConfig)
  }, [])

  const getCurrentTargetFolderId = useCallback(
    () => (selectionRef.current.type === 'folder' ? selectionRef.current.folderId : null),
    []
  )

  const isDescendantFolder = useCallback((targetFolderId: string, deletedRootId: string): boolean => {
    let cur: string | null = targetFolderId
    const visited = new Set<string>()
    const list = foldersRef.current
    while (cur && !visited.has(cur)) {
      if (cur === deletedRootId) return true
      visited.add(cur)
      cur = list.find((f) => f.id === cur)?.parentId ?? null
    }
    return false
  }, [])

  const handleCreateNote = useCallback(
    async (explicitFolderId?: string | null) => {
      await flushPendingSave()
      const folderId =
        explicitFolderId !== undefined ? explicitFolderId : getCurrentTargetFolderId()
      const curSel = selectionRef.current
      if (curSel.type === 'trash' || curSel.type === 'conflicts') {
        setSelection({ type: 'tree' })
      }
      const created = await window.api.createNote({
        folderId,
        title: '无标题笔记',
        contentMd: ''
      })
      setActiveNote(created)
      await refreshVaultLists()
      setEditorFocusTrigger((c) => c + 1)
    },
    [flushPendingSave, getCurrentTargetFolderId, setSelection, setActiveNote, refreshVaultLists]
  )

  const handleCreateFromTemplate = useCallback(
    async (tpl: NoteTemplate) => {
      await flushPendingSave()
      const folderId = getCurrentTargetFolderId()
      const curSel = selectionRef.current
      if (curSel.type === 'trash' || curSel.type === 'conflicts') {
        setSelection({ type: 'all' })
      }
      const created = await window.api.createNote({
        folderId,
        title: tpl.defaultTitle,
        contentMd: tpl.contentMd
      })
      for (const tagName of tpl.tags) {
        try {
          await window.api.createAndAttachTag(created.id, tagName)
        } catch {
          // ignore
        }
      }
      const loaded = await window.api.getNote(created.id)
      setActiveNote(loaded)
      await refreshVaultLists()
      toast({ kind: 'success', message: `已从「${tpl.name}」创建笔记` })
    },
    [flushPendingSave, getCurrentTargetFolderId, setSelection, setActiveNote, refreshVaultLists, toast]
  )

  const handleImportResult = useCallback(
    async (res: ImportResult | null) => {
      if (!res) return
      if (
        res.importedNotes.length > 0 &&
        (selectionRef.current.type === 'trash' || selectionRef.current.type === 'conflicts')
      ) {
        setSelection({ type: 'tree' })
      }
      await refreshVaultLists()
      if (res.importedNotes.length > 0) {
        const first = await window.api.getNote(res.importedNotes[0].id)
        setActiveNote(first)
      }
    },
    [refreshVaultLists, setActiveNote, setSelection]
  )

  const handleImportAny = useCallback(async () => {
    try {
      const res = await window.api.importAnyDialog(getCurrentTargetFolderId())
      await handleImportResult(res)
    } catch {
      // ImportProgressCard displays the error state from main process
    }
  }, [getCurrentTargetFolderId, handleImportResult])

  const handleImportWord = useCallback(async () => {
    try {
      const res = await window.api.importWordDialog(getCurrentTargetFolderId())
      await handleImportResult(res)
    } catch {
      // ImportProgressCard displays the error state from main process
    }
  }, [getCurrentTargetFolderId, handleImportResult])

  const handleImportMdFiles = useCallback(async () => {
    try {
      const res = await window.api.importMdFilesDialog(getCurrentTargetFolderId(), false)
      await handleImportResult(res)
    } catch {
      // ImportProgressCard displays the error state from main process
    }
  }, [getCurrentTargetFolderId, handleImportResult])

  const handleImportMdFolder = useCallback(async () => {
    try {
      const res = await window.api.importMdFolderDialog(getCurrentTargetFolderId(), false)
      await handleImportResult(res)
    } catch {
      // ImportProgressCard displays the error state from main process
    }
  }, [getCurrentTargetFolderId, handleImportResult])

  const handleImportZipFolder = useCallback(async () => {
    try {
      const res = await window.api.importZipFolderDialog(getCurrentTargetFolderId(), false)
      await handleImportResult(res)
    } catch {
      // ImportProgressCard displays the error state from main process
    }
  }, [getCurrentTargetFolderId, handleImportResult])

  const handleSyncNow = useCallback(async () => {
    await flushPendingSave()
    const res = await window.api.syncNow()
    await refreshVaultLists()
    await refreshSyncStatus()

    if (!res.ok) {
      toast({ kind: 'error', message: res.message })
    } else if (res.status === 'conflict_copies') {
      toast({
        kind: 'info',
        message: `有 ${res.mergeReport?.conflictCopiesCreated ?? 1} 篇笔记存在冲突`,
        action: { label: '查看', onClick: () => setSelection({ type: 'conflicts' }) },
        durationMs: 6000
      })
    } else if (res.status !== 'noop') {
      toast({ kind: 'success', message: res.message })
    }
  }, [flushPendingSave, refreshVaultLists, refreshSyncStatus, toast, setSelection])

  const handleDeleteNoteWithUndo = useCallback(
    async (noteId: string) => {
      await flushPendingSave()
      await window.api.deleteNote(noteId)
      // Refresh vault lists BEFORE clearing activeNote so auto-select never re-opens the just-deleted note!
      await refreshVaultLists()
      if (activeNoteRef.current?.id === noteId) {
        const nextNote = notesRef.current.find((n) => n.id !== noteId)
        if (nextNote) {
          const loaded = await window.api.getNote(nextNote.id)
          setActiveNote(loaded)
        } else {
          setActiveNote(null)
        }
      }
      toast({
        kind: 'info',
        message: '已移到废纸篓',
        action: {
          label: '撤销',
          onClick: () => {
            void window.api.restoreNote(noteId).then(async (restored) => {
              if (restored) setActiveNote(restored)
              await refreshVaultLists()
            })
          }
        },
        durationMs: 5000
      })
    },
    [flushPendingSave, setActiveNote, refreshVaultLists, toast]
  )

  const handleExportNote = useCallback(
    async (format: 'md' | 'md_zip' | 'docx' | 'html' | 'pdf' | 'txt' | 'csv') => {
      const curr = activeNoteRef.current
      if (!curr) {
        toast({ kind: 'error', message: '请先选择一篇笔记' })
        return
      }
      await flushPendingSave()
      try {
        const res = await window.api.exportNote(curr.id, format)
        if (res) {
          toast({
            kind: 'success',
            message: '导出完成',
            action: {
              label: platformRef.current === 'darwin' ? '在访达中显示' : '打开所在文件夹',
              onClick: () => void window.api.showItemInFolder(res.filePath)
            },
            durationMs: 5000
          })
        }
      } catch (err) {
        toast({
          kind: 'error',
          message: `导出失败：${err instanceof Error ? err.message : String(err)}`
        })
      }
    },
    [flushPendingSave, toast]
  )

  const handleExportVaultZip = useCallback(async () => {
    await flushPendingSave()
    try {
      const folderId = selectionRef.current.type === 'folder' ? selectionRef.current.folderId : null
      const res = await window.api.exportVaultZip(folderId)
      if (res) {
        toast({
          kind: 'success',
          message: `已导出 ${res.noteCount} 篇笔记`,
          action: {
            label: platformRef.current === 'darwin' ? '在访达中显示' : '打开所在文件夹',
            onClick: () => void window.api.showItemInFolder(res.filePath)
          },
          durationMs: 5000
        })
      }
    } catch (err) {
      toast({
        kind: 'error',
        message: `导出失败：${err instanceof Error ? err.message : String(err)}`
      })
    }
  }, [flushPendingSave, toast])

  // Stable sidebar callbacks so React.memo(UnifiedSidebar) never re-renders while typing!
  const handleSelectNav = useCallback(
    (sel: NavSelection) => {
      setSelection(sel)
      setFilterText('')
    },
    [setSelection, setFilterText]
  )
  const handleCollapseSidebar = useCallback(() => setSidebarOpen(false), [])
  const handleOpenGlobalSearch = useCallback(() => setSearchOpen(true), [])
  const handleSelectNoteCb = useCallback((id: string) => void selectNote(id), [selectNote])
  const handleFocusEditor = useCallback(() => setEditorFocusTrigger((c) => c + 1), [])
  const handleCreateNoteCb = useCallback(
    (folderId?: string | null) => void handleCreateNote(folderId),
    [handleCreateNote]
  )
  const handleOpenTemplates = useCallback(() => setTemplatesOpen(true), [])
  const handleImportAnyCb = useCallback(() => void handleImportAny(), [handleImportAny])
  const handleImportFolderCb = useCallback(() => void handleImportMdFolder(), [handleImportMdFolder])
  const handleImportZipFolderCb = useCallback(() => void handleImportZipFolder(), [handleImportZipFolder])
  const handleCreateFolder = useCallback(
    async (name: string, parentId: string | null) => {
      await window.api.createFolder(name, parentId)
      await refreshMetadata()
    },
    [refreshMetadata]
  )
  const handleRenameFolder = useCallback(
    async (id: string, name: string) => {
      await window.api.renameFolder(id, name)
      await refreshMetadata()
    },
    [refreshMetadata]
  )
  const handleDeleteFolder = useCallback(
    async (id: string) => {
      await flushPendingSave()
      await window.api.deleteFolder(id)
      const curSel = selectionRef.current
      if (curSel.type === 'folder' && isDescendantFolder(curSel.folderId, id)) {
        setSelection({ type: 'all' })
      }
      await refreshVaultLists()
      const curNote = activeNoteRef.current
      if (curNote?.folderId && isDescendantFolder(curNote.folderId, id)) {
        setActiveNote(null)
      }
    },
    [flushPendingSave, isDescendantFolder, setSelection, refreshVaultLists, setActiveNote]
  )
  const handleDeleteTag = useCallback(
    async (tagId: string) => {
      await flushPendingSave()
      await window.api.deleteTag(tagId)
      const curSel = selectionRef.current
      if (curSel.type === 'tag' && curSel.tagId === tagId) {
        setSelection({ type: 'all' })
      }
      await refreshVaultLists()
      const curNote = activeNoteRef.current
      if (curNote) {
        const fresh = await window.api.getNote(curNote.id)
        setActiveNote(fresh)
      }
    },
    [flushPendingSave, setSelection, refreshVaultLists, setActiveNote]
  )
  const handleTogglePin = useCallback(
    async (note: NoteSummary) => {
      await flushPendingSave()
      const updated = await window.api.updateNote(note.id, { isPinned: !note.isPinned })
      if (activeNoteRef.current?.id === note.id) setActiveNote(updated)
      await refreshVaultLists()
    },
    [flushPendingSave, setActiveNote, refreshVaultLists]
  )
  const handleToggleFavorite = useCallback(
    async (note: NoteSummary) => {
      await flushPendingSave()
      const updated = await window.api.updateNote(note.id, { isFavorite: !note.isFavorite })
      if (activeNoteRef.current?.id === note.id) setActiveNote(updated)
      await refreshVaultLists()
    },
    [flushPendingSave, setActiveNote, refreshVaultLists]
  )
  const handleDuplicateNote = useCallback(
    async (id: string) => {
      await flushPendingSave()
      const copy = await window.api.duplicateNote(id)
      setActiveNote(copy)
      await refreshVaultLists()
      toast({ kind: 'success', message: `已创建副本「${copy.title}」` })
    },
    [flushPendingSave, setActiveNote, refreshVaultLists, toast]
  )
  const handleMoveNoteToFolder = useCallback(
    async (noteId: string, folderId: string | null) => {
      await flushPendingSave()
      const updated = await window.api.updateNote(noteId, { folderId })
      if (activeNoteRef.current?.id === noteId) setActiveNote(updated)
      await refreshVaultLists()
      const name = foldersRef.current.find((f) => f.id === folderId)?.name || '根目录'
      toast({ kind: 'success', message: `已移至「${name}」` })
    },
    [flushPendingSave, setActiveNote, refreshVaultLists, toast]
  )
  const handleDropFilesToFolder = useCallback(
    async (paths: string[], folderId: string | null) => {
      dragDepthRef.current = 0
      setGlobalDragOver(false)
      try {
        const res = await window.api.importDroppedPaths(paths, folderId)
        await handleImportResult(res)
      } catch {
        // ImportProgressCard displays the error state from main process
      }
    },
    [handleImportResult]
  )
  const handleDeleteNoteFromSidebar = useCallback(
    (note: NoteSummary) => void handleDeleteNoteWithUndo(note.id),
    [handleDeleteNoteWithUndo]
  )
  const handleRestoreNote = useCallback(
    async (id: string) => {
      const restored = await window.api.restoreNote(id)
      if (restored) setActiveNote(restored)
      await refreshVaultLists()
      toast({ kind: 'success', message: '笔记已放回原处' })
    },
    [setActiveNote, refreshVaultLists, toast]
  )
  const handleEmptyTrash = useCallback(async () => {
    if (emptyingTrashRef.current) return
    const ok = await confirm({
      title: '清空废纸篓？',
      message: '废纸篓中的笔记将被永久清空，此操作不可撤销。',
      confirmText: '清空废纸篓',
      destructive: true
    })
    if (!ok) return
    emptyingTrashRef.current = true
    setEmptyingTrash(true)
    try {
      await flushPendingSave()
      const purged = await window.api.emptyTrash()
      await refreshVaultLists()
      if (activeNoteRef.current?.isDeleted) setActiveNote(null)
      toast({
        kind: 'success',
        message: purged > 0 ? `已永久清空 ${purged} 篇废纸篓笔记` : '废纸篓已清空'
      })
    } catch (err) {
      toast({
        kind: 'error',
        message: `清空废纸篓失败：${err instanceof Error ? err.message : String(err)}`
      })
    } finally {
      emptyingTrashRef.current = false
      setEmptyingTrash(false)
    }
  }, [confirm, flushPendingSave, refreshVaultLists, setActiveNote, toast])
  const handleSwitchVault = useCallback(async () => {
    await flushPendingSave()
    clearCodeHighlightCache()
    clearMermaidCache()
    await window.api.closeVault()
    const fresh = await window.api.getAppConfig()
    setAppConfig(fresh)
    setActiveNote(null)
  }, [flushPendingSave, setActiveNote])
  const handleOpenVaultInOs = useCallback(() => void window.api.openVaultInOs(), [])
  const handleSyncNowCb = useCallback(() => void handleSyncNow(), [handleSyncNow])
  const handleResumeSync = useCallback(() => void window.api.resumeSync(), [])
  const handleOpenDailyHub = useCallback(() => setDailyHubOpen(true), [])
  const handleToggleWidget = useCallback(() => void window.api.toggleWidget(), [])
  const handleOpenDailyNote = useCallback(async () => {
    await flushPendingSave()
    const res = await window.api.openOrCreateDailyNote()
    setActiveNote(res.note)
    if (res.created) {
      await refreshVaultLists()
      toast({ kind: 'success', message: `已创建今日日记「${res.note.title}」` })
    }
    setEditorFocusTrigger((c) => c + 1)
  }, [flushPendingSave, setActiveNote, refreshVaultLists, toast])
  const handleOpenDailyNoteCb = useCallback(() => void handleOpenDailyNote(), [handleOpenDailyNote])

  // Event-driven reminder badge sync (zero polling!)
  useEffect(() => {
    if (!vaultPath) {
      setReminderBadge({ pendingCount: 0, dueCount: 0 })
      return
    }
    const refreshBadge = () => {
      void window.api.getDailySummary().then((sum) => {
        if (sum) {
          setReminderBadge({ pendingCount: sum.pendingCount, dueCount: sum.dueCount })
        }
      })
    }
    refreshBadge()
    return window.api.onRemindersChanged(refreshBadge)
  }, [vaultPath])

  // IPC subscriptions (vault:reloaded & native menu bar actions) — stable deps, zero keystroke churn!
  useEffect(() => {
    const unsubReload = window.api.onVaultReloaded((payload) => {
      void refreshVaultLists()
      void handleVaultReloaded(payload)
      if (payload?.conflictCount && payload.conflictCount > 0) {
        toast({
          kind: 'info',
          message: `有 ${payload.conflictCount} 篇笔记存在冲突`,
          action: { label: '查看', onClick: () => setSelection({ type: 'conflicts' }) },
          durationMs: 6000
        })
      } else if (payload?.changedNoteIds && payload.changedNoteIds.length > 0 && !payload.localSource) {
        toast({ kind: 'info', message: '已从其他设备同步更新' })
      }
    })

    const unsubOpenNote = window.api.onOpenNoteRequest((noteId) => {
      if (!vaultPath) return
      void selectNote(noteId)
    })

    const unsubMenu = window.api.onMenuAction((action) => {
      if (action === 'toggle-theme') {
        void window.api.setTheme(isDarkRef.current ? 'light' : 'dark').then(setAppConfig)
        return
      }
      if (action === 'open-shortcuts') {
        setHelpTab('shortcuts')
        setHelpOpen(true)
        return
      }
      if (action === 'open-help') {
        setHelpTab('quickstart')
        setHelpOpen(true)
        return
      }
      // Vault-scoped menu actions must do nothing while on WelcomeScreen
      if (!vaultPath) return

      if (action === 'new-note') void handleCreateNote()
      else if (action === 'open-daily-note') void handleOpenDailyNote()
      else if (action === 'open-daily-hub') setDailyHubOpen(true)
      else if (action === 'new-from-template') setTemplatesOpen(true)
      else if (action === 'quick-search') setSearchOpen((v) => !v)
      else if (action === 'open-settings') openSettings('general', false)
      else if (action === 'open-sync-logs') openSettings('sync', false)
      else if (action === 'sync-now') void handleSyncNow()
      else if (action === 'toggle-sync-pause') {
        void (syncStateRef.current === 'paused' ? window.api.resumeSync() : window.api.pauseSync())
      } else if (action === 'import-any') void handleImportAny()
      else if (action === 'import-word') void handleImportWord()
      else if (action === 'import-md-files') void handleImportMdFiles()
      else if (action === 'import-md-folder') void handleImportMdFolder()
      else if (action === 'import-zip-folder') void handleImportZipFolder()
      else if (action === 'export-md') void handleExportNote('md')
      else if (action === 'export-pdf') void handleExportNote('pdf')
      else if (action === 'export-docx') void handleExportNote('docx')
      else if (action === 'toggle-zen') setSidebarOpen((v) => !v)
      else if (action === 'view-edit') setViewMode('edit')
      else if (action === 'view-split') setViewMode('split')
      else if (action === 'view-preview') setViewMode('preview')
    })

    const unsubImportProgress = window.api.onImportProgress((progress) => {
      setImportProgress(progress)
    })

    return () => {
      unsubReload()
      unsubOpenNote()
      unsubMenu()
      unsubImportProgress()
    }
  }, [
    vaultPath,
    refreshVaultLists,
    handleVaultReloaded,
    toast,
    setSelection,
    selectNote,
    handleCreateNote,
    handleOpenDailyNote,
    openSettings,
    handleSyncNow,
    handleImportAny,
    handleImportWord,
    handleImportMdFiles,
    handleImportMdFolder,
    handleImportZipFolder,
    handleExportNote,
    setViewMode
  ])

  // Fallback global shortcuts (non-macOS where native menu may be hidden; macOS uses Menu accelerators cleanly with zero double-trigger)
  useEffect(() => {
    if (!vaultPath || appConfig?.platform === 'darwin') return
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (!mod || e.altKey) return
      const key = e.key.toLowerCase()
      if (key === 'k' && !e.shiftKey) {
        e.preventDefault()
        setSearchOpen((v) => !v)
      } else if (key === 's' && e.shiftKey) {
        e.preventDefault()
        void handleSyncNow()
      } else if (key === 'd' && e.shiftKey) {
        e.preventDefault()
        void handleOpenDailyNote()
      } else if (key === 't' && e.shiftKey) {
        e.preventDefault()
        setDailyHubOpen((v) => !v)
      } else if (e.key === '\\' && !e.shiftKey) {
        e.preventDefault()
        setSidebarOpen((v) => !v)
      } else if (e.key === '1' && !e.shiftKey) {
        e.preventDefault()
        setViewMode('edit')
      } else if (e.key === '2' && !e.shiftKey) {
        e.preventDefault()
        setViewMode('split')
      } else if (e.key === '3' && !e.shiftKey) {
        e.preventDefault()
        setViewMode('preview')
      } else if (e.key === '/' && !e.shiftKey) {
        e.preventDefault()
        setHelpTab('shortcuts')
        setHelpOpen(true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [vaultPath, appConfig?.platform, handleSyncNow, handleOpenDailyNote, setViewMode])

  if (!appConfig) {
    return <div className="h-full w-full bg-window" />
  }

  const isMac = appConfig.platform === 'darwin'

  if (!appConfig.currentVaultPath) {
    return (
      <Suspense fallback={<div className="h-full w-full bg-window" />}>
        <WelcomeScreen
          recentVaults={appConfig.recentVaults}
          isMac={isMac}
          onVaultOpened={async () => {
            clearCodeHighlightCache()
            clearMermaidCache()
            const fresh = await window.api.getAppConfig()
            setAppConfig(fresh)
            setActiveNote(null)
            setSelection({ type: 'tree' })
          }}
        />
      </Suspense>
    )
  }

  const handleGlobalDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    dragDepthRef.current = 0
    setGlobalDragOver(false)
    if (e.dataTransfer.getData('application/x-markvault-note')) return
    const files = Array.from(e.dataTransfer.files).filter((f) => !f.type.startsWith('image/'))
    if (files.length === 0) return
    const paths = files.map((f) => window.api.getPathForFile(f)).filter(Boolean)
    if (paths.length > 0) {
      try {
        const res = await window.api.importDroppedPaths(paths, getCurrentTargetFolderId())
        await handleImportResult(res)
      } catch {
        // ImportProgressCard displays the error state from main process
      }
    }
  }

  return (
    <div
      onDragEnter={(e) => {
        if (
          Array.from(e.dataTransfer.items).some(
            (i) => i.kind === 'file' && !i.type.startsWith('image/')
          )
        ) {
          e.preventDefault()
          dragDepthRef.current++
          setGlobalDragOver(true)
        }
      }}
      onDragOver={(e) => {
        if (
          Array.from(e.dataTransfer.items).some(
            (i) => i.kind === 'file' && !i.type.startsWith('image/')
          )
        ) {
          e.preventDefault()
        }
      }}
      onDragLeave={() => {
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
        if (dragDepthRef.current === 0) setGlobalDragOver(false)
      }}
      onDrop={(e) => void handleGlobalDrop(e)}
      className="h-full w-full flex bg-window relative overflow-hidden"
    >
      <div
        data-dragging={draggingSidebar}
        aria-hidden={!sidebarOpen}
        style={{
          width: sidebarOpen ? `${sidebarWidth}px` : '0px',
          opacity: sidebarOpen ? 1 : 0,
          pointerEvents: sidebarOpen ? 'auto' : 'none'
        }}
        className="mv-sidebar-shell shrink-0 h-full overflow-hidden"
      >
        <UnifiedSidebar
          width={sidebarWidth}
          isMac={isMac}
          title={activeListTitle}
          folders={folders}
          tags={tags}
          notes={notes}
          stats={stats}
          syncStatus={syncStatus}
          selection={selection}
          selectedNoteId={activeNote?.id ?? null}
          filterText={filterText}
          sortBy={sortBy}
          emptyingTrash={emptyingTrash}
          onSelectNav={handleSelectNav}
          onCollapseSidebar={handleCollapseSidebar}
          onOpenGlobalSearch={handleOpenGlobalSearch}
          onFilterTextChange={setFilterText}
          onSortByChange={setSortBy}
          onSelectNote={handleSelectNoteCb}
          onFocusEditor={handleFocusEditor}
          onCreateNote={handleCreateNoteCb}
          onOpenTemplates={handleOpenTemplates}
          onImportAny={handleImportAnyCb}
          onImportFolder={handleImportFolderCb}
          onImportZipFolder={handleImportZipFolderCb}
          onCreateFolder={handleCreateFolder}
          onRenameFolder={handleRenameFolder}
          onDeleteFolder={handleDeleteFolder}
          onDeleteTag={handleDeleteTag}
          onTogglePin={handleTogglePin}
          onToggleFavorite={handleToggleFavorite}
          onDuplicateNote={handleDuplicateNote}
          onMoveNoteToFolder={handleMoveNoteToFolder}
          onDropFilesToFolder={handleDropFilesToFolder}
          onDeleteNote={handleDeleteNoteFromSidebar}
          onRestoreNote={handleRestoreNote}
          onEmptyTrash={handleEmptyTrash}
          onSwitchVault={handleSwitchVault}
          onOpenVaultInOs={handleOpenVaultInOs}
          onSyncNow={handleSyncNowCb}
          onResumeSync={handleResumeSync}
          dueReminderCount={reminderBadge.dueCount}
          pendingReminderCount={reminderBadge.pendingCount}
          onOpenDailyNote={handleOpenDailyNoteCb}
          onOpenDailyHub={handleOpenDailyHub}
          onToggleWidget={handleToggleWidget}
          onOpenSettings={openSettings}
        />
      </div>
      {sidebarOpen && (
        <div
          onMouseDown={() => setDraggingSidebar(true)}
          className={`pane-resizer ${draggingSidebar ? 'dragging' : ''}`}
        />
      )}

      <MarkdownEditor
        note={activeNote}
        folders={folders}
        backlinks={backlinks}
        saving={saving}
        isMac={isMac}
        isDark={isDark}
        sidebarCollapsed={!sidebarOpen}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        onDirty={markDirty}
        onChangeTitle={handleChangeTitle}
        onChangeContent={handleChangeContent}
        onChangeFolder={async (fid) => {
          if (!activeNote) return
          await flushPendingSave()
          const updated = await window.api.updateNote(activeNote.id, { folderId: fid })
          setActiveNote(updated)
          await refreshVaultLists()
        }}
        onTogglePin={handleTogglePin}
        onToggleFavorite={handleToggleFavorite}
        onDuplicateNote={handleDuplicateNote}
        onDeleteNote={handleDeleteNoteWithUndo}
        onAddTag={async (noteId, tagName) => {
          await flushPendingSave()
          await window.api.createAndAttachTag(noteId, tagName)
          const fresh = await window.api.getNote(noteId)
          if (fresh) setActiveNote(fresh)
          await refreshVaultLists()
        }}
        onRemoveTag={async (noteId, tagId) => {
          await flushPendingSave()
          await window.api.detachTag(noteId, tagId)
          const fresh = await window.api.getNote(noteId)
          if (fresh) setActiveNote(fresh)
          await refreshVaultLists()
        }}
        onOpenConflictCompare={(copyId) => setConflictCopyId(copyId)}
        onResolveConflict={async (noteId, action) => {
          await flushPendingSave()
          await window.api.resolveConflictCopy(noteId, action)
          await refreshVaultLists()
          if (action === 'delete') setActiveNote(null)
          else {
            const fresh = await window.api.getNote(noteId)
            setActiveNote(fresh)
          }
          toast({ kind: 'success', message: action === 'delete' ? '已删除冲突副本' : '已保留为独立笔记' })
        }}
        onRestoreNote={handleRestoreNote}
        onOpenWikiLink={async (title) => {
          await flushPendingSave()
          const res = await window.api.openOrCreateNoteByTitle(title, activeNote?.folderId ?? null)
          setActiveNote(res.note)
          if (res.created) {
            await refreshVaultLists()
            toast({ kind: 'info', message: `已新建双链笔记「${res.note.title}」` })
          }
        }}
        onOpenHistory={() => {
          void flushPendingSave().then(() => setHistoryOpen(true))
        }}
        onCreateNote={handleCreateNoteCb}
        onOpenTemplates={handleOpenTemplates}
        onExportNote={(fmt) => void handleExportNote(fmt)}
        onExportVaultZip={() => void handleExportVaultZip()}
        onExportSqliteBackup={async () => {
          await flushPendingSave()
          const res = await window.api.exportSqliteBackup()
          if (res) {
            toast({
              kind: 'success',
              message: 'SQLite 备份已导出',
              action: {
                label: isMac ? '在访达中显示' : '打开所在文件夹',
                onClick: () => void window.api.showItemInFolder(res.filePath)
              }
            })
          }
        }}
        onSelectNote={handleSelectNoteCb}
        onToast={(message, kind = 'info') => toast({ message, kind })}
        focusTrigger={editorFocusTrigger}
      />

      {searchOpen && (
        <Suspense fallback={null}>
          <QuickSearchModal
            open={searchOpen}
            onClose={() => setSearchOpen(false)}
            onSelectNote={(id) => {
              if (
                selectionRef.current.type === 'trash' ||
                selectionRef.current.type === 'conflicts' ||
                selectionRef.current.type === 'tag'
              ) {
                setSelection({ type: 'tree' })
              }
              void selectNote(id)
            }}
          />
        </Suspense>
      )}

      {templatesOpen && (
        <Suspense fallback={null}>
          <TemplateModal
            open={templatesOpen}
            onClose={() => setTemplatesOpen(false)}
            onSelectTemplate={(tpl) => void handleCreateFromTemplate(tpl)}
          />
        </Suspense>
      )}

      {helpOpen && (
        <Suspense fallback={null}>
          <HelpGuideModal
            open={helpOpen}
            initialTab={helpTab}
            isMac={isMac}
            hasActiveNote={Boolean(activeNote && !activeNote.isDeleted)}
            onClose={() => setHelpOpen(false)}
            onInsertExample={(snippet) => {
              commitFocusedNodeViewDraft()
              const curr = activeNoteRef.current
              if (!curr || curr.isDeleted) return
              handleChangeContent(`${curr.contentMd}${snippet}`)
              toast({ kind: 'success', message: '已插入语法示例' })
            }}
          />
        </Suspense>
      )}

      {historyOpen && (
        <Suspense fallback={null}>
          <VersionHistoryModal
            open={historyOpen}
            noteId={activeNote?.id ?? null}
            noteTitle={activeNote?.title ?? ''}
            onBeforeSnapshot={flushPendingSave}
            onClose={() => setHistoryOpen(false)}
            onRestored={async (nid) => {
              const loaded = await window.api.getNote(nid)
              setActiveNote(loaded)
              await refreshVaultLists()
            }}
            onToast={(message, kind = 'info') => toast({ message, kind })}
          />
        </Suspense>
      )}

      {Boolean(conflictCopyId) && (
        <Suspense fallback={null}>
          <ConflictResolveSheet
            open={Boolean(conflictCopyId)}
            copyId={conflictCopyId}
            onClose={() => setConflictCopyId(null)}
            onResolved={async (nextNote, resolution) => {
              setActiveNote(nextNote)
              await refreshVaultLists()
              const label =
                resolution === 'keep_original'
                  ? '已保留原笔记'
                  : resolution === 'use_copy'
                    ? '已用冲突副本更新原笔记'
                    : '已保留两份笔记'
              toast({ kind: 'success', message: label })
            }}
          />
        </Suspense>
      )}

      {dailyHubOpen && (
        <Suspense fallback={null}>
          <DailyHubModal
            open={dailyHubOpen}
            activeNoteId={activeNote?.id ?? null}
            activeNoteTitle={activeNote?.title ?? ''}
            onClose={() => setDailyHubOpen(false)}
            onOpenNote={handleSelectNoteCb}
            onOpenDailyNote={handleOpenDailyNoteCb}
            onToast={(message, kind = 'info') => toast({ message, kind })}
          />
        </Suspense>
      )}

      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal
            open={settingsOpen}
            initialTab={settingsTab}
            highlightSyncIssue={highlightSyncIssue}
            appConfig={appConfig}
            syncStatus={syncStatus}
            onClose={() => {
              setSettingsOpen(false)
              setHighlightSyncIssue(false)
            }}
            onAppConfigUpdated={setAppConfig}
            onSyncNow={handleSyncNow}
            onPauseSync={async () => {
              await window.api.pauseSync()
              toast({ kind: 'info', message: '同步已暂停' })
            }}
            onResumeSync={async () => {
              await window.api.resumeSync()
              toast({ kind: 'info', message: '同步已恢复' })
            }}
            onStatsRefresh={refreshMetadata}
            onToast={(message, kind = 'info') => toast({ message, kind })}
          />
        </Suspense>
      )}

      <ImportProgressCard
        progress={importProgress}
        onDismiss={handleDismissImportProgress}
      />

      {globalDragOver && (
        <div className="fixed inset-0 z-[80] bg-accent-soft backdrop-blur-sm border-4 border-dashed border-accent flex items-center justify-center pointer-events-none mv-backdrop-in">
          <div className="px-6 py-4 rounded-xl bg-elevated shadow-modal text-center border border-separator-strong mv-sheet-in">
            <Upload className="w-8 h-8 text-accent mx-auto mb-2" strokeWidth={1.75} />
            <div className="text-callout font-semibold text-primary">
              松开以导入文件、文件夹或 ZIP 压缩包
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
