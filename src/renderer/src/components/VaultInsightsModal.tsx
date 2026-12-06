import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Activity,
  BellPlus,
  Calendar,
  Check,
  CheckSquare,
  FileText,
  Flame,
  Hash,
  Search,
  Sparkles,
  TrendingUp
} from 'lucide-react'
import type { HeatmapDay, NoteTaskItem, VaultInsights } from '@shared/types'
import { Button, EmptyState, SegmentedControl, Sheet } from '../ui'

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
  const [includeDoneTasks, setIncludeDoneTasks] = useState(false)
  const [taskFilter, setTaskFilter] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (open) setTab(initialTab)
  }, [open, initialTab])

  const loadInsights = useCallback(async () => {
    setLoading(true)
    try {
      const [ins, taskList] = await Promise.all([
        window.api.getVaultInsights(112),
        window.api.listNoteTasks({ includeDone: includeDoneTasks, limit: 300 })
      ])
      setInsights(ins)
      setTasks(taskList)
      if (ins && ins.heatmap.length > 0) {
        setSelectedDay((prev) => {
          if (prev) {
            const fresh = ins.heatmap.find((d) => d.dateKey === prev.dateKey)
            if (fresh) return fresh
          }
          // Default select latest active day or today
          const latestActive = [...ins.heatmap].reverse().find((d) => d.count > 0)
          return latestActive || ins.heatmap[ins.heatmap.length - 1]
        })
      }
    } finally {
      setLoading(false)
    }
  }, [includeDoneTasks])

  useEffect(() => {
    if (!open) return
    void loadInsights()
  }, [open, loadInsights])

  const handleToggleTask = async (task: NoteTaskItem) => {
    const updated = await window.api.toggleNoteTaskLine(task.noteId, task.lineIndex)
    if (!updated) {
      onToast('该行内容已变更，已刷新任务列表', 'info')
    } else {
      onToast(task.checked ? '已标为未完成' : '已完成并同步写回原笔记', 'success')
    }
    await loadInsights()
  }

  const handleTurnTaskIntoReminder = async (task: NoteTaskItem) => {
    const remindAt = Date.now() + 30 * 60_000
    await window.api.createReminder({
      title: task.text.slice(0, 80),
      detail: `来自笔记《${task.noteTitle}》`,
      noteId: task.noteId,
      remindAt,
      repeatRule: 'none',
      priority: 0
    })
    onToast('已设为 30 分钟后的桌面提醒并关联原笔记', 'success')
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
      subtitle="按需即时统计 · 零后台常驻开销"
      icon={<Activity className="w-4 h-4" strokeWidth={1.75} />}
      widthClass="max-w-2xl"
      headerExtra={
        <SegmentedControl<InsightsTab>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'heatmap', label: '写作热力图' },
            { value: 'tasks', label: openCount > 0 ? `笔记待办 (${openCount})` : '笔记待办' }
          ]}
        />
      }
    >
      <div className="p-5 overflow-y-auto mv-thin-scroll max-h-[72vh] bg-list/40">
        <div key={tab} className="space-y-5 mv-view-enter">
        {tab === 'heatmap' ? (
          !insights ? (
            <div className="py-12 text-center text-footnote text-tertiary">
              {loading ? '正在统计知识库数据…' : '暂无统计数据'}
            </div>
          ) : (
            <>
              {/* 4 Metric Stat Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mv-stagger">
                <StatCard
                  icon={<Flame className="w-4 h-4 text-warning" strokeWidth={1.85} />}
                  iconBg="bg-warning-soft"
                  label="连续写作"
                  value={`${insights.currentStreak} 天`}
                  sub={`最长 ${insights.longestStreak} 天`}
                />
                <StatCard
                  icon={<TrendingUp className="w-4 h-4 text-accent" strokeWidth={1.85} />}
                  iconBg="bg-accent-soft"
                  label="近 7 天活跃"
                  value={`${insights.notesThisWeek} 篇`}
                  sub={`${insights.wordsThisWeek.toLocaleString()} 字`}
                />
                <StatCard
                  icon={<FileText className="w-4 h-4 text-success" strokeWidth={1.85} />}
                  iconBg="bg-success-soft"
                  label="知识库规模"
                  value={`${insights.totalNotes} 篇`}
                  sub={`${insights.totalWords.toLocaleString()} 总字数`}
                />
                <StatCard
                  icon={<Calendar className="w-4 h-4 text-secondary" strokeWidth={1.85} />}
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
              <div className="p-4 rounded-2xl mv-surface-card space-y-3.5">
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

                <div className="overflow-x-auto pb-1">
                  <div className="inline-flex gap-1.5">
                    {weeks.map((week, wIdx) => (
                      <div key={wIdx} className="flex flex-col gap-1.5">
                        {week.map((day) => {
                          const isSelected = selectedDay?.dateKey === day.dateKey
                          return (
                            <button
                              key={day.dateKey}
                              type="button"
                              title={`${day.dateKey} · ${day.count > 0 ? `${day.count} 次写作记录` : '无记录'}`}
                              onClick={() => setSelectedDay(day)}
                              className={`w-3.5 h-3.5 rounded-sm border transition-transform hover:scale-125 ${heatCellClass(
                                day.count
                              )} ${isSelected ? 'ring-2 ring-accent ring-offset-1 ring-offset-list' : ''}`}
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
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => {
                              onOpenNote(n.id)
                              onClose()
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-list hover:bg-accent-soft border border-separator hover:border-accent/40 text-caption text-primary hover:text-accent transition-all duration-150 active:scale-95 max-w-[220px]"
                          >
                            <FileText className="w-3 h-3 shrink-0 opacity-70" strokeWidth={1.75} />
                            <span className="truncate">{n.title}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Popular Tags Cloud */}
              {insights.topTags.length > 0 && (
                <div className="p-4 rounded-2xl mv-surface-card space-y-2.5">
                  <div className="flex items-center gap-1.5 text-footnote font-semibold text-primary">
                    <Hash className="w-3.5 h-3.5 text-accent" strokeWidth={2} />
                    <span>常用标签分布</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {insights.topTags.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          onSelectTag?.(t.id)
                          onClose()
                        }}
                        className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-list hover:bg-accent-soft border border-separator hover:border-accent/40 text-caption text-secondary hover:text-accent transition-all duration-150 active:scale-95"
                      >
                        <span>#{t.name}</span>
                        <span className="text-tertiary tabular-nums">{t.count}</span>
                      </button>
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
              <div className="relative flex-1 min-w-[200px]">
                <Search
                  className="w-3.5 h-3.5 text-tertiary absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  strokeWidth={1.75}
                />
                <input
                  value={taskFilter}
                  onChange={(e) => setTaskFilter(e.target.value)}
                  placeholder="筛选散落在各篇笔记里的待办事项…"
                  className="w-full h-8 pl-8 pr-3 rounded-lg bg-window border border-separator-strong text-footnote text-primary placeholder:text-tertiary focus:outline-none focus:border-accent select-text"
                />
              </div>
              <Button
                variant={includeDoneTasks ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => setIncludeDoneTasks((v) => !v)}
              >
                {includeDoneTasks ? '包含已完成' : '仅看未完成'}
              </Button>
            </div>

            {groupedTasks.length === 0 ? (
              <EmptyState
                compact
                icon={<CheckSquare className="w-6 h-6" strokeWidth={1.6} />}
                title={taskFilter ? '没有匹配的任务' : '所有笔记中的待办都已清空'}
                description="在任意 Markdown 笔记里写入 - [ ] 任务内容，都会自动汇总到这里并支持直接勾选同步"
              />
            ) : (
              <div className="space-y-3 mv-stagger">
                {groupedTasks.map((group) => (
                  <div
                    key={group.noteId}
                    className="rounded-2xl mv-surface-card overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onOpenNote(group.noteId)
                        onClose()
                      }}
                      className="w-full px-3.5 py-2 border-b border-separator/80 bg-subtle/40 hover:bg-subtle flex items-center justify-between gap-2 text-left transition-colors"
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
                      {group.items.map((task) => (
                        <div
                          key={`${task.noteId}-${task.lineIndex}`}
                          className="group px-3.5 py-2 flex items-center justify-between gap-2.5 hover:bg-subtle/40 transition-colors"
                        >
                          <div className="flex items-start gap-2.5 min-w-0 flex-1">
                            <button
                              type="button"
                              aria-label={task.checked ? '标为未完成' : '标为已完成'}
                              onClick={() => void handleToggleTask(task)}
                              className={`mt-0.5 w-4 h-4 rounded-sm border flex items-center justify-center shrink-0 transition-all active:scale-90 ${
                                task.checked
                                  ? 'bg-accent border-accent text-on-accent'
                                  : 'border-separator-strong hover:border-accent bg-window'
                              }`}
                            >
                              {task.checked && (
                                <Check className="w-3 h-3 mv-check-pop" strokeWidth={3} />
                              )}
                            </button>
                            <span
                              className={`text-footnote leading-snug break-words ${
                                task.checked ? 'line-through text-tertiary' : 'text-primary'
                              }`}
                            >
                              {task.text}
                            </span>
                          </div>

                          {!task.checked && (
                            <button
                              type="button"
                              title="转为 30 分钟后的桌面提醒"
                              onClick={() => void handleTurnTaskIntoReminder(task)}
                              className="opacity-0 group-hover:opacity-100 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-elevated hover:bg-accent-soft border border-separator text-caption text-secondary hover:text-accent transition-all shrink-0"
                            >
                              <BellPlus className="w-3 h-3" strokeWidth={1.75} />
                              <span>设提醒</span>
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-1 flex items-center gap-1.5 text-caption text-tertiary">
              <Sparkles className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
              <span>勾选任意项会直接回写到对应 Markdown 笔记并自动触发 Git 同步</span>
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
  <div className="p-3.5 rounded-2xl mv-surface-card mv-card-interactive space-y-2">
    <div className="flex items-center justify-between">
      <span className="text-caption font-medium text-tertiary">{label}</span>
      <span className={`w-7 h-7 rounded-lg ${iconBg} flex items-center justify-center shrink-0`}>
        {icon}
      </span>
    </div>
    <div className="text-headline text-[17px] font-semibold text-primary tabular-nums leading-tight">
      {value}
    </div>
    <div className="text-caption text-secondary truncate tabular-nums">{sub}</div>
  </div>
)

export default VaultInsightsModal
