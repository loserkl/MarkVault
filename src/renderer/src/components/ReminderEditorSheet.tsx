import React, { useEffect, useId, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Bell,
  ChevronRight,
  Clock,
  Flag,
  Link2,
  Repeat,
  Sparkles,
  StickyNote,
  X
} from 'lucide-react'
import type { ReminderItem, ReminderRepeatRule } from '@shared/types'
import { parseNaturalReminderInput } from '@shared/naturalTime'
import { usePresence } from '../hooks/usePresence'
import { Switch } from '../ui'
import { isTopSheetLayer, popSheetLayer, pushSheetLayer } from '../ui/Sheet'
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
  initialDetail?: string
  initialRemindAt?: number | null
  initialRepeatRule?: ReminderRepeatRule
  initialPriority?: 0 | 1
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
  initialDetail = '',
  initialRemindAt = null,
  initialRepeatRule = 'none',
  initialPriority = 0,
  editingItem = null,
  activeNoteId = null,
  activeNoteTitle = '',
  defaultLinkNote = false,
  onSave,
  onClose
}) => {
  const layerId = useId()
  const [title, setTitle] = useState('')
  const [detail, setDetail] = useState('')
  const [remindAt, setRemindAt] = useState<number | null>(null)
  const [repeatRule, setRepeatRule] = useState<ReminderRepeatRule>('none')
  const [priority, setPriority] = useState<0 | 1>(0)
  const [linkNote, setLinkNote] = useState(false)
  const [timePickerOpen, setTimePickerOpen] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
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
        setRepeatRule(parsed.repeatRule !== 'none' ? parsed.repeatRule : initialRepeatRule)
      } else {
        setTitle(initialTitle)
        setRemindAt(initialRemindAt)
        setRepeatRule(initialRepeatRule)
      }
      setDetail(initialDetail)
      setPriority(initialPriority)
      setLinkNote(Boolean(defaultLinkNote && activeNoteId))
    }
  }, [
    open,
    editingItem,
    initialTitle,
    initialDetail,
    initialRemindAt,
    initialRepeatRule,
    initialPriority,
    defaultLinkNote,
    activeNoteId
  ])

  const onCloseRef = React.useRef(onClose)
  onCloseRef.current = onClose
  const timePickerOpenRef = React.useRef(timePickerOpen)
  timePickerOpenRef.current = timePickerOpen

  useEffect(() => {
    if (!open) return
    pushSheetLayer(layerId)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229) {
        if (!isTopSheetLayer(layerId)) return
        e.preventDefault()
        e.stopPropagation()
        if (timePickerOpenRef.current) setTimePickerOpen(false)
        else onCloseRef.current()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      popSheetLayer(layerId)
    }
  }, [open, layerId])

  // Offer live natural-language suggestion inside popup if user types a Chinese time phrase while remindAt is unset
  const naturalHint = useMemo(() => {
    if (remindAt !== null || !title.trim()) return null
    const p = parseNaturalReminderInput(title)
    return p.remindAt ? p : null
  }, [title, remindAt])

  const { present, phase } = usePresence(open, 190)
  const timePopup = usePresence(open && timePickerOpen, 170)

  if (!present) return null

  const closing = phase === 'closing'
  const timePopupClosing = timePopup.phase === 'closing'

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
    } finally {
      setSaving(false)
    }
  }

  return createPortal(
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'edit' ? '编辑提醒' : '新建提醒'}
        onClick={onClose}
        className={`fixed inset-0 z-[85] bg-overlay/75 backdrop-blur-md flex items-center justify-center p-3.5 ${
          closing ? 'mv-backdrop-out pointer-events-none' : 'mv-backdrop-in'
        }`}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className={`w-full max-w-[348px] max-h-full flex flex-col rounded-xl bg-sidebar border border-separator-strong/90 shadow-modal overflow-hidden ${
            closing ? 'mv-sheet-out' : 'mv-sheet-in'
          }`}
        >
          {/* Clean Sheet Header */}
          <div className="h-11 px-4 border-b border-separator/80 bg-elevated/90 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2">
              <span className="w-6 h-6 rounded-md bg-accent-soft text-accent flex items-center justify-center">
                <Bell className="w-3.5 h-3.5" strokeWidth={2} />
              </span>
              <span className="text-body font-semibold text-primary">
                {mode === 'edit' ? '编辑提醒' : '新建日常提醒'}
              </span>
            </div>
            <button
              type="button"
              aria-label="关闭弹窗"
              onClick={onClose}
              className="w-7 h-7 rounded-md flex items-center justify-center text-tertiary hover:bg-subtle hover:text-primary transition-colors"
            >
              <X className="w-4 h-4" strokeWidth={2} />
            </button>
          </div>

          {/* Compact Structured Form Body */}
          <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3.5 space-y-3">
            {/* Block 1: Title & Remarks */}
            <div className="rounded-lg bg-elevated border border-separator shadow-card mv-sheen p-3 space-y-2 focus-within:border-accent/50 transition-colors">
              <input
                autoFocus
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault()
                    void handleSubmit()
                  }
                }}
                placeholder="准备做什么？（如：检查金蝶接口代码）"
                className="w-full bg-transparent text-callout font-medium text-primary placeholder:text-tertiary focus:outline-none select-text"
              />
              <div className="pt-2 border-t border-separator/60 flex items-start gap-2">
                <StickyNote
                  className="w-3.5 h-3.5 text-tertiary mt-0.5 shrink-0"
                  strokeWidth={1.8}
                />
                <textarea
                  rows={2}
                  value={detail}
                  onChange={(e) => setDetail(e.target.value)}
                  placeholder="补充备注信息（选填，将随通知弹窗一起显示）"
                  className="w-full bg-transparent text-caption text-secondary placeholder:text-tertiary focus:outline-none resize-none leading-relaxed select-text"
                />
              </div>

              {naturalHint && naturalHint.remindAt && (
                <button
                  type="button"
                  onClick={() => {
                    setTitle(naturalHint.cleanTitle)
                    setRemindAt(naturalHint.remindAt)
                    if (naturalHint.repeatRule !== 'none') setRepeatRule(naturalHint.repeatRule)
                  }}
                  className="w-full px-2.5 py-1.5 rounded-md bg-accent-soft hover:bg-accent-soft/80 text-accent text-caption font-medium flex items-center justify-between gap-2 transition-colors mv-slide-down"
                >
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <Sparkles className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                    <span>识别到时间：{formatFriendlyRemindTime(naturalHint.remindAt)}</span>
                  </span>
                  <span className="shrink-0 underline">一键应用</span>
                </button>
              )}
            </div>

            {/* Block 2: Grouped Apple-Style Settings Rows */}
            <div className="rounded-lg bg-elevated border border-separator shadow-card divide-y divide-separator/70 overflow-hidden">
              {/* Row 1: Reminder Time -> Opens Dedicated Time Picker Popup */}
              <div className="flex items-center justify-between gap-2 px-3 py-2.5 hover:bg-subtle/50 transition-colors">
                <button
                  type="button"
                  onClick={() => setTimePickerOpen(true)}
                  className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left"
                >
                  <span className="inline-flex items-center gap-2 text-footnote font-medium text-primary shrink-0">
                    <Clock
                      className={`w-3.5 h-3.5 ${remindAt ? 'text-accent' : 'text-tertiary'}`}
                      strokeWidth={1.9}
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
                  <button
                    type="button"
                    title="清除定时提醒"
                    aria-label="清除定时提醒"
                    onClick={() => {
                      setRemindAt(null)
                      setRepeatRule('none')
                    }}
                    className="w-5 h-5 rounded-sm text-tertiary hover:text-danger hover:bg-danger-soft flex items-center justify-center transition-colors shrink-0"
                  >
                    <X className="w-3 h-3" strokeWidth={2.2} />
                  </button>
                )}
              </div>

              {/* Row 2: Repeat Cycle (only appears once a time is set) */}
              {remindAt && (
                <div className="px-3 py-2 flex items-center justify-between gap-2.5 mv-slide-down">
                  <span className="inline-flex items-center gap-2 text-footnote font-medium text-primary shrink-0">
                    <Repeat className="w-3.5 h-3.5 text-tertiary" strokeWidth={1.9} />
                    <span>重复</span>
                  </span>
                  <div className="grid grid-cols-4 gap-0.5 p-0.5 rounded-md bg-subtle flex-1 max-w-[208px]">
                    {REPEAT_OPTIONS.map((rule) => (
                      <button
                        key={rule}
                        type="button"
                        onClick={() => setRepeatRule(rule)}
                        className={`h-6 rounded-sm text-caption transition-colors ${
                          repeatRule === rule
                            ? 'bg-elevated text-primary font-medium shadow-card'
                            : 'text-secondary hover:text-primary'
                        }`}
                      >
                        {REPEAT_LABELS[rule]}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Row 3: High Priority Toggle */}
              <div className="px-3 py-2.5 flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2 text-footnote font-medium text-primary">
                  <Flag
                    className={`w-3.5 h-3.5 ${
                      priority === 1 ? 'text-warning fill-current' : 'text-tertiary'
                    }`}
                    strokeWidth={1.9}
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
              {!editingItem && activeNoteId && (
                <div className="px-3 py-2.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <Link2
                      className={`w-3.5 h-3.5 shrink-0 ${
                        linkNote ? 'text-accent' : 'text-tertiary'
                      }`}
                      strokeWidth={1.9}
                    />
                    <div className="min-w-0">
                      <div className="text-footnote font-medium text-primary leading-snug">
                        关联当前笔记
                      </div>
                      {activeNoteTitle && (
                        <div className="text-caption text-tertiary truncate leading-tight">
                          《{activeNoteTitle}》
                        </div>
                      )}
                    </div>
                  </div>
                  <Switch
                    checked={linkNote}
                    ariaLabel="关联当前笔记"
                    onChange={setLinkNote}
                  />
                </div>
              )}
            </div>
          </div>

          {/* Clean Footer Actions */}
          <div className="px-3.5 py-2.5 border-t border-separator/80 bg-elevated/90 flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3.5 rounded-md bg-transparent hover:bg-subtle border border-separator text-footnote font-medium text-secondary hover:text-primary transition-colors active:scale-95"
            >
              取消
            </button>
            <button
              type="button"
              disabled={!title.trim() || saving}
              onClick={() => void handleSubmit()}
              className={`h-8 px-4 rounded-md text-footnote font-medium transition-all active:scale-95 tabular-nums ${
                title.trim() && !saving
                  ? 'bg-ink hover:bg-ink-hover text-on-ink mv-btn-primary'
                  : 'bg-subtle text-tertiary pointer-events-none'
              }`}
            >
              {saving
                ? '保存中…'
                : mode === 'edit'
                  ? '保存修改'
                  : remindAt
                    ? '创建定时提醒'
                    : '添加待办'}
            </button>
          </div>
        </div>
      </div>

      {/* Dedicated Popup Modal for Date & Time Selection (keeps main form clean & unstretched) */}
      {timePopup.present && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="选择提醒时间"
          onClick={() => setTimePickerOpen(false)}
          className={`fixed inset-0 z-[92] bg-overlay/55 backdrop-blur-[3px] flex items-center justify-center p-3 ${
            timePopupClosing ? 'mv-backdrop-out pointer-events-none' : 'mv-backdrop-in'
          }`}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-[332px] max-h-full flex flex-col rounded-xl bg-elevated border border-separator-strong shadow-modal overflow-hidden ${
              timePopupClosing ? 'mv-sheet-out' : 'mv-sheet-in'
            }`}
          >
            <div className="h-10 px-3.5 border-b border-separator/80 bg-list/60 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-1.5 text-footnote font-semibold text-primary">
                <Clock className="w-3.5 h-3.5 text-accent" strokeWidth={2} />
                <span>选择提醒时间</span>
              </div>
              <button
                type="button"
                aria-label="关闭时间选择"
                onClick={() => setTimePickerOpen(false)}
                className="w-6 h-6 rounded-md flex items-center justify-center text-tertiary hover:bg-subtle hover:text-primary transition-colors"
              >
                <X className="w-3.5 h-3.5" strokeWidth={2} />
              </button>
            </div>

            <div className="overflow-y-auto mv-thin-scroll">
              <SmartTimePicker
                value={remindAt}
                repeatRule={repeatRule}
                compactLayout
                onClose={() => setTimePickerOpen(false)}
                onApply={(nextTs, nextRepeat) => {
                  setRemindAt(nextTs)
                  setRepeatRule(nextTs ? nextRepeat : 'none')
                }}
              />
            </div>
          </div>
        </div>
      )}
    </>,
    document.body
  )
}
