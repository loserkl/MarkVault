import type { AiChatMessage, AiFetchModelsResult, AiModelOption } from '../../shared/types'
export { AI_PROVIDER_PRESETS, getAiProviderPreset, type AiProviderPresetMeta } from '../../shared/aiPresets'

export function isLocalOrLanHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.local')) {
    return true
  }
  // Private RFC1918 IPv4 ranges (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16) & link-local
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true
  if (/^169\.254\.\d{1,3}\.\d{1,3}$/.test(h)) return true
  const m172 = /^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h)
  if (m172) {
    const second = Number(m172[1])
    if (second >= 16 && second <= 31) return true
  }
  return false
}

export function validateAiBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '')
  if (!trimmed) throw new Error('请填写 AI 接口 Base URL')
  const parsed = URL.parse(trimmed)
  if (!parsed) throw new Error('AI 接口地址格式无效')
  const isLocal = isLocalOrLanHostname(parsed.hostname)
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
    throw new Error('远程 AI 接口必须使用 https://（仅本机或局域网服务允许 http://）')
  }
  if (parsed.username || parsed.password) {
    throw new Error('请勿将密钥写入 URL，请填写在 API Key 字段中')
  }
  return trimmed
}

/**
 * Normalizes any user-pasted AI endpoint URL (e.g. ending in /chat/completions, /completions, /models)
 * into a clean Base URL while preserving query parameters cleanly.
 */
export function normalizeAiBaseUrl(rawUrl: string): string {
  const valid = validateAiBaseUrl(rawUrl)
  const parsed = new URL(valid)
  const cleanPath = parsed.pathname
    .replace(/\/+$/, '')
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/completions$/i, '')
    .replace(/\/responses$/i, '')
    .replace(/\/models$/i, '')
    .replace(/\/api\/tags$/i, '')
  parsed.pathname = cleanPath || '/'
  const out = parsed.toString()
  return cleanPath ? out.replace(/\/+$/, '') : out.replace(/\/(?=\?|$)/, '')
}

function appendPathPreservingQuery(baseUrl: string, suffixPath: string): string {
  const parsed = new URL(baseUrl)
  const basePath = parsed.pathname.replace(/\/+$/, '')
  const cleanSuffix = suffixPath.startsWith('/') ? suffixPath : `/${suffixPath}`
  parsed.pathname = `${basePath}${cleanSuffix}`
  return parsed.toString()
}

export function buildChatCompletionsUrl(baseUrl: string): string {
  const clean = validateAiBaseUrl(baseUrl)
  const parsed = new URL(clean)
  const trimmedPath = parsed.pathname.replace(/\/+$/, '')
  if (/\/chat\/completions$/i.test(trimmedPath)) {
    parsed.pathname = trimmedPath
    return parsed.toString()
  }
  const normalizedBase = normalizeAiBaseUrl(clean)
  return appendPathPreservingQuery(normalizedBase, '/chat/completions')
}

export interface ModelDiscoveryCandidate {
  modelsUrl: string
  resolvedBaseUrl: string
  kind: 'openai' | 'ollama'
}

/**
 * Generates deduplicated candidate model-list URLs from any user-pasted endpoint:
 * - Standard OpenAI / One-API / New-API / DeepSeek / OpenRouter (/v1/models)
 * - Direct <base>/models (for versioned paths like /api/paas/v4 or root-mounted proxies)
 * - Native Ollama (/api/tags)
 */
export function buildModelsDiscoveryCandidates(rawUrl: string): ModelDiscoveryCandidate[] {
  const base = normalizeAiBaseUrl(rawUrl)
  const parsed = new URL(base)
  const cleanPath = parsed.pathname.replace(/\/+$/, '')
  const hasVersionSegment = /\/v\d+(?:alpha|beta)?(?:\/|$)/i.test(cleanPath)

  const candidates: ModelDiscoveryCandidate[] = []
  const seen = new Set<string>()
  const push = (c: ModelDiscoveryCandidate) => {
    if (!seen.has(c.modelsUrl)) {
      seen.add(c.modelsUrl)
      candidates.push(c)
    }
  }

  if (hasVersionSegment) {
    push({
      modelsUrl: appendPathPreservingQuery(base, '/models'),
      resolvedBaseUrl: base,
      kind: 'openai'
    })
  } else {
    // Bare host or unversioned prefix: try /v1/models first (most OpenAI proxies mount under /v1)
    const withV1 = appendPathPreservingQuery(base, '/v1')
    push({
      modelsUrl: appendPathPreservingQuery(withV1, '/models'),
      resolvedBaseUrl: withV1,
      kind: 'openai'
    })
    push({
      modelsUrl: appendPathPreservingQuery(base, '/models'),
      resolvedBaseUrl: base,
      kind: 'openai'
    })
  }

  // Ollama native /api/tags fallback (useful for Ollama on localhost or LAN)
  const ollamaRoot = new URL(base)
  ollamaRoot.pathname = '/api/tags'
  const ollamaBase = new URL(base)
  ollamaBase.pathname = '/v1'
  push({
    modelsUrl: ollamaRoot.toString(),
    resolvedBaseUrl: ollamaBase.toString().replace(/\/+$/, ''),
    kind: 'ollama'
  })

  return candidates
}

