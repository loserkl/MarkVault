/**
 * AI 对话、流式补全与模型列表拉取核心服务。
 * 作者：Xuesong Tang
 */
import type {
  AiChatMessage,
  AiFetchModelsResult,
  AiModelOption,
  AiProviderPreset,
  AiTokenUsage
} from '../../shared/types'
export { parseAiPasteInput } from '../../shared/aiPresets'

export type AiFetchFn = (input: string, init?: RequestInit) => Promise<Response>

function resolveFetch(fetchFn?: AiFetchFn): AiFetchFn {
  return fetchFn ?? ((input, init) => globalThis.fetch(input, init))
}

export function extractAiErrorDetail(bodyText: string): string {
  const trimmed = bodyText.trim()
  if (!trimmed) return ''
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>
    const errObj = parsed.error
    if (typeof errObj === 'string' && errObj.trim()) {
      return errObj.trim().slice(0, 180)
    }
    if (errObj && typeof errObj === 'object') {
      const msg = (errObj as Record<string, unknown>).message
      if (typeof msg === 'string' && msg.trim()) return msg.trim().slice(0, 180)
    }
    if (typeof parsed.message === 'string' && parsed.message.trim()) {
      return parsed.message.trim().slice(0, 180)
    }
    if (typeof parsed.detail === 'string' && parsed.detail.trim()) {
      return parsed.detail.trim().slice(0, 180)
    }
  } catch {
    // Plain text or HTML body
  }
  const plain = trimmed.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  return plain.slice(0, 160)
}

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
    .replace(/\/messages$/i, '')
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

export function buildResponsesUrl(baseUrl: string): string {
  const clean = validateAiBaseUrl(baseUrl)
  const parsed = new URL(clean)
  const trimmedPath = parsed.pathname.replace(/\/+$/, '')
  if (/\/responses$/i.test(trimmedPath)) {
    parsed.pathname = trimmedPath
    return parsed.toString()
  }
  const normalizedBase = normalizeAiBaseUrl(clean)
  return appendPathPreservingQuery(normalizedBase, '/responses')
}

export function isAnthropicEndpoint(baseUrl: string, provider?: AiProviderPreset): boolean {
  if (provider === 'anthropic') return true
  const parsed = URL.parse(baseUrl.trim())
  if (!parsed) return false
  const host = parsed.hostname.toLowerCase()
  const trimmedPath = parsed.pathname.replace(/\/+$/, '')
  return host === 'api.anthropic.com' || /\/messages$/i.test(trimmedPath)
}

export function buildAnthropicMessagesUrl(baseUrl: string): string {
  const clean = validateAiBaseUrl(baseUrl)
  const parsed = new URL(clean)
  const trimmedPath = parsed.pathname.replace(/\/+$/, '')
  if (/\/messages$/i.test(trimmedPath)) {
    parsed.pathname = trimmedPath
    return parsed.toString()
  }
  const normalizedBase = normalizeAiBaseUrl(clean)
  const normParsed = new URL(normalizedBase)
  const hasVersion = /\/v\d+(?:alpha|beta)?(?:\/|$)/i.test(normParsed.pathname.replace(/\/+$/, ''))
  return appendPathPreservingQuery(normalizedBase, hasVersion ? '/messages' : '/v1/messages')
}

function buildAnthropicBody(params: {
  model: string
  messages: AiChatMessage[]
  temperature?: number
  maxTokens: number
  stream: boolean
}): Record<string, unknown> {
  const systemParts: string[] = []
  const chatItems: Array<{ role: 'user' | 'assistant'; content: string }> = []
  for (const m of params.messages) {
    if (m.role === 'system') {
      if (m.content.trim()) systemParts.push(m.content)
      continue
    }
    const prev = chatItems[chatItems.length - 1]
    if (prev && prev.role === m.role) {
      prev.content = `${prev.content}\n\n${m.content}`
    } else {
      chatItems.push({ role: m.role, content: m.content })
    }
  }
  if (chatItems.length === 0 || chatItems[0].role !== 'user') {
    chatItems.unshift({ role: 'user', content: '请继续。' })
  }
  const body: Record<string, unknown> = {
    model: params.model,
    max_tokens: params.maxTokens,
    messages: chatItems,
    stream: params.stream
  }
  if (typeof params.temperature === 'number') {
    body.temperature = Math.max(0, Math.min(1, params.temperature))
  }
  if (systemParts.length > 0) {
    body.system = systemParts.join('\n\n')
  }
  return body
}

