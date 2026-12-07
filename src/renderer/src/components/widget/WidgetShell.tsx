import { shortcut } from '../../data/shortcuts'
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Pin, Settings2, Minimize2, Bell } from 'lucide-react'
import { Button, CloseButton, EmptyState, Icon, IconButton, SegmentedControl, Skeleton } from '../../ui'
import { usePref } from '../../utils/prefs'
import { useHotkeys } from '../../hooks/useHotkeys'
import type { ReminderDraftSavePayload } from '../ReminderEditorSheet'
import { useWidget, type WidgetTab } from './useWidget'
import { WidgetMiniBar } from './WidgetMiniBar'
import { WidgetTodos, type ReminderDraft } from './WidgetTodos'
import { WidgetMemos } from './WidgetMemos'
import { WidgetFocus } from './WidgetFocus'
import { WidgetSettings } from './WidgetSettings'
import { WidgetReminderEditor } from './WidgetReminderEditor'

export function WidgetShell() {
  const controller = useWidget()
  const {
    state,
    focus,
    compact,
    resizing,
    loading,
    failed,
    hasVault,
    time,
    now,
    reminders,
    reload,
    run,
    toast,
    close,
    setCompact,
    togglePinned,
    startPause
  } = controller
  useLayoutEffect(() => { document.documentElement.dataset.widgetCompact = String(compact) }, [compact])
  const [defaultTab] = usePref('widgetDefaultTab')
  const [tab, setTab] = useState<WidgetTab>(defaultTab)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [resetToken, setResetToken] = useState(0)
  const [draft, setDraft] = useState<ReminderDraft | null>(null)
  const quickInput = useRef<HTMLInputElement>(null)
  const openDraft = useCallback((next: ReminderDraft) => setDraft(next), [])
  const chooseTab = (next: WidgetTab) => {
    setTab(next)
    setSettingsOpen(false)
    setDraft(null)
    if (compact) void setCompact(false)
  }
  const quickAddFromMini = useCallback(() => {
    setTab('tasks')
    setSettingsOpen(false)
    setDraft(null)
    if (compact) void setCompact(false)
    window.setTimeout(() => quickInput.current?.focus(), compact ? 220 : 20)
  }, [compact, setCompact])
  const saveDraft = async (payload: ReminderDraftSavePayload) => {
    if (draft?.item) await window.api.updateReminder(draft.item.id, { ...payload, noteId: draft.item.noteId })
    else {
      await window.api.createReminder(payload)
      setResetToken((value) => value + 1)
    }
    await reload()
    toast({ kind: 'success', message: draft?.item ? '提醒已更新' : '已添加提醒' })
  }
  useEffect(() => {
    if (!state?.open) {
      setSettingsOpen(false)
      setDraft(null)
      setTab(defaultTab)
    }
  }, [state?.open, defaultTab])
  const editable = () =>
    !!document.activeElement?.matches('input, textarea, [contenteditable="true"], button, [role="switch"]')
  useHotkeys([
    { id: 'widgetTodo', scope: 'global', run: () => chooseTab('tasks') },
    { id: 'widgetMemo', scope: 'global', run: () => chooseTab('memo') },
    { id: 'widgetTimer', scope: 'global', run: () => chooseTab('focus') },
    {
      id: 'widgetAdd',
      scope: 'global',
      run: () => {
        chooseTab('tasks')
        window.setTimeout(() => quickInput.current?.focus(), compact ? 220 : 0)
      }
    },
    { id: 'widgetFocus', scope: 'global', when: () => !editable(), run: () => void startPause() },
    {
      id: 'widgetMini',
      scope: 'global',
      run: () => {
        setSettingsOpen(false)
        void setCompact(!compact)
      }
    },
    { id: 'widgetPin', scope: 'global', run: () => void togglePinned() },
    {
      id: 'widgetEscape',
      scope: 'global',
      run: () => {
        if (draft) setDraft(null)
        else if (settingsOpen) setSettingsOpen(false)
        else if (document.activeElement?.matches('input, textarea'))
          (document.activeElement as HTMLElement).blur()
        else close()
      }
    }
  ])
  const due = reminders.filter(
    (item) => !item.isDone && item.remindAt !== null && item.remindAt <= now
  ).length
  const date = new Date(now)
    .toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' })
    .replace(/星期/g, '周').replace('日周', '日 周')
  return (
    <div
      className={`mv-widget-shell h-full w-full overflow-hidden rounded-xl bg-window border border-separator-strong flex flex-col ${
        resizing ? 'mv-widget-resizing' : ''
      }`}
    >
      {compact ? (
        <WidgetMiniBar controller={controller} onQuickAdd={quickAddFromMini} />
      ) : (
        <>
          <header className="titlebar-drag h-11 shrink-0 flex items-center gap-1.5 px-3 bg-chrome border-b border-separator">
            <h1 className="text-headline font-semibold whitespace-nowrap shrink-0">{date}</h1>
            {due > 0 && (
              <span className="text-caption whitespace-nowrap px-2 py-0.5 rounded-full bg-danger-soft text-danger">
                {due} 项到期
              </span>
            )}
            <div className="flex-1" />
            <div className="titlebar-no-drag flex items-center gap-0.5 shrink-0">
              <IconButton
                label={state?.alwaysOnTop ? '取消窗口固定' : '固定窗口'}
                shortcut={shortcut('widgetPin')}
                active={state?.alwaysOnTop}
                onClick={() => void togglePinned()}
              >
                <Icon as={Pin} />
              </IconButton>
              <IconButton
                label="小工具设置"
                active={settingsOpen}
                onClick={() => setSettingsOpen((value) => !value)}
              >
                <Icon as={Settings2} />
              </IconButton>
              <IconButton
                label="缩成迷你条"
                shortcut={shortcut('widgetMini')}
                onClick={() => {
                  setDraft(null)
                  setSettingsOpen(false)
                  void setCompact(true)
                }}
              >
                <Icon as={Minimize2} />
              </IconButton>
              <CloseButton label="关闭小工具" onClick={close} />
            </div>
          </header>
          {settingsOpen ? (
            <WidgetSettings controller={controller} onClose={() => setSettingsOpen(false)} />
          ) : draft ? (
            <WidgetReminderEditor
              mode={draft.item ? 'edit' : 'create'}
              initialTitle={draft.title ?? ''}
              initialRemindAt={draft.remindAt ?? null}
              initialRepeatRule={draft.repeatRule}
              editingItem={draft.item}
              onSave={saveDraft}
              onCancel={() => setDraft(null)}
            />
          ) : (
            <>
              <div className="px-3 pt-3 pb-1 shrink-0">
                <SegmentedControl
                  label="小工具页签"
                  fullWidth
                  value={tab}
                  options={[
                    { value: 'tasks', label: '待办' },
                    { value: 'memo', label: '闪念' },
                    { value: 'focus', label: focus.running || controller.paused ? `专注 ${time}` : '专注' }
                  ]}
                  onChange={chooseTab}
                />
              </div>
              {loading ? (
                <div className="p-3 space-y-3">
                  <Skeleton className="h-24" />
                  <Skeleton className="h-12" />
                  <Skeleton className="h-12" />
                  <Skeleton className="h-12" />
                </div>
              ) : failed ? (
                <div className="p-3">
                  <div className="rounded-lg bg-danger-soft p-3 text-danger flex items-center justify-between gap-2 text-body">
                    加载失败
                    <Button variant="link" onClick={() => void reload()}>
                      重试
                    </Button>
                  </div>
                </div>
              ) : !hasVault && tab !== 'focus' ? (
                <EmptyState
                  icon={<Icon as={Bell} size="lg" />}
                  title="尚未打开笔记仓库"
                  description="打开仓库后即可记录待办和闪念"
                  actions={
                    <Button
                      variant="primary"
                      size="lg"
                      onClick={() => void run('显示主窗口', () => window.api.showMainWindow())}
                    >
                      打开主窗口
                    </Button>
                  }
                />
              ) : tab === 'tasks' ? (
                <WidgetTodos
                  controller={controller}
                  openDraft={openDraft}
                  inputRef={quickInput}
                  resetToken={resetToken}
                />
              ) : tab === 'memo' ? (
                <WidgetMemos controller={controller} openDraft={openDraft} />
              ) : (
                <WidgetFocus controller={controller} />
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}
