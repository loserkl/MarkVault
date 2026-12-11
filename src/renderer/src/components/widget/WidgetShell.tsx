/**
 * 桌面独立悬浮小组件外壳（快捷提醒、待办、专注计时与截图贴图入口）。
 * 作者：Xuesong Tang
 */
import { WIDGET_GUIDES } from '../../data/pageGuides'
import { PageGuide } from '../../ui/PageGuide'
import { shortcut } from '../../data/shortcuts'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Pin,
  Settings2,
  Minimize2,
  Bell,
  ListTodo,
  NotebookPen,
  Timer,
  Camera,
  ClipboardPaste,
  Braces,
  FilePlus2,
  ListFilter
} from 'lucide-react'
import { Button, CloseButton, EmptyState, Icon, IconButton, LaunchLoadingOverlay } from '../../ui'
import { usePref } from '../../utils/prefs'
import { useHotkeys } from '../../hooks/useHotkeys'
import type { ReminderDraftSavePayload } from '../ReminderEditorSheet'
import { formatFocusCountdown, useFocusCountdown, useWidget, type WidgetController, type WidgetTab } from './useWidget'
import { WidgetMiniBar } from './WidgetMiniBar'
import { WidgetTodos, type ReminderDraft, type QuickReminderInput, emptyQuickReminder } from './WidgetTodos'
import { WidgetMemos } from './WidgetMemos'
import { WidgetFocus } from './WidgetFocus'
import { WidgetSettings } from './WidgetSettings'
import { WidgetReminderEditor } from './WidgetReminderEditor'

