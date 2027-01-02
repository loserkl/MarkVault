// 格式化、参数替换和批量生成共用 SQL 方言设置。
import { useEffect, useMemo, useRef, useState } from 'react'
import { useStoredBool } from '../../utils/prefs'

const IS_MAC = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent)
const MOD_ENTER_LABEL = IS_MAC ? '⌘↵' : 'Ctrl+Enter'
import {
  AlertTriangle,
  ArrowLeftRight,
  ChevronDown,
  Database,
  Download,
  FileUp,
  Minimize2,
  Play,
  Sparkles,
  Trash2,
  WrapText
} from 'lucide-react'
import { validateSqlBatchRecords } from '@shared/waveEBuiltinHelpers'
import {
  Button,
  Checkbox,
  IconButton,
  MenuItem,
  PortalMenu,
  SegmentedControl,
  Select,
  TextField
} from '../../ui'
import {
  extractSqlPlaceholders,
  formatSqlSafely,
  generateSql,
  minifySql,
  parseMyBatisParameters,
  substituteSqlParameters,
  type SqlDialect,
  type SqlOperation
} from '../../utils/workbenchAnalysis'
import {
  asDataRows,
  extractPreviewColumnsFast,
  parseData,
  readLocalDataFile,
  readTextFile,
  type DataFormat,
  type DataValue,
  unwrapTabularRecords
} from '../../utils/workbenchData'
import { SplitPane } from './SplitPane'
import {
  CodeBlockViewer,
  downloadLocalFile,
  formatWorkbenchError,
  PaneHeader,
  sendWorkbenchTextToAi,
  TextResultActions,
  WorkbenchErrorBanner,
  WorkbenchLayout,
  workbenchFlushEditorClass,
  type WorkbenchToolProps
} from './WorkbenchLayout'

type SqlMode = 'format' | 'params' | 'batch'
type ParamType = 'auto' | 'string' | 'number' | 'boolean' | 'null'

const SQL_SAMPLES = {
  cte: {
    label: 'CTE 复杂联表查询',
    sql: `with recent_orders as (select user_id, count(*) as order_cnt, sum(amount) as total_amount from orders where status in ('paid','shipped') and created_at >= '2026-01-01' group by user_id) select u.id, u.name, r.order_cnt, r.total_amount from users u inner join recent_orders r on u.id = r.user_id where r.total_amount > 1000 order by r.total_amount desc limit 50;`
  },
  namedParams: {
    label: '命名参数 (:name)',
    sql: `SELECT id, order_no, status, amount\nFROM orders\nWHERE tenant_id = :tenantId AND status = :status AND amount >= :minAmount\nORDER BY created_at DESC;`
  },
  mybatis: {
    label: 'MyBatis / JDBC (?) 日志',
    sql: `SELECT id, title, owner_id, amount FROM orders WHERE status = ? AND owner_id = ? AND amount >= ? ORDER BY id DESC;`
  },
  batchJson: {
    label: '批量订单 JSON 数据',
    data: JSON.stringify(
      [
        { id: 1001, order_no: 'ORD-2026-01', status: 'paid', amount: 129.5 },
        { id: 1002, order_no: 'ORD-2026-02', status: 'shipped', amount: 340 },
        { id: 1003, order_no: 'ORD-2026-03', status: 'pending', amount: 88.9 }
      ],
      null,
      2
    )
  }
} as const

