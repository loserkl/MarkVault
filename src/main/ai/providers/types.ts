import type {
  AiChatMessage,
  AiFetchModelsResult,
  AiModelOption,
  AiProviderPreset,
  AiReasoningEffort,
  AiTokenUsage,
  AiToolCall
} from '../../../shared/types'
import { isLocalOrLanHostname } from '../../../shared/ai/hosts'

export type AiFetchFn = (input: string, init?: RequestInit) => Promise<Response>

export interface AiToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
}

export interface AiExtractedImage {
  /** Either a `data:image/...;base64,...` data URI or an `http(s)://...` URL */
  url?: string
  /** Raw base64 payload (without data URI prefix) when returned via `b64_json` / `inline_data` / `result` */
  b64Json?: string
  mime?: string
  alt?: string
  revisedPrompt?: string
}

export interface AiProviderStreamResult {
  text: string
  reasoning: string
  toolCalls: AiToolCall[]
  images?: AiExtractedImage[]
  usage?: AiTokenUsage
}

export function resolveFetch(fetchFn?: AiFetchFn): AiFetchFn {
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

export function normalizeAiBaseUrl(rawUrl: string): string {
  const valid = validateAiBaseUrl(rawUrl)
  const parsed = new URL(valid)
  const cleanPath = parsed.pathname
    .replace(/\/+$/, '')
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/completions$/i, '')
    .replace(/\/images\/generations$/i, '')
    .replace(/\/images\/edits$/i, '')
    .replace(/\/responses$/i, '')
    .replace(/\/messages$/i, '')
    .replace(/\/embeddings$/i, '')
    .replace(/\/models$/i, '')
    .replace(/\/api\/tags$/i, '')
    .replace(/\/api\/embed$/i, '')
  parsed.pathname = cleanPath || '/'
  const out = parsed.toString()
  return cleanPath ? out.replace(/\/+$/, '') : out.replace(/\/(?=\?|$)/, '')
}

export function appendPathPreservingQuery(baseUrl: string, suffixPath: string): string {
  const parsed = new URL(baseUrl)
  const basePath = parsed.pathname.replace(/\/+$/, '')
  const cleanSuffix = suffixPath.startsWith('/') ? suffixPath : `/${suffixPath}`
  parsed.pathname = `${basePath}${cleanSuffix}`
  return parsed.toString()
}

export function buildAiAuthHeaders(params: {
  useAnthropic: boolean
  apiKey?: string
  accept?: string
  contentType?: string
}): Record<string, string> {
  const headers: Record<string, string> = {}
  if (params.contentType) headers['Content-Type'] = params.contentType
  if (params.accept) headers.Accept = params.accept
  const cleanKey = (params.apiKey || '').trim()
  if (params.useAnthropic) {
    headers['anthropic-version'] = '2023-06-01'
    if (cleanKey) headers['x-api-key'] = cleanKey
  } else if (cleanKey) {
    headers.Authorization = `Bearer ${cleanKey}`
  }
  return headers
}

export function extractUsageObject(raw: unknown): AiTokenUsage | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const u = raw as Record<string, unknown>
  const pickNum = (...vals: unknown[]): number | undefined => {
    for (const v of vals) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v
    }
    return undefined
  }
  const promptTokens = pickNum(
    u.prompt_tokens,
    u.input_tokens,
    u.promptTokenCount,
    u.promptTokens
  )
  const completionTokens = pickNum(
    u.completion_tokens,
    u.output_tokens,
    u.candidatesTokenCount,
    u.completionTokens
  )
  const totalTokens =
    pickNum(u.total_tokens, u.totalTokenCount, u.totalTokens) ??
    (promptTokens !== undefined && completionTokens !== undefined
      ? promptTokens + completionTokens
      : undefined)
  if (promptTokens === undefined && completionTokens === undefined && totalTokens === undefined) {
    return undefined
  }
  return { promptTokens, completionTokens, totalTokens }
}

export function mergeAiUsage(
  prev: AiTokenUsage | undefined,
  next: AiTokenUsage | undefined
): AiTokenUsage | undefined {
  if (!next) return prev
  const promptTokens = next.promptTokens ?? prev?.promptTokens
  const completionTokens = next.completionTokens ?? prev?.completionTokens
  const totalTokens =
    next.totalTokens ??
    (promptTokens !== undefined && completionTokens !== undefined
      ? promptTokens + completionTokens
      : prev?.totalTokens)
  return { promptTokens, completionTokens, totalTokens }
}

