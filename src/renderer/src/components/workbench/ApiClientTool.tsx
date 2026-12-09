import { useEffect, useRef, useState } from 'react'
import type { ApiWorkbenchResponse } from '@shared/workbenchTypes'
import { Button, Select, TextField } from '../../ui'
import { parseWorkbenchFields, resolveWorkbenchRequest, workbenchMethodAllowsBody, type ApiRequestDraft } from '../../utils/apiWorkbenchRequest'
import { TextResultActions, WorkbenchLayout, workbenchEditorClass, type WorkbenchToolProps } from './WorkbenchLayout'

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
const requestTabs = [
  { key: 'query', label: '查询参数' }, { key: 'header', label: '请求头' },
  { key: 'body', label: '请求体' }, { key: 'env', label: '环境变量' }
] as const
type HistoryEntry = ApiRequestDraft & { status: number; elapsedMs: number }

export default function ApiClientTool(tool: WorkbenchToolProps) {
  const [method, setMethod] = useState('GET')
  const [url, setUrl] = useState('')
  const [query, setQuery] = useState('')
  const [headers, setHeaders] = useState('Accept: application/json')
  const [body, setBody] = useState('')
  const [variables, setVariables] = useState('')
  const [tab, setTab] = useState<(typeof requestTabs)[number]['key']>('query')
  const [response, setResponse] = useState<Omit<ApiWorkbenchResponse, 'body'> | null>(null)
  const [output, setOutput] = useState('')
  const [showHeaders, setShowHeaders] = useState(false)
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [error, setError] = useState('')
  const [requestState, setRequestState] = useState<'idle' | 'sending' | 'cancelling' | 'cancelled'>('idle')
  const busy = requestState === 'sending' || requestState === 'cancelling'
  const responseHeaders = response?.headers.map(([key, value]) => `${key}: ${value}`).join('\n') ?? ''
  const draft = { method, url, query, headers, body }
  const allowsBody = workbenchMethodAllowsBody(method)
  const generation = useRef(0)
  const running = useRef(false)
  useEffect(() => () => { generation.current++; if (running.current) void window.api.cancelWorkbenchJob().catch(() => undefined) }, [])

  const send = async () => {
    if (!url.trim() || running.current) return
    setError('')
    const request = ++generation.current
    try {
      const resolved = resolveWorkbenchRequest(draft, variables)
      running.current = true
      setRequestState('sending')
      setOutput('')
      setResponse(null)
      setShowHeaders(false)
      const result = await window.api.workbenchRequest(resolved)
      if (generation.current !== request) return
      const { body: responseBody, ...metadata } = result
      setResponse(metadata)
      setOutput(responseBody)
      setHistory((old) => {
        const current = { ...draft, status: result.status, elapsedMs: result.elapsedMs }
        const next: HistoryEntry[] = []
        let units = 0
        const other = old.filter(item => item.url !== draft.url || item.method !== method || item.query !== query || item.headers !== headers || item.body !== body)
        for (const entry of [current, ...other]) {
          const size = entry.url.length + entry.query.length + entry.headers.length + entry.body.length
          if (next.length >= 12 || units + size > 256_000) continue
          units += size
          next.push(entry)
        }
        return next
      })
    } catch (err) {
      if (generation.current === request) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (generation.current === request) {
        running.current = false
        setRequestState('idle')
      }
    }
  }

  const cancel = async () => {
    if (requestState !== 'sending') return
    const cancellation = ++generation.current
    setRequestState('cancelling')
    try {
      await window.api.cancelWorkbenchJob()
      if (generation.current === cancellation) setRequestState('cancelled')
    } catch (err) {
      if (generation.current === cancellation) {
        setError(err instanceof Error ? err.message : String(err))
        setRequestState('idle')
      }
    } finally {
      if (generation.current === cancellation) running.current = false
    }
  }

  const formatJson = (value: string, setText: (next: string) => void) => {
    try { setText(JSON.stringify(JSON.parse(value), null, 2)); setError('') }
    catch { setError('当前内容不是有效 JSON') }
  }

  const documentText = () => {
    const headerNames = parseWorkbenchFields(headers, '请求头').map(([key]) => key)
    const paramNames = parseWorkbenchFields(query, '查询参数').map(([key]) => key)
    return [
      '# 接口文档', '', `- 请求方法：${method}`, `- 请求地址：${url}`, `- 请求头：${headerNames.join(', ') || '无'}`,
      `- 查询参数：${paramNames.join(', ') || '无'}`,
      '', '## 请求体', '', allowsBody ? body : '', '', '## 响应', '', response ? `HTTP ${response.status} · ${response.elapsedMs} ms` : '', '', output
    ].join('\n')
  }

  const saveDocument = () => {
    try { tool.onCreateNoteWithText(`${method} 接口文档`, documentText()) }
    catch (err) { setError(String(err)) }
  }

  const restore = (entry: HistoryEntry) => {
    setMethod(entry.method)
    setUrl(entry.url)
    setQuery(entry.query)
    setHeaders(entry.headers)
    setBody(entry.body)
    setTab(entry.query ? 'query' : entry.body && workbenchMethodAllowsBody(entry.method) ? 'body' : 'header')
    setError('')
    setResponse(null)
    setOutput('')
    setShowHeaders(false)
    setRequestState('idle')
  }

  return <WorkbenchLayout {...tool} title="API 接口调试" actions={
    <><TextResultActions text={showHeaders ? responseHeaders : output} title={showHeaders ? 'API 响应头' : 'API 响应'} tool={tool} /><Button disabled={!url.trim() || busy || !tool.hasActiveNote} onClick={saveDocument}>保存接口文档</Button></>
  }>
    <div className="flex items-end gap-2">
      <div className="w-28 shrink-0"><Select ariaLabel="请求方法" value={method} onChange={e => setMethod(e.target.value)}>{METHODS.map(value => <option key={value}>{value}</option>)}</Select></div>
      <TextField className="flex-1 min-w-0" aria-label="请求地址" maxLength={8192} placeholder="https://api.example.com/path 或 {{baseUrl}}/path" value={url} onChange={e => setUrl(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) void send() }} />
      {busy ? <Button variant="danger" disabled={requestState === 'cancelling'} onClick={() => void cancel()}>{requestState === 'cancelling' ? '取消中…' : '取消请求'}</Button> : <Button variant="primary" disabled={!url.trim()} onClick={() => void send()}>发送请求</Button>}
    </div>
    {error && <div role="alert" className="rounded-md bg-danger-soft text-danger px-3 py-2 text-footnote break-words">{error}</div>}
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 flex-1 min-h-0">
      <section className="min-w-0 flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="请求选项">
          <h3 className="text-body font-medium">请求</h3>
          {requestTabs.map(({ key, label }) => <Button key={key} aria-pressed={tab === key} variant={tab === key ? 'secondary' : 'plain'} size="sm" onClick={() => setTab(key)}>{label}</Button>)}
        </div>
        {tab === 'query' && <><textarea className={workbenchEditorClass} rows={10} aria-label="查询参数" maxLength={65_536} value={query} onChange={e => setQuery(e.target.value)} placeholder={'page = 1\nsearch = {{keyword}}'} spellCheck={false} /><p className="text-caption text-secondary">每行填写一个参数，会自动编码并追加到请求地址。需要重复参数时可写多行。</p></>}
        {tab === 'header' && <textarea className={workbenchEditorClass} rows={10} aria-label="请求头" maxLength={65_536} value={headers} onChange={e => setHeaders(e.target.value)} placeholder="Content-Type: application/json" spellCheck={false} />}
        {tab === 'body' && <><textarea className={workbenchEditorClass} rows={10} aria-label="请求体" readOnly={!allowsBody} maxLength={2 * 1024 * 1024} value={body} onChange={e => setBody(e.target.value)} spellCheck={false} />
          {allowsBody ? <Button size="sm" disabled={!body.trim()} onClick={() => formatJson(body, setBody)}>格式化 JSON 请求体</Button> : <p className="text-caption text-secondary">{method} 请求可通过查询参数传值。</p>}</>}
        {tab === 'env' && <><textarea className={workbenchEditorClass} rows={10} aria-label="环境变量" maxLength={65_536} value={variables} onChange={e => setVariables(e.target.value)} placeholder={'baseUrl = https://api.example.com\ntoken = your_token'} spellCheck={false} /><p className="text-caption text-secondary">请求地址、请求头或请求体可使用 {'{{变量名}}'}。环境变量与请求历史在本窗口关闭后释放。</p></>}
      </section>
      <section className="min-w-0 flex flex-col gap-2">
        <div className="flex items-center flex-wrap gap-2">
          <h3 className="text-body font-medium">响应</h3>
          <span role="status" className={response && (response.status < 200 || response.status >= 300) ? 'text-warning text-caption' : 'text-secondary text-caption'}>
            {response ? `${response.status} ${response.statusText} · ${response.elapsedMs} ms · ${response.bytes < 1024 ? `${response.bytes} B` : `${(response.bytes / 1024).toFixed(1)} KB`}` : requestState === 'sending' ? '等待响应…' : requestState === 'cancelled' ? '请求已取消' : ''}
          </span>
          <div className="ml-auto flex gap-1"><Button size="sm" variant="plain" onClick={() => setShowHeaders(value => !value)} disabled={!response}>{showHeaders ? '显示正文' : '响应头'}</Button><Button size="sm" variant="plain" onClick={() => formatJson(output, setOutput)} disabled={showHeaders || !output.trim()}>格式化</Button></div>
        </div>
        {response?.truncated && <span className="text-warning text-caption">响应已截取前 2 MB。</span>}
        {showHeaders ? <pre className="text-footnote font-mono whitespace-pre-wrap break-all select-text p-3 rounded-lg border border-separator">{responseHeaders || '该响应没有响应头'}</pre> :
          <textarea className={workbenchEditorClass} rows={10} aria-label="响应正文" maxLength={2 * 1024 * 1024} value={output} onChange={e => setOutput(e.target.value)} placeholder={response ? '该响应没有正文' : '发送请求后在这里查看、编辑响应'} spellCheck={false} />}
      </section>
    </div>
    <section className="shrink-0 rounded-md border border-separator px-3 py-2">
      <div className="flex items-center justify-between"><h3 className="text-footnote font-medium">本次会话历史（{history.length}）</h3><Button variant="plain" size="xs" onClick={() => setHistory([])} disabled={!history.length}>清空</Button></div>
      <div className="max-h-28 overflow-auto mv-thin-scroll">
        {history.map((entry, index) => <button type="button" data-composite-row key={index} disabled={busy} title="载入请求，发送前可修改" className="w-full flex items-center gap-2 text-left rounded-sm px-2 py-1 text-caption hover:bg-subtle disabled:opacity-50" onClick={() => restore(entry)}>
          <span className="shrink-0 font-mono">{entry.method}</span>
          <span className="truncate flex-1">{entry.url}</span>
          <span className="shrink-0 text-secondary">{entry.status} · {entry.elapsedMs} ms</span>
          <span className="shrink-0 text-accent">载入</span>
        </button>)}
        {!history.length && <p className="text-caption text-tertiary">暂无请求</p>}
      </div>
    </section>
  </WorkbenchLayout>
}