function shouldPreferResponsesApi(baseUrl: string): boolean {
  const parsed = URL.parse(baseUrl.trim())
  if (!parsed) return false
  return /\/responses$/i.test(parsed.pathname.replace(/\/+$/, ''))
}

function shouldFallbackToResponses(status: number, bodyText: string): boolean {
  if (status === 404 || status === 405 || status === 501) return true
  if (status === 400) {
    return /\bresponses\b|chat\/completions.*not\s+supported|unsupported\s+endpoint|unknown\s+url/i.test(
      bodyText
    )
  }
  return false
}

function buildResponsesBody(params: {
  model: string
  messages: AiChatMessage[]
  stream: boolean
}): Record<string, unknown> {
  const systemParts: string[] = []
  const inputItems: Array<{ role: string; content: string }> = []
  for (const m of params.messages) {
    if (m.role === 'system') {
      if (m.content.trim()) systemParts.push(m.content)
    } else {
      inputItems.push({ role: m.role, content: m.content })
    }
  }
  const body: Record<string, unknown> = {
    model: params.model,
    input: inputItems.length > 0 ? inputItems : [{ role: 'user', content: '' }],
    stream: params.stream
  }
  if (systemParts.length > 0) {
    body.instructions = systemParts.join('\n\n')
  }
  return body
}

function extractJsonResponseText(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return ''
  const data = payload as Record<string, unknown>
  const choices = data.choices
  if (Array.isArray(choices) && choices.length > 0) {
    const first = choices[0] as { message?: { content?: unknown } }
    if (typeof first?.message?.content === 'string') return first.message.content
  }
  if (typeof data.output_text === 'string') return data.output_text
  if (Array.isArray(data.content)) {
    const parts: string[] = []
    for (const block of data.content) {
      if (!block || typeof block !== 'object') continue
      const b = block as { type?: unknown; text?: unknown }
      if (b.type === 'text' && typeof b.text === 'string' && b.text) parts.push(b.text)
    }
    if (parts.length > 0) return parts.join('')
  }
  if (Array.isArray(data.output)) {
    const parts: string[] = []
    for (const item of data.output) {
      if (!item || typeof item !== 'object') continue
      const content = (item as { content?: unknown }).content
      if (!Array.isArray(content)) continue
      for (const block of content) {
        if (!block || typeof block !== 'object') continue
        const text = (block as { text?: unknown }).text
        if (typeof text === 'string' && text) parts.push(text)
      }
    }
    return parts.join('')
  }
  return ''
}

function extractJsonReasoningText(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return ''
  const data = payload as Record<string, unknown>
  const choices = data.choices
  if (Array.isArray(choices) && choices.length > 0) {
    const first = choices[0] as { message?: { reasoning_content?: unknown; reasoning?: unknown } }
    if (typeof first?.message?.reasoning_content === 'string') return first.message.reasoning_content
    if (typeof first?.message?.reasoning === 'string') return first.message.reasoning
  }
  if (Array.isArray(data.content)) {
    const parts: string[] = []
    for (const block of data.content) {
      if (!block || typeof block !== 'object') continue
      const b = block as { type?: unknown; thinking?: unknown }
      if (b.type === 'thinking' && typeof b.thinking === 'string' && b.thinking) parts.push(b.thinking)
    }
    return parts.join('\n')
  }
  return ''
}

