import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Search,
  Settings,
  Upload,
  Download,
  FileText,
  FolderInput,
  FileType2,
  FileArchive,
  FileCode2,
  Printer,
  ChevronDown,
  PanelLeft,
  Sun,
  Moon
} from 'lucide-react'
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
import { StatusBar } from './components/StatusBar'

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
    lastError: null,
    pendingChanges: false,
    conflictCount: 0,
    currentBranch: 'main'
  })

  // UI & resizable layout state
  const [selection, setSelection] = useState<NavSelection>({ type: 'all' })
  const [listFilterText, setListFilterText] = useState('')
  const [sortBy, setSortBy] = useState<'updated_at' | 'created_at' | 'title'>('updated_at')
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [zenMode, setZenMode] = useState(false)
  const [sidebarWidth, setSidebarWidth] = useState<number>(
    () => Number(localStorage.getItem('mv:sidebarW')) || 224
  )
  const [noteListWidth, setNoteListWidth] = useState<number>(
    () => Number(localStorage.getItem('mv:noteListW')) || 280
  )
  const [draggingPane, setDraggingPane] = useState<'sidebar' | 'list' | null>(null)

  const [searchOpen, setSearchOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('git')
  const [importMenuOpen, setImportMenuOpen] = useState(false)
  const [exportMenuOpen, setExportMenuOpen] = useState(false)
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

  // Drag-to-resize pane handler
  useEffect(() => {
    if (!draggingPane) return
    const onMove = (e: MouseEvent) => {
      if (draggingPane === 'sidebar') {
        const w = Math.max(176, Math.min(340, e.clientX))
        setSidebarWidth(w)
        localStorage.setItem('mv:sidebarW', String(w))
      } else {
        const offset = sidebarOpen ? sidebarWidth : 0
        const w = Math.max(220, Math.min(420, e.clientX - offset))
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

  // Theme resolution (system / light / dark)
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

  // Initial load of appConfig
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

  useEffect(() => {
    const closeMenus = () => {
      setImportMenuOpen(false)
      setExportMenuOpen(false)
    }
    window.addEventListener('click', closeMenus)
    return () => window.removeEventListener('click', closeMenus)
  }, [])

  const getCurrentTargetFolderId = useCallback((): string | null => {
    return selection.type === 'folder' ? selection.folderId : null
  }, [selection])

  const handleCreateNote = useCallback(async () => {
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
  }, [getCurrentTargetFolderId, selection.type, refreshMetadata, refreshNotesList])

  const handleImportResult = useCallback(
    async (res: ImportResult | null) => {
      if (!res) return
      await Promise.all([refreshMetadata(), refreshNotesList()])
      if (res.importedNotes.length > 0) {
        const first = await window.api.getNote(res.importedNotes[0].id)
        setActiveNote(first)
        const parts = [`成功导入 ${res.importedNotes.length} 篇笔记`]
        if (res.importedFolders > 0) parts.push(`${res.importedFolders} 个目录`)
        if (res.extractedImages > 0) parts.push(`提取 ${res.extractedImages} 张图片`)
        if (res.warnings.length > 0) parts.push(`(${res.warnings.length} 条提示)`)
        showToast(parts.join(' · '))
      } else if (res.warnings.length > 0) {
        showToast(res.warnings[0])
      }
    },
    [refreshMetadata, refreshNotesList, showToast]
  )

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
    if (saveTimerRef.current && activeNoteRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
      await window.api.updateNote(activeNoteRef.current.id, {
        title: activeNoteRef.current.title,
        contentMd: activeNoteRef.current.contentMd
      })
    }
    const res = await window.api.syncNow()
    showToast(res.message)
    await refreshAll()
  }, [refreshAll, showToast])

  useEffect(() => {
    const unsubSync = window.api.onSyncStatusChanged((status) => {
      setSyncStatus(status)
    })
    const unsubReload = window.api.onVaultReloaded(() => {
      void refreshAll()
      showToast('已从远端拉取并刷新本地笔记库')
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

  // Global keyboard shortcuts (Cmd/Ctrl + K search, Cmd/Ctrl + Shift + S sync, Cmd/Ctrl + \ Zen mode)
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
    if (saveTimerRef.current && activeNoteRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
      await window.api.updateNote(activeNoteRef.current.id, {
        title: activeNoteRef.current.title,
        contentMd: activeNoteRef.current.contentMd
      })
    }
    const loaded = await window.api.getNote(id)
    setActiveNote(loaded)
  }

  const handleOpenWikiLink = async (title: string) => {
    const res = await window.api.openOrCreateNoteByTitle(title, activeNote?.folderId ?? null)
    setActiveNote(res.note)
    if (res.created) {
      await Promise.all([refreshMetadata(), refreshNotesList()])
      showToast(`已通过双链新建笔记「${res.note.title}」`)
    }
  }

  const handleDuplicateNote = async (noteId: string) => {
    const copy = await window.api.duplicateNote(noteId)
    setActiveNote(copy)
    await Promise.all([refreshMetadata(), refreshNotesList()])
    showToast(`已创建副本「${copy.title}」`)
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

  const handleExportNote = async (format: 'md' | 'md_zip' | 'docx' | 'html' | 'pdf') => {
    if (!activeNote) {
      showToast('请先选择一篇笔记再导出')
      return
    }
    try {
      const res = await window.api.exportNote(activeNote.id, format)
      if (res) {
        showToast(`导出成功: ${res.filePath}`)
      }
    } catch (err) {
      showToast(`导出失败: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleExportVaultZip = async () => {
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

  const handleGlobalDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    setGlobalDragOver(false)
    const files = Array.from(e.dataTransfer.files)
    const docOrMdFiles = files.filter((f) => !f.type.startsWith('image/'))
    if (docOrMdFiles.length === 0) return
    const paths = docOrMdFiles.map((f) => window.api.getPathForFile(f)).filter(Boolean)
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
    await window.api.closeVault()
    const freshCfg = await window.api.getAppConfig()
    setAppConfig(freshCfg)
    setActiveNote(null)
  }

  if (!appConfig) {
    return <div className="h-full w-full bg-white dark:bg-[#0d1117]" />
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
    if (selection.type === 'trash') return '回收站'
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
      className="h-full w-full flex flex-col bg-white dark:bg-[#0d1117] relative overflow-hidden"
    >
      {/* Frosted Minimal Top Titlebar */}
      <header
        className={`h-11 shrink-0 titlebar-drag bg-[#f6f7f9]/95 dark:bg-[#11151e]/95 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between gap-3 ${
          isMac ? 'pl-20' : 'pl-3'
        } pr-3.5`}
      >
        <div className="flex items-center gap-2 titlebar-no-drag">
          <button
            title={zenMode ? '退出专注模式' : sidebarOpen ? '隐藏侧边栏' : '显示侧边栏'}
            onClick={() => {
              if (zenMode) setZenMode(false)
              else setSidebarOpen((v) => !v)
            }}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
          >
            <PanelLeft className="w-4 h-4" />
          </button>

          <button
            onClick={() => setSearchOpen(true)}
            className="flex items-center gap-2 px-3 py-1 rounded-lg bg-white/80 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/60 hover:border-indigo-400/70 text-xs text-slate-400 transition-all w-52 sm:w-64 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
          >
            <Search className="w-3.5 h-3.5 shrink-0" />
            <span className="flex-1 text-left truncate">全文速搜笔记...</span>
            <kbd className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-900 text-slate-400 font-mono">
              {isMac ? '⌘K' : 'Ctrl+K'}
            </kbd>
          </button>
        </div>

        <div className="flex items-center gap-1 titlebar-no-drag">
          {/* Import Dropdown */}
          <div className="relative">
            <button
              onClick={(e) => {
                e.stopPropagation()
                setImportMenuOpen((v) => !v)
                setExportMenuOpen(false)
              }}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
            >
              <Upload className="w-3.5 h-3.5 text-indigo-500" />
              <span>导入</span>
              <ChevronDown className="w-3 h-3 opacity-60" />
            </button>
            {importMenuOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute right-0 mt-1.5 w-60 rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-2xl border border-slate-200/90 dark:border-slate-700/80 p-1.5 z-40 text-xs"
              >
                <button
                  onClick={() => {
                    setImportMenuOpen(false)
                    void handleImportWord()
                  }}
                  className="w-full px-3 py-2 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 transition-colors"
                >
                  <FileType2 className="w-4 h-4 text-indigo-500" />
                  <div>
                    <div className="font-medium text-slate-800 dark:text-slate-100">
                      导入 Word (.docx / .doc)
                    </div>
                    <div className="text-[10.5px] text-slate-400">自动转 Markdown 并提取图片</div>
                  </div>
                </button>
                <button
                  onClick={() => {
                    setImportMenuOpen(false)
                    void handleImportMdFiles()
                  }}
                  className="w-full px-3 py-2 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 transition-colors"
                >
                  <FileText className="w-4 h-4 text-emerald-500" />
                  <div>
                    <div className="font-medium text-slate-800 dark:text-slate-100">
                      导入 Markdown 文件
                    </div>
                    <div className="text-[10.5px] text-slate-400">支持多选并自动迁入本地图片</div>
                  </div>
                </button>
                <button
                  onClick={() => {
                    setImportMenuOpen(false)
                    void handleImportMdFolder()
                  }}
                  className="w-full px-3 py-2 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 transition-colors"
                >
                  <FolderInput className="w-4 h-4 text-amber-500" />
                  <div>
                    <div className="font-medium text-slate-800 dark:text-slate-100">
                      导入 Markdown 文件夹
                    </div>
                    <div className="text-[10.5px] text-slate-400">递归保留原有子目录层级</div>
                  </div>
                </button>
              </div>
            )}
          </div>

          {/* Export Dropdown */}
          <div className="relative">
            <button
              onClick={(e) => {
                e.stopPropagation()
                setExportMenuOpen((v) => !v)
                setImportMenuOpen(false)
              }}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
            >
              <Download className="w-3.5 h-3.5 text-emerald-500" />
              <span>导出</span>
              <ChevronDown className="w-3 h-3 opacity-60" />
            </button>
            {exportMenuOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute right-0 mt-1.5 w-56 rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-2xl border border-slate-200/90 dark:border-slate-700/80 p-1.5 z-40 text-xs"
              >
                <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  导出当前笔记
                </div>
                <button
                  disabled={!activeNote}
                  onClick={() => {
                    setExportMenuOpen(false)
                    void handleExportNote('md')
                  }}
                  className="w-full px-3 py-2 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 flex items-center gap-2.5"
                >
                  <FileText className="w-4 h-4 text-slate-500" />
                  <span>Markdown (.md + 图片)</span>
                </button>
                <button
                  disabled={!activeNote}
                  onClick={() => {
                    setExportMenuOpen(false)
                    void handleExportNote('docx')
                  }}
                  className="w-full px-3 py-2 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 flex items-center gap-2.5"
                >
                  <FileType2 className="w-4 h-4 text-indigo-500" />
                  <span>Word 文档 (.docx)</span>
                </button>
                <button
                  disabled={!activeNote}
                  onClick={() => {
                    setExportMenuOpen(false)
                    void handleExportNote('pdf')
                  }}
                  className="w-full px-3 py-2 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 flex items-center gap-2.5"
                >
                  <Printer className="w-4 h-4 text-rose-500" />
                  <span>PDF 文档 (.pdf)</span>
                </button>
                <button
                  disabled={!activeNote}
                  onClick={() => {
                    setExportMenuOpen(false)
                    void handleExportNote('html')
                  }}
                  className="w-full px-3 py-2 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 flex items-center gap-2.5"
                >
                  <FileCode2 className="w-4 h-4 text-amber-500" />
                  <span>单文件 HTML (内嵌图片)</span>
                </button>
                <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                <button
                  onClick={() => {
                    setExportMenuOpen(false)
                    void handleExportVaultZip()
                  }}
                  className="w-full px-3 py-2 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5"
                >
                  <FileArchive className="w-4 h-4 text-emerald-500" />
                  <span>
                    {selection.type === 'folder' ? '导出当前目录 (.zip)' : '导出全部笔记 (.zip)'}
                  </span>
                </button>
              </div>
            )}
          </div>

          <button
            title={isDark ? '切换浅色模式' : '切换深色模式'}
            onClick={async () => {
              const updated = await window.api.setTheme(isDark ? 'light' : 'dark')
              setAppConfig(updated)
            }}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <button
            title="设置 & Git 定时同步"
            onClick={() => {
              setSettingsTab('git')
              setSettingsOpen(true)
            }}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Resizable Three-Pane Workspace */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {!zenMode && sidebarOpen && (
          <>
            <Sidebar
              width={sidebarWidth}
              folders={folders}
              tags={tags}
              stats={stats}
              selection={selection}
              onSelect={(sel) => {
                setSelection(sel)
                setListFilterText('')
              }}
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
              onDropFilesToFolder={async (paths, folderId) => {
                const res = await window.api.importDroppedPaths(paths, folderId)
                await handleImportResult(res)
              }}
              onSwitchVault={() => void handleSwitchVault()}
              onOpenVaultInOs={() => void window.api.openVaultInOs()}
            />
            <div
              onMouseDown={() => setDraggingPane('sidebar')}
              className={`pane-resizer ${draggingPane === 'sidebar' ? 'dragging' : ''}`}
            />
          </>
        )}

        {!zenMode && (
          <>
            <NoteList
              width={noteListWidth}
              title={activeListTitle}
              notes={notes}
              selectedNoteId={activeNote?.id ?? null}
              isTrashView={selection.type === 'trash'}
              filterText={listFilterText}
              sortBy={sortBy}
              onFilterTextChange={setListFilterText}
              onSortByChange={setSortBy}
              onSelectNote={(id) => void handleSelectNote(id)}
              onCreateNote={() => void handleCreateNote()}
              onTogglePin={async (note) => {
                await window.api.updateNote(note.id, { isPinned: !note.isPinned })
                await refreshAll()
              }}
              onToggleFavorite={async (note) => {
                await window.api.updateNote(note.id, { isFavorite: !note.isFavorite })
                await refreshAll()
              }}
              onDeleteNote={async (id) => {
                await window.api.deleteNote(id)
                if (activeNote?.id === id) setActiveNote(null)
                await refreshAll()
                showToast('笔记已移入回收站')
              }}
              onRestoreNote={async (id) => {
                const restored = await window.api.restoreNote(id)
                if (restored) setActiveNote(restored)
                await refreshAll()
                showToast('笔记已恢复')
              }}
              onEmptyTrash={async () => {
                if (!window.confirm('确定清空回收站中所有笔记内容吗？此操作不可撤销。')) return
                await window.api.emptyTrash()
                setActiveNote(null)
                await refreshAll()
                showToast('回收站已清空')
              }}
            />
            <div
              onMouseDown={() => setDraggingPane('list')}
              className={`pane-resizer ${draggingPane === 'list' ? 'dragging' : ''}`}
            />
          </>
        )}

        <MarkdownEditor
          note={activeNote}
          folders={folders}
          backlinks={backlinks}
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
            showToast('笔记已恢复')
          }}
          onOpenWikiLink={handleOpenWikiLink}
          onSelectNote={(id) => void handleSelectNote(id)}
          onToast={showToast}
        />
      </div>

      {/* Bottom Status Bar */}
      <StatusBar
        wordCount={activeNote?.wordCount ?? 0}
        syncStatus={syncStatus}
        stats={stats}
        saving={saving}
        onSyncNow={() => void handleSyncNow()}
        onOpenSyncSettings={() => {
          setSettingsTab('git')
          setSettingsOpen(true)
        }}
        onOpenConflicts={() => setSelection({ type: 'conflicts' })}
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
        <div className="fixed inset-0 z-50 bg-indigo-600/12 backdrop-blur-sm border-4 border-dashed border-indigo-500 flex items-center justify-center pointer-events-none">
          <div className="px-7 py-5 rounded-2xl bg-white/95 dark:bg-slate-900/95 shadow-2xl text-center border border-indigo-200 dark:border-indigo-800">
            <Upload className="w-8 h-8 text-indigo-600 mx-auto mb-2" />
            <div className="text-sm font-semibold text-slate-900 dark:text-white">
              松开即可导入 Word (.docx/.doc) 或 Markdown 文件/目录
            </div>
          </div>
        </div>
      )}

      {/* Sleek Toast Notification */}
      {toast && (
        <div className="fixed bottom-10 right-4 z-50 max-w-md px-4 py-2.5 rounded-xl bg-slate-900/95 dark:bg-slate-100/95 backdrop-blur-md text-white dark:text-slate-900 text-xs font-medium shadow-2xl border border-white/10 dark:border-slate-300">
          {toast}
        </div>
      )}
    </div>
  )
}
