import { shortcut } from '../../data/shortcuts'
import { Camera, ExternalLink, Maximize2, Pause, Play, Plus, X } from 'lucide-react'
import { Icon, IconButton } from '../../ui'
import { formatFriendlyRemindTime } from '../SmartTimePicker'
import type { WidgetController } from './useWidget'

export function WidgetMiniBar({
  controller,
  onQuickAdd
}: {
  controller: WidgetController
  onQuickAdd?: () => void
}) {
  const { focus, time, paused, reminders, now, loading, failed, setCompact, startPause, close } = controller
  const pending = reminders.filter((item) => !item.isDone)
  const due = pending.filter((item) => item.remindAt !== null && item.remindAt <= now).length
  const next = pending
    .filter((item) => item.remindAt !== null && item.remindAt > now)
    .sort((a, b) => a.remindAt! - b.remindAt!)[0]
  const label =
    focus.running || paused
      ? `${paused ? '⏸' : focus.kind === 'break' ? '休息中' : '专注中'} · ${time}${
          focus.label ? ` · ${focus.label}` : ''
        }`
      : loading
      ? '正在加载…'
      : failed
      ? '加载失败'
      : due
      ? `${due} 项提醒已到期`
      : next
      ? `${formatFriendlyRemindTime(next.remindAt!, now)} ${next.title}`
      : `${pending.length} 项待办`
  return (
    <div
      className="mv-widget-mini titlebar-drag flex h-full items-center gap-2 px-2.5 rounded-xl bg-window"
      onDoubleClick={(event) => {
        if (!(event.target as Element).closest('button')) void setCompact(false)
      }}
    >
      <span
        className={`h-2 w-2 rounded-full shrink-0 ${
          focus.running || paused ? 'bg-accent' : due ? 'bg-danger' : 'bg-success'
        }`}
      />
      <span
        className="min-w-0 flex-1 truncate text-footnote font-medium text-primary tabular-nums"
        title={`${label}（拖动可移动，双击展开）`}
      >
        {label}
      </span>
      <div className="flex items-center gap-0.5 titlebar-no-drag shrink-0">
        {onQuickAdd && (
          <IconButton nativeTooltip size="xs" label="快速新建待办" shortcut={shortcut('widgetAdd')} onClick={onQuickAdd}>
            <Icon as={Plus} size="sm" />
          </IconButton>
        )}
        <IconButton
          nativeTooltip
          size="xs"
          label="立即截图"
          shortcut={shortcut('screenshotPin')}
          onClick={() => void window.api.startInteractiveCapture({ restoreMainAfter: false })}
        >
          <Icon as={Camera} size="sm" />
        </IconButton>
        <IconButton
          nativeTooltip
          size="xs"
          label="回到主窗口"
          onClick={() => void window.api.showMainWindow()}
        >
          <Icon as={ExternalLink} size="sm" />
        </IconButton>
        <IconButton
          nativeTooltip
          size="xs"
          label={focus.running ? '暂停专注计时' : paused ? '继续专注计时' : '开始专注计时'}
          onClick={() => void startPause()}
        >
          <Icon as={focus.running ? Pause : Play} size="sm" />
        </IconButton>
        <IconButton
          nativeTooltip
          size="xs"
          label="展开小工具"
          shortcut={shortcut('widgetMini')}
          onClick={() => void setCompact(false)}
        >
          <Icon as={Maximize2} size="sm" />
        </IconButton>
        <IconButton nativeTooltip size="xs" label="关闭小工具" shortcut="Esc" onClick={close}>
          <Icon as={X} size="sm" />
        </IconButton>
      </div>
    </div>
  )
}
