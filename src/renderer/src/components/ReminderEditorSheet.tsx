import React, { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Bell, Clock, Flag, Link2, Sparkles, StickyNote, X } from 'lucide-react'
import type { ReminderItem, ReminderRepeatRule } from '@shared/types'
import { parseNaturalReminderInput } from '@shared/naturalTime'
import { usePresence } from '../hooks/usePresence'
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

const REPEAT_BADGE: Record<ReminderRepeatRule, string> = {
  none: '',
  daily: '每天',
  weekdays: '工作日',
  weekly: '每周'
}

/**
 * Focused, Apple-crafted popup dialog for creating or editing a reminder.
 * Keeps the main widget ultra-clean while giving full, generous space for
 * title, remarks, tactile SmartTimePicker, repeat schedule, and priority.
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
  const [title, setTitle] = useState('')
  const [detail, setDetail] = useState('')
  const [remindAt, setRemindAt] = useState<number | null>(null)
  const [repeatRule, setRepeatRule] = useState<ReminderRepeatRule>('none')
  const [priority, setPriority] = useState<0 | 1>(0)
  const [linkNote, setLinkNote] = useState(false)
  const [showTimePicker, setShowTimePicker] = useState(true)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    if (editingItem) {
      setTitle(editingItem.title)
      setDetail(editingItem.detail || '')
      setRemindAt(editingItem.remindAt)
      setRepeatRule(editingItem.repeatRule)
      setPriority(editingItem.priority)
      setLinkNote(Boolean(editingItem.noteId))
      setShowTimePicker(true)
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
      setShowTimePicker(true)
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

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing) {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, onClose])

  // Offer live natural-language suggestion inside popup if user types a Chinese time phrase while remindAt is unset
  const naturalHint = useMemo(() => {
    if (remindAt !== null || !title.trim()) return null
    const p = parseNaturalReminderInput(title)
    return p.remindAt ? p : null
  }, [title, remindAt])

  const { present, phase } = usePresence(open, 190)

  if (!present) return null

  const closing = phase === 'closing'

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
    <div
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'edit' ? '编辑提醒' : '新建提醒'}
      onClick={onClose}
      className={`fixed inset-0 z-[85] bg-overlay/75 backdrop-blur-md flex items-center justify-center p-3 ${
        closing ? 'mv-backdrop-out pointer-events-none' : 'mv-backdrop-in'
      }`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-[356px] max-h-full flex flex-col rounded-2xl bg-sidebar border border-separator-strong/90 shadow-modal overflow-hidden ${
          closing ? 'mv-sheet-out' : 'mv-sheet-in'
        }`}
      >
        {/* Clean Sheet Header */}
        <div className="h-11 px-4 border-b border-separator/80 bg-elevated/80 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-lg bg-accent-soft text-accent flex items-center justify-center">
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
            className="w-7 h-7 rounded-lg flex items-center justify-center text-tertiary hover:bg-subtle hover:text-primary transition-colors"
          >
            <X className="w-4 h-4" strokeWidth={2} />
          </button>
        </div>

        {/* Scrollable Form Content */}
        <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3.5 space-y-3">
          {/* Title & Detail Card */}
          <div className="rounded-2xl bg-elevated border border-separator shadow-card mv-sheen p-3 space-y-2 focus-within:border-accent/50 transition-colors">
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
            <div className="pt-1.5 border-t border-separator/60 flex items-start gap-2">
              <StickyNote className="w-3.5 h-3.5 text-tertiary mt-0.5 shrink-0" strokeWidth={1.8} />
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
                className="w-full px-2.5 py-1.5 rounded-xl bg-accent-soft hover:bg-accent-soft/80 text-accent text-caption font-medium flex items-center justify-between gap-2 transition-colors"
              >
                <span className="inline-flex items-center gap-1.5 truncate">
                  <Sparkles className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                  <span>识别到时间：{formatFriendlyRemindTime(naturalHint.remindAt)}</span>
                </span>
                <span className="shrink-0 underline">一键应用</span>
              </button>
            )}
          </div>

          {/* Priority + Link Note + Current Time Summary Controls */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => setShowTimePicker((v) => !v)}
                className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-caption font-medium transition-all active:scale-95 ${
                  remindAt
                    ? 'bg-accent-soft text-accent ring-1 ring-accent/30'
                    : 'bg-elevated border border-separator text-secondary hover:text-primary shadow-card'
                }`}
              >
                <Clock className="w-3.5 h-3.5" strokeWidth={2} />
                <span className="tabular-nums">
                  {remindAt ? formatFriendlyRemindTime(remindAt) : '无定时（点击下方选时间）'}
                </span>
                {repeatRule !== 'none' && remindAt && (
                  <span className="px-1.5 py-0.5 rounded-sm bg-elevated/90 text-accent leading-none">
                    {REPEAT_BADGE[repeatRule]}
                  </span>
                )}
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
                  className="w-6 h-6 rounded-md bg-elevated border border-separator text-tertiary hover:text-danger hover:bg-danger-soft flex items-center justify-center transition-colors"
                >
                  <X className="w-3 h-3" strokeWidth={2} />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPriority((p) => (p === 1 ? 0 : 1))}
                className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-lg text-caption font-medium transition-all active:scale-95 ${
                  priority === 1
                    ? 'bg-warning-soft text-warning ring-1 ring-warning/35'
                    : 'bg-elevated border border-separator text-secondary hover:text-primary shadow-card'
                }`}
              >
                <Flag
                  className={`w-3 h-3 ${priority === 1 ? 'fill-current' : ''}`}
                  strokeWidth={2}
                />
                <span>重要</span>
              </button>

              {!editingItem && activeNoteId && (
                <button
                  type="button"
                  title={activeNoteTitle ? `关联笔记《${activeNoteTitle}》` : '关联当前笔记'}
                  onClick={() => setLinkNote((v) => !v)}
                  className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-lg text-caption font-medium transition-all active:scale-95 ${
                    linkNote
                      ? 'bg-accent-soft text-accent ring-1 ring-accent/30'
                      : 'bg-elevated border border-separator text-secondary hover:text-primary shadow-card'
                  }`}
                >
                  <Link2 className="w-3 h-3" strokeWidth={2} />
                  <span>关联笔记</span>
                </button>
              )}
            </div>
          </div>

          {/* Embedded Apple Smart Time Picker (live-syncs every tap!) */}
          {showTimePicker && (
            <SmartTimePicker
              value={remindAt}
              repeatRule={repeatRule}
              compactLayout
              embedded
              onApply={(nextTs, nextRepeat) => {
                setRemindAt(nextTs)
                setRepeatRule(nextTs ? nextRepeat : 'none')
              }}
            />
          )}
        </div>

        {/* Crisp Footer Actions */}
        <div className="px-4 py-2.5 border-t border-separator/80 bg-elevated/85 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3.5 rounded-lg bg-subtle hover:bg-subtle-hover text-footnote font-medium text-secondary hover:text-primary transition-colors active:scale-95"
          >
            取消
          </button>
          <button
            type="button"
            disabled={!title.trim() || saving}
            onClick={() => void handleSubmit()}
            className={`h-8 px-4 rounded-lg text-footnote font-medium transition-all active:scale-95 tabular-nums ${
              title.trim() && !saving
                ? 'bg-ink hover:bg-ink-hover text-on-ink mv-btn-primary'
                : 'bg-subtle text-tertiary pointer-events-none'
            }`}
          >
            {saving
              ? '保存中…'
              : mode === 'edit'
                ? remindAt
                  ? `保存 · ${formatFriendlyRemindTime(remindAt)}`
                  : '保存修改'
                : remindAt
                  ? `创建 · ${formatFriendlyRemindTime(remindAt)}`
                  : '添加待办'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
