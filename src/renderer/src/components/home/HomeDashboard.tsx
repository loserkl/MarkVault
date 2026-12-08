/**
 * 首页知识库工作台与概览仪表盘组件。
 * 作者：Mr. Tang
 */
import { Suspense, lazy, memo, useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react'
import { Activity, ArrowRight, Bell, CalendarDays, ChevronDown, FileText, FolderOpen, House, LayoutTemplate, ListTodo, PanelLeftOpen, PictureInPicture2, Pin, Plus, Search, Sparkles, Star, Tags, Upload } from 'lucide-react'
import type { DailySummary, Folder, HeatmapDay, InstalledPluginRecord, NoteSummary, NoteTaskItem, ReminderItem, Tag, VaultInsights } from '@shared/types'
import { parseNaturalReminderInput } from '@shared/naturalTime'
import { Button, Card, Checkbox, IconButton, Kbd, LazyPresence, MenuItem, PortalMenu, Skeleton, TagPill, useDelayedLoading, useToast } from '../../ui'
import { shortcut } from '../../data/shortcuts'
import type { NavSelection } from '../../hooks/useVault'
import { usePref } from '../../utils/prefs'
import { greetingFor } from '../../utils/greeting'
import { formatRelativeTime } from '../../utils/format'
import { resolveTagColor } from '../../utils/tagColor'
import { formatFriendlyRemindTime } from '../SmartTimePicker'
import { PluginToolbarMenu } from '../editor/PluginToolbarMenu'
import { Heatmap } from './Heatmap'
import { HomeFocusCard } from './HomeFocusCard'
import './HomeDashboard.css'

const ReminderEditorSheet = lazy(() =>
  import('../ReminderEditorSheet').then((m) => ({ default: m.ReminderEditorSheet }))
)

const EMPTY_DAYS: HeatmapDay[] = []

interface HomeData {
  daily: DailySummary | null
  reminders: ReminderItem[]
  tasks: NoteTaskItem[]
  insights: VaultInsights | null
  recent: NoteSummary[]
  pinned: NoteSummary[]
}

interface HomeDashboardProps {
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
  onNavigate: (selection: NavSelection) => void
  onManageTags: () => void
  onOpenTemplates: () => void
  onImportFiles: () => void
  onToggleWidget: () => void
  onTasks: () => void
  onInsights: () => void
  onReminders: () => void
  beforeWrite: () => Promise<boolean>
  onChanged: () => Promise<void>
  onOpenAi: () => void
  plugins?: InstalledPluginRecord[]
  onOpenPlugin?: (pluginId: string) => void
  onOpenPluginCenter?: () => void
  onInstallPluginFromFile?: () => void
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
        className="min-w-0 flex-1 bg-transparent px-2 py-2 text-body outline-none"
        aria-label="记一条闪念"
        placeholder="记一条闪念…"
        value={memo}
        onChange={(event) => setMemo(event.target.value)}
      />
      <Button variant="plain" size="sm" type="submit" disabled={!memo.trim()} loading={busy}>追加</Button>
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
          className="min-w-0 flex-1 bg-transparent px-2 py-2 text-body outline-none"
          aria-label="快速添加提醒"
          aria-describedby={remindTime !== null ? 'mv-home-reminder-time' : undefined}
          placeholder="如：明早 9 点开周会"
          value={text}
          onChange={(event) => {
            const next = event.target.value
            draftRef.current = next
            setText(next)
          }}
        />
        <Button variant="plain" size="sm" type="submit" disabled={!text.trim()} loading={busy}>添加</Button>
      </form>
      {remindTime !== null && (
        <p id="mv-home-reminder-time" className="mb-2 text-footnote text-accent">
          {formatFriendlyRemindTime(remindTime, nowMs)}提醒
        </p>
      )}
    </>
  )
})

