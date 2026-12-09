import { useDeferredValue, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Button, Checkbox, SearchField, Select, TextField } from '../../ui'
import { ChevronLeft, ChevronRight, FileUp, RefreshCw, ArrowRight, Download } from 'lucide-react'
import { WorkbenchLayout, TextResultActions, downloadLocalFile, workbenchEditorClass, type WorkbenchToolProps } from './WorkbenchLayout'
import {
  asDataRows, buildExcelFile, checkText, parseData, readComparableDocument, readLocalDataFile,
  stringifyData, TEXT_LIMIT, type DataFormat
} from '../../utils/workbenchData'
import {
  compareDataRows, CRON_FIELDS, filterLog, formatSqlSafely, generateSql, LOG_FILE_LIMIT, nextCronRuns, parseLog, scanLogFile, substituteSqlParameters,
  type CronDialect, type DataComparisonRow, type LogLevel, type LogLine, type SqlDialect, type SqlOperation, type StreamLogResult
} from '../../utils/workbenchAnalysis'

const dataAccept = '.json,.xml,.yaml,.yml,.csv,.tsv,.xlsx,.xls'
const docAccept = '.md,.markdown,.txt,.docx'
const PAGE_SIZE = 100
const DATA_SAMPLE = '[\n  { "id": 1, "name": "示例", "status": "ready" },\n  { "id": 2, "name": "另一条", "status": "done" }\n]'
const formatLabels: Record<DataFormat, string> = { json: 'JSON', xml: 'XML', yaml: 'YAML', csv: 'CSV', tsv: 'TSV', excel: 'Excel' }

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function useOperation() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const generation = useRef(0)
  useEffect(() => () => { generation.current++ }, [])
  const run = async <T,>(action: () => Promise<T> | T, commit: (result: T) => void): Promise<void> => {
    const request = ++generation.current
    setBusy(true)
    setError('')
    try {
      const result = await action()
      if (request === generation.current) commit(result)
    } catch (error) {
      if (request === generation.current) setError(messageOf(error))
    } finally {
      if (request === generation.current) setBusy(false)
    }
  }
  const cancel = () => { generation.current++; setBusy(false); setError('') }
  return { busy, error, setError, run, cancel }
}

function ErrorNotice({ message }: { message: string }) {
  return message ? <div role="alert" className="rounded-md px-3 py-2 bg-danger-soft text-danger text-footnote break-words">{message}</div> : null
}

function FilePicker({ accept, disabled, onPick, title = '打开文件' }: { accept: string; disabled?: boolean; onPick: (file: File) => void; title?: string }) {
  const input = useRef<HTMLInputElement>(null)
  return <>
    <input ref={input} className="hidden" type="file" accept={accept} aria-label={title} onChange={(event) => {
      const file = event.target.files?.[0]
      event.target.value = ''
      if (file) onPick(file)
    }} />
    <Button icon={<FileUp size={14} />} disabled={disabled} onClick={() => input.current?.click()}>{title}</Button>
  </>
}

function Editor({ label, value, onChange, extra, placeholder, rows = 12 }: {
  label: string; value: string; onChange: (value: string) => void; extra?: ReactNode; placeholder?: string; rows?: number
}) {
  const id = useId()
  return <section className="flex min-w-0 min-h-0 flex-col gap-2">
    <div className="min-h-8 flex items-center justify-between gap-2 flex-wrap">
      <label htmlFor={id} className="text-body font-semibold text-primary">{label}</label>
      <div className="flex flex-wrap items-center gap-2 text-caption text-tertiary">{extra}</div>
    </div>
    <textarea id={id} spellCheck={false} autoCapitalize="off" autoCorrect="off" className={`${workbenchEditorClass} text-footnote`} rows={rows} maxLength={TEXT_LIMIT} value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} />
    <span className="text-caption text-tertiary">{value.length.toLocaleString()} 字符</span>
  </section>
}

function FormatSelect({ value, onChange, formats, label }: { value: DataFormat; onChange: (format: DataFormat) => void; formats: DataFormat[]; label: string }) {
  return <Select ariaLabel={label} controlSize="sm" value={value} onChange={(event) => onChange(event.target.value as DataFormat)}>
    {formats.map((format) => <option key={format} value={format}>{formatLabels[format]}</option>)}
  </Select>
}

function DataInput({ label, value, setValue, format, setFormat, formats, busy, onFile, fileInfo }: {
  label: string; value: string; setValue: (value: string) => void; format: DataFormat; setFormat: (format: DataFormat) => void;
  formats: DataFormat[]; busy: boolean; onFile: (file: File) => void; fileInfo?: string
}) {
  return <Editor label={label} value={value} onChange={setValue} placeholder="粘贴数据或打开文件" extra={<>
    {fileInfo && <span className="max-w-44 truncate" title={fileInfo}>{fileInfo}</span>}
    <FormatSelect value={format} onChange={setFormat} formats={formats} label={`${label}格式`} />
    <FilePicker accept={dataAccept} disabled={busy} onPick={onFile} />
  </>} />
}

