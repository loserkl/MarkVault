import { useMemo, useRef, useState } from 'react'
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  Download,
  FileUp,
  GitCompareArrows,
  Play,
  Sparkles,
  Trash2
} from 'lucide-react'
import {
  Button,
  Checkbox,
  FilterChip,
  IconButton,
  SearchField,
  SegmentedControl,
  Select,
  TextField
} from '../../ui'
import {
  compareDataRows,
  generateSql,
  type DataComparisonRow
} from '../../utils/workbenchAnalysis'
import {
  asDataRows,
  parseData,
  parseDelimited,
  readLocalDataFile,
  rowsToData,
  type DataFormat,
  type DataRow,
  type DataValue,
  unwrapTabularRecords
} from '../../utils/workbenchData'
import { SplitPane } from './SplitPane'
import {
  downloadLocalFile,
  formatWorkbenchError,
  PaneHeader,
  PasteClipboardButton,
  TextResultActions,
  WorkbenchErrorBanner,
  WorkbenchLayout,
  workbenchFlushEditorClass,
  type WorkbenchToolProps
} from './WorkbenchLayout'

const SAMPLE_OLD = JSON.stringify(
  [
    { id: '1001', sku: 'SKU-A', price: 99, stock: 40, status: 'on_sale' },
    { id: '1002', sku: 'SKU-B', price: 149, stock: 12, status: 'on_sale' },
    { id: '1003', sku: 'SKU-C', price: 59, stock: 0, status: 'sold_out' }
  ],
  null,
  2
)

const SAMPLE_NEW = JSON.stringify(
  [
    { id: '1001', sku: 'SKU-A', price: 109, stock: 35, status: 'on_sale' },
    { id: '1002', sku: 'SKU-B', price: 149, stock: 12, status: 'on_sale' },
    { id: '1004', sku: 'SKU-D', price: 199, stock: 80, status: 'new' }
  ],
  null,
  2
)

type ExportFormat = 'markdown' | 'json' | 'csv' | 'sql'

function displayCell(val: DataValue | undefined): string {
  if (val === undefined) return '—'
  if (val === null) return 'null'
  return typeof val === 'object' ? JSON.stringify(val) : String(val)
}

function quickExtractCols(text: string, fmt: DataFormat): string[] {
  if (!text.trim()) return []
  try {
    const rows =
      fmt === 'json'
        ? asDataRows(unwrapTabularRecords(JSON.parse(text) as DataValue))
        : rowsToData(parseDelimited(text, fmt === 'tsv' ? '\t' : ','))
    return [...new Set(rows.slice(0, 40).flatMap((r) => Object.keys(r)))]
  } catch {
    return []
  }
}

