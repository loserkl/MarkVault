import { useEffect, useMemo, useState } from 'react'
import { CalendarClock, Check, Clock, Copy, Download, Sparkles } from 'lucide-react'
import {
  formatInstantInTimezone,
  formatTimezoneUtcOffset,
  resolveActualTimezoneName
} from '@shared/waveDBuiltinHelpers'
import { Button, SegmentedControl, Select, TextField } from '../../ui'
import {
  convertCronDialect,
  describeCronExpression,
  nextCronRuns,
  type CronDialect
} from '../../utils/workbenchAnalysis'
import { SplitPane } from './SplitPane'
import { useToolVisible } from './useToolVisible'
import {
  downloadLocalFile,
  formatWorkbenchError,
  PaneHeader,
  TextResultActions,
  useCopyFeedback,
  WorkbenchLayout,
  type WorkbenchToolProps
} from './WorkbenchLayout'

interface CronPreset {
  group: string
  label: string
  unix: string
  quartz: string
}

const CRON_PRESETS: CronPreset[] = [
  { group: '高频', label: '每分钟', unix: '* * * * *', quartz: '0 * * * * ?' },
  { group: '高频', label: '每 5 分钟', unix: '*/5 * * * *', quartz: '0 */5 * * * ?' },
  { group: '高频', label: '每 15 分钟', unix: '*/15 * * * *', quartz: '0 */15 * * * ?' },
  { group: '高频', label: '每小时整点', unix: '0 * * * *', quartz: '0 0 * * * ?' },
  { group: '每日', label: '每天 00:00', unix: '0 0 * * *', quartz: '0 0 0 * * ?' },
  { group: '每日', label: '每天 09:00', unix: '0 9 * * *', quartz: '0 0 9 * * ?' },
  { group: '每日', label: '每天 09:00 和 18:00', unix: '0 9,18 * * *', quartz: '0 0 9,18 * * ?' },
  { group: '每日', label: '工作时间每半小时', unix: '*/30 9-18 * * 1-5', quartz: '0 */30 9-18 ? * MON-FRI' },
  { group: '每周', label: '工作日 09:00', unix: '0 9 * * 1-5', quartz: '0 0 9 ? * MON-FRI' },
  { group: '每周', label: '每周一 08:30', unix: '30 8 * * 1', quartz: '0 30 8 ? * MON' },
  { group: '每月', label: '每月 1 日 00:00', unix: '0 0 1 * *', quartz: '0 0 0 1 * ?' },
  { group: '每月', label: '每季度首日 02:00', unix: '0 2 1 1,4,7,10 *', quartz: '0 0 2 1 1,4,7,10 ?' }
]

const WEEKDAY_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

type FieldBuilderMode = 'every' | 'step' | 'range' | 'specific' | 'none'

interface FieldMeta {
  key: string
  label: string
  min: number
  max: number
  allowQuestion?: boolean
  itemLabels?: string[]
}

