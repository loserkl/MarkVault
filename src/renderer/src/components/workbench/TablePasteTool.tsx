// 表格预览和导出沿用同一份列解析结果。
import { useMemo, useState } from 'react'
import { ClipboardPaste, Eraser, Sparkles, Table2 } from 'lucide-react'
import { Button, SegmentedControl, Switch } from '../../ui'
import {
  makePastedTable,
  type TablePasteAlign,
  type TablePasteFormat
} from '../../utils/everydayTools'
import { SplitPane } from './SplitPane'
import {
  CodeBlockViewer,
  PaneHeader,
  TextResultActions,
  WorkbenchErrorBanner,
  WorkbenchLayout,
  workbenchFlushEditorClass,
  useInitialToolText,
  type WorkbenchToolProps
} from './WorkbenchLayout'

const SAMPLE_TSV = [
  '单据编号\t仓库名称\t商品数量\t状态',
  'SO20261209001\t华东一号仓\t120\t已出库',
  'SO20261209002\t华南二号仓\t85\t待复核',
  'SO20261209003\t华北总仓\t240\t已完成'
].join('\n')

export default function TablePasteTool(tool: WorkbenchToolProps) {
  const [source, setSource] = useState(SAMPLE_TSV)
  useInitialToolText(tool.initialText, setSource)
  const [delimiterMode, setDelimiterMode] = useState<'auto' | 'tsv' | 'csv'>('auto')
  const [hasHeader, setHasHeader] = useState(true)
  const [align, setAlign] = useState<TablePasteAlign>('left')
  const [format, setFormat] = useState<TablePasteFormat>('markdown')
  const [viewMode, setViewMode] = useState<'code' | 'preview'>('code')
  const [dismissedError, setDismissedError] = useState('')

  const result = useMemo(() => {
    if (!source.trim()) {
      return { ok: true as const, text: '', status: '等待粘贴 Excel / CSV / TSV 数据', headers: [] as string[], rows: [] as string[][] }
    }
    try {
      const out = makePastedTable(source, delimiterMode, hasHeader, { align, format })
      return { ok: true as const, ...out }
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : '转换失败',
        text: '',
        status: '解析失败',
        headers: [] as string[],
        rows: [] as string[][]
      }
    }
  }, [source, delimiterMode, hasHeader, align, format])

  const errorMsg = !result.ok && result.error !== dismissedError ? result.error : ''

  const handlePasteClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (!text.trim()) {
        tool.onToast('剪贴板中没有表格文本', 'info')
        return
      }
      setSource(text)
      setDismissedError('')
      tool.onToast('已粘贴并实时转换表格', 'success')
    } catch {
      tool.onToast('读取剪贴板失败', 'error')
    }
  }

  const previewRows = result.ok ? result.rows.slice(0, 200) : []

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="表格快贴"
      subtitle="粘贴表格单元格，转为 Markdown、HTML 或 CSV"
      icon={<Table2 className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      toolbar={
        <div className="w-full flex flex-wrap items-center gap-2">
          <SegmentedControl<TablePasteFormat>
            size="sm"
            label="输出格式"
            value={format}
            onChange={setFormat}
            options={[
              { value: 'markdown', label: 'Markdown' },
              { value: 'html', label: 'HTML' },
              { value: 'csv', label: 'CSV' },
              { value: 'tsv', label: 'TSV' }
            ]}
          />
          <Button
            size="sm"
            variant="primary"
            icon={<ClipboardPaste className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => void handlePasteClipboard()}
          >
            粘贴表格
          </Button>
          <SegmentedControl<'auto' | 'tsv' | 'csv'>
            size="sm"
            label="分隔符"
            value={delimiterMode}
            onChange={setDelimiterMode}
            options={[
              { value: 'auto', label: '自动' },
              { value: 'tsv', label: 'Excel / Tab' },
              { value: 'csv', label: 'CSV 逗号' }
            ]}
          />
          {(format === 'markdown' || format === 'html') && (
            <SegmentedControl<TablePasteAlign>
              size="sm"
              label="对齐方式"
              value={align}
              onChange={setAlign}
              options={[
                { value: 'left', label: '左对齐' },
                { value: 'center', label: '居中' },
                { value: 'right', label: '右对齐' }
              ]}
            />
          )}
          <label className="inline-flex items-center gap-1.5 text-caption text-secondary cursor-pointer whitespace-nowrap">
            <Switch checked={hasHeader} onChange={setHasHeader} ariaLabel="首行作为表头" />
            <span>首行作表头</span>
          </label>
          <div className="flex items-center gap-1 ml-auto">
            <Button
              size="sm"
              variant="plain"
              icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => {
                setSource(SAMPLE_TSV)
                setDismissedError('')
              }}
            >
              示例
            </Button>
            <Button
              size="sm"
              variant="plain"
              icon={<Eraser className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => {
                setSource('')
                setDismissedError('')
              }}
              disabled={!source}
            >
              清空
            </Button>
          </div>
        </div>
      }
      statusBar={<span className="truncate">{result.ok ? result.status : result.error}</span>}
      actions={
        <TextResultActions
          compact
          text={result.ok ? result.text : ''}
          title="表格转换结果"
          tool={tool}
          language={format === 'markdown' ? '' : format === 'html' ? 'html' : 'text'}
          disabled={!result.ok || !result.text}
          copyLabel={`复制 ${format.toUpperCase()}`}
        />
      }
    >
      <WorkbenchErrorBanner error={errorMsg} onDismiss={() => setDismissedError(errorMsg)} />
      <SplitPane
        storageKey="mv:split:table-paste"
        defaultRatio={45}
        first={
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <PaneHeader
              title="原始表格"
              badge={source.trim() ? `${source.split(/\r?\n/).length} 行` : undefined}
            />
            <textarea
              value={source}
              onChange={(e) => {
                setSource(e.target.value)
                setDismissedError('')
              }}
              spellCheck={false}
              placeholder="粘贴表格或 CSV、TSV 文本"
              className={workbenchFlushEditorClass}
            />
          </div>
        }
        second={
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-window">
            <PaneHeader
              title={viewMode === 'preview' ? '可视化表格预览' : `${format.toUpperCase()} 输出`}
              badge={result.ok && result.headers.length > 0 ? `${result.rows.length} × ${result.headers.length}` : undefined}
              actions={
                <SegmentedControl<'code' | 'preview'>
                  size="sm"
                  label="视图模式"
                  value={viewMode}
                  onChange={setViewMode}
                  options={[
                    { value: 'code', label: '源码' },
                    { value: 'preview', label: '预览' }
                  ]}
                />
              }
            />
            {viewMode === 'code' ? (
              <CodeBlockViewer
                code={result.ok ? result.text : ''}
                language={format === 'html' ? 'xml' : format === 'markdown' ? 'markdown' : 'plaintext'}
                emptyText="在左侧粘贴 Excel / CSV 数据后即刻生成"
              />
            ) : result.ok && result.headers.length > 0 ? (
              <div className="flex-1 min-h-0 overflow-auto mv-thin-scroll p-3">
                {result.rows.length > 200 && (
                  <p className="text-caption text-tertiary mb-2">
                    预览仅展示前 200 行（共 {result.rows.length} 行，复制/导出包含全部数据）
                  </p>
                )}
                <table className="w-full border-collapse text-footnote">
                  <thead>
                    <tr className="bg-subtle/70">
                      {result.headers.map((h, i) => (
                        <th
                          key={i}
                          style={{ textAlign: align }}
                          className="border border-separator px-2.5 py-1.5 font-semibold text-primary whitespace-nowrap"
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {previewRows.map((row, rIdx) => (
                      <tr key={rIdx} className="hover:bg-subtle-hover/50">
                        {row.map((cell, cIdx) => (
                          <td
                            key={cIdx}
                            style={{ textAlign: align }}
                            className="border border-separator px-2.5 py-1.5 text-secondary whitespace-pre-wrap"
                          >
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="flex-1 flex items-center justify-center text-caption text-tertiary">
                暂无预览
              </div>
            )}
          </div>
        }
      />
    </WorkbenchLayout>
  )
}
