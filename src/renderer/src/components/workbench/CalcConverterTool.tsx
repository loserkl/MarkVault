import { useEffect, useMemo, useRef, useState } from 'react'
import { BookMarked, Calculator, Check, Copy, Globe2, X } from 'lucide-react'
import { extractScratchpadDependencyTrace } from '@shared/waveEBuiltinHelpers'
import { Button, SegmentedControl, TextField } from '../../ui'
import {
  addDaysToIsoDate,
  computeDateDifference,
  convertNumberBases,
  convertStorageUnits,
  evaluateScratchpad,
  formatCalcNumber,
  WORLD_TIMEZONES,
  type StorageUnit
} from '../../utils/workbenchExtras'
import { SplitPane } from './SplitPane'
import {
  PaneHeader,
  PasteClipboardButton,
  TextResultActions,
  useCopyFeedback,
  WorkbenchLayout,
  workbenchFlushEditorClass,
  type WorkbenchToolProps
} from './WorkbenchLayout'

const TZ_FORMATTERS = new Map(
  WORLD_TIMEZONES.map((tz) => [
    tz.id,
    new Intl.DateTimeFormat('zh-CN', {
      timeZone: tz.id,
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    })
  ])
)

function formatPrefixedBase(val: string, prefix: string): string {
  return val.startsWith('-') ? `-${prefix}${val.slice(1)}` : `${prefix}${val}`
}

type CalcTab = 'scratchpad' | 'bases' | 'datetime'

const SAMPLE_SCRATCHPAD = `// 像 Soulver 一样逐行计算，支持变量、百分比、万/亿与 prev 引用
单价 = 128
数量 = 15
小计 = 单价 * 数量
折后价 = 小计 - 15%
含税总额 = prev + 6%
// 每人分摊
round(含税总额 / 3)`

