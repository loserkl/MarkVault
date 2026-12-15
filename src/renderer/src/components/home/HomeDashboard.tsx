import { FeatureBoundary } from '../../ui/FeatureBoundary'
/**
 * 首页工作台：顶部操作区 → 插件工作台置顶 → 最近编辑与今日提醒分栏 → 辅助操作与按需展开今日概览。
 * 作者：Xuesong Tang
 */
import { isPageGuidePreparing } from '../../ui/PageGuide'
import { lazy, memo, useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react'
import {
  Activity,
  ArrowRight,
  Bell,
  CalendarDays,
  Check,
  CheckSquare,
  ChevronDown,
  Clock,
  FileArchive,
  FileText,
  FolderInput,
  FolderOpen,
  LayoutTemplate,
  Link2,
  ListTodo,
  Lock,
  PanelLeftOpen,
  Pause,
  Pencil,
  PictureInPicture2,
  Pin,
  Play,
  Plus,
  Search,
  Sparkles,
  Tags,
  Trash2,
  Upload
} from 'lucide-react'
import type {
  DailySummary,
  Folder,
  HeatmapDay,
  InstalledPluginRecord,
  NoteSummary,
  NoteTaskItem,
  ReminderItem,
  Tag,
  VaultInsights
} from '@shared/types'
import { formatNaturalIntervalSummary, parseNaturalReminderInput } from '@shared/naturalTime'
import {
  DEFAULT_INTERVAL_DAYS,
  DEFAULT_INTERVAL_WINDOW_END,
  DEFAULT_INTERVAL_WINDOW_START
} from '@shared/reminderSchedule'
import { Button, Checkbox, IconButton, Kbd, LazyPresence, MenuItem, MenuSeparator, PortalMenu, Skeleton, useToast } from '../../ui'
import { BootSplashReady } from '../../utils/bootSplash'
import { shortcut } from '../../data/shortcuts'
import type { NavSelection } from '../../hooks/useVault'
import { CONTENT_ZOOM, usePref } from '../../utils/prefs'
import { formatRelativeTime } from '../../utils/format'
import { resolveTagColor } from '../../utils/tagColor'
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

function getTomorrowMidnightMs(ref: Date = new Date()): number {
  const next = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() + 1, 0, 0, 0, 0)
  return next.getTime()
}

function formatTodayReminderTime(remindAt: number | null, nowMs: number): { label: string; overdue: boolean } {
  if (!remindAt) return { label: '待办', overdue: false }
  const d = new Date(remindAt)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const overdue = remindAt <= nowMs
  const now = new Date(nowMs)
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  if (sameDay) {
    return { label: overdue ? `已逾期 ${hh}:${mm}` : `${hh}:${mm}`, overdue }
  }
  const md = `${d.getMonth() + 1}/${d.getDate()}`
  return { label: overdue ? `已逾期 ${md} ${hh}:${mm}` : `${md} ${hh}:${mm}`, overdue }
}