function extractUsageObject(raw: unknown): AiTokenUsage | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const u = raw as Record<string, unknown>
  const promptTokens =
    typeof u.prompt_tokens === 'number'
      ? u.prompt_tokens
      : typeof u.input_tokens === 'number'
        ? u.input_tokens
        : undefined
  const completionTokens =
    typeof u.completion_tokens === 'number'
      ? u.completion_tokens
      : typeof u.output_tokens === 'number'
        ? u.output_tokens
        : undefined
  const totalTokens =
    typeof u.total_tokens === 'number'
      ? u.total_tokens
      : promptTokens !== undefined && completionTokens !== undefined
        ? promptTokens + completionTokens
        : undefined
  if (promptTokens === undefined && completionTokens === undefined && totalTokens === undefined) {
    return undefined
  }
  return { promptTokens, completionTokens, totalTokens }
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
  provider?: AiProviderPreset
  fetchFn?: AiFetchFn
}): Promise<AiFetchModelsResult> {
  const started = Date.now()
  const doFetch = resolveFetch(params.fetchFn)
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
  const isAnthropic = isAnthropicEndpoint(params.baseUrl, params.provider)
  if (isAnthropic) {
    headers['anthropic-version'] = '2023-06-01'
    if (cleanKey) headers['x-api-key'] = cleanKey
  } else if (cleanKey) {
    headers.Authorization = `Bearer ${cleanKey}`
  }

  let authError = ''
  let lastError = ''

  for (const cand of candidates) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 10_000)
    try {
      const res = await doFetch(cand.modelsUrl, {
        method: 'GET',
        headers,
        signal: controller.signal
      })

      if (res.status === 401 || res.status === 403) {
        const errBody = await res.text().catch(() => '')
        const detail = extractAiErrorDetail(errBody)
        authError = cleanKey
          ? `API Key 无效或无权获取模型列表${detail ? `（${detail}）` : ''}，请核对密钥是否复制完整`
          : '该接口需要鉴权，请先填写 API Key 再点「获取模型」'
        continue
      }
      if (!res.ok) {
        const errBody = await res.text().catch(() => '')
        const detail = extractAiErrorDetail(errBody)
        lastError = detail ? `接口返回 ${res.status}：${detail}` : `接口返回状态 ${res.status}`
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
    message: authError || lastError || '未能从该地址自动获取模型列表，可手动填写模型名称',
    latencyMs: Date.now() - started
  }
}

/**
 * Parses an incremental chunk of SSE lines (`data: {...}\n\n`), supporting:
 * - OpenAI-compatible Chat Completions (including `reasoning_content` / `reasoning`)
 * - OpenAI Responses API (`response.output_text.delta`, `response.reasoning_summary_text.delta`)
 * - Anthropic Messages API (`content_block_delta` text_delta & thinking_delta, `message_stop`)
 */
export function parseSseBuffer(buffer: string): {
  deltas: string[]
  reasoningDeltas: string[]
  rest: string
  done: boolean
  usage?: AiTokenUsage
} {
  const normalized = buffer.replace(/\r\n/g, '\n')
  const parts = normalized.split('\n')
  const rest = parts.pop() ?? ''
  const deltas: string[] = []
  const reasoningDeltas: string[] = []
  let done = false
  let usage: AiTokenUsage | undefined

  const mergeUsage = (next?: AiTokenUsage) => {
    if (!next) return
    usage = {
      promptTokens: next.promptTokens ?? usage?.promptTokens,
      completionTokens: next.completionTokens ?? usage?.completionTokens,
      totalTokens:
        next.totalTokens ??
        ((next.promptTokens ?? usage?.promptTokens) !== undefined &&
        (next.completionTokens ?? usage?.completionTokens) !== undefined
          ? (next.promptTokens ?? usage?.promptTokens ?? 0) +
            (next.completionTokens ?? usage?.completionTokens ?? 0)
          : usage?.totalTokens)
    }
  }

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
        type?: string
        delta?: string | { type?: string; text?: string; thinking?: string }
        usage?: unknown
        message?: { usage?: unknown }
        response?: { usage?: unknown }
        choices?: Array<{
          delta?: {
            content?: string | null
            reasoning_content?: string | null
            reasoning?: string | null
          }
          message?: {
            content?: string | null
            reasoning_content?: string | null
            reasoning?: string | null
          }
        }>
      }

      mergeUsage(extractUsageObject(json.usage))
      mergeUsage(extractUsageObject(json.message?.usage))
      mergeUsage(extractUsageObject(json.response?.usage))

      // OpenAI Responses API events
      if (json.type === 'response.output_text.delta') {
        if (typeof json.delta === 'string' && json.delta.length > 0) {
          deltas.push(json.delta)
        }
        continue
      }
      if (
        json.type === 'response.reasoning_summary_text.delta' ||
        json.type === 'response.reasoning.delta'
      ) {
        if (typeof json.delta === 'string' && json.delta.length > 0) {
          reasoningDeltas.push(json.delta)
        }
        continue
      }
      if (json.type === 'response.completed') {
        done = true
        continue
      }

      // Anthropic Messages SSE events
      if (json.type === 'content_block_delta' && json.delta && typeof json.delta === 'object') {
        if (json.delta.type === 'text_delta' && typeof json.delta.text === 'string' && json.delta.text) {
          deltas.push(json.delta.text)
        } else if (
          json.delta.type === 'thinking_delta' &&
          typeof json.delta.thinking === 'string' &&
          json.delta.thinking
        ) {
          reasoningDeltas.push(json.delta.thinking)
        }
        continue
      }
      if (json.type === 'message_stop') {
        done = true
        continue
      }

      // OpenAI-compatible Chat Completions
      const choice = json.choices?.[0]
      const reasoning =
        choice?.delta?.reasoning_content ??
        choice?.delta?.reasoning ??
        choice?.message?.reasoning_content ??
        choice?.message?.reasoning
      if (typeof reasoning === 'string' && reasoning.length > 0) {
        reasoningDeltas.push(reasoning)
      }
      const content = choice?.delta?.content ?? choice?.message?.content
      if (typeof content === 'string' && content.length > 0) {
        deltas.push(content)
      }
    } catch {
      // ignore malformed partial JSON event cleanly
    }
  }

  return { deltas, reasoningDeltas, rest, done, usage }
}

