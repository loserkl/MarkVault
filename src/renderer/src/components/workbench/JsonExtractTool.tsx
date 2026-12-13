// 先枚举可选路径，再按用户选择将字段值导出为列表或表格。
import { useMemo, useState } from 'react'
import { Braces, ClipboardPaste, Eraser, Sparkles, Wand2 } from 'lucide-react'
import { Button, FilterChip, SegmentedControl } from '../../ui'
import {
  discoverJsonPaths,
  extractJsonFields,
  type JsonExtractOutputMode
} from '../../utils/everydayTools'
import { SplitPane } from './SplitPane'
import {
  CodeBlockViewer,
  handleCodeEditorKeyDown,
  PaneHeader,
  TextResultActions,
  WorkbenchErrorBanner,
  WorkbenchLayout,
  workbenchFlushEditorClass,
  useInitialToolText,
  type WorkbenchToolProps
} from './WorkbenchLayout'

const SAMPLE_JSON = JSON.stringify(
  {
    code: 200,
    requestId: 'req_20261209_9012',
    data: {
      warehouse: '华东一号仓',
      orders: [
        { billNo: 'SO20261209001', sku: 'SKU-A01', qty: 12, amount: 1580.5 },
        { billNo: 'SO20261209002', sku: 'SKU-B09', qty: 5, amount: 640.0 },
        { billNo: 'SO20261209003', sku: 'SKU-C15', qty: 24, amount: 3120.75 }
      ]
    }
  },
  null,
  2
)

const SAMPLE_PATHS = '$.data.orders[*].billNo\n$.data.orders[*].amount'

