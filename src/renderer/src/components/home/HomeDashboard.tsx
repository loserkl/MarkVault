/**
 * 首页知识库工作台与概览仪表盘组件。
 * 作者：Xuesong Tang
 */
import { WORKSPACE_GUIDES } from '../../data/pageGuides'
import { isPageGuidePreparing, PageGuide } from '../../ui/PageGuide'
import { Suspense, lazy, memo, useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react'
import {
  Activity,
  ArrowRight,
  Bell,
  CalendarDays,
  ChevronDown,
  ChartNoAxesCombined,
  FileArchive,
  FileText,
  FolderInput,
  FolderOpen,
  House,
  LayoutTemplate,
  ListTodo,
  Lock,
  PanelLeftOpen,
  PictureInPicture2,
  Pin,
  Plus,
  Search,
  Sparkles,
  Star,
  Tags,
  Upload
} from 'lucide-react'
import type { DailySummary, Folder, HeatmapDay, InstalledPluginRecord, NoteSummary, NoteTaskItem, ReminderItem, Tag, VaultInsights } from '@shared/types'
import { parseNaturalReminderInput } from '@shared/naturalTime'
import { Button, Checkbox, IconButton, Kbd, LazyPresence, MenuItem, PortalMenu, Skeleton, TagPill, useToast } from '../../ui'
import { BootSplashReady } from '../../utils/bootSplash'
import { shortcut } from '../../data/shortcuts'
import type { NavSelection } from '../../hooks/useVault'
import { CONTENT_ZOOM, usePref } from '../../utils/prefs'
import { greetingFor } from '../../utils/greeting'
import { formatRelativeTime } from '../../utils/format'
import { resolveTagColor } from '../../utils/tagColor'
import { handleSpotlightPointerMove } from '../../utils/spotlight'
import { ContentZoomControls } from '../ContentZoomControls'
import { NoteMenuItems, type NoteMenuContext } from '../NoteMenu'
import { formatFriendlyRemindTime } from '../SmartTimePicker'
import { Heatmap } from './Heatmap'
import { HomeFocusCard } from './HomeFocusCard'
import { HomePluginBoard } from './HomePluginBoard'
import type { PluginCardActions } from '../PluginCardInteractions'
import './HomeDashboard.css'

const ReminderEditorSheet = lazy(() =>
  import('../ReminderEditorSheet').then((m) => ({ default: m.ReminderEditorSheet }))
)

const EMPTY_DAYS: HeatmapDay[] = []

function cleanNoteExcerpt(raw: string): string {
  return raw
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^[-*+]\s+\[[ xX]\]\s+/gm, '')
    .replace(/^[>\-*+]\s+/gm, '')
    .replace(/[*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

interface HomeData {
  daily: DailySummary | null
  reminders: ReminderItem[]
  tasks: NoteTaskItem[]
  insights: VaultInsights | null
  recent: NoteSummary[]
  pinned: NoteSummary[]
  overviewLoaded: boolean
}

interface HomeDashboardProps {
  active?: boolean
  vaultPath: string
  listVisible: boolean
  folders: Folder[]
  tags: Tag[]
  currentNote?: Pick<NoteSummary, 'id' | 'title'> | null
  isMac?: boolean
  onToggleList: () => void
  onSearch: () => void
  onCreateNote: () => void
  onOpenDaily: () => void
  onOpenNote: (id: string) => void
  getNoteMenu: (note: NoteSummary, anchor: HTMLElement) => { note: NoteSummary; context: NoteMenuContext }
  onNavigate: (selection: NavSelection) => void
  onManageTags: () => void
  onOpenTemplates: () => void
  onImportFiles: () => void
  onImportFolder: () => void
  onImportZip: () => void
  onToggleWidget: () => void
  onTasks: () => void
  onInsights: () => void
  onReminders: () => void
  beforeWrite: () => Promise<boolean>
  onChanged: () => Promise<void>
  onOpenAi: () => void
  plugins?: InstalledPluginRecord[]
  pluginsLoading?: boolean
  pluginActions: PluginCardActions
  onOpenPlugin?: (pluginId: string) => void
  onOpenPluginCenter?: () => void
  onOpenGuide: () => void
  onOpenShortcuts: () => void
  statusControls: ReactNode
}

const QuickMemoForm = memo(function QuickMemoForm({
  onSubmit
}: {
  onSubmit: (text: string) => Promise<boolean>
}) {
  const [memo, setMemo] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    const text = memo.trim()
    if (!text || busy) return
    setBusy(true)
    try {
      const ok = await onSubmit(text)
      if (ok) setMemo((cur) => (cur === memo ? '' : cur))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="mv-home-capture" onSubmit={(event) => { event.preventDefault(); void submit() }}>
      <input
        className="min-w-0 flex-1 bg-transparent py-1.5 text-body text-primary placeholder:text-tertiary outline-none select-text"
        aria-label="记一条闪念"
        placeholder="记一条闪念…"
        value={memo}
        onChange={(event) => setMemo(event.target.value)}
      />
      <Button variant={memo.trim() ? 'primary' : 'plain'} size="xs" type="submit" disabled={!memo.trim()} loading={busy}>
        追加
      </Button>
    </form>
  )
})

const QuickReminderForm = memo(function QuickReminderForm({
  nowMs,
  busy,
  draftRef,
  resetTick,
  onSubmit
}: {
  nowMs: number
  busy: boolean
  draftRef: MutableRefObject<string>
  resetTick: number
  onSubmit: (text: string) => Promise<boolean>
}) {
  const [text, setText] = useState('')
  useEffect(() => {
    if (resetTick > 0) {
      draftRef.current = ''
      setText('')
    }
  }, [resetTick, draftRef])
  const remindTime = useMemo(() => parseNaturalReminderInput(text, nowMs).remindAt, [text, nowMs])
  const submit = async () => {
    const trimmed = text.trim()
    if (!trimmed || busy) return
    const ok = await onSubmit(trimmed)
    if (ok) {
      draftRef.current = ''
      setText((cur) => (cur === text ? '' : cur))
    }
  }
  return (
    <>
      <form className="mv-home-capture mb-2" onSubmit={(event) => { event.preventDefault(); void submit() }}>
        <input
          className="min-w-0 flex-1 bg-transparent py-1.5 text-body text-primary placeholder:text-tertiary outline-none select-text"
          aria-label="快速添加提醒"
          aria-describedby={remindTime !== null ? 'mv-home-reminder-time' : undefined}
          placeholder="如：明早 9 点开周会…"
          value={text}
          onChange={(event) => {
            const next = event.target.value
            draftRef.current = next
            setText(next)
          }}
        />
        <Button variant={text.trim() ? 'primary' : 'plain'} size="xs" type="submit" disabled={!text.trim()} loading={busy}>
          添加
        </Button>
      </form>
      {remindTime !== null && (
        <p id="mv-home-reminder-time" className="mb-2 inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-caption font-medium text-accent">
          <span>将在 {formatFriendlyRemindTime(remindTime, nowMs)} 提醒</span>
        </p>
      )}
    </>
  )
})

export const HomeDashboard = memo(function HomeDashboard({
  active = true,
  vaultPath,
  listVisible,
  folders,
  tags,
  currentNote,
  isMac = typeof navigator !== 'undefined' && navigator.platform.includes('Mac'),
  onToggleList,
  onSearch,
  onCreateNote,
  onOpenDaily,
  onOpenNote,
  getNoteMenu,
  onNavigate,
  onManageTags,
  onOpenTemplates,
  onImportFiles,
  onImportFolder,
  onImportZip,
  onToggleWidget,
  onTasks,
  onInsights,
  onReminders,
  beforeWrite,
  onChanged,
  onOpenAi,
  plugins = [],
  pluginsLoading = false,
  pluginActions,
  onOpenPlugin,
  onOpenPluginCenter,
  onOpenGuide,
  onOpenShortcuts,
  statusControls
}: HomeDashboardProps) {
  const toast = useToast()
  const [nickname] = usePref('nickname')
  const [homeZoom, setHomeZoom] = usePref('homeZoom')
  const [now, setNow] = useState(() => new Date())
  const [data, setData] = useState<HomeData | null>(null)
  const [overviewOpen, setOverviewOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('mv:home:overviewOpen') === '1'
    } catch {
      return false
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem('mv:home:overviewOpen', overviewOpen ? '1' : '0')
    } catch {
      // ignore
    }
  }, [overviewOpen])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [importMenuOpen, setImportMenuOpen] = useState(false)
  const importMenuButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!active) setImportMenuOpen(false)
  }, [active])
  const [reminderSaving, setReminderSaving] = useState(false)
  const reminderDraftRef = useRef('')
  const [reminderResetTick, setReminderResetTick] = useState(0)
  const savingReminder = useRef(false)
  const [editing, setEditing] = useState<ReminderItem | 'create' | null>(null)
  const [snooze, setSnooze] = useState<{ reminder: ReminderItem; anchor: HTMLButtonElement } | null>(null)
  const [recentNoteMenu, setRecentNoteMenu] = useState<{
    noteId: string
    anchor: HTMLButtonElement
    point?: { x: number; y: number }
  } | null>(null)
  const pendingReminders = useRef(new Set<string>())
  const [busyReminders, setBusyReminders] = useState<Set<string>>(new Set())
  const [pendingTasks, setPendingTasks] = useState<Set<string>>(new Set())
  const sequence = useRef(0)
  const lastReloadAtRef = useRef(0)
  const scheduledReloadRef = useRef<number | undefined>(undefined)
  const hasLoadedBaseRef = useRef(false)
  const dataRef = useRef<HomeData | null>(null)
  dataRef.current = data
  const dirtyWhileInactiveRef = useRef(false)
  const topBarRef = useRef<HTMLDivElement | null>(null)

  const reload = useCallback(async (overviewOnly = false) => {
    if (scheduledReloadRef.current !== undefined) {
      window.clearTimeout(scheduledReloadRef.current)
      scheduledReloadRef.current = undefined
    }
    const request = ++sequence.current
    lastReloadAtRef.current = Date.now()
    setLoading(true)
    setFailed(false)
    try {
      let recent = dataRef.current?.recent ?? []
      let pinned = dataRef.current?.pinned ?? []
      if (!overviewOnly || !dataRef.current) {
        ;[recent, pinned] = await Promise.all([
          window.api.listNotes({ sortBy: 'updated_at', sortDir: 'desc', prioritizePinned: false, limit: 4 }),
          window.api.listNotes({ pinnedOnly: true, limit: 4 })
        ])
        if (request !== sequence.current) return
        hasLoadedBaseRef.current = true
        setData(current => ({
          recent,
          pinned,
          daily: current?.daily ?? null,
          reminders: current?.reminders ?? [],
          tasks: current?.tasks ?? [],
          insights: current?.insights ?? null,
          overviewLoaded: Boolean(current?.overviewLoaded)
        }))
      }
      if (overviewOpen) {
        const [daily, reminders, tasks, insights] = await Promise.all([
          window.api.getDailySummary(),
          window.api.listReminders(),
          window.api.listNoteTasks({ includeDone: false, limit: 13 }),
          window.api.getVaultInsights(112)
        ])
        if (request !== sequence.current) return
        setData({ daily, reminders, tasks, insights, recent, pinned, overviewLoaded: true })
      }
    } catch {
      if (request !== sequence.current) return
      setFailed(true)
    } finally {
      if (request === sequence.current) setLoading(false)
    }
  }, [overviewOpen])

  useEffect(() => {
    let dirty = !hasLoadedBaseRef.current || dirtyWhileInactiveRef.current || (overviewOpen && !dataRef.current?.overviewLoaded)
    const schedule = (immediate = false, overviewOnly = false) => {
      if (!active || document.hidden) {
        dirty = true
        dirtyWhileInactiveRef.current = true
        return
      }
      dirty = true
      if (scheduledReloadRef.current !== undefined) return
      if (immediate) {
        dirty = false
        dirtyWhileInactiveRef.current = false
        void reload(overviewOnly)
        return
      }
      const delay = Math.max(180, 800 - (Date.now() - lastReloadAtRef.current))
      scheduledReloadRef.current = window.setTimeout(() => {
        scheduledReloadRef.current = undefined
        if (!active || document.hidden) {
          dirtyWhileInactiveRef.current = true
          return
        }
        dirty = false
        dirtyWhileInactiveRef.current = false
        void reload(false)
      }, delay)
    }
    const onChanged = () => schedule(false, false)
    const stopReminders = overviewOpen ? window.api.onRemindersChanged(onChanged) : undefined
    const stopVault = window.api.onVaultReloaded(onChanged)
    window.addEventListener('mv:notes-changed', onChanged)
    let day = new Date().toDateString()
    let clock: number | undefined
    const tick = () => {
      if (!active || document.hidden) return
      const current = new Date()
      setNow(current)
      if (current.toDateString() !== day) {
        day = current.toDateString()
        if (overviewOpen) schedule(false, false)
      }
      if (overviewOpen) clock = window.setTimeout(tick, 30_000)
      else {
        const hours = [5, 11, 13, 18, 24]
        const next = new Date(current)
        next.setHours(hours.find(hour => hour > current.getHours()) ?? 24, 0, 0, 0)
        clock = window.setTimeout(tick, Math.max(1_000, next.getTime() - current.getTime()))
      }
    }
    const syncVisibility = () => {
      window.clearTimeout(clock)
      if (!active || document.hidden) {
        if (scheduledReloadRef.current !== undefined) {
          dirty = true
          dirtyWhileInactiveRef.current = true
          window.clearTimeout(scheduledReloadRef.current)
          scheduledReloadRef.current = undefined
        }
        return
      }
      tick()
      if (dirty) {
        const onlyOverview = hasLoadedBaseRef.current && !dirtyWhileInactiveRef.current && overviewOpen && !dataRef.current?.overviewLoaded
        schedule(true, onlyOverview)
      }
    }
    syncVisibility()
    document.addEventListener('visibilitychange', syncVisibility)
    return () => {
      sequence.current++
      stopReminders?.()
      stopVault()
      window.removeEventListener('mv:notes-changed', onChanged)
      document.removeEventListener('visibilitychange', syncVisibility)
      window.clearTimeout(clock)
      if (scheduledReloadRef.current !== undefined) {
        window.clearTimeout(scheduledReloadRef.current)
        scheduledReloadRef.current = undefined
      }
    }
  }, [active, reload, vaultPath, overviewOpen])

  const handleError = (operation: string, error: unknown) =>
    toast({ kind: 'error', message: `${operation}失败：${error instanceof Error ? error.message : String(error)}，请重试` })

  const handleAppendMemo = useCallback(async (text: string): Promise<boolean> => {
    try {
      if (!await beforeWrite()) throw new Error('请先保存当前笔记')
      await window.api.appendDailyMemo(text)
      await onChanged()
      await reload()
      toast({ kind: 'success', message: '已追加到今日日记' })
      return true
    } catch (error) {
      toast({ kind: 'error', message: `追加闪念失败：${error instanceof Error ? error.message : String(error)}，请重试` })
      return false
    }
  }, [beforeWrite, onChanged, reload, toast])

  const handleAddQuickReminder = useCallback(async (input: string): Promise<boolean> => {
    if (savingReminder.current) return false
    savingReminder.current = true
    setReminderSaving(true)
    try {
      const parsed = parseNaturalReminderInput(input)
      await window.api.createReminder({
        title: parsed.cleanTitle,
        remindAt: parsed.remindAt,
        repeatRule: parsed.repeatRule
      })
      await reload()
      toast({ kind: 'success', message: '已添加提醒' })
      return true
    } catch (error) {
      toast({ kind: 'error', message: `添加提醒失败：${error instanceof Error ? error.message : String(error)}，请重试` })
      return false
    } finally {
      savingReminder.current = false
      setReminderSaving(false)
    }
  }, [reload, toast])

  const completeReminder = async (item: ReminderItem) => {
    if (pendingReminders.current.has(item.id)) return
    pendingReminders.current.add(item.id)
    setBusyReminders(new Set(pendingReminders.current))
    try {
      const completed = await window.api.toggleReminderDone(item.id, true)
      await reload()
      toast({
        kind: 'success',
        message: '提醒已完成',
        action: {
          label: '撤销',
          onClick: () => {
            void (async () => {
              if (completed.remindAt !== item.remindAt) {
                await window.api.updateReminder(item.id, { remindAt: item.remindAt })
              }
              await window.api.toggleReminderDone(item.id, false)
              await reload()
            })().catch((error) => handleError('撤销提醒', error))
          }
        }
      })
    } catch (error) {
      handleError('完成提醒', error)
    } finally {
      pendingReminders.current.delete(item.id)
      setBusyReminders(new Set(pendingReminders.current))
    }
  }

  const taskKey = (task: NoteTaskItem) => `${task.noteId}:${task.lineIndex}`
  const completeTask = async (task: NoteTaskItem) => {
    const id = taskKey(task)
    if (pendingTasks.has(id)) return
    setPendingTasks((previous) => new Set([...previous, id]))
    setData((current) => current ? { ...current, tasks: current.tasks.filter((item) => taskKey(item) !== id) } : current)
    try {
      if (!await beforeWrite()) throw new Error('请先保存当前笔记')
      const saved = await window.api.toggleNoteTaskLine(task.noteId, task.lineIndex)
      if (!saved) throw new Error('待办位置已改变，请刷新')
      await onChanged()
      await reload()
    } catch (error) {
      setData((current) => current && !current.tasks.some((item) => taskKey(item) === id) ? { ...current, tasks: [task, ...current.tasks] } : current)
      handleError('完成待办', error)
    } finally {
      setPendingTasks((previous) => {
        const next = new Set(previous)
        next.delete(id)
        return next
      })
    }
  }

  const reminders = useMemo(
    () => (data?.reminders ?? []).filter((item) => !item.isDone).sort((a, b) => (a.remindAt ?? Infinity) - (b.remindAt ?? Infinity)),
    [data?.reminders]
  )
  const tasks = useMemo(
    () => (data?.tasks ?? []).filter((item) => !item.checked).sort((a, b) => b.updatedAt - a.updatedAt),
    [data?.tasks]
  )
  const recent = data?.recent ?? []
  const contextNote = recentNoteMenu ? recent.find((note) => note.id === recentNoteMenu.noteId) : undefined
  useEffect(() => {
    if (recentNoteMenu && (!active || !contextNote)) setRecentNoteMenu(null)
  }, [active, contextNote, recentNoteMenu])
  const pinned = useMemo(() => (data?.pinned ?? []).filter(note => note.id !== currentNote?.id), [data?.pinned, currentNote?.id])
  const insights = data?.insights
  const folderNameById = useMemo(() => new Map(folders.map((f) => [f.id, f.name])), [folders])
  const rootFolders = useMemo(() => folders.filter((folder) => folder.parentId === null).slice(0, 6), [folders])
  const popularTags = useMemo(
    () =>
      tags
        .filter((tag) => (tag.noteCount ?? 0) > 0)
        .sort((left, right) => (right.noteCount ?? 0) - (left.noteCount ?? 0))
        .slice(0, 8),
    [tags]
  )
  const actions = [
    { label: '从模板新建', icon: LayoutTemplate, onClick: onOpenTemplates },
    { label: '收藏夹', icon: Star, onClick: () => onNavigate({ type: 'favorites' }) },
    { label: '桌面小工具', icon: PictureInPicture2, onClick: onToggleWidget }
  ]
  const skeletonRows = (
    <div className="space-y-2.5 pt-2">
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-5" />
      ))}
    </div>
  )
  const skeletonCards = loading ? (
    <div className="mv-home-notes-grid">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="mv-home-note-card">
          <div className="space-y-2">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-3.5 w-full" />
            <Skeleton className="h-3.5 w-4/5" />
          </div>
          <div className="mv-home-note-card-footer">
            <Skeleton className="h-3.5 w-14" />
            <Skeleton className="h-3.5 w-12" />
          </div>
        </div>
      ))}
    </div>
  ) : null

  return (
    <main className="mv-home flex h-full min-w-0 flex-1 flex-col" aria-label="首页" data-page-guide-surface>
      <BootSplashReady ready={active && !pluginsLoading && (Boolean(data) || failed)} isPreparing={isPageGuidePreparing} />
      <div
        ref={topBarRef}
        className={`mv-tabs mv-home-topbar titlebar-drag flex shrink-0 items-center gap-2 px-3 text-footnote text-secondary ${!listVisible && isMac ? 'mv-tabs-mac-collapsed' : ''}`}
      >
        {!listVisible && (
          <IconButton label="展开侧边栏" shortcut={shortcut('list')} className="titlebar-no-drag" onClick={onToggleList}>
            <PanelLeftOpen size={16} strokeWidth={1.75} />
          </IconButton>
        )}
        <h1 className="flex shrink-0 items-center gap-1.5 font-medium text-primary">
          <House size={15} strokeWidth={1.75} aria-hidden="true" />首页
        </h1>
        <div className="titlebar-no-drag ml-auto flex min-w-0 items-center gap-1.5">
          <PageGuide guide={WORKSPACE_GUIDES.home} active={active && (Boolean(data) || failed)} />
          {statusControls}
          <IconButton label="AI 写作助手" onClick={onOpenAi}><Sparkles size={16} strokeWidth={1.75} /></IconButton>
          <ContentZoomControls label="首页内容缩放" value={homeZoom} onChange={setHomeZoom} />
        </div>
      </div>

      <div
        onScroll={(event) => {
          const bar = topBarRef.current
          if (bar) {
            const next = event.currentTarget.scrollTop > 6 ? 'true' : 'false'
            if (bar.dataset.scrolled !== next) {
              bar.dataset.scrolled = next
            }
          }
        }}
        className="mv-home-scroll min-h-0 flex-1 overflow-y-auto mv-thin-scroll"
      >
        <div className="mv-home-content" style={{ ['--mv-home-zoom' as string]: homeZoom / CONTENT_ZOOM.normal }}>
          <header className="mv-home-header">
            <div className="mv-home-header-main">
              <div className="mv-home-greeting-col">
                <div className="mv-home-date-meta">
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarDays size={13} strokeWidth={1.75} aria-hidden="true" />
                    {now.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' })}
                  </span>
                  {insights && insights.currentStreak > 0 && (
                    <>
                      <span className="mv-home-meta-dot" aria-hidden="true" />
                      <span className="mv-home-streak-pill">连续写作 {insights.currentStreak} 天</span>
                    </>
                  )}
                  {insights && insights.currentStreak === 0 && insights.wordsThisWeek > 0 && (
                    <>
                      <span className="mv-home-meta-dot" aria-hidden="true" />
                      <span className="tabular-nums text-tertiary">本周已写 {insights.wordsThisWeek.toLocaleString()} 字</span>
                    </>
                  )}
                </div>
                <p className="mv-home-greeting-text">
                  {greetingFor(now)}
                  {nickname.trim() ? `，${nickname.trim()}` : ''}
                </p>
              </div>

              <div className="mv-home-header-right">
                <button
                  type="button"
                  data-composite-row
                  className="mv-home-search-pill mv-keyboard-focus"
                  onClick={onSearch}
                >
                  <Search size={14} strokeWidth={1.75} className="shrink-0 text-accent" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate text-footnote text-tertiary">
                    搜索笔记或命令
                  </span>
                  <Kbd keys={shortcut('search')} isMac={isMac} />
                </button>
                <Button variant="secondary" size="md" icon={<CalendarDays size={15} strokeWidth={1.75} />} onClick={onOpenDaily}>
                  今日日记
                </Button>
                <Button
                  ref={importMenuButton}
                  variant="secondary"
                  size="md"
                  aria-haspopup="menu"
                  aria-expanded={active && importMenuOpen}
                  icon={<Upload size={15} strokeWidth={1.75} />}
                  onClick={() => setImportMenuOpen((open) => !open)}
                >
                  导入
                  <ChevronDown size={13} strokeWidth={1.75} aria-hidden="true" />
                </Button>
                <Button variant="primary" size="md" icon={<Plus size={15} strokeWidth={2} />} onClick={() => onCreateNote()}>
                  新建笔记
                </Button>
              </div>
            </div>
            {currentNote && (
              <button
                type="button"
                data-composite-row
                className="mv-home-resume-chip mv-keyboard-focus group"
                title={currentNote.title || '无标题笔记'}
                onClick={() => onOpenNote(currentNote.id)}
              >
                <span className="mv-home-resume-badge">继续编辑</span>
                <span className="min-w-0 truncate">{currentNote.title || '无标题笔记'}</span>
                <ArrowRight size={12} strokeWidth={2} className="shrink-0 text-accent group-hover:translate-x-0.5 transition-transform" aria-hidden="true" />
              </button>
            )}
          </header>

          {onOpenPlugin && onOpenPluginCenter && (
            <HomePluginBoard plugins={plugins} loading={pluginsLoading} active={active} pluginActions={pluginActions}
              onOpenPlugin={onOpenPlugin} onOpenPluginCenter={onOpenPluginCenter} onOpenGuide={onOpenGuide} onOpenShortcuts={onOpenShortcuts} />
          )}

          <section className="mv-home-secondary" aria-label="笔记与今日工作">
            <div className="mv-home-secondary-heading">
              <h2 className="mv-home-section-title">
                <FileText size={15} strokeWidth={1.75} className="text-secondary" aria-hidden="true" />
                <span>笔记与今日工作</span>
              </h2>
              <Button size="sm" variant={overviewOpen ? 'secondary' : 'plain'}
                data-guide-target="home-overview"
                aria-expanded={overviewOpen} aria-controls={overviewOpen ? 'mv-home-overview' : undefined}
                icon={<ChartNoAxesCombined size={14} strokeWidth={1.75} />}
                onClick={() => setOverviewOpen(value => !value)}>
                {overviewOpen ? '收起今日概览' : '展开今日概览'}
                <ChevronDown size={13} strokeWidth={1.75} className={`transition-transform duration-[var(--mv-dur-base)] ${overviewOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
              </Button>
            </div>
            <div className="mv-home-ribbon">
              {pinned.length > 0 && (
                <div className="mv-home-ribbon-left">
                  {pinned.map((note) => (
                    <button
                      key={note.id}
                      type="button"
                      data-composite-row
                      className="mv-home-pin-chip mv-keyboard-focus"
                      title={`${note.isLocked ? '已锁定 · ' : '已固定 · '}${note.title || '无标题笔记'}`}
                      onClick={() => onOpenNote(note.id)}
                    >
                      {note.isLocked ? (
                        <Lock size={11} strokeWidth={2} className="shrink-0 text-accent" aria-hidden="true" />
                      ) : (
                        <Pin size={11} strokeWidth={2} className="shrink-0 text-accent" aria-hidden="true" />
                      )}
                      <span className="min-w-0 truncate">{note.title || '无标题笔记'}</span>
                    </button>
                  ))}
                </div>
              )}

              <div role="group" aria-label="常用操作" className="mv-home-utility-strip">
                {actions.map(({ label, icon: ActionIcon, onClick }) => (
                  <button
                    key={label}
                    type="button"
                    data-composite-row
                    className="mv-home-utility-pill mv-keyboard-focus"
                    onClick={onClick}
                  >
                    <ActionIcon size={13} strokeWidth={1.75} aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </div>
          </section>

          {failed && (
            <div role="alert" className="mt-4 flex items-center justify-between gap-2 rounded-lg bg-danger-soft px-3.5 py-2.5 text-body text-danger">
              <span>首页数据加载失败</span>
              <Button size="sm" onClick={() => void reload()}>重试</Button>
            </div>
          )}

          {/* 2. Full-Width Two-Zone Studio Workspace (Left Main Stage + Right Studio Rail) */}
          <div className="mv-home-studio" data-overview={overviewOpen} onPointerMove={handleSpotlightPointerMove}>
            {/* LEFT MAIN STAGE: Recent Editorial Cards + Twin Reminders/Tasks */}
            <div className="mv-home-main-stage">
              <section aria-label="最近编辑">
                <div className="mv-home-section-head">
                  <h2 className="mv-home-section-title">
                    <FileText size={15} strokeWidth={1.75} className="text-accent" aria-hidden="true" />
                    <span>最近编辑</span>
                  </h2>
                  <Button variant="link" onClick={() => onNavigate({ type: 'all' })}>
                    全部笔记 <ArrowRight size={13} strokeWidth={1.75} aria-hidden="true" />
                  </Button>
                </div>

                {!data ? (
                  skeletonCards
                ) : recent.length > 0 ? (
                  <div className="mv-home-notes-grid">
                    {recent.map((note) => {
                      const title = note.title || '无标题笔记'
                      const excerpt = cleanNoteExcerpt(note.summary)
                      const showExcerpt = Boolean(excerpt && excerpt !== title.trim())
                      const folderName = note.folderId ? folderNameById.get(note.folderId) : undefined
                      return (
                        <button
                          key={note.id}
                          type="button"
                          data-composite-row
                          className="mv-home-note-card mv-spotlight-card mv-keyboard-focus group"
                          aria-haspopup="menu"
                          onClick={() => onOpenNote(note.id)}
                          onContextMenu={(event) => {
                            event.preventDefault()
                            setRecentNoteMenu({
                              noteId: note.id,
                              anchor: event.currentTarget,
                              point: { x: event.clientX, y: event.clientY }
                            })
                          }}
                          onKeyDown={(event) => {
                            if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                              event.preventDefault()
                              setRecentNoteMenu({ noteId: note.id, anchor: event.currentTarget })
                            }
                          }}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                              {note.isLocked && <Lock size={13} strokeWidth={2} className="shrink-0 text-accent" aria-hidden="true" />}
                              <span className="truncate text-callout font-semibold text-primary group-hover:text-accent transition-colors">
                                {title}
                              </span>
                            </div>
                            {(note.isLocked || showExcerpt) && <p className="mt-1 line-clamp-2 text-footnote leading-relaxed text-secondary">
                              {note.isLocked ? '内容已锁定' : excerpt}
                            </p>}
                          </div>

                          <div className="mv-home-note-card-footer">
                            <span className="min-w-0 truncate">
                              {note.tags[0] ? (
                                <TagPill tag={note.tags[0]} />
                              ) : folderName ? (
                                <span className="inline-flex items-center gap-1 text-caption text-tertiary">
                                  <FolderOpen size={11} strokeWidth={1.75} aria-hidden="true" />
                                  <span className="truncate">{folderName}</span>
                                </span>
                              ) : (
                                <span className="text-caption text-tertiary">笔记</span>
                              )}
                            </span>
                            <span className="shrink-0 whitespace-nowrap text-caption tabular-nums text-tertiary">
                              {formatRelativeTime(note.updatedAt)}
                            </span>
                          </div>
                        </button>
                      )
                    })}
                  </div>
                ) : (
                  <div className="mv-home-empty-card">
                    <div>
                      <p className="text-body font-medium text-primary">暂无最近笔记</p>
                      <p className="mt-0.5 text-footnote text-tertiary">新建笔记，或从模板快速开始</p>
                    </div>
                    <Button variant="primary" size="sm" icon={<Plus size={14} strokeWidth={2} />} onClick={() => onCreateNote()}>
                      写第一篇笔记
                    </Button>
                  </div>
                )}
              </section>

              {overviewOpen && <div className="mv-home-twin-grid" id="mv-home-overview">
                {/* Reminders Card */}
                <section className="mv-home-bento-card mv-spotlight-card" aria-label="定时提醒">
                  <div className="mv-home-card-head">
                    <h2 className="mv-home-panel-title">
                      <span className="mv-home-card-icon" aria-hidden="true">
                        <Bell size={14} strokeWidth={1.75} />
                      </span>
                      <span>定时提醒</span>
                      {data && <span className="mv-home-section-count">{reminders.length}</span>}
                    </h2>
                    <div className="flex shrink-0 items-center gap-1">
                      <IconButton size="xs" label="新建提醒" disabled={reminderSaving} onClick={() => setEditing('create')}>
                        <Plus size={14} strokeWidth={2} />
                      </IconButton>
                      <Button variant="link" onClick={onReminders}>
                        全部 <ArrowRight size={13} strokeWidth={1.75} aria-hidden="true" />
                      </Button>
                    </div>
                  </div>

                  <QuickReminderForm
                    nowMs={now.getTime()}
                    busy={reminderSaving}
                    draftRef={reminderDraftRef}
                    resetTick={reminderResetTick}
                    onSubmit={handleAddQuickReminder}
                  />

                  {!data?.overviewLoaded ? (
                    skeletonRows
                  ) : reminders.length > 0 ? (
                    <div className="divide-y divide-separator/60">
                      {reminders.slice(0, 5).map((item) => {
                        const overdue = Boolean(item.remindAt && item.remindAt <= now.getTime())
                        return (
                          <div key={item.id} className="flex min-h-10 items-center gap-2 py-1">
                            <Checkbox
                              aria-label={`完成提醒 ${item.title}`}
                              checked={false}
                              disabled={busyReminders.has(item.id)}
                              onChange={() => void completeReminder(item)}
                            />
                            <button
                              type="button"
                              data-composite-row
                              className="mv-keyboard-focus min-w-0 flex-1 rounded-md px-2 py-1 -mx-1 text-left hover:bg-subtle transition-colors"
                              onClick={() => setEditing(item)}
                            >
                              <span className="block truncate text-body font-medium text-primary">{item.title}</span>
                              <span className={`block text-caption tabular-nums ${overdue ? 'text-danger' : 'text-tertiary'}`}>
                                {item.remindAt ? formatFriendlyRemindTime(item.remindAt, now.getTime()) : '无具体时间'}
                              </span>
                            </button>
                            {overdue && (
                              <span className="shrink-0 rounded-full bg-danger-soft px-1.5 py-0.5 text-caption font-medium text-danger">
                                已到期
                              </span>
                            )}
                            <Button
                              size="xs"
                              variant="plain"
                              onClick={(event) => setSnooze({ reminder: item, anchor: event.currentTarget })}
                            >
                              稍后 <ChevronDown size={12} strokeWidth={1.75} aria-hidden="true" />
                            </Button>
                          </div>
                        )
                      })}
                    </div>
                  ) : (
                    <p className="mv-home-empty">暂无待处理提醒</p>
                  )}
                </section>

                {/* Cross-Note Tasks Card */}
                <section className="mv-home-bento-card mv-spotlight-card" aria-label="笔记待办">
                  <div className="mv-home-card-head">
                    <h2 className="mv-home-panel-title">
                      <span className="mv-home-card-icon" aria-hidden="true">
                        <ListTodo size={14} strokeWidth={1.75} />
                      </span>
                      <span>笔记待办</span>
                      {data && <span className="mv-home-section-count">{tasks.length > 12 ? '12+' : tasks.length}</span>}
                    </h2>
                    <Button variant="link" onClick={onTasks}>
                      全部待办 <ArrowRight size={13} strokeWidth={1.75} aria-hidden="true" />
                    </Button>
                  </div>

                  {!data?.overviewLoaded ? (
                    skeletonRows
                  ) : tasks.length > 0 ? (
                    <div className="divide-y divide-separator/60">
                      {tasks.slice(0, 6).map((task) => (
                        <div key={taskKey(task)} className="flex min-h-9 items-center gap-2.5 py-1">
                          <Checkbox
                            aria-label={`完成待办 ${task.text}`}
                            checked={false}
                            disabled={pendingTasks.has(taskKey(task))}
                            onChange={() => void completeTask(task)}
                          />
                          <span className="min-w-0 flex-1 truncate text-body text-primary">{task.text}</span>
                          <Button
                            variant="plain"
                            size="xs"
                            className="max-w-[40%] min-w-0 bg-subtle/70 text-secondary"
                            title={task.noteTitle}
                            onClick={() => onOpenNote(task.noteId)}
                          >
                            <span className="truncate">{task.noteTitle}</span>
                          </Button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="mv-home-empty">笔记待办已全部完成</p>
                  )}
                </section>
              </div>}
            </div>

            {/* RIGHT STUDIO RAIL: Daily Memos + Writing Pulse & Focus + Knowledge Index */}
            {overviewOpen && <aside className="mv-home-side-rail" aria-label="今日工具与统计">
              {/* Today's Memos */}
              <section className="mv-home-bento-card mv-spotlight-card" aria-label="今日闪念">
                <div className="mv-home-card-head">
                  <h2 className="mv-home-panel-title">
                    <span className="mv-home-card-icon" aria-hidden="true">
                      <CalendarDays size={14} strokeWidth={1.75} />
                    </span>
                    <span>今日闪念</span>
                    {data?.daily && data.daily.memos.length > 0 && (
                      <span className="mv-home-section-count">{data.daily.memos.length}</span>
                    )}
                  </h2>
                  <Button variant="link" onClick={onOpenDaily}>
                    打开日记 <ArrowRight size={13} strokeWidth={1.75} aria-hidden="true" />
                  </Button>
                </div>

                <QuickMemoForm onSubmit={handleAppendMemo} />

                {!data?.overviewLoaded ? (
                  skeletonRows
                ) : data.daily?.memos.length ? (
                  <div className="mv-home-memo-list">
                    {data.daily.memos.slice(0, 3).map((entry, index) => (
                      <div key={index} className="mv-home-memo-item">
                        <span className="mv-home-memo-time">{entry.time}</span>
                        <span className="min-w-0 line-clamp-2 break-words text-body text-primary leading-snug">
                          {entry.text}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mv-home-empty">今天还没有闪念</p>
                )}
              </section>

              {/* Writing Pulse + Embedded Focus Timer */}
              <section className="mv-home-bento-card mv-spotlight-card" aria-label="写作统计与专注">
                <div className="mv-home-card-head">
                  <h2 className="mv-home-panel-title">
                    <span className="mv-home-card-icon" aria-hidden="true">
                      <Activity size={14} strokeWidth={1.75} />
                    </span>
                    <span>写作统计与专注</span>
                  </h2>
                  <Button variant="link" onClick={onInsights}>
                    详细统计 <ArrowRight size={13} strokeWidth={1.75} aria-hidden="true" />
                  </Button>
                </div>

                {!data?.overviewLoaded ? (
                  skeletonRows
                ) : (
                  <>
                    <dl className="mv-home-metrics">
                      <div className="mv-home-metric-tile">
                        <dt>本周字数</dt>
                        <dd>{insights?.wordsThisWeek.toLocaleString() ?? '0'}</dd>
                      </div>
                      <div className="mv-home-metric-tile">
                        <dt>本周笔记</dt>
                        <dd>{insights?.notesThisWeek ?? 0}<small>篇</small></dd>
                      </div>
                      <div className="mv-home-metric-tile">
                        <dt>连续写作</dt>
                        <dd>{insights?.currentStreak ?? 0}<small>天</small></dd>
                      </div>
                    </dl>
                    <button
                      type="button"
                      data-composite-row
                      className="mv-home-heatmap-wrap mv-keyboard-focus"
                      onClick={onInsights}
                    >
                      <Heatmap days={insights?.heatmap ?? EMPTY_DAYS} />
                    </button>
                  </>
                )}

                <HomeFocusCard embedded />
              </section>

              {/* Compact Unified Knowledge Index (Folders + Popular Tags) */}
              {(rootFolders.length > 0 || popularTags.length > 0) && (
                <section className="mv-home-bento-card mv-spotlight-card mv-home-index-card" aria-label="知识库导航">
                  {rootFolders.length > 0 && (
                    <div className="mv-home-index-group">
                      <div className="mv-home-index-head">
                        <span className="mv-home-index-title">
                          <FolderOpen size={13} strokeWidth={1.75} className="text-accent" aria-hidden="true" />
                          文件夹
                        </span>
                        <Button variant="link" onClick={() => onNavigate({ type: 'tree' })}>
                          目录 <ArrowRight size={12} strokeWidth={1.75} aria-hidden="true" />
                        </Button>
                      </div>
                      <div className="mv-home-index-pills">
                        {rootFolders.map((folder) => (
                          <button
                            key={folder.id}
                            type="button"
                            data-composite-row
                            className="mv-home-index-chip mv-keyboard-focus"
                            aria-label={`打开文件夹 ${folder.name}`}
                            onClick={() => onNavigate({ type: 'folder', folderId: folder.id })}
                          >
                            <FolderOpen size={12} strokeWidth={1.75} className="shrink-0 text-accent" aria-hidden="true" />
                            <span className="truncate">{folder.name}</span>
                            <span className="shrink-0 text-caption tabular-nums text-tertiary">{folder.noteCount ?? 0}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {popularTags.length > 0 && (
                    <div className="mv-home-index-group">
                      <div className="mv-home-index-head">
                        <span className="mv-home-index-title">
                          <Tags size={13} strokeWidth={1.75} className="text-accent" aria-hidden="true" />
                          常用标签
                        </span>
                        <Button variant="link" onClick={onManageTags}>
                          管理 <ArrowRight size={12} strokeWidth={1.75} aria-hidden="true" />
                        </Button>
                      </div>
                      <div className="mv-home-index-pills">
                        {popularTags.map((tag) => (
                          <button
                            key={tag.id}
                            type="button"
                            data-composite-row
                            className="mv-home-index-chip is-tag mv-keyboard-focus"
                            aria-label={`筛选标签 ${tag.name}`}
                            onClick={() => onNavigate({ type: 'tag', tagId: tag.id })}
                          >
                            <span className="mv-tag-dot" style={{ background: resolveTagColor(tag) }} aria-hidden="true" />
                            <span className="truncate">{tag.name}</span>
                            <span className="shrink-0 text-caption tabular-nums text-tertiary">{tag.noteCount}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </section>
              )}
            </aside>}
          </div>
        </div>
      </div>

      <PortalMenu
        open={active && importMenuOpen}
        anchorEl={importMenuButton.current}
        align="right"
        widthClass="w-44"
        onClose={() => setImportMenuOpen(false)}
      >
        <MenuItem icon={<FileText size={15} />} label="导入文件…" onSelect={onImportFiles} />
        <MenuItem icon={<FolderInput size={15} />} label="导入文件夹…" onSelect={onImportFolder} />
        <MenuItem icon={<FileArchive size={15} />} label="导入 ZIP…" onSelect={onImportZip} />
      </PortalMenu>

      <PortalMenu
        open={Boolean(active && contextNote)}
        anchorEl={recentNoteMenu?.anchor}
        point={recentNoteMenu?.point}
        onClose={() => setRecentNoteMenu(null)}
      >
        {contextNote && recentNoteMenu && <NoteMenuItems {...getNoteMenu(contextNote, recentNoteMenu.anchor)} />}
      </PortalMenu>

      <PortalMenu open={!!snooze} anchorEl={snooze?.anchor} onClose={() => setSnooze(null)}>
        {[
          { label: '10 分钟', minutes: 10 },
          { label: '1 小时', minutes: 60 },
          { label: now.getHours() >= 20 ? '明晚 20:00' : '今晚 20:00', hour: 20, day: 0 },
          { label: '明天 9:00', hour: 9, day: 1 }
        ].map((option) => (
          <MenuItem
            key={option.label}
            label={option.label}
            onSelect={() => {
              if (!snooze) return
              const date = new Date()
              date.setDate(date.getDate() + (option.day ?? 0))
              date.setHours(option.hour ?? 0, 0, 0, 0)
              if (date.getTime() <= Date.now()) date.setDate(date.getDate() + 1)
              const minutes = option.minutes ?? Math.ceil((date.getTime() - Date.now()) / 60_000)
              void window.api.snoozeReminder(snooze.reminder.id, minutes).then(() => reload()).catch((error) => handleError('稍后提醒', error))
            }}
          />
        ))}
      </PortalMenu>

      <LazyPresence open={!!editing}>
        <Suspense fallback={null}>
          <ReminderEditorSheet
            open={!!editing}
            mode={editing && editing !== 'create' ? 'edit' : 'create'}
            editingItem={editing === 'create' ? null : editing}
            initialTitle={editing === 'create' ? reminderDraftRef.current : ''}
            onClose={() => setEditing(null)}
            onSave={async (payload) => {
              try {
                if (editing && editing !== 'create') {
                  await window.api.updateReminder(editing.id, { ...payload, noteId: payload.noteId ?? editing.noteId })
                } else {
                  await window.api.createReminder(payload)
                  setReminderResetTick((n) => n + 1)
                }
                setEditing(null)
                await reload()
              } catch (error) {
                handleError('保存提醒', error)
                throw error
              }
            }}
          />
        </Suspense>
      </LazyPresence>
    </main>
  )
})
