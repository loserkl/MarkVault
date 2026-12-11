import { PAGE_GUIDES } from '../data/pageGuides'
import React, { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Bell, ChevronRight, Clock, Flag, Link2, Repeat, Sparkles, StickyNote, X } from 'lucide-react'
import type { ReminderItem, ReminderRepeatRule } from '@shared/types'
import { parseNaturalReminderInput } from '@shared/naturalTime'
import {
  Button,
  CloseButton,
  IconButton,
  Popover,
  SegmentedControl,
  Sheet,
  Switch,
  TextArea,
  TextField,
  useToast
} from '../ui'
import { SmartTimePicker, formatFriendlyRemindTime } from './SmartTimePicker'

export interface ReminderDraftSavePayload {
  title: string
  detail: string
  remindAt: number | null
  repeatRule: ReminderRepeatRule
  priority: 0 | 1
  noteId?: string | null
}

interface ReminderEditorSheetProps {
  open: boolean
  mode: 'create' | 'edit'
  initialTitle?: string
  initialRemindAt?: number | null
  editingItem?: ReminderItem | null
  /** Optional current note context (used when opened from main window DailyHub) */
  activeNoteId?: string | null
  activeNoteTitle?: string
  defaultLinkNote?: boolean
  onSave: (payload: ReminderDraftSavePayload) => Promise<void> | void
  onClose: () => void
}

const REPEAT_LABELS: Record<ReminderRepeatRule, string> = {
  none: '不重复',
  daily: '每天',
  weekdays: '工作日',
  weekly: '每周'
}

const REPEAT_OPTIONS: ReminderRepeatRule[] = ['none', 'daily', 'weekdays', 'weekly']

/**
 * Compact, structured reminder dialog.
 * Keeps title, remarks, and grouped settings clean and balanced, while
 * delegating detailed date/time selection to a dedicated popup modal so
 * the form never stretches or feels cluttered.
 */
