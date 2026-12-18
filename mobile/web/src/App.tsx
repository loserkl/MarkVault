import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Bell, BookOpen, PenSquare, Settings, WifiOff } from 'lucide-react'
import type {
  DailySummary,
  Folder,
  ReminderItem,
  SyncStatus,
  Tag,
  VaultStats
} from '@shared/types'
import { api, ApiError, getSavedToken, isDirectMode, type BootstrapPayload } from './lib/api'
import { browserDirectVault } from './lib/directGit/browserVault'
import { offlineDb } from './lib/offlineDb'
import { LockGate } from './components/LockGate'
import { NotesTab } from './components/NotesTab'

const NoteReaderView = React.lazy(() =>
  import('./components/NoteReaderView').then((m) => ({ default: m.NoteReaderView }))
)
const QuickCaptureTab = React.lazy(() =>
  import('./components/QuickCaptureTab').then((m) => ({ default: m.QuickCaptureTab }))
)
const RemindersTab = React.lazy(() =>
  import('./components/RemindersTab').then((m) => ({ default: m.RemindersTab }))
)
const SettingsTab = React.lazy(() =>
  import('./components/SettingsTab').then((m) => ({ default: m.SettingsTab }))
)

type TabId = 'notes' | 'capture' | 'reminders' | 'settings'
type ThemePref = 'auto' | 'light' | 'dark'

function readInitialTab(): { tab: TabId; noteId: string | null } {
  const params = new URLSearchParams(window.location.search)
  const rawTab = params.get('tab')
  const tab: TabId =
    rawTab === 'capture' || rawTab === 'reminders' || rawTab === 'settings' ? rawTab : 'notes'
  const noteId = params.get('noteId')
  return { tab, noteId }
}