function pushImageCandidate(out: AiExtractedImage[], item: unknown): void {
  if (!item) return
  if (typeof item === 'string') {
    const trimmed = item.trim()
    if (/^(?:https?:\/\/|data:image\/)/i.test(trimmed)) {
      out.push({ url: trimmed })
    }
    return
  }
  if (typeof item !== 'object') return
  const obj = item as Record<string, unknown>

  // OpenRouter / OpenAI Chat multimodal `{ type: 'image_url', image_url: { url } | string }`
  const imgUrlField = obj.image_url ?? obj.imageUrl
  if (typeof imgUrlField === 'string' && imgUrlField.trim()) {
    out.push({
      url: imgUrlField.trim(),
      alt: typeof obj.alt === 'string' ? obj.alt : undefined
    })
    return
  }
  if (imgUrlField && typeof imgUrlField === 'object') {
    const nestedUrl = (imgUrlField as Record<string, unknown>).url
    if (typeof nestedUrl === 'string' && nestedUrl.trim()) {
      out.push({
        url: nestedUrl.trim(),
        alt: typeof obj.alt === 'string' ? obj.alt : undefined
      })
      return
    }
  }

  // Gemini / Vertex `{ inline_data: { mime_type, data } }` or `{ inlineData: { mimeType, data } }`
  const inline = (obj.inline_data ?? obj.inlineData) as Record<string, unknown> | undefined
  if (inline && typeof inline === 'object') {
    const data = typeof inline.data === 'string' ? inline.data.trim() : ''
    const mime =
      typeof inline.mime_type === 'string'
        ? inline.mime_type.trim()
        : typeof inline.mimeType === 'string'
          ? inline.mimeType.trim()
          : 'image/png'
    if (data && mime.toLowerCase().startsWith('image/')) {
      out.push({ b64Json: data, mime })
      return
    }
  }

  // Anthropic / generic `{ type: 'image', source: { media_type, data } | { url } }`
  const source = obj.source as Record<string, unknown> | undefined
  if (source && typeof source === 'object') {
    const srcUrl = typeof source.url === 'string' ? source.url.trim() : ''
    const srcData = typeof source.data === 'string' ? source.data.trim() : ''
    const srcMime =
      typeof source.media_type === 'string'
        ? source.media_type.trim()
        : typeof source.mime_type === 'string'
          ? source.mime_type.trim()
          : 'image/png'
    if (srcUrl) {
      out.push({ url: srcUrl, mime: srcMime })
      return
    }
    if (srcData) {
      out.push({ b64Json: srcData, mime: srcMime })
      return
    }
  }

  // OpenAI Responses `image_generation_call`: `{ type: 'image_generation_call', result: '<b64>', output_format?: 'png' }`
  if (obj.type === 'image_generation_call' && typeof obj.result === 'string' && obj.result.trim()) {
    const fmt = typeof obj.output_format === 'string' ? obj.output_format.toLowerCase() : 'png'
    const mime = fmt === 'jpeg' || fmt === 'jpg' ? 'image/jpeg' : fmt === 'webp' ? 'image/webp' : 'image/png'
    out.push({
      b64Json: obj.result.trim(),
      mime,
      revisedPrompt: typeof obj.revised_prompt === 'string' ? obj.revised_prompt : undefined
    })
    return
  }

  // Standard `/images/generations` or generic `{ b64_json, url, revised_prompt }`
  const b64 =
    typeof obj.b64_json === 'string'
      ? obj.b64_json.trim()
      : typeof obj.base64 === 'string'
        ? obj.base64.trim()
        : typeof obj.data === 'string' && (obj.type === 'image' || obj.type === 'output_image')
          ? obj.data.trim()
          : ''
  const directUrl = typeof obj.url === 'string' ? obj.url.trim() : ''
  const mime =
    typeof obj.mime_type === 'string'
      ? obj.mime_type.trim()
      : typeof obj.mime === 'string'
        ? obj.mime.trim()
        : undefined
  const revisedPrompt =
    typeof obj.revised_prompt === 'string' ? obj.revised_prompt.trim() : undefined

  if (b64) {
    out.push({ b64Json: b64, mime: mime || 'image/png', revisedPrompt })
  } else if (directUrl && /^(?:https?:\/\/|data:image\/)/i.test(directUrl)) {
    out.push({ url: directUrl, mime, revisedPrompt })
  }
}