const UNIX_FIELDS: FieldMeta[] = [
  { key: 'min', label: '分钟', min: 0, max: 59 },
  { key: 'hour', label: '小时', min: 0, max: 23 },
  { key: 'dom', label: '日', min: 1, max: 31 },
  { key: 'mon', label: '月', min: 1, max: 12, itemLabels: ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'] },
  { key: 'dow', label: '星期', min: 0, max: 6, itemLabels: WEEKDAY_CN }
]

const QUARTZ_FIELDS: FieldMeta[] = [
  { key: 'sec', label: '秒', min: 0, max: 59 },
  { key: 'min', label: '分钟', min: 0, max: 59 },
  { key: 'hour', label: '小时', min: 0, max: 23 },
  { key: 'dom', label: '日', min: 1, max: 31, allowQuestion: true },
  { key: 'mon', label: '月', min: 1, max: 12, itemLabels: ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'] },
  { key: 'dow', label: '星期', min: 1, max: 7, allowQuestion: true, itemLabels: WEEKDAY_CN }
]

function formatRunDate(date: Date, tz: string): { text: string; weekday: string } {
  try {
    const formatter = new Intl.DateTimeFormat('zh-CN', {
      timeZone: tz === 'local' ? undefined : tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      weekday: 'short'
    })
    const parts = Object.fromEntries(formatter.formatToParts(date).map((p) => [p.type, p.value]))
    return {
      text: `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`,
      weekday: parts.weekday ?? WEEKDAY_CN[date.getDay()]
    }
  } catch {
    return { text: date.toISOString(), weekday: WEEKDAY_CN[date.getUTCDay()] }
  }
}

function formatRelativeDelta(target: Date, base: Date): string {
  const diffSec = Math.max(0, Math.floor((target.getTime() - base.getTime()) / 1000))
  const days = Math.floor(diffSec / 86400)
  const hours = Math.floor((diffSec % 86400) / 3600)
  const mins = Math.floor((diffSec % 3600) / 60)
  const secs = diffSec % 60
  if (days > 0) return `${days} 天 ${hours} 小时后`
  if (hours > 0) return `${hours} 小时 ${mins} 分钟后`
  if (mins > 0) return `${mins} 分钟 ${secs} 秒后`
  return `${secs} 秒后`
}

const CRON_WEEK_ALIASES: Record<string, number> = {
  SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6
}
const CRON_MONTH_ALIASES: Record<string, number> = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12
}

function normalizeAliasToken(tok: string, isQuartzWeek: boolean): number | null {
  const up = tok.trim().toUpperCase()
  if (/^\d+$/.test(up)) return Number(up)
  if (up in CRON_WEEK_ALIASES) return CRON_WEEK_ALIASES[up] + (isQuartzWeek ? 1 : 0)
  if (up in CRON_MONTH_ALIASES) return CRON_MONTH_ALIASES[up]
  return null
}

function detectFieldMode(raw: string): FieldBuilderMode {
  const t = raw.trim()
  if (t === '?') return 'none'
  if (t === '*') return 'every'
  if (/^\*\/\d+$/.test(t)) return 'step'
  if (/^(?:\d+|[A-Za-z]{3})-(?:\d+|[A-Za-z]{3})$/.test(t)) return 'range'
  return 'specific'
}

export default function CronTool(tool: WorkbenchToolProps) {
  const visible = useToolVisible()
  const [dialect, setDialect] = useState<CronDialect>('unix')
  const [expression, setExpression] = useState('0 9 * * 1-5')
  const { copiedKey, copyText } = useCopyFeedback(tool.onToast)
  const [timezone, setTimezone] = useState('local')
  const [compareTimezone, setCompareTimezone] = useState('UTC')
  const [count, setCount] = useState(12)
  const [baseTimeInput, setBaseTimeInput] = useState('')
  const [clockTick, setClockTick] = useState(() => Date.now())
  const [activeFieldIdx, setActiveFieldIdx] = useState(1)

  useEffect(() => {
    if (!visible || baseTimeInput.trim()) return
    setClockTick(Date.now())
    const timer = window.setInterval(() => {
      if (!document.hidden) setClockTick(Date.now())
    }, 30_000)
    return () => window.clearInterval(timer)
  }, [visible, baseTimeInput])

  const fields = dialect === 'unix' ? UNIX_FIELDS : QUARTZ_FIELDS
  const safeFieldIdx = Math.min(activeFieldIdx, fields.length - 1)
  const currentFieldMeta = fields[safeFieldIdx]

  const parts = useMemo(() => {
    const raw = expression.trim().split(/\s+/)
    return fields.map((_, i) => raw[i] ?? (dialect === 'quartz' && i === 5 ? '?' : '*'))
  }, [expression, fields, dialect])

  const updateFieldValue = (idx: number, nextVal: string) => {
    const rawTokens = expression.trim().split(/\s+/)
    const extraYear = dialect === 'quartz' && rawTokens.length === 7 ? rawTokens[6] : null
    const nextParts = [...parts]
    nextParts[idx] = nextVal
    // Maintain Quartz '?' mutual exclusivity between day-of-month (3) and day-of-week (5)
    if (dialect === 'quartz') {
      if (idx === 3 && nextVal !== '?' && nextParts[5] !== '?') nextParts[5] = '?'
      if (idx === 5 && nextVal !== '?' && nextParts[3] !== '?') nextParts[3] = '?'
      if (idx === 3 && nextVal === '?' && nextParts[5] === '?') nextParts[5] = '*'
      if (idx === 5 && nextVal === '?' && nextParts[3] === '?') nextParts[3] = '*'
    }
    if (extraYear) nextParts.push(extraYear)
    setExpression(nextParts.join(' '))
  }

  const handleDialectChange = (next: CronDialect) => {
    if (next === dialect) return
    setExpression(convertCronDialect(expression, dialect, next))
    setDialect(next)
    setActiveFieldIdx(next === 'quartz' ? 1 : 0)
  }

  const baseDate = useMemo(() => {
    if (!baseTimeInput.trim()) return new Date(clockTick)
    const d = new Date(baseTimeInput)
    return Number.isNaN(d.getTime()) ? new Date(clockTick) : d
  }, [baseTimeInput, clockTick])

  const computed = useMemo(() => {
    try {
      const runs = nextCronRuns(expression, dialect, baseDate, count, timezone === 'UTC', timezone)
      const description = describeCronExpression(expression, dialect)
      return { runs, description, error: '' }
    } catch (err) {
      return { runs: [] as Date[], description: '', error: formatWorkbenchError(err, 'Cron 表达式格式有误') }
    }
  }, [expression, dialect, baseDate, count, timezone])

  const isQuartzWeek = dialect === 'quartz' && safeFieldIdx === 5
  const currentFieldValue = parts[safeFieldIdx] ?? '*'
  const currentMode = detectFieldMode(currentFieldValue)
  const stepVal = currentMode === 'step' ? Number(currentFieldValue.split('/')[1]) || 5 : 5
  const rangeParts = useMemo(() => {
    if (currentMode !== 'range') {
      return [currentFieldMeta.min, Math.min(currentFieldMeta.max, currentFieldMeta.min + 5)]
    }
    const [aRaw, bRaw] = currentFieldValue.split('-')
    const a = normalizeAliasToken(aRaw ?? '', isQuartzWeek) ?? currentFieldMeta.min
    const b = normalizeAliasToken(bRaw ?? '', isQuartzWeek) ?? currentFieldMeta.max
    return [a, b]
  }, [currentMode, currentFieldValue, currentFieldMeta.min, currentFieldMeta.max, isQuartzWeek])
  const specificSet = useMemo(() => {
    const set = new Set<number>()
    if (currentMode === 'specific') {
      for (const tok of currentFieldValue.split(',')) {
        const num = normalizeAliasToken(tok, isQuartzWeek)
        if (num !== null) set.add(num)
      }
    }
    return set
  }, [currentMode, currentFieldValue, isQuartzWeek])

  const toggleSpecific = (val: number) => {
    const next = new Set(specificSet)
    if (next.has(val)) {
      next.delete(val)
      if (next.size === 0) {
        updateFieldValue(safeFieldIdx, '*')
        return
      }
    } else {
      next.add(val)
    }
    updateFieldValue(safeFieldIdx, [...next].sort((a, b) => a - b).join(','))
  }

  const exportSummary = useMemo(() => {
    if (!computed.runs.length) return ''
    const primaryZone = resolveActualTimezoneName(timezone)
    const primaryOffset = formatTimezoneUtcOffset(computed.runs[0], primaryZone)
    const hasCompare = compareTimezone !== 'none' && compareTimezone !== primaryZone
    const compareOffset = hasCompare ? formatTimezoneUtcOffset(computed.runs[0], compareTimezone) : ''
    const lines = [
      `Cron 表达式（${dialect === 'unix' ? 'Linux 5位' : 'Quartz 6位'}）：${expression}`,
      computed.description ? `语义解读：${computed.description}` : '',
      `调度时区：${primaryZone} (${primaryOffset})${hasCompare ? ` · 对照时区：${compareTimezone} (${compareOffset})` : ''}`,
      '',
      ...computed.runs.map((d, i) => {
        const f = formatRunDate(d, timezone)
        const cmp = hasCompare ? formatInstantInTimezone(d, compareTimezone) : null
        return `${String(i + 1).padStart(2, '0')}. ${f.text} (${f.weekday})${cmp ? `  |  对照 ${compareTimezone}: ${cmp.text} (${cmp.offset})` : ''}`
      })
    ].filter((l, i) => i === 3 || Boolean(l))
    return lines.join('\n')
  }, [computed, dialect, expression, timezone, compareTimezone])

  const leftBuilder = (
    <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
      <PaneHeader title="可视化构建器" badge="点击格子自动拼装" />
      <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3.5 space-y-3.5">
        {/* Field tabs */}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(68px,1fr))] gap-1.5">
          {fields.map((f, idx) => {
            const active = idx === safeFieldIdx
            return (
              <button
                key={f.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveFieldIdx(idx)}
                className={`rounded-lg border px-2 py-2 text-center transition-colors duration-[var(--mv-dur-fast)] min-w-0 ${
                  active
                    ? 'border-accent bg-accent-soft/70 text-accent shadow-card'
                    : 'border-separator bg-elevated/40 text-secondary hover:border-separator-strong hover:text-primary'
                }`}
              >
                <div className="text-caption opacity-80 whitespace-nowrap">{f.label}</div>
                <div className="font-mono text-footnote font-semibold truncate mt-0.5">{parts[idx]}</div>
              </button>
            )
          })}
        </div>

        {/* Field mode switcher (min-h keeps preset gallery steady across mode switches) */}
        <div className="rounded-lg border border-separator bg-list/30 p-3 space-y-3 min-h-[104px]">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-caption font-semibold text-primary">
              当前编辑：{currentFieldMeta.label}（范围 {currentFieldMeta.min}–{currentFieldMeta.max}）
            </span>
            <div className="max-w-full overflow-x-auto mv-thin-scroll">
              <SegmentedControl<FieldBuilderMode>
                size="sm"
                value={currentMode}
                onChange={(m) => {
                  if (m === 'every') updateFieldValue(safeFieldIdx, '*')
                  else if (m === 'none') updateFieldValue(safeFieldIdx, '?')
                  else if (m === 'step') updateFieldValue(safeFieldIdx, '*/5')
                  else if (m === 'range') updateFieldValue(safeFieldIdx, `${currentFieldMeta.min}-${Math.min(currentFieldMeta.max, currentFieldMeta.min + 4)}`)
                  else updateFieldValue(safeFieldIdx, String(currentFieldMeta.min))
                }}
                options={[
                  { value: 'every', label: '每单位' },
                  { value: 'step', label: '步长' },
                  { value: 'range', label: '区间' },
                  { value: 'specific', label: '指定多选' },
                  ...(currentFieldMeta.allowQuestion ? [{ value: 'none' as const, label: '不指定 ?' }] : [])
                ]}
              />
            </div>
          </div>

          {currentMode === 'every' && (
            <p className="text-caption text-secondary">通配符 <code>*</code> 表示每个{currentFieldMeta.label}都触发。</p>
          )}

          {currentMode === 'none' && (
            <p className="text-caption text-secondary">Quartz 中 <code>?</code> 表示不指定具体值（日与星期二选一）。</p>
          )}

          {currentMode === 'step' && (
            <div className="flex items-center gap-2 text-caption text-secondary">
              <span>每隔</span>
              <input
                type="number"
                min={1}
                max={currentFieldMeta.max - currentFieldMeta.min + 1}
                value={stepVal}
                onChange={(e) => {
                  const n = Math.max(1, Math.min(currentFieldMeta.max - currentFieldMeta.min + 1, Number.parseInt(e.target.value, 10) || 1))
                  updateFieldValue(safeFieldIdx, `*/${n}`)
                }}
                className="w-20 h-7 px-2 rounded-md border border-separator bg-window font-mono text-primary focus:outline-none focus:border-accent"
              />
              <span>{currentFieldMeta.label}执行一次（<code>*/{stepVal}</code>）</span>
            </div>
          )}

          {currentMode === 'range' && (
            <div className="flex items-center gap-2 text-caption text-secondary flex-wrap">
              <span>从</span>
              <input
                type="number"
                min={currentFieldMeta.min}
                max={currentFieldMeta.max}
                value={rangeParts[0]}
                onChange={(e) => {
                  const raw = Number.parseInt(e.target.value, 10)
                  if (!Number.isFinite(raw)) return
                  const from = Math.max(currentFieldMeta.min, Math.min(currentFieldMeta.max, raw))
                  const to = Math.max(from, rangeParts[1])
                  updateFieldValue(safeFieldIdx, `${from}-${to}`)
                }}
                className="w-20 h-7 px-2 rounded-md border border-separator bg-window font-mono text-primary focus:outline-none focus:border-accent"
              />
              <span>到</span>
              <input
                type="number"
                min={currentFieldMeta.min}
                max={currentFieldMeta.max}
                value={rangeParts[1]}
                onChange={(e) => {
                  const raw = Number.parseInt(e.target.value, 10)
                  if (!Number.isFinite(raw)) return
                  const to = Math.max(currentFieldMeta.min, Math.min(currentFieldMeta.max, raw))
                  const from = Math.min(rangeParts[0], to)
                  updateFieldValue(safeFieldIdx, `${from}-${to}`)
                }}
                className="w-20 h-7 px-2 rounded-md border border-separator bg-window font-mono text-primary focus:outline-none focus:border-accent"
              />
              <span>{currentFieldMeta.label}</span>
            </div>
          )}

          {currentMode === 'specific' && (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(40px,1fr))] gap-1">
              {Array.from(
                { length: currentFieldMeta.max - currentFieldMeta.min + 1 },
                (_, i) => currentFieldMeta.min + i
              ).map((val, idx) => {
                const selected = specificSet.has(val)
                const label = currentFieldMeta.itemLabels?.[idx] ?? String(val).padStart(2, '0')
                return (
                  <button
                    key={val}
                    type="button"
                    data-composite-row
                    aria-pressed={selected}
                    onClick={() => toggleSpecific(val)}
                    className={`h-7 rounded-md font-mono text-caption transition-colors duration-[var(--mv-dur-fast)] ${
                      selected
                        ? 'bg-ink text-on-ink font-semibold shadow-card'
                        : 'bg-window border border-separator/70 text-secondary hover:border-accent/50 hover:text-primary'
                    }`}
                  >
                    {label}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Categorized preset gallery */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-caption font-semibold text-secondary">
            <Sparkles className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
            <span>常用场景模板（点击一键套用）</span>
          </div>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(136px,1fr))] gap-1.5">
            {CRON_PRESETS.map((preset) => {
              const expr = dialect === 'unix' ? preset.unix : preset.quartz
              const active = expression.trim() === expr
              return (
                <button
                  key={preset.label}
                  type="button"
                  data-composite-row
                  onClick={() => setExpression(expr)}
                  className={`rounded-lg border px-2.5 py-2 text-left transition-colors duration-[var(--mv-dur-fast)] min-w-0 ${
                    active
                      ? 'border-accent bg-accent-soft/60 text-accent'
                      : 'border-separator bg-elevated/40 hover:border-separator-strong hover:bg-subtle-hover/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-caption font-medium text-primary truncate">{preset.label}</span>
                    <span className="text-caption text-tertiary shrink-0">{preset.group}</span>
                  </div>
                  <div className="font-mono text-caption text-secondary truncate mt-0.5">{expr}</div>
                </button>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )

  const rightTimeline = (
    <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
      <PaneHeader
        title="后续执行时间"
        badge={
          computed.runs.length > 0 ? (
            <span className="px-1.5 py-0.5 rounded-full bg-success-soft text-success text-caption font-normal">
              下次：{formatRelativeDelta(computed.runs[0], baseDate)}
            </span>
          ) : null
        }
        actions={
          <div className="flex items-center gap-1">
            <Select controlSize="sm" className="w-[104px]" ariaLabel="时区" value={timezone} onChange={(e) => setTimezone(e.target.value)}>
              <option value="local">本地时区</option>
              <option value="UTC">UTC</option>
              <option value="Asia/Shanghai">上海 (UTC+8)</option>
              <option value="America/New_York">纽约</option>
              <option value="Europe/London">伦敦</option>
            </Select>
            <Select controlSize="sm" className="w-[74px]" ariaLabel="预览条数" value={String(count)} onChange={(e) => setCount(Number(e.target.value))}>
              <option value="5">5 次</option>
              <option value="12">12 次</option>
              <option value="25">25 次</option>
            </Select>
          </div>
        }
      />

      <div className="shrink-0 px-3 py-2 border-b border-separator/60 bg-list/30 flex flex-wrap items-center gap-2 text-caption text-secondary">
        <div className="inline-flex items-center gap-1.5 shrink-0">
          <CalendarClock className="w-3.5 h-3.5 text-tertiary shrink-0" strokeWidth={1.75} />
          <span className="whitespace-nowrap">模拟起始时间</span>
        </div>
        <input
          type="datetime-local"
          value={baseTimeInput}
          onChange={(e) => setBaseTimeInput(e.target.value)}
          className="h-7 px-2 rounded-md border border-separator-strong bg-window text-caption font-mono text-primary focus:outline-none focus:border-accent"
        />
        {baseTimeInput && (
          <Button size="xs" variant="plain" onClick={() => setBaseTimeInput('')}>
            重置为现在
          </Button>
        )}
        <div className="flex items-center gap-1.5 ml-auto">
          <span className="text-caption text-secondary whitespace-nowrap">对照显示时区:</span>
          <Select
            controlSize="sm"
            className="w-36"
            ariaLabel="对照显示时区"
            value={compareTimezone}
            onChange={(e) => setCompareTimezone(e.target.value)}
          >
            <option value="none">不显示对照</option>
            <option value="UTC">UTC</option>
            <option value="Asia/Shanghai">上海 (Asia/Shanghai)</option>
            <option value="America/New_York">纽约 (America/New_York)</option>
            <option value="Europe/London">伦敦 (Europe/London)</option>
            <option value="Asia/Tokyo">东京 (Asia/Tokyo)</option>
          </Select>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3">
        {computed.error ? (
          <div className="rounded-lg border border-danger/25 bg-danger-soft/60 p-3 text-caption text-danger">
            {computed.error}
          </div>
        ) : computed.runs.length === 0 ? (
          <div className="py-12 text-center text-caption text-tertiary">未来 10 年内无匹配执行时间</div>
        ) : (
          <ol className="space-y-1.5">
            {computed.runs.map((run, idx) => {
              const formatted = formatRunDate(run, timezone)
              const primaryZone = resolveActualTimezoneName(timezone)
              const compareInfo =
                compareTimezone !== 'none' && compareTimezone !== primaryZone
                  ? formatInstantInTimezone(run, compareTimezone)
                  : null
              return (
                <li
                  key={idx}
                  className="rounded-lg border border-separator/70 bg-elevated/40 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-caption hover:border-accent/40 transition-colors duration-[var(--mv-dur-fast)]"
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="w-6 h-5 rounded-md bg-subtle text-tertiary font-mono inline-flex items-center justify-center shrink-0 tabular-nums">
                      {idx + 1}
                    </span>
                    <span className="font-mono text-footnote text-primary font-medium select-text tabular-nums truncate">
                      {formatted.text}
                    </span>
                    <span className="px-1.5 py-0.5 rounded-md bg-accent-soft/70 text-accent shrink-0 whitespace-nowrap">
                      {formatted.weekday}
                    </span>
                    {compareInfo && (
                      <span className="px-1.5 py-0.5 rounded-md bg-subtle text-secondary font-mono shrink-0 whitespace-nowrap tabular-nums">
                        {compareInfo.zoneName}: {compareInfo.text} ({compareInfo.offset})
                      </span>
                    )}
                  </div>
                  <span className="text-tertiary shrink-0 whitespace-nowrap tabular-nums">
                    {formatRelativeDelta(run, baseDate)}
                  </span>
                </li>
              )
            })}
          </ol>
        )}
      </div>
    </div>
  )

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="Cron 表达式"
      subtitle="可视化点选构建、中文语义解读与多时区执行预览"
      icon={<Clock className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      onPrimary={() => void copyText(expression.trim(), 'expr', '已复制 Cron 表达式')}
      toolbar={
        <div className="w-full space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl<CronDialect>
              value={dialect}
              onChange={handleDialectChange}
              options={[
                { value: 'unix', label: 'Linux / Unix (5位)' },
                { value: 'quartz', label: 'Spring / Quartz (6位)' }
              ]}
            />
            <TextField
              className="flex-1 min-w-[200px] font-mono text-body font-semibold tracking-wider"
              aria-label="Cron 表达式"
              value={expression}
              onChange={(e) => setExpression(e.target.value)}
              placeholder={dialect === 'unix' ? '*/5 * * * *' : '0 */5 * * * ?'}
            />
            <Button
              size="sm"
              variant="secondary"
              icon={
                copiedKey === 'expr' ? (
                  <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
                ) : (
                  <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                )
              }
              onClick={() => void copyText(expression.trim(), 'expr', '已复制 Cron 表达式')}
            >
              {copiedKey === 'expr' ? '已复制' : '复制表达式'}
            </Button>
          </div>

          <div
            className={`px-3 py-1.5 rounded-lg border text-caption flex items-center justify-between gap-2 ${
              computed.error
                ? 'border-danger/30 bg-danger-soft/60 text-danger'
                : 'border-accent/20 bg-accent-soft/50 text-primary'
            }`}
          >
            <span className="font-medium truncate">
              {computed.error || `语义解读：${computed.description || '有效表达式'}`}
            </span>
            {!computed.error && computed.runs[0] && (
              <span className="text-accent font-mono shrink-0 tabular-nums">
                下次执行：{formatRunDate(computed.runs[0], timezone).text}
              </span>
            )}
          </div>
        </div>
      }
      statusBar={
        <>
          <span>格式：{dialect === 'unix' ? '5 位（分 时 日 月 周）' : '6 位（秒 分 时 日 月 周）'}</span>
          <span className="opacity-40">·</span>
          <span>修改即实时计算，切换方言自动互转</span>
        </>
      }
      actions={
        <>
          <Button
            size="sm"
            variant="secondary"
            disabled={!exportSummary}
            icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() =>
              downloadLocalFile(new Blob([exportSummary], { type: 'text/plain;charset=utf-8' }), 'cron-schedule.txt')
            }
          >
            下载计划
          </Button>
          <TextResultActions compact text={exportSummary} title="Cron 执行计划" language="text" tool={tool} />
        </>
      }
    >
      <SplitPane storageKey="mv:split:cron" defaultRatio={54} first={leftBuilder} second={rightTimeline} />
    </WorkbenchLayout>
  )
}
