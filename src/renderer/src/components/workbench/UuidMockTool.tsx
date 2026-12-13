// 同一批测试数据可以切换导出格式。
import { useMemo, useState } from 'react'
import { Check, Copy, Dices, RefreshCw } from 'lucide-react'
import {
  generateMockDataset,
  type MockKind,
  type MockOutputFormat
} from '@shared/newPlugins'
import { formatMockRowsBatch, type MockRowLike } from '@shared/waveEBuiltinHelpers'
import { Button, DropdownSelect, SegmentedControl, TextField } from '../../ui'
import {
  CodeBlockViewer,
  PaneHeader,
  TextResultActions,
  WorkbenchLayout,
  useCopyFeedback,
  type WorkbenchToolProps
} from './WorkbenchLayout'

const KIND_OPTIONS: Array<{ value: MockKind; label: string }> = [
  { value: 'uuid', label: '标准 UUID v4' },
  { value: 'uuid-compact', label: '32 位无横线 UUID' },
  { value: 'nanoid', label: 'NanoID (21 位短码)' },
  { value: 'bill-no', label: '业务单据编号' },
  { value: 'user-records', label: '测试用户名单' },
  { value: 'order-records', label: '测试订单数据' }
]

const FORMAT_LANG: Record<MockOutputFormat, string> = {
  lines: 'plaintext',
  json: 'json',
  csv: 'plaintext',
  markdown: 'markdown',
  sql: 'sql'
}