export function HomeDashboard({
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
  onNavigate,
  onManageTags,
  onOpenTemplates,
  onImportFiles,
  onToggleWidget,
  onTasks,
  onInsights,
  onReminders,
  beforeWrite,
  onChanged,
  onOpenAi,
  plugins = [],
  onOpenPlugin,
  onOpenPluginCenter,
  onInstallPluginFromFile,
  statusControls
}: HomeDashboardProps) {
  const toast = useToast()
  const [nickname] = usePref('nickname')
  const [now, setNow] = useState(() => new Date())
  const [data, setData] = useState<HomeData | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [reminderSaving, setReminderSaving] = useState(false)
  const reminderDraftRef = useRef('')
  const [reminderResetTick, setReminderResetTick] = useState(0)
  const savingReminder = useRef(false)
  const [editing, setEditing] = useState<ReminderItem | 'create' | null>(null)
  const [snooze, setSnooze] = useState<{ reminder: ReminderItem; anchor: HTMLButtonElement } | null>(null)
  const pendingReminders = useRef(new Set<string>())
  const [busyReminders, setBusyReminders] = useState<Set<string>>(new Set())
  const [pendingTasks, setPendingTasks] = useState<Set<string>>(new Set())
  const sequence = useRef(0)
  const lastReloadAtRef = useRef(0)
  const scheduledReloadRef = useRef<number | undefined>(undefined)
  const skeleton = useDelayedLoading(loading)
  const reload = useCallback(async () => {
    if (scheduledReloadRef.current !== undefined) {
      window.clearTimeout(scheduledReloadRef.current)
      scheduledReloadRef.current = undefined
    }
    const request = ++sequence.current
    lastReloadAtRef.current = Date.now()
    setLoading(true)
    setFailed(false)
    try {
      const [daily, reminders, tasks, insights, recent, pinned] = await Promise.all([
        window.api.getDailySummary(), window.api.listReminders(), window.api.listNoteTasks({ includeDone: false, limit: 13 }),
        window.api.getVaultInsights(112),
        window.api.listNotes({ sortBy: 'updated_at', sortDir: 'desc', prioritizePinned: false, limit: 6 }),
        window.api.listNotes({ pinnedOnly: true, limit: 8 })
      ])
      if (request !== sequence.current) return
      setData({ daily, reminders, tasks, insights, recent, pinned })
    } catch {
      if (request !== sequence.current) return
      setFailed(true)
    } finally {
      if (request === sequence.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    setData(null)
    void reload()
    const schedule = () => {
      if (scheduledReloadRef.current !== undefined) return
      const delay = Math.max(180, 800 - (Date.now() - lastReloadAtRef.current))
      scheduledReloadRef.current = window.setTimeout(() => {
        scheduledReloadRef.current = undefined
        void reload()
      }, delay)
    }
    const stopReminders = window.api.onRemindersChanged(schedule)
    const stopVault = window.api.onVaultReloaded(schedule)
    window.addEventListener('mv:note-saved', schedule)
    let day = new Date().toDateString()
    let clock: number | null = null
    const tick = () => {
      if (document.hidden) return
      const current = new Date()
      setNow(current)
      if (current.toDateString() !== day) {
        day = current.toDateString()
        schedule()
      }
    }
    const syncClock = () => {
      if (clock !== null) {
        window.clearInterval(clock)
        clock = null
      }
      if (document.hidden) return
      tick()
      clock = window.setInterval(tick, 30_000)
    }
    syncClock()
    document.addEventListener('visibilitychange', syncClock)
    return () => {
      sequence.current++
      stopReminders()
      stopVault()
      window.removeEventListener('mv:note-saved', schedule)
      document.removeEventListener('visibilitychange', syncClock)
      if (clock !== null) window.clearInterval(clock)
      if (scheduledReloadRef.current !== undefined) {
        window.clearTimeout(scheduledReloadRef.current)
        scheduledReloadRef.current = undefined
      }
    }
  }, [reload, vaultPath])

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
      toast({ kind: 'success', message: '提醒已完成', action: {
        label: '撤销',
        onClick: () => {
          void (async () => {
            if (completed.remindAt !== item.remindAt) {
              await window.api.updateReminder(item.id, { remindAt: item.remindAt })
            }
            // The existing completion IPC also resets the notification marker.
            // This makes a reverted reminder eligible to notify again.
            await window.api.toggleReminderDone(item.id, false)
            await reload()
          })().catch((error) => handleError('撤销提醒', error))
        }
      } })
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

  const reminders = useMemo(() => (data?.reminders ?? []).filter((item) => !item.isDone).sort((a, b) => (a.remindAt ?? Infinity) - (b.remindAt ?? Infinity)), [data?.reminders])
  const tasks = useMemo(() => (data?.tasks ?? []).filter((item) => !item.checked).sort((a, b) => b.updatedAt - a.updatedAt), [data?.tasks])
  const recent = data?.recent ?? []
  const pinned = data?.pinned ?? []
  const insights = data?.insights
  const rootFolders = useMemo(() => folders.filter((folder) => folder.parentId === null).slice(0, 5), [folders])
  const popularTags = useMemo(() => (
    tags.filter((tag) => (tag.noteCount ?? 0) > 0)
      .sort((left, right) => (right.noteCount ?? 0) - (left.noteCount ?? 0))
      .slice(0, 6)
  ), [tags])
  const actions = [
    { label: '从模板新建', icon: LayoutTemplate, onClick: onOpenTemplates },
    { label: '导入文件', icon: Upload, onClick: onImportFiles },
    { label: '收藏夹', icon: Star, onClick: () => onNavigate({ type: 'favorites' }) },
    { label: '桌面小工具', icon: PictureInPicture2, onClick: onToggleWidget }
  ]
  const skeletonRows = skeleton ? <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-5" />)}</div> : null

  return (
    <main className="mv-home flex h-full min-w-0 flex-1 flex-col" aria-label="首页">
      <div className={`mv-tabs titlebar-drag flex shrink-0 items-center gap-2 px-3 text-footnote text-secondary ${!listVisible && isMac ? 'mv-tabs-mac-collapsed' : ''}`}>
        {!listVisible && (
          <IconButton label="展开侧边栏" shortcut={shortcut('list')} className="titlebar-no-drag" onClick={onToggleList}>
            <PanelLeftOpen size={16} />
          </IconButton>
        )}
        <div className="flex shrink-0 items-center gap-1.5 font-medium">
          <House size={15} strokeWidth={1.75} aria-hidden="true" />首页
        </div>
        <div className="titlebar-no-drag ml-auto flex min-w-0 items-center gap-1.5">
          {statusControls}
          {onOpenPlugin && onOpenPluginCenter && (
            <PluginToolbarMenu
              plugins={plugins}
              onOpenPlugin={onOpenPlugin}
              onOpenPluginCenter={onOpenPluginCenter}
              onInstallPluginFromFile={onInstallPluginFromFile}
            />
          )}
          <IconButton label="AI 写作助手" onClick={onOpenAi}><Sparkles size={16}/></IconButton>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto mv-thin-scroll">
        <div className="mv-home-content">
          <header className="mv-home-welcome">
            <div className="mv-home-welcome-heading">
              <div className="min-w-0">
                <p className="mb-1.5 flex items-center gap-1.5 text-footnote font-medium text-secondary">
                  <CalendarDays size={14} strokeWidth={1.75} aria-hidden="true" />
                  {now.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' })}
                </p>
                <h1 className="break-words text-display tracking-tight">{greetingFor(now)}{nickname.trim() ? `，${nickname.trim()}` : ''}</h1>
              </div>
              <Button variant="primary" size="lg" icon={<Plus size={16}/>} onClick={() => onCreateNote()}>新建笔记</Button>
            </div>
            <div className="mv-home-quick-actions">
              <Button variant="secondary" size="lg" className="mv-home-search" onClick={onSearch}>
                <Search size={16} strokeWidth={1.75} className="shrink-0 text-accent" />
                <span className="min-w-0 flex-1 truncate text-left font-normal text-tertiary">搜索笔记、文件夹和命令</span>
                <Kbd keys={shortcut('search')} isMac={isMac} />
              </Button>
              {currentNote && (
                <Button variant="secondary" size="lg" className="mv-home-resume" title={currentNote.title || '无标题笔记'} onClick={() => onOpenNote(currentNote.id)}>
                  <FileText size={16} strokeWidth={1.75} className="shrink-0 text-accent" />
                  <span className="shrink-0 text-footnote font-normal text-secondary">继续编辑</span>
                  <span className="min-w-0 flex-1 truncate text-left">{currentNote.title || '无标题笔记'}</span>
                  <ArrowRight size={14} strokeWidth={1.75} className="shrink-0 text-tertiary" />
                </Button>
              )}
            </div>
          </header>
          <div role="group" aria-label="常用操作" className="mv-home-shortcuts">
            {actions.map(({ label, icon: ActionIcon, onClick }) => (
              <Button key={label} variant="plain" className="mv-home-shortcut" onClick={onClick}>
                <span className="mv-home-shortcut-icon" aria-hidden="true"><ActionIcon size={16} strokeWidth={1.75} /></span>
                <span className="min-w-0 flex-1 truncate text-left">{label}</span>
                <ArrowRight size={14} strokeWidth={1.75} className="shrink-0 text-tertiary" aria-hidden="true" />
              </Button>
            ))}
          </div>
          {failed && <div role="alert" className="mb-4 flex items-center justify-between gap-2 rounded-lg bg-danger-soft p-3 text-body text-danger">首页数据加载失败<Button size="sm" onClick={() => void reload()}>重试</Button></div>}
          <div className="mv-home-grid">
            <div className="mv-home-stack">
              {!!pinned.length && (
                <section className="mv-card mv-home-panel p-4" aria-label="已固定笔记">
                  <h2 className="mb-3 flex items-center gap-2 text-body font-semibold">
                    <Pin size={15} strokeWidth={1.75} className="text-accent" aria-hidden="true" />已固定
                  </h2>
                  <div className="mv-home-pinned">
                    {pinned.map((note) => (
                      <Button variant="plain" size="md" key={note.id} className="mv-home-pin" title={note.title || '无标题笔记'} onClick={() => onOpenNote(note.id)}>
                        <FileText size={14} strokeWidth={1.75} className="shrink-0 text-accent" aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate text-left">{note.title || '无标题笔记'}</span>
                        <ArrowRight size={13} strokeWidth={1.75} className="shrink-0 text-tertiary" aria-hidden="true" />
                      </Button>
                    ))}
                  </div>
                </section>
              )}
              <Card
                title={<span className="mv-home-panel-title"><FileText size={15} strokeWidth={1.75} aria-hidden="true" />最近编辑</span>}
                action={<Button variant="link" onClick={() => onNavigate({ type: 'all' })}>全部笔记 <ArrowRight size={13} aria-hidden="true" /></Button>}
                className="mv-home-panel"
              >
                {!data ? skeletonRows : recent.length ? (
                  <ul className="mv-home-recent-list">
                    {recent.map((note) => {
                      const summary = note.summary.replace(/^#{1,6}\s+/, '').trim()
                      return (
                        <li key={note.id}>
                          <Button variant="plain" className="mv-home-note-row" onClick={() => onOpenNote(note.id)}>
                            <span className="min-w-0">
                              <span className="block truncate text-body font-medium text-primary">{note.title || '无标题笔记'}</span>
                              {summary && summary !== note.title.trim() && <span className="block truncate text-caption font-normal text-tertiary">{summary}</span>}
                            </span>
                            <span className="mv-home-note-meta">
                              {note.tags[0] && <TagPill tag={note.tags[0]} />}
                              <span className="shrink-0 whitespace-nowrap text-caption font-normal tabular-nums text-tertiary">{formatRelativeTime(note.updatedAt)}</span>
                            </span>
                          </Button>
                        </li>
                      )
                    })}
                  </ul>
                ) : <p className="mv-home-empty">暂无最近编辑的笔记</p>}
              </Card>
              <Card
                title={<span className="mv-home-panel-title"><Tags size={15} strokeWidth={1.75} aria-hidden="true" />标签</span>}
                action={<Button variant="link" onClick={onManageTags}>管理标签 <ArrowRight size={13} aria-hidden="true" /></Button>}
                className="mv-home-panel"
              >
                {popularTags.length > 0 ? (
                  <div className="mv-home-tags">
                    {popularTags.map((tag) => (
                      <Button
                        key={tag.id}
                        variant="secondary"
                        size="md"
                        className="min-w-0 justify-start px-2"
                        aria-label={`筛选标签 ${tag.name}`}
                        onClick={() => onNavigate({ type: 'tag', tagId: tag.id })}
                      >
                        <span className="mv-tag-dot" style={{ background: resolveTagColor(tag) }} aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate text-left">{tag.name}</span>
                        <span className="shrink-0 text-caption tabular-nums text-tertiary">{tag.noteCount}</span>
                      </Button>
                    ))}
                  </div>
                ) : <p className="mv-home-empty">暂无已使用的标签</p>}
              </Card>
            </div>
            <div className="mv-home-stack">
              <Card
                title={<span className="mv-home-panel-title"><CalendarDays size={15} strokeWidth={1.75} aria-hidden="true" />今日日记</span>}
                action={<Button variant="link" onClick={onOpenDaily}>打开日记 <ArrowRight size={13} aria-hidden="true" /></Button>}
                className="mv-home-panel"
              >
                <QuickMemoForm onSubmit={handleAppendMemo} />
                {!data ? skeletonRows : data.daily?.memos.length ? (
                  <div className="mt-2 divide-y divide-separator">
                    {data.daily.memos.slice(-3).reverse().map((entry, index) => (
                      <div key={index} className="flex gap-3 py-1.5 text-body">
                        <span className="shrink-0 tabular-nums text-tertiary">{entry.time}</span>
                        <span className="min-w-0 flex-1 line-clamp-2 break-words">{entry.text}</span>
                      </div>
                    ))}
                  </div>
                ) : <p className="mv-home-empty">今天还没有闪念</p>}
              </Card>
              <Card
                title={<span className="mv-home-panel-title"><Bell size={15} strokeWidth={1.75} aria-hidden="true" />提醒 {data && <small>{reminders.length}</small>}</span>}
                action={
                  <div className="flex shrink-0 items-center gap-1.5">
                    <IconButton label="新建提醒" disabled={reminderSaving} onClick={() => setEditing('create')}><Plus size={15} /></IconButton>
                    <Button variant="link" onClick={onReminders}>全部提醒 <ArrowRight size={13} aria-hidden="true" /></Button>
                  </div>
                }
                className="mv-home-panel"
              >
                <QuickReminderForm nowMs={now.getTime()} busy={reminderSaving} draftRef={reminderDraftRef} resetTick={reminderResetTick} onSubmit={handleAddQuickReminder} />
                {!data ? skeletonRows : reminders.length ? reminders.slice(0, 5).map((item) => (
                  <div key={item.id} className="flex min-h-10 items-center gap-2 border-b border-separator/60 py-1 last:border-0">
                    <Checkbox aria-label={`完成提醒 ${item.title}`} checked={false} disabled={busyReminders.has(item.id)} onChange={() => void completeReminder(item)}/>
                    <button type="button" data-composite-row className="mv-keyboard-focus min-w-0 flex-1 text-left rounded-md px-2 py-1 -mx-2 hover:bg-subtle transition-colors" onClick={() => setEditing(item)}>
                      <span className="block truncate text-body">{item.title}</span>
                      <span className="text-caption text-tertiary">{item.remindAt ? formatFriendlyRemindTime(item.remindAt, now.getTime()) : '无具体时间'}</span>
                    </button>
                    {item.remindAt && item.remindAt <= now.getTime() && <span className="shrink-0 text-caption text-danger">已到期</span>}
                    <Button size="xs" variant="plain" onClick={(event) => setSnooze({ reminder: item, anchor: event.currentTarget })}>稍后 <ChevronDown size={12} aria-hidden="true" /></Button>
                  </div>
                )) : <p className="mv-home-empty">没有待处理的提醒</p>}
              </Card>
              <Card
                title={<span className="mv-home-panel-title"><ListTodo size={15} strokeWidth={1.75} aria-hidden="true" />笔记待办 {data && <small>{tasks.length > 12 ? '12+' : tasks.length}</small>}</span>}
                action={<Button variant="link" onClick={onTasks}>全部待办 <ArrowRight size={13} aria-hidden="true" /></Button>}
                className="mv-home-panel"
              >
                {!data ? skeletonRows : tasks.length ? tasks.slice(0, 6).map((task) => (
                  <div key={taskKey(task)} className="flex min-h-8 items-center gap-2 border-b border-separator/60 last:border-0">
                    <Checkbox aria-label={`完成待办 ${task.text}`} checked={false} disabled={pendingTasks.has(taskKey(task))} onChange={() => void completeTask(task)}/>
                    <span className="min-w-0 flex-1 truncate text-body">{task.text}</span>
                    <Button variant="plain" size="xs" className="max-w-[38%] min-w-0" title={task.noteTitle} onClick={() => onOpenNote(task.noteId)}>
                      <span className="truncate">{task.noteTitle}</span>
                    </Button>
                  </div>
                )) : <p className="mv-home-empty">暂无待办</p>}
              </Card>
            </div>
            <div className="mv-home-stack mv-home-tools">
              <Card
                title={<span className="mv-home-panel-title"><FolderOpen size={15} strokeWidth={1.75} aria-hidden="true" />文件夹</span>}
                action={<Button variant="link" onClick={() => onNavigate({ type: 'tree' })}>文件目录 <ArrowRight size={13} aria-hidden="true" /></Button>}
                className="mv-home-panel"
              >
                {rootFolders.length > 0 ? (
                  <ul className="mv-home-folders">
                    {rootFolders.map((folder) => (
                      <li key={folder.id}>
                        <Button
                          variant="plain"
                          size="md"
                          className="w-full min-w-0 justify-start px-2"
                          aria-label={`打开文件夹 ${folder.name}`}
                          onClick={() => onNavigate({ type: 'folder', folderId: folder.id })}
                        >
                          <FolderOpen size={14} strokeWidth={1.75} className="shrink-0 text-accent" aria-hidden="true" />
                          <span className="min-w-0 flex-1 truncate text-left">{folder.name}</span>
                          <span className="shrink-0 text-caption tabular-nums text-tertiary">{folder.noteCount ?? 0} 篇</span>
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : <p className="mv-home-empty">暂无文件夹</p>}
              </Card>
              <HomeFocusCard />
              <Card
                title={<span className="mv-home-panel-title"><Activity size={15} strokeWidth={1.75} aria-hidden="true" />写作统计</span>}
                action={<IconButton label="查看写作统计" onClick={onInsights}><ArrowRight size={14}/></IconButton>}
                className="mv-home-panel"
              >
                {!data ? skeletonRows : (
                  <>
                    <dl className="mv-home-metrics">
                      <div><dt>本周字数</dt><dd>{insights?.wordsThisWeek.toLocaleString() ?? '0'}</dd></div>
                      <div><dt>本周笔记</dt><dd>{insights?.notesThisWeek ?? 0}<small>篇</small></dd></div>
                      <div><dt>连续写作</dt><dd>{insights?.currentStreak ?? 0}<small>天</small></dd></div>
                    </dl>
                    <button type="button" data-composite-row className="mv-keyboard-focus mt-3 block w-full rounded-md text-left" onClick={onInsights}>
                      <Heatmap days={insights?.heatmap ?? EMPTY_DAYS}/>
                    </button>
                  </>
                )}
              </Card>
            </div>
          </div>
        </div>
      </div>
      <PortalMenu open={!!snooze} anchorEl={snooze?.anchor} onClose={() => setSnooze(null)}>
        {[{ label: '10 分钟', minutes: 10 }, { label: '1 小时', minutes: 60 }, { label: now.getHours() >= 20 ? '明晚 20:00' : '今晚 20:00', hour: 20, day: 0 }, { label: '明天 9:00', hour: 9, day: 1 }].map((option) =>
          <MenuItem key={option.label} label={option.label} onSelect={() => {
            if (!snooze) return
            const date = new Date()
            date.setDate(date.getDate() + (option.day ?? 0))
            date.setHours(option.hour ?? 0, 0, 0, 0)
            if (date.getTime() <= Date.now()) date.setDate(date.getDate() + 1)
            const minutes = option.minutes ?? Math.ceil((date.getTime() - Date.now()) / 60_000)
            void window.api.snoozeReminder(snooze.reminder.id, minutes).then(reload).catch((error) => handleError('稍后提醒', error))
          }}/>)}
      </PortalMenu>
      <LazyPresence open={!!editing}>
        <Suspense fallback={null}>
          <ReminderEditorSheet open={!!editing} mode={editing && editing !== 'create' ? 'edit' : 'create'} editingItem={editing === 'create' ? null : editing} initialTitle={editing === 'create' ? reminderDraftRef.current : ''} onClose={() => setEditing(null)}
            onSave={async (payload) => {
              try {
                if (editing && editing !== 'create') await window.api.updateReminder(editing.id, { ...payload, noteId: payload.noteId ?? editing.noteId })
                else {
                  await window.api.createReminder(payload)
                  setReminderResetTick((n) => n + 1)
                }
                setEditing(null)
                await reload()
              } catch (error) {
                handleError('保存提醒', error)
                throw error
              }
            }}/>
        </Suspense>
      </LazyPresence>
    </main>
  )
}
