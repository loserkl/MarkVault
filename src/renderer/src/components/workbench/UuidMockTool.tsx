// 同一批测试数据可以切换导出格式。
import { useMemo, useState } from 'react'
import { Check, Copy, Dices, RefreshCw } from 'lucide-react'
import {
  generateMockDataset,
  type MockKind,
  type MockOutputFormat
} from '@shared/newPlugins'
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
  const [seedTick, setSeedTick] = useState(0)

  const { copiedKey, copyText } = useCopyFeedback(props.onToast)

  const generated = useMemo(() => {
    void seedTick
    return generateMockDataset({
      kind,
      count,
      format,
      prefix,
      tableName
    })
  }, [kind, count, format, prefix, tableName, seedTick])

  const regenerate = () => {
    setSeedTick((n) => n + 1)
    props.onToast('已重新生成一批新数据', 'success')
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
        if (generated.output) void copyText(generated.output, 'mock', '已复制生成结果')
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
              重新生成
            </Button>
          </div>
        </>
      }
      statusBar={
        <span className="truncate">
          已生成 {generated.rows.length} 条记录 · Cmd/Ctrl+Enter 刷新生成 · Cmd/Ctrl+Shift+C 一键复制
        </span>
      }
      actions={
        <TextResultActions
          text={generated.output}
          title={`测试数据-${KIND_OPTIONS.find((x) => x.value === kind)?.label ?? kind}`}
          tool={props}
          language={format === 'markdown' ? '' : FORMAT_LANG[format]}
          compact
        />
      }
    >
      <div className="flex flex-col flex-1 min-h-0">
        <PaneHeader
          title={KIND_OPTIONS.find((x) => x.value === kind)?.label ?? '生成结果'}
          badge={
            <span className="text-caption text-tertiary tabular-nums">
              {generated.rows.length} 条 · {format.toUpperCase()}
            </span>
          }
          actions={
            generated.rows.length > 0 ? (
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
                  const firstLine = generated.output.split('\n')[0] ?? ''
                  const firstRow = generated.rows[0]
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
          code={generated.output}
          language={FORMAT_LANG[format]}
          emptyText="点击上方重新生成即可获取测试数据"
        />
      </div>
    </WorkbenchLayout>
  )
}