function humanizeAiHttpError(status: number, bodyText: string, baseUrl: string): string {
  const detail = extractAiErrorDetail(bodyText)
  if (status === 401 || status === 403) {
    return `API Key 无效或无权访问该模型${detail ? `（${detail}）` : ''}，请检查密钥是否复制完整`
  }
  if (status === 402) {
    return `额度不足或上游欠费 (402)${detail ? `：${detail}` : '，可尝试切换其他模型'}`
  }
  if (status === 404) {
    return `模型名称不存在或接口路径有误 (404)${detail ? `：${detail}` : '，请核对 Base URL 与模型名'}`
  }
  if (status === 429) {
    return `请求过于频繁或账号余额不足 (429)${detail ? `：${detail}` : '，请稍后重试'}`
  }
  if (status >= 500) {
    return `服务端或该模型暂不可用 (${status})${detail ? `：${detail}` : '，可切换其他模型或稍后重试'}`
  }
  return detail ? `请求失败 (${status})：${detail}` : `无法调用 ${baseUrl} (${status})`
}

export interface StreamAiParams {
  provider?: AiProviderPreset
  baseUrl: string
  apiKey: string
  model: string
  temperature: number
  messages: AiChatMessage[]
  signal?: AbortSignal
  onDelta: (delta: string) => void
  onReasoningDelta?: (delta: string) => void
  onUsage?: (usage: AiTokenUsage) => void
  fetchFn?: AiFetchFn
}

/**
 * Zero-dependency SSE streaming client supporting OpenAI Chat Completions,
 * OpenAI Responses API fallback, Ollama, and Anthropic Messages API.
 */
