import { useEffect, useState } from 'react'
import { Coffee, Monitor, Moon, Power } from 'lucide-react'
import { awakeLabel, deadline, type AwakeMode, type AwakeState } from '@shared/keepAwake'
import { Button, Switch, TextField } from '../../ui'
import { WorkbenchLayout, type WorkbenchToolProps } from './WorkbenchLayout'
import { useToolVisible } from './useToolVisible'

export default function KeepAwakeTool(tool: WorkbenchToolProps) {
  const visible = useToolVisible()
  const [state, set] = useState<AwakeState>()
  const [mode, setMode] = useState<AwakeMode>('prevent-display-sleep')
  const [preset, choose] = useState<string | number>(60)
  const [minutes, input] = useState('45')
  const [time, at] = useState('18:30')
  const [now, tick] = useState(Date.now)
  const [busy, wait] = useState(false)
  const duration = preset === 'until' ? time : preset === 'custom' ? Number(minutes) : preset
  const active = !!state?.active
  useEffect(() => {
    if (!visible) return
    tick(Date.now())
    let live = true
    window.api
      .keepAwakeState()
      .then((s) => {
        if (live) {
          set(s)
          setMode(s.mode)
        }
      })
      .catch(() => tool.onToast('无法读取电源状态', 'error'))
    const unsub = window.api.onKeepAwakeChanged(set)
    return () => {
      live = false
      unsub()
    }
  }, [visible])
  useEffect(() => {
    if (!visible || !state?.until) return
    tick(Date.now())
    const id = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(id)
  }, [visible, state?.until])
  async function run(action: () => Promise<AwakeState>) {
    wait(true)
    try {
      set(await action())
    } catch {
      tool.onToast('请检查时长和系统电源设置', 'error')
    } finally {
      wait(false)
    }
  }
  const screen = mode === 'prevent-display-sleep'
  return (
    <WorkbenchLayout {...tool} title="防止休眠" icon={<Coffee size={17} />}>
      <section className="flex items-center justify-between gap-3 rounded-xl border border-separator bg-subtle p-4">
        <div>
          <div className="text-footnote text-secondary">
            {active ? (state?.until ? '剩余时间' : '防止休眠') : '当前状态'}
          </div>
          <div className="text-display tabular-nums font-semibold">
            {active ? awakeLabel(state!.until, now) : '未开启'}
          </div>
        </div>
        <Button
          variant={active ? 'secondary' : 'primary'}
          size="lg"
          icon={<Power size={15} />}
          disabled={!state || busy}
          onClick={() =>
            run(() => (active ? window.api.stopKeepAwake() : window.api.startKeepAwake({ mode, duration })))
          }
        >
          {active ? '停止' : '开启'}
        </Button>
      </section>
      <section data-guide-target="awake-mode" className="space-y-2">
        <div className="grid grid-cols-2 gap-2">
          <Button
            size="lg"
            pressed={screen}
            disabled={active}
            icon={<Monitor size={16} />}
            onClick={() => setMode('prevent-display-sleep')}
          >
            保持亮屏
          </Button>
          <Button
            size="lg"
            pressed={!screen}
            disabled={active}
            icon={<Moon size={16} />}
            onClick={() => setMode('prevent-app-suspension')}
          >
            后台运行
          </Button>
        </div>
        <p className="text-caption text-secondary">
          {screen ? '适合演示与会议，屏幕保持常亮。' : '适合下载与同步，允许屏幕自动熄灭。'}合盖仍可能休眠。
        </p>
      </section>
      <section data-guide-target="awake-duration" className="space-y-2">
        <h3 className="font-semibold text-body">保持时长</h3>
        <div className="grid grid-cols-4 gap-1.5">
          {(['continuous', 15, 30, 60, 120, 240, 'custom', 'until'] as const).map((p, i) => (
            <Button
              key={p}
              className="rounded-full"
              size="sm"
              disabled={active}
              pressed={p === preset}
              onClick={() => choose(p)}
            >
              {['持续', '15 分钟', '30 分钟', '1 小时', '2 小时', '4 小时', '自定义', '到时刻'][i]}
            </Button>
          ))}
        </div>
        {preset === 'custom' && (
          <TextField
            type="number"
            label="分钟（1–720）"
            min={1}
            max={720}
            disabled={active}
            value={minutes}
            onChange={(e) => input(e.target.value)}
          />
        )}
        {preset === 'until' && (
          <TextField
            type="time"
            label={
              time && new Date(deadline(time)!).toDateString() !== new Date().toDateString()
                ? '明天停止'
                : '今天停止'
            }
            disabled={active}
            value={time}
            onChange={(e) => at(e.target.value)}
          />
        )}
      </section>
      <div className="border-t border-separator pt-3 flex justify-between items-center text-body">
        改用电池时自动停止
        <Switch
          ariaLabel="改用电池时自动停止"
          checked={!!state?.stopOnBattery}
          disabled={!state || busy}
          onChange={(v) => run(() => window.api.keepAwakePrefs(v))}
        />
      </div>
      <p className="text-caption text-tertiary">关闭此窗口后继续运行，可从托盘菜单停止。退出应用后自动结束。</p>
    </WorkbenchLayout>
  )
}
