import { useEffect, useRef, useState } from 'react'
import type { ApiWorkbenchResponse } from '@shared/workbenchTypes'
import { Button, Select, TextField } from '../../ui'
import { TextResultActions, WorkbenchLayout, workbenchEditorClass, type WorkbenchToolProps } from './WorkbenchLayout'

function parseKeyValues(input: string): Array<[string, string]> {
  return input.split(/\r?\n/).filter((line) => line.trim()).map((line) => {
    const separator = line.indexOf(':')
    const equals = line.indexOf('=')
    const index = separator < 0 ? equals : equals < 0 ? separator : Math.min(separator, equals)
    if (index <= 0) throw new Error('每行请使用“名称: 值”格式')
    return [line.slice(0, index).trim(), line.slice(index + 1).trim()]
  })
}

function interpolate(value: string, variables: Map<string, string>): string {
  return value.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, name: string) => {
    if (!variables.has(name)) throw new Error(`未设置环境变量 ${name}`)
    return variables.get(name)!
  })
}

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
type RequestDraft = { method: string; url: string; headers: string; body: string }

export default function ApiClientTool(tool: WorkbenchToolProps) {
  const [method, setMethod] = useState('GET')
  const [url, setUrl] = useState('')
  const [headers, setHeaders] = useState('Accept: application/json')
  const [body, setBody] = useState('')
  const [variables, setVariables] = useState('')
  const [tab, setTab] = useState<'body' | 'header' | 'env'>('header')
  const [response, setResponse] = useState<Omit<ApiWorkbenchResponse, 'body'> | null>(null)
  const [output, setOutput] = useState('')
  const [showHeaders, setShowHeaders] = useState(false)
  const [history, setHistory] = useState<RequestDraft[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const generation = useRef(0)
  const running = useRef(false)
  useEffect(() => () => { generation.current++; if (running.current) void window.api.cancelWorkbenchJob().catch(() => undefined) }, [])

  const send = async () => {
    if (!url.trim() || running.current) return
    setError('')
    const request = ++generation.current
    try {
      const env = new Map(parseKeyValues(variables))
      const draft = { method, url, headers, body }
      const resolved = {
        method,
        url: interpolate(url.trim(), env),
        headers: parseKeyValues(headers).map(([key, value]): [string, string] => [key, interpolate(value, env)]),
        body: interpolate(body, env)
      }
      running.current = true
      setBusy(true)
      setOutput('')
      setResponse(null)
      setShowHeaders(false)
      const result = await window.api.workbenchRequest(resolved)
      if (generation.current !== request) return
      const { body: responseBody, ...metadata } = result
      setResponse(metadata)
      setOutput(responseBody)
      setHistory((old) => {
        const next: RequestDraft[] = []
        let units = 0
        for (const entry of [draft, ...old.filter(item => item.url !== draft.url || item.method !== draft.method)]) {
          const size = entry.url.length + entry.headers.length + entry.body.length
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
        setBusy(false)
      }
    }
  }

  const cancel = () => {
    generation.current++
    running.current = false
    setBusy(false)
    setError('请求已取消')
    void window.api.cancelWorkbenchJob().catch(() => undefined)
  }

  const formatJson = (value: string, setText: (next: string) => void) => {
    try { setText(JSON.stringify(JSON.parse(value), null, 2)); setError('') }
    catch { setError('当前内容不是有效 JSON') }
  }

  const documentText = () => {
    const headerNames = parseKeyValues(headers).map(([key]) => key)
    return [
      '# 接口文档', '', `- 请求方法：${method}`, `- 请求地址：${url}`, `- 请求头：${headerNames.join(', ') || '无'}`,
      '', '## 请求体', '', body, '', '## 响应', '', response ? `HTTP ${response.status} · ${response.elapsedMs} ms` : '', '', output
    ].join('\n')
  }

  const saveDocument = () => {
    try { tool.onCreateNoteWithText(`${method} 接口文档`, documentText()) }
    catch (err) { setError(String(err)) }
  }

  return <WorkbenchLayout {...tool} title="API 接口调试" actions={
    <><TextResultActions text={output} title="API 响应" tool={tool} /><Button disabled={!url || !tool.hasActiveNote} onClick={saveDocument}>保存接口文档</Button></>
  }>
    <div className="flex items-end gap-2">
      <div className="w-28 shrink-0"><Select ariaLabel="请求方法" value={method} onChange={e => setMethod(e.target.value)}>{METHODS.map(value => <option key={value}>{value}</option>)}</Select></div>
      <TextField className="flex-1 min-w-0" aria-label="请求地址" maxLength={8192} placeholder="https://api.example.com/path 或 {{baseUrl}}/path" value={url} onChange={e => setUrl(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void send() }} />
      {busy ? <Button variant="danger" onClick={cancel}>取消请求</Button> : <Button variant="primary" disabled={!url.trim()} onClick={() => void send()}>发送请求</Button>}
    </div>
    {error && <div role="alert" className="rounded-md bg-danger-soft text-danger px-3 py-2 text-footnote break-words">{error}</div>}
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 flex-1 min-h-0">
      <section className="min-w-0 flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-body font-medium">请求</h3>
          {(['header', 'body', 'env'] as const).map(key => <Button key={key} variant={tab === key ? 'secondary' : 'plain'} size="sm" onClick={() => setTab(key)}>{key === 'header' ? '请求头' : key === 'body' ? '请求体' : '环境变量'}</Button>)}
        </div>
        {tab === 'header' && <textarea className={workbenchEditorClass} rows={10} aria-label="请求头" maxLength={65_536} value={headers} onChange={e => setHeaders(e.target.value)} placeholder="Content-Type: application/json" spellCheck={false} />}
        {tab === 'body' && <><textarea className={workbenchEditorClass} rows={10} aria-label="请求体" maxLength={2 * 1024 * 1024} value={body} onChange={e => setBody(e.target.value)} spellCheck={false} /><Button size="sm" onClick={() => formatJson(body, setBody)}>格式化 JSON 请求体</Button></>}
        {tab === 'env' && <><textarea className={workbenchEditorClass} rows={10} aria-label="环境变量" maxLength={65_536} value={variables} onChange={e => setVariables(e.target.value)} placeholder={'baseUrl = https://api.example.com\ntoken = your_token'} spellCheck={false} /><p className="text-caption text-secondary">请求地址、请求头或请求体可使用 {'{{变量名}}'}。环境变量与请求历史在本窗口关闭后释放。</p></>}
      </section>
      <section className="min-w-0 flex flex-col gap-2">
        <div className="flex items-center flex-wrap gap-2">
          <h3 className="text-body font-medium">响应</h3>
          {response && <span className={response.status >= 200 && response.status < 300 ? 'text-success text-caption' : 'text-warning text-caption'}>{response.status} {response.statusText} · {response.elapsedMs} ms · {Math.ceil(response.bytes / 1024)} KB</span>}
          <div className="ml-auto flex gap-1"><Button size="sm" variant="plain" onClick={() => setShowHeaders(value => !value)} disabled={!response}>{showHeaders ? '显示正文' : '响应头'}</Button><Button size="sm" variant="plain" onClick={() => formatJson(output, setOutput)} disabled={!output}>格式化</Button></div>
        </div>
        {response?.truncated && <span className="text-warning text-caption">响应已截取前 2 MB。</span>}
        {showHeaders ? <pre className="text-footnote font-mono whitespace-pre-wrap break-all select-text p-3 rounded-lg border border-separator">{response?.headers.map(([key, value]) => key + ': ' + value).join('\n')}</pre> :
          <textarea className={workbenchEditorClass} rows={10} aria-label="响应正文" maxLength={2 * 1024 * 1024} value={output} onChange={e => setOutput(e.target.value)} placeholder="发送请求后在这里查看、编辑响应" spellCheck={false} />}
      </section>
    </div>
    <section className="shrink-0 rounded-md border border-separator px-3 py-2">
      <div className="flex items-center justify-between"><h3 className="text-footnote font-medium">本次会话历史（{history.length}）</h3><Button variant="plain" size="xs" onClick={() => setHistory([])} disabled={!history.length}>清空</Button></div>
      <div className="max-h-28 overflow-auto mv-thin-scroll">
        {history.map((draft, index) => <button type="button" data-composite-row key={index} className="w-full text-left rounded-sm px-2 py-1 text-caption hover:bg-subtle truncate" onClick={() => { setMethod(draft.method); setUrl(draft.url); setHeaders(draft.headers); setBody(draft.body) }}>{draft.method} {draft.url}</button>)}
        {!history.length && <p className="text-caption text-tertiary">暂无请求</p>}
      </div>
    </section>
  </WorkbenchLayout>
}
