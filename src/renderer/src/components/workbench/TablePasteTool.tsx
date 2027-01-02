// 表格预览和导出沿用同一份列解析结果。
import { useEffect, useMemo, useState } from 'react'
import { ClipboardPaste, Eraser, Sparkles, Table2 } from 'lucide-react'
import { formatSelectedTableColumns } from '@shared/waveEBuiltinHelpers'
import { Button, Checkbox, FilterChip, SegmentedControl, Switch } from '../../ui'
import { useStoredChoice } from '../../utils/prefs'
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
  const [align, setAlign] = useStoredChoice<TablePasteAlign>(
    'mv:tablePaste:align',
    ['left', 'center', 'right'] as const,
    'left'
  )
  const [format, setFormat] = useStoredChoice<TablePasteFormat>(
    'mv:tablePaste:format',
    ['markdown', 'html', 'csv', 'tsv'] as const,
    'markdown'
  )
  const [viewMode, setViewMode] = useState<'code' | 'preview'>('code')
  const [excludedColIndices, setExcludedColIndices] = useState<number[]>([])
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

  useEffect(() => {
    setExcludedColIndices((prev) =>
      result.ok ? prev.filter((idx) => idx >= 0 && idx < result.headers.length) : []
    )
  }, [result.ok, result.headers.length])

  const selectedColIndices = useMemo(() => {
    if (!result.ok || result.headers.length === 0) return [] as number[]
    const excluded = new Set(excludedColIndices)
    const kept = result.headers.map((_, idx) => idx).filter((idx) => !excluded.has(idx))
    return kept.length > 0 ? kept : [0]
  }, [result.ok, result.headers, excludedColIndices])

  const duplicateHeaderSet = useMemo(() => {
    const counts = new Map<string, number>()
    if (result.ok) {
      for (const h of result.headers) counts.set(h, (counts.get(h) ?? 0) + 1)
    }
    return new Set(Array.from(counts.entries()).filter(([, c]) => c > 1).map(([k]) => k))
  }, [result.ok, result.headers])

  const toggleColumn = (colIdx: number) => {
    setExcludedColIndices((prev) => {
      if (prev.includes(colIdx)) {
        return prev.filter((i) => i !== colIdx)
      }
      if (result.ok && result.headers.length - prev.length <= 1) {
        tool.onToast('至少需要保留 1 列用于输出', 'info')
        return prev
      }
      return [...prev, colIdx]
    })
  }

  const filteredOutput = useMemo(() => {
    if (!result.ok || result.headers.length === 0) {
      return { text: '', selectedCount: 0, totalColumns: 0, rowCount: 0 }
    }
    return formatSelectedTableColumns({
      headers: result.headers,
      rows: result.rows,
      selectedIndices: selectedColIndices,
      align,
      format
    })
  }, [result.ok, result.headers, result.rows, selectedColIndices, align, format])

  const errorMsg = !result.ok && result.error !== dismissedError ? result.error : ''

  const handlePasteClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (!text.trim()) {
        tool.onToast('剪贴板中没有表格文本', 'info')
        return
      }
      setSource(text)
      setExcludedColIndices([])
      setDismissedError('')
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
                setExcludedColIndices([])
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
                setExcludedColIndices([])
                setDismissedError('')
              }}
              disabled={!source}
            >
              清空
            </Button>
          </div>
        </div>
      }
      statusBar={
        <span className="truncate">
          {result.ok && result.headers.length > 0
            ? `选中 ${filteredOutput.selectedCount}/${filteredOutput.totalColumns} 列，共 ${filteredOutput.rowCount} 行${filteredOutput.rowCount > 200 ? '（预览前 200 行，导出全部）' : ''}`
            : result.ok
              ? result.status
              : result.error}
        </span>
      }
      actions={
        <TextResultActions
          compact
          text={result.ok ? filteredOutput.text : ''}
          title="表格转换结果"
          tool={tool}
          language={format === 'markdown' ? '' : format === 'html' ? 'html' : 'text'}
          disabled={!result.ok || !filteredOutput.text}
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
              title={viewMode === 'preview' ? '可视化表格预览（勾选列控制导出）' : `${format.toUpperCase()} 输出`}
              badge={
                result.ok && result.headers.length > 0
                  ? `${filteredOutput.rowCount} 行 × ${filteredOutput.selectedCount}/${filteredOutput.totalColumns} 列`
                  : undefined
              }
              actions={
                <div className="flex items-center gap-1.5">
                  {excludedColIndices.length > 0 && (
                    <Button size="xs" variant="plain" onClick={() => setExcludedColIndices([])}>
                      全选列
                    </Button>
                  )}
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
                </div>
              }
            />
            {result.ok && result.headers.length > 1 && (
              <div className="shrink-0 px-3 py-1.5 border-b border-separator/60 bg-list/30 flex items-center gap-1 flex-wrap">
                <span className="text-caption text-tertiary mr-1">导出列：</span>
                {result.headers.map((h, colIdx) => {
                  const active = selectedColIndices.includes(colIdx)
                  const label = duplicateHeaderSet.has(h) ? `${h} (#${colIdx + 1})` : h
                  return (
                    <FilterChip key={colIdx} active={active} onClick={() => toggleColumn(colIdx)}>
                      {label}
                    </FilterChip>
                  )
                })}
              </div>
            )}
            {viewMode === 'code' ? (
              <CodeBlockViewer
                code={result.ok ? filteredOutput.text : ''}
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
                      {result.headers.map((h, i) => {
                        const checked = selectedColIndices.includes(i)
                        const label = duplicateHeaderSet.has(h) ? `${h} (#${i + 1})` : h
                        return (
                          <th
                            key={i}
                            style={{ textAlign: align }}
                            className={`border border-separator px-2.5 py-1.5 font-semibold whitespace-nowrap ${
                              checked ? 'text-primary' : 'text-tertiary opacity-50 line-through'
                            }`}
                          >
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <Checkbox checked={checked} onChange={() => toggleColumn(i)} />
                              <span>{label}</span>
                            </label>
                          </th>
                        )
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {previewRows.map((row, rIdx) => (
                      <tr key={rIdx} className="hover:bg-subtle-hover/50">
                        {row.map((cell, cIdx) => (
                          <td
                            key={cIdx}
                            style={{ textAlign: align }}
                            className={`border border-separator px-2.5 py-1.5 whitespace-pre-wrap ${
                              selectedColIndices.includes(cIdx) ? 'text-secondary' : 'text-tertiary opacity-40'
                            }`}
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