export const App: React.FC = () => {
  const initial = readInitialTab()
  const [authChecked, setAuthChecked] = useState(false)
  const [authenticated, setAuthenticated] = useState(false)
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  )

  const [tab, setTab] = useState<TabId>(initial.tab)
  const [openNoteId, setOpenNoteId] = useState<string | null>(initial.noteId)
  const [openNoteEditing, setOpenNoteEditing] = useState(false)

  const [bootstrap, setBootstrap] = useState<BootstrapPayload | null>(null)
  const [folders, setFolders] = useState<Folder[]>([])
  const [tags, setTags] = useState<Tag[]>([])
  const [reminders, setReminders] = useState<ReminderItem[]>([])
  const [dailySummary, setDailySummary] = useState<DailySummary | null>(null)
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null)
  const [stats, setStats] = useState<VaultStats | null>(null)
  const [syncingNow, setSyncingNow] = useState(false)
  const [refreshTick, setRefreshTick] = useState(0)
  const [pendingOfflineCount, setPendingOfflineCount] = useState(0)
  const [dueAlertItems, setDueAlertItems] = useState<ReminderItem[]>([])

  const [toast, setToast] = useState<string | null>(null)
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [theme, setTheme] = useState<ThemePref>(() => {
    const saved = localStorage.getItem('mv_mobile_theme')
    return saved === 'light' || saved === 'dark' ? saved : 'auto'
  })

  const showToast = useCallback((msg: string) => {
    setToast(msg)
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    toastTimerRef.current = setTimeout(() => setToast(null), 2800)
  }, [])

  // Theme application
  useEffect(() => {
    const apply = () => {
      const dark =
        theme === 'dark' ||
        (theme === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches)
      document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    }
    apply()
    try {
      localStorage.setItem('mv_mobile_theme', theme)
    } catch {
      // ignore
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [theme])

  // Network connectivity tracking
  useEffect(() => {
    const onOnline = () => setOnline(true)
    const onOffline = () => setOnline(false)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [])

  const flushOfflineQueue = useCallback(async () => {
    const queue = await offlineDb.listPending()
    setPendingOfflineCount(queue.length)
    if (queue.length === 0 || !navigator.onLine) return 0

    let flushed = 0
    for (const item of queue) {
      try {
        if (item.kind === 'daily_memo') {
          await api.appendDailyMemo(item.payload as { text: string; imageDataUrl?: string; imageName?: string })
        } else if (item.kind === 'create_note') {
          await api.createNote(item.payload as { title: string; contentMd: string; folderId?: string | null })
        } else if (item.kind === 'create_reminder') {
          await api.createReminder({ title: '', naturalText: String(item.payload.naturalText || '') })
        }
        await offlineDb.removePending(item.id)
        flushed++
      } catch {
        break
      }
    }
    const remaining = await offlineDb.listPending()
    setPendingOfflineCount(remaining.length)
    if (flushed > 0) {
      showToast(`已自动同步 ${flushed} 条离线记录`)
    }
    return flushed
  }, [showToast])

  const loadAllData = useCallback(async () => {
    try {
      const [boot, remRes] = await Promise.all([api.bootstrap(), api.listReminders(true)])
      setBootstrap(boot)
      setFolders(boot.folders)
      setTags(boot.tags)
      setSyncStatus(boot.syncStatus)
      setStats(boot.stats)
      setDailySummary(boot.dailySummary)
      setReminders(remRes.items)
      setRefreshTick((t) => t + 1)

      offlineDb.saveMeta({
        folders: boot.folders,
        tags: boot.tags,
        reminders: remRes.items,
        dailySummary: boot.dailySummary
      })
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setAuthenticated(false)
        return
      }
      const cachedMeta = await offlineDb.getMeta()
      if (cachedMeta) {
        setFolders(cachedMeta.folders)
        setTags(cachedMeta.tags)
        setReminders(cachedMeta.reminders)
        setDailySummary(cachedMeta.dailySummary)
      }
    }
  }, [])

  // Initial auth check (allows offline cached mode if previously logged in)
  useEffect(() => {
    let cancelled = false
    const check = async () => {
      try {
        const res = await api.authStatus()
        if (cancelled) return
        setAuthenticated(res.authenticated)
      } catch {
        if (cancelled) return
        // If offline and user already has a saved session token + cache, allow offline browsing
        const hasToken = Boolean(getSavedToken())
        const cached = await offlineDb.getNotesList()
        setAuthenticated(hasToken && cached.length > 0)
      } finally {
        if (!cancelled) setAuthChecked(true)
      }
    }
    check()
    return () => {
      cancelled = true
    }
  }, [])

  // Load data & connect real-time sync listeners when authenticated
  useEffect(() => {
    if (!authenticated) return
    flushOfflineQueue().then(() => loadAllData())

    if (isDirectMode()) {
      const unsubStatus = browserDirectVault.onSyncStatus((s) => setSyncStatus(s))
      const unsubReload = browserDirectVault.onReload(() => {
        loadAllData()
      })
      const unsubDue = browserDirectVault.onRemindersDue((items) => {
        if (items.length > 0) {
          setDueAlertItems(items)
          loadAllData()
        }
      })

      // Auto-pull whenever iPhone user brings the PWA back to foreground (>30s since last sync)
      const onVisible = () => {
        if (document.visibilityState !== 'visible' || !navigator.onLine) return
        const last = browserDirectVault.getSyncStatus().lastSyncedAt || 0
        if (Date.now() - last > 30_000) {
          browserDirectVault.syncNow().catch(() => {})
        }
      }
      document.addEventListener('visibilitychange', onVisible)
      // Trigger gentle background sync on app open or when regaining network with pending edits
      if (navigator.onLine) {
        const st = browserDirectVault.getSyncStatus()
        const last = st.lastSyncedAt || 0
        if (st.pendingChanges || Date.now() - last > 15_000) {
          browserDirectVault.syncNow().catch(() => {})
        }
      }
      return () => {
        unsubStatus()
        unsubReload()
        unsubDue()
        document.removeEventListener('visibilitychange', onVisible)
      }
    }

    if (!online) return
    const token = getSavedToken()
    const sseUrl = token ? `/api/events?token=${encodeURIComponent(token)}` : '/api/events'
    const es = new EventSource(sseUrl)

    es.addEventListener('sync_status', (e: MessageEvent) => {
      try {
        setSyncStatus(JSON.parse(e.data) as SyncStatus)
      } catch {
        // ignore
      }
    })

    es.addEventListener('vault_reloaded', () => {
      loadAllData()
    })

    es.addEventListener('reminders_due', (e: MessageEvent) => {
      try {
        const items = JSON.parse(e.data) as ReminderItem[]
        if (items.length > 0) {
          setDueAlertItems(items)
          loadAllData()
        }
      } catch {
        // ignore
      }
    })

    return () => {
      es.close()
    }
  }, [authenticated, online, loadAllData, flushOfflineQueue])

  const handleTriggerSync = useCallback(async () => {
    if (syncingNow) return
    setSyncingNow(true)
    try {
      await flushOfflineQueue()
      const res = await api.syncNow()
      setSyncStatus(res.status)
      await loadAllData()
      showToast(res.result.ok ? `同步完成：${res.result.message}` : `同步失败：${res.result.message}`)
    } catch (err) {
      showToast(err instanceof Error ? err.message : '同步失败')
    } finally {
      setSyncingNow(false)
    }
  }, [syncingNow, flushOfflineQueue, loadAllData, showToast])

  const handleCreateNewNote = async () => {
    if (!online && !isDirectMode()) {
      setTab('capture')
      showToast('离线状态请使用「速记」暂存新笔记')
      return
    }
    try {
      const res = await api.createNote({
        title: `新笔记 ${new Date().toLocaleDateString('zh-CN')}`,
        contentMd: ''
      })
      setOpenNoteId(res.note.id)
      setOpenNoteEditing(true)
      await loadAllData()
    } catch (err) {
      showToast(err instanceof Error ? err.message : '创建笔记失败')
    }
  }

  const handleLogout = async () => {
    try {
      await api.logout()
    } catch {
      // ignore
    }
    setAuthenticated(false)
    setOpenNoteId(null)
  }

  if (!authChecked) {
    return (
      <div className="mv-shell" style={{ justifyContent: 'center', alignItems: 'center' }}>
        <div style={{ color: 'var(--mv-text-muted)', fontSize: 14 }}>正在连接 MarkVault...</div>
      </div>
    )
  }

  if (!authenticated) {
    return <LockGate onSuccess={() => setAuthenticated(true)} />
  }

  if (openNoteId) {
    return (
      <>
        <Suspense fallback={<div className="mv-shell"><div className="mv-empty">正在打开笔记...</div></div>}>
          <NoteReaderView
            noteId={openNoteId}
            initialEditing={openNoteEditing}
            onBack={() => {
              setOpenNoteId(null)
              setOpenNoteEditing(false)
            }}
            onOpenNote={(id) => {
              setOpenNoteId(id)
              setOpenNoteEditing(false)
            }}
            onNoteChanged={loadAllData}
            onToast={showToast}
          />
        </Suspense>
        {toast && <div className="mv-toast">{toast}</div>}
      </>
    )
  }

  const dueReminderBadge =
    (bootstrap?.reminderBadges.dueCount ?? 0) + (bootstrap?.reminderBadges.overdueCount ?? 0)

  return (
    <div className="mv-shell">
      {!online && (
        <div className="mv-banner offline" style={{ paddingTop: 'calc(var(--mv-safe-top) + 8px)' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <WifiOff size={15} /> 当前离线 · 可浏览缓存笔记与离线速记
          </span>
          {pendingOfflineCount > 0 && <span>待同步 {pendingOfflineCount}</span>}
        </div>
      )}

      {dueAlertItems.length > 0 && (
        <div className="mv-banner due">
          <span>⏰ 提醒到期：{dueAlertItems[0].title}</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              style={{ fontWeight: 700, color: 'var(--mv-accent)' }}
              onClick={() => {
                setTab('reminders')
                setDueAlertItems([])
              }}
            >
              去处理
            </button>
            <button
              type="button"
              style={{ color: 'var(--mv-text-muted)' }}
              onClick={() => setDueAlertItems([])}
            >
              知道了
            </button>
          </div>
        </div>
      )}

      {tab === 'notes' && (
        <NotesTab
          folders={folders}
          tags={tags}
          syncStatus={syncStatus}
          online={online}
          refreshTick={refreshTick}
          onOpenNote={(id) => {
            setOpenNoteId(id)
            setOpenNoteEditing(false)
          }}
          onCreateNote={handleCreateNewNote}
          onTriggerSync={handleTriggerSync}
          syncingNow={syncingNow}
        />
      )}

      <Suspense fallback={<div className="mv-scroll"><div className="mv-empty">加载中...</div></div>}>
        {tab === 'capture' && (
          <QuickCaptureTab
            dailySummary={dailySummary}
            folders={folders}
            online={online}
            pendingCount={pendingOfflineCount}
            onCaptured={(createdId) => {
              loadAllData()
              offlineDb.listPending().then((l) => setPendingOfflineCount(l.length))
              if (createdId) {
                setOpenNoteId(createdId)
                setOpenNoteEditing(false)
              }
            }}
            onOpenNote={(id) => {
              setOpenNoteId(id)
              setOpenNoteEditing(false)
            }}
            onToast={showToast}
          />
        )}

        {tab === 'reminders' && (
          <RemindersTab
            reminders={reminders}
            online={online}
            onChanged={() => {
              loadAllData()
              offlineDb.listPending().then((l) => setPendingOfflineCount(l.length))
            }}
            onToast={showToast}
          />
        )}

        {tab === 'settings' && (
          <SettingsTab
            config={bootstrap?.config ?? null}
            syncStatus={syncStatus}
            stats={stats}
            theme={theme}
            onThemeChange={setTheme}
            onRefreshAll={loadAllData}
            onTriggerSync={handleTriggerSync}
            syncingNow={syncingNow}
            onLogout={handleLogout}
            onToast={showToast}
          />
        )}
      </Suspense>

      <nav className="mv-tabbar" aria-label="底部导航">
        <button
          type="button"
          className={`mv-tab-btn ${tab === 'notes' ? 'active' : ''}`}
          onClick={() => setTab('notes')}
        >
          <BookOpen size={21} strokeWidth={1.9} />
          <span>笔记</span>
        </button>
        <button
          type="button"
          className={`mv-tab-btn ${tab === 'capture' ? 'active' : ''}`}
          onClick={() => setTab('capture')}
        >
          <PenSquare size={21} strokeWidth={1.9} />
          <span>速记</span>
          {pendingOfflineCount > 0 && <span className="mv-badge">{pendingOfflineCount}</span>}
        </button>
        <button
          type="button"
          className={`mv-tab-btn ${tab === 'reminders' ? 'active' : ''}`}
          onClick={() => setTab('reminders')}
        >
          <Bell size={21} strokeWidth={1.9} />
          <span>提醒</span>
          {dueReminderBadge > 0 && <span className="mv-badge">{dueReminderBadge}</span>}
        </button>
        <button
          type="button"
          className={`mv-tab-btn ${tab === 'settings' ? 'active' : ''}`}
          onClick={() => setTab('settings')}
        >
          <Settings size={21} strokeWidth={1.9} />
          <span>设置</span>
        </button>
      </nav>

      {toast && <div className="mv-toast">{toast}</div>}
    </div>
  )
}