const splitClass = 'grid min-w-0 grid-cols-1 min-[650px]:grid-cols-2 gap-3'
const formats: DataFormat[] = ['json', 'xml', 'yaml', 'csv', 'tsv']
const tableFormats: DataFormat[] = ['json', 'csv', 'tsv']

function useDataSource(initialFormat: DataFormat = 'json', initialText = '') {
  const [format, setFormat] = useState(initialFormat)
  const [value, setValue] = useState(initialText)
  const [fileInfo, setFileInfo] = useState('')
  const operation = useOperation()
  const change = (text: string) => { setValue(text); setFileInfo('') }
  const load = (file: File, supported = formats) => void operation.run(async () => {
    const loaded = await readLocalDataFile(file)
    if (!supported.includes(loaded.format)) throw new Error('此工具不支持该数据格式')
    return loaded
  }, (loaded) => {
    setFormat(loaded.format)
    setValue(loaded.text)
    setFileInfo(loaded.info)
  })
  return { format, setFormat, value, setValue: change, fileInfo, load, busy: operation.busy, error: operation.error }
}

function OutputActions({ text, title, tool, downloadName, extra }: { text: string; title: string; tool: WorkbenchToolProps; downloadName?: string; extra?: ReactNode }) {
  return <>
    {extra}
    {downloadName && <Button disabled={!text} icon={<Download size={14} />} onClick={() => downloadLocalFile(new Blob([text], { type: 'text/plain;charset=utf-8' }), downloadName)}>下载</Button>}
    <TextResultActions text={text} title={title} tool={tool} />
  </>
}

function SqlWorkbench(tool: WorkbenchToolProps) {
  const [mode, setMode] = useState<'format' | 'params' | 'batch'>('format')
  const [dialect, setDialect] = useState<SqlDialect>('standard')
  const [sql, setSql] = useState('select id, name from orders where status = \'ready\' order by id;')
  const [params, setParams] = useState('[1]')
  const [table, setTable] = useState('orders')
  const [key, setKey] = useState('id')
  const [operation, setOperation] = useState<SqlOperation>('insert')
  const [result, setResult] = useState('')
  const source = useDataSource('json', DATA_SAMPLE)
  const work = useOperation()
  const execute = () => void work.run(async () => {
    if (mode === 'batch') return generateSql(asDataRows(await parseData(source.value, source.format)), table, key, operation, dialect)
    if (mode === 'params') return substituteSqlParameters(sql, await parseData(params, 'json'), dialect)
    return formatSqlSafely(sql, dialect)
  }, setResult)

  return <WorkbenchLayout {...tool} title="SQL 工作台" actions={<OutputActions text={result} title="SQL 工作台结果" tool={tool} downloadName="query.sql" />}>
    <div className="flex items-center flex-wrap gap-2">
      <Select ariaLabel="SQL 操作" value={mode} onChange={(event) => setMode(event.target.value as typeof mode)}>
        <option value="format">格式化 SQL</option><option value="params">替换参数</option><option value="batch">批量生成 SQL</option>
      </Select>
      <Select ariaLabel="SQL 方言" value={dialect} onChange={(event) => setDialect(event.target.value as SqlDialect)}>
        <option value="standard">标准 SQL / SQLite / PostgreSQL</option><option value="mysql">MySQL</option><option value="sqlserver">SQL Server</option>
      </Select>
      <span className="text-caption text-tertiary">在本地处理 SQL 文本，无数据库连接</span>
      <Button className="ml-auto" variant="primary" loading={work.busy} disabled={source.busy} icon={<ArrowRight size={14} />} onClick={execute}>{mode === 'format' ? '格式化' : '生成 SQL'}</Button>
    </div>
    {mode === 'batch' ? <>
      <div className="grid grid-cols-1 min-[600px]:grid-cols-3 gap-2">
        <TextField label="表名" value={table} onChange={(event) => setTable(event.target.value)} />
        <Select label="语句类型" value={operation} onChange={(event) => setOperation(event.target.value as SqlOperation)}>
          <option value="insert">INSERT 新增</option><option value="select">SELECT 查询</option><option value="update">UPDATE 更新</option><option value="delete">DELETE 删除</option>
        </Select>
        <TextField label="主键字段（查询、更新和删除必填）" value={key} disabled={operation === 'insert'} onChange={(event) => setKey(event.target.value)} />
      </div>
      <div className={splitClass}><DataInput label="源数据" {...source} formats={tableFormats} onFile={(file) => source.load(file, tableFormats)} /><Editor label="SQL 结果" value={result} onChange={setResult} /></div>
    </> : <>
      <div className={splitClass}>
        <Editor label="原始 SQL" value={sql} onChange={setSql} placeholder="粘贴 SQL 语句" extra={<FilePicker accept=".sql,.txt" disabled={work.busy} onPick={(file) => void work.run(async () => {
          if (file.size > TEXT_LIMIT) throw new Error('文件超过 2 MiB 上限')
          return checkText(await file.text())
        }, setSql)} />} />
        <Editor label="SQL 结果" value={result} onChange={setResult} />
      </div>
      {mode === 'params' && <Editor label="JSON 参数" value={params} onChange={setParams} placeholder={'[1, "value"] 或 { "id": 1 }'} extra={<span>数组替换 ?，对象替换 :name</span>} rows={4} />}
    </>}
    <ErrorNotice message={work.error || source.error} />
  </WorkbenchLayout>
}