export default function JsonExtractTool(tool: WorkbenchToolProps) {
  const [source, setSource] = useState(SAMPLE_JSON)
  useInitialToolText(tool.initialText, setSource)
  const [queries, setQueries] = useState(SAMPLE_PATHS)
  const [outputMode, setOutputMode] = useState<JsonExtractOutputMode>('values')
  const [dismissedError, setDismissedError] = useState('')

  const discoveredPaths = useMemo(() => discoverJsonPaths(source, 20), [source])

  const activePathSet = useMemo(
    () =>
      new Set(
        queries
          .split(/\r\n?|\n/)
          .map((line) => line.trim())
          .filter(Boolean)
      ),
    [queries]
  )

  const extracted = useMemo(() => {
    if (!source.trim() || !queries.trim()) {
      return { ok: true as const, text: '', status: '等待输入 JSON 与字段路径', empty: true, rows: [] }
    }
    try {
      const res = extractJsonFields(source, queries, outputMode)
      return { ok: true as const, ...res }
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : '提取失败',
        text: '',
        status: '解析失败',
        empty: true,
        rows: []
      }
    }
  }, [source, queries, outputMode])

  const errorMsg = !extracted.ok && extracted.error !== dismissedError ? extracted.error : ''

  const toggleSuggestedPath = (path: string) => {
    const lines = queries
      .split(/\r\n?|\n/)
      .map((l) => l.trim())
      .filter(Boolean)
    if (lines.includes(path)) {
      setQueries(lines.filter((l) => l !== path).join('\n'))
    } else {
      setQueries([...lines, path].join('\n'))
    }
  }

  const handlePasteJson = async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (!text.trim()) {
        tool.onToast('剪贴板为空', 'info')
        return
      }
      setSource(text)
      setDismissedError('')
      const paths = discoverJsonPaths(text, 20)
      if (paths.length > 0) {
        setQueries(paths.slice(0, 3).join('\n'))
      }
      tool.onToast('已粘贴 JSON 并自动识别可用路径', 'success')
    } catch {
      tool.onToast('读取剪贴板失败', 'error')
    }
  }

  const handleFormatSource = () => {
    try {
      const parsed = JSON.parse(source.replace(/^\uFEFF/, ''))
      setSource(JSON.stringify(parsed, null, 2))
      tool.onToast('已格式化 JSON 原文', 'success')
    } catch {
      tool.onToast('当前 JSON 格式有误，无法格式化', 'error')
    }
  }

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="JSON 批量取值"
      subtitle="自动识别字段路径，批量提取值并保留数值精度"
      icon={<Braces className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      headerActions={
        <SegmentedControl<JsonExtractOutputMode>
          size="sm"
          label="输出格式"
          value={outputMode}
          onChange={setOutputMode}
          options={[
            { value: 'values', label: '逐行纯值' },
            { value: 'json', label: '路径 JSON' },
            { value: 'csv', label: 'CSV 表格' }
          ]}
        />
      }
      toolbar={
        <div className="w-full space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="xs"
              variant="primary"
              icon={<ClipboardPaste className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => void handlePasteJson()}
            >
              粘贴 JSON
            </Button>
            <Button
              size="xs"
              variant="secondary"
              icon={<Wand2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={handleFormatSource}
              disabled={!source.trim()}
            >
              美化原文
            </Button>
            <Button
              size="xs"
              variant="plain"
              icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => {
                setSource(SAMPLE_JSON)
                setQueries(SAMPLE_PATHS)
                setDismissedError('')
              }}
            >
              示例
            </Button>
            <Button
              size="xs"
              variant="plain"
              icon={<Eraser className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => {
                setSource('')
                setQueries('')
                setDismissedError('')
              }}
              disabled={!source && !queries}
            >
              清空
            </Button>
          </div>
          {discoveredPaths.length > 0 && (
            <div className="flex items-center gap-1 flex-wrap max-h-[68px] overflow-y-auto mv-thin-scroll py-0.5">
              <span className="text-caption text-tertiary shrink-0 whitespace-nowrap mr-1">快捷路径：</span>
              {discoveredPaths.map((p) => (
                <FilterChip key={p} active={activePathSet.has(p)} onClick={() => toggleSuggestedPath(p)} className="max-w-full">
                  <span className="font-mono truncate">{p}</span>
                </FilterChip>
              ))}
            </div>
          )}
        </div>
      }
      statusBar={<span className="truncate">{extracted.ok ? extracted.status : extracted.error}</span>}
      actions={
        <TextResultActions
          text={extracted.ok ? extracted.text : ''}
          title="JSON 批量取值结果"
          tool={tool}
          language={outputMode === 'json' ? 'json' : 'text'}
          disabled={!extracted.ok || extracted.empty}
          compact
          copyLabel={outputMode === 'values' ? '复制值列表' : '复制结果'}
        />
      }
    >
      <WorkbenchErrorBanner error={errorMsg} onDismiss={() => setDismissedError(errorMsg)} />
      <SplitPane
        storageKey="mv:split:json-extract"
        defaultRatio={52}
        first={
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <PaneHeader
              title="JSON 原文"
              badge={source.trim() ? `${source.length.toLocaleString()} 字符` : undefined}
            />
            <textarea
              value={source}
              onChange={(e) => {
                setSource(e.target.value)
                setDismissedError('')
              }}
              onKeyDown={(e) => handleCodeEditorKeyDown(e, source, setSource)}
              spellCheck={false}
              placeholder="粘贴任意 JSON 对象或数组，将自动发现可点击提取的路径…"
              className={`${workbenchFlushEditorClass} flex-[3] border-b border-separator/70`}
            />
            <PaneHeader
              title="提取路径（每行一条）"
              badge={`${activePathSet.size} 条`}
              actions={
                queries.trim() ? (
                  <Button size="xs" variant="plain" onClick={() => setQueries('')}>
                    清空路径
                  </Button>
                ) : undefined
              }
            />
            <textarea
              value={queries}
              onChange={(e) => {
                setQueries(e.target.value)
                setDismissedError('')
              }}
              spellCheck={false}
              placeholder={'每行一条路径，如：\n$.data.orders[*].billNo\n$.data.orders[0].amount'}
              className={`${workbenchFlushEditorClass} flex-[1.2] min-h-[88px]`}
            />
          </div>
        }
        second={
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-window">
            <PaneHeader
              title={
                outputMode === 'values'
                  ? '提取结果（逐行纯值）'
                  : outputMode === 'csv'
                    ? '提取结果（CSV）'
                    : '提取结果（JSON）'
              }
              badge={extracted.ok && !extracted.empty ? `${extracted.rows.length} 项` : undefined}
            />
            <CodeBlockViewer
              code={extracted.ok ? extracted.text : ''}
              language={outputMode === 'json' ? 'json' : 'plaintext'}
              emptyText="点击上方快捷路径或在左侧输入路径即可实时提取"
            />
          </div>
        }
      />
    </WorkbenchLayout>
  )
}
