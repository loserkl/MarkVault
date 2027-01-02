import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { copyTextToClipboard, readTextFromClipboard } from '../../utils/clipboardWrite'
import { useStoredBool, useStoredChoice } from '../../utils/prefs'

const IS_MAC = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent)
const MOD_LABEL = IS_MAC ? '⌘' : 'Ctrl+'
const MOD_ENTER_LABEL = IS_MAC ? '⌘↵' : 'Ctrl+Enter'
import {
  Bookmark,
  Braces,
  ChevronDown,
  Columns2,
  Cookie,
  Copy,
  CornerDownRight,
  Download,
  FileUp,
  Globe,
  History,
  PanelLeft,
  Play,
  Plus,
  Rows2,
  Search,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Wand2,
  WrapText,
  X
} from 'lucide-react'
import type { ApiWorkbenchResponse } from '@shared/workbenchTypes'
import { extractJsonSubtree, formatByteSizeLabel } from '@shared/pluginCandidateHelpers'
import {
  Button,
  Checkbox,
  IconButton,
  MenuItem,
  MenuSeparator,
  PortalMenu,
  SearchField,
  SegmentedControl,
  Select,
  TextField
} from '../../ui'
import {
  buildCurlCommand,
  buildFetchSnippet,
  kvRowsToText,
  parseCurlCommand,
  resolveWorkbenchRequest,
  textToKvRows,
  workbenchMethodAllowsBody,
  type ApiRequestDraft,
  type KvRow
} from '../../utils/apiWorkbenchRequest'
import { SplitPane } from './SplitPane'
import {
  CodeBlockViewer,
  downloadLocalFile,
  formatByteCount,
  formatWorkbenchError,
  PaneHeader,
  sendWorkbenchTextToAi,
  TextResultActions,
  WorkbenchErrorBanner,
  WorkbenchLayout,
  workbenchFlushEditorClass,
  type WorkbenchToolProps
} from './WorkbenchLayout'

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const
const STORAGE_BOOKMARKS = 'mv:api:bookmarks:v1'
const STORAGE_HISTORY = 'mv:api:history:v1'
const STORAGE_ENVS = 'mv:api:envs:v1'

type AuthKind = 'none' | 'bearer' | 'basic' | 'apikey'
type BodyKind = 'none' | 'json' | 'form' | 'graphql' | 'raw'
type ReqTab = 'params' | 'auth' | 'headers' | 'body' | 'env'
type ResTab = 'pretty' | 'raw' | 'preview' | 'headers' | 'cookies'

interface SavedApiRequest {
  id: string
  name: string
  method: string
  url: string
  params: KvRow[]
  headers: KvRow[]
  authKind: AuthKind
  authToken: string
  authUser: string
  authPass: string
  authKeyName: string
  authKeyIn: 'header' | 'query'
  bodyKind: BodyKind
  body: string
  graphqlVars?: string
  formRows: KvRow[]
  updatedAt: number
}

interface ApiRequestTab extends SavedApiRequest {
  response: Omit<ApiWorkbenchResponse, 'body'> | null
  output: string
  error: string
}

interface HistoryApiItem extends SavedApiRequest {
  status: number
  elapsedMs: number
}

interface EnvProfile {
  id: string
  name: string
  rows: KvRow[]
}

const DEFAULT_ENVS: EnvProfile[] = [
  { id: 'default', name: '默认环境', rows: [{ id: 'e1', key: 'baseUrl', value: 'https://httpbin.org', enabled: true }, { id: 'e1b', key: 'token', value: '', enabled: true }] },
  { id: 'dev', name: '开发 (Dev)', rows: [{ id: 'e2', key: 'baseUrl', value: 'http://127.0.0.1:8080', enabled: true }, { id: 'e2b', key: 'token', value: '', enabled: true }] },
  { id: 'prod', name: '生产 (Prod)', rows: [{ id: 'e3', key: 'baseUrl', value: 'https://api.example.com', enabled: true }, { id: 'e3b', key: 'token', value: '', enabled: true }] }
]

const HEADER_PRESETS: Array<[string, string]> = [
  ['Accept', 'application/json'],
  ['Content-Type', 'application/json'],
  ['Authorization', 'Bearer {{token}}'],
  ['X-Requested-With', 'XMLHttpRequest'],
  ['Cache-Control', 'no-cache']
]

const REQUEST_TEMPLATES: Array<{ label: string; method: string; url: string; bodyKind: BodyKind; body: string; params?: Array<[string, string]> }> = [
  { label: 'GET JSON 接口示例', method: 'GET', url: '{{baseUrl}}/get', bodyKind: 'none', body: '', params: [['source', 'markvault'], ['page', '1']] },
  { label: 'POST JSON 提交示例', method: 'POST', url: '{{baseUrl}}/post', bodyKind: 'json', body: '{\n  "title": "测试工单",\n  "priority": "high",\n  "tags": ["api", "test"]\n}' },
  { label: 'Bearer Token 鉴权示例', method: 'GET', url: '{{baseUrl}}/bearer', bodyKind: 'none', body: '' },
  { label: 'GraphQL 查询示例', method: 'POST', url: 'https://countries.trevorblades.com/graphql', bodyKind: 'graphql', body: 'query ($code: ID!) {\n  country(code: $code) {\n    name\n    capital\n    currency\n  }\n}' }
]

function newKvRow(key = '', value = ''): KvRow {
  return { id: `r-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, key, value, enabled: true }
}

function createEmptyTab(index = 1): ApiRequestTab {
  return {
    id: `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: `请求 ${index}`,
    method: 'GET',
    url: '{{baseUrl}}/get',
    params: [newKvRow('source', 'markvault')],
    headers: [newKvRow('Accept', 'application/json')],
    authKind: 'none',
    authToken: '',
    authUser: '',
    authPass: '',
    authKeyName: 'X-API-Key',
    authKeyIn: 'header',
    bodyKind: 'json',
    body: '',
    graphqlVars: '{\n  "code": "CN"\n}',
    formRows: [],
    updatedAt: Date.now(),
    response: null,
    output: '',
    error: ''
  }
}

function readJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    const parsed = JSON.parse(raw)
    return parsed ?? fallback
  } catch {
    return fallback
  }
}

function methodBadgeClass(method: string): string {
  switch (method) {
    case 'GET':
      return 'text-success bg-success-soft'
    case 'POST':
      return 'text-accent bg-accent-soft'
    case 'PUT':
    case 'PATCH':
      return 'text-warning bg-warning-soft'
    case 'DELETE':
      return 'text-danger bg-danger-soft'
    default:
      return 'text-secondary bg-subtle'
  }
}

function statusBadgeClass(status: number): string {
  if (status >= 200 && status < 300) return 'text-success bg-success-soft'
  if (status >= 300 && status < 400) return 'text-accent bg-accent-soft'
  if (status >= 400 && status < 500) return 'text-warning bg-warning-soft'
  return 'text-danger bg-danger-soft'
}

function detectResponseKind(headers: Array<[string, string]>, body: string): { lang: string; contentType: string } {
  const ct = headers.find(([k]) => k.toLowerCase() === 'content-type')?.[1]?.toLowerCase() ?? ''
  if (ct.includes('json')) return { lang: 'json', contentType: ct }
  if (ct.includes('html')) return { lang: 'xml', contentType: ct }
  if (ct.includes('xml') || ct.includes('svg')) return { lang: 'xml', contentType: ct }
  if (ct.includes('javascript')) return { lang: 'javascript', contentType: ct }
  const t = body.trim()
  if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) {
    return { lang: 'json', contentType: ct || 'application/json' }
  }
  if (t.startsWith('<')) return { lang: 'xml', contentType: ct || 'text/html' }
  return { lang: 'plaintext', contentType: ct || 'text/plain' }
}

function parseSetCookieHeaders(headers: Array<[string, string]>): Array<{ name: string; value: string; attrs: string }> {
  return headers
    .filter(([k]) => k.toLowerCase() === 'set-cookie')
    .map(([, raw]) => {
      const parts = raw.split(';').map((s) => s.trim())
      const first = parts[0] ?? ''
      const eq = first.indexOf('=')
      return {
        name: eq > 0 ? first.slice(0, eq) : first,
        value: eq > 0 ? first.slice(eq + 1) : '',
        attrs: parts.slice(1).join('; ')
      }
    })
}

function readJsonPathValue(obj: unknown, pathStr: string): unknown {
  const clean = pathStr.trim().replace(/^\$\.?/, '')
  if (!clean) return obj
  const segs = clean.split(/\.|\[|\]/).filter(Boolean)
  let cur: unknown = obj
  for (const seg of segs) {
    if (cur == null || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[seg]
  }
  return cur
}

function suggestExtractablePaths(obj: unknown): Array<{ path: string; varName: string; preview: string }> {
  if (!obj || typeof obj !== 'object') return []
  const interesting = /^(?:token|access_token|accessToken|refresh_token|refreshToken|id|uid|userId|user_id|sessionId|session_id|code|uuid|origin|url)$/i
  const found: Array<{ path: string; varName: string; preview: string }> = []
  const walk = (node: unknown, prefix: string, depth: number) => {
    if (depth > 3 || found.length >= 6 || !node || typeof node !== 'object' || Array.isArray(node)) return
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      const p = prefix ? `${prefix}.${k}` : k
      if ((typeof v === 'string' || typeof v === 'number') && interesting.test(k) && String(v).length <= 200) {
        found.push({ path: p, varName: k, preview: String(v) })
      } else if (v && typeof v === 'object' && !Array.isArray(v)) {
        walk(v, p, depth + 1)
      }
    }
  }
  walk(obj, '', 0)
  return found
}