function highlight(text: string, query: string): ReactNode {
  const needle = query.trim().toLowerCase()
  if (!needle) return text
  const lower = text.toLowerCase()
  const children: ReactNode[] = []
  let offset = 0
  while (offset < text.length && children.length < 200) {
    const match = lower.indexOf(needle, offset)
    if (match < 0) break
    children.push(text.slice(offset, match), <mark className="mv-find-match" key={match}>{text.slice(match, match + needle.length)}</mark>)
    offset = match + needle.length
  }
  return [...children, text.slice(offset)]
}

function Pagination({ page, count, onPage }: { page: number; count: number; onPage: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE))
  const current = Math.min(page, pages - 1)
  return <div className="flex items-center justify-end gap-2 text-caption text-secondary">
    <span>{count.toLocaleString()} 条 · {current + 1} / {pages}</span>
    <Button size="xs" aria-label="上一页" disabled={current === 0} icon={<ChevronLeft size={14} />} onClick={() => onPage(current - 1)} />
    <Button size="xs" aria-label="下一页" disabled={current === pages - 1} icon={<ChevronRight size={14} />} onClick={() => onPage(current + 1)} />
  </div>
}

function LogWorkbench(tool: WorkbenchToolProps) {
  const [text, setText] = useState('2026-12-09 09:00:00 INFO service started\n2026-12-09 09:02:00 WARN retrying task\n2026-12-09 09:03:00 ERROR java.lang.IllegalStateException: task failed\n    at demo.Service.run(Service.java:42)\n2026-12-09 09:04:00 INFO service recovered')
  const [lines, setLines] = useState<LogLine[]>([])
  const [file, setFile] = useState<File | null>(null)
  const [streamed, setStreamed] = useState<StreamLogResult | null>(null)
  const [progress, setProgress] = useState(0)
  const [filtersDirty, setFiltersDirty] = useState(false)
  const scanController = useRef<AbortController | null>(null)
  const [query, setQuery] = useState('')
  const [level, setLevel] = useState<LogLevel | 'ALL'>('ALL')
  const [exceptionOnly, setExceptionOnly] = useState(false)
  const [result, setResult] = useState('')
  const [page, setPage] = useState(0)
  const work = useOperation()
  useEffect(() => () => scanController.current?.abort(), [])
  const deferredQuery = useDeferredValue(query)
  const filtered = useMemo(() => filterLog(lines, level, deferredQuery, exceptionOnly), [lines, level, deferredQuery, exceptionOnly])
  const localCounts = useMemo(() => lines.reduce((stats, line) => { stats[line.level] = (stats[line.level] ?? 0) + 1; return stats }, {} as Partial<Record<LogLevel, number>>), [lines])
  const counts = file ? streamed?.counts ?? {} : localCounts
  const matched = file ? streamed?.matched ?? 0 : filtered.length
  const total = file ? streamed?.total ?? 0 : lines.length
  const safePage = Math.min(file ? streamed?.page ?? 0 : page, Math.max(Math.ceil(matched / PAGE_SIZE) - 1, 0))
  const displayed = file ? streamed?.rows ?? [] : filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE)
  const levels: (LogLevel | 'ALL')[] = ['ALL', 'ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE', 'OTHER']
  const changeInput = (value: string) => { setText(value); setLines([]); setResult(''); setPage(0) }
  const stopScan = () => { scanController.current?.abort(); scanController.current = null; work.cancel() }
  const scan = (targetFile: File, targetPage = 0) => {
    scanController.current?.abort()
    const controller = new AbortController()
    scanController.current = controller
    setProgress(0)
    void work.run(() => scanLogFile(targetFile, {
      level, query, exceptionsOnly: exceptionOnly, page: targetPage, pageSize: PAGE_SIZE, signal: controller.signal,
      onProgress: (percent) => { if (!controller.signal.aborted) setProgress(percent) }
    }), (data) => {
      if (scanController.current === controller) scanController.current = null
      setStreamed(data)
      setFiltersDirty(false)
    })
  }
  const chooseFile = (selected: File) => {
    if (selected.size > LOG_FILE_LIMIT) { work.setError('日志文件超过 200 MiB 上限，请分段分析'); return }
    setFile(selected)
    setLines([])
    setStreamed(null)
    setResult('')
    setFiltersDirty(false)
    scan(selected)
  }
  const changeFilter = () => {
    setPage(0)
    setResult('')
    if (file) { stopScan(); setFiltersDirty(true) }
  }
  const picker = <FilePicker accept=".log,.txt,.jsonl" onPick={chooseFile} />
  const extract = () => {
    if (file && streamed) {
      setResult(streamed.output)
      if (streamed.truncated) tool.onToast('结果超过 2 MiB，仅保留前 2 Mi 字符。可缩小筛选条件。', 'info')
    } else setResult(filtered.map((line) => line.text).join('\n'))
  }
  return <WorkbenchLayout {...tool} title="日志分析" actions={<OutputActions text={result} title="日志分析结果" tool={tool} downloadName="filtered.log" />}>
    {file ? <div className="rounded-md border border-separator p-3 bg-window space-y-2">
      <div className="flex items-center justify-between gap-2 text-footnote flex-wrap">
        <div className="min-w-0 grow"><p className="font-semibold text-primary truncate" title={file.name}>{file.name}</p><p className="text-tertiary mt-1">{(file.size / (1024 * 1024)).toFixed(2)} MiB · 流式读取，上限 200 MiB</p></div>
        {picker}
        <Button onClick={() => { stopScan(); setFile(null); setStreamed(null); setResult(''); setFiltersDirty(false) }}>改为粘贴</Button>
        <Button variant="primary" disabled={work.busy} onClick={() => { if (filtersDirty) setResult(''); scan(file) }}>{filtersDirty ? '应用筛选' : '重新分析'}</Button>
        {work.busy && <Button variant="plain" onClick={stopScan}>取消</Button>}
      </div>
      {work.busy && <div role="progressbar" aria-label="读取日志进度" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} className="flex items-center gap-2 text-caption text-secondary"><div className="grow h-1.5 rounded-full bg-subtle overflow-hidden"><div className="h-full bg-accent" style={{ width: `${progress}%` }} /></div><span>{progress}%</span></div>}
      {filtersDirty && <p className="text-caption text-warning">筛选条件已修改，点击应用筛选后重新读取文件。</p>}
    </div> : <Editor label="源日志" value={text} onChange={changeInput} rows={6} placeholder="粘贴日志或选择 .log / .txt 文件" extra={<>
      {picker}
      <Button variant="primary" loading={work.busy} icon={<RefreshCw size={14} />} onClick={() => void work.run(() => parseLog(text), (loaded) => { setLines(loaded); setPage(0); setResult('') })}>解析日志</Button>
    </>} />}
    <ErrorNotice message={work.error} />
    <div className="flex items-center flex-wrap gap-2">
      <SearchField aria-label="搜索日志内容" maxLength={512} value={query} placeholder="关键词搜索" onValueChange={(value) => { setQuery(value); changeFilter() }} />
      <Select ariaLabel="日志级别" controlSize="sm" value={level} onChange={(event) => { setLevel(event.target.value as typeof level); changeFilter() }}>
        {levels.map((item) => <option key={item} value={item}>{item === 'ALL' ? '全部级别' : `${item} (${counts[item] ?? 0})`}</option>)}
      </Select>
      <label className="flex items-center gap-1.5 text-footnote text-secondary"><Checkbox checked={exceptionOnly} onChange={(event) => { setExceptionOnly(event.target.checked); changeFilter() }} />仅异常与堆栈</label>
      <Button className="ml-auto" disabled={!matched || filtersDirty || work.busy} onClick={extract}>提取筛选结果</Button>
    </div>
    <div className="rounded-md border border-separator bg-window overflow-hidden">
      <div className="p-2 border-b border-separator flex flex-wrap items-center justify-between gap-2 text-footnote text-secondary"><span>{total.toLocaleString()} 行 · ERROR {counts.ERROR ?? 0} · WARN {counts.WARN ?? 0}</span>
        <div className={work.busy || filtersDirty ? 'pointer-events-none opacity-40' : ''}><Pagination page={safePage} count={matched} onPage={(next) => file ? scan(file, next) : setPage(next)} /></div>
      </div>
      <div className="max-h-[32vh] min-h-24 overflow-auto mv-thin-scroll font-mono text-caption leading-relaxed">
        {!(filtersDirty || work.busy) && !displayed.length && <p className="px-3 py-5 text-tertiary font-sans text-center">{total ? '没有匹配的日志' : '选择解析日志后查看结果'}</p>}
        {(filtersDirty || work.busy) && <p className="px-3 py-3 text-tertiary font-sans text-center">{work.busy ? '正在流式分析…' : '尚未应用新筛选条件'}</p>}
        {!(filtersDirty || work.busy) && displayed.map((line) => <div key={line.number} className={`flex gap-3 px-3 py-1 border-b border-separator/40 ${line.level === 'ERROR' ? 'bg-danger-soft text-danger' : line.level === 'WARN' ? 'bg-warning-soft text-warning' : 'text-primary'}`}>
          <span className="text-tertiary shrink-0 w-11 text-right select-none">{line.number}</span><span className="whitespace-pre-wrap break-all min-w-0" title={line.text.length > 2000 ? line.text.slice(0, 4000) : undefined}>{highlight(line.text.length > 2000 ? `${line.text.slice(0, 2000)}…` : line.text, deferredQuery)}</span>
        </div>)}
      </div>
    </div>
    <Editor label="提取结果（可编辑）" value={result} onChange={setResult} rows={6} />
    <span className="text-caption text-tertiary">文件模式支持 UTF-8 日志且不加载整份文件。分页时按需重新读取。粘贴或提取文本最多 2 Mi 字符，长行预览会截断。</span>
  </WorkbenchLayout>
}

