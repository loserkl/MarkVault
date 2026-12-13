// 单笔与批量共用金额计算，税率换算和舍入由工具函数处理。
import { useMemo, useRef, useState } from 'react'
import { AlertTriangle, Calculator, Check, Copy, Eraser, Sparkles } from 'lucide-react'
import { parseBatchTaxLenient } from '@shared/waveEBuiltinHelpers'
import { Button, FilterChip, SegmentedControl, TextField } from '../../ui'
import { calculateTaxAmount } from '../../utils/everydayTools'
import { SplitPane } from './SplitPane'
import {
  PaneHeader,
  PasteClipboardButton,
  TextResultActions,
  useCopyFeedback,
  WorkbenchErrorBanner,
  WorkbenchLayout,
  workbenchFlushEditorClass,
  type WorkbenchToolProps
} from './WorkbenchLayout'

const QUICK_RATES = ['1', '3', '6', '9', '13']
const SAMPLE_BATCH = `软件服务费 12800.00\n服务器托管 3650.50\n接口实施费 8400`

export default function AmountTaxTool(tool: WorkbenchToolProps) {
  const [mode, setMode] = useState<'single' | 'batch'>('single')
  const [direction, setDirection] = useState<'gross' | 'net'>('gross')
  const [amountInput, setAmountInput] = useState('11300.00')
  const [batchInput, setBatchInput] = useState(SAMPLE_BATCH)
  const [rate, setRate] = useState('13')
  const [dismissedError, setDismissedError] = useState('')
  const batchTextareaRef = useRef<HTMLTextAreaElement>(null)
  const { copiedKey, copyText } = useCopyFeedback(tool.onToast)

  const jumpToBatchLine = (lineNo: number) => {
    const ta = batchTextareaRef.current
    if (!ta) return
    const lines = batchInput.split(/\r\n?|\n/)
    let start = 0
    for (let i = 0; i < Math.min(lineNo - 1, lines.length); i++) {
      start += lines[i].length + 1
    }
    const len = lines[lineNo - 1]?.length ?? 0
    ta.focus()
    ta.setSelectionRange(start, start + len)
    ta.scrollTop = Math.max(0, (lineNo - 1) * 20 - ta.clientHeight / 3)
  }

  const singleResult = useMemo(() => {
    if (mode !== 'single' || !amountInput.trim()) return null
    try {
      return { ok: true as const, data: calculateTaxAmount(amountInput, rate, direction === 'gross') }
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : '计算失败' }
    }
  }, [mode, amountInput, rate, direction])

  const batchResult = useMemo(() => {
    if (mode !== 'batch' || !batchInput.trim()) return null
    return parseBatchTaxLenient(batchInput, rate, direction === 'gross')
  }, [mode, batchInput, rate, direction])

  const activeError =
    mode === 'single'
      ? singleResult && !singleResult.ok
        ? singleResult.error
        : ''
      : batchResult && !batchResult.rateOk
        ? batchResult.rateError ?? '税率格式无效'
        : ''
  const errorMsg = activeError && activeError !== dismissedError ? activeError : ''

  const outputText =
    mode === 'single'
      ? singleResult?.ok
        ? singleResult.data.text
        : ''
      : batchResult && batchResult.rateOk && !batchResult.hasErrors
        ? batchResult.formalReportMarkdown
        : ''

  const statusText =
    mode === 'single'
      ? singleResult?.ok
        ? singleResult.data.status
        : activeError || '输入金额和税率'
      : batchResult
        ? !batchResult.rateOk
          ? batchResult.rateError ?? '税率无效'
          : batchResult.hasErrors
            ? `有效 ${batchResult.validRows.length} 行（含税小计 ¥${batchResult.subtotal.gross}）· ${batchResult.invalidRows.length} 行待修正后生成正式汇总`
            : `正式汇总 ${batchResult.validRows.length} 笔 · 含税合计 ¥${batchResult.subtotal.gross}（税率 ${rate.trim()}%，逐行舍入至分）`
        : '每行输入一笔金额'

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="金额与税率"
      subtitle="换算含税和未税金额，汇总多笔金额并转为人民币大写"
      icon={<Calculator className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      onPrimary={() => {
        if (outputText) void copyText(outputText, 'all', '已复制计算结果')
      }}
      onCopyResult={() => {
        if (outputText) void copyText(outputText, 'all', '已复制计算结果')
      }}
      headerActions={
        <SegmentedControl<'single' | 'batch'>
          size="sm"
          label="计算模式"
          value={mode}
          onChange={(v) => {
            setMode(v)
            setDismissedError('')
          }}
          options={[
            { value: 'single', label: '单笔计算' },
            { value: 'batch', label: '批量汇总' }
          ]}
        />
      }
      toolbar={
        <div className="w-full flex flex-wrap items-center gap-2">
          <SegmentedControl<'gross' | 'net'>
            size="sm"
            label="输入口径"
            value={direction}
            onChange={setDirection}
            options={[
              { value: 'gross', label: '已知含税 → 算未税' },
              { value: 'net', label: '已知未税 → 算含税' }
            ]}
          />
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="shrink-0 whitespace-nowrap text-caption text-tertiary">税率：</span>
            {QUICK_RATES.map((r) => (
              <FilterChip
                key={r}
                active={rate.trim() === r}
                onClick={() => {
                  setRate(r)
                  setDismissedError('')
                }}
              >
                {r}%
              </FilterChip>
            ))}
            <TextField
              controlSize="sm"
              value={rate}
              onChange={(e) => {
                setRate(e.target.value)
                setDismissedError('')
              }}
              placeholder="自定义"
              className="w-20 font-mono text-right"
            />
            <span className="shrink-0 text-caption text-tertiary">%</span>
          </div>
          <div className="flex items-center gap-1 ml-auto">
            <PasteClipboardButton
              onPaste={(text) => {
                if (mode === 'single') setAmountInput(text.trim())
                else setBatchInput(text)
                setDismissedError('')
              }}
              onToast={tool.onToast}
            />
            {mode === 'batch' && (
              <Button
                size="xs"
                variant="plain"
                icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => {
                  setBatchInput(SAMPLE_BATCH)
                  setDismissedError('')
                }}
              >
                示例
              </Button>
            )}
            <Button
              size="xs"
              variant="plain"
              icon={<Eraser className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => {
                if (mode === 'single') setAmountInput('')
                else setBatchInput('')
                setDismissedError('')
              }}
            >
              清空
            </Button>
          </div>
        </div>
      }
      statusBar={<span className="truncate">{statusText}</span>}
      actions={
        <TextResultActions
          text={outputText}
          title={mode === 'single' ? '金额与税率计算' : '批量税额汇总表'}
          tool={tool}
          language={mode === 'batch' ? '' : 'text'}
          disabled={!outputText}
          compact
          copyLabel={mode === 'batch' ? '复制汇总表' : '复制全部结果'}
        />
      }
    >
      <WorkbenchErrorBanner error={errorMsg} onDismiss={() => setDismissedError(errorMsg)} />
      {mode === 'single' ? (
        <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-5 space-y-4 bg-sidebar/20">
          <div className="max-w-2xl mx-auto space-y-4">
            <div className="rounded-xl border border-separator/80 bg-window p-4 shadow-xs space-y-2">
              <label className="block text-caption font-semibold text-secondary">
                {direction === 'gross' ? '含税金额（元，支持千分位与 ¥ 前缀）' : '未税金额（元，支持千分位与 ¥ 前缀）'}
              </label>
              <TextField
                value={amountInput}
                onChange={(e) => {
                  setAmountInput(e.target.value)
                  setDismissedError('')
                }}
                placeholder="例如：11,300.00"
                className="font-mono text-headline h-11"
              />
            </div>

            {singleResult?.ok && (
              <>
                <div className="mv-sheet-grid-3 gap-3">
                  {[
                    { key: 'net', label: '未税金额', value: `¥${singleResult.data.net}`, raw: singleResult.data.net },
                    { key: 'tax', label: `税额 (${rate.trim()}%)`, value: `¥${singleResult.data.tax}`, raw: singleResult.data.tax },
                    { key: 'gross', label: '含税金额', value: `¥${singleResult.data.gross}`, raw: singleResult.data.gross, highlight: true }
                  ].map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      data-composite-row="true"
                      onClick={() => void copyText(item.raw, item.key, `已复制${item.label}`)}
                      className="group text-left rounded-xl border border-separator/80 bg-window hover:border-accent/40 p-3.5 transition-colors shadow-xs min-w-0"
                    >
                      <div className="flex items-center justify-between gap-1.5 text-caption text-tertiary">
                        <span className="truncate">{item.label}</span>
                        {copiedKey === item.key ? (
                          <Check className="w-3.5 h-3.5 shrink-0 text-success" strokeWidth={2} />
                        ) : (
                          <Copy className="w-3.5 h-3.5 shrink-0 opacity-0 group-hover:opacity-75" strokeWidth={1.75} />
                        )}
                      </div>
                      <div
                        className={`mt-1.5 text-title font-semibold font-mono tabular-nums truncate ${
                          item.highlight ? 'text-accent' : 'text-primary'
                        }`}
                      >
                        {item.value}
                      </div>
                    </button>
                  ))}
                </div>

                <div className="rounded-xl border border-separator/80 bg-window p-4 shadow-xs space-y-2.5">
                  {[
                    { key: 'upperGross', label: '财务大写（含税金额）', value: singleResult.data.uppercaseGross },
                    { key: 'upperNet', label: '财务大写（未税金额）', value: singleResult.data.uppercaseNet }
                  ].map((row) => (
                    <div
                      key={row.key}
                      className="flex items-center justify-between gap-3 py-1.5 border-b last:border-b-0 border-separator/50"
                    >
                      <div className="min-w-0">
                        <div className="text-caption text-tertiary">{row.label}</div>
                        <div className="text-body font-semibold text-primary mt-0.5 break-all">
                          {row.value}
                        </div>
                      </div>
                      <Button
                        size="xs"
                        variant="secondary"
                        icon={
                          copiedKey === row.key ? (
                            <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
                          ) : (
                            <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                          )
                        }
                        onClick={() => void copyText(row.value, row.key, `已复制${row.label}`)}
                      >
                        {copiedKey === row.key ? '已复制' : '复制大写'}
                      </Button>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      ) : (
        <SplitPane
          storageKey="mv:split:amount-tax"
          defaultRatio={42}
          first={
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <PaneHeader title="批量金额明细（每行一笔，可带名称）" />
              <textarea
                ref={batchTextareaRef}
                value={batchInput}
                onChange={(e) => {
                  setBatchInput(e.target.value)
                  setDismissedError('')
                }}
                spellCheck={false}
                placeholder={'每行输入一个金额，或「项目名 金额」：\n软件服务费 12800.00\n服务器托管 3650.50'}
                className={workbenchFlushEditorClass}
              />
            </div>
          }
          second={
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-window">
              <PaneHeader
                title="税额汇总明细"
                badge={
                  batchResult && batchResult.rateOk
                    ? `${batchResult.validRows.length} 笔有效${batchResult.invalidRows.length > 0 ? ` · ${batchResult.invalidRows.length} 行待修正` : ''}`
                    : undefined
                }
              />
              {batchResult && batchResult.rateOk && (batchResult.validRows.length > 0 || batchResult.invalidRows.length > 0) ? (
                <div className="flex-1 min-h-0 overflow-auto mv-thin-scroll p-3.5 space-y-3">
                  {batchResult.invalidRows.length > 0 && (
                    <div className="rounded-xl border border-danger/30 bg-danger-soft/40 p-3 space-y-2 text-caption">
                      <div className="flex items-center gap-1.5 font-semibold text-danger">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                        <span>
                          发现 {batchResult.invalidRows.length} 行格式待修正（下方仍展示有效行小计，修正后开放导出正式汇总）
                        </span>
                      </div>
                      <div className="space-y-1">
                        {batchResult.invalidRows.map((bad) => (
                          <div
                            key={bad.lineNo}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-window/80 px-2.5 py-1.5 border border-danger/20"
                          >
                            <div className="min-w-0 flex-1">
                              <span className="font-mono font-semibold text-danger mr-1.5">第 {bad.lineNo} 行</span>
                              <code className="font-mono text-primary mr-2">{bad.raw}</code>
                              <span className="text-secondary">{bad.reason}</span>
                            </div>
                            <Button size="xs" variant="secondary" onClick={() => jumpToBatchLine(bad.lineNo)}>
                              定位修改
                            </Button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {batchResult.validRows.length > 0 && (
                    <table className="w-full border-collapse text-footnote">
                      <thead>
                        <tr className="bg-subtle/70">
                          <th className="border border-separator px-2 py-1.5 text-right font-semibold text-tertiary whitespace-nowrap w-12">行号</th>
                          <th className="border border-separator px-2.5 py-1.5 text-left font-semibold text-primary whitespace-nowrap">项目</th>
                          <th className="border border-separator px-2.5 py-1.5 text-right font-semibold text-primary whitespace-nowrap">未税金额</th>
                          <th className="border border-separator px-2.5 py-1.5 text-right font-semibold text-primary whitespace-nowrap">税额</th>
                          <th className="border border-separator px-2.5 py-1.5 text-right font-semibold text-primary whitespace-nowrap">含税金额</th>
                        </tr>
                      </thead>
                      <tbody>
                        {batchResult.validRows.map((r) => (
                          <tr key={r.lineNo} className="hover:bg-subtle-hover/50">
                            <td className="border border-separator px-2 py-1.5 text-right font-mono text-caption text-tertiary tabular-nums">
                              L{r.lineNo}
                            </td>
                            <td className="border border-separator px-2.5 py-1.5 text-secondary min-w-[96px]">{r.label}</td>
                            <td className="border border-separator px-2.5 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">¥{r.net}</td>
                            <td className="border border-separator px-2.5 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">¥{r.tax}</td>
                            <td className="border border-separator px-2.5 py-1.5 text-right font-mono tabular-nums whitespace-nowrap text-primary font-medium">¥{r.gross}</td>
                          </tr>
                        ))}
                        <tr className={batchResult.hasErrors ? 'bg-warning-soft/40 font-semibold' : 'bg-accent-soft/30 font-semibold'}>
                          <td colSpan={2} className="border border-separator px-2.5 py-2 text-primary">
                            {batchResult.hasErrors
                              ? `有效行小计（${batchResult.subtotal.count} 笔 · 待修正错误行后生成正式汇总）`
                              : `正式合计（${batchResult.subtotal.count} 笔 · ${direction === 'gross' ? '含税反算' : '未税正算'} · 税率 ${rate.trim()}%）`}
                          </td>
                          <td className="border border-separator px-2.5 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                            ¥{batchResult.subtotal.net}
                          </td>
                          <td className="border border-separator px-2.5 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                            ¥{batchResult.subtotal.tax}
                          </td>
                          <td className="border border-separator px-2.5 py-2 text-right font-mono tabular-nums whitespace-nowrap text-accent">
                            ¥{batchResult.subtotal.gross}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  )}
                  {!batchResult.hasErrors && batchResult.validRows.length > 0 && (() => {
                    let upperGross = ''
                    try {
                      upperGross = calculateTaxAmount(batchResult.subtotal.gross, '0', true).uppercaseGross
                    } catch {
                      upperGross = ''
                    }
                    if (!upperGross) return null
                    return (
                      <div className="rounded-lg border border-separator/80 bg-subtle/40 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                        <span className="min-w-0 flex-1 break-all text-footnote text-primary font-medium">
                          大写人民币：{upperGross}
                        </span>
                        <Button
                          size="xs"
                          variant="secondary"
                          onClick={() => void copyText(upperGross, 'batchUpper', '已复制合计大写人民币')}
                        >
                          {copiedKey === 'batchUpper' ? '已复制' : '复制大写'}
                        </Button>
                      </div>
                    )
                  })()}
                </div>
              ) : (
                <div className="flex-1 flex items-center justify-center text-caption text-tertiary">
                  在左侧输入多行金额即可生成税额明细与合计
                </div>
              )}
            </div>
          }
        />
      )}
    </WorkbenchLayout>
  )
}
