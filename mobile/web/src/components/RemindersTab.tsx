import React, { useMemo, useState } from 'react'
import {
  AlarmClock,
  Bell,
  Check,
  CheckCircle2,
  Circle,
  Pause,
  Play,
  Plus,
  Repeat,
  Trash2
} from 'lucide-react'
import { formatNaturalIntervalSummary, parseNaturalReminderInput } from '@shared/naturalTime'
import type { ReminderItem } from '@shared/types'
import { api, isDirectMode } from '../lib/api'
import { offlineDb } from '../lib/offlineDb'
import { BottomSheet } from './BottomSheet'

interface RemindersTabProps {
  reminders: ReminderItem[]
  online: boolean
  onChanged: () => void
  onToast: (msg: string) => void
}

const QUICK_SUGGESTIONS = [
  '30分钟后 站起来休息一下',
  '明早9点 查看工作待办',
  '工作日每隔45分钟 喝水',
  '每周一10点 写周报'
]

function formatRemindTime(ts: number | null): string {
  if (!ts) return '未设时间'
  const d = new Date(ts)
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  const isToday =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  if (isToday) return `今天 ${hm}`
  const tomorrow = new Date(now)
  tomorrow.setDate(now.getDate() + 1)
  const isTomorrow =
    d.getFullYear() === tomorrow.getFullYear() &&
    d.getMonth() === tomorrow.getMonth() &&
    d.getDate() === tomorrow.getDate()
  if (isTomorrow) return `明天 ${hm}`
  return `${d.getMonth() + 1}/${d.getDate()} ${hm}`
}