function DataConverter(tool: WorkbenchToolProps) {
  const source = useDataSource('json', DATA_SAMPLE)
  const [target, setTarget] = useState<DataFormat>('csv')
  const [result, setResult] = useState('')
  const [resultFormat, setResultFormat] = useState<DataFormat>('csv')
  const work = useOperation()
  const convert = () => void work.run(async () => stringifyData(await parseData(source.value, source.format), target), (text) => { setResult(text); setResultFormat(target) })
  const downloadExcel = () => void work.run(() => buildExcelFile(result), (blob) => downloadLocalFile(blob, 'converted.xlsx'))
  return <WorkbenchLayout {...tool} title="万能数据转换" actions={<OutputActions text={result} title="数据转换结果" tool={tool}
    downloadName={resultFormat === 'excel' ? undefined : `converted.${resultFormat}`}
    extra={resultFormat === 'excel' ? <Button icon={<Download size={14} />} disabled={!result} loading={work.busy} onClick={downloadExcel}>下载 Excel</Button> : undefined} />}>
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-footnote text-secondary">输出格式</span>
      <FormatSelect value={target} onChange={setTarget} formats={[...formats, 'excel']} label="输出格式" />
      <Button variant="primary" loading={work.busy} disabled={source.busy} icon={<ArrowRight size={14} />} onClick={convert}>转换</Button>
      <span className="text-caption text-tertiary">Excel 输入读取首张工作表，Excel 输出可先编辑 CSV 预览</span>
    </div>
    <div className={splitClass}><DataInput label="源数据" {...source} formats={formats} onFile={source.load} /><Editor label={`输出结果 · ${resultFormat === 'excel' ? 'Excel / CSV 预览' : formatLabels[resultFormat]}`} value={result} onChange={setResult} /></div>
    <ErrorNotice message={work.error || source.error} />
    <p className="text-caption text-tertiary">CSV、TSV 与 Excel 需要第一行字段名。XML 属性映射为 @属性，文本映射为 #text，重复标签转换为数组。</p>
  </WorkbenchLayout>
}

