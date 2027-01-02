import { INSIGHTS_GUIDES } from '../data/pageGuides'
import { Checkbox } from '../ui'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  BellPlus,
  Calendar,
  CheckSquare,
  FileText,
  Flame,
  Hash,
  Search,
  Sparkles,
  TrendingUp
} from 'lucide-react'
import type { HeatmapDay, NoteTaskItem, VaultInsights } from '@shared/types'
import { Button, EmptyState, SearchField, SegmentedControl, Sheet, useDelayedLoading } from '../ui'

export type InsightsTab = 'heatmap' | 'tasks'

interface VaultInsightsModalProps {
  open: boolean
  initialTab?: InsightsTab
  onClose: () => void
  onOpenNote: (noteId: string) => void
  onSelectTag?: (tagId: string) => void
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

function heatCellClass(count: number): string {
  if (count <= 0) return 'bg-subtle border-separator/50'
  if (count === 1) return 'bg-accent/25 border-accent/20'
  if (count === 2) return 'bg-accent/50 border-accent/30'
  if (count <= 4) return 'bg-accent/75 border-accent/40'
  return 'bg-accent border-accent'
}

export const VaultInsightsModal: React.FC<VaultInsightsModalProps> = ({
  open,
  initialTab = 'heatmap',
  onClose,
  onOpenNote,
  onSelectTag,
  onToast
}) => {
  const [tab, setTab] = useState<InsightsTab>(initialTab)
  const [insights, setInsights] = useState<VaultInsights | null>(null)
  const [selectedDay, setSelectedDay] = useState<HeatmapDay | null>(null)
  const [tasks, setTasks] = useState<NoteTaskItem[]>([])
  const [tasksLoaded, setTasksLoaded] = useState(false)
  const [includeDoneTasks, setIncludeDoneTasks] = useState(false)
  const [taskFilter, setTaskFilter] = useState('')
  const [heatmapLoading, setHeatmapLoading] = useState(() => open)
  const [tasksLoading, setTasksLoading] = useState(false)
  const [pendingTaskKeys, setPendingTaskKeys] = useState<Set<string>>(() => new Set())
  const loading = tab === 'heatmap' ? heatmapLoading : tasksLoading
  const showHeatmapLoading = useDelayedLoading(open && tab === 'heatmap' && loading && !insights)
  const showTasksLoading = useDelayedLoading(
    open && tab === 'tasks' && (!tasksLoaded || loading) && tasks.length === 0
  )

  const insightsRef = useRef<VaultInsights | null>(insights)
  insightsRef.current = insights
  const heatmapReqSeqRef = useRef(0)
  const tasksReqSeqRef = useRef(0)
  const pendingTaskKeysRef = useRef<Set<string>>(new Set())

  const setTaskPending = useCallback((taskKey: string, pending: boolean) => {
    if (pending) pendingTaskKeysRef.current.add(taskKey)
    else pendingTaskKeysRef.current.delete(taskKey)
    setPendingTaskKeys(new Set(pendingTaskKeysRef.current))
  }, [])

  useLayoutEffect(() => {
    if (open) {
      setTab(initialTab)
      setTasksLoaded(false)
      if (!insightsRef.current) setHeatmapLoading(true)
    } else {
      heatmapReqSeqRef.current += 1
      tasksReqSeqRef.current += 1
    }
  }, [open, initialTab])

  const loadHeatmap = useCallback(async () => {
    const seq = ++heatmapReqSeqRef.current
    setHeatmapLoading(true)
    try {
      const ins = await window.api.getVaultInsights(112)
      if (heatmapReqSeqRef.current !== seq) return
      setInsights(ins)
      if (ins && ins.heatmap.length > 0) {
        setSelectedDay((prev) => {
          if (prev) {
            const fresh = ins.heatmap.find((d) => d.dateKey === prev.dateKey)
            if (fresh) return fresh
          }
          const latestActive = [...ins.heatmap].reverse().find((d) => d.count > 0)
          return latestActive || ins.heatmap[ins.heatmap.length - 1]
        })
      }
    } catch (err) {
      if (heatmapReqSeqRef.current === seq) {
        onToast(`加载知识库统计失败：${err instanceof Error ? err.message : String(err)}`, 'error')
      }
    } finally {
      if (heatmapReqSeqRef.current === seq) {
        setHeatmapLoading(false)
      }
    }
  }, [onToast])

  const loadTasks = useCallback(async () => {
    const seq = ++tasksReqSeqRef.current
    setTasksLoading(true)
    try {
      const taskList = await window.api.listNoteTasks({ includeDone: includeDoneTasks, limit: 300 })
      if (tasksReqSeqRef.current !== seq) return
      setTasks(taskList)
      setTasksLoaded(true)
    } catch (err) {
      if (tasksReqSeqRef.current === seq) {
        setTasksLoaded(true)
        onToast(`加载笔记待办失败：${err instanceof Error ? err.message : String(err)}`, 'error')
      }
    } finally {
      if (tasksReqSeqRef.current === seq) {
        setTasksLoading(false)
      }
    }
  }, [includeDoneTasks, onToast])

  useEffect(() => {
    if (!open) return
    void loadHeatmap()
    return () => {
      heatmapReqSeqRef.current += 1
    }
  }, [open, loadHeatmap])

  useEffect(() => {
    if (!open || tab !== 'tasks') return
    void loadTasks()
    return () => {
      tasksReqSeqRef.current += 1
    }
  }, [open, tab, loadTasks])

  const handleToggleTask = async (task: NoteTaskItem) => {
    const taskKey = `${task.noteId}-${task.lineIndex}`
    if (pendingTaskKeysRef.current.has(taskKey)) return
    setTaskPending(taskKey, true)
    try {
      const updated = await window.api.toggleNoteTaskLine(task.noteId, task.lineIndex)
      if (!updated) {
        onToast('该行内容已变更，已刷新任务列表', 'info')
      } else {
        onToast(task.checked ? '已标为未完成' : '已完成并同步写回原笔记', 'success')
      }
      await Promise.all([loadHeatmap(), loadTasks()])
    } catch (err) {
      onToast(`切换待办失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setTaskPending(taskKey, false)
    }
  }

  const handleTurnTaskIntoReminder = async (task: NoteTaskItem) => {
    const taskKey = `${task.noteId}-${task.lineIndex}`
    if (pendingTaskKeysRef.current.has(taskKey)) return
    setTaskPending(taskKey, true)
    try {
      const remindAt = Date.now() + 30 * 60_000
      await window.api.createReminder({
        title: task.text.slice(0, 80),
        detail: `来自笔记《${task.noteTitle}》`,
        noteId: task.noteId,
        mode: 'scheduled',
        remindAt,
        repeatRule: 'none',
        priority: 0
      })
      onToast('已设为 30 分钟后的桌面提醒并关联原笔记', 'success')
    } catch (err) {
      onToast(`创建提醒失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setTaskPending(taskKey, false)
    }
  }

  // Group 112 days into 16 vertical columns (weeks) for GitHub-style heatmap
  const weeks = useMemo<HeatmapDay[][]>(() => {
    if (!insights) return []
    const cols: HeatmapDay[][] = []
    for (let i = 0; i < insights.heatmap.length; i += 7) {
      cols.push(insights.heatmap.slice(i, i + 7))
    }
    return cols
  }, [insights])

  const filteredTasks = useMemo(() => {
    const q = taskFilter.trim().toLowerCase()
    if (!q) return tasks
    return tasks.filter(
      (t) => t.text.toLowerCase().includes(q) || t.noteTitle.toLowerCase().includes(q)
    )
  }, [tasks, taskFilter])

  // Group tasks by note for clean visual hierarchy
  const groupedTasks = useMemo(() => {
    const map = new Map<string, { noteId: string; noteTitle: string; items: NoteTaskItem[] }>()
    for (const t of filteredTasks) {
      let grp = map.get(t.noteId)
      if (!grp) {
        grp = { noteId: t.noteId, noteTitle: t.noteTitle, items: [] }
        map.set(t.noteId, grp)
      }
      grp.items.push(t)
    }
    return Array.from(map.values())
  }, [filteredTasks])

  const openCount = useMemo(() => tasks.filter((t) => !t.checked).length, [tasks])

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="知识库看板与任务汇总"
      pageGuide={INSIGHTS_GUIDES[tab]}
      icon={<Activity className="w-4 h-4" strokeWidth={1.75} />}
      size="lg"
      heightClass="h-[min(660px,84vh)]"
      headerExtra={
        <SegmentedControl<InsightsTab>
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'heatmap', label: '写作热力图' },
            { value: 'tasks', label: openCount > 0 ? `笔记待办 (${openCount})` : '笔记待办' }
          ]}
        />
      }
    >
      <div className="flex-1 min-h-0 p-5 overflow-y-auto mv-thin-scroll bg-window">
        <div key={tab} className="mv-fade-in space-y-5">
        {tab === 'heatmap' ? (
          !insights ? (
            heatmapLoading ? (
              showHeatmapLoading ? (
                <div className="py-12 text-center text-footnote text-tertiary">
                  正在统计知识库数据…
                </div>
              ) : null
            ) : (
              <div className="py-12 text-center text-footnote text-tertiary">
                暂无统计数据
              </div>
            )
          ) : (
            <>
              {/* 4 Metric Stat Cards */}
              <div className="grid mv-sheet-grid-4 gap-3 mv-stagger">
                <StatCard
                  icon={<Flame className="w-4 h-4 text-accent" strokeWidth={1.75} />}
                  iconBg="bg-accent-soft"
                  label="连续写作"
                  value={`${insights.currentStreak} 天`}
                  sub={`最长 ${insights.longestStreak} 天`}
                />
                <StatCard
                  icon={<TrendingUp className="w-4 h-4 text-secondary" strokeWidth={1.75} />}
                  iconBg="bg-subtle"
                  label="近 7 天活跃"
                  value={`${insights.notesThisWeek} 篇`}
                  sub={`${insights.wordsThisWeek.toLocaleString()} 字`}
                />
                <StatCard
                  icon={<FileText className="w-4 h-4 text-secondary" strokeWidth={1.75} />}
                  iconBg="bg-subtle"
                  label="知识库规模"
                  value={`${insights.totalNotes} 篇`}
                  sub={`${insights.totalWords.toLocaleString()} 总字数`}
                />
                <StatCard
                  icon={<Calendar className="w-4 h-4 text-secondary" strokeWidth={1.75} />}
                  iconBg="bg-subtle"
                  label="近 16 周活跃"
                  value={`${insights.activeDays} 天`}
                  sub={
                    insights.uncategorizedCount > 0
                      ? `${insights.uncategorizedCount} 篇未归类`
                      : '全部已归类'
                  }
                />
              </div>

              {/* 16-Week GitHub-Style Activity Heatmap */}
              <div data-guide-target="insights-heatmap" className="p-4 rounded-xl mv-surface-card space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-footnote font-semibold text-primary">
                    近 16 周写作活跃热力图
                  </div>
                  <div className="flex items-center gap-1.5 text-caption text-tertiary">
                    <span>少</span>
                    {[0, 1, 2, 3, 5].map((lv) => (
                      <span
                        key={lv}
                        className={`w-3 h-3 rounded-sm border ${heatCellClass(lv)}`}
                      />
                    ))}
                    <span>多</span>
                  </div>
                </div>

                <div className="overflow-x-auto mv-thin-scroll pt-1 px-1 pb-1.5">
                  <div className="inline-flex gap-1.5">
                    {weeks.map((week, wIdx) => (
                      <div key={wIdx} className="flex flex-col gap-1.5">
                        {week.map((day) => {
                          const isSelected = selectedDay?.dateKey === day.dateKey
                          return (
                            <button data-composite-row
                              key={day.dateKey}
                              type="button"
                              title={`${day.dateKey} · ${day.count > 0 ? `${day.count} 次写作记录` : '无记录'}`}
                              onClick={() => setSelectedDay(day)}
                              className={`w-3.5 h-3.5 rounded-sm border transition-transform hover:scale-125 ${heatCellClass(
                                day.count
                              )} ${isSelected ? 'ring-2 ring-accent ring-offset-1 ring-offset-elevated' : ''}`}
                            />
                          )
                        })}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Selected Day Drill-Down */}
                {selectedDay && (
                  <div
                    key={selectedDay.dateKey}
                    className="pt-3 border-t border-separator/80 space-y-2 mv-view-enter"
                  >
                    <div className="flex items-center justify-between text-caption">
                      <span className="font-semibold text-primary tabular-nums">
                        {selectedDay.dateKey}
                      </span>
                      <span className="text-tertiary tabular-nums">
                        {selectedDay.count > 0
                          ? `涉及 ${selectedDay.notes.length} 篇笔记 · ${selectedDay.count} 次编辑`
                          : '当天没有写作记录'}
                      </span>
                    </div>
                    {selectedDay.notes.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {selectedDay.notes.map((n) => (
                          <Button variant="secondary" size="xs"
                            key={n.id}
                            type="button"
                            onClick={() => {
                              onOpenNote(n.id)
                              onClose()
                            }}
                            className="max-w-[220px]"
                          >
                            <FileText className="w-3 h-3 shrink-0 opacity-70" strokeWidth={1.75} />
                            <span className="truncate">{n.title}</span>
                          </Button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Popular Tags Cloud */}
              {insights.topTags.length > 0 && (
                <div className="p-4 rounded-xl mv-surface-card space-y-2.5">
                  <div className="flex items-center gap-1.5 text-footnote font-semibold text-primary">
                    <Hash className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                    <span>常用标签分布</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {insights.topTags.map((t) => (
                      <Button variant="secondary" size="xs"
                        key={t.id}
                        type="button"
                        className="max-w-full"
                        onClick={() => {
                          onSelectTag?.(t.id)
                          onClose()
                        }}
                      >
                        <span className="truncate">#{t.name}</span>
                        <span className="text-tertiary tabular-nums shrink-0">{t.count}</span>
                      </Button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )
        ) : (
          /* Cross-Note Markdown Task Aggregator */
          <div className="space-y-3.5">
            <div className="flex items-center gap-2 flex-wrap">
              <SearchField
                controlSize="sm"
                value={taskFilter}
                onValueChange={setTaskFilter}
                placeholder="筛选笔记待办…"
                className="flex-1 min-w-[200px]"
              />
              <Button
                variant={includeDoneTasks ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => setIncludeDoneTasks((v) => !v)}
              >
                {includeDoneTasks ? '包含已完成' : '仅看未完成'}
              </Button>
            </div>

            {(!tasksLoaded || tasksLoading) && tasks.length === 0 ? (
              showTasksLoading ? (
                <div className="py-12 text-center text-footnote text-tertiary">正在汇总笔记待办…</div>
              ) : null
            ) : groupedTasks.length === 0 ? (
              <EmptyState
                compact
                icon={<CheckSquare className="w-6 h-6" strokeWidth={1.75} />}
                title={taskFilter ? '没有匹配的任务' : '所有笔记中的待办都已清空'}
                description="在笔记中写 - [ ] 即可自动汇总"
              />
            ) : (
              <div className="space-y-3 mv-stagger">
                {groupedTasks.map((group) => (
                  <div
                    key={group.noteId}
                    className="rounded-xl mv-surface-card overflow-hidden"
                  >
                    <button data-composite-row
                      type="button"
                      onClick={() => {
                        onOpenNote(group.noteId)
                        onClose()
                      }}
                      className="w-full px-3.5 py-2 border-b border-hairline bg-sidebar hover:bg-subtle flex items-center justify-between gap-2 text-left transition-colors"
                    >
                      <span className="inline-flex items-center gap-1.5 text-caption font-semibold text-primary truncate">
                        <FileText className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
                        <span className="truncate">{group.noteTitle}</span>
                      </span>
                      <span className="text-caption text-tertiary tabular-nums shrink-0">
                        {group.items.length} 项 →
                      </span>
                    </button>

                    <div className="divide-y divide-separator/60">
                      {group.items.map((task) => {
                        const taskKey = `${task.noteId}-${task.lineIndex}`
                        const isPending = pendingTaskKeys.has(taskKey)
                        return (
                        <div
                          key={taskKey}
                          className="group px-3.5 py-2 flex items-center justify-between gap-2.5 hover:bg-subtle/40 transition-colors"
                        >
                          <div className="flex items-start gap-2.5 min-w-0 flex-1">
                            <Checkbox aria-label={task.checked ? '标为未完成' : '标为已完成'} checked={task.checked} disabled={isPending} onChange={() => void handleToggleTask(task)} className="mt-0.5" />
                            <span
                              className={`text-footnote leading-snug break-words ${
                                task.checked ? 'line-through text-tertiary' : 'text-primary'
                              }`}
                            >
                              {task.text}
                            </span>
                          </div>

                          {!task.checked && (
                            <Button variant="secondary" size="xs"
                              type="button"
                              disabled={isPending}
                              title="转为 30 分钟后的桌面提醒"
                              onClick={() => void handleTurnTaskIntoReminder(task)}
                              className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 shrink-0"
                            >
                              <BellPlus className="w-3 h-3" strokeWidth={1.75} />
                              <span>设提醒</span>
                            </Button>
                          )}
                        </div>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-1 flex items-center gap-1.5 text-caption text-tertiary">
              <Sparkles className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
              <span>勾选后自动同步回原笔记</span>
            </div>
          </div>
        )}
        </div>
      </div>
    </Sheet>
  )
}

const StatCard: React.FC<{
  icon: React.ReactNode
  iconBg?: string
  label: string
  value: string
  sub: string
}> = ({ icon, iconBg = 'bg-subtle', label, value, sub }) => (
  <div className="p-3.5 rounded-xl mv-surface-card space-y-2">
    <div className="flex items-center justify-between">
      <span className="text-caption font-medium text-tertiary">{label}</span>
      <span className={`w-7 h-7 rounded-lg ${iconBg} flex items-center justify-center shrink-0`}>
        {icon}
      </span>
    </div>
    <div className="text-headline font-semibold text-primary tabular-nums leading-tight">
      {value}
    </div>
    <div className="text-caption text-secondary truncate tabular-nums">{sub}</div>
  </div>
)

export default VaultInsightsModal
