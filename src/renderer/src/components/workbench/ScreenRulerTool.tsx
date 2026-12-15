import { useEffect, useState } from 'react'
import { Crosshair, Ruler, X } from 'lucide-react'
import type { RulerAction, RulerState } from '@shared/rulerWindow'
import { Button, TextField } from '../../ui'
import { WorkbenchLayout, type WorkbenchToolProps } from './WorkbenchLayout'

export default function ScreenRulerTool(tool: WorkbenchToolProps) {
  const [state, update] = useState<RulerState>()
  const [busy, wait] = useState(false)
  const [root, edit] = useState('16')
  useEffect(() => {
    const apply = (s: RulerState) => { update(s); edit(String(s.rootSize)) }
    const off = window.api.onRulerChanged(apply)
    window.api.rulerState().then(apply).catch(() => tool.onToast('无法读取标尺设置', 'error'))
    return off
  }, [])
  async function run(action: RulerAction) {
    wait(true)
    try {
      const next = await window.api.rulerAction(action)
      update(next)
      if (next.error) tool.onToast(next.error, 'error')
    } catch (error) {
      tool.onToast(error instanceof Error ? error.message : '暂时无法使用屏幕标尺', 'error')
    } finally { wait(false) }
  }
  const prefs = (patch: Partial<RulerState>) => run({ type: 'prefs', patch })
  return (
    <WorkbenchLayout {...tool} title="屏幕标尺" icon={<Ruler size={17} />}
      statusBar={state?.mode ? '测量中 · 按 Esc 退出' : '悬浮直尺无需屏幕录制权限'}
      actions={state?.mode && <Button variant="plain" icon={<X size={14} />} onClick={() => run({ type: 'close' })}>结束测量</Button>}>
      <section data-guide-target="ruler-start" className="grid gap-3">
        {(['bar', 'inspect'] as const).map(mode => {
          const bar = mode === 'bar'
          const Icon = bar ? Ruler : Crosshair
          return (
            <div key={mode} className="flex items-center gap-3 rounded-xl border border-separator bg-subtle p-3">
              <div className="rounded-lg bg-accent-soft p-2 text-accent"><Icon size={19} /></div>
              <div className="min-w-0 flex-1">
                <h3 className="text-body font-semibold">{bar ? '悬浮直尺' : '全屏冻结测距'}</h3>
                <p className="mt-1 text-caption text-secondary leading-relaxed">
                  {bar ? '拖动两端伸缩，单击标记，双击复制。R 旋转，方向键微调。' : '自动吸附边缘，拖框测面积，按 Shift 拖动测距离。C 复制色值，P 贴屏。'}
                </p>
              </div>
              <Button variant={state?.preferred === mode ? 'primary' : 'secondary'} disabled={!state || busy}
                onClick={() => run({ type: 'open', mode })}>{state?.mode === mode ? '显示' : '打开'}</Button>
            </div>
          )
        })}
      </section>
      {state?.error && <p role="alert" className="text-caption text-danger">{state.error}</p>}
      <section data-guide-target="ruler-settings" className="space-y-3 text-footnote">
        <h3 className="font-semibold">快捷键启动方式</h3>
        <div className="grid grid-cols-3 gap-1.5">
          {(['bar', 'inspect', 'panel'] as const).map((preferred, i) => (
            <Button key={preferred} disabled={!state || busy} pressed={state?.preferred === preferred}
              onClick={() => prefs({ preferred })}>{['悬浮直尺', '冻结测距', '先选模式'][i]}</Button>
          ))}
        </div>
        <div className="border-t border-separator pt-3 flex items-center justify-between gap-2">
          <span className="font-semibold">直尺单位</span>
          <div className="flex gap-1">{(['px', 'phys', 'pt', 'rem'] as const).map(unit => (
            <Button size="sm" disabled={!state || busy} key={unit} pressed={state?.unit === unit}
              onClick={() => prefs({ unit })}>{unit === 'phys' ? '物理像素' : unit}</Button>
          ))}</div>
        </div>
        {state?.unit === 'rem' && <label className="flex items-center justify-between">
          根字号（px）
          <TextField type="number" min={1} max={128} className="w-24" value={root} onChange={e => edit(e.target.value)}
            onBlur={() => {
              const n = Number(root)
              if (n >= 1 && n <= 128) void prefs({ rootSize: n })
              else edit(String(state.rootSize))
            }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
        </label>}
        <div className="flex items-center gap-3">
          <span className="font-semibold mr-auto">直尺不透明度</span>
          <input aria-label="直尺不透明度" type="range" min={40} max={95} step={5} disabled={!state}
            value={Math.round((state?.opacity ?? 0.9) * 100)}
            onChange={e => prefs({ opacity: Number(e.target.value) / 100 })} />
          <span className="tabular-nums text-secondary">{Math.round((state?.opacity ?? 0.9) * 100)}%</span>
        </div>
        <p className="text-caption text-tertiary leading-relaxed">冻结测距只截取鼠标所在屏幕，关闭时释放画面。请确认画面内容后再复制或贴屏。</p>
      </section>
    </WorkbenchLayout>
  )
}
