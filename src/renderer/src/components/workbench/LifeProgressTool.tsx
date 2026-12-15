import { useEffect, useMemo, useRef, useState } from 'react'
import { Copy, Download, FilePlus, Hourglass, Pencil, Plus, Settings2, Trash2 } from 'lucide-react'
import {
  calendarProgress, civilDate, dayNumber, gridCell, gridPeriod, lifeProgress, shiftMonths,
  type GridColumns, type Milestone
} from '@shared/lifeProgress'
import { lifePalette as palette } from '@shared/lifeProgressPalette'
import { Button, DateField, EmptyState, IconButton, Popover, SegmentedControl, Switch, TextField } from '../../ui'
import { WorkbenchErrorBanner, WorkbenchLayout, formatWorkbenchError, type WorkbenchToolProps } from './WorkbenchLayout'
import { exportCalendarImage, useCalendarData } from './useCalendarData'

interface Profile {
  birth: string
  lifespan: number
  monday: boolean
  workHours: boolean
  from: string
  to: string
  columns: GridColumns
  milestones: Milestone[]
}
const defaults: Profile = {
  birth: '', lifespan: 80, monday: true, workHours: false, from: '09:00', to: '18:00', columns: 52, milestones: []
}
const percent = (value: number) => (value * 100).toFixed(2) + '%'
const box = 'min-w-0 rounded-xl border border-separator bg-elevated p-4 shadow-xs'
function validProfile(p: Profile) {
  try {
    if (p.birth) dayNumber(p.birth)
    if (p.workHours) calendarProgress(new Date(), p.monday, [p.from, p.to])
    return Number.isInteger(p.lifespan) && p.lifespan >= 50 && p.lifespan <= 120 &&
      (p.columns === 12 || p.columns === 52) && Array.isArray(p.milestones) &&
      p.milestones.every(item => typeof item.title === 'string' && Number.isFinite(dayNumber(item.date)))
  } catch { return false }
}

const gridWidth = 832
const rowHeight = 14
const gutter = 48

function drawGrid(ctx: CanvasRenderingContext2D, profile: Profile, today: string, dark: boolean) {
  const { birth, columns, lifespan, milestones } = profile
  const current = gridCell(birth, today, columns)
  const points = new Set(milestones.map(item => gridCell(birth, item.date, columns)))
  const width = gridWidth / columns
  const empty = dark ? palette.futureDark : palette.future
  ctx.font = '18px sans-serif'
  ctx.textBaseline = 'middle'
  for (let age = 0; age < lifespan; age++) {
    const y = age * rowHeight
    if (age % 10 === 0) {
      ctx.fillStyle = dark ? palette.future : palette.muted
      ctx.fillText(String(age), 0, y + 9)
    }
    const stage = palette.stages[age < 18 ? 0 : age < 35 ? 1 : age < 60 ? 2 : 3]
    for (let col = 0; col < columns; col++) {
      const i = age * columns + col
      ctx.fillStyle = points.has(i) ? palette.milestone : i === current ? palette.current : i < current ? stage : empty
      ctx.fillRect(gutter + Math.round(col * width), y + 1, Math.floor(width) - 3, rowHeight - 3)
    }
  }
}