function DataCompare(tool: WorkbenchToolProps) {
  const before = useDataSource('json', DATA_SAMPLE)
  const after = useDataSource('json', '[\n  { "id": 1, "name": "示例", "status": "done" },\n  { "id": 3, "name": "新记录", "status": "ready" }\n]')
  const [key, setKey] = useState('id')
  const [strict, setStrict] = useState(false)
  const [comparison, setComparison] = useState<DataComparisonRow[]>([])
  const [filter, setFilter] = useState<'all' | 'added' | 'removed' | 'changed' | 'same'>('all')
  const [result, setResult] = useState('')
  const [page, setPage] = useState(0)
  const work = useOperation()
  const compare = () => void work.run(async () => {
    const [oldRows, newRows] = await Promise.all([parseData(before.value, before.format), parseData(after.value, after.format)])
    const rows = compareDataRows(asDataRows(oldRows), asDataRows(newRows), key.trim(), strict)
    const text = checkText(JSON.stringify(rows.filter((row) => row.kind !== 'same'), null, 2))
    return { rows, text }
  }, ({ rows, text }) => { setComparison(rows); setResult(text); setPage(0) })
  const visible = useMemo(() => filter === 'all' ? comparison : comparison.filter((row) => row.kind === filter), [filter, comparison])
  const counts = useMemo(() => comparison.reduce((stats, row) => { stats[row.kind]++; return stats }, { added: 0, removed: 0, changed: 0, same: 0 }), [comparison])
  const labels: Record<DataComparisonRow['kind'], string> = { added: '新增', removed: '删除', changed: '修改', same: '相同' }
  const safePage = Math.min(page, Math.max(Math.ceil(visible.length / PAGE_SIZE) - 1, 0))
  return <WorkbenchLayout {...tool} title="数据比对" actions={<OutputActions text={result} title="数据比对结果" tool={tool} downloadName="comparison.json" />}>
    <div className="flex flex-wrap items-center gap-2">
      <TextField aria-label="唯一主键" value={key} placeholder="唯一主键（例如 id）" onChange={(event) => setKey(event.target.value)} />
      <label className="flex items-center gap-1.5 text-footnote text-secondary"><Checkbox checked={strict} onChange={(event) => setStrict(event.target.checked)} />区分数字与文本类型</label>
      <Button variant="primary" loading={work.busy} disabled={before.busy || after.busy} onClick={compare}>比较数据</Button>
    </div>
    <div className={splitClass}>
      <DataInput label="原数据" {...before} formats={tableFormats} onFile={(file) => before.load(file, tableFormats)} />
      <DataInput label="新数据" {...after} formats={tableFormats} onFile={(file) => after.load(file, tableFormats)} />
    </div>
    <ErrorNotice message={work.error || before.error || after.error} />
    <div className="flex flex-wrap items-center gap-2">
      {(['added', 'removed', 'changed', 'same'] as const).map((kind) => <Button size="sm" key={kind} pressed={filter === kind} onClick={() => { setFilter(filter === kind ? 'all' : kind); setPage(0) }}>{labels[kind]} {counts[kind]}</Button>)}
      <Button size="sm" pressed={filter === 'all'} onClick={() => { setFilter('all'); setPage(0) }}>全部</Button>
      <div className="ml-auto"><Pagination page={safePage} count={visible.length} onPage={setPage} /></div>
    </div>
    <div className="max-h-64 min-h-16 overflow-auto rounded-md border border-separator bg-window divide-y divide-separator mv-thin-scroll text-footnote">
      {visible.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE).map((row, index) => <div key={`${safePage}-${index}`} className="px-3 py-2 space-y-1">
        <span className={`font-semibold ${row.kind === 'added' ? 'text-success' : row.kind === 'removed' ? 'text-danger' : row.kind === 'changed' ? 'text-warning' : 'text-secondary'}`}>{labels[row.kind]} · {row.key}</span>
        {row.fields.length > 0 && <div className="space-y-1 font-mono text-caption text-secondary">
          {row.fields.slice(0, 20).map((entry) => <div key={entry.field} className="grid grid-cols-[auto_1fr_1fr] gap-2 items-start break-all"><span>{entry.field}</span><span className="text-danger">{JSON.stringify(entry.oldValue)?.slice(0, 500) ?? '—'}</span><span className="text-success">{JSON.stringify(entry.newValue)?.slice(0, 500) ?? '—'}</span></div>)}
          {row.fields.length > 20 && <div>另有 {row.fields.length - 20} 个字段，见完整结果</div>}
        </div>}
      </div>)}
      {!visible.length && <div className="p-4 text-center text-tertiary">暂无匹配的数据比对结果</div>}
    </div>
    <Editor label="差异报告（可编辑）" rows={6} value={result} onChange={setResult} />
  </WorkbenchLayout>
}