interface HomeData {
  daily: DailySummary | null
  todayReminders: ReminderItem[]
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
  const parsedNatural = useMemo(() => parseNaturalReminderInput(text, nowMs), [text, nowMs])
  const remindTime = parsedNatural.remindAt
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
          placeholder="添加提醒，如：明早9点开会"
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
        <p id="mv-home-reminder-time" className="mb-2 inline-flex items-center gap-1 rounded-md bg-accent-soft px-2 py-0.5 text-caption font-medium text-accent">
          <span>
            {parsedNatural.mode === 'interval'
              ? formatNaturalIntervalSummary(parsedNatural)
              : `将在 ${formatFriendlyRemindTime(remindTime, nowMs)} 提醒`}
          </span>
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
  const [homeZoom] = usePref('homeZoom')
  const [now, setNow] = useState(() => new Date())
  const [data, setData] = useState<HomeData | null>(null)
  const [notesTab, setNotesTab] = usePref('homeNotesTab')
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
  const [createMenuOpen, setCreateMenuOpen] = useState(false)
  const createMenuButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!active) {
      setImportMenuOpen(false)
      setCreateMenuOpen(false)
      setReminderMenu(null)
    }
  }, [active])
  const [reminderSaving, setReminderSaving] = useState(false)
  const reminderDraftRef = useRef('')
  const [reminderResetTick, setReminderResetTick] = useState(0)
  const savingReminder = useRef(false)
  const [editing, setEditing] = useState<ReminderItem | 'create' | null>(null)
  const [snooze, setSnooze] = useState<{ reminder: ReminderItem; anchor: HTMLButtonElement } | null>(null)
  const [reminderMenu, setReminderMenu] = useState<{
    reminder: ReminderItem
    anchor: HTMLElement
    point?: { x: number; y: number }
  } | null>(null)
  const [reminderSelectMode, setReminderSelectMode] = useState(false)
  const [selectedReminderIds, setSelectedReminderIds] = useState<Set<string>>(() => new Set())
  const lastSelectedReminderIdRef = useRef<string | null>(null)
  const [batchReminderBusy, setBatchReminderBusy] = useState(false)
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
      let todayReminders = dataRef.current?.todayReminders ?? []
      if (!overviewOnly || !dataRef.current) {
        const tomorrowMidnight = getTomorrowMidnightMs()
        ;[recent, pinned, todayReminders] = await Promise.all([
          window.api.listNotes({ sortBy: 'updated_at', sortDir: 'desc', prioritizePinned: false, limit: 4 }),
          window.api.listNotes({ pinnedOnly: true, limit: 4 }),
          window.api.listReminders({
            includeDone: false,
            dueBefore: tomorrowMidnight,
            includeUnscheduled: true,
            excludePaused: true,
            limit: 5
          })
        ])
        if (request !== sequence.current) return
        hasLoadedBaseRef.current = true
        setData((current) => ({
          recent,
          pinned,
          todayReminders,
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
        setData({ daily, todayReminders, reminders, tasks, insights, recent, pinned, overviewLoaded: true })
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
    const stopReminders = window.api.onRemindersChanged(onChanged)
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
        schedule(false, false)
      }
      if (overviewOpen) {
        clock = window.setTimeout(tick, 30_000)
      } else {
        const nextMinute = 60_000 - (current.getSeconds() * 1000 + current.getMilliseconds())
        clock = window.setTimeout(tick, Math.max(5_000, nextMinute))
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
      stopReminders()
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
      if (parsed.mode === 'interval' && parsed.intervalMinutes) {
        const prefs = await window.api.getNotificationPrefs().catch(() => null)
        const useExplicitWindow = parsed.windowStartMin !== undefined && parsed.windowEndMin !== undefined
        const explicitStartNoWindow = Boolean(parsed.startLabel) && !useExplicitWindow
        await window.api.createReminder({
          title: parsed.cleanTitle,
          mode: 'interval',
          remindAt: parsed.remindAt,
          anchorAt: parsed.anchorAt ?? parsed.remindAt,
          intervalMinutes: parsed.intervalMinutes,
          intervalDays: parsed.intervalDays ?? prefs?.defaultIntervalDays ?? DEFAULT_INTERVAL_DAYS,
          windowStartMin: useExplicitWindow
            ? parsed.windowStartMin ?? null
            : explicitStartNoWindow
              ? null
              : prefs?.defaultIntervalWindowStart !== undefined
                ? prefs.defaultIntervalWindowStart
                : DEFAULT_INTERVAL_WINDOW_START,
          windowEndMin: useExplicitWindow
            ? parsed.windowEndMin ?? null
            : explicitStartNoWindow
              ? null
              : prefs?.defaultIntervalWindowEnd !== undefined
                ? prefs.defaultIntervalWindowEnd
                : DEFAULT_INTERVAL_WINDOW_END
        })
      } else {
        await window.api.createReminder({
          title: parsed.cleanTitle,
          mode: parsed.remindAt ? 'scheduled' : 'todo',
          remindAt: parsed.remindAt,
          repeatRule: parsed.repeatRule
        })
      }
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

  const deleteReminder = async (item: ReminderItem) => {
    if (pendingReminders.current.has(item.id)) return
    pendingReminders.current.add(item.id)
    setBusyReminders(new Set(pendingReminders.current))
    try {
      if (!(await window.api.deleteReminder(item.id))) return
      await reload()
      toast({
        kind: 'info',
        message: '已删除待办',
        action: {
          label: '撤销',
          onClick: () => {
            void window.api
              .restoreReminder(item.id)
              .then(() => reload())
              .catch((error) => handleError('恢复待办', error))
          }
        }
      })
    } catch (error) {
      handleError('删除待办', error)
    } finally {
      pendingReminders.current.delete(item.id)
      setBusyReminders(new Set(pendingReminders.current))
    }
  }

  const togglePauseReminder = async (item: ReminderItem) => {
    if (pendingReminders.current.has(item.id)) return
    pendingReminders.current.add(item.id)
    setBusyReminders(new Set(pendingReminders.current))
    try {
      await window.api.setReminderPaused(item.id, !item.isPaused)
      await reload()
      toast({ kind: 'info', message: item.isPaused ? '已恢复间隔提醒' : '已暂停间隔提醒' })
    } catch (error) {
      handleError(item.isPaused ? '恢复提醒' : '暂停提醒', error)
    } finally {
      pendingReminders.current.delete(item.id)
      setBusyReminders(new Set(pendingReminders.current))
    }
  }

  const snoozeReminderMinutes = async (item: ReminderItem, minutes: number) => {
    if (pendingReminders.current.has(item.id)) return
    pendingReminders.current.add(item.id)
    setBusyReminders(new Set(pendingReminders.current))
    try {
      await window.api.snoozeReminder(item.id, minutes)
      await reload()
      toast({ kind: 'success', message: `已延后 ${minutes >= 60 ? `${minutes / 60} 小时` : `${minutes} 分钟`}提醒` })
    } catch (error) {
      handleError('稍后提醒', error)
    } finally {
      pendingReminders.current.delete(item.id)
      setBusyReminders(new Set(pendingReminders.current))
    }
  }

  const exitReminderSelectMode = useCallback(() => {
    setReminderSelectMode(false)
    setSelectedReminderIds(new Set())
    lastSelectedReminderIdRef.current = null
  }, [])

  const enterReminderSelectWith = useCallback((id?: string) => {
    setReminderSelectMode(true)
    if (id) {
      setSelectedReminderIds(new Set([id]))
      lastSelectedReminderIdRef.current = id
    } else {
      setSelectedReminderIds(new Set())
      lastSelectedReminderIdRef.current = null
    }
  }, [])

  const todayRemindersList = data?.todayReminders ?? []
  const allVisibleHomeReminders = useMemo(() => {
    const map = new Map<string, ReminderItem>()
    for (const r of todayRemindersList) map.set(r.id, r)
    if (overviewOpen && data?.reminders) {
      for (const r of data.reminders.slice(0, 5)) map.set(r.id, r)
    }
    return [...map.values()]
  }, [data?.reminders, overviewOpen, todayRemindersList])

  useEffect(() => {
    if (!reminderSelectMode) return
    const valid = new Set(allVisibleHomeReminders.map((r) => r.id))
    setSelectedReminderIds((prev) => {
      let changed = false
      const next = new Set<string>()
      for (const id of prev) {
        if (valid.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : prev
    })
  }, [allVisibleHomeReminders, reminderSelectMode])

  useEffect(() => {
    if (!reminderSelectMode || !active) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        exitReminderSelectMode()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [active, exitReminderSelectMode, reminderSelectMode])

  const toggleSelectHomeReminder = useCallback(
    (item: ReminderItem, list: readonly ReminderItem[], shiftKey: boolean) => {
      setReminderSelectMode(true)
      setSelectedReminderIds((prev) => {
        const next = new Set(prev)
        if (shiftKey && lastSelectedReminderIdRef.current) {
          const fromIdx = list.findIndex((r) => r.id === lastSelectedReminderIdRef.current)
          const toIdx = list.findIndex((r) => r.id === item.id)
          if (fromIdx >= 0 && toIdx >= 0) {
            const [lo, hi] = fromIdx < toIdx ? [fromIdx, toIdx] : [toIdx, fromIdx]
            for (let i = lo; i <= hi; i++) next.add(list[i].id)
            return next
          }
        }
        if (next.has(item.id)) next.delete(item.id)
        else next.add(item.id)
        return next
      })
      lastSelectedReminderIdRef.current = item.id
    },
    []
  )

  const handleBatchDeleteHomeReminders = async () => {
    if (batchReminderBusy || selectedReminderIds.size === 0) return
    const ids = [...selectedReminderIds]
    setBatchReminderBusy(true)
    try {
      const deletedIds: string[] = []
      for (const id of ids) {
        if (await window.api.deleteReminder(id)) deletedIds.push(id)
      }
      exitReminderSelectMode()
      await reload()
      if (deletedIds.length > 0) {
        toast({
          kind: 'info',
          message: `已删除 ${deletedIds.length} 条待办`,
          action: {
            label: '撤销',
            onClick: () => {
              void (async () => {
                for (const id of deletedIds) await window.api.restoreReminder(id)
                await reload()
              })().catch((error) => handleError('恢复待办', error))
            }
          }
        })
      }
    } catch (error) {
      handleError('批量删除待办', error)
    } finally {
      setBatchReminderBusy(false)
    }
  }

  const handleBatchCompleteHomeReminders = async () => {
    if (batchReminderBusy || selectedReminderIds.size === 0) return
    const ids = [...selectedReminderIds]
    setBatchReminderBusy(true)
    try {
      for (const id of ids) {
        await window.api.toggleReminderDone(id, true)
      }
      exitReminderSelectMode()
      await reload()
      toast({ kind: 'success', message: `已完成 ${ids.length} 条待办` })
    } catch (error) {
      handleError('批量完成待办', error)
    } finally {
      setBatchReminderBusy(false)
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

  const todayReminders = useMemo(() => {
    const nowMs = now.getTime()
    return [...(data?.todayReminders ?? [])]
      .filter((item) => !item.isDone)
      .sort((a, b) => {
        const aOver = a.remindAt !== null && a.remindAt <= nowMs ? 0 : a.remindAt !== null ? 1 : 2
        const bOver = b.remindAt !== null && b.remindAt <= nowMs ? 0 : b.remindAt !== null ? 1 : 2
        if (aOver !== bOver) return aOver - bOver
        if (a.remindAt !== null && b.remindAt !== null) return a.remindAt - b.remindAt
        return b.createdAt - a.createdAt
      })
      .slice(0, 5)
  }, [data?.todayReminders, now])

  const reminders = useMemo(
    () => (data?.reminders ?? []).filter((item) => !item.isDone).sort((a, b) => (a.remindAt ?? Infinity) - (b.remindAt ?? Infinity)),
    [data?.reminders]
  )
  const tasks = useMemo(
    () => (data?.tasks ?? []).filter((item) => !item.checked).sort((a, b) => b.updatedAt - a.updatedAt),
    [data?.tasks]
  )
  const recent = data?.recent ?? []
  const pinned = data?.pinned ?? []
  const displayedNotes = notesTab === 'pinned' && pinned.length > 0 ? pinned : recent
  const contextNote = recentNoteMenu ? displayedNotes.find((note) => note.id === recentNoteMenu.noteId) : undefined
  useEffect(() => {
    if (recentNoteMenu && (!active || !contextNote)) setRecentNoteMenu(null)
  }, [active, contextNote, recentNoteMenu])
  useEffect(() => {
    if (notesTab === 'pinned' && pinned.length === 0) setNotesTab('recent')
  }, [notesTab, pinned.length])

  const insights = data?.insights
  const rootFolders = useMemo(() => folders.filter((folder) => folder.parentId === null).slice(0, 6), [folders])
  const popularTags = useMemo(
    () =>
      tags
        .filter((tag) => (tag.noteCount ?? 0) > 0)
        .sort((left, right) => (right.noteCount ?? 0) - (left.noteCount ?? 0))
        .slice(0, 8),
    [tags]
  )

  const shortDateLabel = useMemo(() => {
    const m = now.getMonth() + 1
    const d = now.getDate()
    const weekday = now.toLocaleDateString('zh-CN', { weekday: 'short' })
    return `${m} 月 ${d} 日 ${weekday}`
  }, [now])

  const skeletonRows = (
    <div className="space-y-2.5 py-2">
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-5" />
      ))}
    </div>
  )

  return (
    <main className="mv-home flex h-full min-w-0 flex-1 flex-col" aria-label="首页" data-page-guide-surface>
      <BootSplashReady ready={active && !pluginsLoading && (Boolean(data) || failed)} isPreparing={isPageGuidePreparing} />
      <div
        ref={topBarRef}
        className={`mv-tabs mv-home-topbar titlebar-drag flex shrink-0 items-center gap-1.5 px-3 text-footnote text-secondary ${!listVisible && isMac ? 'mv-tabs-mac-collapsed' : ''}`}
      >
        {!listVisible && (
          <div className="flex items-center gap-1 titlebar-no-drag shrink-0">
            <IconButton size="sm" label="展开侧边栏" shortcut={shortcut('list')} onClick={onToggleList}>
              <PanelLeftOpen className="w-4 h-4" strokeWidth={1.75} />
            </IconButton>
          </div>
        )}
        <div className="titlebar-no-drag ml-auto flex min-w-0 items-center gap-1.5">
          <IconButton label="AI 写作助手" shortcut={shortcut('ai')} onClick={onOpenAi}>
            <Sparkles className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
          {statusControls}
          <ContentZoomControls label="首页内容缩放" preference="homeZoom" />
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
          {/* 1. Top Action Bar: Workbench title + subtle date | Global Search | Single Primary CTA */}
          <header className="mv-home-header">
            <div className="mv-home-title-group">
              <h1 className="mv-home-title">工作台</h1>
              <span className="mv-home-date-inline">
                {shortDateLabel}
                {nickname.trim() ? ` · ${nickname.trim()}` : ''}
              </span>
            </div>

            <button
              type="button"
              data-composite-row
              className="mv-home-search-pill mv-keyboard-focus"
              onClick={onSearch}
            >
              <Search size={14} strokeWidth={1.75} className="shrink-0 text-tertiary" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-footnote text-tertiary">
                搜索笔记或命令
              </span>
              <Kbd keys={shortcut('search')} isMac={isMac} />
            </button>

            <div className="mv-home-header-right">
              <div className="mv-home-create-split">
                <Button
                  variant="primary"
                  size="md"
                  className="mv-home-create-main"
                  icon={<Plus size={15} strokeWidth={1.75} />}
                  onClick={() => onCreateNote()}
                >
                  新建笔记
                </Button>
                <Button
                  ref={createMenuButton}
                  variant="primary"
                  size="md"
                  className="mv-home-create-more"
                  aria-label="更多新建方式"
                  aria-haspopup="menu"
                  aria-expanded={active && createMenuOpen}
                  onClick={() => setCreateMenuOpen((open) => !open)}
                >
                  <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
                </Button>
              </div>
            </div>
          </header>

          {/* 2. First Content Zone: Plugin Workbench on Top */}
          {onOpenPlugin && onOpenPluginCenter && (
            <HomePluginBoard
              plugins={plugins}
              loading={pluginsLoading}
              active={active}
              pluginActions={pluginActions}
              onOpenPlugin={onOpenPlugin}
              onOpenPluginCenter={onOpenPluginCenter}
              onOpenGuide={onOpenGuide}
              onOpenShortcuts={onOpenShortcuts}
            />
          )}

          {failed && (
            <div role="alert" className="mt-4 flex items-center justify-between gap-2 rounded-lg bg-danger-soft px-3.5 py-2.5 text-body text-danger">
              <span>首页数据加载失败</span>
              <Button size="sm" onClick={() => void reload()}>重试</Button>
            </div>
          )}

          {/* 3. Lower Two-Column Split: 58% Recent Notes | 42% Today Reminders */}
          <div className="mv-home-lower-split">
            <section className="mv-home-column" aria-label="最近编辑">
              <div className="mv-home-section-head">
                <div className="flex items-center gap-2 min-w-0">
                  <h2 className="mv-home-section-title">最近编辑</h2>
                  {pinned.length > 0 && (
                    <div className="mv-home-mini-tabs" role="tablist" aria-label="笔记视图">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={notesTab === 'recent'}
                        className="mv-home-mini-tab mv-keyboard-focus"
                        onClick={() => setNotesTab('recent')}
                      >
                        最近
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={notesTab === 'pinned'}
                        className="mv-home-mini-tab mv-keyboard-focus"
                        onClick={() => setNotesTab('pinned')}
                      >
                        置顶 ({pinned.length})
                      </button>
                    </div>
                  )}
                </div>
                <Button variant="link" size="sm" className="h-7 px-1.5 -mr-1.5 gap-1" onClick={() => onNavigate({ type: 'all' })}>
                  全部笔记 <ArrowRight size={13} strokeWidth={1.75} aria-hidden="true" />
                </Button>
              </div>

              {!data && loading ? (
                skeletonRows
              ) : displayedNotes.length > 0 ? (
                <div className="mv-home-flat-list">
                  {displayedNotes.map((note) => {
                    const title = note.title || '无标题笔记'
                    return (
                      <button
                        key={note.id}
                        type="button"
                        data-composite-row
                        className="mv-home-list-row mv-keyboard-focus group"
                        title={`${title}（右键更多操作）`}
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
                        {note.isLocked ? (
                          <Lock size={15} strokeWidth={1.75} className="shrink-0 text-accent" aria-hidden="true" />
                        ) : note.isPinned && notesTab === 'pinned' ? (
                          <Pin size={15} strokeWidth={1.75} className="shrink-0 text-accent" aria-hidden="true" />
                        ) : (
                          <FileText size={15} strokeWidth={1.75} className="shrink-0 text-tertiary" aria-hidden="true" />
                        )}
                        <span className="mv-home-row-title">{title}</span>
                        <span className="mv-home-row-time">{formatRelativeTime(note.updatedAt)}</span>
                      </button>
                    )
                  })}
                </div>
              ) : (
                <div className="mv-home-inline-empty">
                  <span className="text-footnote text-tertiary">暂无笔记</span>
                  <Button variant="link" size="sm" className="h-7 px-1.5 -ml-1.5 gap-1" onClick={() => onCreateNote()}>
                    新建一篇
                  </Button>
                </div>
              )}
            </section>

            <section className="mv-home-column" aria-label="今日待办与提醒">
              <div className="mv-home-section-head">
                <h2 className="mv-home-section-title">待办与提醒</h2>
                <Button
                  variant="link"
                  size="sm"
                  className="h-7 px-1.5 -mr-1.5 gap-1"
                  icon={<Plus size={13} strokeWidth={1.75} />}
                  disabled={reminderSaving}
                  onClick={() => setEditing('create')}
                >
                  新建提醒
                </Button>
              </div>

              {!data && loading ? (
                skeletonRows
              ) : todayReminders.length > 0 ? (
                <div className="mv-home-flat-list">
                  {todayReminders.map((item) => {
                    const { label, overdue } = formatTodayReminderTime(item.remindAt, now.getTime())
                    const isSelected = reminderSelectMode && selectedReminderIds.has(item.id)
                    return (
                      <div
                        key={item.id}
                        data-reminder-id={item.id}
                        onContextMenu={(event) => {
                          event.preventDefault()
                          setReminderMenu({
                            reminder: item,
                            anchor: event.currentTarget,
                            point: { x: event.clientX, y: event.clientY }
                          })
                        }}
                        onClick={(event) => {
                          if (reminderSelectMode || event.metaKey || event.ctrlKey || event.shiftKey) {
                            event.preventDefault()
                            toggleSelectHomeReminder(item, todayReminders, event.shiftKey)
                          }
                        }}
                        className={`group mv-home-reminder-row ${reminderSelectMode ? 'is-selecting' : ''} ${
                          isSelected ? 'is-selected' : ''
                        }`}
                      >
                        <div onClick={(event) => { if (reminderSelectMode) event.stopPropagation() }}>
                          <Checkbox
                            aria-label={
                              reminderSelectMode
                                ? `${isSelected ? '取消选择' : '选择'}提醒 ${item.title}`
                                : `完成提醒 ${item.title}`
                            }
                            checked={reminderSelectMode ? isSelected : false}
                            disabled={busyReminders.has(item.id) || batchReminderBusy}
                            onChange={() => {
                              if (reminderSelectMode) toggleSelectHomeReminder(item, todayReminders, false)
                              else void completeReminder(item)
                            }}
                          />
                        </div>
                        {reminderSelectMode ? (
                          <div className="mv-home-reminder-trigger" title={item.title}>
                            <span className="mv-home-row-title">{item.title}</span>
                            <span className={`mv-home-row-time ${overdue ? 'text-danger font-medium' : ''}`}>
                              {label}
                            </span>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              data-composite-row
                              className="mv-home-reminder-trigger mv-keyboard-focus"
                              title={`${item.title}（右键更多操作）`}
                              onClick={(event) => {
                                if (event.metaKey || event.ctrlKey || event.shiftKey) return
                                setEditing(item)
                              }}
                            >
                              <span className="mv-home-row-title">{item.title}</span>
                              <span className={`mv-home-row-time ${overdue ? 'text-danger font-medium' : ''}`}>
                                {label}
                              </span>
                            </button>
                            <IconButton
                              size="xs"
                              danger
                              label={`删除提醒 ${item.title}`}
                              disabled={busyReminders.has(item.id)}
                              className="shrink-0 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity"
                              onClick={(event) => {
                                event.stopPropagation()
                                void deleteReminder(item)
                              }}
                            >
                              <Trash2 size={13} strokeWidth={1.75} />
                            </IconButton>
                          </>
                        )}
                      </div>
                    )
                  })}
                </div>
              ) : (
                <div className="mv-home-inline-empty">
                  <span className="text-footnote text-tertiary">暂无待办或提醒</span>
                </div>
              )}

              <div className="mv-home-widget-bar">
                {reminderSelectMode ? (
                  <>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Button
                        variant="plain"
                        size="xs"
                        onClick={() => {
                          const allSelected =
                            todayReminders.length > 0 &&
                            todayReminders.every((r) => selectedReminderIds.has(r.id))
                          setSelectedReminderIds(
                            allSelected ? new Set() : new Set(todayReminders.map((r) => r.id))
                          )
                        }}
                      >
                        {todayReminders.length > 0 &&
                        todayReminders.every((r) => selectedReminderIds.has(r.id))
                          ? '全不选'
                          : '全选'}
                      </Button>
                      <span className="text-caption text-secondary tabular-nums">
                        已选 {selectedReminderIds.size}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button variant="plain" size="xs" disabled={batchReminderBusy} onClick={exitReminderSelectMode}>
                        取消
                      </Button>
                      <Button
                        variant="secondary"
                        size="xs"
                        disabled={batchReminderBusy || selectedReminderIds.size === 0}
                        onClick={() => void handleBatchCompleteHomeReminders()}
                      >
                        完成
                      </Button>
                      <Button
                        variant="danger"
                        size="xs"
                        loading={batchReminderBusy}
                        disabled={selectedReminderIds.size === 0}
                        icon={<Trash2 size={12} strokeWidth={1.75} />}
                        onClick={() => void handleBatchDeleteHomeReminders()}
                      >
                        删除{selectedReminderIds.size > 0 ? ` (${selectedReminderIds.size})` : ''}
                      </Button>
                    </div>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      data-composite-row
                      className="mv-home-widget-link mv-keyboard-focus"
                      onClick={onToggleWidget}
                    >
                      <PictureInPicture2 size={15} strokeWidth={1.75} className="text-secondary shrink-0" aria-hidden="true" />
                      <span>桌面小工具</span>
                    </button>
                    <div className="flex items-center gap-1">
                      {todayReminders.length >= 2 && (
                        <Button variant="plain" size="xs" onClick={() => enterReminderSelectWith()}>
                          多选
                        </Button>
                      )}
                      <Button variant="plain" size="xs" onClick={onReminders}>
                        全部提醒
                      </Button>
                    </div>
                  </>
                )}
              </div>
            </section>
          </div>

          {/* 4. Bottom Utility Bar + On-Demand Overview Toggle */}
          <footer className="mv-home-footer-bar" aria-label="快捷入口">
            <div className="mv-home-footer-left">
              <Button
                variant="plain"
                size="sm"
                icon={<CalendarDays size={15} strokeWidth={1.75} />}
                onClick={onOpenDaily}
              >
                今日日记
              </Button>
              <Button
                variant="plain"
                size="sm"
                icon={<LayoutTemplate size={15} strokeWidth={1.75} />}
                onClick={onOpenTemplates}
              >
                模板
              </Button>
              <Button
                ref={importMenuButton}
                variant="plain"
                size="sm"
                aria-haspopup="menu"
                aria-expanded={active && importMenuOpen}
                icon={<Upload size={15} strokeWidth={1.75} />}
                onClick={() => setImportMenuOpen((open) => !open)}
              >
                导入
                <ChevronDown size={13} strokeWidth={1.75} aria-hidden="true" />
              </Button>
            </div>

            <Button
              size="sm"
              variant={overviewOpen ? 'secondary' : 'plain'}
              data-guide-target="home-overview"
              aria-expanded={overviewOpen}
              aria-controls={overviewOpen ? 'mv-home-overview' : undefined}
              onClick={() =>
                setOverviewOpen((value) => {
                  const next = !value
                  if (next) {
                    requestAnimationFrame(() => {
                      document
                        .getElementById('mv-home-overview')
                        ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                    })
                  }
                  return next
                })
              }
            >
              今日概览
              <ChevronDown
                size={13}
                strokeWidth={1.75}
                className={`transition-transform duration-[var(--mv-dur-fast)] ${overviewOpen ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </Button>
          </footer>

          {/* 5. On-Demand Overview (Loaded & Rendered ONLY when Expanded) */}
          {overviewOpen && (
            <div className="mv-home-studio" id="mv-home-overview">
              {/* Row 1: Three compact, equal-height quick-action cards */}
              <div className="mv-home-overview-top">
                {/* All Reminders Quick Panel */}
                <section className="mv-home-bento-card" aria-label="全部提醒">
                  <div className="mv-home-card-head">
                    <h2 className="mv-home-panel-title">
                      <Bell size={15} strokeWidth={1.75} className="text-secondary" aria-hidden="true" />
                      <span>提醒管理</span>
                      {data?.overviewLoaded && <span className="mv-home-section-count">{reminders.length}</span>}
                    </h2>
                    <div className="flex shrink-0 items-center gap-1">
                      <IconButton size="xs" label="新建提醒" disabled={reminderSaving} onClick={() => setEditing('create')}>
                        <Plus size={14} strokeWidth={1.75} />
                      </IconButton>
                      <Button variant="link" size="sm" className="h-7 px-1.5 -mr-1.5 gap-1" onClick={onReminders}>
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
                      {reminders.slice(0, 4).map((item) => {
                        const overdue = Boolean(item.remindAt && item.remindAt <= now.getTime())
                        const isSelected = reminderSelectMode && selectedReminderIds.has(item.id)
                        return (
                          <div
                            key={item.id}
                            onContextMenu={(event) => {
                              event.preventDefault()
                              setReminderMenu({
                                reminder: item,
                                anchor: event.currentTarget,
                                point: { x: event.clientX, y: event.clientY }
                              })
                            }}
                            onClick={(event) => {
                              if (reminderSelectMode || event.metaKey || event.ctrlKey || event.shiftKey) {
                                event.preventDefault()
                                toggleSelectHomeReminder(item, reminders.slice(0, 4), event.shiftKey)
                              }
                            }}
                            className={`group flex min-h-10 items-center gap-2 py-1 px-1 -mx-1 rounded-md transition-colors ${
                              reminderSelectMode ? 'cursor-pointer select-none' : ''
                            } ${isSelected ? 'bg-accent-soft/50' : ''}`}
                          >
                            <div onClick={(event) => { if (reminderSelectMode) event.stopPropagation() }}>
                              <Checkbox
                                aria-label={
                                  reminderSelectMode
                                    ? `${isSelected ? '取消选择' : '选择'}提醒 ${item.title}`
                                    : `完成提醒 ${item.title}`
                                }
                                checked={reminderSelectMode ? isSelected : false}
                                disabled={busyReminders.has(item.id) || batchReminderBusy}
                                onChange={() => {
                                  if (reminderSelectMode) toggleSelectHomeReminder(item, reminders.slice(0, 4), false)
                                  else void completeReminder(item)
                                }}
                              />
                            </div>
                            {reminderSelectMode ? (
                              <div className="min-w-0 flex-1 px-1 py-1 text-left">
                                <span className="block truncate text-body font-medium text-primary">{item.title}</span>
                                <span className={`block text-caption tabular-nums ${overdue ? 'text-danger' : 'text-tertiary'}`}>
                                  {item.remindAt ? formatFriendlyRemindTime(item.remindAt, now.getTime()) : '仅待办'}
                                </span>
                              </div>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  data-composite-row
                                  title={`${item.title}（右键更多操作）`}
                                  className="mv-keyboard-focus min-w-0 flex-1 rounded-md px-2 py-1 -mx-1 text-left hover:bg-subtle transition-colors"
                                  onClick={(event) => {
                                    if (event.metaKey || event.ctrlKey || event.shiftKey) return
                                    setEditing(item)
                                  }}
                                >
                                  <span className="block truncate text-body font-medium text-primary">{item.title}</span>
                                  <span className={`block text-caption tabular-nums ${overdue ? 'text-danger' : 'text-tertiary'}`}>
                                    {item.remindAt ? formatFriendlyRemindTime(item.remindAt, now.getTime()) : '仅待办'}
                                  </span>
                                </button>
                                <Button
                                  size="xs"
                                  variant="plain"
                                  onClick={(event) => setSnooze({ reminder: item, anchor: event.currentTarget })}
                                >
                                  稍后 <ChevronDown size={12} strokeWidth={1.75} aria-hidden="true" />
                                </Button>
                                <IconButton
                                  size="xs"
                                  danger
                                  label={`删除提醒 ${item.title}`}
                                  disabled={busyReminders.has(item.id)}
                                  className="shrink-0 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity"
                                  onClick={(event) => {
                                    event.stopPropagation()
                                    void deleteReminder(item)
                                  }}
                                >
                                  <Trash2 size={13} strokeWidth={1.75} />
                                </IconButton>
                              </>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  ) : (
                    <p className="mv-home-empty">暂无待处理提醒</p>
                  )}
                </section>

                {/* Cross-Note Tasks */}
                <section className="mv-home-bento-card" aria-label="笔记待办">
                  <div className="mv-home-card-head">
                    <h2 className="mv-home-panel-title">
                      <ListTodo size={15} strokeWidth={1.75} className="text-secondary" aria-hidden="true" />
                      <span>笔记待办</span>
                      {data?.overviewLoaded && (
                        <span className="mv-home-section-count">{tasks.length > 12 ? '12+' : tasks.length}</span>
                      )}
                    </h2>
                    <Button variant="link" size="sm" className="h-7 px-1.5 -mr-1.5 gap-1" onClick={onTasks}>
                      全部待办 <ArrowRight size={13} strokeWidth={1.75} aria-hidden="true" />
                    </Button>
                  </div>

                  {!data?.overviewLoaded ? (
                    skeletonRows
                  ) : tasks.length > 0 ? (
                    <div className="divide-y divide-separator/60">
                      {tasks.slice(0, 4).map((task) => (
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

                {/* Today's Memos */}
                <section className="mv-home-bento-card" aria-label="今日闪念">
                  <div className="mv-home-card-head">
                    <h2 className="mv-home-panel-title">
                      <CalendarDays size={15} strokeWidth={1.75} className="text-secondary" aria-hidden="true" />
                      <span>今日闪念</span>
                      {data?.daily && data.daily.memos.length > 0 && (
                        <span className="mv-home-section-count">{data.daily.memos.length}</span>
                      )}
                    </h2>
                    <Button variant="link" size="sm" className="h-7 px-1.5 -mr-1.5 gap-1" onClick={onOpenDaily}>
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
              </div>

              {/* Row 2: Horizontal Writing Stats + Focus paired beside Vault Folders & Tags */}
              <div className="mv-home-overview-bottom">
                {/* Writing Stats + Heatmap + Focus */}
                <section className="mv-home-bento-card mv-home-stats-card" aria-label="写作统计与专注">
                  <div className="mv-home-card-head">
                    <h2 className="mv-home-panel-title">
                      <Activity size={15} strokeWidth={1.75} className="text-secondary" aria-hidden="true" />
                      <span>写作统计与专注</span>
                    </h2>
                    <Button variant="link" size="sm" className="h-7 px-1.5 -mr-1.5 gap-1" onClick={onInsights}>
                      详细统计 <ArrowRight size={13} strokeWidth={1.75} aria-hidden="true" />
                    </Button>
                  </div>

                  <div className="mv-home-stats-body">
                    <div className="mv-home-stats-left">
                      {!data?.overviewLoaded ? (
                        skeletonRows
                      ) : (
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
                      )}
                      <HomeFocusCard embedded />
                    </div>

                    {data?.overviewLoaded && (
                      <button
                        type="button"
                        data-composite-row
                        className="mv-home-heatmap-wrap mv-keyboard-focus"
                        onClick={onInsights}
                      >
                        <Heatmap days={insights?.heatmap ?? EMPTY_DAYS} />
                      </button>
                    )}
                  </div>
                </section>

                {(rootFolders.length > 0 || popularTags.length > 0) && (
                  <section className="mv-home-bento-card mv-home-index-card" aria-label="知识库导航">
                    {rootFolders.length > 0 && (
                      <div className="mv-home-index-group">
                        <div className="mv-home-index-head">
                          <span className="mv-home-index-title">
                            <FolderOpen size={13} strokeWidth={1.75} className="text-secondary" aria-hidden="true" />
                            文件夹
                          </span>
                          <Button variant="link" size="xs" className="h-7 px-1.5 -mr-1.5 gap-1" onClick={() => onNavigate({ type: 'tree' })}>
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
                              <FolderOpen size={12} strokeWidth={1.75} className="shrink-0 text-secondary" aria-hidden="true" />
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
                            <Tags size={13} strokeWidth={1.75} className="text-secondary" aria-hidden="true" />
                            常用标签
                          </span>
                          <Button variant="link" size="xs" className="h-7 px-1.5 -mr-1.5 gap-1" onClick={onManageTags}>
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
              </div>
            </div>
          )}
        </div>
      </div>

      <PortalMenu
        open={active && createMenuOpen}
        anchorEl={createMenuButton.current}
        align="right"
        widthClass="w-44"
        onClose={() => setCreateMenuOpen(false)}
      >
        <MenuItem icon={<Plus size={15} strokeWidth={1.75} />} label="空白笔记" onSelect={() => onCreateNote()} />
        <MenuItem icon={<LayoutTemplate size={15} strokeWidth={1.75} />} label="从模板新建" onSelect={onOpenTemplates} />
        <MenuItem icon={<CalendarDays size={15} strokeWidth={1.75} />} label="今日日记" onSelect={onOpenDaily} />
      </PortalMenu>

      <PortalMenu
        open={active && importMenuOpen}
        anchorEl={importMenuButton.current}
        align="left"
        widthClass="w-44"
        onClose={() => setImportMenuOpen(false)}
      >
        <MenuItem icon={<FileText size={15} strokeWidth={1.75} />} label="导入文件" onSelect={onImportFiles} />
        <MenuItem icon={<FolderInput size={15} strokeWidth={1.75} />} label="导入文件夹" onSelect={onImportFolder} />
        <MenuItem icon={<FileArchive size={15} strokeWidth={1.75} />} label="导入 ZIP" onSelect={onImportZip} />
      </PortalMenu>

      <PortalMenu
        open={Boolean(active && contextNote)}
        anchorEl={recentNoteMenu?.anchor}
        point={recentNoteMenu?.point}
        onClose={() => setRecentNoteMenu(null)}
      >
        {contextNote && recentNoteMenu && <NoteMenuItems {...getNoteMenu(contextNote, recentNoteMenu.anchor)} />}
      </PortalMenu>

      <PortalMenu
        open={Boolean(active && reminderMenu)}
        anchorEl={reminderMenu?.anchor ?? null}
        point={reminderMenu?.point}
        widthClass="w-44"
        onClose={() => setReminderMenu(null)}
      >
        {reminderMenu && (() => {
          const item = reminderMenu.reminder
          const isInterval = item.mode === 'interval'
          return (
            <>
              <MenuItem
                icon={<Check size={14} strokeWidth={1.75} />}
                label={isInterval ? '本次完成' : '标为已完成'}
                onSelect={() => void completeReminder(item)}
              />
              <MenuItem
                icon={<Pencil size={14} strokeWidth={1.75} />}
                label="编辑"
                onSelect={() => setEditing(item)}
              />
              {!item.isPaused && (
                <>
                  <MenuItem
                    icon={<Clock size={14} strokeWidth={1.75} />}
                    label="15 分钟后提醒"
                    onSelect={() => void snoozeReminderMinutes(item, 15)}
                  />
                  <MenuItem
                    icon={<Clock size={14} strokeWidth={1.75} />}
                    label="1 小时后提醒"
                    onSelect={() => void snoozeReminderMinutes(item, 60)}
                  />
                </>
              )}
              {isInterval && (
                <MenuItem
                  icon={item.isPaused ? <Play size={14} strokeWidth={1.75} /> : <Pause size={14} strokeWidth={1.75} />}
                  label={item.isPaused ? '恢复间隔提醒' : '暂停间隔提醒'}
                  onSelect={() => void togglePauseReminder(item)}
                />
              )}
              {item.noteId && (
                <MenuItem
                  icon={<Link2 size={14} strokeWidth={1.75} />}
                  label="打开关联笔记"
                  onSelect={() => onOpenNote(item.noteId!)}
                />
              )}
              <MenuItem
                icon={<CheckSquare size={14} strokeWidth={1.75} />}
                label="多选管理"
                onSelect={() => enterReminderSelectWith(item.id)}
              />
              <MenuSeparator />
              <MenuItem
                icon={<Trash2 size={14} strokeWidth={1.75} />}
                label="删除"
                danger
                onSelect={() => void deleteReminder(item)}
              />
            </>
          )
        })()}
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
        <FeatureBoundary>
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
        </FeatureBoundary>
      </LazyPresence>
    </main>
  )
})
