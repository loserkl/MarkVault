import { Checkbox } from '../../ui'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, CalendarDays, ChevronDown, FileText, House, PanelLeftOpen, Pin, Plus, Search, Sparkles } from 'lucide-react'
import type { DailySummary, HeatmapDay, InstalledPluginRecord, NoteSummary, NoteTaskItem, ReminderItem, VaultInsights } from '@shared/types'
import { Button, Card, IconButton, Kbd, MenuItem, PortalMenu, Skeleton, TagPill, useDelayedLoading, useToast } from '../../ui'
import { shortcut } from '../../data/shortcuts'
import { usePref } from '../../utils/prefs'
import { greetingFor } from '../../utils/greeting'
import { formatRelativeTime } from '../../utils/format'
import { formatFriendlyRemindTime } from '../SmartTimePicker'
import { ReminderEditorSheet } from '../ReminderEditorSheet'
import { PluginToolbarMenu } from '../editor/PluginToolbarMenu'
import { MemoryStatusPill } from '../MemoryStatusPill'
import { Heatmap } from './Heatmap'

const EMPTY_DAYS: HeatmapDay[] = []

interface HomeData {
  daily: DailySummary | null
  reminders: ReminderItem[]
  tasks: NoteTaskItem[]
  insights: VaultInsights | null
  recent: NoteSummary[]
  pinned: NoteSummary[]
}

