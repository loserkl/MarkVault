import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Upload } from 'lucide-react'
import type {
  AppConfig,
  Folder,
  ImportResult,
  Note,
  NoteSummary,
  SyncStatus,
  Tag,
  VaultStats
} from '@shared/types'
import { WelcomeScreen } from './components/WelcomeScreen'
import { Sidebar, type NavSelection } from './components/Sidebar'
import { NoteList } from './components/NoteList'
import { MarkdownEditor } from './components/MarkdownEditor'
import { QuickSearchModal } from './components/QuickSearchModal'
import { SettingsModal, type SettingsTab } from './components/SettingsModal'
import { TemplateModal } from './components/TemplateModal'
import { HelpGuideModal } from './components/HelpGuideModal'
import { VersionHistoryModal } from './components/VersionHistoryModal'
import type { NoteTemplate } from './data/templates'

export default function App() {
  const [appConfig, setAppConfig] = useState<AppConfig | null>(null)
  const [isDark, setIsDark] = useState(false)

  // Vault state
  const [folders, setFolders] = useState<Folder[]>([])
  const [tags, setTags] = useState<Tag[]>([])
  const [notes, setNotes] = useState<NoteSummary[]>([])
  const [activeNote, setActiveNote] = useState<Note | null>(null)
  const [backlinks, setBacklinks] = useState<NoteSummary[]>([])
  const [stats, setStats] = useState<VaultStats | null>(null)
  const [syncStatus, setSyncStatus] = useState<SyncStatus>({
    state: 'unconfigured',
    lastSyncedAt: null,
    lastAttemptAt: null,
    nextSyncAt: null,
    nextRetryAt: null,
    retryAttempt: 0,
    ahead: 0,
    behind: 0,
    lastError: null,
    pendingChanges: false,
    conflictCount: 0,
    currentBranch: 'main'
  })

  // Apple NavigationSplitView state
  const [selection, setSelection] = useState<NavSelection>({ type: 'all' })
  const [listFilterText, setListFilterText] = useState('')
  const [sortBy, setSortBy] = useState<'updated_at' | 'created_at' | 'title'>('updated_at')
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [zenMode, setZenMode] = useState(false)
  const [sidebarWidth, setSidebarWidth] = useState<number>(
    () => Number(localStorage.getItem('mv:sidebarW')) || 220
  )
  const [noteListWidth, setNoteListWidth] = useState<number>(
    () => Number(localStorage.getItem('mv:noteListW')) || 276
  )
  const [draggingPane, setDraggingPane] = useState<'sidebar' | 'list' | null>(null)

  // Modals & UI feedback
  const [searchOpen, setSearchOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('git')
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [globalDragOver, setGlobalDragOver] = useState(false)
  const [toast, setToast] = useState<string | null>(null)

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const activeNoteRef = useRef<Note | null>(null)
  activeNoteRef.current = activeNote

  const showToast = useCallback((msg: string) => {
    setToast(msg)
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    toastTimerRef.current = setTimeout(() => setToast(null), 3800)
  }, [])

  const flushPendingSave = useCallback(async () => {
    if (saveTimerRef.current && activeNoteRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
      try {
        await window.api.updateNote(activeNoteRef.current.id, {
          title: activeNoteRef.current.title,
          contentMd: activeNoteRef.current.contentMd
        })
      } catch {
        // ignore
      } finally {
        setSaving(false)
      }
    }
  }, [])

  useEffect(() => {
    const onBlur = () => {
      void flushPendingSave()
    }
    window.addEventListener('blur', onBlur)
    return () => window.removeEventListener('blur', onBlur)
  }, [flushPendingSave])

  // Resizable column dividers
  useEffect(() => {
    if (!draggingPane) return
    const onMove = (e: MouseEvent) => {
      if (draggingPane === 'sidebar') {
        const w = Math.max(180, Math.min(320, e.clientX))
        setSidebarWidth(w)
        localStorage.setItem('mv:sidebarW', String(w))
      } else {
        const offset = sidebarOpen ? sidebarWidth : 0
        const w = Math.max(220, Math.min(400, e.clientX - offset))
        setNoteListWidth(w)
        localStorage.setItem('mv:noteListW', String(w))
      }
    }
    const onUp = () => setDraggingPane(null)
    document.body.style.cursor = 'col-resize'
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      document.body.style.cursor = ''
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [draggingPane, sidebarOpen, sidebarWidth])

  // System / Light / Dark Theme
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

  const refreshMetadata = useCallback(async () => {
    const [fList, tList, vStats, sStatus] = await Promise.all([
      window.api.listFolders(),
      window.api.listTags(),
      window.api.getVaultStats(),
      window.api.getSyncStatus()
    ])
    setFolders(fList)
    setTags(tList)
    setStats(vStats)
    setSyncStatus(sStatus)
  }, [])

  const refreshNotesList = useCallback(async () => {
    const list = await window.api.listNotes({
      folderId: selection.type === 'folder' ? selection.folderId : undefined,
      tagId: selection.type === 'tag' ? selection.tagId : undefined,
      favoritesOnly: selection.type === 'favorites',
      conflictsOnly: selection.type === 'conflicts',
      trashOnly: selection.type === 'trash',
      search: listFilterText.trim() || undefined,
      sortBy
    })
    setNotes(list)
    return list
  }, [selection, listFilterText, sortBy])

  const refreshBacklinks = useCallback(async (noteId: string | null) => {
    if (!noteId) {
      setBacklinks([])
      return
    }
    try {
      const bl = await window.api.getBacklinks(noteId)
      setBacklinks(bl)
    } catch {
      setBacklinks([])
    }
  }, [])

  const refreshAll = useCallback(async () => {
    if (!appConfig?.currentVaultPath) return
    await Promise.all([refreshMetadata(), refreshNotesList()])
    if (activeNoteRef.current) {
      const fresh = await window.api.getNote(activeNoteRef.current.id)
      setActiveNote(fresh)
      await refreshBacklinks(fresh?.id ?? null)
    }
  }, [appConfig?.currentVaultPath, refreshMetadata, refreshNotesList, refreshBacklinks])

  useEffect(() => {
    if (!appConfig?.currentVaultPath) return
    void refreshMetadata()
  }, [appConfig?.currentVaultPath, refreshMetadata])

  useEffect(() => {
    if (!appConfig?.currentVaultPath) return
    void refreshNotesList().then(async (list) => {
      if (!activeNoteRef.current && list.length > 0) {
        const first = await window.api.getNote(list[0].id)
        setActiveNote(first)
        await refreshBacklinks(first?.id ?? null)
      }
    })
  }, [appConfig?.currentVaultPath, refreshNotesList, refreshBacklinks])

  useEffect(() => {
    void refreshBacklinks(activeNote?.id ?? null)
  }, [activeNote?.id, refreshBacklinks])

  const getCurrentTargetFolderId = useCallback((): string | null => {
    return selection.type === 'folder' ? selection.folderId : null
  }, [selection])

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
    await Promise.all([refreshMetadata(), refreshNotesList()])
  }, [flushPendingSave, getCurrentTargetFolderId, selection.type, refreshMetadata, refreshNotesList])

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
      await Promise.all([refreshMetadata(), refreshNotesList()])
      showToast(`已从模板「${tpl.name}」创建笔记`)
    },
    [
      flushPendingSave,
      getCurrentTargetFolderId,
      selection.type,
      refreshMetadata,
      refreshNotesList,
      showToast
    ]
  )

  const handleImportResult = useCallback(
    async (res: ImportResult | null) => {
      if (!res) return
      await Promise.all([refreshMetadata(), refreshNotesList()])
      if (res.importedNotes.length > 0) {
        const first = await window.api.getNote(res.importedNotes[0].id)
        setActiveNote(first)
        const parts = [`已导入 ${res.importedNotes.length} 篇笔记`]
        if (res.importedFolders > 0) parts.push(`${res.importedFolders} 个文件夹`)
        if (res.extractedImages > 0) parts.push(`提取 ${res.extractedImages} 张图片`)
        if (res.warnings.length > 0) parts.push(`(${res.warnings.length} 条提示)`)
        showToast(parts.join(' · '))
      } else if (res.warnings.length > 0) {
        showToast(res.warnings[0])
      }
    },
    [refreshMetadata, refreshNotesList, showToast]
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
    showToast(res.message)
    await refreshAll()
  }, [flushPendingSave, refreshAll, showToast])

  useEffect(() => {
    const unsubSync = window.api.onSyncStatusChanged((status) => {
      setSyncStatus(status)
    })
    const unsubReload = window.api.onVaultReloaded(() => {
      void refreshAll()
      showToast('本地笔记库已同步刷新')
    })
    const unsubMenu = window.api.onMenuAction((action) => {
      if (action === 'new-note') void handleCreateNote()
      else if (action === 'quick-search') setSearchOpen(true)
      else if (action === 'open-settings') {
        setSettingsTab('git')
        setSettingsOpen(true)
      } else if (action === 'sync-now') void handleSyncNow()
      else if (action === 'import-word') void handleImportWord()
      else if (action === 'import-md-files') void handleImportMdFiles()
      else if (action === 'import-md-folder') void handleImportMdFolder()
    })
    return () => {
      unsubSync()
      unsubReload()
      unsubMenu()
    }
  }, [
    refreshAll,
    showToast,
    handleCreateNote,
    handleSyncNow,
    handleImportWord,
    handleImportMdFiles,
    handleImportMdFolder
  ])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (!mod) return
      if (e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearchOpen((v) => !v)
      } else if (e.key.toLowerCase() === 's' && e.shiftKey) {
        e.preventDefault()
        void handleSyncNow()
      } else if (e.key === '\\') {
        e.preventDefault()
        setZenMode((v) => !v)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleSyncNow])

  const scheduleNoteSave = (noteId: string, patch: { title?: string; contentMd?: string }) => {
    setSaving(true)
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(async () => {
      saveTimerRef.current = null
      try {
        const saved = await window.api.updateNote(noteId, patch)
        setActiveNote((prev) =>
          prev && prev.id === saved.id
            ? {
                ...prev,
                summary: saved.summary,
                wordCount: saved.wordCount,
                updatedAt: saved.updatedAt,
                revision: saved.revision
              }
            : prev
        )
        await Promise.all([refreshNotesList(), refreshMetadata()])
      } finally {
        setSaving(false)
      }
    }, 420)
  }

  const handleSelectNote = async (id: string) => {
    await flushPendingSave()
    const loaded = await window.api.getNote(id)
    setActiveNote(loaded)
  }

  const handleOpenWikiLink = async (title: string) => {
    await flushPendingSave()
    const res = await window.api.openOrCreateNoteByTitle(title, activeNote?.folderId ?? null)
    setActiveNote(res.note)
    if (res.created) {
      await Promise.all([refreshMetadata(), refreshNotesList()])
      showToast(`已通过双链新建笔记「${res.note.title}」`)
    }
  }

  const handleDuplicateNote = async (noteId: string) => {
    await flushPendingSave()
    const copy = await window.api.duplicateNote(noteId)
    setActiveNote(copy)
    await Promise.all([refreshMetadata(), refreshNotesList()])
    showToast(`已创建副本「${copy.title}」`)
  }

  const handleDeleteNote = async (id: string) => {
    await flushPendingSave()
    await window.api.deleteNote(id)
    if (activeNoteRef.current?.id === id) setActiveNote(null)
    await refreshAll()
    showToast('笔记已移入废纸篓')
  }

  const handleMoveNoteToFolder = async (noteId: string, folderId: string | null) => {
    await flushPendingSave()
    const updated = await window.api.updateNote(noteId, { folderId })
    if (activeNoteRef.current?.id === noteId) {
      setActiveNote(updated)
    }
    await Promise.all([refreshMetadata(), refreshNotesList()])
    const folderName = folders.find((f) => f.id === folderId)?.name || '根目录'
    showToast(`已移至「${folderName}」`)
  }

  const handleChangeTitle = (title: string) => {
    if (!activeNote) return
    setActiveNote({ ...activeNote, title })
    scheduleNoteSave(activeNote.id, { title, contentMd: activeNote.contentMd })
  }

  const handleChangeContent = (contentMd: string) => {
    if (!activeNote) return
    setActiveNote({ ...activeNote, contentMd })
    scheduleNoteSave(activeNote.id, { title: activeNote.title, contentMd })
  }

  const handleChangeFolder = async (folderId: string | null) => {
    if (!activeNote) return
    const updated = await window.api.updateNote(activeNote.id, { folderId })
    setActiveNote(updated)
    await Promise.all([refreshMetadata(), refreshNotesList()])
  }

  const handleExportNote = async (
    format: 'md' | 'md_zip' | 'docx' | 'html' | 'pdf' | 'txt' | 'csv'
  ) => {
    if (!activeNote) {
      showToast('请先选择一篇笔记再导出')
      return
    }
    await flushPendingSave()
    try {
      const res = await window.api.exportNote(activeNote.id, format)
      if (res) showToast(`导出成功: ${res.filePath}`)
    } catch (err) {
      showToast(`导出失败: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleExportVaultZip = async () => {
    await flushPendingSave()
    try {
      const folderId = selection.type === 'folder' ? selection.folderId : null
      const res = await window.api.exportVaultZip(folderId)
      if (res) {
        showToast(`已导出 ${res.noteCount} 篇笔记与 ${res.assetCount} 张图片至 ${res.filePath}`)
      }
    } catch (err) {
      showToast(`导出失败: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleExportSqliteBackup = async () => {
    await flushPendingSave()
    try {
      const res = await window.api.exportSqliteBackup()
      if (res) showToast(`已导出完整 SQLite 安全备份: ${res.filePath}`)
    } catch (err) {
      showToast(`备份失败: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleGlobalDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    setGlobalDragOver(false)
    if (e.dataTransfer.getData('application/x-markvault-note')) return
    const files = Array.from(e.dataTransfer.files)
    const nonImages = files.filter((f) => !f.type.startsWith('image/'))
    if (nonImages.length === 0) return
    const paths = nonImages.map((f) => window.api.getPathForFile(f)).filter(Boolean)
    if (paths.length > 0) {
      const res = await window.api.importDroppedPaths(paths, getCurrentTargetFolderId())
      await handleImportResult(res)
    }
  }

  const handleVaultOpened = async () => {
    const freshCfg = await window.api.getAppConfig()
    setAppConfig(freshCfg)
    setActiveNote(null)
    setSelection({ type: 'all' })
  }

  const handleSwitchVault = async () => {
    await flushPendingSave()
    await window.api.closeVault()
    const freshCfg = await window.api.getAppConfig()
    setAppConfig(freshCfg)
    setActiveNote(null)
  }

  if (!appConfig) {
    return <div className="h-full w-full bg-white dark:bg-[#161618]" />
  }

  const isMac = appConfig.platform === 'darwin'

  if (!appConfig.currentVaultPath) {
    return (
      <WelcomeScreen
        recentVaults={appConfig.recentVaults}
        isMac={isMac}
        onVaultOpened={() => void handleVaultOpened()}
      />
    )
  }

  const activeListTitle = (() => {
    if (selection.type === 'all') return '全部笔记'
    if (selection.type === 'favorites') return '收藏夹'
    if (selection.type === 'conflicts') return '冲突副本'
    if (selection.type === 'trash') return '废纸篓'
    if (selection.type === 'folder') {
      return folders.find((f) => f.id === selection.folderId)?.name || '文件夹'
    }
    if (selection.type === 'tag') {
      return `#${tags.find((t) => t.id === selection.tagId)?.name || '标签'}`
    }
    return '全部笔记'
  })()

  return (
    <div
      onDragOver={(e) => {
        if (
          Array.from(e.dataTransfer.items).some(
            (i) => i.kind === 'file' && !i.type.startsWith('image/')
          )
        ) {
          e.preventDefault()
          setGlobalDragOver(true)
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setGlobalDragOver(false)
      }}
      onDrop={(e) => void handleGlobalDrop(e)}
      className="h-full w-full flex bg-white dark:bg-[#161618] relative overflow-hidden"
    >
      {/* Column 1: Full-Height Apple Translucent Sidebar */}
      {!zenMode && sidebarOpen && (
        <>
          <Sidebar
            width={sidebarWidth}
            isMac={isMac}
            isDark={isDark}
            folders={folders}
            tags={tags}
            stats={stats}
            syncStatus={syncStatus}
            selection={selection}
            onSelect={(sel) => {
              setSelection(sel)
              setListFilterText('')
            }}
            onCollapseSidebar={() => setSidebarOpen(false)}
            onCreateFolder={async (name, parentId) => {
              await window.api.createFolder(name, parentId)
              await refreshMetadata()
            }}
            onRenameFolder={async (id, name) => {
              await window.api.renameFolder(id, name)
              await refreshMetadata()
            }}
            onDeleteFolder={async (id) => {
              await window.api.deleteFolder(id)
              if (selection.type === 'folder' && selection.folderId === id) {
                setSelection({ type: 'all' })
              }
              await refreshAll()
            }}
            onDeleteTag={async (tagId) => {
              await window.api.deleteTag(tagId)
              if (selection.type === 'tag' && selection.tagId === tagId) {
                setSelection({ type: 'all' })
              }
              await refreshAll()
            }}
            onMoveNoteToFolder={handleMoveNoteToFolder}
            onDropFilesToFolder={async (paths, folderId) => {
              const res = await window.api.importDroppedPaths(paths, folderId)
              await handleImportResult(res)
            }}
            onSwitchVault={() => void handleSwitchVault()}
            onOpenVaultInOs={() => void window.api.openVaultInOs()}
            onSyncNow={() => void handleSyncNow()}
            onOpenImport={() => void handleImportAny()}
            onToggleTheme={async () => {
              const updated = await window.api.setTheme(isDark ? 'light' : 'dark')
              setAppConfig(updated)
            }}
            onOpenHelp={() => setHelpOpen(true)}
            onOpenSettings={() => {
              setSettingsTab('git')
              setSettingsOpen(true)
            }}
          />
          <div
            onMouseDown={() => setDraggingPane('sidebar')}
            className={`pane-resizer ${draggingPane === 'sidebar' ? 'dragging' : ''}`}
          />
        </>
      )}

      {/* Column 2: Full-Height Apple Note List */}
      {!zenMode && (
        <>
          <NoteList
            width={noteListWidth}
            isMac={isMac}
            sidebarCollapsed={!sidebarOpen}
            title={activeListTitle}
            notes={notes}
            folders={folders}
            selectedNoteId={activeNote?.id ?? null}
            isTrashView={selection.type === 'trash'}
            filterText={listFilterText}
            sortBy={sortBy}
            onExpandSidebar={() => setSidebarOpen(true)}
            onOpenGlobalSearch={() => setSearchOpen(true)}
            onFilterTextChange={setListFilterText}
            onSortByChange={setSortBy}
            onSelectNote={(id) => void handleSelectNote(id)}
            onCreateNote={() => void handleCreateNote()}
            onOpenTemplates={() => setTemplatesOpen(true)}
            onImportAny={() => void handleImportAny()}
            onImportFolder={() => void handleImportMdFolder()}
            onTogglePin={async (note) => {
              await window.api.updateNote(note.id, { isPinned: !note.isPinned })
              await refreshAll()
            }}
            onToggleFavorite={async (note) => {
              await window.api.updateNote(note.id, { isFavorite: !note.isFavorite })
              await refreshAll()
            }}
            onDuplicateNote={(id) => void handleDuplicateNote(id)}
            onMoveNoteToFolder={(nid, fid) => void handleMoveNoteToFolder(nid, fid)}
            onDeleteNote={(id) => void handleDeleteNote(id)}
            onRestoreNote={async (id) => {
              const restored = await window.api.restoreNote(id)
              if (restored) setActiveNote(restored)
              await refreshAll()
              showToast('笔记已放回原处')
            }}
            onEmptyTrash={async () => {
              if (!window.confirm('确定清空废纸篓中的所有笔记吗？此操作不可撤销。')) return
              await window.api.emptyTrash()
              setActiveNote(null)
              await refreshAll()
              showToast('废纸篓已清空')
            }}
          />
          <div
            onMouseDown={() => setDraggingPane('list')}
            className={`pane-resizer ${draggingPane === 'list' ? 'dragging' : ''}`}
          />
        </>
      )}

      {/* Column 3: Full-Height Calm Editorial Markdown Canvas */}
      <MarkdownEditor
        note={activeNote}
        folders={folders}
        backlinks={backlinks}
        stats={stats}
        syncStatus={syncStatus}
        saving={saving}
        isMac={isMac}
        isDark={isDark}
        zenMode={zenMode}
        onToggleZenMode={() => setZenMode((v) => !v)}
        onChangeTitle={handleChangeTitle}
        onChangeContent={handleChangeContent}
        onChangeFolder={(fid) => void handleChangeFolder(fid)}
        onTogglePin={async (note) => {
          const updated = await window.api.updateNote(note.id, { isPinned: !note.isPinned })
          setActiveNote(updated)
          await refreshAll()
        }}
        onToggleFavorite={async (note) => {
          const updated = await window.api.updateNote(note.id, { isFavorite: !note.isFavorite })
          setActiveNote(updated)
          await refreshAll()
        }}
        onDuplicateNote={handleDuplicateNote}
        onDeleteNote={handleDeleteNote}
        onAddTag={async (noteId, tagName) => {
          await window.api.createAndAttachTag(noteId, tagName)
          await refreshAll()
        }}
        onRemoveTag={async (noteId, tagId) => {
          await window.api.detachTag(noteId, tagId)
          await refreshAll()
        }}
        onResolveConflict={async (noteId, action) => {
          await window.api.resolveConflictCopy(noteId, action)
          if (action === 'delete') setActiveNote(null)
          await refreshAll()
          showToast(action === 'delete' ? '冲突副本已删除' : '已转为普通笔记')
        }}
        onRestoreNote={async (noteId) => {
          const restored = await window.api.restoreNote(noteId)
          setActiveNote(restored)
          await refreshAll()
          showToast('笔记已放回原处')
        }}
        onOpenWikiLink={handleOpenWikiLink}
        onOpenHistory={() => setHistoryOpen(true)}
        onOpenTemplates={() => setTemplatesOpen(true)}
        onOpenHelp={() => setHelpOpen(true)}
        onOpenSettings={() => {
          setSettingsTab('git')
          setSettingsOpen(true)
        }}
        onSyncNow={() => void handleSyncNow()}
        onExportNote={(fmt) => void handleExportNote(fmt)}
        onExportVaultZip={() => void handleExportVaultZip()}
        onExportSqliteBackup={() => void handleExportSqliteBackup()}
        onSelectNote={(id) => void handleSelectNote(id)}
        onToast={showToast}
      />

      {/* Modals */}
      <QuickSearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onSelectNote={(id) => {
          setSelection({ type: 'all' })
          void handleSelectNote(id)
        }}
      />

      <TemplateModal
        open={templatesOpen}
        onClose={() => setTemplatesOpen(false)}
        onSelectTemplate={(tpl) => void handleCreateFromTemplate(tpl)}
      />

      <HelpGuideModal
        open={helpOpen}
        isMac={isMac}
        hasActiveNote={Boolean(activeNote && !activeNote.isDeleted)}
        onClose={() => setHelpOpen(false)}
        onInsertExample={(snippet) => {
          if (!activeNote || activeNote.isDeleted) return
          handleChangeContent(`${activeNote.contentMd}${snippet}`)
          showToast('已将语法示例插入笔记末尾')
        }}
      />

      <VersionHistoryModal
        open={historyOpen}
        noteId={activeNote?.id ?? null}
        noteTitle={activeNote?.title ?? ''}
        onClose={() => setHistoryOpen(false)}
        onRestored={async (nid) => {
          const loaded = await window.api.getNote(nid)
          setActiveNote(loaded)
          await refreshAll()
        }}
        onToast={showToast}
      />

      <SettingsModal
        open={settingsOpen}
        initialTab={settingsTab}
        appConfig={appConfig}
        onClose={() => setSettingsOpen(false)}
        onAppConfigUpdated={setAppConfig}
        onSyncNow={handleSyncNow}
        onStatsRefresh={refreshMetadata}
        onToast={showToast}
      />

      {/* Global Drag-Drop Overlay */}
      {globalDragOver && (
        <div className="fixed inset-0 z-[65] bg-[#007AFF]/10 backdrop-blur-sm border-4 border-dashed border-[#007AFF] flex items-center justify-center pointer-events-none">
          <div className="px-7 py-5 rounded-2xl bg-white/95 dark:bg-[#2c2c2e]/95 shadow-2xl text-center ring-1 ring-black/10 dark:ring-white/10">
            <Upload className="w-8 h-8 text-[#007AFF] mx-auto mb-2" />
            <div className="text-[14px] font-semibold text-[#1d1d1f] dark:text-white">
              松开鼠标导入 Word / Excel / CSV / PDF / HTML / RTF / Markdown
            </div>
          </div>
        </div>
      )}

      {/* Subtle Apple HUD Toast */}
      {toast && (
        <div className="fixed bottom-10 right-5 z-[70] max-w-md px-4 py-2 rounded-full bg-[#1d1d1f]/90 dark:bg-[#f5f5f7]/95 backdrop-blur-md text-white dark:text-[#1d1d1f] text-[12px] font-medium shadow-[0_8px_28px_rgba(0,0,0,0.22)]">
          {toast}
        </div>
      )}
    </div>
  )
}