export default function UuidMockTool(props: WorkbenchToolProps) {
  const [kind, setKind] = useState<MockKind>('uuid')
  const [count, setCount] = useState(10)
  const [format, setFormat] = useState<MockOutputFormat>('lines')
  const [prefix, setPrefix] = useState('SO2026')
  const [tableName, setTableName] = useState('biz_orders')
  const [batch, setBatch] = useState<{
    kind: MockKind
    count: number
    prefix: string
    rows: MockRowLike[]
  }>(() => ({
    kind: 'uuid',
    count: 10,
    prefix: 'SO2026',
    rows: generateMockDataset({ kind: 'uuid', count: 10, format: 'lines', prefix: 'SO2026', tableName: 'biz_orders' }).rows
  }))

  const { copiedKey, copyText } = useCopyFeedback(props.onToast)

  // Format & SQL tableName ONLY reformat the current batch without regenerating IDs!
  const formattedOutput = useMemo(
    () => formatMockRowsBatch(batch.rows, format, tableName),
    [batch.rows, format, tableName]
  )

  const rulesPendingRegen =
    kind !== batch.kind ||
    count !== batch.count ||
    ((kind === 'bill-no' || kind === 'order-records') && prefix !== batch.prefix)

  const regenerate = () => {
    const next = generateMockDataset({
      kind,
      count,
      format,
      prefix,
      tableName
    })
    setBatch({ kind, count, prefix, rows: next.rows })
    props.onToast('已按当前设置生成新一批数据', 'success')
  }

  return (
    <WorkbenchLayout
      pluginId={props.pluginId}
      title="编号与测试数据生成"
      subtitle="批量生成 UUID、业务单号与模拟测试数据"
      icon={<Dices className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      plugins={props.plugins}
      onClose={props.onClose}
      onSwitchPlugin={props.onSwitchPlugin}
      onOpenPluginCenter={props.onOpenPluginCenter}
      onPrimary={regenerate}
      onCopyResult={() => {
        if (formattedOutput) void copyText(formattedOutput, 'mock', '已复制生成结果')
      }}
      flush
      toolbar={
        <>
          <div className="w-44">
            <DropdownSelect
              size="sm"
              value={kind}
              onChange={(v) => setKind(v as MockKind)}
              options={KIND_OPTIONS}
            />
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-caption text-secondary shrink-0 whitespace-nowrap">条数</span>
            <TextField
              controlSize="sm"
              type="number"
              min={1}
              max={200}
              value={String(count)}
              onChange={(e) => setCount(Math.max(1, Math.min(200, Number(e.target.value) || 1)))}
              className="w-20"
            />
          </div>
          {(kind === 'bill-no' || kind === 'order-records') && (
            <div className="flex items-center gap-1.5">
              <span className="text-caption text-secondary shrink-0 whitespace-nowrap">单号前缀</span>
              <TextField
                controlSize="sm"
                value={prefix}
                onChange={(e) => setPrefix(e.target.value)}
                placeholder="SO2026"
                className="w-28"
              />
            </div>
          )}
          {format === 'sql' && (
            <div className="flex items-center gap-1.5">
              <span className="text-caption text-secondary shrink-0 whitespace-nowrap">表名</span>
              <TextField
                controlSize="sm"
                value={tableName}
                onChange={(e) => setTableName(e.target.value)}
                placeholder="biz_orders"
                className="w-32"
              />
            </div>
          )}
          <SegmentedControl
            size="sm"
            value={format}
            onChange={(v) => setFormat(v as MockOutputFormat)}
            options={[
              { value: 'lines', label: '逐行' },
              { value: 'json', label: 'JSON' },
              { value: 'csv', label: 'CSV' },
              { value: 'markdown', label: 'MD 表格' },
              { value: 'sql', label: 'SQL' }
            ]}
          />
          <div className="ml-auto">
            <Button
              size="sm"
              variant="primary"
              icon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={regenerate}
            >
              {rulesPendingRegen ? '按新设置生成' : '重新生成'}
            </Button>
          </div>
        </>
      }
      statusBar={
        <span className="truncate">
          当前批次共 {batch.rows.length} 条记录（切换导出格式或表名不改变数据内容）· Cmd/Ctrl+Enter 重新生成
        </span>
      }
      actions={
        <TextResultActions
          text={formattedOutput}
          title={`测试数据-${KIND_OPTIONS.find((x) => x.value === batch.kind)?.label ?? batch.kind}`}
          tool={props}
          language={format === 'markdown' ? '' : FORMAT_LANG[format]}
          compact
        />
      }
    >
      <div className="flex flex-col flex-1 min-h-0">
        {rulesPendingRegen && (
          <div className="shrink-0 px-3.5 py-2 border-b border-accent/30 bg-accent-soft/30 flex flex-wrap items-center justify-between gap-2 text-caption text-primary">
            <span>数据类型/条数/前缀已调整；当前仍保留上一批记录以便切换多格式导出。</span>
            <Button size="xs" variant="primary" onClick={regenerate}>
              按新设置生成
            </Button>
          </div>
        )}
        <PaneHeader
          title={KIND_OPTIONS.find((x) => x.value === batch.kind)?.label ?? '生成结果'}
          badge={
            <span className="text-caption text-tertiary tabular-nums">
              {batch.rows.length} 条 · {format.toUpperCase()}（同批数据）
            </span>
          }
          actions={
            batch.rows.length > 0 ? (
              <Button
                size="xs"
                variant="plain"
                icon={
                  copiedKey === 'first' ? (
                    <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
                  ) : (
                    <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                  )
                }
                onClick={() => {
                  const firstLine = formattedOutput.split('\n')[0] ?? ''
                  const firstRow = batch.rows[0]
                  const firstVal =
                    Object.keys(firstRow).length === 1
                      ? String(Object.values(firstRow)[0])
                      : JSON.stringify(firstRow)
                  void copyText(format === 'lines' ? firstLine : firstVal, 'first', '已复制第 1 条记录')
                }}
              >
                {copiedKey === 'first' ? '已复制' : '复制首条'}
              </Button>
            ) : undefined
          }
        />
        <CodeBlockViewer
          code={formattedOutput}
          language={FORMAT_LANG[format]}
          emptyText="点击上方重新生成即可获取测试数据"
        />
      </div>
    </WorkbenchLayout>
  )
}