/**
 * Parses model IDs from OpenAI `{ data: [...] }`, Ollama/Gemini `{ models: [...] }`,
 * or bare array responses.
 */
export function parseModelsResponse(payload: unknown): AiModelOption[] {
  if (!payload || typeof payload !== 'object') return []

  const rawItems: unknown[] = Array.isArray(payload)
    ? payload
    : Array.isArray((payload as { data?: unknown }).data)
      ? ((payload as { data: unknown[] }).data)
      : Array.isArray((payload as { models?: unknown }).models)
        ? ((payload as { models: unknown[] }).models)
        : Array.isArray((payload as { data?: { data?: unknown } }).data?.data)
          ? ((payload as { data: { data: unknown[] } }).data.data)
          : []

  const seen = new Set<string>()
  const out: AiModelOption[] = []

  for (const item of rawItems) {
    let rawId = ''
    let ownedBy: string | undefined

    if (typeof item === 'string') {
      rawId = item.trim()
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>
      const candidateId =
        typeof obj.id === 'string'
          ? obj.id
          : typeof obj.model === 'string'
            ? obj.model
            : typeof obj.name === 'string'
              ? obj.name
              : ''
      rawId = candidateId.trim().replace(/^models\//, '')
      if (typeof obj.owned_by === 'string' && obj.owned_by.trim()) {
        ownedBy = obj.owned_by.trim()
      } else if (typeof obj.ownedBy === 'string' && obj.ownedBy.trim()) {
        ownedBy = obj.ownedBy.trim()
      }
    }

    if (!rawId || seen.has(rawId)) continue
    seen.add(rawId)
    out.push(ownedBy ? { id: rawId, ownedBy } : { id: rawId })
  }

  return out
}

/**
 * Queries candidate /models (or Ollama /api/tags) endpoints to auto-discover available AI models.
 */
export async function fetchAiModels(params: {
  baseUrl: string
  apiKey?: string
}): Promise<AiFetchModelsResult> {
  const started = Date.now()
  let candidates: ModelDiscoveryCandidate[]
  try {
    candidates = buildModelsDiscoveryCandidates(params.baseUrl)
  } catch (err) {
    return {
      ok: false,
      models: [],
      message: err instanceof Error ? err.message : String(err),
      latencyMs: Date.now() - started
    }
  }

  const headers: Record<string, string> = { Accept: 'application/json' }
  const cleanKey = (params.apiKey || '').trim()
  if (cleanKey) {
    headers.Authorization = `Bearer ${cleanKey}`
  }

  let authFailed = false
  let lastError = ''

  for (const cand of candidates) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 10_000)
    try {
      const res = await fetch(cand.modelsUrl, {
        method: 'GET',
        headers,
        signal: controller.signal
      })

      if (res.status === 401 || res.status === 403) {
        authFailed = true
        lastError = cleanKey
          ? 'API Key 无效或无权获取模型列表，请检查密钥'
          : '该接口需要鉴权，请先填写 API Key 再点「获取模型」'
        continue
      }
      if (!res.ok) {
        lastError = `接口返回状态 ${res.status}`
        continue
      }

      const contentType = res.headers.get('content-type') || ''
      const text = await res.text()
      if (!text.trim()) continue
      if (!contentType.includes('json') && !text.trim().startsWith('{') && !text.trim().startsWith('[')) {
        lastError = '该地址返回的不是 JSON 模型列表'
        continue
      }

      const parsed = JSON.parse(text) as unknown
      const models = parseModelsResponse(parsed)
      if (models.length > 0) {
        const latencyMs = Date.now() - started
        return {
          ok: true,
          models,
          resolvedBaseUrl: cand.resolvedBaseUrl,
          message: `已获取 ${models.length} 个可用模型 (${latencyMs}ms)`,
          latencyMs
        }
      }
      lastError = '服务端返回了空的模型列表'
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        lastError = '获取模型超时（10 秒无响应），请检查网络或地址'
      } else {
        lastError = `连接失败：${err instanceof Error ? err.message : String(err)}`
      }
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    ok: false,
    models: [],
    message: authFailed
      ? lastError
      : lastError || '未能从该地址自动获取模型列表，可手动填写模型名称',
    latencyMs: Date.now() - started
  }
}

/**
 * Parses an incremental chunk of OpenAI-compatible SSE lines (`data: {...}\n\n`).
 * Returns extracted text deltas, updated leftover buffer, and whether [DONE] arrived.
 */