export async function streamAiChatCompletion(params: StreamAiParams): Promise<string> {
  const doFetch = resolveFetch(params.fetchFn)
  const useAnthropic = isAnthropicEndpoint(params.baseUrl, params.provider)
  const preferResponses = !useAnthropic && shouldPreferResponsesApi(params.baseUrl)
  let endpoint = useAnthropic
    ? buildAnthropicMessagesUrl(params.baseUrl)
    : preferResponses
      ? buildResponsesUrl(params.baseUrl)
      : buildChatCompletionsUrl(params.baseUrl)
  const model = params.model.trim()
  if (!model) throw new Error('请先在设置中填写 AI 模型名称')

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream'
  }
  if (useAnthropic) {
    headers['anthropic-version'] = '2023-06-01'
    if (params.apiKey.trim()) headers['x-api-key'] = params.apiKey.trim()
  } else if (params.apiKey.trim()) {
    headers.Authorization = `Bearer ${params.apiKey.trim()}`
  }

  const sendPost = async (url: string, body: Record<string, unknown>): Promise<Response> => {
    try {
      return await doFetch(url, {
        method: 'POST',
        headers,
        signal: params.signal,
        body: JSON.stringify(body)
      })
    } catch (err) {
      if (params.signal?.aborted) {
        throw new Error('已停止生成')
      }
      const isLocal = url.includes('127.0.0.1') || url.includes('localhost')
      if (isLocal) {
        throw new Error('无法连接到本机 AI 服务，请确认本地服务已启动')
      }
      throw new Error(`网络连接失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }

  let res: Response
  if (useAnthropic) {
    res = await sendPost(
      endpoint,
      buildAnthropicBody({
        model,
        messages: params.messages,
        temperature: params.temperature,
        maxTokens: 4096,
        stream: true
      })
    )
  } else if (preferResponses) {
    res = await sendPost(endpoint, buildResponsesBody({ model, messages: params.messages, stream: true }))
  } else {
    const chatBody: Record<string, unknown> = {
      model,
      messages: params.messages,
      temperature: Math.max(0, Math.min(2, params.temperature)),
      stream: true
    }
    res = await sendPost(endpoint, chatBody)

    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      // Reasoning models (o1/o3/gpt-5+) may reject custom temperature on chat/completions
      if (res.status === 400 && /temperature/i.test(errText)) {
        const retryBody = { model, messages: params.messages, stream: true }
        res = await sendPost(endpoint, retryBody)
      } else if (shouldFallbackToResponses(res.status, errText)) {
        // Codex / Responses-only relays do not expose /chat/completions
        const responsesEndpoint = buildResponsesUrl(params.baseUrl)
        const fallbackRes = await sendPost(
          responsesEndpoint,
          buildResponsesBody({ model, messages: params.messages, stream: true })
        )
        if (fallbackRes.ok) {
          endpoint = responsesEndpoint
          res = fallbackRes
        } else {
          const fallbackErr = await fallbackRes.text().catch(() => '')
          throw new Error(humanizeAiHttpError(fallbackRes.status, fallbackErr || errText, responsesEndpoint))
        }
      } else {
        throw new Error(humanizeAiHttpError(res.status, errText, endpoint))
      }
    }
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(humanizeAiHttpError(res.status, errText, endpoint))
  }

  // Fallback if provider ignores stream:true and returns plain JSON
  const contentType = res.headers.get('content-type') || ''
  if (contentType.includes('application/json')) {
    const data = (await res.json()) as unknown
    const reasoning = extractJsonReasoningText(data)
    if (reasoning) params.onReasoningDelta?.(reasoning)
    const text = extractJsonResponseText(data)
    if (text) params.onDelta(text)
    if (data && typeof data === 'object') {
      const u = extractUsageObject((data as Record<string, unknown>).usage)
      if (u) params.onUsage?.(u)
    }
    return text
  }

  if (!res.body) {
    throw new Error('AI 响应流为空')
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let fullText = ''
  let latestUsage: AiTokenUsage | undefined

  const mergeUsage = (u?: AiTokenUsage) => {
    if (!u) return
    latestUsage = {
      promptTokens: u.promptTokens ?? latestUsage?.promptTokens,
      completionTokens: u.completionTokens ?? latestUsage?.completionTokens,
      totalTokens:
        u.totalTokens ??
        ((u.promptTokens ?? latestUsage?.promptTokens) !== undefined &&
        (u.completionTokens ?? latestUsage?.completionTokens) !== undefined
          ? (u.promptTokens ?? latestUsage?.promptTokens ?? 0) +
            (u.completionTokens ?? latestUsage?.completionTokens ?? 0)
          : latestUsage?.totalTokens)
    }
    params.onUsage?.(latestUsage)
  }

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const parsed = parseSseBuffer(buffer)
      buffer = parsed.rest
      for (const rDelta of parsed.reasoningDeltas) {
        params.onReasoningDelta?.(rDelta)
      }
      for (const delta of parsed.deltas) {
        fullText += delta
        params.onDelta(delta)
      }
      mergeUsage(parsed.usage)
      if (parsed.done) break
    }
    if (buffer.trim()) {
      const tail = parseSseBuffer(`${buffer}\n`)
      for (const rDelta of tail.reasoningDeltas) {
        params.onReasoningDelta?.(rDelta)
      }
      for (const delta of tail.deltas) {
        fullText += delta
        params.onDelta(delta)
      }
      mergeUsage(tail.usage)
    }
  } finally {
    reader.releaseLock()
  }

  return fullText
}

export async function testAiConnection(params: {
  provider?: AiProviderPreset
  baseUrl: string
  apiKey: string
  model: string
  fetchFn?: AiFetchFn
}): Promise<{ ok: boolean; message: string; latencyMs: number }> {
  const started = Date.now()
  const doFetch = resolveFetch(params.fetchFn)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 14_000)
  try {
    const useAnthropic = isAnthropicEndpoint(params.baseUrl, params.provider)
    const preferResponses = !useAnthropic && shouldPreferResponsesApi(params.baseUrl)
    const model = params.model.trim()
    if (!model) return { ok: false, message: '请填写模型名称', latencyMs: 0 }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (useAnthropic) {
      headers['anthropic-version'] = '2023-06-01'
      if (params.apiKey.trim()) headers['x-api-key'] = params.apiKey.trim()
    } else if (params.apiKey.trim()) {
      headers.Authorization = `Bearer ${params.apiKey.trim()}`
    }

    const probeMessages: AiChatMessage[] = [{ role: 'user', content: '回复OK' }]

    if (useAnthropic) {
      const anthropicEndpoint = buildAnthropicMessagesUrl(params.baseUrl)
      const res = await doFetch(anthropicEndpoint, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify(
          buildAnthropicBody({
            model,
            messages: probeMessages,
            maxTokens: 16,
            stream: false
          })
        )
      })
      const latencyMs = Date.now() - started
      if (!res.ok) {
        const txt = await res.text().catch(() => '')
        return { ok: false, message: humanizeAiHttpError(res.status, txt, anthropicEndpoint), latencyMs }
      }
      return { ok: true, message: `连接成功 (Claude) · ${model} (${latencyMs}ms)`, latencyMs }
    }

    if (preferResponses) {
      const responsesEndpoint = buildResponsesUrl(params.baseUrl)
      const res = await doFetch(responsesEndpoint, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify(buildResponsesBody({ model, messages: probeMessages, stream: false }))
      })
      const latencyMs = Date.now() - started
      if (!res.ok) {
        const txt = await res.text().catch(() => '')
        return { ok: false, message: humanizeAiHttpError(res.status, txt, responsesEndpoint), latencyMs }
      }
      return { ok: true, message: `连接成功 · ${model} (${latencyMs}ms)`, latencyMs }
    }

    const endpoint = buildChatCompletionsUrl(params.baseUrl)
    let res = await doFetch(endpoint, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model,
        messages: probeMessages,
        max_tokens: 16,
        stream: false
      })
    })

    if (!res.ok) {
      const txt = await res.text().catch(() => '')
      // Retry without max_tokens for models requiring max_completion_tokens
      if (res.status === 400 && /max_tokens|max_completion_tokens/i.test(txt)) {
        res = await doFetch(endpoint, {
          method: 'POST',
          headers,
          signal: controller.signal,
          body: JSON.stringify({
            model,
            messages: probeMessages,
            stream: false
          })
        })
      } else if (shouldFallbackToResponses(res.status, txt)) {
        const responsesEndpoint = buildResponsesUrl(params.baseUrl)
        const fallbackRes = await doFetch(responsesEndpoint, {
          method: 'POST',
          headers,
          signal: controller.signal,
          body: JSON.stringify(buildResponsesBody({ model, messages: probeMessages, stream: false }))
        })
        const latencyMs = Date.now() - started
        if (fallbackRes.ok) {
          return { ok: true, message: `连接成功 (Responses) · ${model} (${latencyMs}ms)`, latencyMs }
        }
        const fallbackTxt = await fallbackRes.text().catch(() => '')
        return {
          ok: false,
          message: humanizeAiHttpError(fallbackRes.status, fallbackTxt || txt, responsesEndpoint),
          latencyMs
        }
      } else {
        const latencyMs = Date.now() - started
        return { ok: false, message: humanizeAiHttpError(res.status, txt, endpoint), latencyMs }
      }
    }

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
