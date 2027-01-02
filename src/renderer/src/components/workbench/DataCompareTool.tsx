import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { useStoredBool, useStoredChoice } from '../../utils/prefs'

const IS_MAC = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent)
const MOD_ENTER_LABEL = IS_MAC ? '⌘↵' : 'Ctrl+Enter'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  Download,
  FileUp,
  Folder,
  GitCompareArrows,
  Play,
  Sparkles,
  Trash2
} from 'lucide-react'
import { computeDistinguishingDirLabels, getParentDirLabel } from '@shared/folderSearchActions'
import type { DocumentDiffHandoffFile, PluginHandoffPayload } from '@shared/workbenchTypes'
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
  compareDataRowsDetailed,
  generateSql,
  type DataComparisonDuplicate,
  type DataComparisonRow
} from '../../utils/workbenchAnalysis'
import {
  asDataRows,
  extractPreviewColumnsFast,
  parseData,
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
  sendWorkbenchTextToAi,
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

const DUP_RENDER_PAGE_SIZE = 100
const TABLE_RENDER_PAGE_SIZE = 300
const CARD_RENDER_PAGE_SIZE = 200

function quickExtractCols(text: string, fmt: DataFormat): string[] {
  return extractPreviewColumnsFast(text, fmt)
}

interface DataSourceCardState {
  path?: string
  name: string
  parentDir?: string
  sheetIndex: number
  sheetName?: string
  sheets?: string[]
  rowCount: number
  previewHeader?: string
}

export default function DataCompareTool(tool: WorkbenchToolProps) {
  const [oldFormat, setOldFormat] = useState<DataFormat>('json')
  const [newFormat, setNewFormat] = useState<DataFormat>('json')
  const [oldText, setOldText] = useState(SAMPLE_OLD)
  const [newText, setNewText] = useState(SAMPLE_NEW)
  const [oldSource, setOldSource] = useState<DataSourceCardState>({ name: '原数据', sheetIndex: 0, rowCount: 3 })
  const [newSource, setNewSource] = useState<DataSourceCardState>({ name: '新数据', sheetIndex: 0, rowCount: 3 })
  const [hasUserDraft, setHasUserDraft] = useState(false)
  const [handoffSourcePluginId, setHandoffSourcePluginId] = useState<string | null>(null)
  const [pendingHandoff, setPendingHandoff] = useState<PluginHandoffPayload | null>(null)
  const [pendingFiles, setPendingFiles] = useState<[DocumentDiffHandoffFile, DocumentDiffHandoffFile] | null>(null)
  const [loadingHandoff, setLoadingHandoff] = useState(false)
  const [inputsOpen, setInputsOpen] = useStoredBool('mv:dataCompare:inputsOpen', true)

  const [keyColumn, setKeyColumn] = useState('id')
  const [useRowIndex, setUseRowIndex] = useState(false)
  const [strictTypes, setStrictTypes] = useState(false)
  const [trimValues, setTrimValues] = useState(false)
  const [ignoredCols, setIgnoredCols] = useState<Set<string>>(() => new Set())

  const [rows, setRows] = useState<DataComparisonRow[]>([])
  const [duplicates, setDuplicates] = useState<DataComparisonDuplicate[]>([])
  const [oldRecordsCache, setOldRecordsCache] = useState<DataRow[]>([])
  const [newRecordsCache, setNewRecordsCache] = useState<DataRow[]>([])
  const [kindFilter, setKindFilter] = useState<'all' | 'added' | 'removed' | 'changed' | 'same'>('all')
  const [fieldFilter, setFieldFilter] = useState<string>('')
  const [query, setQuery] = useState('')
  const [viewMode, setViewMode] = useStoredChoice('mv:dataCompare:viewMode', ['cards', 'table'] as const, 'cards')
  const [exportFormat, setExportFormat] = useState<ExportFormat>('markdown')
  const [dupRenderLimit, setDupRenderLimit] = useState(DUP_RENDER_PAGE_SIZE)
  const [resultRenderLimit, setResultRenderLimit] = useState(TABLE_RENDER_PAGE_SIZE)
  const [error, setError] = useState('')
  const [activePathSide, setActivePathSide] = useState<'old' | 'new' | null>(null)

  const searchRef = useRef<HTMLInputElement | null>(null)
  const oldFileRef = useRef<HTMLInputElement | null>(null)
  const newFileRef = useRef<HTMLInputElement | null>(null)
  const lastHandledHandoffIdRef = useRef<string | null>(null)
  const hasUserDraftRef = useRef(hasUserDraft)
  hasUserDraftRef.current = hasUserDraft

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

  const [compareMeta, setCompareMeta] = useState<{
    key: string
    useRowIndex: boolean
    strictTypes: boolean
    oldLabel: string
    newLabel: string
    ignored: string[]
  }>({
    key: 'id',
    useRowIndex: false,
    strictTypes: false,
    oldLabel: '原数据',
    newLabel: '新数据',
    ignored: []
  })
  const runSeqRef = useRef(0)

  const resolveSourceDir = (src: DataSourceCardState): string =>
    src.parentDir?.trim() || (src.path ? getParentDirLabel(src.path) : '')

  const sameSourceName =
    Boolean(oldSource.name && newSource.name) &&
    oldSource.name.trim().toLowerCase() === newSource.name.trim().toLowerCase()

  const [oldShortDir, newShortDir] = useMemo(
    () => computeDistinguishingDirLabels(resolveSourceDir(oldSource), resolveSourceDir(newSource)),
    [oldSource, newSource]
  )

  const formatSourceLabel = (src: DataSourceCardState, shortDir?: string, disambiguate = false) => {
    const base = disambiguate && shortDir ? `${shortDir}/${src.name}` : src.name
    return src.sheetName ? `${base} [${src.sheetName}]` : base
  }

  const loadDataFromPath = useCallback(
    async (side: 'old' | 'new', file: DocumentDiffHandoffFile, sheetIndex = 0) => {
      const res = await window.api.readWorkbenchDataFile(file.path, sheetIndex)
      let fmt: DataFormat = 'json'
      let text = ''
      let rowCount = 0
      let previewHeader = ''
      if (res.format === 'excel' && Array.isArray(res.rows)) {
        const records = rowsToData(res.rows)
        fmt = 'json'
        text = JSON.stringify(records, null, 2)
        rowCount = records.length
        previewHeader = Object.keys(records[0] ?? {}).slice(0, 6).join(', ')
      } else {
        fmt = res.format === 'excel' ? 'json' : res.format
        text = res.text ?? ''
        try {
          const parsed = await parseData(text, fmt)
          const recs = asDataRows(unwrapTabularRecords(parsed))
          rowCount = recs.length
          previewHeader = Object.keys(recs[0] ?? {}).slice(0, 6).join(', ')
        } catch {
          rowCount = 0
        }
      }
      const nextCard: DataSourceCardState = {
        path: file.path,
        name: res.name || file.name,
        parentDir: file.parentDir,
        sheetIndex,
        sheetName: res.sheetName,
        sheets: res.sheets,
        rowCount,
        previewHeader
      }
      if (side === 'old') {
        setOldFormat(fmt)
        setOldText(text)
        setOldSource(nextCard)
      } else {
        setNewFormat(fmt)
        setNewText(text)
        setNewSource(nextCard)
      }
      setHasUserDraft(true)
    },
    []
  )

  const applyHandoffDataFiles = useCallback(
    async (files: [DocumentDiffHandoffFile, DocumentDiffHandoffFile], sourcePluginId: string) => {
      setLoadingHandoff(true)
      setError('')
      try {
        const [leftRes, rightRes] = await Promise.allSettled([
          loadDataFromPath('old', files[0], 0),
          loadDataFromPath('new', files[1], 0)
        ])
        const errors: string[] = []
        if (leftRes.status === 'rejected') {
          errors.push(`旧表「${files[0].name}」读取失败：${formatWorkbenchError(leftRes.reason, '无法读取')}`)
        }
        if (rightRes.status === 'rejected') {
          errors.push(`新表「${files[1].name}」读取失败：${formatWorkbenchError(rightRes.reason, '无法读取')}`)
        }
        setHandoffSourcePluginId(sourcePluginId)
        setRows([])
        setDuplicates([])
        setInputsOpen(true)
        if (errors.length > 0) {
          setError(`${errors.join('；')}（未受影响的一侧已保留）`)
        } else {
          const sameName = files[0].name.trim().toLowerCase() === files[1].name.trim().toLowerCase()
          const [leftShort, rightShort] = computeDistinguishingDirLabels(
            files[0].parentDir || getParentDirLabel(files[0].path),
            files[1].parentDir || getParentDirLabel(files[1].path)
          )
          const leftDisplay = sameName && leftShort ? `${leftShort}/${files[0].name}` : files[0].name
          const rightDisplay = sameName && rightShort ? `${rightShort}/${files[1].name}` : files[1].name
          tool.onToast(`已载入「${leftDisplay}」与「${rightDisplay}」，请确认工作表和主键后开始比对`, 'success')
        }
      } finally {
        setLoadingHandoff(false)
      }
    },
    [loadDataFromPath, tool]
  )

  useEffect(() => {
    const incoming = tool.handoff
    if (!incoming || incoming.kind !== 'data-compare-files') return
    if (incoming.id === lastHandledHandoffIdRef.current) return
    lastHandledHandoffIdRef.current = incoming.id
    tool.onConsumeHandoff?.(incoming.id)
    if (hasUserDraftRef.current) {
      setPendingHandoff(incoming)
      setPendingFiles([incoming.files[0], incoming.files[1]])
      return
    }
    void applyHandoffDataFiles(incoming.files, incoming.sourcePluginId)
  }, [applyHandoffDataFiles, tool])

  const executeCompare = async (
    leftText: string,
    leftFmt: DataFormat,
    leftSrc: DataSourceCardState,
    rightText: string,
    rightFmt: DataFormat,
    rightSrc: DataSourceCardState
  ) => {
    const seq = ++runSeqRef.current
    setError('')
    try {
      const [rawOld, rawNew] = await Promise.all([parseData(leftText, leftFmt), parseData(rightText, rightFmt)])
      if (seq !== runSeqRef.current) return
      const oldRecs = asDataRows(unwrapTabularRecords(rawOld))
      const newRecs = asDataRows(unwrapTabularRecords(rawNew))
      const cols = [...new Set([...Object.keys(oldRecs[0] ?? {}), ...Object.keys(newRecs[0] ?? {})])]
      const effectiveKey = useRowIndex
        ? '__row_index__'
        : cols.length > 0
          ? cols.includes(keyColumn)
            ? keyColumn
            : cols[0]
          : keyColumn.trim() || 'id'
      const detailed = compareDataRowsDetailed(
        normalizeForCompare(oldRecs),
        normalizeForCompare(newRecs),
        effectiveKey,
        strictTypes
      )
      setOldRecordsCache(oldRecs)
      setNewRecordsCache(newRecs)
      setOldSource((prev) => ({ ...prev, rowCount: oldRecs.length }))
      setNewSource((prev) => ({ ...prev, rowCount: newRecs.length }))
      const disambiguate =
        Boolean(leftSrc.name && rightSrc.name) &&
        leftSrc.name.trim().toLowerCase() === rightSrc.name.trim().toLowerCase()
      const [leftShort, rightShort] = computeDistinguishingDirLabels(
        resolveSourceDir(leftSrc),
        resolveSourceDir(rightSrc)
      )
      setCompareMeta({
        key: effectiveKey,
        useRowIndex,
        strictTypes,
        oldLabel: formatSourceLabel(leftSrc, leftShort, disambiguate),
        newLabel: formatSourceLabel(rightSrc, rightShort, disambiguate),
        ignored: Array.from(ignoredCols)
      })
      setRows(detailed.rows)
      setDuplicates(detailed.duplicates)
      setKindFilter('all')
      setFieldFilter('')
      setInputsOpen(false)
    } catch (err) {
      if (seq === runSeqRef.current) setError(formatWorkbenchError(err, '数据比对失败'))
    }
  }

  const runCompare = () => executeCompare(oldText, oldFormat, oldSource, newText, newFormat, newSource)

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

  const deferredQuery = useDeferredValue(query)
  const effectiveQuery = rows.length > 2_000 ? deferredQuery : query

  useEffect(() => {
    setResultRenderLimit(viewMode === 'table' ? TABLE_RENDER_PAGE_SIZE : CARD_RENDER_PAGE_SIZE)
  }, [rows, kindFilter, fieldFilter, effectiveQuery, viewMode])

  useEffect(() => {
    setDupRenderLimit(DUP_RENDER_PAGE_SIZE)
  }, [duplicates])

  const filteredRows = useMemo(() => {
    const q = effectiveQuery.trim().toLowerCase()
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
  }, [rows, kindFilter, fieldFilter, effectiveQuery])

  const hasExportableChanges = stats.added > 0 || stats.removed > 0 || stats.changed > 0 || duplicates.length > 0

  // Lazy export builder: never materialize multi-MB JSON/CSV/SQL/Markdown strings on every render
  const buildExportPayload = useCallback(() => {
    const nonSame = rows.filter((r) => r.kind !== 'same')
    if (!nonSame.length && !duplicates.length) return ''
    if (exportFormat === 'json') {
      return JSON.stringify(
        {
          oldSource: compareMeta.oldLabel,
          newSource: compareMeta.newLabel,
          keyColumn: compareMeta.useRowIndex ? '__row_index__' : compareMeta.key,
          ignoredFields: compareMeta.ignored,
          changes: nonSame,
          pendingReviewDuplicates: duplicates
        },
        null,
        2
      )
    }
    if (exportFormat === 'csv') {
      const esc = (s: string) => (/[,"\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s)
      const lines = ['类型,主键,字段,原值,新值']
      for (const r of nonSame) {
        for (const f of r.fields) {
          lines.push([r.kind, r.key, f.field, displayCell(f.oldValue), displayCell(f.newValue)].map(esc).join(','))
        }
      }
      for (const d of duplicates) {
        lines.push(
          [
            'pending_review',
            d.key,
            compareMeta.key,
            d.oldRowNumbers.length ? `旧表行: ${d.oldRowNumbers.join(',')}` : '—',
            d.newRowNumbers.length ? `新表行: ${d.newRowNumbers.join(',')}` : '—'
          ]
            .map(esc)
            .join(',')
        )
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
      if (duplicates.length) {
        chunks.push(
          '-- 待核对（以下重复/缺失主键未生成同步 SQL）：\n' +
            duplicates
              .map(
                (d) =>
                  `-- ${d.key} (旧表行: ${d.oldRowNumbers.join(',') || '无'} | 新表行: ${d.newRowNumbers.join(',') || '无'})`
              )
              .join('\n')
        )
      }
      return chunks.join('\n\n')
    }
    // Markdown report with source names, key, ignored fields, deterministic unique-key changes, and pending-review duplicates
    const clean = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ')
    const lines = [
      `## 数据比对报告（${compareMeta.oldLabel} → ${compareMeta.newLabel}）`,
      '',
      `- 比对主键：**${compareMeta.useRowIndex ? '行号' : compareMeta.key}** · 忽略字段：${
        compareMeta.ignored.length ? compareMeta.ignored.map((c) => `\`${c}\``).join(', ') : '无'
      }`,
      `- 唯一键统计：新增 **${stats.added}** · 修改 **${stats.changed}** · 删除 **${stats.removed}** · 相同 **${stats.same}**${
        duplicates.length ? ` · 待核对（重复/缺失主键）**${duplicates.length}**` : ''
      }`
    ]
    if (nonSame.length > 0) {
      lines.push('', '| 类型 | 主键 | 变更字段 | 原值 | 新值 |', '| --- | --- | --- | --- | --- |')
      for (const r of nonSame) {
        const label = r.kind === 'added' ? '新增' : r.kind === 'removed' ? '删除' : '修改'
        for (const f of r.fields) {
          lines.push(
            `| ${label} | \`${clean(r.key)}\` | ${clean(f.field)} | ${clean(displayCell(f.oldValue))} | ${clean(displayCell(f.newValue))} |`
          )
        }
      }
    }
    if (duplicates.length > 0) {
      lines.push(
        '',
        '### 待核对（主键重复或缺失，未计入确定变更统计）',
        '',
        '| 主键值 | 旧表原始行号 | 新表原始行号 | 原因 |',
        '| --- | --- | --- | --- |'
      )
      for (const d of duplicates) {
        lines.push(
          `| \`${clean(d.key)}\` | ${d.oldRowNumbers.length ? d.oldRowNumbers.join(', ') : '—'} | ${
            d.newRowNumbers.length ? d.newRowNumbers.join(', ') : '—'
          } | ${d.reason === 'missing-key' ? '缺少主键' : '主键重复'} |`
        )
      }
    }
    return lines.join('\n')
  }, [rows, duplicates, exportFormat, stats, compareMeta, newRecordsCache, oldRecordsCache])

  const loadSideFile = async (side: 'old' | 'new', file: File) => {
    setError('')
    try {
      const loaded = await readLocalDataFile(file)
      let rowCount = 0
      let previewHeader = ''
      try {
        const parsed = await parseData(loaded.text, loaded.format)
        const recs = asDataRows(unwrapTabularRecords(parsed))
        rowCount = recs.length
        previewHeader = Object.keys(recs[0] ?? {}).slice(0, 6).join(', ')
      } catch {
        // ignore preview count failure
      }
      const nextCard: DataSourceCardState = {
        name: file.name,
        sheetIndex: 0,
        sheetName: loaded.sheets?.[0],
        sheets: loaded.sheets,
        rowCount,
        previewHeader
      }
      if (side === 'old') {
        setOldFormat(loaded.format)
        setOldText(loaded.text)
        setOldSource(nextCard)
      } else {
        setNewFormat(loaded.format)
        setNewText(loaded.text)
        setNewSource(nextCard)
      }
      setHasUserDraft(true)
      tool.onToast(`已导入${side === 'old' ? '原' : '新'}数据「${loaded.info}」`, 'success')
    } catch (err) {
      setError(formatWorkbenchError(err, '导入文件失败'))
    }
  }

  const handleSwapSides = () => {
    const nextOldText = newText
    const nextNewText = oldText
    const nextOldFmt = newFormat
    const nextNewFmt = oldFormat
    const nextOldSrc = newSource
    const nextNewSrc = oldSource
    setActivePathSide(null)
    setOldText(nextOldText)
    setNewText(nextNewText)
    setOldFormat(nextOldFmt)
    setNewFormat(nextNewFmt)
    setOldSource(nextOldSrc)
    setNewSource(nextNewSrc)
    if (rows.length > 0 || duplicates.length > 0) {
      void executeCompare(nextOldText, nextOldFmt, nextOldSrc, nextNewText, nextNewFmt, nextNewSrc)
    }
  }

  return (
    <WorkbenchLayout
      {...tool}
      flush
      preventEscInEditable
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
                onClick={handleSwapSides}
              >
                交换
              </Button>
              <Button
                size="sm"
                variant="secondary"
                icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => {
                  const nextOldSrc: DataSourceCardState = { name: '示例旧表', sheetIndex: 0, rowCount: 3 }
                  const nextNewSrc: DataSourceCardState = { name: '示例新表', sheetIndex: 0, rowCount: 3 }
                  setOldFormat('json')
                  setNewFormat('json')
                  setOldText(SAMPLE_OLD)
                  setNewText(SAMPLE_NEW)
                  setOldSource(nextOldSrc)
                  setNewSource(nextNewSrc)
                  setHasUserDraft(false)
                  setKeyColumn('id')
                  setUseRowIndex(false)
                  setDuplicates([])
                  void executeCompare(SAMPLE_OLD, 'json', nextOldSrc, SAMPLE_NEW, 'json', nextNewSrc)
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
          <span>唯一键 {rows.length} 条</span>
          {(rows.length > 0 || duplicates.length > 0) && (
            <>
              <span className="opacity-40">·</span>
              <span className="text-success">+{stats.added}</span>
              <span className="text-warning">~{stats.changed}</span>
              <span className="text-danger">-{stats.removed}</span>
              {duplicates.length > 0 && (
                <>
                  <span className="opacity-40">·</span>
                  <span className="text-warning font-medium">待核对 {duplicates.length}</span>
                </>
              )}
            </>
          )}
        </>
      }
      actions={
        <>
          <Button
            size="sm"
            variant="secondary"
            disabled={!hasExportableChanges}
            icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => {
              const payload = buildExportPayload()
              if (!payload.trim()) return
              void sendWorkbenchTextToAi({
                sourcePluginId: tool.pluginId,
                sourceLabel: `${oldSource.name} vs ${newSource.name}`,
                taskPreset: 'data-compare-summary',
                instruction:
                  '请总结下方两份数据的关键变更特征（新增、删除、修改高频字段与异常值），给出需重点复核的核对结论。',
                itemLabel: '数据比对差异报告',
                text: payload,
                onToast: tool.onToast
              })
            }}
          >
            AI 总结
          </Button>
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
            disabled={!hasExportableChanges}
            icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => {
              const payload = buildExportPayload()
              if (!payload) return
              const ext = exportFormat === 'markdown' ? 'md' : exportFormat
              const content = exportFormat === 'csv' ? `\uFEFF${payload}` : payload
              downloadLocalFile(new Blob([content], { type: 'text/plain;charset=utf-8' }), `comparison.${ext}`)
            }}
          >
            下载
          </Button>
          <TextResultActions
            compact
            text=""
            getText={buildExportPayload}
            disabled={!hasExportableChanges}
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

      {/* Incoming Handoff Draft-Protection Banner */}
      {pendingHandoff && pendingFiles && (
        <div className="shrink-0 border-b border-warning/40 bg-warning-soft/50 px-4 py-2.5 space-y-2 text-caption">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-primary">
              当前有正在编辑的比对数据，是否载入来自文件搜索的两份数据表？
            </span>
            <Button
              size="xs"
              variant="secondary"
              icon={<ArrowLeftRight className="w-3 h-3" strokeWidth={1.75} />}
              onClick={() => setPendingFiles((prev) => (prev ? [prev[1], prev[0]] : null))}
            >
              交换左右
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="min-w-0 rounded-lg border border-separator/80 bg-window px-2.5 py-1.5">
              <span className="px-1.5 py-0.5 rounded-sm bg-danger-soft text-danger font-medium mr-1.5">旧表</span>
              <span className="font-medium text-primary truncate">{pendingFiles[0].name}</span>
              <div className="truncate text-tertiary mt-0.5" title={pendingFiles[0].path || pendingFiles[0].parentDir}>
                {pendingFiles[0].parentDir}
              </div>
            </div>
            <div className="min-w-0 rounded-lg border border-separator/80 bg-window px-2.5 py-1.5">
              <span className="px-1.5 py-0.5 rounded-sm bg-success-soft text-success font-medium mr-1.5">新表</span>
              <span className="font-medium text-primary truncate">{pendingFiles[1].name}</span>
              <div className="truncate text-tertiary mt-0.5" title={pendingFiles[1].path || pendingFiles[1].parentDir}>
                {pendingFiles[1].parentDir}
              </div>
            </div>
          </div>
          <div className="flex items-center justify-end gap-1.5">
            <Button
              size="xs"
              variant="secondary"
              disabled={loadingHandoff}
              onClick={() => {
                setPendingHandoff(null)
                setPendingFiles(null)
              }}
            >
              取消并保留草稿
            </Button>
            <Button
              size="xs"
              variant="primary"
              disabled={loadingHandoff}
              onClick={() => {
                const sourceId = pendingHandoff.sourcePluginId
                const chosen = pendingFiles
                setPendingHandoff(null)
                setPendingFiles(null)
                void applyHandoffDataFiles(chosen, sourceId)
              }}
            >
              {loadingHandoff ? '载入中…' : '载入这两份数据'}
            </Button>
          </div>
        </div>
      )}

      {/* Dual Source Cards with Sheet Pickers & Row Counts */}
      {(oldSource.path || newSource.path || handoffSourcePluginId || oldSource.sheets || newSource.sheets) && (
        <div className="shrink-0 border-b border-separator/80 bg-list/40 dark:bg-sidebar/30 px-4 py-2 flex flex-wrap items-center gap-2 text-caption">
          <div className="min-w-0 flex-1 grid grid-cols-1 sm:grid-cols-2 gap-2">
            {(
              [
                {
                  side: 'old' as const,
                  badge: '旧表',
                  badgeCls: 'bg-danger-soft text-danger',
                  src: oldSource,
                  shortDir: oldShortDir,
                  fullPath: oldSource.path || resolveSourceDir(oldSource)
                },
                {
                  side: 'new' as const,
                  badge: '新表',
                  badgeCls: 'bg-success-soft text-success',
                  src: newSource,
                  shortDir: newShortDir,
                  fullPath: newSource.path || resolveSourceDir(newSource)
                }
              ] as const
            ).map(({ side, badge, badgeCls, src, shortDir, fullPath }) => {
              const pathTooltipId = `data-compare-source-path-${side}`
              const pathExpanded = Boolean(fullPath) && activePathSide === side
              return (
                <div
                  key={side}
                  data-source-side={side}
                  className="min-w-0 rounded-lg border border-separator/80 bg-window px-2.5 py-1.5 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className={`px-1.5 py-0.5 rounded-sm font-medium shrink-0 ${badgeCls}`}>{badge}</span>
                      <span className="font-medium text-primary truncate">{src.name}</span>
                    </div>
                    <span className="text-tertiary tabular-nums shrink-0">{src.rowCount} 行</span>
                  </div>
                  {fullPath && shortDir && (
                    <div className="relative">
                      <Button
                        variant="plain"
                        size="xs"
                        data-source-path-trigger={side}
                        data-full-path={fullPath}
                        aria-label={`${badge}来源目录 ${shortDir}，完整路径 ${fullPath}`}
                        aria-describedby={pathExpanded ? pathTooltipId : undefined}
                        icon={<Folder className="w-3 h-3 shrink-0 opacity-75" strokeWidth={1.75} aria-hidden="true" />}
                        onMouseEnter={() => setActivePathSide(side)}
                        onMouseLeave={() => setActivePathSide((prev) => (prev === side ? null : prev))}
                        onFocus={() => setActivePathSide(side)}
                        onBlur={() => setActivePathSide((prev) => (prev === side ? null : prev))}
                        onClick={() => setActivePathSide((prev) => (prev === side ? null : side))}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape' && activePathSide === side) {
                            e.stopPropagation()
                            setActivePathSide(null)
                          }
                        }}
                        className={`h-auto max-w-full justify-start rounded-sm px-1 -mx-1 py-0.5 text-left ${
                          sameSourceName ? 'text-secondary font-medium' : 'text-tertiary font-normal'
                        }`}
                      >
                        <span className="truncate">{shortDir}</span>
                      </Button>
                      {pathExpanded && (
                        <div
                          id={pathTooltipId}
                          role="tooltip"
                          className={`absolute ${
                            side === 'new' ? 'left-0 sm:left-auto sm:right-0' : 'left-0'
                          } top-full mt-1 z-20 w-max max-w-[min(32rem,calc(100vw-3rem))] rounded-lg border border-separator-strong bg-elevated px-2.5 py-1.5 text-caption text-primary shadow-popover break-all select-text`}
                        >
                          {fullPath}
                        </div>
                      )}
                    </div>
                  )}
                  {src.sheets && src.sheets.length > 1 && src.path && (
                    <div className="flex items-center gap-1.5">
                      <span className="text-tertiary shrink-0">工作表</span>
                      <Select
                        controlSize="sm"
                        ariaLabel={`${badge}工作表`}
                        className="flex-1 min-w-0"
                        value={String(src.sheetIndex)}
                        onChange={(e) => {
                          const idx = Number(e.target.value) || 0
                          void loadDataFromPath(
                            side,
                            { path: src.path!, name: src.name, parentDir: src.parentDir ?? '' },
                            idx
                          ).catch((err) => setError(formatWorkbenchError(err, '切换工作表失败')))
                        }}
                      >
                        {src.sheets.map((sh, idx) => (
                          <option key={`${sh}-${idx}`} value={String(idx)}>
                            {sh}
                          </option>
                        ))}
                      </Select>
                    </div>
                  )}
                  {src.previewHeader && (
                    <div className="truncate text-tertiary" title={src.previewHeader}>
                      首行列：{src.previewHeader}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <Button
              size="xs"
              variant="secondary"
              icon={<ArrowLeftRight className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={handleSwapSides}
            >
              交换左右
            </Button>
            {handoffSourcePluginId === 'builtin.folder-search' && (
              <Button
                size="xs"
                variant="secondary"
                icon={<ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => tool.onSwitchPlugin('builtin.folder-search')}
              >
                返回文件搜索
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Collapsible input panes */}
      {inputsOpen && (
        <div className="mv-fade-in h-[44%] min-h-[190px] shrink-0 border-b border-separator flex flex-col overflow-hidden">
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
                  title="旧数据"
                  actions={
                    <div className="flex items-center gap-1">
                      <Select controlSize="sm" className="w-[84px]" value={oldFormat} onChange={(e) => setOldFormat(e.target.value as DataFormat)}>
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
                  placeholder="粘贴旧数据或导入文件…"
                  spellCheck={false}
                />
              </div>
            }
            second={
              <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
                <PaneHeader
                  title="新数据"
                  actions={
                    <div className="flex items-center gap-1">
                      <Select controlSize="sm" className="w-[84px]" value={newFormat} onChange={(e) => setNewFormat(e.target.value as DataFormat)}>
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
                  placeholder="粘贴新数据或导入文件…"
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
      <div className="flex-1 min-h-0 overflow-auto mv-thin-scroll bg-window p-3 space-y-3">
        {duplicates.length > 0 && (
          <div className="rounded-lg border border-warning/40 bg-warning-soft/40 p-3 space-y-2 text-caption">
            <div className="flex items-center gap-1.5 font-semibold text-warning">
              <AlertTriangle className="w-4 h-4 shrink-0" strokeWidth={2} />
              <span>待核对：发现 {duplicates.length} 组重复或缺失主键（仅唯一键行计入下方确定变更统计）</span>
            </div>
            <div className="space-y-1 font-mono">
              {duplicates.slice(0, dupRenderLimit).map((d, idx) => (
                <div key={`${d.key}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-window border border-separator/70">
                  <span className="font-semibold text-primary">
                    {compareMeta.key} = {d.key}
                  </span>
                  <span className="text-secondary">
                    {d.oldRowNumbers.length > 0 && `旧表行号：${d.oldRowNumbers.slice(0, 20).join('、')}${d.oldRowNumbers.length > 20 ? ` 等 ${d.oldRowNumbers.length} 行` : ''}`}
                    {d.oldRowNumbers.length > 0 && d.newRowNumbers.length > 0 && ' · '}
                    {d.newRowNumbers.length > 0 && `新表行号：${d.newRowNumbers.slice(0, 20).join('、')}${d.newRowNumbers.length > 20 ? ` 等 ${d.newRowNumbers.length} 行` : ''}`}
                  </span>
                </div>
              ))}
              {duplicates.length > dupRenderLimit && (
                <div className="pt-1 flex justify-center font-sans">
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={() => setDupRenderLimit((n) => n + DUP_RENDER_PAGE_SIZE)}
                  >
                    加载更多重复键（已显示 {dupRenderLimit.toLocaleString()} / {duplicates.length.toLocaleString()} 组）
                  </Button>
                </div>
              )}
            </div>
          </div>
        )}
        {rows.length === 0 && duplicates.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-caption text-tertiary gap-2">
            <GitCompareArrows className="w-7 h-7 opacity-40" strokeWidth={1.75} />
            <p>配置主键后点击「开始比对」或按 {MOD_ENTER_LABEL} 查看字段级差异</p>
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="py-12 text-center text-caption text-tertiary">当前筛选条件没有匹配记录</div>
        ) : viewMode === 'table' ? (
          <table key="table" className="mv-fade-in w-full border-collapse text-caption font-mono">
            <thead data-custom-bg-solid="true" className="sticky top-0 bg-list border-b border-separator z-10">
              <tr>
                <th className="px-2.5 py-1.5 text-left text-secondary font-semibold w-16 whitespace-nowrap">状态</th>
                <th className="px-2.5 py-1.5 text-left text-secondary font-semibold w-32 whitespace-nowrap">主键</th>
                <th className="px-2.5 py-1.5 text-left text-secondary font-semibold w-36 whitespace-nowrap">字段</th>
                <th className="px-2.5 py-1.5 text-left text-secondary font-semibold whitespace-nowrap">原值</th>
                <th className="px-2.5 py-1.5 text-left text-secondary font-semibold whitespace-nowrap">新值</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-separator/40">
              {filteredRows.slice(0, resultRenderLimit).flatMap((row) =>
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
          <div key="cards" className="mv-fade-in space-y-2">
            {filteredRows.length > resultRenderLimit && (
              <div className="rounded-lg border border-warning/30 bg-warning-soft/50 px-3 py-1.5 text-caption text-warning flex items-center justify-between gap-2">
                <span>当前命中 {filteredRows.length.toLocaleString()} 条，已分批展示前 {resultRenderLimit.toLocaleString()} 条以保持流畅</span>
                <Button size="xs" variant="secondary" onClick={() => setViewMode('table')}>
                  切换明细表格
                </Button>
              </div>
            )}
            {filteredRows.slice(0, resultRenderLimit).map((row) => {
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
        {filteredRows.length > resultRenderLimit && (
          <div className="pt-2 flex justify-center">
            <Button
              size="xs"
              variant="secondary"
              onClick={() =>
                setResultRenderLimit(
                  (n) => n + (viewMode === 'table' ? TABLE_RENDER_PAGE_SIZE : CARD_RENDER_PAGE_SIZE)
                )
              }
            >
              加载更多记录（已显示 {resultRenderLimit.toLocaleString()} / {filteredRows.length.toLocaleString()} 条）
            </Button>
          </div>
        )}
      </div>
    </WorkbenchLayout>
  )
}