function todayIso(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export default function CalcConverterTool(tool: WorkbenchToolProps) {
  const [tab, setTab] = useState<CalcTab>('scratchpad')
  const { copiedKey, copyText } = useCopyFeedback(tool.onToast)

  // Scratchpad
  const [sheet, setSheet] = useState(SAMPLE_SCRATCHPAD)
  const [tracePreview, setTracePreview] = useState<{ lineNo: number; markdown: string } | null>(null)
  const sheetTextareaRef = useRef<HTMLTextAreaElement>(null)
  const evalResult = useMemo(() => evaluateScratchpad(sheet), [sheet])

  const jumpToSheetLine = (lineNumber: number) => {
    const ta = sheetTextareaRef.current
    if (!ta) return
    const lines = sheet.split('\n')
    let start = 0
    for (let i = 0; i < Math.min(lineNumber - 1, lines.length); i++) {
      start += lines[i].length + 1
    }
    const len = lines[lineNumber - 1]?.length ?? 0
    ta.focus()
    ta.setSelectionRange(start, start + len)
    ta.scrollTop = Math.max(0, (lineNumber - 1) * 20 - ta.clientHeight / 3)
  }

  const handleExtractLineTrace = (lineNumber: number) => {
    const res = extractScratchpadDependencyTrace(evalResult.lines, lineNumber)
    if (!res.ok) {
      jumpToSheetLine(res.errorLineNumber)
      tool.onToast(res.error, 'error')
      return
    }
    setTracePreview({ lineNo: lineNumber, markdown: res.markdown })
  }

  // Bases & Storage
  const [baseInput, setBaseInput] = useState('255')
  const [fromBase, setFromBase] = useState<2 | 8 | 10 | 16>(10)
  const bases = useMemo(() => convertNumberBases(baseInput, fromBase), [baseInput, fromBase])
  const [storageVal, setStorageVal] = useState('4.5')
  const [storageUnit, setStorageUnit] = useState<StorageUnit>('GB')
  const [bandwidthMbps, setBandwidthMbps] = useState('100')
  const storageRes = useMemo(() => {
    const bw = Number(bandwidthMbps)
    return convertStorageUnits(Number(storageVal) || 0, storageUnit, Number.isFinite(bw) && bw > 0 ? bw : 0.1)
  }, [bandwidthMbps, storageUnit, storageVal])

  // Date diff & World Clock
  const [startDate, setStartDate] = useState(() => todayIso())
  const [endDate, setEndDate] = useState(() => addDaysToIsoDate(todayIso(), 30) ?? todayIso())
  const [deltaDays, setDeltaDays] = useState('45')
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    if (tab !== 'datetime') return
    const timer = window.setInterval(() => {
      if (!document.hidden) setNowMs(Date.now())
    }, 1000)
    return () => window.clearInterval(timer)
  }, [tab])

  const dateDiff = useMemo(() => computeDateDifference(startDate, endDate), [endDate, startDate])
  const shiftedDate = useMemo(
    () => addDaysToIsoDate(startDate, Number(deltaDays) || 0),
    [deltaDays, startDate]
  )

  const copyQuick = (val: string, key: string) => {
    if (!val) return Promise.resolve(false)
    return copyText(val, key, `已复制 ${val}`)
  }

  const scratchpadMarkdown = useMemo(
    () =>
      evalResult.lines
        .filter((l) => l.raw.trim())
        .map((l) => (l.formatted ? `${l.raw}  =  ${l.formatted}` : l.raw))
        .join('\n'),
    [evalResult.lines]
  )

  const formatTransferTime = (sec: number): string => {
    if (!Number.isFinite(sec) || sec <= 0) return '0 秒'
    if (sec < 60) return `${sec.toFixed(1)} 秒`
    if (sec < 3600) return `${Math.floor(sec / 60)} 分 ${Math.round(sec % 60)} 秒`
    return `${Math.floor(sec / 3600)} 小时 ${Math.round((sec % 3600) / 60)} 分`
  }

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="计算与换算"
      subtitle="多行草稿计算、进制存储换算与日期时区对照"
      icon={<Calculator className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      headerActions={
        <SegmentedControl<CalcTab>
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'scratchpad', label: '草稿计算' },
            { value: 'bases', label: '进制存储' },
            { value: 'datetime', label: '日期时区' }
          ]}
        />
      }
      statusBar={
        tab === 'scratchpad' ? (
          <span className="truncate">
            有效行 {evalResult.count} · 累计汇总{' '}
            <strong className="font-mono text-primary">{formatCalcNumber(evalResult.total)}</strong>
          </span>
        ) : tab === 'bases' ? (
          <span className="truncate">支持任意精度 BigInt 进制互转与带宽传输耗时估算</span>
        ) : (
          <span className="truncate">本地离线实时计算日期工作日与全球主要城市时区</span>
        )
      }
      actions={
        tab === 'scratchpad' ? (
          <TextResultActions text={scratchpadMarkdown} title="草稿计算记录" tool={tool} language="text" compact copyLabel="复制算式" />
        ) : undefined
      }
    >
      {tab === 'scratchpad' && (
        <SplitPane
          storageKey="mv:split:calc-scratchpad"
          defaultRatio={62}
          first={
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <PaneHeader
                title="多行算式（支持变量、%、万/亿、prev、sum、round/sqrt）"
                actions={
                  <div className="flex items-center gap-1">
                    <PasteClipboardButton onPaste={setSheet} onToast={tool.onToast} />
                    <Button size="xs" variant="plain" onClick={() => setSheet(SAMPLE_SCRATCHPAD)}>
                      重置示例
                    </Button>
                    {sheet && (
                      <Button size="xs" variant="plain" onClick={() => setSheet('')}>
                        清空
                      </Button>
                    )}
                  </div>
                }
              />
              <textarea
                ref={sheetTextareaRef}
                value={sheet}
                onChange={(e) => setSheet(e.target.value)}
                placeholder="例如：price = 199↵price * 3 - 10%"
                className={workbenchFlushEditorClass}
              />
            </div>
          }
          second={
            <div className="flex-1 min-h-0 flex flex-col bg-sidebar/40 overflow-hidden">
              <PaneHeader title="实时结果（点击单行复制，可摘录依赖过程）" badge={`汇总 ${formatCalcNumber(evalResult.total)}`} />
              <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3 space-y-1.5">
                {evalResult.lines.map((line) => (
                  <div
                    key={line.lineNumber}
                    data-composite-row
                    onClick={() => {
                      if (line.error) {
                        jumpToSheetLine(line.lineNumber)
                      } else if (line.value !== null) {
                        void copyQuick(String(line.value), `calc-${line.lineNumber}`)
                      }
                    }}
                    className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-footnote ${
                      line.error
                        ? 'bg-danger-soft/70 text-danger cursor-pointer'
                        : line.formatted
                          ? 'bg-elevated/70 border border-separator/60 hover:border-accent/60 cursor-pointer'
                          : 'text-tertiary'
                    }`}
                  >
                    <span className="font-mono text-caption text-tertiary shrink-0 w-6">#{line.lineNumber}</span>
                    {line.error ? (
                      <span className="text-caption truncate flex-1">{line.error}（点击定位）</span>
                    ) : line.formatted ? (
                      <>
                        <span className="text-caption text-secondary truncate flex-1">
                          {line.variable ? `${line.variable} =` : ''}
                        </span>
                        <span className="font-mono font-semibold text-accent tabular-nums">{line.formatted}</span>
                        <Button
                          size="xs"
                          variant="plain"
                          title="仅摘录本行及所需前置变量定义"
                          icon={<BookMarked className="w-3 h-3" strokeWidth={1.75} />}
                          onClick={(e) => {
                            e.stopPropagation()
                            handleExtractLineTrace(line.lineNumber)
                          }}
                        >
                          摘录过程
                        </Button>
                        {copiedKey === `calc-${line.lineNumber}` ? (
                          <Check className="w-3.5 h-3.5 text-success shrink-0" strokeWidth={2} />
                        ) : (
                          <Copy className="w-3 h-3 text-tertiary shrink-0" strokeWidth={1.75} />
                        )}
                      </>
                    ) : (
                      <span className="text-caption flex-1 truncate">{line.raw.trim() ? '注释' : '—'}</span>
                    )}
                  </div>
                ))}
              </div>
              {tracePreview && (
                <div className="shrink-0 border-t border-separator bg-elevated/90 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-caption font-semibold text-primary">
                      第 #{tracePreview.lineNo} 行计算过程（仅含依赖变量）
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <TextResultActions
                        compact
                        text={tracePreview.markdown}
                        title="计算过程摘录"
                        tool={tool}
                        language=""
                        copyLabel="复制过程"
                      />
                      <Button
                        size="xs"
                        variant="plain"
                        icon={<X className="w-3 h-3" strokeWidth={1.75} />}
                        onClick={() => setTracePreview(null)}
                      >
                        收起
                      </Button>
                    </div>
                  </div>
                  <pre className="max-h-32 overflow-y-auto mv-thin-scroll rounded-lg bg-window border border-separator/70 p-2 text-caption font-mono text-primary whitespace-pre-wrap select-text">
                    {tracePreview.markdown}
                  </pre>
                </div>
              )}
            </div>
          }
        />
      )}

      {tab === 'bases' && (
        <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-4 space-y-4">
          <div className="rounded-xl border border-separator/80 bg-elevated/60 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-footnote font-semibold text-primary">程序员进制互转 (BigInt 无精度丢失)</span>
              <SegmentedControl<'2' | '8' | '10' | '16'>
                value={String(fromBase) as '2' | '8' | '10' | '16'}
                onChange={(v) => setFromBase(Number(v) as 2 | 8 | 10 | 16)}
                options={[
                  { value: '2', label: 'BIN (2)' },
                  { value: '8', label: 'OCT (8)' },
                  { value: '10', label: 'DEC (10)' },
                  { value: '16', label: 'HEX (16)' }
                ]}
              />
            </div>
            <TextField
              value={baseInput}
              onChange={(e) => setBaseInput(e.target.value)}
              placeholder="输入整数（支持 0x / 0b 前缀与下划线分隔）"
              className="font-mono"
            />
            <div className="mv-sheet-grid-2 gap-2">
              {(
                [
                  ['十进制 DEC', bases?.dec ?? '无效输入'],
                  ['十六进制 HEX', bases ? formatPrefixedBase(bases.hex, '0x') : '无效输入'],
                  ['二进制 BIN', bases ? formatPrefixedBase(bases.bin, '0b') : '无效输入'],
                  ['八进制 OCT', bases ? formatPrefixedBase(bases.oct, '0o') : '无效输入']
                ] as const
              ).map(([label, val]) => (
                <div
                  key={label}
                  data-composite-row
                  onClick={() => bases && void copyQuick(val, label)}
                  className="flex items-center justify-between gap-2 rounded-lg border border-separator/70 bg-window/70 hover:border-accent/60 px-3 py-2 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-caption text-tertiary">{label}</div>
                    <div className="font-mono text-footnote text-primary break-all">{val}</div>
                  </div>
                  {copiedKey === label ? (
                    <Check className="w-3.5 h-3.5 text-success shrink-0" strokeWidth={2} />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-tertiary shrink-0" strokeWidth={1.75} />
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-separator/80 bg-elevated/60 p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-footnote font-semibold text-primary">存储单位与传输耗时</span>
              <div className="w-28">
                <TextField
                  type="number"
                  value={storageVal}
                  onChange={(e) => setStorageVal(e.target.value)}
                  className="font-mono"
                />
              </div>
              <div className="max-w-full overflow-x-auto mv-thin-scroll">
                <SegmentedControl<StorageUnit>
                  size="sm"
                  value={storageUnit}
                  onChange={setStorageUnit}
                  options={[
                    { value: 'B', label: 'B' },
                    { value: 'KB', label: 'KB' },
                    { value: 'MB', label: 'MB' },
                    { value: 'GB', label: 'GB' },
                    { value: 'TB', label: 'TB' },
                    { value: 'KiB', label: 'KiB' },
                    { value: 'MiB', label: 'MiB' },
                    { value: 'GiB', label: 'GiB' }
                  ]}
                />
              </div>
              <div className="ml-auto flex flex-wrap items-center gap-1.5 text-caption text-secondary">
                <span className="shrink-0 whitespace-nowrap">带宽</span>
                <TextField
                  controlSize="sm"
                  type="number"
                  value={bandwidthMbps}
                  onChange={(e) => setBandwidthMbps(e.target.value)}
                  className="w-20 font-mono"
                />
                <span className="shrink-0 whitespace-nowrap">Mbps ≈</span>
                <span className="shrink-0 whitespace-nowrap font-mono font-semibold text-accent">
                  {formatTransferTime(storageRes.transferSeconds)}
                </span>
              </div>
            </div>
            <div className="mv-sheet-grid-4 gap-2">
              {storageRes.rows.map((r) => (
                <div
                  key={r.unit}
                  data-composite-row
                  onClick={() => void copyQuick(`${r.value} ${r.unit}`, `st-${r.unit}`)}
                  className="rounded-lg border border-separator/60 bg-window/70 hover:border-accent/60 px-2.5 py-2 cursor-pointer"
                >
                  <div className="text-caption text-tertiary">{r.unit}</div>
                  <div className="font-mono text-footnote font-medium text-primary truncate">{r.value}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'datetime' && (
        <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-4 space-y-4">
          <div className="mv-sheet-grid-2 gap-4">
            <div className="rounded-xl border border-separator/80 bg-elevated/60 p-4 space-y-3 min-w-0">
              <div className="text-footnote font-semibold text-primary">日期间隔与工作日计算</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="space-y-1 text-caption text-secondary min-w-0">
                  <span>开始日期</span>
                  <TextField type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="font-mono" />
                </label>
                <label className="space-y-1 text-caption text-secondary min-w-0">
                  <span>结束日期</span>
                  <TextField type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="font-mono" />
                </label>
              </div>
              {dateDiff && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                  <div className="rounded-lg bg-window/70 border border-separator/60 p-2.5 min-w-0">
                    <div className="text-caption text-tertiary truncate">相差天数</div>
                    <div className="font-mono text-headline font-semibold text-accent tabular-nums">{dateDiff.totalDays} 天</div>
                  </div>
                  <div className="rounded-lg bg-window/70 border border-separator/60 p-2.5 min-w-0">
                    <div className="text-caption text-tertiary truncate">周数</div>
                    <div className="font-mono text-body font-semibold text-primary tabular-nums">
                      {dateDiff.weeks} 周 {dateDiff.remDays} 天
                    </div>
                  </div>
                  <div className="rounded-lg bg-window/70 border border-separator/60 p-2.5 min-w-0">
                    <div className="text-caption text-tertiary truncate">工作日 (周一至五)</div>
                    <div className="font-mono text-body font-semibold text-primary tabular-nums">{dateDiff.workdays} 天</div>
                  </div>
                </div>
              )}
            </div>

            <div className="rounded-xl border border-separator/80 bg-elevated/60 p-4 space-y-3 min-w-0">
              <div className="text-footnote font-semibold text-primary">日期推算（基准日 ± 天数）</div>
              <div className="flex flex-wrap items-center gap-2">
                <TextField type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="flex-1 min-w-[140px] font-mono" />
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-caption text-secondary whitespace-nowrap">加减</span>
                  <TextField
                    type="number"
                    value={deltaDays}
                    onChange={(e) => setDeltaDays(e.target.value)}
                    className="w-24 font-mono"
                  />
                  <span className="text-caption text-secondary whitespace-nowrap">天</span>
                </div>
              </div>
              <div className="flex items-center justify-between rounded-lg bg-window/70 border border-separator/60 px-3 py-2.5">
                <span className="text-caption text-secondary">推算结果</span>
                <Button
                  size="xs"
                  variant="plain"
                  onClick={() => shiftedDate && void copyQuick(shiftedDate, 'shifted-date')}
                >
                  <span className="font-mono text-body font-semibold text-accent">{shiftedDate ?? '—'}</span>
                </Button>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-separator/80 bg-elevated/60 p-4 space-y-3">
            <div className="flex items-center gap-2 text-footnote font-semibold text-primary">
              <Globe2 className="w-4 h-4 text-accent" strokeWidth={1.75} />
              <span>全球主要时区实时对照</span>
            </div>
            <div className="mv-sheet-grid-4 gap-2">
              {WORLD_TIMEZONES.map((tz) => {
                const formatted = TZ_FORMATTERS.get(tz.id)?.format(nowMs) ?? ''
                return (
                  <div
                    key={tz.id}
                    data-composite-row
                    onClick={() => void copyQuick(`${tz.label} ${formatted}`, `tz-${tz.id}`)}
                    className="rounded-lg border border-separator/60 bg-window/70 hover:border-accent/60 p-2.5 cursor-pointer min-w-0"
                  >
                    <div className="flex items-center justify-between gap-1.5 text-caption">
                      <span className="font-medium text-primary truncate">{tz.label}</span>
                      <span className="shrink-0 whitespace-nowrap text-tertiary">
                        {copiedKey === `tz-${tz.id}` ? '✓ 已复制' : tz.region}
                      </span>
                    </div>
                    <div className="mt-1 font-mono text-footnote font-semibold text-accent tabular-nums">
                      {formatted}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </WorkbenchLayout>
  )
}
