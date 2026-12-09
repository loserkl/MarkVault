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
    if (separator < 1 || !name) throw new Error(`${label}第 ${index + 1} 行请使用“名称 = 值”格式`)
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
  if (params.size) url.search += (url.search ? '&' : '') + params.toString()

  return {
    method: draft.method,
    url: url.href,
    headers: parseWorkbenchFields(draft.headers, '请求头').map(([name, value]) => [name, interpolate(value)]),
    body: workbenchMethodAllowsBody(draft.method) ? interpolate(draft.body) : ''
  }
}