const cronExamples: Record<CronDialect, string> = { unix: '0 9 * * MON-FRI', quartz: '0 0 9 ? * MON-FRI' }

function CronWorkbench(tool: WorkbenchToolProps) {
  const [dialect, setDialect] = useState<CronDialect>('unix')
  const [expression, setExpression] = useState(cronExamples.unix)
  const [utc, setUtc] = useState(false)
  const [runs, setRuns] = useState<Date[]>([])
  const [result, setResult] = useState('')
  const work = useOperation()
  const fields = expression.trim().split(/\s+/)
  const controls = dialect === 'unix' ? CRON_FIELDS.slice(1) : CRON_FIELDS
  const formatter = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', ...(utc ? { timeZone: 'UTC' } : {}) })
  const timezone = utc ? 'UTC' : Intl.DateTimeFormat().resolvedOptions().timeZone
  const changeField = (index: number, text: string) => {
    const next = Array.from({ length: controls.length }, (_, i) => fields[i] ?? '*')
    next[index] = text || '*'
    if (dialect === 'quartz' && fields[6]) next.push(fields[6])
    setExpression(next.join(' '))
  }
  const calculate = () => void work.run(() => nextCronRuns(expression, dialect, new Date(), 10, utc), (dates) => {
    setRuns(dates)
    setResult(`${expression.trim()} (${timezone})\n${dates.length ? dates.map((date) => formatter.format(date)).join('\n') : '未来 10 年内没有匹配时间'}`)
  })
  return <WorkbenchLayout {...tool} title="Cron 表达式" actions={<OutputActions text={result || expression} title="Cron 表达式" tool={tool} downloadName="cron.txt" />}>
    <div className="flex flex-wrap items-center gap-2">
      <Select ariaLabel="Cron 类型" value={dialect} onChange={(event) => { const mode = event.target.value as CronDialect; setDialect(mode); setExpression(cronExamples[mode]); setRuns([]); setResult('') }}>
        <option value="unix">Linux / Unix（5 字段）</option><option value="quartz">Quartz（6 / 7 字段）</option>
      </Select>
      <Select ariaLabel="时间时区" value={utc ? 'utc' : 'local'} onChange={(event) => { setUtc(event.target.value === 'utc'); setRuns([]); setResult('') }}>
        <option value="local">系统时区</option><option value="utc">UTC</option>
      </Select>
      <Button variant="primary" loading={work.busy} onClick={calculate}>校验并预览</Button>
    </div>
    <TextField label="Cron 表达式" className="font-mono" value={expression} onChange={(event) => { setExpression(event.target.value); setResult(''); setRuns([]) }} />
    <div className="grid grid-cols-2 min-[550px]:grid-cols-3 min-[800px]:grid-cols-6 gap-2">
      {controls.map((field, index) => <TextField key={field.label} label={field.label} value={fields[index] ?? ''} className="font-mono" hint={field.label === '星期' && dialect === 'quartz' ? '1–7（周日开始）' : `${field.min}–${field.max}`} onChange={(event) => { changeField(index, event.target.value); setResult(''); setRuns([]) }} />)}
      {dialect === 'quartz' && <TextField label="年份（可选）" value={fields[6] ?? ''} hint="1970–2199" onChange={(event) => { setExpression([...fields.slice(0, 6), event.target.value].join(' ').trimEnd()); setResult(''); setRuns([]) }} />}
    </div>
    <div className="flex flex-wrap gap-2" role="group" aria-label="常用 Cron 表达式">
      {[{ label: '每 5 分钟', unix: '*/5 * * * *', quartz: '0 */5 * ? * *' }, { label: '每天 9:00', unix: '0 9 * * *', quartz: '0 0 9 ? * *' }, { label: '工作日 9:00', unix: cronExamples.unix, quartz: cronExamples.quartz }, { label: '每月 1 日', unix: '0 0 1 * *', quartz: '0 0 0 1 * ?' }].map((item) => <Button key={item.label} size="sm" onClick={() => { setExpression(item[dialect]); setRuns([]); setResult('') }}>{item.label}</Button>)}
    </div>
    <ErrorNotice message={work.error} />
    <div className="rounded-md border border-separator overflow-hidden bg-window">
      <div className="px-3 py-2 border-b border-separator text-body font-semibold text-primary">后续执行时间 · {timezone}</div>
      {runs.length ? <ol className="divide-y divide-separator max-h-72 overflow-y-auto mv-thin-scroll">{runs.map((date, index) => <li key={date.getTime()} className="flex gap-3 items-center px-3 py-2 text-footnote text-primary"><span className="text-secondary w-5">{index + 1}</span><span className="font-mono">{formatter.format(date)}</span></li>)}</ol> : <div className="p-4 text-tertiary text-footnote">{result ? '未来 10 年内没有匹配时间' : '校验表达式后查看执行时间'}</div>}
    </div>
    <Editor label="结果（可编辑）" value={result} onChange={setResult} rows={5} />
    <span className="text-caption text-tertiary">支持数字、星期/月名称、* 通配、逗号列表、范围、步长和 Quartz 的 ?；不支持 L、W、# 扩展。</span>
  </WorkbenchLayout>
}