function extractTextAndImagesFromArray(
  arr: unknown[],
  textOut: string[],
  imgOut: AiExtractedImage[]
): void {
  for (const part of arr) {
    if (typeof part === 'string') {
      if (part) textOut.push(part)
      continue
    }
    if (!part || typeof part !== 'object') continue
    const p = part as Record<string, unknown>
    if (typeof p.text === 'string' && p.text) {
      textOut.push(p.text)
    }
    pushImageCandidate(imgOut, p)
  }
}

export function extractImagesFromJsonPayload(payload: unknown): AiExtractedImage[] {
  if (!payload || typeof payload !== 'object') return []
  const data = payload as Record<string, unknown>
  const out: AiExtractedImage[] = []

  // OpenAI `/images/generations` payload `{ data: [{ b64_json, url, revised_prompt }] }`
  if (Array.isArray(data.data)) {
    for (const item of data.data) pushImageCandidate(out, item)
  }

  // OpenAI Chat Completions / OpenRouter / Gemini-OpenAI-compat
  if (Array.isArray(data.choices)) {
    for (const ch of data.choices) {
      if (!ch || typeof ch !== 'object') continue
      const choice = ch as Record<string, unknown>
      for (const container of [choice.message, choice.delta]) {
        if (!container || typeof container !== 'object') continue
        const msg = container as Record<string, unknown>
        if (Array.isArray(msg.images)) {
          for (const img of msg.images) pushImageCandidate(out, img)
        }
        if (Array.isArray(msg.content)) {
          extractTextAndImagesFromArray(msg.content, [], out)
        }
        if (Array.isArray(msg.multi_mod_content)) {
          extractTextAndImagesFromArray(msg.multi_mod_content, [], out)
        }
        if (Array.isArray(msg.parts)) {
          extractTextAndImagesFromArray(msg.parts, [], out)
        }
      }
    }
  }

  // OpenAI Responses API `output`
  if (Array.isArray(data.output)) {
    for (const item of data.output) {
      if (!item || typeof item !== 'object') continue
      pushImageCandidate(out, item)
      const content = (item as { content?: unknown }).content
      if (Array.isArray(content)) {
        extractTextAndImagesFromArray(content, [], out)
      }
    }
  }

  // Anthropic / generic top-level `content`
  if (Array.isArray(data.content)) {
    extractTextAndImagesFromArray(data.content, [], out)
  }

  // Native Gemini `candidates[].content.parts`
  if (Array.isArray(data.candidates)) {
    for (const cand of data.candidates) {
      const parts = (cand as { content?: { parts?: unknown } })?.content?.parts
      if (Array.isArray(parts)) extractTextAndImagesFromArray(parts, [], out)
    }
  }

  return out
}