const KvEditor: React.FC<{
  rows: KvRow[]
  onChange: (next: KvRow[]) => void
  keyPlaceholder: string
  valuePlaceholder: string
  separator: '=' | ':'
  presets?: Array<[string, string]>
}> = ({ rows, onChange, keyPlaceholder, valuePlaceholder, separator, presets }) => {
  const [bulkMode, setBulkMode] = useState(false)
  const [bulkText, setBulkText] = useState('')

  const toggleBulk = () => {
    if (!bulkMode) {
      setBulkText(kvRowsToText(rows, separator))
      setBulkMode(true)
    } else {
      onChange(textToKvRows(bulkText))
      setBulkMode(false)
    }
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      <div className="shrink-0 px-3 py-1.5 border-b border-separator/60 bg-window flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          {!bulkMode && (
            <Button
              size="xs"
              variant="secondary"
              icon={<Plus className="w-3 h-3" strokeWidth={2} />}
              onClick={() => onChange([...rows, newKvRow()])}
            >
              添加行
            </Button>
          )}
          {!bulkMode && presets && (
            <div className="flex items-center gap-1 flex-wrap">
              {presets.slice(0, 3).map(([k, v]) => (
                <Button
                  key={k}
                  variant="plain"
                  size="xs"
                  onClick={() => {
                    const exists = rows.some((r) => r.key.toLowerCase() === k.toLowerCase())
                    onChange(
                      exists
                        ? rows.map((r) => (r.key.toLowerCase() === k.toLowerCase() ? { ...r, value: v, enabled: true } : r))
                        : [...rows, newKvRow(k, v)]
                    )
                  }}
                  className="px-1.5 py-0.5 rounded-md text-caption text-secondary bg-subtle hover:bg-subtle-hover hover:text-primary"
                >
                  + {k}
                </Button>
              ))}
            </div>
          )}
        </div>
        <Button size="xs" variant="plain" onClick={toggleBulk}>
          {bulkMode ? '表格模式' : '批量文本'}
        </Button>
      </div>

      {bulkMode ? (
        <textarea
          className={workbenchFlushEditorClass}
          value={bulkText}
          onChange={(e) => {
            const next = e.target.value
            setBulkText(next)
            onChange(textToKvRows(next))
          }}
          placeholder={separator === ':' ? 'Header-Name: value' : 'key = value'}
          spellCheck={false}
        />
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-2 space-y-1.5">
          {rows.length === 0 ? (
            <div className="py-8 text-center text-caption text-tertiary space-y-2">
              <p>暂无条目</p>
              <Button size="xs" variant="secondary" onClick={() => onChange([newKvRow()])}>
                新增一行
              </Button>
            </div>
          ) : (
            rows.map((row) => (
              <div key={row.id} className="flex items-center gap-1.5">
                <Checkbox
                  checked={row.enabled}
                  onChange={(e) => onChange(rows.map((r) => (r.id === row.id ? { ...r, enabled: e.target.checked } : r)))}
                  aria-label="启用该参数"
                />
                <input
                  type="text"
                  value={row.key}
                  onChange={(e) => onChange(rows.map((r) => (r.id === row.id ? { ...r, key: e.target.value } : r)))}
                  placeholder={keyPlaceholder}
                  spellCheck={false}
                  className="w-[40%] min-w-0 h-7 px-2 rounded-md border border-separator bg-window text-footnote font-mono text-primary placeholder:text-tertiary focus:outline-none focus:border-accent"
                />
                <input
                  type="text"
                  value={row.value}
                  onChange={(e) => onChange(rows.map((r) => (r.id === row.id ? { ...r, value: e.target.value } : r)))}
                  placeholder={valuePlaceholder}
                  spellCheck={false}
                  className="flex-1 min-w-0 h-7 px-2 rounded-md border border-separator bg-window text-footnote font-mono text-primary placeholder:text-tertiary focus:outline-none focus:border-accent"
                />
                <IconButton size="xs" label="删除该行" onClick={() => onChange(rows.filter((r) => r.id !== row.id))}>
                  <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  )
}

export default function ApiClientTool(tool: WorkbenchToolProps) {
  const [sidebarOpen, setSidebarOpen] = useStoredBool('mv:apiClient:sidebarOpen', true)
  const [sidebarTab, setSidebarTab] = useStoredChoice('mv:apiClient:sidebarTab', ['bookmarks', 'history'] as const, 'history')
  const [sidebarQuery, setSidebarQuery] = useState('')
  const [splitDir, setSplitDir] = useStoredChoice('mv:apiClient:splitDir', ['horizontal', 'vertical'] as const, 'horizontal')
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null)
  const [renameTabText, setRenameTabText] = useState('')
  const resSearchInputRef = useRef<HTMLInputElement | null>(null)

  const [bookmarks, setBookmarks] = useState<SavedApiRequest[]>(() =>
    readJsonStorage<SavedApiRequest[]>(STORAGE_BOOKMARKS, [])
  )
  const [history, setHistory] = useState<HistoryApiItem[]>(() =>
    readJsonStorage<HistoryApiItem[]>(STORAGE_HISTORY, [])
  )
  const [envs, setEnvs] = useState<EnvProfile[]>(() => {
    const stored = readJsonStorage<EnvProfile[]>(STORAGE_ENVS, DEFAULT_ENVS)
    return Array.isArray(stored) && stored.length > 0 ? stored : DEFAULT_ENVS
  })
  const [activeEnvId, setActiveEnvId] = useState<string>(() => envs[0]?.id ?? 'default')

  // Multi-tab request workbench
  const [tabs, setTabs] = useState<ApiRequestTab[]>(() => [createEmptyTab(1)])
  const [activeTabId, setActiveTabId] = useState<string>(() => tabs[0].id)
  const activeTab = useMemo(() => tabs.find((t) => t.id === activeTabId) ?? tabs[0], [tabs, activeTabId])

  const patchTab = useCallback(
    (patch: Partial<ApiRequestTab>, targetId = activeTab.id) => {
      setTabs((prev) => prev.map((t) => (t.id === targetId ? { ...t, ...patch, updatedAt: Date.now() } : t)))
    },
    [activeTab.id]
  )

  const [reqTab, setReqTab] = useState<ReqTab>('params')
  const [resTab, setResTab] = useState<ResTab>('pretty')
  const [resWrap, setResWrap] = useState(true)
  const [resSearch, setResSearch] = useState('')
  const [headerFilter, setHeaderFilter] = useState('')
  const [extractPath, setExtractPath] = useState('')
  const [extractVarName, setExtractVarName] = useState('')
  const [jsonHandoffOpen, setJsonHandoffOpen] = useState(false)
  const [jsonHandoffPath, setJsonHandoffPath] = useState('$')
  const [openingJsonWorkbench, setOpeningJsonWorkbench] = useState(false)
  const [newEnvName, setNewEnvName] = useState('')
  const [requestState, setRequestState] = useState<'idle' | 'sending' | 'cancelling' | 'cancelled'>('idle')
  const [curlMenuOpen, setCurlMenuOpen] = useState(false)
  const [tplMenuOpen, setTplMenuOpen] = useState(false)
  const curlBtnRef = useRef<HTMLButtonElement | null>(null)
  const tplBtnRef = useRef<HTMLButtonElement | null>(null)
  const importColRef = useRef<HTMLInputElement | null>(null)

  const busy = requestState === 'sending' || requestState === 'cancelling'
  const allowsBody = workbenchMethodAllowsBody(activeTab.method)
  const sendingTabIdRef = useRef<string | null>(null)
  const generation = useRef(0)
  const running = useRef(false)

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_BOOKMARKS, JSON.stringify(bookmarks.slice(0, 80)))
    } catch {
      // ignore
    }
  }, [bookmarks])

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_HISTORY, JSON.stringify(history.slice(0, 50)))
    } catch {
      // ignore
    }
  }, [history])

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_ENVS, JSON.stringify(envs))
    } catch {
      // ignore
    }
  }, [envs])

  useEffect(
    () => () => {
      generation.current++
      if (running.current) void window.api.cancelWorkbenchJob().catch(() => undefined)
    },
    []
  )

  const activeEnv = useMemo(
    () => envs.find((e) => e.id === activeEnvId) ?? envs[0],
    [envs, activeEnvId]
  )

  // Live resolved URL preview (highlights unresolved {{var}} before sending)
  const resolvedUrlPreview = useMemo(() => {
    const envMap = new Map((activeEnv?.rows ?? []).filter((r) => r.enabled && r.key.trim()).map((r) => [r.key.trim(), r.value]))
    const missing: string[] = []
    const interpolated = activeTab.url.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (match, name: string) => {
      const val = envMap.get(name)
      if (val === undefined) {
        if (!missing.includes(name)) missing.push(name)
        return match
      }
      return val
    })
    const activeParams = activeTab.params.filter((p) => p.enabled && p.key.trim())
    const qs = activeParams
      .map((p) => `${encodeURIComponent(p.key.trim())}=${encodeURIComponent(p.value.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, n: string) => envMap.get(n) ?? `{{${n}}}`))}`)
      .join('&')
    const full = qs ? `${interpolated}${interpolated.includes('?') ? '&' : '?'}${qs}` : interpolated
    return { full, missing, hasQueryInUrl: activeTab.url.includes('?') }
  }, [activeTab.url, activeTab.params, activeEnv])

  const extractUrlQueryToParams = () => {
    const qIdx = activeTab.url.indexOf('?')
    if (qIdx < 0) return
    const base = activeTab.url.slice(0, qIdx)
    const sp = new URLSearchParams(activeTab.url.slice(qIdx + 1).split('#')[0])
    const extracted = [...sp.entries()].map(([k, v]) => newKvRow(k, v))
    patchTab({ url: base, params: [...activeTab.params.filter((p) => p.key.trim()), ...extracted] })
    setReqTab('params')
    tool.onToast(`已提取 ${extracted.length} 个 URL 参数到表格`, 'success')
  }

  const buildRequestDraft = useCallback(
    (tab: ApiRequestTab): { draft: ApiRequestDraft; envText: string } => {
      const mergedParams = [...tab.params]
      const mergedHeaders = [...tab.headers]
      if (tab.authKind === 'bearer' && tab.authToken.trim()) {
        mergedHeaders.push(newKvRow('Authorization', `Bearer ${tab.authToken.trim()}`))
      } else if (tab.authKind === 'basic' && (tab.authUser || tab.authPass)) {
        const bytes = new TextEncoder().encode(`${tab.authUser}:${tab.authPass}`)
        let bin = ''
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
        mergedHeaders.push(newKvRow('Authorization', `Basic ${btoa(bin)}`))
      } else if (tab.authKind === 'apikey' && tab.authKeyName.trim() && tab.authToken.trim()) {
        if (tab.authKeyIn === 'header') mergedHeaders.push(newKvRow(tab.authKeyName.trim(), tab.authToken.trim()))
        else mergedParams.push(newKvRow(tab.authKeyName.trim(), tab.authToken.trim()))
      }

      let finalBody = ''
      if (workbenchMethodAllowsBody(tab.method)) {
        if (tab.bodyKind === 'json') {
          finalBody = tab.body
          if (tab.body.trim() && !mergedHeaders.some((h) => h.enabled && h.key.toLowerCase() === 'content-type')) {
            mergedHeaders.push(newKvRow('Content-Type', 'application/json'))
          }
        } else if (tab.bodyKind === 'graphql') {
          let vars: unknown = {}
          if (tab.graphqlVars?.trim()) {
            vars = JSON.parse(tab.graphqlVars)
          }
          finalBody = JSON.stringify({ query: tab.body, variables: vars })
          if (!mergedHeaders.some((h) => h.enabled && h.key.toLowerCase() === 'content-type')) {
            mergedHeaders.push(newKvRow('Content-Type', 'application/json'))
          }
        } else if (tab.bodyKind === 'form') {
          const sp = new URLSearchParams()
          for (const row of tab.formRows) {
            if (row.enabled && row.key.trim()) sp.append(row.key.trim(), row.value)
          }
          finalBody = sp.toString()
          if (!mergedHeaders.some((h) => h.enabled && h.key.toLowerCase() === 'content-type')) {
            mergedHeaders.push(newKvRow('Content-Type', 'application/x-www-form-urlencoded'))
          }
        } else if (tab.bodyKind === 'raw') {
          finalBody = tab.body
        }
      }

      return {
        draft: {
          method: tab.method,
          url: tab.url,
          query: kvRowsToText(mergedParams, '='),
          headers: kvRowsToText(mergedHeaders, ':'),
          body: finalBody
        },
        envText: kvRowsToText(activeEnv?.rows ?? [], '=')
      }
    },
    [activeEnv]
  )

  const send = async (overrideUrl?: string) => {
    const tab = activeTab
    const targetUrl = (overrideUrl ?? tab.url).trim()
    if (!targetUrl || running.current) return
    patchTab({ error: '' }, tab.id)
    const request = ++generation.current
    try {
      const { draft, envText } = buildRequestDraft(tab)
      if (overrideUrl) draft.url = overrideUrl
      const resolved = resolveWorkbenchRequest(draft, envText)
      running.current = true
      sendingTabIdRef.current = tab.id
      setRequestState('sending')
      patchTab({ response: null, output: '', error: '' }, tab.id)
      const result = await window.api.workbenchRequest(resolved)
      if (generation.current !== request) return
      const { body: responseBody, ...metadata } = result
      patchTab({ response: metadata, output: responseBody, error: '' }, tab.id)
      setResTab('pretty')
      const { response: _r, output: _o, error: _e, ...saved } = tab
      const entry: HistoryApiItem = {
        ...saved,
        id: `hist-${Date.now()}`,
        url: overrideUrl ?? tab.url,
        name: tab.name || `${tab.method} ${targetUrl.slice(0, 28)}`,
        status: result.status,
        elapsedMs: result.elapsedMs
      }
      setHistory((prev) =>
        [entry, ...prev.filter((h) => !(h.method === entry.method && h.url === entry.url && h.body === entry.body))].slice(0, 50)
      )
    } catch (err) {
      if (generation.current === request) {
        patchTab({ error: formatWorkbenchError(err, '发送请求失败') }, tab.id)
      }
    } finally {
      if (generation.current === request) {
        running.current = false
        sendingTabIdRef.current = null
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
        patchTab({ error: formatWorkbenchError(err, '取消请求失败') })
        setRequestState('idle')
      }
    } finally {
      if (generation.current === cancellation) running.current = false
    }
  }

  const applyCurlText = (raw: string): boolean => {
    let parsed: ReturnType<typeof parseCurlCommand> = null
    try {
      parsed = parseCurlCommand(raw)
    } catch {
      tool.onToast('解析 cURL 命令失败，请检查格式', 'error')
      return false
    }
    if (!parsed) return false
    patchTab({
      method: parsed.method,
      url: parsed.url,
      params: parsed.queryRows.map((q) => newKvRow(q.key, q.value)),
      headers: parsed.headerRows.map((h) => newKvRow(h.key, h.value)),
      body: parsed.body,
      bodyKind: parsed.body
        ? parsed.body.trim().startsWith('{') || parsed.body.trim().startsWith('[')
          ? 'json'
          : 'raw'
        : 'none',
      error: ''
    })
    tool.onToast('已解析 cURL 并自动填充请求', 'success')
    return true
  }

  const openSavedInTab = (item: SavedApiRequest) => {
    patchTab({
      name: item.name,
      method: item.method,
      url: item.url,
      params: item.params?.length ? item.params : [],
      headers: item.headers?.length ? item.headers : [],
      authKind: item.authKind ?? 'none',
      authToken: item.authToken ?? '',
      authUser: item.authUser ?? '',
      authPass: item.authPass ?? '',
      authKeyName: item.authKeyName ?? 'X-API-Key',
      authKeyIn: item.authKeyIn ?? 'header',
      bodyKind: item.bodyKind ?? 'json',
      body: item.body ?? '',
      graphqlVars: item.graphqlVars ?? '{\n  \n}',
      formRows: item.formRows ?? [],
      error: ''
    })
  }

  const addNewTab = () => {
    const created = createEmptyTab(tabs.length + 1)
    setTabs((prev) => [...prev, created])
    setActiveTabId(created.id)
  }

  const closeTab = (id: string) => {
    if (running.current && sendingTabIdRef.current === id) {
      generation.current += 1
      running.current = false
      sendingTabIdRef.current = null
      setRequestState('idle')
      void window.api.cancelWorkbenchJob().catch(() => undefined)
    }
    if (tabs.length <= 1) {
      const fresh = createEmptyTab(1)
      setTabs([fresh])
      setActiveTabId(fresh.id)
      return
    }
    const idx = tabs.findIndex((t) => t.id === id)
    const next = tabs.filter((t) => t.id !== id)
    setTabs(next)
    if (activeTabId === id) {
      setActiveTabId(next[Math.max(0, idx - 1)].id)
    }
  }

  const saveBookmark = () => {
    if (!activeTab.url.trim()) return
    const { response: _r, output: _o, error: _e, ...base } = activeTab
    const snap: SavedApiRequest = {
      ...base,
      id: `bm-${Date.now()}`,
      name: activeTab.name.trim() || `${activeTab.method} ${activeTab.url.replace(/^https?:\/\//, '').slice(0, 28)}`,
      updatedAt: Date.now()
    }
    setBookmarks((prev) => [snap, ...prev.filter((b) => b.name !== snap.name)].slice(0, 80))
    setSidebarTab('bookmarks')
    setSidebarOpen(true)
    tool.onToast(`已收藏「${snap.name}」`, 'success')
  }

  const writeEnvVariable = (varName: string, value: string) => {
    const key = varName.trim()
    if (!key) return
    setEnvs((prev) =>
      prev.map((env) => {
        if (env.id !== activeEnv.id) return env
        const exists = env.rows.some((r) => r.key.trim() === key)
        return {
          ...env,
          rows: exists
            ? env.rows.map((r) => (r.key.trim() === key ? { ...r, value, enabled: true } : r))
            : [...env.rows, newKvRow(key, value)]
        }
      })
    )
    tool.onToast(`已写入环境变量 {{${key}}}（${activeEnv.name}）`, 'success')
  }

  const { lang: responseLang, contentType: responseCt } = useMemo(
    () => (activeTab.response ? detectResponseKind(activeTab.response.headers, activeTab.output) : { lang: 'plaintext', contentType: '' }),
    [activeTab.response, activeTab.output]
  )

  const parsedResponseJson = useMemo(() => {
    if (responseLang !== 'json' || !activeTab.output.trim()) return null
    try {
      return JSON.parse(activeTab.output) as unknown
    } catch {
      return null
    }
  }, [responseLang, activeTab.output])

  const suggestedVars = useMemo(() => suggestExtractablePaths(parsedResponseJson), [parsedResponseJson])

  const jsonQuickPaths = useMemo(() => {
    const out: string[] = ['$']
    if (parsedResponseJson && typeof parsedResponseJson === 'object' && !Array.isArray(parsedResponseJson)) {
      const entries = Object.entries(parsedResponseJson as Record<string, unknown>)
      for (const [k, v] of entries) {
        if (out.length >= 6) break
        out.push(k)
        if (k === 'data' && v && typeof v === 'object' && !Array.isArray(v)) {
          for (const subKey of Object.keys(v as Record<string, unknown>)) {
            if (out.length >= 6) break
            out.push(`data.${subKey}`)
          }
        }
      }
    }
    return out
  }, [parsedResponseJson])

  const jsonSubtreePreview = useMemo(
    () => (parsedResponseJson !== null ? extractJsonSubtree(parsedResponseJson, jsonHandoffPath) : null),
    [parsedResponseJson, jsonHandoffPath]
  )

  const jsonWorkbenchRecord = useMemo(
    () => tool.plugins.find((p) => p.manifest.id === 'builtin.json-workbench'),
    [tool.plugins]
  )

  useEffect(() => {
    setJsonHandoffOpen(false)
    setJsonHandoffPath('$')
  }, [activeTab.id])

  const handleOpenInJsonWorkbench = useCallback(async () => {
    if (!activeTab.response || !jsonSubtreePreview || !jsonSubtreePreview.ok || openingJsonWorkbench) return
    if (!tool.onOpenPluginWithHandoff) {
      tool.onToast('当前宿主暂不支持跨插件传递', 'error')
      return
    }
    setOpeningJsonWorkbench(true)
    try {
      if (jsonWorkbenchRecord && !jsonWorkbenchRecord.enabled) {
        if (!tool.onTogglePluginEnabled) {
          tool.onToast('JSON 工具已停用，请先在插件中心启用', 'error')
          return
        }
        await tool.onTogglePluginEnabled('builtin.json-workbench', true)
      }
      const pathSuffix = jsonSubtreePreview.normalizedPath === '$' ? '' : ` · ${jsonSubtreePreview.normalizedPath}`
      const baseLabel = activeTab.name?.trim() || 'API 响应'
      const opened = await tool.onOpenPluginWithHandoff('builtin.json-workbench', {
        id: `api-json-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        kind: 'json-response-snippet',
        sourcePluginId: tool.pluginId,
        title: `${activeTab.method} ${baseLabel}${pathSuffix}`,
        jsonText: jsonSubtreePreview.serialized,
        sourcePath: jsonSubtreePreview.normalizedPath,
        createdAt: Date.now()
      })
      if (opened) {
        setJsonHandoffOpen(false)
        tool.onToast(`已在 JSON 工具新标签打开 ${jsonSubtreePreview.normalizedPath}`, 'success')
      }
    } finally {
      setOpeningJsonWorkbench(false)
    }
  }, [activeTab.method, activeTab.name, activeTab.response, jsonSubtreePreview, jsonWorkbenchRecord, openingJsonWorkbench, tool])

  const prettyOutput = useMemo(() => {
    if (!activeTab.output) return ''
    if (parsedResponseJson !== null) return JSON.stringify(parsedResponseJson, null, 2)
    return activeTab.output
  }, [activeTab.output, parsedResponseJson])

  const filteredPrettyOutput = useMemo(() => {
    const q = resSearch.trim().toLowerCase()
    if (!q || !prettyOutput) return prettyOutput
    return prettyOutput
      .split('\n')
      .filter((line) => line.toLowerCase().includes(q))
      .join('\n')
  }, [prettyOutput, resSearch])

  const responseCookies = useMemo(
    () => (activeTab.response ? parseSetCookieHeaders(activeTab.response.headers) : []),
    [activeTab.response]
  )

  const redirectLocation = useMemo(() => {
    if (!activeTab.response || activeTab.response.status < 300 || activeTab.response.status >= 400) return null
    return activeTab.response.headers.find(([k]) => k.toLowerCase() === 'location')?.[1] ?? null
  }, [activeTab.response])

  const filteredResponseHeaders = useMemo(() => {
    if (!activeTab.response) return []
    const q = headerFilter.trim().toLowerCase()
    return q
      ? activeTab.response.headers.filter(([k, v]) => k.toLowerCase().includes(q) || v.toLowerCase().includes(q))
      : activeTab.response.headers
  }, [activeTab.response, headerFilter])

  const responseHeadersText = useMemo(
    () => activeTab.response?.headers.map(([k, v]) => `${k}: ${v}`).join('\n') ?? '',
    [activeTab.response]
  )

  const bodyJsonError = useMemo(() => {
    if (!allowsBody || activeTab.bodyKind !== 'json' || !activeTab.body.trim()) return ''
    try {
      JSON.parse(activeTab.body)
      return ''
    } catch (err) {
      return err instanceof Error ? err.message : 'JSON 语法有误'
    }
  }, [allowsBody, activeTab.bodyKind, activeTab.body])

  const filteredSidebarItems = useMemo(() => {
    const list = sidebarTab === 'bookmarks' ? bookmarks : history
    const q = sidebarQuery.trim().toLowerCase()
    if (!q) return list
    return list.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.url.toLowerCase().includes(q) ||
        item.method.toLowerCase().includes(q)
    )
  }, [sidebarTab, bookmarks, history, sidebarQuery])

  const copyCodeSnippet = (kind: 'curl' | 'fetch') => {
    try {
      const { draft, envText } = buildRequestDraft(activeTab)
      const resolved = resolveWorkbenchRequest(draft, envText)
      const snippet = kind === 'curl' ? buildCurlCommand(resolved) : buildFetchSnippet(resolved)
      void copyTextToClipboard(snippet).then((ok) =>
        tool.onToast(
          ok ? `已复制 ${kind === 'curl' ? 'cURL 命令' : 'fetch() 代码'}` : '复制失败',
          ok ? 'success' : 'error'
        )
      )
    } catch (err) {
      patchTab({ error: formatWorkbenchError(err, '生成代码失败') })
    }
  }

  const saveApiDoc = () => {
    try {
      const { draft } = buildRequestDraft(activeTab)
      const doc = [
        `# ${activeTab.name || `${activeTab.method} 接口文档`}`,
        '',
        `- **方法**：\`${activeTab.method}\``,
        `- **地址**：\`${activeTab.url}\``,
        draft.query ? `- **查询参数**：\n\`\`\`\n${draft.query}\n\`\`\`` : '',
        draft.headers ? `- **请求头**：\n\`\`\`\n${draft.headers}\n\`\`\`` : '',
        draft.body ? `## 请求体\n\n\`\`\`${activeTab.bodyKind === 'json' || activeTab.bodyKind === 'graphql' ? 'json' : 'text'}\n${draft.body}\n\`\`\`` : '',
        activeTab.response
          ? `## 响应（HTTP ${activeTab.response.status} · ${activeTab.response.elapsedMs} ms）\n\n\`\`\`${responseLang}\n${prettyOutput}\n\`\`\``
          : ''
      ]
        .filter(Boolean)
        .join('\n\n')
      tool.onCreateNoteWithText(activeTab.name || `${activeTab.method} 接口文档`, doc)
    } catch (err) {
      patchTab({ error: formatWorkbenchError(err, '生成接口文档失败') })
    }
  }

  const activeParamsCount = activeTab.params.filter((r) => r.enabled && r.key.trim()).length
  const activeHeadersCount = activeTab.headers.filter((r) => r.enabled && r.key.trim()).length
  const activeEnvCount = (activeEnv?.rows ?? []).filter((r) => r.enabled && r.key.trim()).length

  const requestPane = (
    <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
      <div className="h-9 shrink-0 px-2.5 border-b border-separator/70 bg-list/40 dark:bg-sidebar/40 flex items-center justify-between gap-1.5 overflow-x-auto mv-thin-scroll">
        <div className="flex items-center gap-0.5">
          {(
            [
              { key: 'params', label: 'Params', count: activeParamsCount },
              { key: 'auth', label: 'Auth', count: activeTab.authKind !== 'none' ? 1 : 0 },
              { key: 'headers', label: 'Headers', count: activeHeadersCount },
              {
                key: 'body',
                label: 'Body',
                count: allowsBody && activeTab.bodyKind !== 'none' && (activeTab.body.trim() || activeTab.formRows.length) ? 1 : 0
              },
              { key: 'env', label: '环境变量', count: activeEnvCount }
            ] as const
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={reqTab === item.key}
              onClick={() => setReqTab(item.key)}
              className={`px-2.5 h-7 shrink-0 whitespace-nowrap rounded-md text-caption font-medium inline-flex items-center gap-1 transition-colors duration-[var(--mv-dur-fast)] ${
                reqTab === item.key
                  ? 'bg-window text-primary shadow-card'
                  : 'text-secondary hover:text-primary hover:bg-subtle-hover/60'
              }`}
            >
              <span>{item.label}</span>
              {item.count > 0 && (
                <span className="px-1 rounded-full bg-accent-soft text-accent text-caption tabular-nums">
                  {item.count}
                </span>
              )}
            </button>
          ))}
        </div>

        {reqTab === 'body' && allowsBody && activeTab.bodyKind === 'json' && (
          <div className="flex items-center gap-1 shrink-0">
            {bodyJsonError && (
              <span className="text-caption text-danger truncate max-w-[140px]" title={bodyJsonError}>
                JSON 语法错误
              </span>
            )}
            <Button
              size="xs"
              variant="plain"
              disabled={!activeTab.body.trim()}
              onClick={() => {
                try {
                  patchTab({ body: JSON.stringify(JSON.parse(activeTab.body), null, 2), error: '' })
                } catch {
                  patchTab({ error: '请求体不是有效 JSON' })
                }
              }}
            >
              格式化
            </Button>
            <Button
              size="xs"
              variant="plain"
              disabled={!activeTab.body.trim()}
              onClick={() => {
                try {
                  patchTab({ body: JSON.stringify(JSON.parse(activeTab.body)), error: '' })
                } catch {
                  patchTab({ error: '请求体不是有效 JSON' })
                }
              }}
            >
              压缩
            </Button>
          </div>
        )}
      </div>

      {reqTab === 'params' && (
        <KvEditor
          key={`params-${activeTab.id}`}
          rows={activeTab.params}
          onChange={(next) => patchTab({ params: next })}
          keyPlaceholder="参数名（如 page）"
          valuePlaceholder="参数值（支持 {{var}}）"
          separator="="
        />
      )}

      {reqTab === 'headers' && (
        <KvEditor
          key={`headers-${activeTab.id}`}
          rows={activeTab.headers}
          onChange={(next) => patchTab({ headers: next })}
          keyPlaceholder="请求头（如 Authorization）"
          valuePlaceholder="值（支持 {{token}}）"
          separator=":"
          presets={HEADER_PRESETS}
        />
      )}

      {reqTab === 'auth' && (
        <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3.5 space-y-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-caption text-secondary w-16 shrink-0 whitespace-nowrap">认证方式</span>
            <div className="max-w-full overflow-x-auto mv-thin-scroll">
              <SegmentedControl<AuthKind>
                size="sm"
                value={activeTab.authKind}
                onChange={(v) => patchTab({ authKind: v })}
                options={[
                  { value: 'none', label: '无认证' },
                  { value: 'bearer', label: 'Bearer Token' },
                  { value: 'basic', label: 'Basic Auth' },
                  { value: 'apikey', label: 'API Key' }
                ]}
              />
            </div>
          </div>
          {activeTab.authKind === 'bearer' && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-caption text-secondary">Bearer Token</label>
                <Button size="xs" variant="plain" onClick={() => patchTab({ authToken: '{{token}}' })}>
                  使用 {'{{token}}'} 变量
                </Button>
              </div>
              <TextField
                value={activeTab.authToken}
                onChange={(e) => patchTab({ authToken: e.target.value })}
                placeholder="eyJhbGciOi... 或 {{token}}"
              />
            </div>
          )}
          {activeTab.authKind === 'basic' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <TextField label="用户名" value={activeTab.authUser} onChange={(e) => patchTab({ authUser: e.target.value })} placeholder="username" />
              <TextField label="密码" type="password" value={activeTab.authPass} onChange={(e) => patchTab({ authPass: e.target.value })} placeholder="password" />
            </div>
          )}
          {activeTab.authKind === 'apikey' && (
            <div className="space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <TextField label="字段名" value={activeTab.authKeyName} onChange={(e) => patchTab({ authKeyName: e.target.value })} placeholder="X-API-Key" />
                <Select label="传递位置" value={activeTab.authKeyIn} onChange={(e) => patchTab({ authKeyIn: e.target.value as 'header' | 'query' })}>
                  <option value="header">请求头 (Header)</option>
                  <option value="query">查询参数 (Query)</option>
                </Select>
              </div>
              <TextField label="API Key 值" value={activeTab.authToken} onChange={(e) => patchTab({ authToken: e.target.value })} placeholder="{{apiKey}}" />
            </div>
          )}
          {activeTab.authKind === 'none' && (
            <p className="text-caption text-tertiary">当前未配置自动鉴权，可在上方选择 Bearer / Basic / API Key，或在 Headers 手动填写。</p>
          )}
        </div>
      )}

      {reqTab === 'body' && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="shrink-0 px-3 py-1.5 border-b border-separator/60 bg-window flex items-center justify-between gap-2 flex-wrap">
            <div className="max-w-full overflow-x-auto mv-thin-scroll">
              <SegmentedControl<BodyKind>
                size="sm"
                value={allowsBody ? activeTab.bodyKind : 'none'}
                onChange={(v) => patchTab({ bodyKind: v })}
                options={[
                  { value: 'none', label: '无' },
                  { value: 'json', label: 'JSON' },
                  { value: 'form', label: 'Form' },
                  { value: 'graphql', label: 'GraphQL' },
                  { value: 'raw', label: 'Raw' }
                ]}
              />
            </div>
            {!allowsBody && <span className="text-caption text-tertiary">{activeTab.method} 请求不发送 Body</span>}
          </div>
          {!allowsBody || activeTab.bodyKind === 'none' ? (
            <div className="flex-1 flex items-center justify-center text-caption text-tertiary">
              {allowsBody ? '切换到 JSON / Form / GraphQL / Raw 填写请求体' : `${activeTab.method} 请求请使用 Params 传参`}
            </div>
          ) : activeTab.bodyKind === 'form' ? (
            <KvEditor
              key={`form:${activeTab.id}`}
              rows={activeTab.formRows}
              onChange={(next) => patchTab({ formRows: next })}
              keyPlaceholder="表单字段"
              valuePlaceholder="表单值"
              separator="="
            />
          ) : activeTab.bodyKind === 'graphql' ? (
            <SplitPane
              storageKey="mv:split:api:gql"
              direction="vertical"
              defaultRatio={65}
              first={
                <textarea
                  className={workbenchFlushEditorClass}
                  value={activeTab.body}
                  onChange={(e) => patchTab({ body: e.target.value })}
                  placeholder={'query ($id: ID!) {\n  user(id: $id) { id name }\n}'}
                  spellCheck={false}
                />
              }
              second={
                <div className="flex-1 min-h-0 flex flex-col">
                  <div className="px-3 py-1 text-caption text-tertiary border-b border-separator/50 bg-list/30">
                    GraphQL Variables (JSON)
                  </div>
                  <textarea
                    className={workbenchFlushEditorClass}
                    value={activeTab.graphqlVars ?? ''}
                    onChange={(e) => patchTab({ graphqlVars: e.target.value })}
                    placeholder={'{\n  "id": "1001"\n}'}
                    spellCheck={false}
                  />
                </div>
              }
            />
          ) : (
            <textarea
              className={workbenchFlushEditorClass}
              value={activeTab.body}
              onChange={(e) => patchTab({ body: e.target.value })}
              placeholder={activeTab.bodyKind === 'json' ? '{\n  "key": "value"\n}' : '输入原始请求正文…'}
              spellCheck={false}
            />
          )}
        </div>
      )}

      {reqTab === 'env' && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="shrink-0 px-3 py-1.5 border-b border-separator/60 bg-list/30 flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5">
              <span className="text-caption text-secondary">环境管理：</span>
              <input
                type="text"
                value={newEnvName}
                onChange={(e) => setNewEnvName(e.target.value)}
                placeholder="新建环境名…"
                className="w-28 h-6 px-2 rounded-md border border-separator bg-window text-caption text-primary focus:outline-none focus:border-accent"
              />
              <Button
                size="xs"
                variant="secondary"
                disabled={!newEnvName.trim()}
                onClick={() => {
                  const created: EnvProfile = {
                    id: `env-${Date.now()}`,
                    name: newEnvName.trim(),
                    rows: [newKvRow('baseUrl', 'http://127.0.0.1:8080')]
                  }
                  setEnvs((prev) => [...prev, created])
                  setActiveEnvId(created.id)
                  setNewEnvName('')
                  tool.onToast(`已创建环境「${created.name}」`, 'success')
                }}
              >
                新建
              </Button>
            </div>
            {envs.length > 1 && (
              <Button
                size="xs"
                variant="plain"
                onClick={() => {
                  const next = envs.filter((e) => e.id !== activeEnv.id)
                  setEnvs(next)
                  setActiveEnvId(next[0].id)
                  tool.onToast(`已删除环境「${activeEnv.name}」`, 'info')
                }}
              >
                删除当前环境
              </Button>
            )}
          </div>
          <KvEditor
            key={`env:${activeEnv?.id ?? 'none'}`}
            rows={activeEnv?.rows ?? []}
            onChange={(nextRows) =>
              setEnvs((prev) => prev.map((env) => (env.id === activeEnv.id ? { ...env, rows: nextRows } : env)))
            }
            keyPlaceholder="变量名（如 baseUrl / token）"
            valuePlaceholder="变量值"
            separator="="
          />
        </div>
      )}
    </div>
  )

  const responsePane = (
    <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
      <PaneHeader
        title="响应"
        badge={
          activeTab.response ? (
            <div className="flex items-center gap-1.5 font-normal">
              <span className={`shrink-0 whitespace-nowrap px-1.5 py-0.5 rounded-md text-caption font-semibold tabular-nums ${statusBadgeClass(activeTab.response.status)}`}>
                {activeTab.response.status} {activeTab.response.statusText}
              </span>
              <span className="shrink-0 whitespace-nowrap text-caption text-tertiary tabular-nums">{activeTab.response.elapsedMs} ms</span>
              <span className="shrink-0 whitespace-nowrap text-caption text-tertiary tabular-nums">{formatByteCount(activeTab.response.bytes)}</span>
            </div>
          ) : requestState === 'sending' ? (
            <span className="shrink-0 whitespace-nowrap text-caption text-accent font-normal">请求中…</span>
          ) : null
        }
        actions={
          <div className="flex items-center gap-1">
            {redirectLocation && (
              <Button
                size="xs"
                variant="secondary"
                icon={<CornerDownRight className="w-3 h-3" strokeWidth={2} />}
                onClick={() => {
                  try {
                    const nextUrl = new URL(redirectLocation, resolvedUrlPreview.full).href
                    patchTab({ url: nextUrl })
                    void send(nextUrl)
                  } catch {
                    patchTab({ error: `无效的跳转地址：${redirectLocation}` })
                  }
                }}
              >
                跟随跳转
              </Button>
            )}
            {resTab === 'pretty' && (
              <IconButton size="xs" active={resWrap} label="切换自动换行" onClick={() => setResWrap((v) => !v)}>
                <WrapText className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
            )}
          </div>
        }
      />

      <div className="shrink-0 px-3 py-1 border-b border-separator/60 bg-list/25 flex items-center justify-between gap-2 overflow-x-auto mv-thin-scroll">
        <SegmentedControl<ResTab>
          size="sm"
          value={resTab === 'cookies' && responseCookies.length === 0 ? 'pretty' : resTab}
          onChange={setResTab}
          options={[
            { value: 'pretty', label: '美化' },
            { value: 'raw', label: '原始' },
            { value: 'preview', label: '预览' },
            { value: 'headers', label: `头(${activeTab.response?.headers.length ?? 0})` },
            ...(responseCookies.length > 0 ? [{ value: 'cookies' as const, label: `Cookie(${responseCookies.length})` }] : [])
          ]}
        />
        {activeTab.response && parsedResponseJson !== null && (
          <Button
            size="xs"
            variant={jsonHandoffOpen ? 'primary' : 'secondary'}
            icon={<Braces className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => setJsonHandoffOpen((v) => !v)}
          >
            在 JSON 工具中查看…
          </Button>
        )}
      </div>

      {jsonHandoffOpen && activeTab.response && parsedResponseJson !== null && (
        <div className="shrink-0 px-3 py-2 border-b border-accent/30 bg-accent-soft/40 space-y-2 text-caption">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-primary">选择要传给 JSON 工具的响应节点</span>
            <span className="text-tertiary">仅传输所选响应 JSON，不发送请求头、鉴权凭据或环境变量</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {jsonQuickPaths.map((p) => {
              const active = (jsonHandoffPath.trim() || '$') === p
              return (
                <Button
                  key={p}
                  size="xs"
                  variant={active ? 'primary' : 'secondary'}
                  onClick={() => setJsonHandoffPath(p)}
                >
                  {p}
                </Button>
              )
            })}
            <input
              type="text"
              value={jsonHandoffPath}
              onChange={(e) => setJsonHandoffPath(e.target.value)}
              placeholder="输入路径，如 $ 或 data.order"
              className="flex-1 min-w-[140px] h-7 px-2 rounded-md border border-separator bg-window font-mono text-caption text-primary focus:outline-none focus:border-accent"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              {jsonSubtreePreview && jsonSubtreePreview.ok ? (
                <span className="text-secondary">
                  路径 <code className="font-mono text-primary">{jsonSubtreePreview.normalizedPath}</code> · 类型{' '}
                  <strong className="text-primary">{jsonSubtreePreview.valueType}</strong> · 预计大小{' '}
                  <strong className="text-primary">{formatByteSizeLabel(jsonSubtreePreview.byteSize)}</strong>
                </span>
              ) : (
                <span className="text-danger">{jsonSubtreePreview?.error || '请输入有效 JSON 路径'}</span>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button size="xs" variant="secondary" onClick={() => setJsonHandoffOpen(false)}>
                取消
              </Button>
              <Button
                size="xs"
                variant="primary"
                disabled={!jsonSubtreePreview?.ok || openingJsonWorkbench}
                icon={<Braces className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => void handleOpenInJsonWorkbench()}
              >
                {openingJsonWorkbench
                  ? '打开中…'
                  : jsonWorkbenchRecord && !jsonWorkbenchRecord.enabled
                    ? '启用并在 JSON 工具中打开'
                    : '在 JSON 工具的新标签中打开'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* 1-Click Extract JSON Field → Environment Variable Strip (Apifox / Postman killer workflow) */}
      {parsedResponseJson !== null && resTab === 'pretty' && (
        <div className="shrink-0 px-3 py-1.5 border-b border-separator/60 bg-list/30 flex items-center gap-1.5 flex-wrap text-caption">
          <Wand2 className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
          <span className="text-secondary shrink-0">提取到环境:</span>
          {suggestedVars.slice(0, 4).map((item) => (
            <Button
              key={item.path}
              variant="plain"
              size="xs"
              title={`提取 ${item.path} = ${item.preview} 写入 {{${item.varName}}}`}
              onClick={() => writeEnvVariable(item.varName, item.preview)}
              className="px-1.5 py-0.5 rounded-md bg-accent-soft/70 text-accent hover:bg-accent-soft font-mono"
            >
              {item.path} → {'{{' + item.varName + '}}'}
            </Button>
          ))}
          <div className="flex flex-wrap items-center gap-1 ml-auto">
            <input
              type="text"
              value={extractPath}
              onChange={(e) => setExtractPath(e.target.value)}
              placeholder="路径如 data.token"
              className="w-28 h-6 px-1.5 rounded-md border border-separator bg-window font-mono text-caption text-primary focus:outline-none focus:border-accent"
            />
            <input
              type="text"
              value={extractVarName}
              onChange={(e) => setExtractVarName(e.target.value)}
              placeholder="变量名"
              className="w-20 h-6 px-1.5 rounded-md border border-separator bg-window font-mono text-caption text-primary focus:outline-none focus:border-accent"
            />
            <Button
              size="xs"
              variant="secondary"
              disabled={!extractPath.trim()}
              onClick={() => {
                const val = readJsonPathValue(parsedResponseJson, extractPath)
                if (val === undefined) {
                  tool.onToast(`未在响应中找到路径「${extractPath}」`, 'error')
                  return
                }
                const str = typeof val === 'object' ? JSON.stringify(val) : String(val)
                const varKey = extractVarName.trim() || extractPath.split('.').pop() || 'extracted'
                writeEnvVariable(varKey, str)
              }}
            >
              写入
            </Button>
          </div>
        </div>
      )}

      {(resTab === 'pretty' || (resTab === 'cookies' && responseCookies.length === 0)) && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {busy ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 text-secondary">
              <div className="w-6 h-6 rounded-full border-2 border-accent border-t-transparent animate-spin" />
              <div className="text-footnote font-medium text-primary">
                {requestState === 'cancelling' ? '正在取消请求…' : '正在请求接口，请稍候…'}
              </div>
              <Button size="xs" variant="secondary" disabled={requestState === 'cancelling'} onClick={() => void cancel()}>
                取消请求
              </Button>
            </div>
          ) : (
            <>
              {activeTab.output && (
                <div className="shrink-0 px-2.5 py-1 border-b border-separator/60 bg-window flex items-center gap-2">
                  <Search className="w-3.5 h-3.5 text-tertiary shrink-0" strokeWidth={1.75} />
                  <input
                    ref={resSearchInputRef}
                    type="text"
                    value={resSearch}
                    onChange={(e) => setResSearch(e.target.value)}
                    placeholder={`筛选响应内容行…（${MOD_LABEL}F）`}
                    className="flex-1 min-w-0 bg-transparent text-caption text-primary placeholder:text-tertiary focus:outline-none"
                  />
                  {resSearch && (
                    <Button size="xs" variant="plain" onClick={() => setResSearch('')}>
                      清除
                    </Button>
                  )}
                </div>
              )}
              <CodeBlockViewer
                code={filteredPrettyOutput}
                language={responseLang}
                wrap={resWrap}
                emptyText={
                  resSearch.trim() && prettyOutput
                    ? '未找到匹配的响应行'
                    : activeTab.response
                      ? '该响应无正文内容'
                      : `填写地址并按 ${MOD_ENTER_LABEL} 发送请求（支持直接粘贴 cURL）`
                }
              />
            </>
          )}
        </div>
      )}

      {resTab === 'raw' && (
        <textarea
          readOnly
          className={workbenchFlushEditorClass}
          value={activeTab.output}
          placeholder="原始响应正文…"
          spellCheck={false}
        />
      )}

      {resTab === 'preview' && (
        <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
          {responseCt.includes('html') || activeTab.output.trim().startsWith('<') ? (
            <iframe
              title="HTML 响应预览"
              sandbox=""
              srcDoc={activeTab.output}
              className="flex-1 w-full h-full border-0 bg-white text-black"
            />
          ) : (
            <div className="flex-1 flex items-center justify-center text-caption text-tertiary p-6 text-center">
              HTML / XML / SVG 响应可在此安全沙箱预览；JSON 响应请使用「美化」视图。
            </div>
          )}
        </div>
      )}

      {resTab === 'headers' && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="shrink-0 p-2 border-b border-separator/60">
            <SearchField value={headerFilter} onValueChange={setHeaderFilter} placeholder="筛选响应头名称或值…" />
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll divide-y divide-separator/50">
            {filteredResponseHeaders.length === 0 ? (
              <p className="p-6 text-center text-caption text-tertiary">暂无匹配的响应头</p>
            ) : (
              filteredResponseHeaders.map(([k, v], idx) => (
                <div key={`${k}-${idx}`} className="relative px-3 py-1.5 flex items-start gap-2.5 text-caption hover:bg-subtle-hover/50 group">
                  <span className="w-32 sm:w-40 shrink-0 font-mono font-medium text-secondary break-all">{k}</span>
                  <span className="flex-1 min-w-0 font-mono text-primary break-all select-text pr-7">{v}</span>
                  <IconButton
                    size="xs"
                    label="复制"
                    data-custom-bg-solid="true"
                    className="pointer-events-none group-hover:pointer-events-auto group-focus-within:pointer-events-auto absolute top-1 right-2 bg-elevated opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
                    onClick={() =>
                      void copyTextToClipboard(`${k}: ${v}`).then((ok) =>
                        tool.onToast(ok ? '已复制响应头' : '复制失败', ok ? 'success' : 'error')
                      )
                    }
                  >
                    <Copy className="w-3 h-3" strokeWidth={1.75} />
                  </IconButton>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {resTab === 'cookies' && (
        <div className="flex-1 min-h-0 overflow-auto mv-thin-scroll p-3">
          {responseCookies.length === 0 ? (
            <div className="py-12 text-center text-caption text-tertiary flex flex-col items-center gap-2">
              <Cookie className="w-6 h-6 opacity-40" strokeWidth={1.75} />
              <span>该响应未返回 Set-Cookie</span>
            </div>
          ) : (
            <table className="w-full border-collapse text-caption font-mono">
              <thead>
                <tr className="border-b border-separator text-left text-secondary">
                  <th className="py-1.5 px-2">Name</th>
                  <th className="py-1.5 px-2">Value</th>
                  <th className="py-1.5 px-2">Attributes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-separator/50">
                {responseCookies.map((c, idx) => (
                  <tr key={idx} className="hover:bg-subtle-hover/50">
                    <td className="py-1.5 px-2 text-accent font-medium">{c.name}</td>
                    <td className="py-1.5 px-2 text-primary break-all select-text">{c.value}</td>
                    <td className="py-1.5 px-2 text-tertiary break-all">{c.attrs || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  )

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="API 接口调试"
      subtitle="多标签请求联调、环境变量提取与 cURL 互转"
      icon={<Globe className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      onPrimary={() => {
        if (!busy && activeTab.url.trim()) void send()
      }}
      onFind={() => {
        setResTab('pretty')
        requestAnimationFrame(() => resSearchInputRef.current?.focus())
      }}
      headerActions={
        <div className="flex items-center gap-1">
          <IconButton
            size="sm"
            active={sidebarOpen}
            label={sidebarOpen ? '收起收藏与历史侧栏' : '展开收藏与历史侧栏'}
            onClick={() => setSidebarOpen((v) => !v)}
          >
            <PanelLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          <IconButton
            size="sm"
            label={splitDir === 'horizontal' ? '切换为上下分栏' : '切换为左右分栏'}
            onClick={() => setSplitDir((d) => (d === 'horizontal' ? 'vertical' : 'horizontal'))}
          >
            {splitDir === 'horizontal' ? (
              <Rows2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            ) : (
              <Columns2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            )}
          </IconButton>
        </div>
      }
      toolbar={
        <div className="w-full space-y-2">
          {/* Multi-tab strip */}
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex-1 min-w-0 flex items-center gap-1">
              <div
                role="tablist"
                aria-label="请求页签"
                onWheel={(e) => {
                  if (e.currentTarget.scrollWidth <= e.currentTarget.clientWidth) return
                  if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                    e.currentTarget.scrollLeft += e.deltaY
                  }
                }}
                className="min-w-0 flex items-center gap-1 overflow-x-auto mv-thin-scroll py-0.5"
              >
                {tabs.map((t) => {
                  const isCurrent = t.id === activeTab.id
                  const isRenaming = renamingTabId === t.id
                  return (
                    <div
                      key={t.id}
                      role="tab"
                      aria-selected={isCurrent}
                      onClick={() => setActiveTabId(t.id)}
                      onAuxClick={(e) => {
                        if (e.button === 1) {
                          e.preventDefault()
                          closeTab(t.id)
                        }
                      }}
                      onDoubleClick={() => {
                        setRenamingTabId(t.id)
                        setRenameTabText(t.name)
                      }}
                      title="双击重命名，中键关闭标签"
                      className={`h-7 px-2 rounded-md border text-caption inline-flex items-center gap-1.5 cursor-pointer shrink-0 max-w-[180px] transition-colors duration-[var(--mv-dur-fast)] ${
                        isCurrent
                          ? 'border-accent/40 bg-window text-primary shadow-card font-medium'
                          : 'border-transparent bg-subtle/60 text-secondary hover:text-primary hover:bg-subtle-hover/60'
                      }`}
                    >
                      <span className={`px-1 rounded-sm font-mono text-caption font-semibold ${methodBadgeClass(t.method)}`}>
                        {t.method}
                      </span>
                      {isRenaming ? (
                        <input
                          type="text"
                          autoFocus
                          value={renameTabText}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setRenameTabText(e.target.value)}
                          onBlur={() => {
                            const clean = renameTabText.trim()
                            if (clean) setTabs((prev) => prev.map((x) => (x.id === t.id ? { ...x, name: clean } : x)))
                            setRenamingTabId(null)
                          }}
                          onKeyDown={(e) => {
                            if (e.nativeEvent.isComposing || e.keyCode === 229) return
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              const clean = renameTabText.trim()
                              if (clean) setTabs((prev) => prev.map((x) => (x.id === t.id ? { ...x, name: clean } : x)))
                              setRenamingTabId(null)
                            } else if (e.key === 'Escape') {
                              e.preventDefault()
                              e.stopPropagation()
                              setRenamingTabId(null)
                            }
                          }}
                          className="w-24 bg-subtle px-1 rounded-sm text-caption text-primary focus:outline-none"
                        />
                      ) : (
                        <span className="truncate">{t.name}</span>
                      )}
                      <IconButton
                        size="xs"
                        label="关闭请求标签"
                        onClick={(e) => {
                          e.stopPropagation()
                          closeTab(t.id)
                        }}
                      >
                        <X className="w-3 h-3" strokeWidth={2} />
                      </IconButton>
                    </div>
                  )
                })}
              </div>
              <IconButton size="xs" label="新建请求标签" className="shrink-0" onClick={addNewTab}>
                <Plus className="w-3.5 h-3.5" strokeWidth={2} />
              </IconButton>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <Button
                ref={tplBtnRef}
                size="xs"
                variant="secondary"
                icon={<Sparkles className="w-3 h-3 text-accent" strokeWidth={1.75} />}
                onClick={() => setTplMenuOpen((v) => !v)}
              >
                <span>快速示例</span>
                <ChevronDown className="w-3 h-3 opacity-70" strokeWidth={1.75} />
              </Button>
              <PortalMenu
                open={tplMenuOpen}
                anchorEl={tplBtnRef.current}
                align="right"
                widthClass="w-52"
                onClose={() => setTplMenuOpen(false)}
              >
                {REQUEST_TEMPLATES.map((tpl) => (
                  <MenuItem
                    key={tpl.label}
                    label={tpl.label}
                    onSelect={() => {
                      patchTab({
                        name: tpl.label.slice(0, 14),
                        method: tpl.method,
                        url: tpl.url,
                        bodyKind: tpl.bodyKind,
                        body: tpl.body,
                        params: tpl.params ? tpl.params.map(([k, v]) => newKvRow(k, v)) : [],
                        error: ''
                      })
                      setReqTab(tpl.bodyKind !== 'none' ? 'body' : 'params')
                    }}
                  />
                ))}
              </PortalMenu>

              <Button
                ref={curlBtnRef}
                size="xs"
                data-guide-target="api-collections"
                variant="secondary"
                icon={<Terminal className="w-3 h-3" strokeWidth={1.75} />}
                onClick={() => setCurlMenuOpen((v) => !v)}
              >
                <span>cURL / 集合</span>
                <ChevronDown className="w-3 h-3 opacity-70" strokeWidth={1.75} />
              </Button>
              <PortalMenu
                open={curlMenuOpen}
                anchorEl={curlBtnRef.current}
                align="right"
                widthClass="w-52"
                onClose={() => setCurlMenuOpen(false)}
              >
                <MenuItem
                  label="从剪贴板导入 cURL"
                  onSelect={() =>
                    void readTextFromClipboard()
                      .then((txt) => {
                        if (!applyCurlText(txt)) tool.onToast('剪贴板未检测到 curl 命令', 'info')
                      })
                      .catch(() => tool.onToast('读取剪贴板失败', 'error'))
                  }
                />
                <MenuItem label="复制为 cURL 命令" onSelect={() => copyCodeSnippet('curl')} />
                <MenuItem label="复制为 fetch() 代码" onSelect={() => copyCodeSnippet('fetch')} />
                <MenuSeparator />
                <MenuItem
                  icon={<FileUp className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label="导入接口收藏集 (JSON)…"
                  onSelect={() => importColRef.current?.click()}
                />
                <MenuItem
                  icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label="导出全部收藏接口 (JSON)"
                  onSelect={() =>
                    downloadLocalFile(
                      new Blob([JSON.stringify(bookmarks, null, 2)], { type: 'application/json' }),
                      'markvault-api-collection.json'
                    )
                  }
                />
              </PortalMenu>
            </div>
          </div>

          {/* Unified Postman/Apifox URL Capsule Bar */}
          <div className="w-full flex flex-wrap items-center gap-2 min-w-0">
            <div className="flex-1 min-w-[240px] flex items-center rounded-lg border border-separator-strong bg-window shadow-xs focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/15 transition-colors duration-[var(--mv-dur-fast)] overflow-hidden">
              <div className="w-[100px] shrink-0 border-r border-separator/70 bg-subtle/40">
                <Select
                  ariaLabel="请求方法"
                  value={activeTab.method}
                  onChange={(e) => patchTab({ method: e.target.value })}
                  className={`!border-0 !bg-transparent !shadow-none !rounded-none font-mono font-semibold ${
                    activeTab.method === 'GET'
                      ? '!text-success'
                      : activeTab.method === 'POST'
                        ? '!text-accent'
                        : activeTab.method === 'DELETE'
                          ? '!text-danger'
                          : activeTab.method === 'PUT' || activeTab.method === 'PATCH'
                            ? '!text-warning'
                            : '!text-secondary'
                  }`}
                >
                  {METHODS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </Select>
              </div>
              <input
                type="text"
                className="flex-1 min-w-0 h-8 px-3 bg-transparent font-mono text-body text-primary placeholder:text-tertiary focus:outline-none select-text"
                aria-label="请求地址"
                maxLength={8192}
                placeholder="输入 URL 或粘贴 cURL"
                value={activeTab.url}
                onChange={(e) => patchTab({ url: e.target.value, error: '' })}
                onPaste={(e) => {
                  const text = e.clipboardData.getData('text')
                  if (/^(?:\$\s+)?curl(?:\.exe)?\b/i.test(text.trim())) {
                    e.preventDefault()
                    applyCurlText(text)
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                    e.preventDefault()
                    void send()
                  }
                }}
              />
            </div>
            <div className="w-32 shrink-0">
              <Select ariaLabel="当前环境" value={activeEnvId} onChange={(e) => setActiveEnvId(e.target.value)}>
                {envs.map((env) => (
                  <option key={env.id} value={env.id}>
                    {env.name}
                  </option>
                ))}
              </Select>
            </div>
            {busy ? (
              <Button
                variant="danger"
                size="sm"
                disabled={requestState === 'cancelling'}
                icon={<Square className="w-3.5 h-3.5" strokeWidth={2} />}
                onClick={() => void cancel()}
              >
                {requestState === 'cancelling' ? '取消中…' : '取消'}
              </Button>
            ) : (
              <Button
                variant="primary"
                size="sm"
                disabled={!activeTab.url.trim()}
                icon={<Play className="w-3.5 h-3.5" strokeWidth={2} />}
                onClick={() => void send()}
              >
                发送
              </Button>
            )}
            <IconButton size="sm" label="收藏当前接口" disabled={!activeTab.url.trim()} onClick={saveBookmark}>
              <Bookmark className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          </div>

          {/* Live Resolved URL Preview & Missing Variable Hint */}
          {activeTab.url.trim() && (
            <div className="flex items-center justify-between gap-2 text-caption text-tertiary font-mono px-0.5">
              <span className="truncate" title={resolvedUrlPreview.full}>
                实际请求：{resolvedUrlPreview.full}
              </span>
              <div className="flex items-center gap-1.5 shrink-0 font-sans">
                {resolvedUrlPreview.missing.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded-md bg-warning-soft text-warning">
                    未定义变量：{resolvedUrlPreview.missing.join(', ')}
                  </span>
                )}
                {resolvedUrlPreview.hasQueryInUrl && (
                  <Button size="xs" variant="plain" onClick={extractUrlQueryToParams}>
                    提取参数到表格
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      }
      statusBar={
        <>
          <span>环境：{activeEnv?.name}</span>
          <span className="opacity-40">·</span>
          <span>支持多标签并行、响应变量一键提取与粘贴 cURL</span>
        </>
      }
      actions={
        <>
          <Button
            size="sm"
            variant="secondary"
            disabled={!prettyOutput.trim()}
            icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => {
              let safePath = activeTab.url.trim()
              try {
                const u = new URL(safePath)
                safePath = `${u.origin}${u.pathname}`
              } catch {
                safePath = safePath.split('?')[0] || 'API 接口'
              }
              const resp = activeTab.response
              const statusLine = resp ? `HTTP ${resp.status} (${resp.elapsedMs}ms)` : ''
              void sendWorkbenchTextToAi({
                sourcePluginId: tool.pluginId,
                sourceLabel: `${activeTab.method} 接口响应`,
                taskPreset: 'api-analyze',
                instruction:
                  '请解读下方接口响应的数据结构或错误原因，提炼关键字段说明与排错建议（如有异常状态请指出可能原因）。',
                itemLabel: `${activeTab.method} ${safePath}`,
                text: [statusLine, prettyOutput].filter(Boolean).join('\n\n'),
                onToast: tool.onToast
              })
            }}
          >
            AI 解读
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={!prettyOutput}
            icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() =>
              downloadLocalFile(
                new Blob([prettyOutput], { type: 'text/plain;charset=utf-8' }),
                `api-response.${responseLang === 'json' ? 'json' : responseLang === 'xml' ? 'html' : 'txt'}`
              )
            }
          >
            导出响应
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={!activeTab.url.trim() || busy || !(tool.canCreateNote ?? tool.hasActiveNote)}
            onClick={saveApiDoc}
          >
            生成接口文档
          </Button>
          <TextResultActions
            compact
            text={resTab === 'headers' ? responseHeadersText : prettyOutput}
            title={resTab === 'headers' ? 'API 响应头' : `${activeTab.method} API 响应`}
            language={resTab === 'headers' ? 'text' : responseLang}
            tool={tool}
          />
        </>
      }
    >
      <input
        ref={importColRef}
        type="file"
        accept=".json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (!f) return
          void f.text().then((raw) => {
            try {
              const parsed = JSON.parse(raw) as SavedApiRequest[]
              if (!Array.isArray(parsed)) throw new Error('无效的集合 JSON')
              const valid = parsed.filter((x) => x && typeof x.url === 'string' && typeof x.method === 'string')
              setBookmarks((prev) => [...valid, ...prev].slice(0, 80))
              setSidebarTab('bookmarks')
              tool.onToast(`已导入 ${valid.length} 个收藏接口`, 'success')
            } catch {
              tool.onToast('集合 JSON 格式无效', 'error')
            }
          })
        }}
      />

      <WorkbenchErrorBanner error={activeTab.error} onDismiss={() => patchTab({ error: '' })} />

      <div className="relative flex-1 min-h-0 flex overflow-hidden">
        {sidebarOpen && (
          <aside className="mv-api-sidebar w-56 shrink-0 border-r border-separator bg-sidebar/60 flex flex-col overflow-hidden">
            <div className="p-2 border-b border-separator/70 space-y-2">
              <SegmentedControl<'bookmarks' | 'history'>
                size="sm"
                fullWidth
                value={sidebarTab}
                onChange={setSidebarTab}
                options={[
                  { value: 'history', label: `历史 (${history.length})` },
                  { value: 'bookmarks', label: `收藏 (${bookmarks.length})` }
                ]}
              />
              <SearchField controlSize="sm" value={sidebarQuery} onValueChange={setSidebarQuery} placeholder="筛选接口…" />
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-1.5 space-y-1">
              {filteredSidebarItems.length === 0 ? (
                <div className="py-8 px-3 text-center text-caption text-tertiary space-y-1">
                  {sidebarTab === 'bookmarks' ? (
                    <>
                      <Bookmark className="w-5 h-5 mx-auto opacity-45" strokeWidth={1.75} />
                      <p>点击工具栏书签图标收藏接口</p>
                    </>
                  ) : (
                    <>
                      <History className="w-5 h-5 mx-auto opacity-45" strokeWidth={1.75} />
                      <p>发送请求后自动记录</p>
                    </>
                  )}
                </div>
              ) : (
                filteredSidebarItems.map((item) => (
                  <div
                    key={item.id}
                    data-composite-row
                    onClick={() => openSavedInTab(item)}
                    className="group rounded-md px-2 py-1.5 cursor-pointer hover:bg-subtle-hover/70 transition-colors duration-[var(--mv-dur-fast)] space-y-0.5"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className={`px-1 py-[1px] rounded-sm font-mono text-caption font-semibold shrink-0 ${methodBadgeClass(item.method)}`}>
                        {item.method}
                      </span>
                      <span className="text-caption font-medium text-primary truncate flex-1">{item.name}</span>
                      <IconButton
                        size="xs"
                        label="删除"
                        className="opacity-0 group-hover:opacity-100"
                        onClick={(e) => {
                          e.stopPropagation()
                          if (sidebarTab === 'bookmarks') setBookmarks((prev) => prev.filter((b) => b.id !== item.id))
                          else setHistory((prev) => prev.filter((h) => h.id !== item.id))
                        }}
                      >
                        <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                      </IconButton>
                    </div>
                    <div className="flex items-center justify-between gap-1 text-caption text-tertiary">
                      <span className="truncate font-mono">{item.url}</span>
                      {'status' in item && (
                        <span className="shrink-0 tabular-nums">
                          {(item as HistoryApiItem).status} · {(item as HistoryApiItem).elapsedMs}ms
                        </span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            {sidebarTab === 'history' && history.length > 0 && (
              <div className="shrink-0 p-1.5 border-t border-separator/60 flex justify-end">
                <Button size="xs" variant="plain" onClick={() => setHistory([])}>
                  清空历史
                </Button>
              </div>
            )}
          </aside>
        )}

        <SplitPane
          storageKey={`mv:split:api:${splitDir}`}
          direction={splitDir}
          defaultRatio={48}
          first={requestPane}
          second={responsePane}
        />
      </div>
    </WorkbenchLayout>
  )
}