function FocusTabLabel({ focus, paused, state }: Pick<WidgetController, 'focus' | 'paused' | 'state'>) {
  const seconds = useFocusCountdown(focus, state?.open ?? true)
  return <>{focus.running || paused ? `专注 ${formatFocusCountdown(seconds)}` : '专注'}</>
}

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
    vaultPath,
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
  const [quickDraft, setQuickDraft] = useState<QuickReminderInput>(emptyQuickReminder)
  const [memoDraft, setMemoDraft] = useState('')
  const [savingQuick, setSavingQuick] = useState(false)
  const [savingMemo, setSavingMemo] = useState(false)
  const [savingDraft, setSavingDraft] = useState(false)
  const [draft, setDraft] = useState<ReminderDraft | null>(null)
  const quickInput = useRef<HTMLInputElement>(null)
  const pendingQuickFocus = useRef(false)
  const previousVault = useRef(vaultPath)
  useLayoutEffect(() => {
    if (previousVault.current === vaultPath) return
    if (previousVault.current !== null && (quickDraft.text.trim() || memoDraft.trim() || draft)) {
      toast({ message: '笔记仓库已切换，小工具草稿已清空', kind: 'info' })
    }
    previousVault.current = vaultPath
    setDraft(null)
    setQuickDraft(emptyQuickReminder)
    setMemoDraft('')
  }, [vaultPath, quickDraft.text, memoDraft, draft, toast])
  const openDraft = useCallback((next: ReminderDraft) => setDraft(next), [])
  const lastWidgetActionRef = useRef<{ action: string; at: number }>({ action: '', at: 0 })
  const claimWidgetAction = useCallback((action: string): boolean => {
    const nowMs = performance.now()
    if (lastWidgetActionRef.current.action === action && nowMs - lastWidgetActionRef.current.at < 150) {
      return false
    }
    lastWidgetActionRef.current = { action, at: nowMs }
    return true
  }, [])
  const chooseTab = useCallback(
    (next: WidgetTab) => {
      if (draft) return
      setTab(next)
      setSettingsOpen(false)
      if (compact) void setCompact(false)
    },
    [compact, draft, setCompact]
  )
  const quickAddFromMini = useCallback(() => {
    if (draft) return
    pendingQuickFocus.current = true
    setTab('tasks')
    setSettingsOpen(false)
    if (compact) void setCompact(false)
    else if (quickInput.current) {
      quickInput.current.focus()
      pendingQuickFocus.current = false
    }
  }, [compact, draft, setCompact])
  useEffect(() => {
    if (!pendingQuickFocus.current || !state?.open || compact || resizing || tab !== 'tasks' || settingsOpen || draft || savingQuick || !quickInput.current) return
    const frame = window.requestAnimationFrame(() => {
      quickInput.current?.focus({ preventScroll: true })
      pendingQuickFocus.current = false
    })
    return () => window.cancelAnimationFrame(frame)
  }, [state?.open, compact, resizing, tab, settingsOpen, draft, loading, hasVault, savingQuick])
  useEffect(() => window.api.onMenuAction((action) => {
    if (!claimWidgetAction(action)) return
    if (action === 'widget-quick-add') quickAddFromMini()
    else if (action === 'widget-tab-tasks') chooseTab('tasks')
    else if (action === 'widget-tab-memo') chooseTab('memo')
    else if (action === 'widget-tab-focus') chooseTab('focus')
    else if (action === 'widget-toggle-pin') void togglePinned()
    else if (action === 'widget-toggle-mini' && !draft) {
      setSettingsOpen(false)
      void setCompact(!compact)
    }
  }), [claimWidgetAction, quickAddFromMini, chooseTab, togglePinned, draft, compact, setCompact])
  const saveDraft = async (payload: ReminderDraftSavePayload) => {
    setSavingDraft(true)
    try {
      if (draft?.item) await window.api.updateReminder(draft.item.id, payload, vaultPath ?? undefined)
      else {
        await window.api.createReminder(payload, vaultPath ?? undefined)
        if (draft?.fromQuick) {
          setQuickDraft(emptyQuickReminder)
          pendingQuickFocus.current = true
        }
      }
      await reload()
      toast({ kind: 'success', message: draft?.item ? '提醒已更新' : '已添加提醒' })
    } finally {
      setSavingDraft(false)
    }
  }
  useEffect(() => {
    if (!state?.open) {
      setSettingsOpen(false)
      if (!draft) setTab(defaultTab)
      pendingQuickFocus.current = false
    }
  }, [state?.open, defaultTab, draft])
  const editable = () =>
    !!document.activeElement?.matches('input, textarea, [contenteditable="true"], button, [role="switch"]')
  useHotkeys([
    { id: 'widgetTodo', scope: 'global', run: () => { if (claimWidgetAction('widget-tab-tasks')) chooseTab('tasks') } },
    { id: 'widgetMemo', scope: 'global', run: () => { if (claimWidgetAction('widget-tab-memo')) chooseTab('memo') } },
    { id: 'widgetTimer', scope: 'global', run: () => { if (claimWidgetAction('widget-tab-focus')) chooseTab('focus') } },
    {
      id: 'widgetAdd',
      scope: 'global',
      run: () => { if (claimWidgetAction('widget-quick-add')) quickAddFromMini() }
    },
    { id: 'widgetFocus', scope: 'global', when: () => !editable(), run: () => void startPause() },
    {
      id: 'widgetMini',
      scope: 'global',
      when: () => !draft,
      run: () => {
        if (!claimWidgetAction('widget-toggle-mini')) return
        setSettingsOpen(false)
        void setCompact(!compact)
      }
    },
    { id: 'widgetPin', scope: 'global', run: () => { if (claimWidgetAction('widget-toggle-pin')) void togglePinned() } },
    {
      id: 'widgetEscape',
      scope: 'global',
      run: () => {
        const active = document.activeElement as HTMLElement | null
        const isTypingInput =
          active &&
          (active.tagName === 'TEXTAREA' ||
            (active.tagName === 'INPUT' &&
              !['checkbox', 'radio', 'button', 'submit', 'reset'].includes(
                (active as HTMLInputElement).type.toLowerCase()
              )))
        if (isTypingInput) {
          active.blur()
          return
        }
        if (draft) {
          if (!savingDraft) setDraft(null)
        }
        else if (settingsOpen) setSettingsOpen(false)
        else close()
      }
    }
  ])
  const notifiedWidgetReadyRef = useRef(false)
  useEffect(() => {
    if (notifiedWidgetReadyRef.current || controller.loading) return
    let raf2 = 0
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        notifiedWidgetReadyRef.current = true
        window.api.notifyWidgetReady?.()
      })
    })
    return () => {
      cancelAnimationFrame(raf1)
      if (raf2) cancelAnimationFrame(raf2)
    }
  }, [controller.loading])
  const handleQuickCapture = useCallback(async () => {
    try {
      const res = await window.api.startInteractiveCapture({ restoreMainAfter: false })
      if (!res.started && res.error) {
        toast({ kind: 'error', message: res.error })
      }
    } catch (err) {
      toast({ kind: 'error', message: err instanceof Error ? err.message : String(err) })
    }
  }, [toast])

  const handleQuickPinClipboard = useCallback(async () => {
    try {
      const res = await window.api.pinClipboardImage()
      if (res.error) {
        toast({ kind: 'info', message: res.error })
      } else {
        toast({ kind: 'success', message: '已将剪贴板内容贴到屏幕' })
      }
    } catch (err) {
      toast({ kind: 'error', message: err instanceof Error ? err.message : String(err) })
    }
  }, [toast])

  const [launchingAction, setLaunchingAction] = useState<string | null>(null)

  const handleQuickNewNoteInMain = useCallback(async () => {
    if (launchingAction) return
    setLaunchingAction('newNote')
    try {
      await run('新建笔记', () => window.api.triggerGlobalShortcut('newNote'))
    } finally {
      setLaunchingAction(null)
    }
  }, [launchingAction, run])

  const handleOpenJsonPlugin = useCallback(async () => {
    if (launchingAction) return
    setLaunchingAction('json')
    try {
      const opened = await window.api.openPluginWindow('builtin.json-workbench')
      if (!opened) toast({ kind: 'error', message: '无法打开 JSON 工具，请检查插件是否已启用' })
    } catch (err) {
      toast({ kind: 'error', message: err instanceof Error ? err.message : '打开 JSON 工具失败' })
    } finally {
      setLaunchingAction(null)
    }
  }, [launchingAction, toast])

  const handleOpenDedupePlugin = useCallback(async () => {
    if (launchingAction) return
    setLaunchingAction('dedupe')
    try {
      const opened = await window.api.openPluginWindow('builtin.sql-escape')
      if (!opened) toast({ kind: 'error', message: '无法打开去重工具，请检查插件是否已启用' })
    } catch (err) {
      toast({ kind: 'error', message: err instanceof Error ? err.message : '打开去重工具失败' })
    } finally {
      setLaunchingAction(null)
    }
  }, [launchingAction, toast])

  const due = useMemo(() => reminders.reduce(
    (count, item) => count + Number(!item.isDone && item.remindAt !== null && item.remindAt <= now), 0
  ), [reminders, now])
  const date = new Date(now).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' })
  const tabs: Array<{ value: WidgetTab; label: string; icon: typeof ListTodo }> = [
    { value: 'tasks', label: '待办', icon: ListTodo },
    { value: 'memo', label: '闪念', icon: NotebookPen },
    { value: 'focus', label: '专注', icon: Timer }
  ]
  return (
    <div
      className="mv-widget-shell select-none h-full w-full overflow-hidden rounded-xl bg-window border border-separator-strong flex flex-col"
      data-page-guide-surface
      aria-busy={resizing}
    >
      {compact ? (
        <WidgetMiniBar controller={controller} due={due} onQuickAdd={quickAddFromMini} onCapture={handleQuickCapture} />
      ) : (
        <>
          <header className="titlebar-drag h-[46px] shrink-0 flex items-center gap-2 px-3 border-b border-separator bg-chrome">
            <div className="min-w-0 flex-1">
              <h1 className="text-body font-semibold truncate">桌面小工具</h1>
              <p className="text-caption text-tertiary truncate">{date}</p>
            </div>
            <div className="titlebar-no-drag flex items-center gap-0.5 shrink-0">
              <PageGuide guide={draft ? WIDGET_GUIDES.reminderEditor : settingsOpen ? WIDGET_GUIDES.settings : WIDGET_GUIDES[tab]}
                active={Boolean(state?.open) && !loading} />
              <IconButton
                label={state?.alwaysOnTop ? '取消窗口固定' : '固定窗口'}
                shortcut={shortcut('widgetPin')}
                active={state?.alwaysOnTop}
                onClick={() => void togglePinned()}
              >
                <Icon as={Pin} />
              </IconButton>
              {!draft && <>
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
                    setSettingsOpen(false)
                    void setCompact(true)
                  }}
                >
                  <Icon as={Minimize2} />
                </IconButton>
              </>}
              <CloseButton label="关闭小工具" onClick={close} />
            </div>
          </header>
          {!settingsOpen && !draft && (
            <div
              role="toolbar"
              aria-label="常用快捷操作"
              className="grid shrink-0 grid-cols-5 items-center gap-1 border-b border-separator/80 bg-list/70 px-2 py-1.5"
            >
              <Button
                variant="plain"
                size="xs"
                className="min-w-0 !h-auto !py-1.5 !px-1 !flex-col !gap-1 rounded-lg hover:bg-window hover:shadow-xs"
                title="区域截图与标注"
                onClick={() => void handleQuickCapture()}
              >
                <Icon as={Camera} size="sm" className="text-accent" />
                <span className="truncate text-caption leading-none">截图</span>
              </Button>
              <Button
                variant="plain"
                size="xs"
                className="min-w-0 !h-auto !py-1.5 !px-1 !flex-col !gap-1 rounded-lg hover:bg-window hover:shadow-xs"
                title="剪贴板图片贴屏"
                onClick={() => void handleQuickPinClipboard()}
              >
                <Icon as={ClipboardPaste} size="sm" className="text-warning" />
                <span className="truncate text-caption leading-none">贴屏</span>
              </Button>
              <Button
                variant="plain"
                size="xs"
                className="min-w-0 !h-auto !py-1.5 !px-1 !flex-col !gap-1 rounded-lg hover:bg-window hover:shadow-xs"
                disabled={launchingAction === 'newNote'}
                title="快速新建笔记"
                onClick={() => void handleQuickNewNoteInMain()}
              >
                <Icon as={FilePlus2} size="sm" className="text-success" />
                <span className="truncate text-caption leading-none">新笔记</span>
              </Button>
              <Button
                variant="plain"
                size="xs"
                className="min-w-0 !h-auto !py-1.5 !px-1 !flex-col !gap-1 rounded-lg hover:bg-window hover:shadow-xs"
                disabled={launchingAction === 'json'}
                title="JSON 格式化与数组去重"
                onClick={() => void handleOpenJsonPlugin()}
              >
                <Icon as={Braces} size="sm" className="text-accent" />
                <span className="truncate text-caption leading-none">JSON</span>
              </Button>
              <Button
                variant="plain"
                size="xs"
                className="min-w-0 !h-auto !py-1.5 !px-1 !flex-col !gap-1 rounded-lg hover:bg-window hover:shadow-xs"
                disabled={launchingAction === 'dedupe'}
                title="列表去重与 SQL 转义"
                onClick={() => void handleOpenDedupePlugin()}
              >
                <Icon as={ListFilter} size="sm" className="text-important" />
                <span className="truncate text-caption leading-none">去重</span>
              </Button>
            </div>
          )}
          {settingsOpen ? (
            <WidgetSettings controller={controller} onClose={() => setSettingsOpen(false)} />
          ) : draft ? (
            <WidgetReminderEditor
              mode={draft.item ? 'edit' : 'create'}
              initialTitle={draft.title ?? ''}
              initialDetail={draft.detail ?? ''}
              initialRemindAt={draft.remindAt ?? null}
              initialRepeatRule={draft.repeatRule}
              editingItem={draft.item}
              onSave={saveDraft}
              onCancel={() => setDraft(null)}
            />
          ) : (
            <>
              <div className="shrink-0 px-3 pt-2.5 pb-1">
                <div
                  role="tablist"
                  aria-label="小工具页签"
                  className="grid grid-cols-3 gap-0.5 rounded-lg bg-subtle/80 p-0.5 border border-separator/50"
                >
                  {tabs.map((item, index) => (
                    <button
                      key={item.value}
                      type="button"
                      role="tab"
                      aria-selected={tab === item.value}
                      aria-label={item.label}
                      id={`widget-tab-${item.value}`}
                      aria-controls="widget-tab-panel"
                      tabIndex={tab === item.value ? 0 : -1}
                      onClick={() => chooseTab(item.value)}
                      onKeyDown={(event) => {
                        const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
                        if (!step) return
                        event.preventDefault()
                        const next = (index + step + tabs.length) % tabs.length
                        chooseTab(tabs[next].value)
                        event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
                      }}
                      className="mv-widget-tab mv-keyboard-focus flex min-w-0 h-7 items-center justify-center gap-1.5 rounded-md text-footnote font-medium"
                    >
                      <Icon as={item.icon} size="sm" />
                      <span className="truncate tabular-nums">
                        {item.value === 'focus' ? <FocusTabLabel focus={focus} paused={controller.paused} state={state} /> : item.label}
                      </span>
                      {item.value === 'tasks' && due > 0 && <span className="text-caption text-danger tabular-nums font-semibold">{due}</span>}
                    </button>
                  ))}
                </div>
              </div>
              <div id="widget-tab-panel" role="tabpanel" aria-labelledby={`widget-tab-${tab}`} className="flex min-h-0 flex-1 flex-col">
              {failed && (
                <div className="mx-3 mt-2 shrink-0 rounded-md bg-danger-soft px-2.5 py-1 text-danger flex items-center justify-between gap-2 text-footnote" role="alert">
                  读取笔记仓库失败
                  <Button variant="link" onClick={() => void reload()}>重试</Button>
                </div>
              )}
              {loading && tab !== 'focus' ? (
                <LaunchLoadingOverlay compact title="桌面小工具" subtitle="正在同步待办与闪念…" />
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
                  key={vaultPath}
                  controller={controller}
                  openDraft={openDraft}
                  inputRef={quickInput}
                  quickDraft={quickDraft}
                  setQuickDraft={setQuickDraft}
                  saving={savingQuick}
                  setSaving={setSavingQuick}
                />
              ) : tab === 'memo' ? (
                <WidgetMemos key={vaultPath} controller={controller} openDraft={openDraft} text={memoDraft} setText={setMemoDraft} saving={savingMemo} setSaving={setSavingMemo} />
              ) : (
                <WidgetFocus controller={controller} />
              )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  )
}

export default WidgetShell
