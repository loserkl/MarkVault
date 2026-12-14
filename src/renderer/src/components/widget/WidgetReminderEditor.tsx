import React, { useCallback, useRef, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import type { ReminderItem, ReminderMode, ReminderRepeatRule } from '@shared/types'
import { Button, Icon, useConfirm } from '../../ui'
import { UnifiedReminderEditor, type ReminderDraftSavePayload } from '../UnifiedReminderEditor'

interface WidgetReminderEditorProps {
  mode: 'create' | 'edit'
  initialTitle?: string
  initialDetail?: string
  initialMode?: ReminderMode
  initialRemindAt?: number | null
  initialRepeatRule?: ReminderRepeatRule
  initialIntervalMinutes?: number | null
  editingItem?: ReminderItem | null
  onSave: (payload: ReminderDraftSavePayload) => Promise<void>
  onCancel: () => void
}

/**
 * In-place reminder editor rendered directly inside the Desktop Widget body.
 * Shares UnifiedReminderEditor with the main window so date picking, direct time entry,
 * and interval scheduling behave identically without nested modal friction.
 */
export const WidgetReminderEditor: React.FC<WidgetReminderEditorProps> = ({
  mode,
  initialTitle = '',
  initialDetail = '',
  initialMode,
  initialRemindAt = null,
  initialRepeatRule = 'none',
  initialIntervalMinutes = null,
  editingItem = null,
  onSave,
  onCancel
}) => {
  const confirm = useConfirm()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [canSubmit, setCanSubmit] = useState(false)
  const controlsRef = useRef<{
    dirty: boolean
    submit: () => void
    calendarOpen: boolean
    closeCalendar: () => void
  }>({
    dirty: false,
    submit: () => undefined,
    calendarOpen: false,
    closeCalendar: () => undefined
  })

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
      controlsRef.current = {
        dirty: state.dirty,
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
      setError('')
      try {
        await onSave(payload)
        onCancel()
      } catch (err) {
        setError(`保存失败：${err instanceof Error ? err.message : String(err)}`)
      } finally {
        setSaving(false)
      }
    },
    [onSave, onCancel]
  )

  const handleBack = async () => {
    if (saving) return
    if (controlsRef.current.calendarOpen) {
      controlsRef.current.closeCalendar()
      return
    }
    if (controlsRef.current.dirty) {
      const leave = await confirm({
        title: '放弃未保存的提醒？',
        message: '返回后将丢失当前未保存的修改。',
        confirmText: '放弃修改',
        cancelText: '继续编辑',
        destructive: true
      })
      if (!leave) return
    }
    onCancel()
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="px-3 py-2 border-b border-separator flex items-center justify-between gap-2 shrink-0">
        <Button
          variant="plain"
          size="sm"
          icon={<Icon as={ArrowLeft} size="sm" />}
          disabled={saving}
          onClick={() => void handleBack()}
        >
          返回
        </Button>
        <span className="text-footnote font-semibold text-primary">
          {mode === 'edit' ? '编辑提醒' : '新建提醒'}
        </span>
        <Button
          variant="primary"
          size="sm"
          loading={saving}
          disabled={!canSubmit}
          onClick={() => controlsRef.current.submit()}
        >
          保存
        </Button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3">
        <UnifiedReminderEditor
          open
          layout="widget"
          mode={mode}
          initialTitle={initialTitle}
          initialDetail={initialDetail}
          initialMode={initialMode}
          initialRemindAt={initialRemindAt}
          initialRepeatRule={initialRepeatRule}
          initialIntervalMinutes={initialIntervalMinutes}
          editingItem={editingItem}
          saving={saving}
          errorMessage={error}
          onStateChange={handleStateChange}
          onSave={handleSave}
        />
      </div>
    </div>
  )
}