export function extractJsonResponseText(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return ''
  const data = payload as Record<string, unknown>
  const choices = data.choices
  if (Array.isArray(choices) && choices.length > 0) {
    const first = choices[0] as { message?: { content?: unknown; multi_mod_content?: unknown } }
    if (typeof first?.message?.content === 'string') return first.message.content
    if (Array.isArray(first?.message?.content)) {
      const parts: string[] = []
      extractTextAndImagesFromArray(first.message.content, parts, [])
      if (parts.length > 0) return parts.join('')
    }
    if (Array.isArray(first?.message?.multi_mod_content)) {
      const parts: string[] = []
      extractTextAndImagesFromArray(first.message.multi_mod_content, parts, [])
      if (parts.length > 0) return parts.join('')
    }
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

export function extractJsonReasoningText(payload: unknown): string {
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

export function extractJsonToolCalls(payload: unknown): AiToolCall[] {
  if (!payload || typeof payload !== 'object') return []
  const data = payload as Record<string, unknown>
  const out: AiToolCall[] = []

  // OpenAI Chat Completions tool_calls
  const choices = data.choices
  if (Array.isArray(choices) && choices.length > 0) {
    const msg = (choices[0] as { message?: { tool_calls?: unknown } })?.message
    if (Array.isArray(msg?.tool_calls)) {
      for (const tc of msg.tool_calls) {
        if (!tc || typeof tc !== 'object') continue
        const obj = tc as { id?: unknown; function?: { name?: unknown; arguments?: unknown } }
        const name = typeof obj.function?.name === 'string' ? obj.function.name : ''
        if (!name) continue
        out.push({
          id: typeof obj.id === 'string' && obj.id ? obj.id : `call_${out.length + 1}`,
          name,
          argumentsJson: typeof obj.function?.arguments === 'string' ? obj.function.arguments : '{}'
        })
      }
    }
  }

  // Anthropic Messages content tool_use blocks
  if (Array.isArray(data.content)) {
    for (const block of data.content) {
      if (!block || typeof block !== 'object') continue
      const b = block as { type?: unknown; id?: unknown; name?: unknown; input?: unknown }
      if (b.type === 'tool_use' && typeof b.name === 'string' && b.name) {
        out.push({
          id: typeof b.id === 'string' && b.id ? b.id : `toolu_${out.length + 1}`,
          name: b.name,
          argumentsJson: JSON.stringify(b.input ?? {})
        })
      }
    }
  }
  return out
}

export interface ParsedSseToolCallDelta {
  index: number
  id?: string
  name?: string
  argumentsDelta?: string
}

/**
 * Parses an incremental chunk of SSE lines (`data: {...}\n\n`), supporting:
 * - OpenAI-compatible Chat Completions (including `reasoning_content` / `reasoning` and `tool_calls`)
 * - OpenAI Responses API (`response.output_text.delta`, `response.reasoning_summary_text.delta`)
 * - Anthropic Messages API (`content_block_start`, `content_block_delta` text/thinking/input_json_delta, `message_stop`)
 */
export function parseSseBuffer(buffer: string): {
  deltas: string[]
  reasoningDeltas: string[]
  toolCallDeltas: ParsedSseToolCallDelta[]
  images: AiExtractedImage[]
  rest: string
  done: boolean
  usage?: AiTokenUsage
} {
  const normalized = buffer.replace(/\r\n/g, '\n')
  const parts = normalized.split('\n')
  const rest = parts.pop() ?? ''
  const deltas: string[] = []
  const reasoningDeltas: string[] = []
  const toolCallDeltas: ParsedSseToolCallDelta[] = []
  const images: AiExtractedImage[] = []
  let done = false
  let usage: AiTokenUsage | undefined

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
        index?: number
        item?: Record<string, unknown>
        content_block?: { type?: string; id?: string; name?: string }
        delta?:
          | string
          | { type?: string; text?: string; thinking?: string; partial_json?: string }
        usage?: unknown
        usageMetadata?: unknown
        x_groq?: { usage?: unknown }
        message?: { usage?: unknown }
        response?: { usage?: unknown; output?: unknown[] }
        choices?: Array<{
          delta?: {
            content?: unknown
            images?: unknown[]
            multi_mod_content?: unknown[]
            parts?: unknown[]
            reasoning_content?: string | null
            reasoning?: string | null
            tool_calls?: Array<{
              index?: number
              id?: string
              function?: { name?: string; arguments?: string }
            }>
          }
          message?: {
            content?: unknown
            images?: unknown[]
            multi_mod_content?: unknown[]
            parts?: unknown[]
            reasoning_content?: string | null
            reasoning?: string | null
          }
        }>
      }

      usage = mergeAiUsage(usage, extractUsageObject(json.usage))
      usage = mergeAiUsage(usage, extractUsageObject(json.usageMetadata))
      usage = mergeAiUsage(usage, extractUsageObject(json.x_groq?.usage))
      usage = mergeAiUsage(usage, extractUsageObject(json.message?.usage))
      usage = mergeAiUsage(usage, extractUsageObject(json.response?.usage))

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
      if (json.type === 'response.output_item.done' && json.item) {
        pushImageCandidate(images, json.item)
        continue
      }
      if (json.type === 'response.completed') {
        if (Array.isArray(json.response?.output)) {
          for (const outItem of json.response.output) {
            pushImageCandidate(images, outItem)
          }
        }
        done = true
        continue
      }

      // Anthropic Messages SSE events
      if (
        json.type === 'content_block_start' &&
        json.content_block?.type === 'tool_use' &&
        typeof json.content_block.name === 'string'
      ) {
        toolCallDeltas.push({
          index: typeof json.index === 'number' ? json.index : 0,
          id: json.content_block.id,
          name: json.content_block.name
        })
        continue
      }
      if (json.type === 'content_block_delta' && json.delta && typeof json.delta === 'object') {
        if (json.delta.type === 'text_delta' && typeof json.delta.text === 'string' && json.delta.text) {
          deltas.push(json.delta.text)
        } else if (
          json.delta.type === 'thinking_delta' &&
          typeof json.delta.thinking === 'string' &&
          json.delta.thinking
        ) {
          reasoningDeltas.push(json.delta.thinking)
        } else if (
          json.delta.type === 'input_json_delta' &&
          typeof json.delta.partial_json === 'string'
        ) {
          toolCallDeltas.push({
            index: typeof json.index === 'number' ? json.index : 0,
            argumentsDelta: json.delta.partial_json
          })
        }
        continue
      }
      if (json.type === 'message_stop') {
        done = true
        continue
      }

      // OpenAI-compatible Chat Completions (including multimodal image deltas)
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
      } else if (Array.isArray(content)) {
        extractTextAndImagesFromArray(content, deltas, images)
      }
      const deltaImages = choice?.delta?.images ?? choice?.message?.images
      if (Array.isArray(deltaImages)) {
        for (const img of deltaImages) pushImageCandidate(images, img)
      }
      const multiMod =
        choice?.delta?.multi_mod_content ??
        choice?.message?.multi_mod_content ??
        choice?.delta?.parts ??
        choice?.message?.parts
      if (Array.isArray(multiMod)) {
        extractTextAndImagesFromArray(multiMod, deltas, images)
      }
      if (Array.isArray(choice?.delta?.tool_calls)) {
        for (const tc of choice.delta.tool_calls) {
          toolCallDeltas.push({
            index: typeof tc.index === 'number' ? tc.index : 0,
            id: tc.id,
            name: tc.function?.name,
            argumentsDelta: tc.function?.arguments
          })
        }
      }
    } catch {
      // ignore malformed partial JSON event cleanly
    }
  }

  return { deltas, reasoningDeltas, toolCallDeltas, images, rest, done, usage }
}