export function HomeDashboard({ vaultPath, listVisible, currentNote, isMac = typeof navigator !== 'undefined' && navigator.platform.includes('Mac'), onToggleList, onSearch, onCreateNote, onOpenDaily, onOpenNote, onAllNotes, onTasks, onInsights, onReminders, beforeWrite, onChanged, onOpenAi, plugins = [], onOpenPlugin, onOpenPluginCenter, onInstallPluginFromFile, onOpenStorageSettings }: {
  vaultPath: string
  listVisible: boolean
  currentNote?: Pick<NoteSummary, 'id' | 'title'> | null
  isMac?: boolean
  onToggleList: () => void
  onSearch: () => void
  onCreateNote: () => void
  onOpenDaily: () => void
  onOpenNote: (id: string) => void
  onAllNotes: () => void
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
  onOpenStorageSettings?: () => void
}) {
  const toast = useToast()
  const [nickname] = usePref('nickname')
  const [now, setNow] = useState(() => new Date())
  const [data, setData] = useState<HomeData | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [memo, setMemo] = useState('')
  const [memoBusy, setMemoBusy] = useState(false)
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
        window.api.getDailySummary(), window.api.listReminders(), window.api.listNoteTasks({ includeDone: false, limit: 300 }),
        window.api.getVaultInsights(112),
        window.api.listNotes({ sortBy: 'updated_at', sortDir: 'desc', prioritizePinned: false, limit: 8 }),
        window.api.listNotes({ pinnedOnly: true, limit: 8 })
      ])
      if (request !== sequence.current) return
      lastReloadAtRef.current = Date.now()
      setData({ daily, reminders, tasks, insights, recent, pinned })
    } catch (error) {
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
      // Suppress duplicate 6-IPC reloads triggered immediately by our own local mutations
      if (Date.now() - lastReloadAtRef.current < 1800) return
      if (scheduledReloadRef.current !== undefined) return
      scheduledReloadRef.current = window.setTimeout(() => {
        scheduledReloadRef.current = undefined
        void reload()
      }, 2000)
    }
    const stopReminders = window.api.onRemindersChanged(schedule)
    const stopVault = window.api.onVaultReloaded(schedule)
    window.addEventListener('mv:note-saved', schedule)
    const clock = window.setInterval(() => {
      if (!document.hidden) setNow(new Date())
    }, 30_000)
    return () => {
      sequence.current++
      stopReminders()
      stopVault()
      window.removeEventListener('mv:note-saved', schedule)
      window.clearInterval(clock)
      if (scheduledReloadRef.current !== undefined) {
        window.clearTimeout(scheduledReloadRef.current)
        scheduledReloadRef.current = undefined
      }
    }
  }, [reload, vaultPath])

  const handleError = (operation: string, error: unknown) =>
    toast({ kind: 'error', message: `${operation}失败：${error instanceof Error ? error.message : String(error)}，请重试` })

  const append = async () => {
    const text = memo.trim()
    if (!text || memoBusy) return
    setMemoBusy(true)
    try {
      if (!await beforeWrite()) throw new Error('请先保存当前笔记')
      await window.api.appendDailyMemo(text)
      setMemo((current) => current === memo ? '' : current)
      await onChanged()
      await reload()
      toast({ kind: 'success', message: '已追加到今日日记' })
    } catch (error) {
      handleError('追加闪念', error)
    } finally {
      setMemoBusy(false)
    }
  }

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
  const skeletonRows = skeleton ? <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-5" />)}</div> : null

  return (
    <main className="mv-home flex h-full min-w-0 flex-1 flex-col bg-window" aria-label="首页">
      <div className={`mv-tabs titlebar-drag flex shrink-0 items-center gap-2 px-3 text-footnote text-tertiary ${!listVisible && isMac ? 'mv-home-top-collapsed' : ''}`}>
        {!listVisible && <div className="titlebar-no-drag flex gap-1"><IconButton label="展开侧边栏" onClick={onToggleList}><PanelLeftOpen size={16}/></IconButton><IconButton label="打开全库搜索" onClick={onSearch}><Search size={15}/></IconButton></div>}
        <House size={15}/><span>首页 / 今天</span>
        <div className="titlebar-no-drag ml-auto flex items-center gap-1.5">
          <MemoryStatusPill tooltipSide="bottom" onOpenStorageSettings={onOpenStorageSettings} />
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
          <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-display font-bold tracking-tight">{greetingFor(now)}{nickname.trim() ? `，${nickname.trim()}` : ''}</h1>
              <p className="mt-1 text-body text-tertiary">{now.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' })} · {insights?.currentStreak ? `已连续写作 ${insights.currentStreak} 天 🔥` : '今天开始写点什么吧'}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" size="md" icon={<Plus size={16}/>} onClick={() => onCreateNote()}>新建笔记</Button>
              <Button size="md" icon={<CalendarDays size={16}/>} onClick={onOpenDaily}>今日日记</Button>
            </div>
          </header>
          <div className="mv-home-quick-actions mb-5">
            <Button variant="secondary" size="lg" className="mv-home-search" onClick={onSearch}>
              <Search size={16} strokeWidth={1.75} /><span className="flex-1 text-left font-normal">搜索笔记、文件夹和命令</span><Kbd keys={shortcut('search')} />
            </Button>
            {currentNote && <Button variant="secondary" size="lg" className="mv-home-resume" title={currentNote.title || '无标题笔记'} onClick={() => onOpenNote(currentNote.id)}>
              <FileText size={16} strokeWidth={1.75} className="shrink-0 text-accent" />
              <span className="min-w-0 flex-1 truncate text-left">继续编辑 · {currentNote.title || '无标题笔记'}</span>
              <ArrowRight size={14} strokeWidth={1.75} className="shrink-0 text-tertiary" />
            </Button>}
          </div>
          {!!pinned.length && <section className="mb-5" aria-label="已固定笔记">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="text-footnote font-semibold text-secondary">已固定</h2>
              {pinned.length === 8 && <Button variant="link" onClick={onAllNotes}>查看全部笔记 <ArrowRight size={13}/></Button>}
            </div>
            <div className="mv-home-pinned">
              {pinned.map((note) => <Button variant="secondary" size="sm" key={note.id} className="min-w-0 justify-start" title={note.title || '无标题笔记'} onClick={() => onOpenNote(note.id)}>
                <Pin size={13} strokeWidth={1.75} className="shrink-0 text-accent" />
                <span className="min-w-0 truncate">{note.title || '无标题笔记'}</span>
              </Button>)}
            </div>
          </section>}
          {failed && <div className="mb-4 flex items-center justify-between rounded-lg bg-danger-soft p-3 text-body text-danger">首页数据加载失败<Button size="sm" onClick={() => void reload()}>重试</Button></div>}
          <div className="mv-home-grid">
            <Card title="今日日记" action={<Button variant="link" size="xs" onClick={onOpenDaily}>打开日记 <span aria-hidden="true">→</span></Button>}>
              <form className="mb-3 flex min-w-0 items-center gap-1 rounded-lg border border-separator bg-subtle px-2 transition-[border-color,box-shadow] focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20" onSubmit={(event) => { event.preventDefault(); void append() }}>
                <input className="min-w-0 flex-1 bg-transparent py-2 text-body outline-none" aria-label="记一条闪念" placeholder="记一条闪念…" value={memo} onChange={(event) => setMemo(event.target.value)} />
                <Button variant="plain" size="sm" type="submit" disabled={!memo.trim() || memoBusy} loading={memoBusy}>↵ 追加</Button>
              </form>
              {!data ? skeletonRows : data.daily?.memos.length ? <div className="space-y-2">{data.daily.memos.slice(-5).reverse().map((entry, index) => (
                <div key={index} className="flex gap-3 text-body"><span className="shrink-0 tabular-nums text-tertiary">{entry.time}</span><span className="min-w-0 flex-1 line-clamp-2">{entry.text}</span></div>
              ))}</div> : <p className="py-3 text-body text-tertiary">今天还没有闪念，写下第一条吧</p>}
            </Card>
            <Card title={`提醒${data ? ` · ${reminders.length}` : ''}`} action={<Button variant="link" size="xs" onClick={onReminders}>全部</Button>}>
              {!data ? skeletonRows : reminders.length ? reminders.slice(0, 5).map((item) => (
                <div key={item.id} className="flex min-h-9 items-center gap-2 border-b border-separator/60 last:border-0">
                  <Checkbox round aria-label={`完成提醒 ${item.title}`} checked={false} disabled={busyReminders.has(item.id)} onChange={() => void completeReminder(item)}/>
                  <button type="button" className="mv-keyboard-focus min-w-0 flex-1 text-left" onClick={() => setEditing(item)}><span className="block truncate text-body">{item.title}</span><span className="text-caption text-tertiary">{item.remindAt ? formatFriendlyRemindTime(item.remindAt) : '无具体时间'}</span></button>
                  {item.remindAt && item.remindAt <= now.getTime() && <span className="shrink-0 rounded-sm bg-danger-soft px-1 py-0.5 text-caption text-danger">已到期</span>}
                  <Button size="sm" variant="plain" onClick={(event) => setSnooze({ reminder: item, anchor: event.currentTarget })}>稍后 <ChevronDown size={12}/></Button>
                </div>
              )) : <p className="py-3 text-body text-tertiary">没有待处理的提醒 ✓</p>}
              <Button variant="plain" size="sm" className="mt-2" onClick={() => setEditing('create')}><Plus size={13}/>新建提醒</Button>
            </Card>
            <Card title={`待办${data ? ` · ${tasks.length}` : ''}`} action={<Button variant="link" size="xs" onClick={onTasks}>全部</Button>}>
              {!data ? skeletonRows : tasks.length ? tasks.slice(0, 6).map((task) => (
                <div key={taskKey(task)} className="flex min-h-8 items-center gap-2">
                  <Checkbox  aria-label={`完成待办 ${task.text}`} checked={false} disabled={pendingTasks.has(taskKey(task))} onChange={() => void completeTask(task)}/>
                  <span className="min-w-0 flex-1 truncate text-body">{task.text}</span>
                  <Button variant="plain" size="xs" className="max-w-[38%] truncate" onClick={() => onOpenNote(task.noteId)}>{task.noteTitle}</Button>
                </div>
              )) : <p className="py-3 text-body text-tertiary">所有待办都完成了 🎉</p>}
            </Card>
            <Card title="写作统计" action={<IconButton label="查看写作统计" onClick={onInsights}><ArrowRight size={14}/></IconButton>}>
              {!data ? skeletonRows : <>
                <button type="button" data-composite-row className="mv-keyboard-focus block w-full cursor-pointer rounded-md text-left" onClick={onInsights}><Heatmap days={insights?.heatmap ?? EMPTY_DAYS}/></button>
                <p className="mt-3 text-footnote text-secondary">本周 {insights?.wordsThisWeek.toLocaleString() ?? 0} 字 · {insights?.notesThisWeek ?? 0} 篇 · 最长 {insights?.longestStreak ?? 0} 天</p>
              </>}
            </Card>
          </div>
          {!!recent.length && <section className="mt-6">
            <div className="mb-3 flex items-center justify-between"><h2 className="text-headline font-semibold">最近编辑</h2><Button variant="link" onClick={onAllNotes}>查看全部 <ArrowRight size={14}/></Button></div>
            <div className="mv-home-recent">
              {recent.map((note) => <button key={note.id} type="button" className="mv-card mv-card-interactive mv-keyboard-focus min-w-0 p-3 text-left" onClick={() => onOpenNote(note.id)}>
                <h3 className="truncate text-body font-semibold">{note.title || '无标题笔记'}</h3>
                <p className="my-1.5 min-h-8 line-clamp-2 text-caption text-secondary">{note.summary || '暂无正文'}</p>
                <div className="flex min-w-0 flex-wrap items-center gap-1">{note.tags.slice(0, 1).map((tag) => <TagPill key={tag.id} tag={tag}/>)}<span className="ml-auto text-caption text-tertiary">{formatRelativeTime(note.updatedAt)}</span></div>
              </button>)}
            </div>
          </section>}
        </div>
      </div>
      <PortalMenu open={!!snooze} anchorEl={snooze?.anchor} onClose={() => setSnooze(null)}>
        {[{ label: '10 分钟', minutes: 10 }, { label: '1 小时', minutes: 60 }, { label: '今晚 20:00', hour: 20, day: 0 }, { label: '明天 9:00', hour: 9, day: 1 }].map((option) =>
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
      <ReminderEditorSheet open={!!editing} mode={editing && editing !== 'create' ? 'edit' : 'create'} editingItem={editing === 'create' ? null : editing} onClose={() => setEditing(null)}
        onSave={async (payload) => {
          try {
            if (editing && editing !== 'create') await window.api.updateReminder(editing.id, { ...payload, noteId: payload.noteId ?? editing.noteId })
            else await window.api.createReminder(payload)
            setEditing(null)
            await reload()
          } catch (error) {
            handleError('保存提醒', error)
            throw error
          }
        }}/>
    </main>
  )
}