export const RemindersTab: React.FC<RemindersTabProps> = ({
  reminders,
  online,
  onChanged,
  onToast
}) => {
  const [inputText, setInputText] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [filter, setFilter] = useState<'active' | 'scheduled' | 'interval' | 'todo' | 'done'>('active')
  const [snoozeTarget, setSnoozeTarget] = useState<ReminderItem | null>(null)

  const parsedPreview = useMemo(() => {
    const trimmed = inputText.trim()
    if (!trimmed) return null
    return parseNaturalReminderInput(trimmed)
  }, [inputText])

  const filteredReminders = useMemo(() => {
    return reminders.filter((r) => {
      if (filter === 'done') return r.isDone
      if (r.isDone) return false
      if (filter === 'scheduled') return r.mode === 'scheduled'
      if (filter === 'interval') return r.mode === 'interval'
      if (filter === 'todo') return r.mode === 'todo'
      return true
    })
  }, [reminders, filter])

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    const raw = inputText.trim()
    if (!raw || submitting) return
    setSubmitting(true)
    try {
      if (!online && !isDirectMode()) {
        await offlineDb.enqueuePending({
          kind: 'create_reminder',
          payload: { naturalText: raw }
        })
        setInputText('')
        onChanged()
        onToast('当前离线，提醒已暂存，联网后自动写入')
        return
      }
      await api.createReminder({ title: '', naturalText: raw })
      setInputText('')
      onChanged()
      onToast('已创建提醒并开启调度')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '创建提醒失败')
    } finally {
      setSubmitting(false)
    }
  }

  const handleToggle = async (item: ReminderItem) => {
    try {
      await api.toggleReminder(item.id)
      onChanged()
      onToast(
        item.mode === 'interval' && !item.isDone
          ? '已完成本轮打卡，已自动排期下一次'
          : item.isDone
            ? '已恢复为进行中'
            : '已完成提醒'
      )
    } catch (err) {
      onToast(err instanceof Error ? err.message : '更新失败')
    }
  }

  const handleSnooze = async (minutes: number) => {
    if (!snoozeTarget) return
    try {
      const res = await api.snoozeReminder(snoozeTarget.id, minutes)
      setSnoozeTarget(null)
      onChanged()
      onToast(res.message || `已推迟 ${minutes} 分钟`)
    } catch (err) {
      onToast(err instanceof Error ? err.message : '稍后提醒失败')
    }
  }

  const handlePauseToggle = async (item: ReminderItem) => {
    try {
      await api.pauseReminder(item.id, !item.isPaused)
      onChanged()
      onToast(item.isPaused ? '已恢复间隔提醒' : '已暂停间隔提醒')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '操作失败')
    }
  }

  const handleDelete = async (item: ReminderItem) => {
    if (!window.confirm(`删除提醒「${item.title}」？`)) return
    try {
      await api.deleteReminder(item.id)
      onChanged()
      onToast('已删除提醒')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除失败')
    }
  }

  const now = Date.now()

  return (
    <>
      <header className="mv-topbar">
        <div className="mv-topbar-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h1 className="mv-title">提醒</h1>
            <span className="mv-pill accent">
              进行中 {reminders.filter((r) => !r.isDone).length}
            </span>
          </div>
        </div>

        <form onSubmit={handleCreate} style={{ marginTop: 8 }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              type="text"
              className="mv-input"
              placeholder="一句话设提醒，如：明早9点开会 / 每隔45分钟喝水"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              style={{ flex: 1, padding: '8px 12px' }}
            />
            <button
              type="submit"
              className="mv-btn mv-btn-primary"
              disabled={submitting || !inputText.trim()}
              style={{ minWidth: 44, padding: '0 12px' }}
              aria-label="添加提醒"
            >
              <Plus size={18} />
            </button>
          </div>

          {parsedPreview && (
            <div style={{ marginTop: 7, display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
              <span className="mv-pill accent">
                {parsedPreview.mode === 'interval'
                  ? `间隔 · ${formatNaturalIntervalSummary(parsedPreview)}`
                  : parsedPreview.mode === 'scheduled'
                    ? `定时 · ${formatRemindTime(parsedPreview.remindAt)}`
                    : '普通待办（不定时）'}
              </span>
              {parsedPreview.repeatRule !== 'none' && parsedPreview.mode === 'scheduled' && (
                <span className="mv-pill">
                  重复：{parsedPreview.repeatRule === 'daily' ? '每天' : parsedPreview.repeatRule === 'weekdays' ? '工作日' : '每周'}
                </span>
              )}
              {parsedPreview.cleanTitle && (
                <span style={{ fontSize: 12.5, color: 'var(--mv-text-secondary)' }}>
                  内容：{parsedPreview.cleanTitle}
                </span>
              )}
            </div>
          )}
        </form>

        <div className="mv-chips">
          {(
            [
              ['active', '进行中'],
              ['scheduled', '定时'],
              ['interval', '间隔'],
              ['todo', '待办'],
              ['done', '已完成']
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`mv-chip ${filter === key ? 'active' : ''}`}
              onClick={() => setFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      <main className="mv-scroll">
        {!inputText && filteredReminders.length === 0 && filter === 'active' && (
          <div className="mv-card" style={{ marginBottom: 12 }}>
            <div style={{ fontSize: 13.5, fontWeight: 600, marginBottom: 8 }}>
              试试一句话创建提醒（点一下直接填入）：
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {QUICK_SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="mv-chip"
                  onClick={() => setInputText(s)}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {filteredReminders.length === 0 ? (
          <div className="mv-empty">
            <Bell size={28} style={{ opacity: 0.45, marginBottom: 8 }} />
            <div>{filter === 'done' ? '暂无已完成的提醒' : '当前分类下没有提醒'}</div>
          </div>
        ) : (
          filteredReminders.map((item) => {
            const effectiveAt =
              item.snoozeUntil && item.remindAt && item.snoozeUntil > item.remindAt
                ? item.snoozeUntil
                : item.remindAt
            const isOverdue = Boolean(!item.isDone && !item.isPaused && effectiveAt && effectiveAt <= now)

            return (
              <div key={item.id} className="mv-card" style={{ padding: '12px 14px' }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                  <button
                    type="button"
                    onClick={() => handleToggle(item)}
                    style={{
                      marginTop: 2,
                      color: item.isDone ? 'var(--mv-success)' : 'var(--mv-accent)',
                      flexShrink: 0
                    }}
                    aria-label={item.isDone ? '取消完成' : '标记完成'}
                  >
                    {item.isDone ? <CheckCircle2 size={22} /> : <Circle size={22} />}
                  </button>

                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 15.5,
                        fontWeight: 600,
                        textDecoration: item.isDone ? 'line-through' : 'none',
                        color: item.isDone ? 'var(--mv-text-muted)' : 'var(--mv-text)'
                      }}
                    >
                      {item.title}
                    </div>
                    {item.detail && (
                      <div style={{ fontSize: 13, color: 'var(--mv-text-secondary)', marginTop: 3 }}>
                        {item.detail}
                      </div>
                    )}
                    <div className="mv-note-meta" style={{ marginTop: 7 }}>
                      {item.mode === 'interval' && item.intervalMinutes && (
                        <span className="mv-pill accent">
                          <Repeat size={11} /> 每 {item.intervalMinutes} 分钟
                        </span>
                      )}
                      {effectiveAt && (
                        <span className={`mv-pill ${isOverdue ? 'danger' : ''}`}>
                          <AlarmClock size={11} /> {formatRemindTime(effectiveAt)}
                          {item.snoozeUntil ? ' (已推迟)' : ''}
                        </span>
                      )}
                      {item.isPaused && <span className="mv-pill warning">已暂停</span>}
                      {item.repeatRule !== 'none' && item.mode === 'scheduled' && (
                        <span className="mv-pill">
                          {item.repeatRule === 'daily'
                            ? '每天'
                            : item.repeatRule === 'weekdays'
                              ? '工作日'
                              : '每周'}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'flex-end',
                    gap: 6,
                    marginTop: 10,
                    paddingTop: 8,
                    borderTop: '1px solid var(--mv-border)'
                  }}
                >
                  {!item.isDone && item.mode !== 'todo' && (
                    <button
                      type="button"
                      className="mv-btn mv-btn-secondary"
                      style={{ minHeight: 30, padding: '0 10px', fontSize: 12.5 }}
                      onClick={() => setSnoozeTarget(item)}
                    >
                      <AlarmClock size={13} /> 稍后
                    </button>
                  )}
                  {!item.isDone && item.mode === 'interval' && (
                    <button
                      type="button"
                      className="mv-btn mv-btn-secondary"
                      style={{ minHeight: 30, padding: '0 10px', fontSize: 12.5 }}
                      onClick={() => handlePauseToggle(item)}
                    >
                      {item.isPaused ? <Play size={13} /> : <Pause size={13} />}
                      {item.isPaused ? '恢复' : '暂停'}
                    </button>
                  )}
                  {!item.isDone && item.mode === 'interval' && (
                    <button
                      type="button"
                      className="mv-btn mv-btn-secondary"
                      style={{ minHeight: 30, padding: '0 10px', fontSize: 12.5 }}
                      onClick={() => handleToggle(item)}
                    >
                      <Check size={13} /> 本轮打卡
                    </button>
                  )}
                  <button
                    type="button"
                    className="mv-btn mv-btn-danger"
                    style={{ minHeight: 30, padding: '0 10px', fontSize: 12.5 }}
                    onClick={() => handleDelete(item)}
                  >
                    <Trash2 size={13} /> 删除
                  </button>
                </div>
              </div>
            )
          })
        )}
      </main>

      <BottomSheet
        open={Boolean(snoozeTarget)}
        title={`推迟提醒：${snoozeTarget?.title || ''}`}
        onClose={() => setSnoozeTarget(null)}
      >
        {[
          { label: '5 分钟后再提醒', minutes: 5 },
          { label: '15 分钟后再提醒', minutes: 15 },
          { label: '30 分钟后再提醒', minutes: 30 },
          { label: '1 小时后再提醒', minutes: 60 },
          { label: '3 小时后再提醒', minutes: 180 }
        ].map((opt) => (
          <button
            key={opt.minutes}
            type="button"
            className="mv-list-row"
            onClick={() => handleSnooze(opt.minutes)}
          >
            <span>{opt.label}</span>
            <AlarmClock size={16} style={{ color: 'var(--mv-text-muted)' }} />
          </button>
        ))}
      </BottomSheet>
    </>
  )
}