export function parseSseBuffer(
  buffer: string
): { deltas: string[]; rest: string; done: boolean } {
  const normalized = buffer.replace(/\r\n/g, '\n')
  const parts = normalized.split('\n')
  const rest = parts.pop() ?? ''
  const deltas: string[] = []
  let done = false

  for (const rawLine of parts) {
    const line = rawLine.trim()
    if (!line || line.startsWith(':')) continue
    if (!line.startsWith('data:')) continue
    const payload = line.slice(5).trim()
    if (!payload) continue
    if (payload === '[DONE]') {
      done = true
      continue
    }
    try {
      const json = JSON.parse(payload) as {
        choices?: Array<{
          delta?: { content?: string | null; reasoning_content?: string | null }
          message?: { content?: string | null }
        }>
      }
      const choice = json.choices?.[0]
      const content = choice?.delta?.content ?? choice?.message?.content
      if (typeof content === 'string' && content.length > 0) {
        deltas.push(content)
      }
    } catch {
      // ignore malformed partial JSON event cleanly
    }
  }

  return { deltas, rest, done }
}

function humanizeAiHttpError(status: number, bodyText: string, baseUrl: string): string {
  if (status === 401 || status === 403) return 'API Key 无效或无权访问该模型，请检查密钥设置'
  if (status === 404) return '模型名称不存在或接口路径有误，请核对 Base URL 与模型名'
  if (status === 429) return '请求过于频繁或账号余额不足，请稍后重试'
  if (status >= 500) return `AI 服务端暂时不可用 (${status})，请稍后重试`
  const snippet = bodyText.trim().slice(0, 140)
  return snippet ? `请求失败 (${status})：${snippet}` : `无法调用 ${baseUrl} (${status})`
}

export interface StreamAiParams {
  baseUrl: string
  apiKey: string
  model: string
  temperature: number
  messages: AiChatMessage[]
  signal?: AbortSignal
  onDelta: (delta: string) => void
}

/**
 * Zero-dependency OpenAI-compatible SSE streaming client using Electron/Node native fetch.
 */
export async function streamAiChatCompletion(params: StreamAiParams): Promise<string> {
  const endpoint = buildChatCompletionsUrl(params.baseUrl)
  const model = params.model.trim()
  if (!model) throw new Error('请先在设置中填写 AI 模型名称')

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream'
  }
  if (params.apiKey.trim()) {
    headers.Authorization = `Bearer ${params.apiKey.trim()}`
  }

  let res: Response
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers,
      signal: params.signal,
      body: JSON.stringify({
        model,
        messages: params.messages,
        temperature: Math.max(0, Math.min(2, params.temperature)),
        stream: true
      })
    })
  } catch (err) {
    if (params.signal?.aborted) {
      throw new Error('已停止生成')
    }
    const isLocal = endpoint.includes('127.0.0.1') || endpoint.includes('localhost')
    if (isLocal) {
      throw new Error('无法连接到本机 Ollama 服务，请确认 Ollama 已启动')
    }
    throw new Error(`网络连接失败：${err instanceof Error ? err.message : String(err)}`)
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(humanizeAiHttpError(res.status, errText, endpoint))
  }

  // Fallback if provider ignores stream:true and returns plain JSON
  const contentType = res.headers.get('content-type') || ''
  if (contentType.includes('application/json')) {
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>
    }
    const text = data.choices?.[0]?.message?.content || ''
    if (text) params.onDelta(text)
    return text
  }

  if (!res.body) {
    throw new Error('AI 响应流为空')
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let fullText = ''

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const parsed = parseSseBuffer(buffer)
      buffer = parsed.rest
      for (const delta of parsed.deltas) {
        fullText += delta
        params.onDelta(delta)
      }
      if (parsed.done) break
    }
    if (buffer.trim()) {
      const tail = parseSseBuffer(`${buffer}\n`)
      for (const delta of tail.deltas) {
        fullText += delta
        params.onDelta(delta)
      }
    }
  } finally {
    reader.releaseLock()
  }

  return fullText
}

export async function testAiConnection(params: {
  baseUrl: string
  apiKey: string
  model: string
}): Promise<{ ok: boolean; message: string; latencyMs: number }> {
  const started = Date.now()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 14_000)
  try {
    const endpoint = buildChatCompletionsUrl(params.baseUrl)
    const model = params.model.trim()
    if (!model) return { ok: false, message: '请填写模型名称', latencyMs: 0 }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (params.apiKey.trim()) headers.Authorization = `Bearer ${params.apiKey.trim()}`

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: '回复OK' }],
        max_tokens: 8,
        stream: false
      })
    })
    const latencyMs = Date.now() - started
    if (!res.ok) {
      const txt = await res.text().catch(() => '')
      return { ok: false, message: humanizeAiHttpError(res.status, txt, endpoint), latencyMs }
    }
    return { ok: true, message: `连接成功 · ${model} (${latencyMs}ms)`, latencyMs }
  } catch (err) {
    const latencyMs = Date.now() - started
    const msg =
      err instanceof Error && err.name === 'AbortError'
        ? '连接超时（14 秒无响应），请检查网络或接口地址'
        : err instanceof Error
          ? err.message
          : String(err)
    return { ok: false, message: msg, latencyMs }
  } finally {
    clearTimeout(timer)
  }
}