function coerceParamValue(raw: string, type: ParamType): DataValue {
  if (type === 'null') {
    return null
  }
  if (type === 'string') {
    return raw
  }
  if (type === 'number') {
    const trimmedNum = raw.trim()
    if (!/^-?\d+(?:\.\d+)?$/.test(trimmedNum)) {
      throw new Error(`参数「${raw}」不是有效数字`)
    }
    if (/^-?\d+$/.test(trimmedNum)) {
      const intVal = Number(trimmedNum)
      return Number.isSafeInteger(intVal) ? intVal : trimmedNum
    }
    const n = Number(trimmedNum)
    if (!Number.isFinite(n)) {
      throw new Error(`参数「${raw}」不是有效数字`)
    }
    return n
  }
  if (type === 'boolean') {
    return raw.trim().toLowerCase() === 'true' || raw.trim() === '1'
  }
  const trimmed = raw.trim()
  if (trimmed === '' || trimmed.toLowerCase() === 'null') {
    return null
  }
  if (trimmed.toLowerCase() === 'true') {
    return true
  }
  if (trimmed.toLowerCase() === 'false') {
    return false
  }
  if (/^-?(?:0|[1-9]\d*)$/.test(trimmed)) {
    const intVal = Number(trimmed)
    return Number.isSafeInteger(intVal) ? intVal : trimmed
  }
  if (/^-?(?:0|[1-9]\d*)\.\d+$/.test(trimmed)) {
    const sigDigits = trimmed.replace(/^-/, '').replace('.', '').length
    const n = Number(trimmed)
    return sigDigits <= 15 && Number.isFinite(n) ? n : trimmed
  }
  return raw
}