function LifeGrid({ profile, today, visible }: { profile: Profile; today: string; visible: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [hover, setHover] = useState('')
  const { birth, columns, lifespan, milestones } = profile
  useEffect(() => {
    const el = canvas.current
    if (!el || !visible) return
    function paint() {
      if (!el) return
      el.width = gridWidth + gutter
      el.height = lifespan * rowHeight
      const ctx = el.getContext('2d')
      if (ctx) drawGrid(ctx, profile, today, document.documentElement.classList.contains('dark'))
    }
    paint()
    const observer = new MutationObserver(paint)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => {
      observer.disconnect()
      el.width = el.height = 0
    }
  }, [profile, lifespan, today, visible])
  return <>
    <canvas className="my-3 block w-full cursor-crosshair" ref={canvas} aria-label="人生进度网格"
      onMouseLeave={() => setHover('')} onMouseMove={e => {
        const rect = e.currentTarget.getBoundingClientRect()
        const x = ((e.clientX - rect.left) / rect.width * (gridWidth + gutter) - gutter) / gridWidth
        const age = Math.floor((e.clientY - rect.top) / rect.height * lifespan)
        if (x < 0 || x >= 1 || age < 0 || age >= lifespan) return setHover('')
        const { from, to } = gridPeriod(birth, age, Math.floor(x * columns), columns)
        const titles = milestones.filter(m => m.date >= from && m.date <= to).map(m => m.title)
        setHover([`${age} 岁`, from + ' 至 ' + to, ...titles].join(' · '))
      }} />
    <p className="truncate text-caption text-secondary" title={hover}>
      {hover || `每行一年 · ${columns === 52 ? '52 周' : '12 个月'} · 金色为里程碑`}
    </p>
  </>
}

export default function LifeProgressTool(tool: WorkbenchToolProps) {
  const { data, error, saving, visible, save } = useCalendarData(tool.pluginId, '人生进度', defaults, validProfile)
  const [now, setNow] = useState(() => new Date())
  const [settings, setSettings] = useState<Profile | null>(null)
  const settingsBtnRef = useRef<HTMLButtonElement>(null)
  const [point, setPoint] = useState<Milestone | null>(null)
  useEffect(() => {
    if (!visible) return
    setNow(new Date())
    const id = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(id)
  }, [visible])
  const today = civilDate(now)
  const profile = data ?? defaults
  const { birth, lifespan, monday, workHours, from, to, columns, milestones } = profile
  const life = useMemo(() => birth ? lifeProgress(birth, lifespan, today) : null, [birth, lifespan, today])
  const period = calendarProgress(now, monday, workHours ? [from, to] : undefined)
  const rows: [string, number][] = [
    [workHours ? '工作时段' : '今日', period.daily], ['本周', period.weekly],
    ['本月', period.monthly], ['今年', period.yearly]
  ]
  if (life) rows.push(['人生', life.fraction])
  const elapsed = life && `已过 ${life.age} 年 · ${life.months} 个月 · ${life.weeks} 周 · ${life.days} 天`
  const remaining = life && `剩余 ${life.remainingWeeks} 周 · ${life.remainingDays} 天`
  const markdown = ['## 人生进度 · ' + today, '', ...rows.map(([label, value]) => '- ' + label + ' ' + percent(value)),
    '', elapsed, remaining, ...milestones.map(m => '- ' + m.date + ' · ' + m.title)].join('\n')
  async function poster(copy: boolean) {
    const canvas = document.createElement('canvas')
    canvas.width = 1080
    canvas.height = 540 + (life ? lifespan * rowHeight : 0)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.fillStyle = palette.paper
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = palette.ink
    ctx.font = 'bold 44px sans-serif'
    ctx.fillText('人生进度', 96, 88)
    ctx.font = '26px sans-serif'
    ctx.fillText(today, 793, 87)
    rows.forEach(([label, value], i) => {
      const y = 160 + i * 56
      ctx.fillStyle = palette.muted
      ctx.fillText(label, 96, y)
      ctx.fillText(percent(value), 840, y)
      ctx.fillStyle = palette.future
      ctx.fillRect(258, y - 19, 530, 16)
      ctx.fillStyle = palette.stages[i % 4]
      ctx.fillRect(258, y - 19, 530 * value, 16)
    })
    if (life) {
      ctx.fillStyle = palette.ink
      ctx.fillText(elapsed + '    ' + remaining, 96, 454, 880)
      ctx.translate(96, 496)
      drawGrid(ctx, profile, today, false)
    }
    try {
      await exportCalendarImage(canvas, '人生进度-' + today, copy)
      if (copy) tool.onToast('已复制海报', 'success')
    } catch (err) { tool.onToast(formatWorkbenchError(err), 'error') }
  }
  const draft = settings
  return <WorkbenchLayout {...tool} title="人生进度条" icon={<Hourglass size={16} />}
    statusBar={today} actions={<>
      <Button icon={<Copy size={14} strokeWidth={1.75} />} disabled={!data} onClick={() => void poster(true)}>复制海报</Button>
      <Button icon={<Download size={14} strokeWidth={1.75} />} disabled={!data} onClick={() => void poster(false)}>保存 PNG</Button>
      <Button variant="primary" icon={<FilePlus size={14} strokeWidth={1.75} />} disabled={!data || !tool.hasActiveNote}
        onClick={() => tool.onInsertToNote(markdown)}>插入笔记</Button>
    </>}>
    <WorkbenchErrorBanner error={error} />
    {data && <div className="grid flex-1 min-h-0 items-stretch gap-3 md:grid-cols-[minmax(280px,0.92fr)_1.08fr]">
      <div className="flex flex-col gap-3" data-guide-target="life-progress">
        <section className={box + ' flex-1 flex flex-col'}>
          <div className="mb-4 flex items-center justify-between">
            <span className="text-headline font-semibold tabular-nums">{now.toLocaleTimeString('zh-CN', { hour12: false })}</span>
            <Button
              ref={settingsBtnRef}
              size="sm"
              variant="plain"
              pressed={Boolean(settings)}
              icon={<Settings2 size={14} strokeWidth={1.75} />}
              onClick={() => setSettings((cur) => (cur ? null : profile))}
            >
              设置
            </Button>
          </div>
          {rows.map(([label, value], i) => <div key={label} className="mt-3">
            <div className="mb-1.5 flex items-baseline justify-between text-footnote">
              <span className="text-secondary">{label}</span><b className="tabular-nums">{percent(value)}</b>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-subtle">
              <div className="h-full rounded-full" style={{ width: percent(value), background: palette.stages[i % 4] }} />
            </div>
          </div>)}
          {life ? (
            <div className="mt-auto pt-4 space-y-1 text-caption tabular-nums text-secondary border-t border-hairline">
              <p>{elapsed}</p><p>{remaining}</p>
            </div>
          ) : (
            <p className="mt-auto pt-4 text-caption text-tertiary">
              点击右上角「设置」填写出生日期，即可解锁人生进度与周历网格。
            </p>
          )}
        </section>
        <Popover
          open={Boolean(draft)}
          anchorEl={settingsBtnRef.current}
          onClose={() => setSettings(null)}
          align="right"
          widthClass="w-80"
          label="人生进度设置"
        >
          {draft && (
            <form className="p-3.5 space-y-3" onSubmit={async e => {
              e.preventDefault()
              if (!draft.birth || !validProfile(draft)) return tool.onToast('请检查出生日期、预期寿命和工作时段', 'error')
              if (await save(draft)) setSettings(null)
            }}>
              <div className="grid grid-cols-[1.5fr_1fr] gap-2">
                <DateField
                  mode="date"
                  controlSize="sm"
                  label="出生日期"
                  placeholder="选择日期"
                  min="1800-01-01"
                  max={today}
                  value={draft.birth}
                  onChange={v => setSettings({ ...draft, birth: v })}
                />
                <TextField
                  controlSize="sm"
                  label="预期寿命"
                  type="number"
                  required
                  min={50}
                  max={120}
                  value={draft.lifespan || ''}
                  onChange={e => setSettings({ ...draft, lifespan: Number(e.target.value) })}
                />
              </div>
              <div className="flex items-center justify-between text-footnote">
                <span>周一为每周第一天</span>
                <Switch ariaLabel="周一为每周第一天" checked={draft.monday} onChange={monday => setSettings({ ...draft, monday })} />
              </div>
              <div className="flex items-center justify-between text-footnote">
                <span>只计算工作时段</span>
                <Switch ariaLabel="只计算工作时段" checked={draft.workHours} onChange={workHours => setSettings({ ...draft, workHours })} />
              </div>
              {draft.workHours && <div className="grid grid-cols-2 gap-2">
                <TextField controlSize="sm" aria-label="开始时间" type="time" required value={draft.from} onChange={e => setSettings({ ...draft, from: e.target.value })} />
                <TextField controlSize="sm" aria-label="结束时间" type="time" required value={draft.to} onChange={e => setSettings({ ...draft, to: e.target.value })} />
              </div>}
              <div className="flex justify-end gap-2 pt-1 border-t border-hairline">
                <Button size="sm" variant="plain" onClick={() => setSettings(null)}>取消</Button>
                <Button size="sm" variant="primary" loading={saving} type="submit">保存设置</Button>
              </div>
            </form>
          )}
        </Popover>
      </div>
      <div className="flex flex-col gap-3" data-guide-target="life-grid">
        <section className={box + ' flex-1 flex flex-col'}>
          <div className="flex items-center justify-between">
            <h3 className="text-body font-semibold">人生格子</h3>
            <SegmentedControl label="网格单位" size="sm" value={String(draft?.columns ?? columns)}
              options={[{ value: '52', label: '周历' }, { value: '12', label: '月历' }]}
              onChange={v => {
                const next = v === '52' ? 52 : 12
                if (draft) setSettings({ ...draft, columns: next })
                if (birth) void save({ ...profile, columns: next })
              }} />
          </div>
          {birth ? <LifeGrid profile={profile} today={today} visible={visible} /> :
            <div className="flex-1 min-h-52 flex items-center justify-center">
              <EmptyState
                compact
                icon={<Hourglass size={20} strokeWidth={1.75} />}
                title="生成你的人生周历"
                description="填写出生日期后，按周或按月可视化已过与剩余时间"
                actions={
                  <Button size="sm" variant="primary" onClick={() => setSettings(profile)}>
                    填写出生日期
                  </Button>
                }
              />
            </div>}
        </section>
        {birth && <section className={box + ' space-y-2'}>
          <div className="flex items-center justify-between">
            <h3 className="text-body font-semibold">里程碑</h3>
            <Button disabled={!!settings} variant="plain" icon={<Plus size={14} strokeWidth={1.75} />}
              onClick={() => setPoint({ id: crypto.randomUUID(), title: '', date: today })}>添加</Button>
          </div>
          {point && !settings && <form className="space-y-2" onSubmit={async e => {
            e.preventDefault()
            if (!point.title.trim()) return
            const items = [...milestones.filter(m => m.id !== point.id), { ...point, title: point.title.trim() }]
            if (await save({ ...profile, milestones: items.sort((a, b) => a.date.localeCompare(b.date)) })) setPoint(null)
          }}>
            <TextField placeholder="里程碑名称" required maxLength={80} value={point.title} onChange={e => setPoint({ ...point, title: e.target.value })} />
            <div className="flex items-center gap-1">
              <DateField mode="date" controlSize="sm" ariaLabel="里程碑日期" className="flex-1" min={birth} max={shiftMonths(birth, lifespan * 12)} value={point.date}
                onChange={date => setPoint({ ...point, date })} />
              <Button variant="plain" onClick={() => setPoint(null)}>取消</Button>
              <Button type="submit" variant="primary" loading={saving}>保存</Button>
            </div>
          </form>}
          {milestones.map(m => <div key={m.id} className="flex items-center gap-1 text-footnote">
            <span className="mr-1 tabular-nums text-tertiary">{m.date}</span><span className="flex-1 truncate" title={m.title}>{m.title}</span>
            <IconButton label="编辑" disabled={!!settings} onClick={() => setPoint(m)}><Pencil size={14} /></IconButton>
            <IconButton label="删除" disabled={!!settings} onClick={async () => {
              if (await save({ ...profile, milestones: milestones.filter(p => p.id !== m.id) }) && point?.id === m.id) setPoint(null)
            }}><Trash2 size={14} /></IconButton>
          </div>)}
        </section>}
      </div>
    </div>}
  </WorkbenchLayout>
}
