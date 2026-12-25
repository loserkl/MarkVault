import type { ApiWorkbenchRequest } from '@shared/workbenchTypes'

export interface ApiRequestDraft {
  method: string
  url: string
  query: string
  headers: string
  body: string
}

export function parseWorkbenchFields(input: string, label: string): Array<[string, string]> {
  return input.split(/\r?\n/).flatMap((line, index) => {
    if (!line.trim()) return []
    const separator = line.search(/[:=]/)
    const name = line.slice(0, separator).trim()
    if (separator < 1 || !name) {
      const hint = label === '请求头' ? '名称: 值' : '名称 = 值'
      throw new Error(`${label}第 ${index + 1} 行请使用“${hint}”格式`)
    }
    return [[name, line.slice(separator + 1).trim()]]
  })
}

export function workbenchMethodAllowsBody(method: string): boolean {
  return method !== 'GET' && method !== 'HEAD'
}

export function resolveWorkbenchRequest(draft: ApiRequestDraft, variables: string): ApiWorkbenchRequest {
  const env = new Map(parseWorkbenchFields(variables, '环境变量'))
  const interpolate = (text: string) => text.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, name: string) => {
    const value = env.get(name)
    if (value === undefined) throw new Error(`未设置环境变量 ${name}`)
    return value
  })

  const address = interpolate(draft.url.trim())
  const url = URL.parse(address)
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) {
    throw new Error('请输入有效的 HTTP(S) 地址，通过请求头设置认证信息')
  }

  const params = new URLSearchParams()
  for (const [name, value] of parseWorkbenchFields(draft.query, '查询参数')) {
    params.append(name, interpolate(value))
  }
  // Keep the spelling of any query the user already supplied, including encoded spaces.
  if (params.size) url.search += (url.search && !url.search.endsWith('&') ? '&' : '') + params.toString()

  return {
    method: draft.method,
    url: url.href,
    headers: parseWorkbenchFields(draft.headers, '请求头').map(([name, value]) => [name, interpolate(value)]),
    body: workbenchMethodAllowsBody(draft.method) ? interpolate(draft.body) : ''
  }
}

export interface KvRow {
  id: string
  key: string
  value: string
  enabled: boolean
}

export function kvRowsToText(rows: KvRow[], separator: '=' | ':' = '='): string {
  return rows
    .filter((r) => r.enabled && r.key.trim())
    .map((r) => (separator === ':' ? `${r.key.trim()}: ${r.value}` : `${r.key.trim()} = ${r.value}`))
    .join('\n')
}

export function textToKvRows(input: string, idPrefix = 'kv'): KvRow[] {
  const lines = input.split(/\r?\n/).filter((l) => l.trim())
  return lines.map((line, index) => {
    const sep = line.search(/[:=]/)
    if (sep < 1) return { id: `${idPrefix}-${index}-${Date.now()}`, key: line.trim(), value: '', enabled: true }
    return {
      id: `${idPrefix}-${index}-${Date.now()}`,
      key: line.slice(0, sep).trim(),
      value: line.slice(sep + 1).trim(),
      enabled: true
    }
  })
}

function tokenizeShellArgs(input: string): string[] {
  const normalized = input.replace(/\\\r?\n/g, ' ').trim()
  const args: string[] = []
  let current = ''
  let quote: "'" | '"' | null = null
  let hasToken = false
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i]
    if (quote === "'") {
      if (ch === "'") quote = null
      else current += ch
      continue
    }
    if (quote === '"') {
      if (ch === '\\' && i + 1 < normalized.length && ['"', '\\', '$', '`'].includes(normalized[i + 1])) {
        current += normalized[++i]
      } else if (ch === '"') quote = null
      else current += ch
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      hasToken = true
    } else if (ch === '\\' && i + 1 < normalized.length) {
      current += normalized[++i]
      hasToken = true
    } else if (/\s/.test(ch)) {
      if (hasToken) {
        args.push(current)
        current = ''
        hasToken = false
      }
    } else {
      current += ch
      hasToken = true
    }
  }
  if (hasToken) args.push(current)
  return args
}

export function parseCurlCommand(raw: string): {
  method: string
  url: string
  queryRows: Array<{ key: string; value: string }>
  headerRows: Array<{ key: string; value: string }>
  body: string
} | null {
  const trimmed = raw.trim().replace(/^\$\s+/, '')
  if (!/^curl(?:\.exe)?\b/i.test(trimmed)) return null
  const tokens = tokenizeShellArgs(trimmed)
  if (!tokens.length || !/^curl(?:\.exe)?$/i.test(tokens[0])) return null
  let method = ''
  let url = ''
  const headerRows: Array<{ key: string; value: string }> = []
  const dataParts: string[] = []
  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i]
    if ((t === '-X' || t === '--request') && i + 1 < tokens.length) {
      method = tokens[++i].toUpperCase()
    } else if ((t === '-H' || t === '--header') && i + 1 < tokens.length) {
      const h = tokens[++i]
      const idx = h.indexOf(':')
      if (idx > 0) headerRows.push({ key: h.slice(0, idx).trim(), value: h.slice(idx + 1).trim() })
    } else if (
      ['-d', '--data', '--data-raw', '--data-binary', '--data-urlencode'].includes(t) &&
      i + 1 < tokens.length
    ) {
      dataParts.push(tokens[++i])
    } else if (t === '--url' && i + 1 < tokens.length) {
      url = tokens[++i]
    } else if ((t === '-u' || t === '--user') && i + 1 < tokens.length) {
      const creds = tokens[++i]
      const bytes = new TextEncoder().encode(creds)
      let bin = ''
      for (const byte of bytes) bin += String.fromCharCode(byte)
      headerRows.push({ key: 'Authorization', value: `Basic ${btoa(bin)}` })
    } else if ((t === '-A' || t === '--user-agent') && i + 1 < tokens.length) {
      headerRows.push({ key: 'User-Agent', value: tokens[++i] })
    } else if (!t.startsWith('-') && !url && /^https?:\/\//i.test(t)) {
      url = t
    }
  }
  if (!url) return null
  const body = dataParts.join('&')
  if (!method) method = body ? 'POST' : 'GET'
  const queryRows: Array<{ key: string; value: string }> = []
  let cleanUrl = url
  try {
    const parsed = new URL(url)
    for (const [k, v] of parsed.searchParams.entries()) {
      queryRows.push({ key: k, value: v })
    }
    parsed.search = ''
    cleanUrl = parsed.href
  } catch {
    // Keep raw url (may contain {{var}})
  }
  return { method, url: cleanUrl, queryRows, headerRows, body }
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}

export function buildCurlCommand(req: ApiWorkbenchRequest): string {
  const parts: string[] = [`curl -X ${req.method} ${shellQuote(req.url)}`]
  for (const [k, v] of req.headers) {
    parts.push(`  -H ${shellQuote(`${k}: ${v}`)}`)
  }
  if (req.body && workbenchMethodAllowsBody(req.method)) {
    parts.push(`  -d ${shellQuote(req.body)}`)
  }
  return parts.join(' \\\n')
}

export function buildFetchSnippet(req: ApiWorkbenchRequest): string {
  const headersObj = Object.fromEntries(req.headers)
  const opts: Record<string, unknown> = { method: req.method }
  if (req.headers.length) opts.headers = headersObj
  if (req.body && workbenchMethodAllowsBody(req.method)) opts.body = req.body
  return `const res = await fetch(${JSON.stringify(req.url)}, ${JSON.stringify(opts, null, 2)});\nconst data = await res.text();\nconsole.log(res.status, data);`
}