export default function DataCompareTool(tool: WorkbenchToolProps) {
  const [oldFormat, setOldFormat] = useState<DataFormat>('json')
  const [newFormat, setNewFormat] = useState<DataFormat>('json')
  const [oldText, setOldText] = useState(SAMPLE_OLD)
  const [newText, setNewText] = useState(SAMPLE_NEW)
  const [inputsOpen, setInputsOpen] = useState(true)

  const [keyColumn, setKeyColumn] = useState('id')
  const [useRowIndex, setUseRowIndex] = useState(false)
  const [strictTypes, setStrictTypes] = useState(false)
  const [trimValues, setTrimValues] = useState(false)
  const [ignoredCols, setIgnoredCols] = useState<Set<string>>(() => new Set())

  const [rows, setRows] = useState<DataComparisonRow[]>([])
  const [oldRecordsCache, setOldRecordsCache] = useState<DataRow[]>([])
  const [newRecordsCache, setNewRecordsCache] = useState<DataRow[]>([])
  const [kindFilter, setKindFilter] = useState<'all' | 'added' | 'removed' | 'changed' | 'same'>('all')
  const [fieldFilter, setFieldFilter] = useState<string>('')
  const [query, setQuery] = useState('')
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards')
  const [exportFormat, setExportFormat] = useState<ExportFormat>('markdown')
  const [error, setError] = useState('')

  const searchRef = useRef<HTMLInputElement | null>(null)
  const oldFileRef = useRef<HTMLInputElement | null>(null)
  const newFileRef = useRef<HTMLInputElement | null>(null)

  const commonColumns = useMemo(() => {
    const left = quickExtractCols(oldText, oldFormat)
    const right = new Set(quickExtractCols(newText, newFormat))
    const shared = left.filter((c) => right.has(c))
    return shared.length ? shared : [...new Set([...left, ...right])]
  }, [oldText, oldFormat, newText, newFormat])

  const normalizeForCompare = (records: DataRow[]): DataRow[] => {
    return records.map((rec, idx) => {
      const out: DataRow = Object.create(null)
      if (useRowIndex) out.__row_index__ = idx + 1
      for (const [k, v] of Object.entries(rec)) {
        if (ignoredCols.has(k)) continue
        out[k] = trimValues && typeof v === 'string' ? v.trim() : v
      }
      return out
    })
  }

  const [compareMeta, setCompareMeta] = useState<{ key: string; useRowIndex: boolean; strictTypes: boolean }>({
    key: 'id',
    useRowIndex: false,
    strictTypes: false
  })
  const runSeqRef = useRef(0)

  const runCompare = async () => {
    const seq = ++runSeqRef.current
    setError('')
    try {
      const [rawOld, rawNew] = await Promise.all([
        parseData(oldText, oldFormat),
        parseData(newText, newFormat)
      ])
      if (seq !== runSeqRef.current) return
      const oldRecs = asDataRows(unwrapTabularRecords(rawOld))
      const newRecs = asDataRows(unwrapTabularRecords(rawNew))
      const effectiveKey = useRowIndex
        ? '__row_index__'
        : commonColumns.length > 0
          ? commonColumns.includes(keyColumn)
            ? keyColumn
            : commonColumns[0]
          : keyColumn.trim() || 'id'
      const result = compareDataRows(
        normalizeForCompare(oldRecs),
        normalizeForCompare(newRecs),
        effectiveKey,
        strictTypes
      )
      setOldRecordsCache(oldRecs)
      setNewRecordsCache(newRecs)
      setCompareMeta({ key: effectiveKey, useRowIndex, strictTypes })
      setRows(result)
      setKindFilter('all')
      setFieldFilter('')
      setInputsOpen(false)
    } catch (err) {
      if (seq === runSeqRef.current) setError(formatWorkbenchError(err, '数据比对失败'))
    }
  }

  const stats = useMemo(() => {
    const s = { added: 0, removed: 0, changed: 0, same: 0 }
    for (const r of rows) s[r.kind]++
    return s
  }, [rows])

  const changedFieldCounts = useMemo(() => {
    const map = new Map<string, number>()
    for (const r of rows) {
      if (r.kind !== 'changed') continue
      for (const f of r.fields) {
        map.set(f.field, (map.get(f.field) ?? 0) + 1)
      }
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1])
  }, [rows])

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows.filter((r) => {
      if (kindFilter !== 'all' && r.kind !== kindFilter) return false
      if (fieldFilter && !r.fields.some((f) => f.field === fieldFilter)) return false
      if (!q) return true
      if (r.key.toLowerCase().includes(q)) return true
      return r.fields.some(
        (f) =>
          f.field.toLowerCase().includes(q) ||
          displayCell(f.oldValue).toLowerCase().includes(q) ||
          displayCell(f.newValue).toLowerCase().includes(q)
      )
    })
  }, [rows, kindFilter, fieldFilter, query])

  const exportPayload = useMemo(() => {
    const nonSame = rows.filter((r) => r.kind !== 'same')
    if (!nonSame.length) return ''
    if (exportFormat === 'json') {
      return JSON.stringify(nonSame, null, 2)
    }
    if (exportFormat === 'csv') {
      const esc = (s: string) => (/[,"\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s)
      const lines = ['类型,主键,字段,原值,新值']
      for (const r of nonSame) {
        for (const f of r.fields) {
          lines.push([r.kind, r.key, f.field, displayCell(f.oldValue), displayCell(f.newValue)].map(esc).join(','))
        }
      }
      return lines.join('\n')
    }
    if (exportFormat === 'sql') {
      const key = compareMeta.useRowIndex ? (Object.keys(newRecordsCache[0] ?? oldRecordsCache[0] ?? {})[0] || 'id') : compareMeta.key
      const lookupKey = (row: DataRow, idx: number) => {
        if (compareMeta.useRowIndex) return String(idx + 1)
        const v = row[compareMeta.key]
        return compareMeta.strictTypes ? JSON.stringify(v) : String(v ?? '')
      }
      const chunks: string[] = []
      const newByKey = new Map(newRecordsCache.map((r, i) => [lookupKey(r, i), r]))
      const oldByKey = new Map(oldRecordsCache.map((r, i) => [lookupKey(r, i), r]))
      const added = nonSame.filter((r) => r.kind === 'added').map((r) => newByKey.get(r.key)).filter(Boolean) as DataRow[]
      const changed = nonSame.filter((r) => r.kind === 'changed').map((r) => newByKey.get(r.key)).filter(Boolean) as DataRow[]
      const removed = nonSame.filter((r) => r.kind === 'removed').map((r) => oldByKey.get(r.key)).filter(Boolean) as DataRow[]
      try {
        if (added.length) chunks.push('-- 新增记录\n' + generateSql(added, 'target_table', key, 'insert', 'mysql'))
        if (changed.length) chunks.push('-- 更新记录\n' + generateSql(changed, 'target_table', key, 'update', 'mysql'))
        if (removed.length) chunks.push('-- 删除记录\n' + generateSql(removed, 'target_table', key, 'delete', 'mysql'))
      } catch (err) {
        return `-- SQL 生成提示: ${formatWorkbenchError(err)}`
      }
      return chunks.join('\n\n')
    }
    // Markdown report
    const lines = [
      `## 数据比对报告（新增 ${stats.added} · 修改 ${stats.changed} · 删除 ${stats.removed} · 相同 ${stats.same}）`,
      '',
      '| 类型 | 主键 | 变更字段 | 原值 | 新值 |',
      '| --- | --- | --- | --- | --- |'
    ]
    for (const r of nonSame) {
      const label = r.kind === 'added' ? '新增' : r.kind === 'removed' ? '删除' : '修改'
      for (const f of r.fields) {
        const clean = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ')
        lines.push(`| ${label} | \`${clean(r.key)}\` | ${clean(f.field)} | ${clean(displayCell(f.oldValue))} | ${clean(displayCell(f.newValue))} |`)
      }
    }
    return lines.join('\n')
  }, [rows, exportFormat, stats, compareMeta, newRecordsCache, oldRecordsCache])

  const loadSideFile = async (side: 'old' | 'new', file: File) => {
    setError('')
    try {
      const loaded = await readLocalDataFile(file)
      if (side === 'old') {
        setOldFormat(loaded.format)
        setOldText(loaded.text)
      } else {
        setNewFormat(loaded.format)
        setNewText(loaded.text)
      }
      tool.onToast(`已导入${side === 'old' ? '原' : '新'}数据「${loaded.info}」`, 'success')
    } catch (err) {
      setError(formatWorkbenchError(err, '导入文件失败'))
    }
  }

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="数据比对"
      subtitle="按主键或行号比较数据，可导出差异报告和 SQL"
      icon={<GitCompareArrows className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      onPrimary={() => void runCompare()}
      onFind={() => searchRef.current?.focus()}
      headerActions={
        <SegmentedControl<'cards' | 'table'>
          size="sm"
          value={viewMode}
          onChange={setViewMode}
          options={[
            { value: 'cards', label: '变更卡片' },
            { value: 'table', label: '明细表格' }
          ]}
        />
      }
      toolbar={
        <div className="w-full space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex items-center gap-1.5">
                <span className="shrink-0 whitespace-nowrap text-caption text-secondary">主键</span>
                {commonColumns.length > 0 && !useRowIndex ? (
                  <Select
                    controlSize="sm"
                    className="w-32"
                    ariaLabel="主键字段"
                    value={commonColumns.includes(keyColumn) ? keyColumn : commonColumns[0]}
                    onChange={(e) => setKeyColumn(e.target.value)}
                  >
                    {commonColumns.map((col) => (
                      <option key={col} value={col}>
                        {col}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <TextField
                    controlSize="sm"
                    className="w-28"
                    disabled={useRowIndex}
                    value={keyColumn}
                    onChange={(e) => setKeyColumn(e.target.value)}
                    placeholder="id"
                  />
                )}
              </div>
              <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 text-caption text-secondary cursor-pointer select-none">
                <Checkbox checked={useRowIndex} onChange={(e) => setUseRowIndex(e.target.checked)} />
                <span>按行号比对</span>
              </label>
              <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 text-caption text-secondary cursor-pointer select-none">
                <Checkbox checked={strictTypes} onChange={(e) => setStrictTypes(e.target.checked)} />
                <span>区分数字与文本</span>
              </label>
              <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 text-caption text-secondary cursor-pointer select-none">
                <Checkbox checked={trimValues} onChange={(e) => setTrimValues(e.target.checked)} />
                <span>忽略首尾空白</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                icon={<ArrowLeftRight className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => {
                  setOldText(newText)
                  setNewText(oldText)
                  setOldFormat(newFormat)
                  setNewFormat(oldFormat)
                }}
              >
                交换
              </Button>
              <Button
                size="sm"
                variant="secondary"
                icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => {
                  setOldFormat('json')
                  setNewFormat('json')
                  setOldText(SAMPLE_OLD)
                  setNewText(SAMPLE_NEW)
                  setKeyColumn('id')
                  setUseRowIndex(false)
                }}
              >
                示例
              </Button>
              <Button
                size="sm"
                variant="secondary"
                icon={inputsOpen ? <ChevronUp className="w-3.5 h-3.5" strokeWidth={1.75} /> : <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => setInputsOpen((v) => !v)}
              >
                {inputsOpen ? '收起输入' : '编辑源数据'}
              </Button>
              <Button
                size="sm"
                variant="primary"
                icon={<Play className="w-3.5 h-3.5" strokeWidth={2} />}
                onClick={() => void runCompare()}
              >
                开始比对
              </Button>
            </div>
          </div>
        </div>
      }
      statusBar={
        <>
          <span>共 {rows.length} 条记录</span>
          {rows.length > 0 && (
            <>
              <span className="opacity-40">·</span>
              <span className="text-success">+{stats.added}</span>
              <span className="text-warning">~{stats.changed}</span>
              <span className="text-danger">-{stats.removed}</span>
            </>
          )}
        </>
      }
      actions={
        <>
          <Select
            controlSize="sm"
            className="w-36"
            ariaLabel="导出报告格式"
            value={exportFormat}
            onChange={(e) => setExportFormat(e.target.value as ExportFormat)}
          >
            <option value="markdown">Markdown 报告</option>
            <option value="json">JSON 差异</option>
            <option value="csv">CSV 明细</option>
            <option value="sql">SQL 同步脚本</option>
          </Select>
          <Button
            size="sm"
            variant="secondary"
            disabled={!exportPayload}
            icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => {
              const ext = exportFormat === 'markdown' ? 'md' : exportFormat
              const content = exportFormat === 'csv' ? `\uFEFF${exportPayload}` : exportPayload
              downloadLocalFile(new Blob([content], { type: 'text/plain;charset=utf-8' }), `comparison.${ext}`)
            }}
          >
            下载
          </Button>
          <TextResultActions
            compact
            text={exportPayload}
            title="数据比对报告"
            language={exportFormat === 'markdown' ? '' : exportFormat}
            tool={tool}
          />
        </>
      }
    >
      <input
        ref={oldFileRef}
        type="file"
        accept=".json,.csv,.tsv,.xlsx,.xls"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void loadSideFile('old', f)
        }}
      />
      <input
        ref={newFileRef}
        type="file"
        accept=".json,.csv,.tsv,.xlsx,.xls"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void loadSideFile('new', f)
        }}
      />

      <WorkbenchErrorBanner error={error} onDismiss={() => setError('')} />

      {/* Collapsible input panes */}
      {inputsOpen && (
        <div className="h-[44%] min-h-[190px] shrink-0 border-b border-separator flex flex-col overflow-hidden">
          {commonColumns.length > 1 && (
            <div className="shrink-0 px-3 py-1.5 border-b border-separator/60 bg-list/30 flex items-center gap-1 flex-wrap text-caption">
              <span className="text-tertiary mr-1">忽略字段（点击排除）:</span>
              {commonColumns.slice(0, 14).map((col) => {
                const ignored = ignoredCols.has(col)
                return (
                  <Button
                    key={col}
                    variant="plain"
                    size="xs"
                    onClick={() =>
                      setIgnoredCols((prev) => {
                        const next = new Set(prev)
                        if (next.has(col)) next.delete(col)
                        else next.add(col)
                        return next
                      })
                    }
                    className={`px-1.5 py-0.5 rounded-md font-mono ${
                      ignored
                        ? 'bg-warning-soft text-warning line-through'
                        : 'bg-subtle text-secondary hover:text-primary'
                    }`}
                  >
                    {col}
                  </Button>
                )
              })}
            </div>
          )}
          <div className="flex-1 min-h-0 flex overflow-hidden">
          <SplitPane
            storageKey="mv:split:datacompare:inputs"
            defaultRatio={50}
            first={
              <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
                <PaneHeader
                  title="原数据（旧）"
                  actions={
                    <div className="flex items-center gap-1">
                      <Select controlSize="sm" className="w-[74px]" value={oldFormat} onChange={(e) => setOldFormat(e.target.value as DataFormat)}>
                        <option value="json">JSON</option>
                        <option value="csv">CSV</option>
                        <option value="tsv">TSV</option>
                      </Select>
                      <PasteClipboardButton onPaste={setOldText} onToast={tool.onToast} />
                      <Button size="xs" variant="secondary" icon={<FileUp className="w-3 h-3" strokeWidth={1.75} />} onClick={() => oldFileRef.current?.click()}>
                        导入
                      </Button>
                      <IconButton
                        size="xs"
                        label="清空原数据"
                        onClick={() => {
                          setOldText('')
                          setRows([])
                        }}
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </IconButton>
                    </div>
                  }
                />
                <textarea
                  className={workbenchFlushEditorClass}
                  value={oldText}
                  onChange={(e) => setOldText(e.target.value)}
                  placeholder="粘贴原 JSON / CSV / TSV 或导入 Excel…"
                  spellCheck={false}
                />
              </div>
            }
            second={
              <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
                <PaneHeader
                  title="新数据（新）"
                  actions={
                    <div className="flex items-center gap-1">
                      <Select controlSize="sm" className="w-[74px]" value={newFormat} onChange={(e) => setNewFormat(e.target.value as DataFormat)}>
                        <option value="json">JSON</option>
                        <option value="csv">CSV</option>
                        <option value="tsv">TSV</option>
                      </Select>
                      <PasteClipboardButton onPaste={setNewText} onToast={tool.onToast} />
                      <Button size="xs" variant="secondary" icon={<FileUp className="w-3 h-3" strokeWidth={1.75} />} onClick={() => newFileRef.current?.click()}>
                        导入
                      </Button>
                      <IconButton
                        size="xs"
                        label="清空新数据"
                        onClick={() => {
                          setNewText('')
                          setRows([])
                        }}
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </IconButton>
                    </div>
                  }
                />
                <textarea
                  className={workbenchFlushEditorClass}
                  value={newText}
                  onChange={(e) => setNewText(e.target.value)}
                  placeholder="粘贴新 JSON / CSV / TSV 或导入 Excel…"
                  spellCheck={false}
                />
              </div>
            }
          />
          </div>
        </div>
      )}

      {/* Diff filter & field heat chips bar */}
      <div className="shrink-0 px-3.5 py-2 border-b border-separator/70 bg-list/40 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 flex-wrap">
          <FilterChip active={kindFilter === 'all'} count={rows.length} onClick={() => setKindFilter('all')}>
            全部
          </FilterChip>
          <FilterChip active={kindFilter === 'changed'} count={stats.changed} onClick={() => setKindFilter('changed')}>
            修改
          </FilterChip>
          <FilterChip active={kindFilter === 'added'} count={stats.added} onClick={() => setKindFilter('added')}>
            新增
          </FilterChip>
          <FilterChip active={kindFilter === 'removed'} count={stats.removed} onClick={() => setKindFilter('removed')}>
            删除
          </FilterChip>
          <FilterChip active={kindFilter === 'same'} count={stats.same} onClick={() => setKindFilter('same')}>
            相同
          </FilterChip>

          {changedFieldCounts.length > 0 && (
            <div className="flex items-center gap-1 ml-1 pl-2 border-l border-separator flex-wrap">
              <span className="text-caption text-tertiary">高频变更字段:</span>
              {changedFieldCounts.slice(0, 6).map(([field, cnt]) => (
                <Button
                  key={field}
                  variant="plain"
                  size="xs"
                  onClick={() => setFieldFilter((cur) => (cur === field ? '' : field))}
                  className={`px-1.5 py-0.5 rounded-md text-caption font-mono ${
                    fieldFilter === field
                      ? 'bg-ink hover:bg-ink-hover text-on-ink hover:text-on-ink'
                      : 'bg-warning-soft text-warning hover:bg-warning/20'
                  }`}
                >
                  {field} ({cnt})
                </Button>
              ))}
            </div>
          )}
        </div>

        <SearchField
          ref={searchRef}
          controlSize="sm"
          className="w-52 max-w-full"
          value={query}
          onValueChange={setQuery}
          placeholder="搜索主键、字段或值…"
        />
      </div>

      {/* Full-height results explorer */}
      <div className="flex-1 min-h-0 overflow-auto mv-thin-scroll bg-window p-3">
        {rows.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-caption text-tertiary gap-2">
            <GitCompareArrows className="w-7 h-7 opacity-40" strokeWidth={1.75} />
            <p>配置主键后点击「开始比对」或按 ⌘↵ 查看字段级差异</p>
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="py-12 text-center text-caption text-tertiary">当前筛选条件没有匹配记录</div>
        ) : viewMode === 'table' ? (
          <table className="w-full border-collapse text-caption font-mono">
            <thead className="sticky top-0 bg-list border-b border-separator z-10">
              <tr>
                <th className="px-2.5 py-1.5 text-left text-secondary font-semibold w-16 whitespace-nowrap">状态</th>
                <th className="px-2.5 py-1.5 text-left text-secondary font-semibold w-32 whitespace-nowrap">主键</th>
                <th className="px-2.5 py-1.5 text-left text-secondary font-semibold w-36 whitespace-nowrap">字段</th>
                <th className="px-2.5 py-1.5 text-left text-secondary font-semibold whitespace-nowrap">原值</th>
                <th className="px-2.5 py-1.5 text-left text-secondary font-semibold whitespace-nowrap">新值</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-separator/40">
              {filteredRows.slice(0, 300).flatMap((row) =>
                row.fields.length === 0
                  ? [
                      <tr key={row.key} className="hover:bg-subtle-hover/40">
                        <td className="px-2.5 py-1.5 text-tertiary whitespace-nowrap">相同</td>
                        <td className="px-2.5 py-1.5 text-primary font-medium">{row.key}</td>
                        <td colSpan={3} className="px-2.5 py-1.5 text-tertiary">
                          所有字段一致
                        </td>
                      </tr>
                    ]
                  : row.fields.map((f, i) => (
                      <tr key={`${row.key}-${f.field}-${i}`} className="hover:bg-subtle-hover/40">
                        <td className="px-2.5 py-1.5 whitespace-nowrap">
                          <span
                            className={`inline-block whitespace-nowrap px-1.5 py-0.5 rounded-sm text-caption font-medium ${
                              row.kind === 'added'
                                ? 'bg-success-soft text-success'
                                : row.kind === 'removed'
                                  ? 'bg-danger-soft text-danger'
                                  : 'bg-warning-soft text-warning'
                            }`}
                          >
                            {row.kind === 'added' ? '新增' : row.kind === 'removed' ? '删除' : '修改'}
                          </span>
                        </td>
                        <td className="px-2.5 py-1.5 text-primary font-medium select-text">{row.key}</td>
                        <td className="px-2.5 py-1.5 text-accent select-text">{f.field}</td>
                        <td className="px-2.5 py-1.5 text-danger/90 bg-danger-soft/25 select-text break-all">
                          {displayCell(f.oldValue)}
                        </td>
                        <td className="px-2.5 py-1.5 text-success bg-success-soft/25 select-text break-all">
                          {displayCell(f.newValue)}
                        </td>
                      </tr>
                    ))
              )}
            </tbody>
          </table>
        ) : (
          <div className="space-y-2">
            {filteredRows.length > 200 && (
              <div className="rounded-lg border border-warning/30 bg-warning-soft/50 px-3 py-1.5 text-caption text-warning flex items-center justify-between gap-2">
                <span>当前命中 {filteredRows.length.toLocaleString()} 条，卡片模式仅展示前 200 条以保持流畅</span>
                <Button size="xs" variant="secondary" onClick={() => setViewMode('table')}>
                  切换明细表格
                </Button>
              </div>
            )}
            {filteredRows.slice(0, 200).map((row) => {
              const badge =
                row.kind === 'added'
                  ? { label: '新增', cls: 'bg-success-soft text-success border-success/25' }
                  : row.kind === 'removed'
                    ? { label: '删除', cls: 'bg-danger-soft text-danger border-danger/25' }
                    : row.kind === 'changed'
                      ? { label: `修改 ${row.fields.length} 项`, cls: 'bg-warning-soft text-warning border-warning/25' }
                      : { label: '一致', cls: 'bg-subtle text-tertiary border-separator' }
              return (
                <div key={row.key} className="rounded-lg border border-separator bg-elevated/50 overflow-hidden">
                  <div className="px-3 py-1.5 bg-list/50 border-b border-separator/60 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`px-1.5 py-0.5 rounded-md border text-caption font-semibold shrink-0 ${badge.cls}`}>
                        {badge.label}
                      </span>
                      <span className="font-mono text-footnote font-semibold text-primary truncate select-text">
                        {compareMeta.useRowIndex ? `第 ${row.key} 行` : `${compareMeta.key} = ${row.key}`}
                      </span>
                    </div>
                  </div>
                  {row.fields.length > 0 && (
                    <div className="divide-y divide-separator/40 text-caption font-mono">
                      {row.fields.map((f) => (
                        <div key={f.field} className="grid grid-cols-1 sm:grid-cols-[minmax(100px,180px)_1fr_1fr] gap-2 px-3 py-1.5">
                          <span className="text-secondary font-medium truncate" title={f.field}>
                            {f.field}
                          </span>
                          <span className="px-1.5 py-0.5 rounded-sm bg-danger-soft/40 text-danger break-all select-text">
                            {displayCell(f.oldValue)}
                          </span>
                          <span className="px-1.5 py-0.5 rounded-sm bg-success-soft/40 text-success break-all select-text">
                            {displayCell(f.newValue)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </WorkbenchLayout>
  )
}
