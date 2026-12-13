// 单笔与批量共用金额计算，税率换算和舍入由工具函数处理。
import { useMemo, useState } from 'react'
import { Calculator, Check, Copy, Eraser, Sparkles } from 'lucide-react'
import { Button, FilterChip, SegmentedControl, TextField } from '../../ui'
import { calculateBatchTaxAmounts, calculateTaxAmount } from '../../utils/everydayTools'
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
  const { copiedKey, copyText } = useCopyFeedback(tool.onToast)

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
    try {
      return { ok: true as const, data: calculateBatchTaxAmounts(batchInput, rate, direction === 'gross') }
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : '计算失败' }
    }
  }, [mode, batchInput, rate, direction])

  const activeError =
    mode === 'single'
      ? singleResult && !singleResult.ok
        ? singleResult.error
        : ''
      : batchResult && !batchResult.ok
        ? batchResult.error
        : ''
  const errorMsg = activeError && activeError !== dismissedError ? activeError : ''

  const outputText =
    mode === 'single'
      ? singleResult?.ok
        ? singleResult.data.text
        : ''
      : batchResult?.ok
        ? batchResult.data.text
        : ''

  const statusText =
    mode === 'single'
      ? singleResult?.ok
        ? singleResult.data.status
        : activeError || '输入金额和税率'
      : batchResult?.ok
        ? batchResult.data.status
        : activeError || '每行输入一笔金额'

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
                badge={batchResult?.ok ? `${batchResult.data.rows.length} 笔` : undefined}
              />
              {batchResult?.ok ? (
                <div className="flex-1 min-h-0 overflow-auto mv-thin-scroll p-3.5 space-y-3">
                  <table className="w-full border-collapse text-footnote">
                    <thead>
                      <tr className="bg-subtle/70">
                        <th className="border border-separator px-2.5 py-1.5 text-left font-semibold text-primary whitespace-nowrap">项目</th>
                        <th className="border border-separator px-2.5 py-1.5 text-right font-semibold text-primary whitespace-nowrap">未税金额</th>
                        <th className="border border-separator px-2.5 py-1.5 text-right font-semibold text-primary whitespace-nowrap">税额</th>
                        <th className="border border-separator px-2.5 py-1.5 text-right font-semibold text-primary whitespace-nowrap">含税金额</th>
                      </tr>
                    </thead>
                    <tbody>
                      {batchResult.data.rows.map((r, i) => (
                        <tr key={i} className="hover:bg-subtle-hover/50">
                          <td className="border border-separator px-2.5 py-1.5 text-secondary min-w-[96px]">{r.label}</td>
                          <td className="border border-separator px-2.5 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">¥{r.net}</td>
                          <td className="border border-separator px-2.5 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">¥{r.tax}</td>
                          <td className="border border-separator px-2.5 py-1.5 text-right font-mono tabular-nums whitespace-nowrap text-primary font-medium">¥{r.gross}</td>
                        </tr>
                      ))}
                      <tr className="bg-accent-soft/30 font-semibold">
                        <td className="border border-separator px-2.5 py-2 text-primary whitespace-nowrap">
                          合计（{batchResult.data.summary.count} 笔）
                        </td>
                        <td className="border border-separator px-2.5 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                          ¥{batchResult.data.summary.net}
                        </td>
                        <td className="border border-separator px-2.5 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                          ¥{batchResult.data.summary.tax}
                        </td>
                        <td className="border border-separator px-2.5 py-2 text-right font-mono tabular-nums whitespace-nowrap text-accent">
                          ¥{batchResult.data.summary.gross}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                  <div className="rounded-lg border border-separator/80 bg-subtle/40 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0 flex-1 break-all text-footnote text-primary font-medium">
                      大写人民币：{batchResult.data.summary.uppercaseGross}
                    </span>
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() =>
                        void copyText(batchResult.data.summary.uppercaseGross, 'batchUpper', '已复制合计大写人民币')
                      }
                    >
                      {copiedKey === 'batchUpper' ? '已复制' : '复制大写'}
                    </Button>
                  </div>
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
