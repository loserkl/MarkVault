import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeftRight,
  ChevronDown,
  Download,
  FileUp,
  Play,
  Sparkles,
  Table2,
  Trash2,
  WrapText
} from 'lucide-react'
import { inspectDataConversionDiff } from '@shared/waveEBuiltinHelpers'
import {
  Button,
  Checkbox,
  IconButton,
  MenuItem,
  PortalMenu,
  SegmentedControl,
  Select,
  Switch
} from '../../ui'
import {
  asDataRows,
  buildExcelFile,
  detectDataFormat,
  flattenDataRows,
  parseData,
  readLocalDataFile,
  rowHeaders,
  stringifyData,
  type DataFormat,
  type DataRow,
  type DataValue,
  unwrapTabularRecords
} from '../../utils/workbenchData'
import { SplitPane } from './SplitPane'
import {
  CodeBlockViewer,
  downloadLocalFile,
  formatByteCount,
  formatWorkbenchError,
  PaneHeader,
  PasteClipboardButton,
  TextResultActions,
  WorkbenchErrorBanner,
  WorkbenchLayout,
  workbenchFlushEditorClass,
  useInitialToolText,
  type WorkbenchToolProps
} from './WorkbenchLayout'

const SOURCE_FORMATS: Array<{ value: DataFormat; label: string }> = [
  { value: 'json', label: 'JSON' },
  { value: 'yaml', label: 'YAML' },
  { value: 'xml', label: 'XML' },
  { value: 'csv', label: 'CSV' },
  { value: 'tsv', label: 'TSV' },
  { value: 'markdown', label: 'Markdown 表格' }
]

const TARGET_FORMATS: Array<{ value: DataFormat; label: string }> = [
  { value: 'json', label: 'JSON' },
  { value: 'yaml', label: 'YAML' },
  { value: 'xml', label: 'XML' },
  { value: 'csv', label: 'CSV' },
  { value: 'tsv', label: 'TSV' },
  { value: 'markdown', label: 'Markdown 表格' },
  { value: 'excel', label: 'Excel (.xlsx)' }
]

const SAMPLES = [
  {
    label: '嵌套 JSON → Markdown 表格',
    source: 'json' as DataFormat,
    target: 'markdown' as DataFormat,
    text: JSON.stringify(
      [
        { id: 101, user: { name: '林夏', role: '后端' }, status: 'active', score: 96 },
        { id: 102, user: { name: '陈墨', role: '前端' }, status: 'active', score: 92 },
        { id: 103, user: { name: '苏然', role: '设计' }, status: 'review', score: 89 }
      ],
      null,
      2
    )
  },
  {
    label: 'Markdown 表格 → JSON',
    source: 'markdown' as DataFormat,
    target: 'json' as DataFormat,
    text: '| 订单号 | 客户 | 金额 | 状态 |\n| --- | --- | --- | --- |\n| ORD-01 | 华东仓 | 1280.5 | 已发货 |\n| ORD-02 | 华南仓 | 640.0 | 待审核 |'
  },
  {
    label: 'YAML 配置 → JSON',
    source: 'yaml' as DataFormat,
    target: 'json' as DataFormat,
    text: 'service: markvault-api\nport: 8080\ndatabase:\n  host: 127.0.0.1\n  pool: 16\nfeatures:\n  - offline-first\n  - git-sync'
  },
  {
    label: 'XML 接口报文 → YAML',
    source: 'xml' as DataFormat,
    target: 'yaml' as DataFormat,
    text: '<?xml version="1.0" encoding="UTF-8"?>\n<response code="200">\n  <item id="1"><name>笔记本</name><price>28</price></item>\n  <item id="2"><name>钢笔</name><price>65</price></item>\n</response>'
  }
]

function targetHighlightLang(fmt: DataFormat): string {
  if (fmt === 'json') return 'json'
  if (fmt === 'yaml') return 'yaml'
  if (fmt === 'xml') return 'xml'
  if (fmt === 'markdown') return 'markdown'
  return 'plaintext'
}

function targetFileExt(fmt: DataFormat): string {
  if (fmt === 'markdown') return 'md'
  if (fmt === 'excel') return 'xlsx'
  return fmt
}

