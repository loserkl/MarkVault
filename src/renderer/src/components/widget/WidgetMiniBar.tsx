// 收起后展示最近待办和计时状态，快捷操作复用完整小工具。
import { useMemo } from 'react'
import { shortcut } from '../../data/shortcuts'
import { Camera, CircleDot, ExternalLink, Maximize2, Pause, Play, Plus, X } from 'lucide-react'
import { Icon, IconButton } from '../../ui'
import { formatFriendlyRemindTime } from '../SmartTimePicker'
import { formatFocusCountdown, useFocusCountdown, type WidgetController } from './useWidget'

export function WidgetMiniBar({
  controller,
  due,
  onQuickAdd,
  onCapture
}: {
  controller: WidgetController
  due: number
  onQuickAdd: () => void
  onCapture: () => void
}) {
  const { state, focus, paused, reminders, now, loading, failed, hasVault, setCompact, startPause, close, run } = controller
  const seconds = useFocusCountdown(focus, state?.open ?? true)
  const { pending, next } = useMemo(() => ({
    pending: reminders.reduce((count, item) => count + Number(!item.isDone), 0),
    next: reminders.find((item) => !item.isDone && item.remindAt !== null && item.remindAt > now)
  }), [reminders, now])
  const label =
    focus.running || paused
      ? `${paused ? '已暂停' : focus.kind === 'break' ? '休息中' : '专注中'} · ${formatFocusCountdown(seconds)}${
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
      : hasVault
      ? `${pending} 项待办`
      : '尚未打开仓库'
  return (
    <div
      className={`mv-widget-mini titlebar-drag flex h-full items-center gap-1.5 px-2 ${
        typeof navigator !== 'undefined' && /win/i.test(navigator.platform) ? 'rounded-none' : 'rounded-xl'
      } bg-window`}
      onDoubleClick={(event) => {
        if (!(event.target as Element).closest('button')) void setCompact(false)
      }}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full shrink-0 ${
          focus.running || paused ? 'bg-accent' : due ? 'bg-danger' : hasVault && !failed ? 'bg-success' : 'bg-separator-strong'
        }`}
      />
      <span
        className="min-w-0 flex-1 truncate text-caption font-medium text-primary tabular-nums"
        title={`${label}（拖动可移动，双击展开）`}
      >
        {label}
      </span>
      <div className="flex items-center gap-0.5 titlebar-no-drag shrink-0">
        <IconButton nativeTooltip size="xs" label="快速新建待办" shortcut={shortcut('widgetAdd')} onClick={onQuickAdd}>
          <Icon as={Plus} size="sm" />
        </IconButton>
        <IconButton
          nativeTooltip
          size="xs"
          label="立即截图"
          shortcut={shortcut('screenshotPin')}
          onClick={onCapture}
        >
          <Icon as={Camera} size="sm" />
        </IconButton>
        <IconButton
          nativeTooltip
          size="xs"
          label="回到主窗口"
          onClick={() => void run('显示主窗口', () => window.api.showMainWindow())}
        >
          <Icon as={ExternalLink} size="sm" />
        </IconButton>
        <IconButton
          nativeTooltip
          size="xs"
          label={focus.running ? '暂停专注计时' : paused ? '继续专注计时' : focus.kind === 'break' ? '开始休息' : '开始专注计时'}
          onClick={() => void startPause()}
        >
          <Icon as={focus.running ? Pause : Play} size="sm" />
        </IconButton>
        <IconButton
          nativeTooltip
          size="xs"
          label="收成悬浮球"
          onClick={() => void window.api.openOrb({ hideWidget: true })}
        >
          <Icon as={CircleDot} size="sm" />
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