export default function SqlWorkbenchTool(tool: WorkbenchToolProps) {
  const [mode, setMode] = useState<SqlMode>('format')
  const [dialect, setDialect] = useState<SqlDialect>('mysql')
  const [sql, setSql] = useState<string>(SQL_SAMPLES.cte.sql)
  const [output, setOutput] = useState('')
  const [outputView, setOutputView] = useState<'highlight' | 'edit'>('highlight')
  const [wrap, setWrap] = useState(true)
  const [error, setError] = useState('')
  const consumedHandoffIdRef = useRef<string | null>(null)
  const consumedInitialTextRef = useRef<string | null>(null)

  useEffect(() => {
    const handoff = tool.handoff
    if (!handoff || handoff.kind !== 'text-transfer') return
    if (handoff.id === consumedHandoffIdRef.current) return
    consumedHandoffIdRef.current = handoff.id
    tool.onConsumeHandoff?.(handoff.id)
    setMode('format')
    setSql(handoff.text)
    setError('')
    const seq = ++runSeqRef.current
    void formatSqlSafely(handoff.text, dialect)
      .then((formatted) => {
        if (runSeqRef.current === seq) setOutput(formatted)
      })
      .catch(() => {
        if (runSeqRef.current === seq) setOutput(handoff.text)
      })
  }, [tool.handoff, tool.onConsumeHandoff, dialect])

  useEffect(() => {
    if (tool.handoff?.kind === 'text-transfer' || consumedHandoffIdRef.current) return
    const raw = tool.initialText?.trim()
    if (!raw || raw === consumedInitialTextRef.current) return
    consumedInitialTextRef.current = raw
    setMode('format')
    setSql(tool.initialText!)
    setError('')
    const seq = ++runSeqRef.current
    void formatSqlSafely(tool.initialText!, dialect)
      .then((formatted) => {
        if (runSeqRef.current === seq) setOutput(formatted)
      })
      .catch(() => {
        if (runSeqRef.current === seq) setOutput(tool.initialText!)
      })
  }, [tool.initialText, tool.handoff, dialect])

  // Params mode state
  const [paramInputMode, setParamInputMode] = useState<'form' | 'mybatis' | 'json'>('form')
  const [paramValues, setParamValues] = useState<Record<string, { value: string; type: ParamType }>>({
    tenantId: { value: '10086', type: 'number' },
    status: { value: 'paid', type: 'string' },
    minAmount: { value: '100', type: 'number' }
  })
  const [mybatisRaw, setMybatisRaw] = useState('Parameters: paid(String), 42(Long), 100.5(BigDecimal)')
  const [jsonParams, setJsonParams] = useState('{\n  "tenantId": 10086,\n  "status": "paid",\n  "minAmount": 100\n}')

  // Batch mode state
  const [batchFormat, setBatchFormat] = useState<DataFormat>('json')
  const [batchText, setBatchText] = useState<string>(SQL_SAMPLES.batchJson.data)
  const [table, setTable] = useState('orders')
  const [operation, setOperation] = useState<SqlOperation>('insert')
  const [keyCol, setKeyCol] = useState('id')
  const [batchSize, setBatchSize] = useState(1)
  const [wrapTx, setWrapTx] = useState(false)
  const [excludedCols, setExcludedCols] = useState<Set<string>>(() => new Set())
  const [batchSummary, setBatchSummary] = useState<{
    inputRows: number
    statementCount: number
    dialect: SqlDialect
    table: string
    operation: SqlOperation
    activeColumns: string[]
    excludedColumns: string[]
  } | null>(null)
  const [showBatchMapping, setShowBatchMapping] = useStoredBool('mv:sqlWorkbench:showBatchMapping', false)

  const [sampleOpen, setSampleOpen] = useState(false)
  const sampleBtnRef = useRef<HTMLButtonElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const runSeqRef = useRef(0)

  useEffect(() => {
    if (consumedHandoffIdRef.current || consumedInitialTextRef.current || tool.handoff?.kind === 'text-transfer' || tool.initialText?.trim()) return
    const seq = ++runSeqRef.current
    void formatSqlSafely(SQL_SAMPLES.cte.sql, 'mysql')
      .then((res) => {
        if (runSeqRef.current === seq) setOutput(res)
      })
      .catch(() => undefined)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const detectedPlaceholders = useMemo(
    () => (mode === 'params' ? extractSqlPlaceholders(sql, dialect) : []),
    [mode, sql, dialect]
  )

  const parsedBatchColumns = useMemo(() => {
    if (mode !== 'batch' || !batchText.trim()) return [] as string[]
    return extractPreviewColumnsFast(batchText, batchFormat)
  }, [mode, batchText, batchFormat])

  const countStatementsFast = (sqlText: string): number => {
    let count = 0
    let hasNonSpace = false
    for (let i = 0; i < sqlText.length; i++) {
      const ch = sqlText.charCodeAt(i)
      if (ch === 59 /* ; */) {
        if (hasNonSpace) count++
        hasNonSpace = false
      } else if (ch > 32) {
        hasNonSpace = true
      }
    }
    if (hasNonSpace) count++
    return count
  }

  const statementCount = useMemo(() => countStatementsFast(output), [output])

  const execute = async () => {
    const seq = ++runSeqRef.current
    setError('')
    try {
      if (mode === 'format') {
        const res = await formatSqlSafely(sql, dialect)
        if (seq === runSeqRef.current) setOutput(res)
      } else if (mode === 'params') {
        let paramPayload: DataValue
        if (paramInputMode === 'json') {
          paramPayload = JSON.parse(jsonParams) as DataValue
        } else if (paramInputMode === 'mybatis') {
          const parsed = parseMyBatisParameters(mybatisRaw)
          if (!parsed.length) throw new Error('未能从日志中识别到参数，请检查 Parameters: 格式')
          paramPayload = parsed
        } else {
          const hasPositional = detectedPlaceholders.some((p) => p.kind === 'positional')
          if (hasPositional) {
            paramPayload = detectedPlaceholders
              .filter((p) => p.kind === 'positional')
              .map((p) => {
                const entry = paramValues[`pos_${p.index}`] ?? { value: '', type: 'auto' as ParamType }
                return coerceParamValue(entry.value, entry.type)
              })
          } else {
            const obj: Record<string, DataValue> = {}
            for (const p of detectedPlaceholders) {
              const entry = paramValues[p.name] ?? { value: '', type: 'auto' as ParamType }
              obj[p.name] = coerceParamValue(entry.value, entry.type)
            }
            paramPayload = obj
          }
        }
        if (seq === runSeqRef.current) setOutput(substituteSqlParameters(sql, paramPayload, dialect))
      } else {
        const records = asDataRows(unwrapTabularRecords(await parseData(batchText, batchFormat)))
        if (seq !== runSeqRef.current) return
        const allCols = [...new Set(records.flatMap((r) => Object.keys(r)))]
        const activeCols = allCols.filter((c) => !excludedCols.has(c))
        const effectiveKey =
          allCols.length > 0
            ? allCols.includes(keyCol)
              ? keyCol
              : allCols[0]
            : keyCol || 'id'
        const check = validateSqlBatchRecords({
          records: records as Array<Record<string, unknown>>,
          operation,
          keyCol: effectiveKey,
          allColumns: allCols,
          excludedCols
        })
        if (check.blockingError) {
          setOutput('')
          setBatchSummary(null)
          setError(check.blockingError)
          return
        }
        const generatedSql = generateSql(records, table, effectiveKey, operation, dialect, {
          columns: activeCols,
          batchSize,
          wrapTransaction: wrapTx
        })
        const stmts = countStatementsFast(generatedSql)
        setOutput(generatedSql)
        setBatchSummary({
          inputRows: check.inputRows,
          statementCount: stmts,
          dialect,
          table: table.trim() || 'orders',
          operation,
          activeColumns: check.activeColumns,
          excludedColumns: check.excludedColumns
        })
      }
    } catch (err) {
      if (seq === runSeqRef.current) {
        if (mode === 'batch') {
          setOutput('')
          setBatchSummary(null)
        }
        setError(formatWorkbenchError(err, 'SQL 处理失败'))
      }
    }
  }

  const handleMinify = () => {
    setError('')
    try {
      setOutput(minifySql(sql, dialect))
    } catch (err) {
      setError(formatWorkbenchError(err, '压缩 SQL 失败'))
    }
  }

  const handleImportFile = async (file: File) => {
    setError('')
    try {
      if (mode === 'batch') {
        const loaded = await readLocalDataFile(file)
        setBatchFormat(loaded.format)
        setBatchText(loaded.text)
        setExcludedCols(new Set())
        tool.onToast(`已载入数据文件「${file.name}」`, 'success')
      } else {
        setSql(await readTextFile(file))
        tool.onToast(`已载入 SQL 文件「${file.name}」`, 'success')
      }
    } catch (err) {
      setError(formatWorkbenchError(err, '读取文件失败'))
    }
  }

  const leftPane =
    mode === 'batch' ? (
      <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
        <div className="shrink-0 px-3 py-2 border-b border-separator/70 bg-list/30 space-y-2">
          <div className="grid grid-cols-[repeat(auto-fit,minmax(140px,1fr))] gap-2">
            <div className="space-y-0.5">
              <label className="text-caption text-tertiary block">表名</label>
              <TextField controlSize="sm" value={table} onChange={(e) => setTable(e.target.value)} placeholder="orders" />
            </div>
            <div className="space-y-0.5">
              <label className="text-caption text-tertiary block">语句类型</label>
              <Select
                controlSize="sm"
                value={operation}
                onChange={(e) => {
                  setOperation(e.target.value as SqlOperation)
                  setOutput('')
                  setBatchSummary(null)
                  setError('')
                }}
              >
                <option value="insert">INSERT</option>
                <option value="upsert">UPSERT (冲突更新)</option>
                <option value="update">UPDATE</option>
                <option value="select">SELECT 单条</option>
                <option value="select_in">SELECT WHERE IN</option>
                <option value="delete">DELETE</option>
              </Select>
            </div>
            <div className="space-y-0.5">
              <label className="text-caption text-tertiary block">主键字段</label>
              {parsedBatchColumns.length > 0 ? (
                <Select
                  controlSize="sm"
                  disabled={operation === 'insert'}
                  value={parsedBatchColumns.includes(keyCol) ? keyCol : parsedBatchColumns[0]}
                  onChange={(e) => setKeyCol(e.target.value)}
                >
                  {parsedBatchColumns.map((col) => (
                    <option key={col} value={col}>
                      {col}
                    </option>
                  ))}
                </Select>
              ) : (
                <TextField
                  controlSize="sm"
                  disabled={operation === 'insert'}
                  value={keyCol}
                  onChange={(e) => setKeyCol(e.target.value)}
                  placeholder="id"
                />
              )}
            </div>
            <div className="space-y-0.5">
              <label className="text-caption text-tertiary block">每条行数</label>
              <Select
                controlSize="sm"
                disabled={operation !== 'insert' && operation !== 'select_in'}
                value={String(batchSize)}
                onChange={(e) => setBatchSize(Number(e.target.value))}
              >
                <option value="1">单行单句</option>
                <option value="20">每批 20 条</option>
                <option value="50">每批 50 条</option>
                <option value="100">每批 100 条</option>
                <option value="200">每批 200 条</option>
              </Select>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1 flex-wrap min-w-0">
              {parsedBatchColumns.length > 0 && (
                <>
                  <span className="text-caption text-tertiary mr-1">字段:</span>
                  {parsedBatchColumns.slice(0, 14).map((col) => {
                    const active = !excludedCols.has(col)
                    return (
                      <Button
                        key={col}
                        variant="plain"
                        size="xs"
                        onClick={() =>
                          setExcludedCols((prev) => {
                            const next = new Set(prev)
                            if (next.has(col)) next.delete(col)
                            else next.add(col)
                            return next
                          })
                        }
                        className={`px-1.5 py-0.5 rounded-md text-caption font-mono ${
                          active
                            ? 'bg-accent-soft text-accent border border-accent/25'
                            : 'bg-subtle text-tertiary line-through border border-transparent'
                        }`}
                      >
                        {col}
                      </Button>
                    )
                  })}
                </>
              )}
            </div>
            <label className="inline-flex items-center gap-1.5 text-caption text-secondary cursor-pointer select-none">
              <Checkbox checked={wrapTx} onChange={(e) => setWrapTx(e.target.checked)} />
              <span>包裹事务 BEGIN/COMMIT</span>
            </label>
          </div>
        </div>

        <PaneHeader
          title="源数据（JSON / CSV / TSV / Excel）"
          actions={
            <div className="flex items-center gap-1.5">
              <Select
                controlSize="sm"
                ariaLabel="数据格式"
                value={batchFormat}
                onChange={(e) => setBatchFormat(e.target.value as DataFormat)}
              >
                <option value="json">JSON</option>
                <option value="csv">CSV</option>
                <option value="tsv">TSV</option>
              </Select>
              <Button
                size="xs"
                variant="secondary"
                icon={<FileUp className="w-3 h-3" strokeWidth={1.75} />}
                onClick={() => fileInputRef.current?.click()}
              >
                导入文件
              </Button>
            </div>
          }
        />
        <textarea
          className={workbenchFlushEditorClass}
          value={batchText}
          onChange={(e) => setBatchText(e.target.value)}
          placeholder="粘贴表格 / JSON 或拖入文件…"
          spellCheck={false}
        />
      </div>
    ) : mode === 'params' ? (
      <SplitPane
        storageKey="mv:split:sql:params"
        direction="vertical"
        defaultRatio={54}
        minRatio={25}
        maxRatio={75}
        first={
          <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
            <PaneHeader
              title="含占位符 SQL（支持 ? 与 :name）"
              badge={
                <span className="px-1.5 py-0.5 rounded-full bg-accent-soft text-accent text-caption font-normal tabular-nums">
                  检测到 {detectedPlaceholders.length} 个参数
                </span>
              }
            />
            <textarea
              className={workbenchFlushEditorClass}
              value={sql}
              onChange={(e) => setSql(e.target.value)}
              placeholder="SELECT * FROM orders WHERE status = :status AND id = ?"
              spellCheck={false}
            />
          </div>
        }
        second={
          <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
            <PaneHeader
              title="参数配置"
              actions={
                <SegmentedControl<'form' | 'mybatis' | 'json'>
                  size="sm"
                  value={paramInputMode}
                  onChange={setParamInputMode}
                  options={[
                    { value: 'form', label: '智能表单' },
                    { value: 'mybatis', label: 'MyBatis' },
                    { value: 'json', label: 'JSON' }
                  ]}
                />
              }
            />
            {paramInputMode === 'form' ? (
              <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-2.5 space-y-1.5">
                {detectedPlaceholders.length === 0 ? (
                  <p className="py-6 text-center text-caption text-tertiary">
                    上方 SQL 中未检测到 <code>?</code> 或 <code>:name</code> 占位符
                  </p>
                ) : (
                  detectedPlaceholders.map((p) => {
                    const key = p.kind === 'positional' ? `pos_${p.index}` : p.name
                    const cur = paramValues[key] ?? { value: '', type: 'auto' as ParamType }
                    return (
                      <div key={key} className="flex flex-wrap items-center gap-2">
                        <span className="w-24 sm:w-28 shrink-0 font-mono text-caption text-accent truncate" title={p.token}>
                          {p.kind === 'positional' ? `#${p.index + 1} (?)` : p.token}
                        </span>
                        <TextField
                          controlSize="sm"
                          value={cur.value}
                          disabled={cur.type === 'null'}
                          onChange={(e) =>
                            setParamValues((prev) => ({
                              ...prev,
                              [key]: { ...cur, value: e.target.value }
                            }))
                          }
                          placeholder={cur.type === 'null' ? 'NULL' : '输入参数值…'}
                          className="flex-1 min-w-[120px] font-mono"
                        />
                        <div className="w-24 shrink-0">
                          <Select
                            controlSize="sm"
                            ariaLabel="参数类型"
                            value={cur.type}
                            onChange={(e) =>
                              setParamValues((prev) => ({
                                ...prev,
                                [key]: { ...cur, type: e.target.value as ParamType }
                              }))
                            }
                          >
                            <option value="auto">自动</option>
                            <option value="string">字符串</option>
                            <option value="number">数字</option>
                            <option value="boolean">布尔</option>
                            <option value="null">NULL</option>
                          </Select>
                        </div>
                      </div>
                    )
                  })
                )}
              </div>
            ) : paramInputMode === 'mybatis' ? (
              <div className="flex-1 min-h-0 flex flex-col">
                <textarea
                  className={workbenchFlushEditorClass}
                  value={mybatisRaw}
                  onChange={(e) => setMybatisRaw(e.target.value)}
                  placeholder="粘贴 MyBatis / JDBC 日志行，例如：Parameters: 1001(Long), paid(String), null"
                  spellCheck={false}
                />
              </div>
            ) : (
              <textarea
                className={workbenchFlushEditorClass}
                value={jsonParams}
                onChange={(e) => setJsonParams(e.target.value)}
                placeholder={'数组替换 ?：[1, "paid"]\n对象替换 :name：{"status": "paid"}'}
                spellCheck={false}
              />
            )}
          </div>
        }
      />
    ) : (
      <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
        <PaneHeader
          title="原始 SQL"
          actions={
            <div className="flex items-center gap-1">
              <Button
                size="xs"
                variant="plain"
                icon={<FileUp className="w-3 h-3" strokeWidth={1.75} />}
                onClick={() => fileInputRef.current?.click()}
              >
                导入 .sql
              </Button>
              <Button
                size="xs"
                variant="plain"
                icon={<Minimize2 className="w-3 h-3" strokeWidth={1.75} />}
                disabled={!sql.trim()}
                onClick={handleMinify}
              >
                压缩单行
              </Button>
            </div>
          }
        />
        <textarea
          className={workbenchFlushEditorClass}
          value={sql}
          onChange={(e) => setSql(e.target.value)}
          placeholder="粘贴或输入 SQL…"
          spellCheck={false}
        />
      </div>
    )

  const rightPane = (
    <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
      <PaneHeader
        title="SQL 输出"
        badge={
          statementCount > 0 ? (
            <span className="px-1.5 py-0.5 rounded-full bg-success-soft text-success text-caption font-normal tabular-nums">
              {statementCount} 条语句
            </span>
          ) : null
        }
        actions={
          <div className="flex items-center gap-1">
            {output && mode !== 'batch' && (
              <IconButton
                size="xs"
                label="结果回填到左侧输入（链式继续格式化）"
                onClick={() => {
                  setSql(output)
                  setMode('format')
                }}
              >
                <ArrowLeftRight className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
            )}
            <SegmentedControl<'highlight' | 'edit'>
              size="sm"
              value={outputView}
              onChange={setOutputView}
              options={[
                { value: 'highlight', label: '高亮' },
                { value: 'edit', label: '编辑' }
              ]}
            />
            <IconButton size="xs" active={wrap} label="切换自动换行" onClick={() => setWrap((v) => !v)}>
              <WrapText className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          </div>
        }
      />

      {outputView === 'highlight' ? (
        <CodeBlockViewer
          code={output}
          language="sql"
          wrap={wrap}
          emptyText="暂无 SQL 结果"
        />
      ) : (
        <textarea
          className={workbenchFlushEditorClass}
          value={output}
          onChange={(e) => setOutput(e.target.value)}
          aria-label="SQL 结果"
          spellCheck={false}
        />
      )}
    </div>
  )

  return (
    <WorkbenchLayout
      {...tool}
      flush
      preventEscInEditable
      title="SQL 工作台"
      subtitle="格式化、MyBatis 参数替换与批量 DML 生成"
      icon={<Database className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      onPrimary={() => void execute()}
      toolbar={
        <div className="w-full flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <SegmentedControl<SqlMode>
              size="sm"
              value={mode}
              onChange={(next) => {
                setMode(next)
                setError('')
              }}
              options={[
                { value: 'format', label: '格式化' },
                { value: 'params', label: '参数替换' },
                { value: 'batch', label: '批量生成' }
              ]}
            />
            <div className="w-36">
              <Select controlSize="sm" ariaLabel="SQL 方言" value={dialect} onChange={(e) => setDialect(e.target.value as SqlDialect)}>
                <option value="mysql">MySQL</option>
                <option value="standard">PostgreSQL / SQLite</option>
                <option value="sqlserver">SQL Server</option>
              </Select>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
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
              widthClass="w-52"
              onClose={() => setSampleOpen(false)}
            >
              <MenuItem
                label={SQL_SAMPLES.cte.label}
                onSelect={() => {
                  setMode('format')
                  setSql(SQL_SAMPLES.cte.sql)
                  setOutput('')
                }}
              />
              <MenuItem
                label={SQL_SAMPLES.namedParams.label}
                onSelect={() => {
                  setMode('params')
                  setParamInputMode('form')
                  setSql(SQL_SAMPLES.namedParams.sql)
                  setOutput('')
                }}
              />
              <MenuItem
                label={SQL_SAMPLES.mybatis.label}
                onSelect={() => {
                  setMode('params')
                  setParamInputMode('mybatis')
                  setSql(SQL_SAMPLES.mybatis.sql)
                  setOutput('')
                }}
              />
              <MenuItem
                label={SQL_SAMPLES.batchJson.label}
                onSelect={() => {
                  setMode('batch')
                  setBatchFormat('json')
                  setBatchText(SQL_SAMPLES.batchJson.data)
                  setOutput('')
                }}
              />
            </PortalMenu>

            <Button
              size="sm"
              variant="secondary"
              icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => {
                if (mode === 'batch') setBatchText('')
                else setSql('')
                setOutput('')
                setError('')
              }}
            >
              清空
            </Button>
            <Button
              size="sm"
              variant="primary"
              icon={<Play className="w-3.5 h-3.5" strokeWidth={2} />}
              onClick={() => void execute()}
            >
              {mode === 'format' ? '格式化' : mode === 'params' ? '替换参数' : '生成 SQL'}
            </Button>
          </div>
        </div>
      }
      statusBar={
        <>
          <span>方言：{dialect === 'mysql' ? 'MySQL' : dialect === 'sqlserver' ? 'SQL Server' : 'Standard SQL'}</span>
          {output && (
            <>
              <span className="opacity-40">·</span>
              <span>{output.split('\n').length} 行 · {output.length.toLocaleString()} 字符</span>
            </>
          )}
          <span className="opacity-40">·</span>
          <span>{MOD_ENTER_LABEL} 执行</span>
        </>
      }
      actions={
        <>
          <Button
            size="sm"
            variant="secondary"
            disabled={!(output || sql).trim()}
            icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() =>
              void sendWorkbenchTextToAi({
                sourcePluginId: tool.pluginId,
                sourceLabel: `SQL 工作台 (${dialect.toUpperCase()})`,
                taskPreset: 'sql-analyze',
                instruction:
                  '请分析下方 SQL 的执行逻辑、索引使用与潜在性能或边界风险，给出优化后的 SQL 与简明说明。',
                itemLabel: mode === 'batch' ? '批量生成 SQL' : 'SQL 语句',
                text: (output || sql).trim(),
                onToast: tool.onToast
              })
            }
          >
            AI 优化
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={!output}
            icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => downloadLocalFile(new Blob([output], { type: 'text/plain;charset=utf-8' }), 'query.sql')}
          >
            下载 .sql
          </Button>
          <TextResultActions compact text={output} title="SQL 结果" language="sql" tool={tool} />
        </>
      }
    >
      <input
        ref={fileInputRef}
        type="file"
        accept={mode === 'batch' ? '.json,.csv,.tsv,.xlsx,.xls,.txt' : '.sql,.txt'}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void handleImportFile(f)
        }}
      />
      <WorkbenchErrorBanner error={error} onDismiss={() => setError('')} />
      {mode === 'batch' && batchSummary && output && (
        <div className="shrink-0 px-3.5 py-2 border-b border-separator/70 bg-list/40 space-y-1.5 text-caption">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-primary">
              输入 {batchSummary.inputRows} 行 · 输出 {batchSummary.statementCount} 条 {batchSummary.operation.toUpperCase()} 语句 ·{' '}
              {batchSummary.dialect === 'mysql' ? 'MySQL' : batchSummary.dialect === 'sqlserver' ? 'SQL Server' : 'Standard SQL'} · 目标表{' '}
              <code className="font-mono">{batchSummary.table}</code>
            </span>
            <Button size="xs" variant="plain" onClick={() => setShowBatchMapping((v) => !v)}>
              {showBatchMapping ? '收起列映射' : '展开列映射'}
            </Button>
          </div>
          {showBatchMapping && (
            <div className="text-secondary flex flex-wrap gap-x-4 gap-y-1">
              <span>输出列（{batchSummary.activeColumns.length}）：{batchSummary.activeColumns.join(', ')}</span>
              {batchSummary.excludedColumns.length > 0 && (
                <span className="text-tertiary">已排除列（{batchSummary.excludedColumns.length}）：{batchSummary.excludedColumns.join(', ')}</span>
              )}
            </div>
          )}
        </div>
      )}
      {mode === 'batch' && !output && error && (
        <div className="shrink-0 px-3.5 py-1.5 border-b border-danger/30 bg-danger-soft/40 text-caption text-danger flex items-center gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
          <span>当前存在阻断错误，已清空旧输出以防误复制先前的 SQL 语句。</span>
        </div>
      )}
      <div
        className="flex-1 min-h-0 flex overflow-hidden"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          const f = e.dataTransfer.files?.[0]
          if (f) void handleImportFile(f)
        }}
      >
        <SplitPane storageKey={`mv:split:sql:${mode}`} defaultRatio={48} first={leftPane} second={rightPane} />
      </div>
    </WorkbenchLayout>
  )
}
