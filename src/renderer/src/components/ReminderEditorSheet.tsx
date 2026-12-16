import { PAGE_GUIDES } from '../data/pageGuides'
import React, { useCallback, useRef, useState } from 'react'
import { Bell } from 'lucide-react'
import type { ReminderItem, ReminderMode } from '@shared/types'
import { Button, Sheet, useToast } from '../ui'
import {
  UnifiedReminderEditor,
  type ReminderDraftSavePayload
} from './UnifiedReminderEditor'

export type { ReminderDraftSavePayload }

interface ReminderEditorSheetProps {
  open: boolean
  mode: 'create' | 'edit'
  initialTitle?: string
  initialMode?: ReminderMode
  initialRemindAt?: number | null
  initialIntervalMinutes?: number | null
  editingItem?: ReminderItem | null
  /** Optional current note context (used when opened from main window DailyHub) */
  activeNoteId?: string | null
  activeNoteTitle?: string
  defaultLinkNote?: boolean
  onSave: (payload: ReminderDraftSavePayload) => Promise<void> | void
  onClose: () => void
}

/**
 * Main-window reminder dialog backed by UnifiedReminderEditor.
 * Shares identical 3-mode scheduling, inline Monday-first calendar, direct clock typing,
 * and live next-3 interval preview with the Desktop Widget — one single Save action.
 */
export const ReminderEditorSheet: React.FC<ReminderEditorSheetProps> = ({
  open,
  mode,
  initialTitle = '',
  initialMode,
  initialRemindAt = null,
  initialIntervalMinutes = null,
  editingItem = null,
  activeNoteId = null,
  activeNoteTitle = '',
  defaultLinkNote = false,
  onSave,
  onClose
}) => {
  const toast = useToast()
  const [saving, setSaving] = useState(false)
  const [canSubmit, setCanSubmit] = useState(false)
  const [activeMode, setActiveMode] = useState<ReminderMode>('todo')
  const editorControlsRef = useRef<{
    submit: () => void
    calendarOpen: boolean
    closeCalendar: () => void
  }>({
    submit: () => undefined,
    calendarOpen: false,
    closeCalendar: () => undefined
  })

  // Freeze display mode during exit transition
  const displayModeRef = useRef(mode)
  if (open) displayModeRef.current = mode
  const displayMode = open ? mode : displayModeRef.current

  const handleStateChange = useCallback(
    (state: {
      canSubmit: boolean
      mode: ReminderMode
      dirty: boolean
      submit: () => void
      calendarOpen: boolean
      closeCalendar: () => void
    }) => {
      setCanSubmit(state.canSubmit)
      setActiveMode(state.mode)
      editorControlsRef.current = {
        submit: state.submit,
        calendarOpen: state.calendarOpen,
        closeCalendar: state.closeCalendar
      }
    },
    []
  )

  const handleSave = useCallback(
    async (payload: ReminderDraftSavePayload) => {
      setSaving(true)
      try {
        await onSave(payload)
        onClose()
      } catch (error) {
        toast({
          kind: 'error',
          message: `保存提醒失败：${error instanceof Error ? error.message : String(error)}，请重试`
        })
      } finally {
        setSaving(false)
      }
    },
    [onSave, onClose, toast]
  )

  const handleRequestClose = () => {
    if (editorControlsRef.current.calendarOpen) {
      editorControlsRef.current.closeCalendar()
      return
    }
    onClose()
  }

  const submitLabel =
    displayMode === 'edit'
      ? '保存修改'
      : activeMode === 'interval'
        ? '保存间隔提醒'
        : activeMode === 'scheduled'
          ? '保存定时提醒'
          : '添加待办'

  return (
    <Sheet
      open={open}
      size="sm"
      widthClass="max-w-[448px]"
      heightClass="h-[min(610px,84vh)]"
      minWidth={380}
      minHeight={440}
      resizeStorageKey="mv:sheetSize:reminder"
      title={displayMode === 'edit' ? '编辑提醒' : '新建提醒'}
      pageGuide={PAGE_GUIDES.reminderEditor}
      icon={<Bell size={16} strokeWidth={1.75} />}
      onClose={handleRequestClose}
      footer={
        <>
          <Button size="sm" onClick={handleRequestClose}>
            取消
          </Button>
          <Button
            size="sm"
            variant="primary"
            loading={saving}
            disabled={!canSubmit}
            onClick={() => editorControlsRef.current.submit()}
          >
            {submitLabel}
          </Button>
        </>
      }
    >
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        <UnifiedReminderEditor
          open={open}
          layout="modal"
          mode={displayMode}
          initialTitle={initialTitle}
          initialMode={initialMode}
          initialRemindAt={initialRemindAt}
          initialIntervalMinutes={initialIntervalMinutes}
          editingItem={editingItem}
          activeNoteId={activeNoteId}
          activeNoteTitle={activeNoteTitle}
          defaultLinkNote={defaultLinkNote}
          saving={saving}
          onStateChange={handleStateChange}
          onSave={handleSave}
        />
      </div>
    </Sheet>
  )
}
