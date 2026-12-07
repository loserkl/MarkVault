import { useEffect, useState } from 'react'
import { ArrowUpToLine, BellRing, ExternalLink, Settings2 } from 'lucide-react'
import { Button, Card, DropdownSelect, Icon, Kbd, Switch, TextField } from '../../ui'
import { usePref } from '../../utils/prefs'
import type { NotificationPreferences } from '@shared/types'
import type { WidgetController } from './useWidget'

export function WidgetSettings({
  controller,
  onClose
}: {
  controller: WidgetController
  onClose: () => void
}) {
  const { state, prefs, updatePrefs, updateWidget, run } = controller
  const [defaultTab, setDefaultTab] = usePref('widgetDefaultTab')
  const [shortcut, setShortcut] = useState(state?.shortcut ?? 'Alt+Shift+Space')
  useEffect(() => setShortcut(state?.shortcut ?? 'Alt+Shift+Space'), [state?.shortcut])
  const notificationRows: Array<{ key: keyof NotificationPreferences; label: string; description: string }> =
    [
      { key: 'systemNotification', label: '系统通知', description: '使用系统通知中心提醒' },
      { key: 'floatingPopup', label: '悬浮弹窗', description: '到期时显示提醒卡片' },
      { key: 'soundEnabled', label: '提醒声音', description: '播放通知提示音' }
    ]
  return (
    <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3 space-y-3 mv-view-enter">
      <div className="flex items-center justify-between">
        <h2 className="text-headline">小工具设置</h2>
        <Button variant="link" onClick={onClose}>
          完成
        </Button>
      </div>
      <Card className="mv-widget-capture p-3 space-y-3" title="提醒与通知">
        {notificationRows.map((row) => (
          <div key={row.key} className="flex items-center justify-between gap-2">
            <div>
              <div className="text-body font-medium">{row.label}</div>
              <div className="text-caption text-tertiary">{row.description}</div>
            </div>
            <Switch
              ariaLabel={row.label}
              checked={prefs[row.key]}
              onChange={(value) => void updatePrefs({ [row.key]: value })}
            />
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <Button
            icon={<Icon as={BellRing} size="sm" />}
            onClick={() => void run('测试提醒', () => window.api.testNotification(), '已发送测试提醒')}
          >
            测试弹窗通知
          </Button>
          <Button
            variant="plain"
            icon={<Icon as={Settings2} size="sm" />}
            onClick={() => void run('打开系统通知设置', () => window.api.openOsNotificationSettings())}
          >
            系统通知权限
          </Button>
        </div>
      </Card>
      <Card title="窗口与快捷键" className="mv-widget-capture p-3 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-body">默认打开页签</span>
          <DropdownSelect
            size="sm"
            value={defaultTab}
            className="w-28"
            options={[
              { value: 'tasks', label: '待办' },
              { value: 'memo', label: '闪念' },
              { value: 'focus', label: '专注' }
            ]}
            onChange={(value) => setDefaultTab(value as typeof defaultTab)}
          />
        </div>
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-body">失焦自动隐藏</p>
            <p className="text-caption text-tertiary">从托盘打开且窗口未固定时生效</p>
          </div>
          <Switch
            ariaLabel="失焦自动隐藏"
            checked={state?.autoHide ?? true}
            onChange={(value) => void updateWidget({ autoHide: value })}
          />
        </div>
        <div>
          <TextField
            label="全局快捷键"
            value={shortcut}
            onChange={(event) => setShortcut(event.target.value)}
            error={state?.shortcutOk === false ? '快捷键被占用或不可用，请更换组合' : undefined}
          />
          <Button className="mt-2" variant="secondary" onClick={() => void updateWidget({ shortcut })}>
            应用快捷键
          </Button>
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
            贴靠顶栏
          </Button>
          <Button
            variant="plain"
            icon={<Icon as={ExternalLink} size="sm" />}
            onClick={() => void run('显示主窗口', () => window.api.showMainWindow())}
          >
            显示主窗口
          </Button>
        </div>
      </Card>
      <Card title="快捷键" className="mv-widget-capture p-3 space-y-2 text-footnote text-secondary">
        {[
          ['切换页签', 'Mod+1 / 2 / 3'],
          ['快速添加', 'Mod+N'],
          ['开始 / 暂停', 'Space'],
          ['迷你条', 'Mod+Shift+M'],
          ['固定窗口', 'Mod+Shift+P'],
          ['返回 / 隐藏', 'Esc']
        ].map(([label, keys]) => (
          <div key={label} className="flex items-center justify-between gap-1">
            <span>{label}</span>
            <Kbd keys={keys} />
          </div>
        ))}
      </Card>
    </div>
  )
}