export function humanizeAiHttpError(status: number, bodyText: string, baseUrl: string): string {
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

export interface ModelDiscoveryCandidate {
  modelsUrl: string
  resolvedBaseUrl: string
  kind: 'openai' | 'ollama'
}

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

export function parseModelsResponse(payload: unknown): AiModelOption[] {
  if (!payload || typeof payload !== 'object') return []

  const rawItems: unknown[] = Array.isArray(payload)
    ? payload
    : Array.isArray((payload as { data?: unknown }).data)
      ? (payload as { data: unknown[] }).data
      : Array.isArray((payload as { models?: unknown }).models)
        ? (payload as { models: unknown[] }).models
        : Array.isArray((payload as { data?: { data?: unknown } }).data?.data)
          ? (payload as { data: { data: unknown[] } }).data.data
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

export interface StreamAiParams {
  provider?: AiProviderPreset
  baseUrl: string
  apiKey: string
  model: string
  temperature: number
  maxOutputTokens?: number
  reasoningEffort?: AiReasoningEffort
  responseFormat?: 'json_object'
  tools?: AiToolDefinition[]
  messages: AiChatMessage[]
  signal?: AbortSignal
  connectTimeoutMs?: number
  idleTimeoutMs?: number
  maxRetries?: number
  onDelta: (delta: string) => void
  onReasoningDelta?: (delta: string) => void
  onImages?: (images: AiExtractedImage[]) => void
  onUsage?: (usage: AiTokenUsage) => void
  onToolCalls?: (calls: AiToolCall[]) => void
  fetchFn?: AiFetchFn
}

export type FetchModelsResult = AiFetchModelsResult