type DiffLine = { kind: 'same' | 'added' | 'removed'; text: string; before?: number; after?: number }

function DocumentCompare(tool: WorkbenchToolProps) {
  const [before, setBefore] = useState('# 示例文档\n\n原始内容')
  const [after, setAfter] = useState('# 示例文档\n\n更新内容')
  const [names, setNames] = useState({ before: '', after: '' })
  const [lines, setLines] = useState<DiffLine[]>([])
  const [result, setResult] = useState('')
  const [onlyChanges, setOnlyChanges] = useState(false)
  const [page, setPage] = useState(0)
  const work = useOperation()
  const compare = () => void work.run(async () => {
    const diff = await import('diff')
    const oldText = checkText(before).replace(/\r\n?/g, '\n')
    const newText = checkText(after).replace(/\r\n?/g, '\n')
    if (oldText.split('\n').length + newText.split('\n').length > 60000) throw new Error('文档行数过多，请分段比较')
    const changes = diff.diffLines(oldText, newText, { timeout: 1000, maxEditLength: 15000 })
    if (!changes) throw new Error('文档差异过大，超过计算上限，请分段比较')
    let oldLine = 1, newLine = 1
    const rows: DiffLine[] = []
    for (const change of changes) {
      const content = change.value.split('\n')
      if (content.at(-1) === '') content.pop()
      for (const text of content) {
        if (change.added) rows.push({ kind: 'added', text, after: newLine++ })
        else if (change.removed) rows.push({ kind: 'removed', text, before: oldLine++ })
        else rows.push({ kind: 'same', text, before: oldLine++, after: newLine++ })
      }
    }
    const text = checkText(rows.map((row) => (row.kind === 'added' ? '+ ' : row.kind === 'removed' ? '- ' : '  ') + row.text).join('\n'))
    return { rows, text }
  }, ({ rows, text }) => { setLines(rows); setResult(text); setPage(0) })
  const load = (file: File, side: 'before' | 'after') => void work.run(() => readComparableDocument(file), (text) => {
    if (side === 'before') setBefore(text)
    else setAfter(text)
    setNames((previous) => ({ ...previous, [side]: file.name }))
  })
  const visible = useMemo(() => onlyChanges ? lines.filter((line) => line.kind !== 'same') : lines, [lines, onlyChanges])
  const stats = useMemo(() => lines.reduce((counts, row) => { counts[row.kind]++; return counts }, { added: 0, removed: 0, same: 0 }), [lines])
  const safePage = Math.min(page, Math.max(Math.ceil(visible.length / PAGE_SIZE) - 1, 0))
  return <WorkbenchLayout {...tool} title="文档对比" actions={<OutputActions text={result} title="文档对比结果" tool={tool} downloadName="document.diff" />}>
    <div className="flex items-center justify-end flex-wrap gap-2"><span className="mr-auto text-caption text-tertiary">支持 Markdown、TXT、Word (.docx) 文本比较</span><Button variant="primary" loading={work.busy} onClick={compare}>对比文档</Button></div>
    <div className={splitClass}>
      <Editor label="原文档" value={before} onChange={(text) => { setBefore(text); setNames((previous) => ({ ...previous, before: '' })) }} extra={<><span title={names.before} className="max-w-40 truncate">{names.before}</span><FilePicker accept={docAccept} disabled={work.busy} onPick={(file) => load(file, 'before')} /></>} />
      <Editor label="新文档" value={after} onChange={(text) => { setAfter(text); setNames((previous) => ({ ...previous, after: '' })) }} extra={<><span title={names.after} className="max-w-40 truncate">{names.after}</span><FilePicker accept={docAccept} disabled={work.busy} onPick={(file) => load(file, 'after')} /></>} />
    </div>
    <ErrorNotice message={work.error} />
    <div className="flex flex-wrap items-center gap-2 text-footnote text-secondary">
      <span className="text-success">新增 {stats.added}</span><span className="text-danger">删除 {stats.removed}</span><span>未改变 {stats.same}</span>
      <label className="flex items-center gap-1.5"><Checkbox checked={onlyChanges} onChange={(event) => { setOnlyChanges(event.target.checked); setPage(0) }} />仅显示差异</label>
      <div className="ml-auto"><Pagination page={safePage} count={visible.length} onPage={setPage} /></div>
    </div>
    <div className="max-h-72 min-h-20 overflow-auto rounded-md border border-separator bg-window mv-thin-scroll font-mono text-caption">
      {!visible.length && <div className="p-4 font-sans text-center text-tertiary">{lines.length ? '文档无差异' : '对比后查看逐行差异'}</div>}
      {visible.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE).map((line, index) => <div key={`${safePage}-${index}`} className={`grid grid-cols-[3rem_3rem_1rem_minmax(0,1fr)] gap-2 px-2 py-1 ${line.kind === 'added' ? 'bg-success-soft text-success' : line.kind === 'removed' ? 'bg-danger-soft text-danger' : 'text-primary'}`}>
        <span className="text-tertiary text-right select-none">{line.before ?? ''}</span><span className="text-tertiary text-right select-none">{line.after ?? ''}</span>
        <span className="select-none">{line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : ' '}</span><span className="whitespace-pre-wrap break-all">{line.text.slice(0, 4000)}{line.text.length > 4000 ? '…' : ''}</span>
      </div>)}
    </div>
    <Editor label="差异文本（可编辑）" value={result} onChange={setResult} rows={6} />
  </WorkbenchLayout>
}

export default function DataWorkbenchTools(tool: WorkbenchToolProps) {
  switch (tool.pluginId) {
    case 'builtin.sql-workbench': return <SqlWorkbench {...tool} />
    case 'builtin.log-analyzer': return <LogWorkbench {...tool} />
    case 'builtin.data-converter': return <DataConverter {...tool} />
    case 'builtin.data-compare': return <DataCompare {...tool} />
    case 'builtin.cron-tool': return <CronWorkbench {...tool} />
    case 'builtin.document-diff': return <DocumentCompare {...tool} />
    default: return null
  }
}