export default function DataConverterTool(tool: WorkbenchToolProps) {
  const [sourceFormat, setSourceFormat] = useState<DataFormat>('json')
  const [targetFormat, setTargetFormat] = useState<DataFormat>('markdown')
  const [autoConvert, setAutoConvert] = useState(true)
  const [sourceText, setSourceText] = useState(SAMPLES[0].text)
  useInitialToolText(tool.initialText, setSourceText)
  const [outputText, setOutputText] = useState('')
  const [parsedPreview, setParsedPreview] = useState<DataValue | null>(null)
  const [outputView, setOutputView] = useState<'code' | 'table' | 'edit'>('code')
  const [showDiffCheck, setShowDiffCheck] = useState(false)
  const [wrap, setWrap] = useState(true)
  const [error, setError] = useState('')

  // Format options
  const [jsonIndent, setJsonIndent] = useState<number>(2)
  const [sortKeys, setSortKeys] = useState(false)
  const [flatten, setFlatten] = useState(true)
  const [csvDelimiter, setCsvDelimiter] = useState(',')
  const [csvBom, setCsvBom] = useState(true)
  const [xmlRoot, setXmlRoot] = useState('root')
  const [xmlItem, setXmlItem] = useState('item')
  const [excelSheetName, setExcelSheetName] = useState('数据')

  // Multi-sheet Excel import state
  const [excelFile, setExcelFile] = useState<File | null>(null)
  const [excelSheets, setExcelSheets] = useState<string[]>([])
  const [excelSheetIdx, setExcelSheetIdx] = useState(0)
  const [fileInfo, setFileInfo] = useState('')

  const [sampleOpen, setSampleOpen] = useState(false)
  const sampleBtnRef = useRef<HTMLButtonElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const runSeqRef = useRef(0)

  const runConvert = async (
    text = sourceText,
    srcFmt = sourceFormat,
    dstFmt = targetFormat
  ) => {
    const seq = ++runSeqRef.current
    if (!text.trim()) {
      setOutputText('')
      setParsedPreview(null)
      setError('')
      return
    }
    setError('')
    try {
      const value = await parseData(text, srcFmt)
      const effectiveTarget: DataFormat = dstFmt === 'excel' ? 'csv' : dstFmt
      const formatted = await stringifyData(value, effectiveTarget, {
        jsonIndent,
        sortKeys,
        flatten,
        csvDelimiter: dstFmt === 'csv' ? csvDelimiter : ',',
        xmlRoot,
        xmlItem
      })
      if (seq !== runSeqRef.current) return
      setParsedPreview(value)
      setOutputText(formatted)
    } catch (err) {
      if (seq === runSeqRef.current) {
        setParsedPreview(null)
        setOutputText('')
        setError(formatWorkbenchError(err, '数据转换失败'))
      }
    }
  }

  const pasteImmediateRef = useRef(false)
  useEffect(() => {
    if (!autoConvert || sourceText.length > 100_000) return
    const delay = pasteImmediateRef.current ? 0 : 80
    pasteImmediateRef.current = false
    const timer = window.setTimeout(() => {
      void runConvert()
    }, delay)
    return () => window.clearTimeout(timer)
  }, [sourceText, sourceFormat, targetFormat, autoConvert, jsonIndent, sortKeys, flatten, csvDelimiter, xmlRoot, xmlItem])

  // Lazy: only flatten & scan 100k+ rows when user actually opens "表格" view or "差异核对"
  const needTabularInspection = outputView === 'table' || showDiffCheck

  const normalizedRows = useMemo<DataRow[] | null>(() => {
    if (!needTabularInspection || parsedPreview === null) return null
    try {
      const raw = asDataRows(unwrapTabularRecords(parsedPreview))
      return raw.length > 0 ? (flatten ? flattenDataRows(raw) : raw) : null
    } catch {
      return null
    }
  }, [needTabularInspection, parsedPreview, flatten])

  const previewTable = useMemo<{ headers: string[]; rows: DataRow[]; totalRows: number } | null>(() => {
    if (outputView !== 'table' || !normalizedRows) return null
    const headers = rowHeaders(normalizedRows)
    if (!headers.length) return null
    return { headers, rows: normalizedRows.slice(0, 300), totalRows: normalizedRows.length }
  }, [outputView, normalizedRows])

  const conversionDiff = useMemo(() => {
    if (!showDiffCheck) return { issues: [], summary: '' }
    if (parsedPreview === null) return { issues: [], summary: '请先执行转换后核对差异' }
    if (!normalizedRows) return { issues: [], summary: '当前数据结构非表格行数组，无需行列差异核对' }
    try {
      return inspectDataConversionDiff({
        sourceRows: normalizedRows as Array<Record<string, unknown>>,
        targetFormat
      })
    } catch {
      return { issues: [], summary: '当前数据结构非表格行数组，无需行列差异核对' }
    }
  }, [showDiffCheck, parsedPreview, normalizedRows, targetFormat])

  const handleFile = async (file: File, sheetIdx = 0) => {
    setError('')
    setParsedPreview(null)
    setOutputText('')
    try {
      const loaded = await readLocalDataFile(file, sheetIdx)
      setSourceFormat(loaded.format)
      setSourceText(loaded.text)
      setFileInfo(loaded.info)
      if (loaded.sheets && loaded.sheets.length > 1) {
        setExcelFile(file)
        setExcelSheets(loaded.sheets)
        setExcelSheetIdx(sheetIdx)
      } else {
        setExcelFile(null)
        setExcelSheets([])
      }
      tool.onToast(`已导入「${loaded.info}」`, 'success')
    } catch (err) {
      setError(formatWorkbenchError(err, '导入文件失败'))
    }
  }

  const swapDirection = () => {
    const nextSource: DataFormat = targetFormat === 'excel' ? 'csv' : targetFormat
    const nextTarget: DataFormat = sourceFormat
    setSourceFormat(nextSource)
    setTargetFormat(nextTarget)
    setExcelFile(null)
    setExcelSheets([])
    setFileInfo('')
    if (outputText.trim()) {
      setSourceText(outputText)
    }
  }

  const handleDownload = async () => {
    if (!outputText) return
    try {
      if (targetFormat === 'excel') {
        const blob = await buildExcelFile(outputText, excelSheetName)
        downloadLocalFile(blob, 'converted.xlsx')
      } else {
        const payload = targetFormat === 'csv' && csvBom ? `\uFEFF${outputText}` : outputText
        downloadLocalFile(new Blob([payload], { type: 'text/plain;charset=utf-8' }), `converted.${targetFileExt(targetFormat)}`)
      }
      tool.onToast('已导出转换结果', 'success')
    } catch (err) {
      setError(formatWorkbenchError(err, '导出文件失败'))
    }
  }

  const leftPane = (
    <div
      className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        const f = e.dataTransfer.files?.[0]
        if (f) void handleFile(f, 0)
      }}
    >
      <PaneHeader
        title={`源数据 · ${SOURCE_FORMATS.find((f) => f.value === sourceFormat)?.label ?? sourceFormat}`}
        badge={fileInfo ? <span className="text-caption text-tertiary font-normal truncate max-w-[180px]">{fileInfo}</span> : null}
        actions={
          <div className="flex items-center gap-1">
            {excelSheets.length > 1 && excelFile && (
              <Select
                controlSize="sm"
                className="w-28"
                ariaLabel="选择工作表"
                value={String(excelSheetIdx)}
                onChange={(e) => void handleFile(excelFile, Number(e.target.value))}
              >
                {excelSheets.map((name, idx) => (
                  <option key={name} value={String(idx)}>
                    {name}
                  </option>
                ))}
              </Select>
            )}
            <Button
              size="xs"
              variant="plain"
              onClick={() => {
                const detected = detectDataFormat(sourceText)
                setSourceFormat(detected)
                tool.onToast(`已自动识别为 ${detected.toUpperCase()}`, 'info')
              }}
              disabled={!sourceText.trim()}
            >
              自动识别
            </Button>
            <Button
              size="xs"
              variant="secondary"
              icon={<FileUp className="w-3 h-3" strokeWidth={1.75} />}
              onClick={() => fileInputRef.current?.click()}
            >
              导入
            </Button>
          </div>
        }
      />
      <textarea
        className={workbenchFlushEditorClass}
        value={sourceText}
        onChange={(e) => {
          setSourceText(e.target.value)
          setFileInfo('')
        }}
        onPaste={(e) => {
          pasteImmediateRef.current = true
          const pasted = e.clipboardData.getData('text')
          if (!sourceText.trim() && pasted.trim()) {
            setSourceFormat(detectDataFormat(pasted))
          }
        }}
        placeholder="粘贴数据或拖入 .xlsx 文件…"
        spellCheck={false}
      />
    </div>
  )

  const rightPane = (
    <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
      <PaneHeader
        title={`输出结果 · ${TARGET_FORMATS.find((f) => f.value === targetFormat)?.label ?? targetFormat}`}
        badge={
          previewTable ? (
            <span className="px-1.5 py-0.5 rounded-full bg-success-soft text-success text-caption font-normal tabular-nums">
              {previewTable.rows.length} 行 × {previewTable.headers.length} 列
            </span>
          ) : null
        }
        actions={
          <div className="flex items-center gap-1">
            <Button
              size="xs"
              variant={showDiffCheck ? 'primary' : 'secondary'}
              disabled={!parsedPreview}
              icon={<AlertTriangle className="w-3 h-3" strokeWidth={1.75} />}
              onClick={() => setShowDiffCheck((v) => !v)}
            >
              检查转换差异{conversionDiff.issues.length > 0 ? ` (${conversionDiff.issues.length})` : ''}
            </Button>
            <SegmentedControl<'code' | 'table' | 'edit'>
              size="sm"
              value={outputView}
              onChange={setOutputView}
              options={[
                { value: 'code', label: '高亮' },
                { value: 'table', label: '表格' },
                { value: 'edit', label: '编辑' }
              ]}
            />
            {outputView === 'code' && (
              <IconButton size="xs" active={wrap} label="切换自动换行" onClick={() => setWrap((v) => !v)}>
                <WrapText className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
            )}
          </div>
        }
      />

      {showDiffCheck && parsedPreview && (
        <div className="shrink-0 max-h-40 overflow-y-auto mv-thin-scroll border-b border-separator/70 bg-warning-soft/30 px-3.5 py-2.5 space-y-1.5 text-caption">
          <div className="font-semibold text-primary">{conversionDiff.summary}</div>
          {conversionDiff.issues.length > 0 && (
            <ul className="space-y-1 text-secondary">
              {conversionDiff.issues.slice(0, 200).map((issue, idx) => (
                <li key={`${issue.field}-${issue.kind}-${idx}`}>• {issue.detail}</li>
              ))}
              {conversionDiff.issues.length > 200 && (
                <li className="text-tertiary">… 其余 {(conversionDiff.issues.length - 200).toLocaleString()} 条提示已折叠</li>
              )}
            </ul>
          )}
        </div>
      )}

      {outputView === 'table' ? (
        previewTable ? (
          <div className="flex-1 min-h-0 overflow-auto mv-thin-scroll bg-window">
            <table className="w-full border-collapse text-caption font-mono">
              <thead data-custom-bg-solid="true" className="sticky top-0 bg-list border-b border-separator z-10">
                <tr>
                  <th className="px-2.5 py-1.5 text-right text-tertiary font-medium w-10 border-r border-separator/50">#</th>
                  {previewTable.headers.map((h) => (
                    <th key={h} className="px-2.5 py-1.5 text-left text-secondary font-semibold border-r border-separator/50 whitespace-nowrap">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-separator/40">
                {previewTable.rows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-subtle-hover/50">
                    <td className="px-2.5 py-1 text-right text-tertiary border-r border-separator/40 tabular-nums">
                      {idx + 1}
                    </td>
                    {previewTable.headers.map((h) => {
                      const val = row[h]
                      const text = val == null ? '' : typeof val === 'object' ? JSON.stringify(val) : String(val)
                      return (
                        <td key={h} className="px-2.5 py-1 text-primary border-r border-separator/40 max-w-[260px] truncate select-text" title={text}>
                          {text || <span className="text-tertiary">∅</span>}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="flex-1 flex items-center justify-center text-caption text-tertiary">
            结果无法用表格展示，请切换到「高亮」
          </div>
        )
      ) : outputView === 'edit' ? (
        <textarea
          className={workbenchFlushEditorClass}
          value={outputText}
          onChange={(e) => setOutputText(e.target.value)}
          aria-label="转换结果"
          spellCheck={false}
        />
      ) : (
        <CodeBlockViewer
          code={outputText}
          language={targetHighlightLang(targetFormat)}
          wrap={wrap}
          emptyText="暂无转换结果"
        />
      )}
    </div>
  )

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="万能数据转换"
      subtitle="JSON / YAML / XML / CSV / Excel / Markdown 表格实时互转"
      icon={<Table2 className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      onPrimary={() => void runConvert()}
      toolbar={
        <div className="w-full space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Unified A ⇄ B pipeline */}
            <div className="flex items-center gap-1.5 flex-wrap">
              <Select controlSize="sm" className="w-36" ariaLabel="源格式" value={sourceFormat} onChange={(e) => setSourceFormat(e.target.value as DataFormat)}>
                {SOURCE_FORMATS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </Select>
              <IconButton size="sm" label="互换源格式与目标格式（结果回填）" onClick={swapDirection}>
                <ArrowLeftRight className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
              <Select controlSize="sm" className="w-40" ariaLabel="目标格式" value={targetFormat} onChange={(e) => setTargetFormat(e.target.value as DataFormat)}>
                {TARGET_FORMATS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </Select>
              <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 text-caption text-secondary cursor-pointer select-none">
                <Switch checked={autoConvert} onChange={setAutoConvert} ariaLabel="实时转换" />
                <span>实时转换</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                ref={sampleBtnRef}
                size="sm"
                variant="secondary"
                icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => setSampleOpen((v) => !v)}
              >
                <span>示例</span>
                <ChevronDown className="w-3 h-3 opacity-70" strokeWidth={1.75} />
              </Button>
              <PortalMenu
                open={sampleOpen}
                anchorEl={sampleBtnRef.current}
                align="right"
                widthClass="w-56"
                onClose={() => setSampleOpen(false)}
              >
                {SAMPLES.map((s) => (
                  <MenuItem
                    key={s.label}
                    label={s.label}
                    onSelect={() => {
                      setSourceFormat(s.source)
                      setTargetFormat(s.target)
                      setSourceText(s.text)
                      setFileInfo('')
                      setExcelFile(null)
                      setExcelSheets([])
                    }}
                  />
                ))}
              </PortalMenu>
              <Button
                size="sm"
                variant="secondary"
                icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => {
                  setSourceText('')
                  setOutputText('')
                  setParsedPreview(null)
                  setFileInfo('')
                  setExcelFile(null)
                  setExcelSheets([])
                  setError('')
                }}
              >
                清空
              </Button>
              <PasteClipboardButton
                size="sm"
                variant="secondary"
                onPaste={(text) => {
                  setSourceText(text)
                  setExcelFile(null)
                  setExcelSheets([])
                  setError('')
                }}
                onToast={tool.onToast}
              />
              <Button
                size="sm"
                variant="primary"
                icon={<Play className="w-3.5 h-3.5" strokeWidth={2} />}
                onClick={() => void runConvert()}
              >
                转换
              </Button>
            </div>
          </div>

          {/* Context-aware format options strip (min-h locked so switching target formats never bounces SplitPane) */}
          <div className="min-h-[28px] flex flex-wrap items-center gap-3 text-caption text-secondary">
            {targetFormat === 'json' && (
              <>
                <div className="flex items-center gap-1.5">
                  <span className="shrink-0 whitespace-nowrap">缩进</span>
                  <SegmentedControl<string>
                    size="sm"
                    value={String(jsonIndent)}
                    onChange={(v) => setJsonIndent(Number(v))}
                    options={[
                      { value: '2', label: '2 格' },
                      { value: '4', label: '4 格' },
                      { value: '0', label: '压缩' }
                    ]}
                  />
                </div>
                <label className="inline-flex items-center gap-1.5 text-caption text-secondary cursor-pointer select-none">
                  <Checkbox checked={sortKeys} onChange={(e) => setSortKeys(e.target.checked)} />
                  <span>按键名排序</span>
                </label>
              </>
            )}
            {targetFormat === 'yaml' && (
              <label className="inline-flex items-center gap-1.5 text-caption text-secondary cursor-pointer select-none">
                <Checkbox checked={sortKeys} onChange={(e) => setSortKeys(e.target.checked)} />
                <span>按键名排序</span>
              </label>
            )}
            {(targetFormat === 'csv' || targetFormat === 'tsv' || targetFormat === 'excel' || targetFormat === 'markdown') && (
              <>
                <label className="inline-flex items-center gap-1.5 text-caption text-secondary cursor-pointer select-none">
                  <Checkbox checked={flatten} onChange={(e) => setFlatten(e.target.checked)} />
                  <span>展平嵌套对象 (user.name)</span>
                </label>
                {targetFormat === 'csv' && (
                  <>
                    <div className="flex items-center gap-1.5">
                      <span className="shrink-0 whitespace-nowrap">分隔符</span>
                      <SegmentedControl<string>
                        size="sm"
                        value={csvDelimiter}
                        onChange={setCsvDelimiter}
                        options={[
                          { value: ',', label: '逗号 ,' },
                          { value: ';', label: '分号 ;' }
                        ]}
                      />
                    </div>
                    <label className="inline-flex items-center gap-1.5 text-caption text-secondary cursor-pointer select-none">
                      <Checkbox checked={csvBom} onChange={(e) => setCsvBom(e.target.checked)} />
                      <span>下载附带 UTF-8 BOM（Excel 兼容中文）</span>
                    </label>
                  </>
                )}
                {targetFormat === 'excel' && (
                  <div className="flex items-center gap-1.5">
                    <span>工作表名</span>
                    <input
                      type="text"
                      value={excelSheetName}
                      onChange={(e) => setExcelSheetName(e.target.value)}
                      className="w-24 h-6 px-2 rounded-md border border-separator bg-window text-caption text-primary focus:outline-none focus:border-accent"
                    />
                  </div>
                )}
              </>
            )}
            {targetFormat === 'xml' && (
              <>
                <div className="flex items-center gap-1.5">
                  <span>根标签</span>
                  <input
                    type="text"
                    value={xmlRoot}
                    onChange={(e) => setXmlRoot(e.target.value)}
                    className="w-24 h-6 px-2 rounded-md border border-separator bg-window text-caption font-mono text-primary focus:outline-none focus:border-accent"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <span>数组项标签</span>
                  <input
                    type="text"
                    value={xmlItem}
                    onChange={(e) => setXmlItem(e.target.value)}
                    className="w-24 h-6 px-2 rounded-md border border-separator bg-window text-caption font-mono text-primary focus:outline-none focus:border-accent"
                  />
                </div>
              </>
            )}
          </div>
        </div>
      }
      statusBar={
        <>
          <span>输入 {formatByteCount(new Blob([sourceText]).size)}</span>
          {outputText && (
            <>
              <span className="opacity-40">·</span>
              <span>输出 {formatByteCount(new Blob([outputText]).size)}</span>
            </>
          )}
          <span className="opacity-40">·</span>
          <span>支持拖入 .xlsx / .csv / .json / .yaml / .xml / .md</span>
        </>
      }
      actions={
        <>
          <Button
            size="sm"
            variant="secondary"
            disabled={!outputText}
            icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => void handleDownload()}
          >
            {targetFormat === 'excel' ? '下载 .xlsx' : `下载 .${targetFileExt(targetFormat)}`}
          </Button>
          <TextResultActions
            compact
            text={outputText}
            title={`转换结果 (${targetFormat.toUpperCase()})`}
            language={targetFormat === 'markdown' ? '' : targetHighlightLang(targetFormat)}
            tool={tool}
          />
        </>
      }
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,.yaml,.yml,.xml,.csv,.tsv,.md,.markdown,.xlsx,.xls"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void handleFile(f, 0)
        }}
      />
      <WorkbenchErrorBanner error={error} onDismiss={() => setError('')} />
      <SplitPane storageKey="mv:split:converter" defaultRatio={48} first={leftPane} second={rightPane} />
    </WorkbenchLayout>
  )
}
