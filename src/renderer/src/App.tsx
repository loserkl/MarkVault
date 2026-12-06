import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Upload } from 'lucide-react'
import type { AppConfig, ImportResult, NoteSummary } from '@shared/types'
import { WelcomeScreen } from './components/WelcomeScreen'
import { UnifiedSidebar } from './components/UnifiedSidebar'
import { MarkdownEditor, type EditorViewMode } from './components/MarkdownEditor'
import { QuickSearchModal } from './components/QuickSearchModal'
import { SettingsModal, type SettingsTab } from './components/SettingsModal'
import { TemplateModal } from './components/TemplateModal'
import { HelpGuideModal, type HelpTab } from './components/HelpGuideModal'
import { VersionHistoryModal } from './components/VersionHistoryModal'
import { ConflictResolveSheet } from './components/ConflictResolveSheet'
import type { NoteTemplate } from './data/templates'
import { useVault } from './hooks/useVault'
import { useNoteAutosave } from './hooks/useNoteAutosave'
import { useSyncStatus } from './hooks/useSyncStatus'
import { clearMermaidCache } from './utils/markdown'
import { clearCodeHighlightCache } from './components/editor/codeHighlightPlugin'
import { commitFocusedNodeViewDraft } from './components/editor/nodeViewDraft'
import { useConfirm, useToast } from './ui'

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
  const [draggingSidebar, setDraggingSidebar] = useState(false)
  const [editorFocusTrigger, setEditorFocusTrigger] = useState(0)

  // Sheets & Overlays
  const [searchOpen, setSearchOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('sync')
  const [highlightSyncIssue, setHighlightSyncIssue] = useState(false)
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [helpTab, setHelpTab] = useState<HelpTab>('quickstart')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [conflictCopyId, setConflictCopyId] = useState<string | null>(null)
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
    refreshNotesList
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

  const {
    activeNote,
    setActiveNote,
    backlinks,
    saving,
    flushPendingSave,
    selectNote,
    handleChangeTitle,
    handleChangeContent,
    handleVaultReloaded
  } = useNoteAutosave({
    onAfterSave: refreshVaultLists,
    onOpenConflictCopy: (copyId) => {
      setSelection({ type: 'conflicts' })
      setConflictCopyId(copyId)
    }
  })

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

  // Resizable unified sidebar divider
  useEffect(() => {
    if (!draggingSidebar) return
    const onMove = (e: MouseEvent) => {
      const w = Math.max(240, Math.min(380, e.clientX))
      setSidebarWidth(w)
      localStorage.setItem('mv:unifiedSidebarW', String(w))
    }
    const onUp = () => setDraggingSidebar(false)
    document.body.style.cursor = 'col-resize'
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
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
    () => (selection.type === 'folder' ? selection.folderId : null),
    [selection]
  )

  const handleCreateNote = useCallback(async () => {
    await flushPendingSave()
    const folderId = getCurrentTargetFolderId()
    if (selection.type === 'trash' || selection.type === 'conflicts') {
      setSelection({ type: 'all' })
    }
    const created = await window.api.createNote({
      folderId,
      title: '无标题笔记',
      contentMd: ''
    })
    setActiveNote(created)
    await refreshVaultLists()
    setEditorFocusTrigger((c) => c + 1)
  }, [flushPendingSave, getCurrentTargetFolderId, selection.type, setSelection, setActiveNote, refreshVaultLists])

  const handleCreateFromTemplate = useCallback(
    async (tpl: NoteTemplate) => {
      await flushPendingSave()
      const folderId = getCurrentTargetFolderId()
      if (selection.type === 'trash' || selection.type === 'conflicts') {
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
    [flushPendingSave, getCurrentTargetFolderId, selection.type, setSelection, setActiveNote, refreshVaultLists, toast]
  )

  const handleImportResult = useCallback(
    async (res: ImportResult | null) => {
      if (!res) return
      await refreshVaultLists()
      if (res.importedNotes.length > 0) {
        const first = await window.api.getNote(res.importedNotes[0].id)
        setActiveNote(first)
        toast({ kind: 'success', message: `已导入 ${res.importedNotes.length} 篇笔记` })
      } else if (res.warnings.length > 0) {
        toast({ kind: 'error', message: res.warnings[0] })
      }
    },
    [refreshVaultLists, setActiveNote, toast]
  )

  const handleImportAny = useCallback(async () => {
    const res = await window.api.importAnyDialog(getCurrentTargetFolderId())
    await handleImportResult(res)
  }, [getCurrentTargetFolderId, handleImportResult])

  const handleImportWord = useCallback(async () => {
    const res = await window.api.importWordDialog(getCurrentTargetFolderId())
    await handleImportResult(res)
  }, [getCurrentTargetFolderId, handleImportResult])

  const handleImportMdFiles = useCallback(async () => {
    const res = await window.api.importMdFilesDialog(getCurrentTargetFolderId(), false)
    await handleImportResult(res)
  }, [getCurrentTargetFolderId, handleImportResult])

  const handleImportMdFolder = useCallback(async () => {
    const res = await window.api.importMdFolderDialog(getCurrentTargetFolderId(), false)
    await handleImportResult(res)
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
      if (activeNote?.id === noteId) {
        const nextNote = notes.find((n) => n.id !== noteId)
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
    [flushPendingSave, activeNote?.id, notes, setActiveNote, refreshVaultLists, toast]
  )

  const handleExportNote = useCallback(
    async (format: 'md' | 'md_zip' | 'docx' | 'html' | 'pdf' | 'txt' | 'csv') => {
      if (!activeNote) {
        toast({ kind: 'error', message: '请先选择一篇笔记' })
        return
      }
      await flushPendingSave()
      try {
        const res = await window.api.exportNote(activeNote.id, format)
        if (res) {
          toast({
            kind: 'success',
            message: '导出完成',
            action: {
              label: appConfig?.platform === 'darwin' ? '在访达中显示' : '打开所在文件夹',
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
    [activeNote, flushPendingSave, toast, appConfig?.platform]
  )

  const handleExportVaultZip = useCallback(async () => {
    await flushPendingSave()
    try {
      const folderId = selection.type === 'folder' ? selection.folderId : null
      const res = await window.api.exportVaultZip(folderId)
      if (res) {
        toast({
          kind: 'success',
          message: `已导出 ${res.noteCount} 篇笔记`,
          action: {
            label: appConfig?.platform === 'darwin' ? '在访达中显示' : '打开所在文件夹',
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
  }, [flushPendingSave, selection, toast, appConfig?.platform])

  // IPC subscriptions (vault:reloaded & native menu bar actions)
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
      } else if (payload?.changedNoteIds && payload.changedNoteIds.length > 0) {
        toast({ kind: 'info', message: '已从其他设备同步更新' })
      }
    })

    const unsubMenu = window.api.onMenuAction((action) => {
      if (action === 'toggle-theme') {
        void window.api.setTheme(isDark ? 'light' : 'dark').then(setAppConfig)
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
      else if (action === 'new-from-template') setTemplatesOpen(true)
      else if (action === 'quick-search') setSearchOpen((v) => !v)
      else if (action === 'open-settings') openSettings('general', false)
      else if (action === 'open-sync-logs') openSettings('sync', false)
      else if (action === 'sync-now') void handleSyncNow()
      else if (action === 'toggle-sync-pause') {
        void (syncStatus.state === 'paused' ? window.api.resumeSync() : window.api.pauseSync())
      } else if (action === 'import-any') void handleImportAny()
      else if (action === 'import-word') void handleImportWord()
      else if (action === 'import-md-files') void handleImportMdFiles()
      else if (action === 'import-md-folder') void handleImportMdFolder()
      else if (action === 'export-md') void handleExportNote('md')
      else if (action === 'export-pdf') void handleExportNote('pdf')
      else if (action === 'export-docx') void handleExportNote('docx')
      else if (action === 'toggle-zen') setSidebarOpen((v) => !v)
      else if (action === 'view-edit') setViewMode('edit')
      else if (action === 'view-split') setViewMode('split')
      else if (action === 'view-preview') setViewMode('preview')
    })

    return () => {
      unsubReload()
      unsubMenu()
    }
  }, [
    vaultPath,
    refreshVaultLists,
    handleVaultReloaded,
    toast,
    setSelection,
    handleCreateNote,
    openSettings,
    handleSyncNow,
    syncStatus.state,
    handleImportAny,
    handleImportWord,
    handleImportMdFiles,
    handleImportMdFolder,
    handleExportNote,
    isDark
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
  }, [vaultPath, appConfig?.platform, handleSyncNow])

  if (!appConfig) {
    return <div className="h-full w-full bg-window" />
  }

  const isMac = appConfig.platform === 'darwin'

  if (!appConfig.currentVaultPath) {
    return (
      <WelcomeScreen
        recentVaults={appConfig.recentVaults}
        isMac={isMac}
        onVaultOpened={async () => {
          clearCodeHighlightCache()
          clearMermaidCache()
          const fresh = await window.api.getAppConfig()
          setAppConfig(fresh)
          setActiveNote(null)
          setSelection({ type: 'all' })
        }}
      />
    )
  }

  const handleMoveNoteToFolder = async (noteId: string, folderId: string | null) => {
    await flushPendingSave()
    const updated = await window.api.updateNote(noteId, { folderId })
    if (activeNote?.id === noteId) setActiveNote(updated)
    await refreshVaultLists()
    const name = folders.find((f) => f.id === folderId)?.name || '根目录'
    toast({ kind: 'success', message: `已移至「${name}」` })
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
      const res = await window.api.importDroppedPaths(paths, getCurrentTargetFolderId())
      await handleImportResult(res)
    }
  }

  const isDescendantFolder = (targetFolderId: string, deletedRootId: string): boolean => {
    let cur: string | null = targetFolderId
    const visited = new Set<string>()
    while (cur && !visited.has(cur)) {
      if (cur === deletedRootId) return true
      visited.add(cur)
      cur = folders.find((f) => f.id === cur)?.parentId ?? null
    }
    return false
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
          onSelectNav={(sel) => {
            setSelection(sel)
            setFilterText('')
          }}
          onCollapseSidebar={() => setSidebarOpen(false)}
          onOpenGlobalSearch={() => setSearchOpen(true)}
          onFilterTextChange={setFilterText}
          onSortByChange={setSortBy}
          onSelectNote={(id) => void selectNote(id)}
          onFocusEditor={() => setEditorFocusTrigger((c) => c + 1)}
          onCreateNote={() => void handleCreateNote()}
          onOpenTemplates={() => setTemplatesOpen(true)}
          onImportAny={() => void handleImportAny()}
          onImportFolder={() => void handleImportMdFolder()}
          onCreateFolder={async (name, parentId) => {
            await window.api.createFolder(name, parentId)
            await refreshMetadata()
          }}
          onRenameFolder={async (id, name) => {
            await window.api.renameFolder(id, name)
            await refreshMetadata()
          }}
          onDeleteFolder={async (id) => {
            await flushPendingSave()
            await window.api.deleteFolder(id)
            if (
              selection.type === 'folder' &&
              isDescendantFolder(selection.folderId, id)
            ) {
              setSelection({ type: 'all' })
            }
            await refreshVaultLists()
            if (activeNote?.folderId && isDescendantFolder(activeNote.folderId, id)) {
              setActiveNote(null)
            }
          }}
          onDeleteTag={async (tagId) => {
            await flushPendingSave()
            await window.api.deleteTag(tagId)
            if (selection.type === 'tag' && selection.tagId === tagId) {
              setSelection({ type: 'all' })
            }
            await refreshVaultLists()
            if (activeNote) {
              const fresh = await window.api.getNote(activeNote.id)
              setActiveNote(fresh)
            }
          }}
          onTogglePin={async (note: NoteSummary) => {
            await flushPendingSave()
            const updated = await window.api.updateNote(note.id, { isPinned: !note.isPinned })
            if (activeNote?.id === note.id) setActiveNote(updated)
            await refreshVaultLists()
          }}
          onToggleFavorite={async (note: NoteSummary) => {
            await flushPendingSave()
            const updated = await window.api.updateNote(note.id, { isFavorite: !note.isFavorite })
            if (activeNote?.id === note.id) setActiveNote(updated)
            await refreshVaultLists()
          }}
          onDuplicateNote={async (id) => {
            await flushPendingSave()
            const copy = await window.api.duplicateNote(id)
            setActiveNote(copy)
            await refreshVaultLists()
            toast({ kind: 'success', message: `已创建副本「${copy.title}」` })
          }}
          onMoveNoteToFolder={handleMoveNoteToFolder}
          onDropFilesToFolder={async (paths, folderId) => {
            dragDepthRef.current = 0
            setGlobalDragOver(false)
            const res = await window.api.importDroppedPaths(paths, folderId)
            await handleImportResult(res)
          }}
          onDeleteNote={(note) => void handleDeleteNoteWithUndo(note.id)}
          onRestoreNote={async (id) => {
            const restored = await window.api.restoreNote(id)
            if (restored) setActiveNote(restored)
            await refreshVaultLists()
            toast({ kind: 'success', message: '笔记已放回原处' })
          }}
          onEmptyTrash={async () => {
            const ok = await confirm({
              title: '清空废纸篓？',
              message: '废纸篓中的笔记将被永久清空，此操作不可撤销。',
              confirmText: '清空废纸篓',
              destructive: true
            })
            if (!ok) return
            await window.api.emptyTrash()
            await refreshVaultLists()
            if (activeNote?.isDeleted) setActiveNote(null)
            toast({ kind: 'success', message: '废纸篓已清空' })
          }}
          onSwitchVault={async () => {
            await flushPendingSave()
            clearCodeHighlightCache()
            clearMermaidCache()
            await window.api.closeVault()
            const fresh = await window.api.getAppConfig()
            setAppConfig(fresh)
            setActiveNote(null)
          }}
          onOpenVaultInOs={() => void window.api.openVaultInOs()}
          onSyncNow={() => void handleSyncNow()}
          onResumeSync={() => void window.api.resumeSync()}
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
        onChangeTitle={handleChangeTitle}
        onChangeContent={handleChangeContent}
        onChangeFolder={async (fid) => {
          if (!activeNote) return
          await flushPendingSave()
          const updated = await window.api.updateNote(activeNote.id, { folderId: fid })
          setActiveNote(updated)
          await refreshVaultLists()
        }}
        onTogglePin={async (note) => {
          await flushPendingSave()
          const updated = await window.api.updateNote(note.id, { isPinned: !note.isPinned })
          setActiveNote(updated)
          await refreshVaultLists()
        }}
        onToggleFavorite={async (note) => {
          await flushPendingSave()
          const updated = await window.api.updateNote(note.id, { isFavorite: !note.isFavorite })
          setActiveNote(updated)
          await refreshVaultLists()
        }}
        onDuplicateNote={async (noteId) => {
          await flushPendingSave()
          const copy = await window.api.duplicateNote(noteId)
          setActiveNote(copy)
          await refreshVaultLists()
          toast({ kind: 'success', message: `已创建副本「${copy.title}」` })
        }}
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
        onRestoreNote={async (noteId) => {
          const restored = await window.api.restoreNote(noteId)
          setActiveNote(restored)
          await refreshVaultLists()
          toast({ kind: 'success', message: '笔记已放回原处' })
        }}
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
        onCreateNote={() => void handleCreateNote()}
        onOpenTemplates={() => setTemplatesOpen(true)}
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
        onSelectNote={(id) => void selectNote(id)}
        onToast={(message, kind = 'info') => toast({ message, kind })}
        focusTrigger={editorFocusTrigger}
      />

      <QuickSearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onSelectNote={(id) => {
          setSelection({ type: 'all' })
          void selectNote(id)
        }}
      />

      <TemplateModal
        open={templatesOpen}
        onClose={() => setTemplatesOpen(false)}
        onSelectTemplate={(tpl) => void handleCreateFromTemplate(tpl)}
      />

      <HelpGuideModal
        open={helpOpen}
        initialTab={helpTab}
        isMac={isMac}
        hasActiveNote={Boolean(activeNote && !activeNote.isDeleted)}
        onClose={() => setHelpOpen(false)}
        onInsertExample={(snippet) => {
          if (!activeNote || activeNote.isDeleted) return
          handleChangeContent(`${activeNote.contentMd}${snippet}`)
          toast({ kind: 'success', message: '已插入语法示例' })
        }}
      />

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

      {globalDragOver && (
        <div className="fixed inset-0 z-[80] bg-accent-soft backdrop-blur-sm border-4 border-dashed border-accent flex items-center justify-center pointer-events-none mv-backdrop-in">
          <div className="px-6 py-4 rounded-xl bg-elevated shadow-modal text-center border border-separator-strong mv-sheet-in">
            <Upload className="w-8 h-8 text-accent mx-auto mb-2" strokeWidth={1.75} />
            <div className="text-callout font-semibold text-primary">
              松开以导入文件
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
