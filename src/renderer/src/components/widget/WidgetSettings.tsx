// 系统通知和窗口配置由主进程保存，默认页签属于本机偏好。
import { SHORTCUTS } from '../../data/shortcuts'
import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowUpToLine, BellRing, ExternalLink, Keyboard, Settings2 } from 'lucide-react'
import { Button, Card, DropdownSelect, Icon, Kbd, SegmentedControl, Switch, TextField, formatShortcut } from '../../ui'
import { usePref } from '../../utils/prefs'
import { keyboardEventToAccelerator, mouseEventToAccelerator } from '../../utils/hotkeyAccelerator'
import type { WidgetNoteTaskScope } from '@shared/types'
import type { WidgetController } from './useWidget'

const IS_MAC = typeof navigator !== 'undefined' && navigator.platform.includes('Mac')
const DEFAULT_WIDGET_SHORTCUT = IS_MAC ? 'Alt+Shift+Space' : 'Control+Alt+Space'

export function WidgetSettings({
  controller,
  onClose
}: {
  controller: WidgetController
  onClose: () => void
}) {
  const { state, prefs, updatePrefs, updateWidget, run, noteTaskScope, setNoteTaskScope, mutedTaskNoteIds, clearMutedTaskNotes, toast } = controller
  const [defaultTab, setDefaultTab] = usePref('widgetDefaultTab')
  const [shortcut, setShortcut] = useState(state?.shortcut ?? DEFAULT_WIDGET_SHORTCUT)
  const [recording, setRecording] = useState(false)
  useEffect(() => setShortcut(state?.shortcut ?? DEFAULT_WIDGET_SHORTCUT), [state?.shortcut])
  useEffect(() => {
    if (!recording) return
    void window.api.setGlobalShortcutsPaused(true).catch(() => undefined)
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape' || event.code === 'Escape') {
        setRecording(false)
        return
      }
      const accel = keyboardEventToAccelerator(event, IS_MAC)
      if (!accel) return
      setRecording(false)
      setShortcut(accel)
      void window.api
        .setGlobalShortcutsPaused(false)
        .catch(() => undefined)
        .then(() => updateWidget({ shortcut: accel }))
    }
    const onMouseCapture = (event: MouseEvent) => {
      const accel = mouseEventToAccelerator(event, IS_MAC)
      if (!accel) return
      event.preventDefault()
      event.stopPropagation()
      setRecording(false)
      setShortcut(accel)
      void window.api
        .setGlobalShortcutsPaused(false)
        .catch(() => undefined)
        .then(() => updateWidget({ shortcut: accel }))
    }
    const onBlur = () => setRecording(false)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('mousedown', onMouseCapture, true)
    window.addEventListener('auxclick', onMouseCapture, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('mousedown', onMouseCapture, true)
      window.removeEventListener('auxclick', onMouseCapture, true)
      window.removeEventListener('blur', onBlur)
      void window.api.setGlobalShortcutsPaused(false).catch(() => undefined)
    }
  }, [recording, updateWidget])
  const notificationRows: Array<{
    key: 'systemNotification' | 'floatingPopup' | 'soundEnabled'
    label: string
    description: string
  }> = [
    { key: 'systemNotification', label: '系统通知', description: '显示在系统通知中心' },
    { key: 'floatingPopup', label: '桌面悬浮提醒', description: '在其他应用上方显示，不抢输入焦点' },
    { key: 'soundEnabled', label: '提示音', description: '同一次提醒只播放一次' }
  ]
  const bothVisualOff = !prefs.systemNotification && !prefs.floatingPopup
  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="shrink-0 flex items-center justify-between gap-2 border-b border-separator px-3 py-2">
        <Button variant="plain" size="sm" icon={<Icon as={ArrowLeft} size="sm" />} onClick={onClose}>
          返回
        </Button>
        <h2 className="text-footnote font-semibold text-primary">小工具设置</h2>
        <span className="w-12 shrink-0" aria-hidden="true" />
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3 space-y-3">
        <Card className="space-y-3 p-3" title="提醒与通知">
          {notificationRows.map((row) => (
            <label key={row.key} className="flex items-center justify-between gap-2 cursor-pointer select-none">
              <div className="min-w-0 flex-1">
                <div className="text-body font-medium">{row.label}</div>
                <div className="text-caption text-tertiary">{row.description}</div>
              </div>
              <Switch
                ariaLabel={row.label}
                checked={prefs[row.key]}
                onChange={(value) => void updatePrefs({ [row.key]: value })}
              />
            </label>
          ))}
          {prefs.floatingPopup && (() => {
            const presetSec = prefs.floatingAutoCloseSeconds ?? 5
            const baseOptions = [
              { value: '5', label: '5秒' },
              { value: '10', label: '10秒' },
              { value: '20', label: '20秒' },
              { value: '0', label: '手动' }
            ]
            const valStr = String(presetSec)
            const options = baseOptions.some((o) => o.value === valStr)
              ? baseOptions
              : [{ value: valStr, label: `${presetSec}秒` }, ...baseOptions]
            return (
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <div className="text-caption text-secondary shrink-0">自动关闭</div>
                <SegmentedControl<string>
                  size="sm"
                  label="悬浮提醒自动关闭时长"
                  value={valStr}
                  onChange={(v) => void updatePrefs({ floatingAutoCloseSeconds: Number(v) })}
                  options={options}
                />
              </div>
            )
          })()}
          {bothVisualOff && (
            <p className="rounded-md bg-subtle px-2.5 py-1.5 text-caption text-secondary">
              系统通知与桌面悬浮提醒均已关闭，到期事项仍可在待办列表查看。
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              icon={<Icon as={BellRing} size="sm" />}
              onClick={() => void run('测试通知', () => window.api.testNotification(), '已发送测试请求')}
            >
              测试通知
            </Button>
            <Button
              variant="plain"
              icon={<Icon as={Settings2} size="sm" />}
              onClick={() => void run('打开系统通知设置', () => window.api.openOsNotificationSettings())}
            >
              系统通知权限
            </Button>
            <Button
              variant="link"
              size="sm"
              onClick={() => void run('打开完整设置', () => window.api.openMainSettings('notifications'))}
            >
              完整通知与间隔默认值 →
            </Button>
          </div>
        </Card>
        <Card title="笔记中的待办" className="space-y-2.5 p-3">
          <div className="space-y-1.5">
            <div className="text-body font-medium">同步范围</div>
            <SegmentedControl<WidgetNoteTaskScope>
              fullWidth
              size="sm"
              label="笔记待办同步范围"
              value={noteTaskScope}
              onChange={setNoteTaskScope}
              options={[
                { value: 'off', label: '关闭' },
                { value: 'today', label: '仅今日日记' },
                { value: 'all', label: '全部笔记' }
              ]}
            />
            <p className="text-caption text-tertiary">
              {noteTaskScope === 'off'
                ? '仅显示你主动创建的待办与提醒'
                : noteTaskScope === 'today'
                  ? '仅同步今日日记中的未完成任务（推荐）'
                  : '同步全库笔记任务（已自动排除模板与欢迎笔记）'}
            </p>
          </div>
          {mutedTaskNoteIds.length > 0 && (
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-separator text-caption">
              <span className="text-secondary">已屏蔽 {mutedTaskNoteIds.length} 篇笔记的待办</span>
              <Button
                variant="plain"
                size="xs"
                onClick={() => {
                  clearMutedTaskNotes()
                  toast({ kind: 'info', message: '已恢复所有被屏蔽的笔记待办' })
                }}
              >
                恢复全部
              </Button>
            </div>
          )}
        </Card>
        <Card title="窗口与快捷键" className="space-y-3 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-body shrink-0">默认打开页签</span>
            <DropdownSelect
              size="sm"
              value={defaultTab}
              ariaLabel="默认打开页签"
              className="!w-28 shrink-0"
              align="right"
              options={[
                { value: 'tasks', label: '待办' },
                { value: 'memo', label: '闪念' },
                { value: 'focus', label: '专注' }
              ]}
              onChange={(value) => setDefaultTab(value as typeof defaultTab)}
            />
          </div>
          <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
            <div className="min-w-0 flex-1">
              <p className="text-body">失焦自动隐藏</p>
              <p className="text-caption text-tertiary">从托盘打开且窗口未固定时生效</p>
            </div>
            <Switch
              ariaLabel="失焦自动隐藏"
              checked={state?.autoHide ?? true}
              onChange={(value) => void updateWidget({ autoHide: value })}
            />
          </label>
          <div data-hotkey-recording={recording ? 'true' : undefined}>
            <TextField
              label="全局快捷键"
              data-guide-target="widget-shortcut"
              value={shortcut}
              onChange={(event) => setShortcut(event.target.value)}
              error={state?.shortcutOk === false ? '快捷键被占用或不可用，请更换组合' : undefined}
            />
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                variant={recording ? 'primary' : 'secondary'}
                size="sm"
                className="max-w-full"
                icon={<Icon as={Keyboard} size="sm" />}
                onClick={() => setRecording((v) => !v)}
              >
                <span className="truncate">
                  {recording ? '请按下组合键（Esc 取消）' : `点击录制（${formatShortcut(shortcut, IS_MAC)}）`}
                </span>
              </Button>
              <Button variant="secondary" size="sm" onClick={() => void updateWidget({ shortcut })}>
                应用
              </Button>
            </div>
          </div>
          <div className="flex flex-wrap gap-1">
            <Button
              variant="plain"
              icon={<Icon as={ArrowUpToLine} size="sm" />}
              onClick={async () => {
                await run('贴靠托盘', () => window.api.dockWidgetToTray())
                onClose()
              }}
            >
              {IS_MAC ? '贴靠顶栏' : '贴靠托盘'}
            </Button>
            <Button
              variant="plain"
              icon={<Icon as={ExternalLink} size="sm" />}
              onClick={() => void run('显示主窗口', () => window.api.showMainWindow())}
            >
              打开主窗口
            </Button>
          </div>
        </Card>
        <Card title="快捷键" className="space-y-2 p-3 text-footnote text-secondary">
          {SHORTCUTS.filter((item) => item.group === '小工具').map(({id, label, keys}) => (
            <div key={id} className="flex items-center justify-between gap-2 min-w-0"><span className="truncate">{label}</span><Kbd keys={keys} /></div>
          ))}
        </Card>
      </div>
    </div>
  )
}