export const ReminderEditorSheet: React.FC<ReminderEditorSheetProps> = ({
  open,
  mode,
  initialTitle = '',
  initialRemindAt = null,
  editingItem = null,
  activeNoteId = null,
  activeNoteTitle = '',
  defaultLinkNote = false,
  onSave,
  onClose
}) => {
  const toast = useToast()
  const [timeAnchor, setTimeAnchor] = useState<HTMLButtonElement | null>(null)
  const [title, setTitle] = useState('')
  const [detail, setDetail] = useState('')
  const [remindAt, setRemindAt] = useState<number | null>(null)
  const [repeatRule, setRepeatRule] = useState<ReminderRepeatRule>('none')
  const [priority, setPriority] = useState<0 | 1>(0)
  const [linkNote, setLinkNote] = useState(false)
  const [timePickerOpen, setTimePickerOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  // Freeze mode & editingItem during exit animation so closing an Edit sheet doesn't flip title or pop in row 4
  const displayModeRef = useRef(mode)
  const displayEditingItemRef = useRef(editingItem)
  if (open) {
    displayModeRef.current = mode
    displayEditingItemRef.current = editingItem
  }
  const displayMode = open ? mode : displayModeRef.current
  const displayEditingItem = open ? editingItem : displayEditingItemRef.current

  useLayoutEffect(() => {
    if (!open) {
      setTimePickerOpen(false)
      return
    }
    setTimePickerOpen(false)
    if (editingItem) {
      setTitle(editingItem.title)
      setDetail(editingItem.detail || '')
      setRemindAt(editingItem.remindAt)
      setRepeatRule(editingItem.repeatRule)
      setPriority(editingItem.priority)
      setLinkNote(Boolean(editingItem.noteId))
    } else {
      const parsed = initialTitle.trim() ? parseNaturalReminderInput(initialTitle) : null
      if (parsed?.remindAt && initialRemindAt === null) {
        setTitle(parsed.cleanTitle)
        setRemindAt(parsed.remindAt)
        setRepeatRule(parsed.repeatRule !== 'none' ? parsed.repeatRule : 'none')
      } else {
        setTitle(initialTitle)
        setRemindAt(initialRemindAt)
        setRepeatRule('none')
      }
      setDetail('')
      setPriority(0)
      setLinkNote(Boolean(defaultLinkNote && activeNoteId))
    }
  }, [
    open,
    editingItem,
    initialTitle,
    initialRemindAt,
    defaultLinkNote,
    activeNoteId
  ])

  // Offer live natural-language suggestion inside popup if user types a Chinese time phrase while remindAt is unset
  const naturalHint = useMemo(() => {
    if (remindAt !== null || !title.trim()) return null
    const p = parseNaturalReminderInput(title)
    return p.remindAt ? p : null
  }, [title, remindAt])

  const handleSubmit = async () => {
    const trimmed = title.trim()
    if (!trimmed || saving) return
    setSaving(true)
    try {
      let finalTitle = trimmed
      let finalRemindAt = remindAt
      let finalRepeat = repeatRule
      if (finalRemindAt === null) {
        const parsed = parseNaturalReminderInput(trimmed)
        if (parsed.remindAt) {
          finalTitle = parsed.cleanTitle
          finalRemindAt = parsed.remindAt
          if (finalRepeat === 'none' && parsed.repeatRule !== 'none') {
            finalRepeat = parsed.repeatRule
          }
        }
      }
      await onSave({
        title: finalTitle,
        detail: detail.trim(),
        remindAt: finalRemindAt,
        repeatRule: finalRemindAt ? finalRepeat : 'none',
        priority,
        noteId: editingItem ? editingItem.noteId : linkNote && activeNoteId ? activeNoteId : null
      })
      onClose()
    } catch (error) {
      toast({
        kind: 'error',
        message: `保存提醒失败：${error instanceof Error ? error.message : String(error)}，请重试`
      })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet
      open={open}
      size="sm"
      resizeStorageKey="mv:sheetSize:reminder"
      title={displayMode === 'edit' ? '编辑提醒' : '新建提醒'}
      pageGuide={PAGE_GUIDES.reminderEditor}
      icon={<Bell size={16} strokeWidth={1.75} />}
      onClose={onClose}
      footer={
        <>
          <Button size="md" onClick={onClose}>
            取消
          </Button>
          <Button
            size="md"
            variant="primary"
            loading={saving}
            disabled={!title.trim()}
            onClick={() => void handleSubmit()}
          >
            {displayMode === 'edit' ? '保存修改' : remindAt ? '创建定时提醒' : '添加待办'}
          </Button>
        </>
      }
    >
      {/* Compact Structured Form Body */}
      <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3.5 space-y-3">
        {/* Block 1: Title & Remarks */}
        <div className="rounded-lg bg-elevated border border-separator shadow-card mv-sheen p-3 space-y-2 focus-within:border-accent/50 transition-colors">
          <TextField
            aria-label="提醒标题"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault()
                void handleSubmit()
              }
            }}
            placeholder="提醒事项，如：明早9点开会"
            className="font-medium"
          />
          <div className="pt-2 border-t border-separator/60 flex items-start gap-2">
            <StickyNote className="w-3.5 h-3.5 text-tertiary mt-0.5 shrink-0" strokeWidth={1.75} />
            <TextArea
              rows={2}
              value={detail}
              onChange={(e) => setDetail(e.target.value)}
              placeholder="添加备注（选填）"
              className="text-footnote resize-none"
            />
          </div>

          {naturalHint && naturalHint.remindAt && (
            <Button
              variant="plain"
              size="xs"
              type="button"
              onClick={() => {
                setTitle(naturalHint.cleanTitle)
                setRemindAt(naturalHint.remindAt)
                if (naturalHint.repeatRule !== 'none') setRepeatRule(naturalHint.repeatRule)
              }}
              className="w-full justify-between mv-slide-down"
            >
              <span className="inline-flex items-center gap-1.5 truncate">
                <Sparkles className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                <span>识别到时间：{formatFriendlyRemindTime(naturalHint.remindAt)}</span>
              </span>
              <span className="shrink-0 underline">一键应用</span>
            </Button>
          )}
        </div>

        {/* Block 2: Grouped Apple-Style Settings Rows */}
        <div className="rounded-lg bg-elevated border border-separator shadow-card divide-y divide-separator/70 overflow-hidden">
          {/* Row 1: Reminder Time -> Opens Dedicated Time Picker Popup */}
          <div className="flex items-center justify-between gap-2 px-3 py-2.5 hover:bg-subtle/50 transition-colors">
            <button
              type="button"
              onClick={(event) => {
                setTimeAnchor(event.currentTarget)
                setTimePickerOpen(true)
              }}
              className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left"
            >
              <span className="inline-flex items-center gap-2 text-footnote font-medium text-primary shrink-0">
                <Clock
                  className={`w-3.5 h-3.5 ${remindAt ? 'text-accent' : 'text-tertiary'}`}
                  strokeWidth={2}
                />
                <span>提醒时间</span>
              </span>

              <span className="inline-flex items-center gap-1.5 min-w-0">
                <span
                  className={`text-footnote truncate tabular-nums ${
                    remindAt ? 'text-accent font-medium' : 'text-tertiary'
                  }`}
                >
                  {remindAt ? formatFriendlyRemindTime(remindAt) : '点击选择'}
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-tertiary shrink-0" strokeWidth={2} />
              </span>
            </button>

            {remindAt && (
              <IconButton
                size="xs"
                label="清除定时提醒"
                onClick={() => {
                  setRemindAt(null)
                  setRepeatRule('none')
                }}
              >
                <X size={14} />
              </IconButton>
            )}
          </div>

          {/* Row 2: Repeat Cycle (only appears once a time is set) */}
          {remindAt && (
            <div className="px-3 py-2 flex items-center justify-between gap-2.5 mv-slide-down">
              <span className="inline-flex items-center gap-2 text-footnote font-medium text-primary shrink-0">
                <Repeat className="w-3.5 h-3.5 text-tertiary" strokeWidth={2} />
                <span>重复</span>
              </span>
              <SegmentedControl
                size="sm"
                value={repeatRule}
                options={REPEAT_OPTIONS.map((rule) => ({ value: rule, label: REPEAT_LABELS[rule] }))}
                onChange={setRepeatRule}
              />
            </div>
          )}

          {/* Row 3: High Priority Toggle */}
          <div className="px-3 py-2.5 flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2 text-footnote font-medium text-primary">
              <Flag
                className={`w-3.5 h-3.5 ${priority === 1 ? 'text-warning fill-current' : 'text-tertiary'}`}
                strokeWidth={2}
              />
              <span>标记为重要</span>
            </span>
            <Switch
              checked={priority === 1}
              ariaLabel="标记为重要"
              onChange={(checked) => setPriority(checked ? 1 : 0)}
            />
          </div>

          {/* Row 4: Link Active Note (when opened from main window) */}
          {!displayEditingItem && activeNoteId && (
            <div className="px-3 py-2.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <Link2
                  className={`w-3.5 h-3.5 shrink-0 ${linkNote ? 'text-accent' : 'text-tertiary'}`}
                  strokeWidth={2}
                />
                <div className="min-w-0">
                  <div className="text-footnote font-medium text-primary leading-snug">关联当前笔记</div>
                  {activeNoteTitle && (
                    <div className="text-caption text-tertiary truncate leading-tight">
                      《{activeNoteTitle}》
                    </div>
                  )}
                </div>
              </div>
              <Switch checked={linkNote} ariaLabel="关联当前笔记" onChange={setLinkNote} />
            </div>
          )}
        </div>
      </div>

      <Popover
        label="选择提醒时间"
        open={open && timePickerOpen}
        anchorEl={timeAnchor}
        onClose={() => setTimePickerOpen(false)}
        widthClass="w-[332px]"
      >
        <div className="flex items-center justify-between px-2 pb-1 border-b border-separator">
          <span className="text-footnote font-medium">选择提醒时间</span>
          <CloseButton onClick={() => setTimePickerOpen(false)} />
        </div>
        <SmartTimePicker
          value={remindAt}
          repeatRule={repeatRule}
          onClose={() => setTimePickerOpen(false)}
          onApply={(nextTs, nextRepeat) => {
            setRemindAt(nextTs)
            setRepeatRule(nextTs ? nextRepeat : 'none')
            setTimePickerOpen(false)
          }}
        />
      </Popover>
    </Sheet>
  )
}
