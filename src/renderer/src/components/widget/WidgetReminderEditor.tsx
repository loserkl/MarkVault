import React, { useEffect, useRef, useState } from 'react'
import { ArrowLeft, CalendarClock, Flag, Repeat } from 'lucide-react'
import type { ReminderItem, ReminderRepeatRule } from '@shared/types'
import { Button, Card, FilterChip, Icon, Switch, TextArea, TextField } from '../../ui'
import { formatFriendlyRemindTime } from '../SmartTimePicker'
import type { ReminderDraftSavePayload } from '../ReminderEditorSheet'

interface WidgetReminderEditorProps {
  mode: 'create' | 'edit'
  initialTitle?: string
  initialDetail?: string
  initialRemindAt?: number | null
  initialRepeatRule?: ReminderRepeatRule
  editingItem?: ReminderItem | null
  onSave: (payload: ReminderDraftSavePayload) => Promise<void>
  onCancel: () => void
}

function toDatetimeLocalValue(ts: number | null): string {
  if (!ts) return ''
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function buildQuickTimePresets(): Array<{ label: string; compute: () => number | null }> {
  return [
    { label: '无时间', compute: () => null },
    { label: '15分后', compute: () => Date.now() + 15 * 60_000 },
    { label: '1小时后', compute: () => Date.now() + 60 * 60_000 },
    {
      label: new Date().getHours() >= 20 ? '明晚 20:00' : '今晚 20:00',
      compute: () => {
        const d = new Date()
        d.setHours(20, 0, 0, 0)
        if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1)
        return d.getTime()
      }
    },
    {
      label: '明早 09:00',
      compute: () => {
        const d = new Date()
        d.setDate(d.getDate() + 1)
        d.setHours(9, 0, 0, 0)
        return d.getTime()
      }
    }
  ]
}

const REPEAT_OPTIONS: Array<{ value: ReminderRepeatRule; label: string }> = [
  { value: 'none', label: '不重复' },
  { value: 'daily', label: '每天' },
  { value: 'weekdays', label: '工作日' },
  { value: 'weekly', label: '每周' }
]

/**
 * In-place reminder editor rendered directly inside the Desktop Widget body
 * (replaces nested modal ReminderEditorSheet so zero popup-in-popup friction occurs).
 */
export const WidgetReminderEditor: React.FC<WidgetReminderEditorProps> = ({
  mode,
  initialTitle = '',
  initialDetail = '',
  initialRemindAt = null,
  initialRepeatRule = 'none',
  editingItem = null,
  onSave,
  onCancel
}) => {
  const [title, setTitle] = useState(editingItem?.title ?? initialTitle)
  const [detail, setDetail] = useState(editingItem?.detail ?? initialDetail)
  const [remindAt, setRemindAt] = useState<number | null>(
    editingItem ? editingItem.remindAt : initialRemindAt
  )
  const [repeatRule, setRepeatRule] = useState<ReminderRepeatRule>(
    editingItem?.repeatRule ?? initialRepeatRule
  )
  const [selectedPreset, setSelectedPreset] = useState<string | null>(null)
  const [important, setImportant] = useState<boolean>((editingItem?.priority ?? 0) >= 1)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const titleRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    const timer = window.setTimeout(() => titleRef.current?.focus(), 20)
    return () => window.clearTimeout(timer)
  }, [])

  const submit = async () => {
    const clean = title.trim()
    if (!clean || saving) return
    setSaving(true)
    setError('')
    try {
      await onSave({
        title: clean,
        detail: detail.trim(),
        remindAt,
        repeatRule: remindAt ? repeatRule : 'none',
        priority: important ? 1 : 0
      })
      onCancel()
    } catch (error) {
      setError(`保存失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="px-3 py-2 border-b border-separator flex items-center justify-between gap-2 shrink-0">
        <Button
          variant="plain"
          size="sm"
          icon={<Icon as={ArrowLeft} size="sm" />}
          disabled={saving}
          onClick={onCancel}
        >
          返回
        </Button>
        <span className="text-footnote font-semibold text-primary">
          {mode === 'edit' ? '编辑提醒' : '提醒详情'}
        </span>
        <Button
          variant="primary"
          size="sm"
          loading={saving}
          disabled={!title.trim()}
          onClick={() => void submit()}
        >
          保存
        </Button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3 space-y-2.5">
        {error && <p role="alert" className="rounded-md border border-danger/20 bg-danger-soft p-2 text-footnote text-danger">{error}</p>}
        <Card className="mv-widget-capture p-2.5 space-y-2.5">
          <TextField
            ref={titleRef}
            label="待办内容"
            placeholder="输入待办标题…"
            disabled={saving}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === 'Enter') {
                e.preventDefault()
                void submit()
              }
            }}
          />
          <TextArea
            rows={2}
            autoGrow
            aria-label="备注（可选）"
            placeholder="补充细节或链接（可选）…"
            disabled={saving}
            value={detail}
            onChange={(e) => setDetail(e.target.value)}
          />
        </Card>

        <Card className="mv-widget-capture p-2.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-caption font-semibold text-secondary">
              <Icon as={CalendarClock} size="xs" />
              提醒时间
            </span>
            <span className="text-caption text-accent tabular-nums">
              {remindAt ? formatFriendlyRemindTime(remindAt, Date.now()) : '仅作为待办'}
            </span>
          </div>

          <div className="flex flex-wrap gap-1">
            {buildQuickTimePresets().map((preset) => {
              const active = preset.label === '无时间' ? remindAt === null : preset.label === selectedPreset
              return (
                <FilterChip
                  key={preset.label}
                  active={active}
                  disabled={saving}
                  onClick={() => {
                    setSelectedPreset(preset.label)
                    setRemindAt(preset.compute())
                  }}
                >
                  {preset.label}
                </FilterChip>
              )
            })}
          </div>

          <input
            type="datetime-local"
            aria-label="自定义提醒时间"
            value={toDatetimeLocalValue(remindAt)}
            disabled={saving}
            onChange={(e) => {
              setSelectedPreset(null)
              const raw = e.target.value
              if (!raw) {
                setRemindAt(null)
                return
              }
              const parsed = new Date(raw).getTime()
              if (Number.isFinite(parsed)) setRemindAt(parsed)
            }}
            className="w-full h-8 px-2.5 rounded-lg border border-separator bg-window text-footnote text-primary focus:outline-none focus:border-accent tabular-nums"
          />
        </Card>

        <Card className="mv-widget-capture p-2.5 space-y-2.5">
          {remindAt !== null && (
            <div data-guide-target="widget-reminder-repeat" className="space-y-1.5">
              <span className="inline-flex items-center gap-1.5 text-caption font-semibold text-secondary">
                <Icon as={Repeat} size="xs" />
                重复周期
              </span>
              <div className="flex flex-wrap gap-1">
                {REPEAT_OPTIONS.map((opt) => (
                  <FilterChip
                    key={opt.value}
                    active={repeatRule === opt.value}
                    disabled={saving}
                    onClick={() => setRepeatRule(opt.value)}
                  >
                    {opt.label}
                  </FilterChip>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between pt-0.5">
            <span className="inline-flex items-center gap-1.5 text-footnote text-primary">
              <Icon as={Flag} size="xs" className="text-warning" />
              标记为重要
            </span>
            <Switch ariaLabel="标记为重要" checked={important} disabled={saving} onChange={setImportant} />
          </div>
        </Card>
      </div>
    </div>
  )
}
