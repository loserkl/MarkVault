import type {
  AiChatMessage,
  AiConfig,
  AiFetchModelsResult,
  AiGeneratedImageItem,
  AiImageAspectRatio,
  AiImageGenerationResult,
  AiImageStylePreset,
  AiModelTier,
  AiProviderPreset,
  AiReasoningEffort,
  AiTokenUsage,
  AiToolCall
} from '../../shared/types'
import { redactForcedSecrets, redactSensitiveForAi } from '../../shared/ai/hosts'
import { resolveAiRoute } from '../../shared/ai/routing'
import { estimateMessagesTokens, estimateTokens } from '../../shared/ai/tokens'
import {
  buildAiAuthHeaders,
  buildModelsDiscoveryCandidates,
  extractAiErrorDetail,
  extractImagesFromJsonPayload,
  extractJsonReasoningText,
  extractJsonResponseText,
  extractJsonToolCalls,
  extractUsageObject,
  humanizeAiHttpError,
  mergeAiUsage,
  parseModelsResponse,
  parseSseBuffer,
  resolveFetch,
  type AiExtractedImage,
  type AiFetchFn,
  type AiToolDefinition,
  type StreamAiParams
} from './providers/types'
import { buildChatCompletionsUrl, buildOpenAiChatBody, embedOpenAiCompatible } from './providers/openaiChat'
import {
  generateAiImagesRaw,
  materializeExtractedImage,
  sanitizeImageAlt,
  type SaveVaultAttachmentFn
} from './providers/openaiImages'
import {
  buildResponsesBody,
  buildResponsesUrl,
  shouldFallbackToResponses,
  shouldPreferResponsesApi
} from './providers/openaiResponses'
import { buildAnthropicBody, buildAnthropicMessagesUrl, isAnthropicEndpoint } from './providers/anthropic'
import { embedOllamaNative, isOllamaEndpoint } from './providers/ollama'
import { recordAiUsage } from './usageLedger'

export const DEFAULT_CONNECT_TIMEOUT_MS = 20_000
export const DEFAULT_IDLE_TIMEOUT_MS = 45_000
export const DEFAULT_MAX_RETRIES = 2
export const MAX_CONCURRENT_PER_PROFILE = 3

/**
 * Per-profile FIFO concurrency limiter (max 3 concurrent requests per profile).
 * Aborting while waiting immediately rejects without holding a slot.
 */
class ProfileConcurrencyLimiter {
  private readonly active = new Map<string, number>()
  private readonly queues = new Map<string, Array<() => void>>()

  constructor(private readonly maxPerProfile = MAX_CONCURRENT_PER_PROFILE) {}

  async acquire(profileKey: string, signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) {
      throw new Error('已停止生成')
    }
    const key = profileKey || 'default'
    const current = this.active.get(key) ?? 0
    if (current < this.maxPerProfile) {
      this.active.set(key, current + 1)
      return () => this.release(key)
    }

    await new Promise<void>((resolve, reject) => {
      const queue = this.queues.get(key) ?? []
      const onGrant = () => {
        if (signal) signal.removeEventListener('abort', onAbort)
        resolve()
      }
      const onAbort = () => {
        const q = this.queues.get(key)
        if (q) {
          const idx = q.indexOf(onGrant)
          if (idx >= 0) q.splice(idx, 1)
          if (q.length === 0) this.queues.delete(key)
        }
        reject(new Error('已停止生成'))
      }
      if (signal) signal.addEventListener('abort', onAbort, { once: true })
      queue.push(onGrant)
      this.queues.set(key, queue)
    })

    this.active.set(key, (this.active.get(key) ?? 0) + 1)
    return () => this.release(key)
  }

  private release(key: string): void {
    const next = Math.max(0, (this.active.get(key) ?? 1) - 1)
    if (next === 0) this.active.delete(key)
    else this.active.set(key, next)
    const q = this.queues.get(key)
    if (q && q.length > 0) {
      const grant = q.shift()!
      if (q.length === 0) this.queues.delete(key)
      grant()
    }
  }
}

export const defaultAiLimiter = new ProfileConcurrencyLimiter()

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null
  const trimmed = headerVal.trim()
  const secs = Number(trimmed)
  if (Number.isFinite(secs) && secs >= 0) {
    return Math.min(15_000, Math.round(secs * 1000))
  }
  const dateMs = Date.parse(trimmed)
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now()
    if (delta > 0) return Math.min(15_000, delta)
  }
  return null
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('已停止生成'))
      return
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new Error('已停止生成'))
    }
    if (signal) signal.addEventListener('abort', onAbort, { once: true })
  })
}

export interface ResolvedAiTarget {
  profileId: string
  provider: AiProviderPreset
  baseUrl: string
  model: string
  apiKey: string
  temperature: number
  systemPrompt: string
  maxOutputTokens?: number
  contextWindow?: number
  connectTimeoutMs: number
  idleTimeoutMs: number
  isLocal: boolean
}

/**
 * Resolves the effective profile, model, credentials, and timeouts from config + tier routing + overrides.
 * Enforces `features.localOnly` privacy mode before any outbound request leaves the app.
 */
export function resolveAiTarget(params: {
  config: AiConfig
  getDecryptedKey: (profileId?: string) => string
  tier?: AiModelTier
  profileId?: string
  model?: string
  temperature?: number
}): ResolvedAiTarget {
  const { config } = params
  const { profile: targetProfile, provider, baseUrl, model, isLocal, allowKeyless } = resolveAiRoute(config, params)
  const temperature = params.temperature ?? targetProfile?.temperature ?? config.temperature
  const systemPrompt = targetProfile?.systemPrompt ?? config.systemPrompt
  const apiKey = params.getDecryptedKey(targetProfile?.id)

  if (config.features?.localOnly && !isLocal) {
    throw new Error('已开启「仅使用本地模型」隐私模式，已拦截远端 AI 请求。请切换到本地 Ollama 或在设置中关闭此限制。')
  }

  if (!allowKeyless && !apiKey) {
    throw new Error('尚未配置 AI API Key，请先在「设置 → AI 模型」中填写')
  }

  return {
    profileId: targetProfile?.id ?? 'default',
    provider,
    baseUrl,
    model,
    apiKey,
    temperature,
    systemPrompt,
    maxOutputTokens: targetProfile?.maxOutputTokens,
    contextWindow: targetProfile?.contextWindow,
    connectTimeoutMs: targetProfile?.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS,
    idleTimeoutMs: targetProfile?.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS,
    isLocal
  }
}

export function applyOutboundRedaction(
  messages: readonly AiChatMessage[],
  enabled: boolean,
  isLocalEndpoint: boolean
): { messages: AiChatMessage[]; redactedCount: number } {
  const fullMask = enabled && !isLocalEndpoint
  let redactedCount = 0
  const next: AiChatMessage[] = messages.map((m) => {
    // Always redact across system, user, assistant, and tool messages so injected note/secret content
    // in system prompts can never bypass forced-secret or outbound sensitive redaction.
    const applyMask = (raw: string) =>
      fullMask ? redactSensitiveForAi(raw) : redactForcedSecrets(raw)
    if (typeof m.content === 'string') {
      const r = applyMask(m.content)
      redactedCount += r.redactedCount
      return r.redactedCount > 0 ? { ...m, content: r.text } : m
    }
    const parts = m.content.map((part) => {
      if (part.type !== 'text') return part
      const r = applyMask(part.text)
      redactedCount += r.redactedCount
      return r.redactedCount > 0 ? { ...part, text: r.text } : part
    })
    return { ...m, content: parts }
  })
  return { messages: next, redactedCount }
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504
}

/**
 * Core streaming client with:
 * - OpenAI Chat, OpenAI Responses fallback, Anthropic Messages, Ollama
 * - Pre-first-token retry with exponential backoff + Retry-After on 429/5xx/transient network errors
 * - Connect timeout (default 20s) and stream idle timeout (default 45s)
 * - Tool call delta assembly (OpenAI tool_calls & Anthropic tool_use)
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

  const headers = buildAiAuthHeaders({
    useAnthropic,
    apiKey: params.apiKey,
    contentType: 'application/json',
    accept: 'text/event-stream'
  })

  const connectTimeoutMs = Math.max(1000, params.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS)
  const idleTimeoutMs = Math.max(1000, params.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS)
  const maxRetries = Math.max(0, params.maxRetries ?? DEFAULT_MAX_RETRIES)

  const sendPostOnce = async (url: string, body: Record<string, unknown>): Promise<Response> => {
    const attemptController = new AbortController()
    let timedOut = false
    const onParentAbort = () => attemptController.abort()
    if (params.signal) {
      if (params.signal.aborted) throw new Error('已停止生成')
      params.signal.addEventListener('abort', onParentAbort, { once: true })
    }
    const connectTimer = setTimeout(() => {
      timedOut = true
      attemptController.abort()
    }, connectTimeoutMs)
    try {
      const res = await doFetch(url, {
        method: 'POST',
        headers,
        signal: attemptController.signal,
        body: JSON.stringify(body)
      })
      clearTimeout(connectTimer)
      return res
    } catch (err) {
      clearTimeout(connectTimer)
      if (params.signal?.aborted) {
        throw new Error('已停止生成')
      }
      if (timedOut) {
        const timeoutErr = new Error(`连接超时（${Math.round(connectTimeoutMs / 1000)} 秒无响应）`)
        ;(timeoutErr as Error & { retryable?: boolean }).retryable = true
        throw timeoutErr
      }
      const isLocal = url.includes('127.0.0.1') || url.includes('localhost')
      if (isLocal) {
        throw new Error('无法连接到本机 AI 服务，请确认本地服务已启动')
      }
      const netErr = new Error(`网络连接失败：${err instanceof Error ? err.message : String(err)}`)
      ;(netErr as Error & { retryable?: boolean }).retryable = true
      throw netErr
    } finally {
      if (params.signal) params.signal.removeEventListener('abort', onParentAbort)
    }
  }

  const sendPostWithRetry = async (url: string, body: Record<string, unknown>): Promise<Response> => {
    let attempt = 0
    while (true) {
      try {
        const res = await sendPostOnce(url, body)
        if (!res.ok && isRetryableStatus(res.status) && attempt < maxRetries) {
          const retryAfter = parseRetryAfterMs(res.headers.get('retry-after'))
          // Drain body to avoid leaking connection sockets
          await res.text().catch(() => '')
          const backoff = retryAfter ?? Math.min(4000, 450 * Math.pow(2, attempt))
          attempt++
          await sleepAbortable(backoff, params.signal)
          continue
        }
        return res
      } catch (err) {
        const retryable = Boolean((err as Error & { retryable?: boolean })?.retryable)
        if (retryable && attempt < maxRetries && !params.signal?.aborted) {
          const backoff = Math.min(4000, 450 * Math.pow(2, attempt))
          attempt++
          await sleepAbortable(backoff, params.signal)
          continue
        }
        throw err
      }
    }
  }

  let res: Response
  if (useAnthropic) {
    res = await sendPostWithRetry(
      endpoint,
      buildAnthropicBody({
        model,
        messages: params.messages,
        temperature: params.temperature,
        maxTokens: params.maxOutputTokens ?? 4096,
        reasoningEffort: params.reasoningEffort,
        stream: true,
        tools: params.tools
      })
    )
    if (!res.ok && params.reasoningEffort && params.reasoningEffort !== 'auto') {
      const errText = await res.text().catch(() => '')
      if (res.status === 400 && /thinking|budget_tokens/i.test(errText)) {
        res = await sendPostWithRetry(
          endpoint,
          buildAnthropicBody({
            model,
            messages: params.messages,
            temperature: params.temperature,
            maxTokens: params.maxOutputTokens ?? 4096,
            stream: true,
            tools: params.tools
          })
        )
      } else {
        throw new Error(humanizeAiHttpError(res.status, errText, endpoint))
      }
    }
  } else if (preferResponses) {
    res = await sendPostWithRetry(
      endpoint,
      buildResponsesBody({
        model,
        messages: params.messages,
        stream: true,
        maxTokens: params.maxOutputTokens,
        reasoningEffort: params.reasoningEffort
      })
    )
    if (!res.ok && params.reasoningEffort && params.reasoningEffort !== 'auto') {
      const errText = await res.text().catch(() => '')
      if (res.status === 400 && /reasoning|effort/i.test(errText)) {
        res = await sendPostWithRetry(
          endpoint,
          buildResponsesBody({
            model,
            messages: params.messages,
            stream: true,
            maxTokens: params.maxOutputTokens
          })
        )
      } else {
        throw new Error(humanizeAiHttpError(res.status, errText, endpoint))
      }
    }
  } else {
    const chatBody = buildOpenAiChatBody({
      model,
      messages: params.messages,
      temperature: params.temperature,
      maxTokens: params.maxOutputTokens,
      reasoningEffort: params.reasoningEffort,
      stream: true,
      responseFormat: params.responseFormat,
      tools: params.tools
    })
    res = await sendPostWithRetry(endpoint, chatBody)

    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      if (
        res.status === 400 &&
        /stream_options|include_usage/i.test(errText)
      ) {
        const retryBody = buildOpenAiChatBody({
          model,
          messages: params.messages,
          temperature: params.temperature,
          maxTokens: params.maxOutputTokens,
          reasoningEffort: params.reasoningEffort,
          stream: true,
          includeUsage: false,
          responseFormat: params.responseFormat,
          tools: params.tools
        })
        res = await sendPostWithRetry(endpoint, retryBody)
      } else if (
        res.status === 400 &&
        params.reasoningEffort &&
        params.reasoningEffort !== 'auto' &&
        /reasoning_effort|reasoning|unknown.*param|unrecognized|extra_forbidden/i.test(errText)
      ) {
        const retryBody = buildOpenAiChatBody({
          model,
          messages: params.messages,
          temperature: params.temperature,
          maxTokens: params.maxOutputTokens,
          stream: true,
          includeUsage: false,
          responseFormat: params.responseFormat,
          tools: params.tools
        })
        res = await sendPostWithRetry(endpoint, retryBody)
      } else if (res.status === 400 && /modalit/i.test(errText)) {
        const retryBody = buildOpenAiChatBody({
          model,
          messages: params.messages,
          temperature: params.temperature,
          maxTokens: params.maxOutputTokens,
          reasoningEffort: params.reasoningEffort,
          stream: true,
          includeImageModality: false,
          responseFormat: params.responseFormat,
          tools: params.tools
        })
        res = await sendPostWithRetry(endpoint, retryBody)
      } else if (res.status === 400 && /temperature/i.test(errText)) {
        const retryBody = buildOpenAiChatBody({
          model,
          messages: params.messages,
          maxTokens: params.maxOutputTokens,
          reasoningEffort: params.reasoningEffort,
          stream: true,
          responseFormat: params.responseFormat,
          tools: params.tools
        })
        res = await sendPostWithRetry(endpoint, retryBody)
      } else if (res.status === 400 && /response_format/i.test(errText) && params.responseFormat) {
        const retryBody = buildOpenAiChatBody({
          model,
          messages: params.messages,
          temperature: params.temperature,
          maxTokens: params.maxOutputTokens,
          reasoningEffort: params.reasoningEffort,
          stream: true,
          tools: params.tools
        })
        res = await sendPostWithRetry(endpoint, retryBody)
      } else if (shouldFallbackToResponses(res.status, errText)) {
        const responsesEndpoint = buildResponsesUrl(params.baseUrl)
        const fallbackRes = await sendPostWithRetry(
          responsesEndpoint,
          buildResponsesBody({
            model,
            messages: params.messages,
            stream: true,
            maxTokens: params.maxOutputTokens,
            reasoningEffort: params.reasoningEffort
          })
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
    const images = extractImagesFromJsonPayload(data)
    if (images.length > 0) params.onImages?.(images)
    const toolCalls = extractJsonToolCalls(data)
    if (toolCalls.length > 0) params.onToolCalls?.(toolCalls)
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
  const toolAcc = new Map<number, { id: string; name: string; argumentsJson: string }>()
  const seenImageKeys = new Set<string>()
  const emitUniqueImages = (imgs: AiExtractedImage[]) => {
    if (imgs.length === 0) return
    const fresh: AiExtractedImage[] = []
    for (const img of imgs) {
      const rawKey = img.url ? `u:${img.url.slice(0, 128)}:${img.url.length}` : img.b64Json ? `b:${img.b64Json.slice(0, 128)}:${img.b64Json.length}` : ''
      if (!rawKey || seenImageKeys.has(rawKey)) continue
      seenImageKeys.add(rawKey)
      fresh.push(img)
    }
    if (fresh.length > 0) {
      params.onImages?.(fresh)
    }
  }

  const recordUsage = (u?: AiTokenUsage) => {
    const merged = mergeAiUsage(latestUsage, u)
    if (merged && merged !== latestUsage) {
      latestUsage = merged
      params.onUsage?.(merged)
    }
  }

  const applyToolDeltas = (
    deltas: Array<{ index: number; id?: string; name?: string; argumentsDelta?: string }>
  ) => {
    for (const d of deltas) {
      const prev = toolAcc.get(d.index) ?? {
        id: d.id || `call_${d.index + 1}`,
        name: d.name || '',
        argumentsJson: ''
      }
      if (d.id) prev.id = d.id
      if (d.name) prev.name = d.name
      if (d.argumentsDelta) prev.argumentsJson += d.argumentsDelta
      toolAcc.set(d.index, prev)
    }
  }

  const readWithIdleTimeout = async (): Promise<ReadableStreamReadResult<Uint8Array>> => {
    let idleTimer: ReturnType<typeof setTimeout> | null = null
    let timedOutError: Error | null = null
    let onAbort: (() => void) | null = null
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      idleTimer = setTimeout(() => {
        timedOutError = new Error(
          `生成空闲超时（${Math.round(idleTimeoutMs / 1000)} 秒无新内容），可点击重试`
        )
        reject(timedOutError)
        void reader.cancel().catch(() => {})
      }, idleTimeoutMs)
    })
    const abortPromise = params.signal
      ? new Promise<never>((_resolve, reject) => {
          if (params.signal?.aborted) {
            reject(new Error('已停止生成'))
            void reader.cancel().catch(() => {})
            return
          }
          onAbort = () => {
            reject(new Error('已停止生成'))
            void reader.cancel().catch(() => {})
          }
          params.signal?.addEventListener('abort', onAbort, { once: true })
          void timeoutPromise.catch(() => {})
        })
      : null

    try {
      const racers: Array<Promise<ReadableStreamReadResult<Uint8Array>>> = [reader.read(), timeoutPromise]
      if (abortPromise) racers.push(abortPromise)
      const res = await Promise.race(racers)
      if (timedOutError) throw timedOutError
      return res
    } catch (err) {
      if (timedOutError) throw timedOutError
      if (params.signal?.aborted) throw new Error('已停止生成')
      throw err
    } finally {
      if (idleTimer) clearTimeout(idleTimer)
      if (onAbort && params.signal) {
        params.signal.removeEventListener('abort', onAbort)
      }
    }
  }

  try {
    while (true) {
      const { value, done } = await readWithIdleTimeout()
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
      if (parsed.images.length > 0) {
        emitUniqueImages(parsed.images)
      }
      if (parsed.toolCallDeltas.length > 0) {
        applyToolDeltas(parsed.toolCallDeltas)
      }
      recordUsage(parsed.usage)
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
      if (tail.images.length > 0) {
        emitUniqueImages(tail.images)
      }
      if (tail.toolCallDeltas.length > 0) {
        applyToolDeltas(tail.toolCallDeltas)
      }
      recordUsage(tail.usage)
    }
  } finally {
    reader.releaseLock()
  }

  if (toolAcc.size > 0) {
    const calls: AiToolCall[] = Array.from(toolAcc.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, v]) => v)
      .filter((v) => v.name.trim().length > 0)
    if (calls.length > 0) {
      params.onToolCalls?.(calls)
    }
  }

  return fullText
}

export async function fetchAiModels(params: {
  baseUrl: string
  apiKey?: string
  provider?: AiProviderPreset
  fetchFn?: AiFetchFn
}): Promise<AiFetchModelsResult> {
  const started = Date.now()
  const doFetch = resolveFetch(params.fetchFn)
  let candidates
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

  const useAnthropic = isAnthropicEndpoint(params.baseUrl, params.provider)
  const headers = buildAiAuthHeaders({
    useAnthropic,
    apiKey: params.apiKey,
    accept: 'application/json'
  })
  const cleanKey = (params.apiKey || '').trim()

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

    const headers = buildAiAuthHeaders({
      useAnthropic,
      apiKey: params.apiKey,
      contentType: 'application/json'
    })
    const probeMessages: AiChatMessage[] = [{ role: 'user', content: '回复OK' }]

    if (useAnthropic) {
      const anthropicEndpoint = buildAnthropicMessagesUrl(params.baseUrl)
      const res = await doFetch(anthropicEndpoint, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify(
          buildAnthropicBody({ model, messages: probeMessages, maxTokens: 16, stream: false })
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
      body: JSON.stringify({ model, messages: probeMessages, max_tokens: 16, stream: false })
    })

    if (!res.ok) {
      const txt = await res.text().catch(() => '')
      if (res.status === 400 && /max_tokens|max_completion_tokens/i.test(txt)) {
        res = await doFetch(endpoint, {
          method: 'POST',
          headers,
          signal: controller.signal,
          body: JSON.stringify({ model, messages: probeMessages, stream: false })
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

export async function embedAiTexts(params: {
  target: ResolvedAiTarget
  texts: string[]
  redactSensitive: boolean
  signal?: AbortSignal
  fetchFn?: AiFetchFn
  usageDir?: string
  surface?: string
}): Promise<number[][]> {
  const started = Date.now()
  const release = await defaultAiLimiter.acquire(params.target.profileId, params.signal)
  try {
    const texts = params.redactSensitive && !params.target.isLocal
      ? params.texts.map((text) => redactSensitiveForAi(text).text)
      : params.texts.map((text) => redactForcedSecrets(text).text)
    const vectors = isOllamaEndpoint(params.target.baseUrl, params.target.provider)
      ? await embedOllamaNative({
          baseUrl: params.target.baseUrl,
          model: params.target.model,
          texts,
          signal: params.signal,
          fetchFn: params.fetchFn
        })
      : await embedOpenAiCompatible({
          baseUrl: params.target.baseUrl,
          apiKey: params.target.apiKey,
          model: params.target.model,
          texts,
          signal: params.signal,
          fetchFn: params.fetchFn
        })

    if (params.usageDir) {
      const approxChars = texts.reduce((acc, s) => acc + s.length, 0)
      const approxTokens = Math.max(1, Math.ceil(approxChars / 2))
      recordAiUsage(params.usageDir, {
        ts: Date.now(),
        capability: 'kb.embed',
        surface: params.surface ?? 'index',
        profileId: params.target.profileId,
        model: params.target.model,
        promptTokens: approxTokens,
        completionTokens: 0,
        totalTokens: approxTokens,
        elapsedMs: Date.now() - started,
        ok: true
      })
    }
    return vectors
  } finally {
    release()
  }
}

/**
 * High-level gateway stream call: applies concurrency queue, redaction, usage ledger recording.
 */
export async function runGatewayStream(params: {
  target: ResolvedAiTarget
  messages: AiChatMessage[]
  capability?: string
  surface?: string
  redactSensitive?: boolean
  maxOutputTokens?: number
  reasoningEffort?: AiReasoningEffort
  responseFormat?: 'json_object'
  tools?: AiToolDefinition[]
  signal?: AbortSignal
  fetchFn?: AiFetchFn
  usageDir?: string
  onDelta: (delta: string) => void
  onReasoningDelta?: (delta: string) => void
  onImages?: (images: AiExtractedImage[]) => void
  onUsage?: (usage: AiTokenUsage) => void
  onToolCalls?: (calls: AiToolCall[]) => void
}): Promise<{
  text: string
  reasoning: string
  images: AiExtractedImage[]
  toolCalls: AiToolCall[]
  usage?: AiTokenUsage
  elapsedMs: number
}> {
  const startedAt = Date.now()
  const release = await defaultAiLimiter.acquire(params.target.profileId, params.signal)
  let fullText = ''
  let fullReasoning = ''
  let latestUsage: AiTokenUsage | undefined
  let capturedToolCalls: AiToolCall[] = []
  const capturedImages: AiExtractedImage[] = []
  let ok = false

  const { messages: safeMessages } = applyOutboundRedaction(
    params.messages,
    Boolean(params.redactSensitive),
    params.target.isLocal
  )

  const resolveFinalUsage = (includeEstimatedFallback: boolean): AiTokenUsage | undefined => {
    const hasReportedTokens = Boolean(
      latestUsage &&
        ((latestUsage.promptTokens ?? 0) > 0 ||
          (latestUsage.completionTokens ?? 0) > 0 ||
          (latestUsage.totalTokens ?? 0) > 0)
    )
    if (hasReportedTokens && latestUsage) {
      const promptTokens = latestUsage.promptTokens ?? 0
      const completionTokens = latestUsage.completionTokens ?? 0
      return {
        promptTokens,
        completionTokens,
        totalTokens: latestUsage.totalTokens ?? promptTokens + completionTokens
      }
    }
    if (!includeEstimatedFallback) return undefined
    const promptTokens = estimateMessagesTokens(safeMessages)
    const completionTokens = estimateTokens(
      fullText + (fullReasoning ? `\n${fullReasoning}` : '')
    )
    return {
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens
    }
  }

  let emittedFinalUsage: AiTokenUsage | undefined

  try {
    const text = await streamAiChatCompletion({
      provider: params.target.provider,
      baseUrl: params.target.baseUrl,
      apiKey: params.target.apiKey,
      model: params.target.model,
      temperature: params.target.temperature,
      maxOutputTokens: params.maxOutputTokens ?? params.target.maxOutputTokens,
      reasoningEffort: params.reasoningEffort,
      responseFormat: params.responseFormat,
      tools: params.tools,
      messages: safeMessages,
      signal: params.signal,
      connectTimeoutMs: params.target.connectTimeoutMs,
      idleTimeoutMs: params.target.idleTimeoutMs,
      fetchFn: params.fetchFn,
      onDelta: (d) => {
        fullText += d
        params.onDelta(d)
      },
      onReasoningDelta: (r) => {
        fullReasoning += r
        params.onReasoningDelta?.(r)
      },
      onImages: (imgs) => {
        capturedImages.push(...imgs)
        params.onImages?.(imgs)
      },
      onUsage: (u) => {
        latestUsage = u
        params.onUsage?.(u)
      },
      onToolCalls: (calls) => {
        capturedToolCalls = calls
        params.onToolCalls?.(calls)
      }
    })
    if (!fullText && text) fullText = text
    ok = true
    emittedFinalUsage = resolveFinalUsage(true)
    if (emittedFinalUsage && !latestUsage) {
      latestUsage = emittedFinalUsage
      params.onUsage?.(emittedFinalUsage)
    }
    return {
      text,
      reasoning: fullReasoning,
      images: capturedImages,
      toolCalls: capturedToolCalls,
      usage: emittedFinalUsage,
      elapsedMs: Date.now() - startedAt
    }
  } finally {
    release()
    if (params.usageDir) {
      const ledgerUsage =
        emittedFinalUsage ??
        resolveFinalUsage(ok || fullText.length > 0 || fullReasoning.length > 0)
      const promptTokens = ledgerUsage?.promptTokens ?? 0
      const completionTokens = ledgerUsage?.completionTokens ?? 0
      const totalTokens = ledgerUsage?.totalTokens ?? promptTokens + completionTokens
      recordAiUsage(params.usageDir, {
        ts: Date.now(),
        capability: params.capability || 'chat',
        surface: params.surface || 'panel',
        profileId: params.target.profileId,
        model: params.target.model,
        promptTokens,
        completionTokens,
        totalTokens,
        elapsedMs: Date.now() - startedAt,
        ok
      })
    }
  }
}

/**
 * High-level gateway image generation: applies concurrency limit, sensitive redaction,
 * Vault attachment persistence, Markdown assembly, and usage ledger tracking.
 */
export async function runGatewayImageGeneration(params: {
  target: ResolvedAiTarget
  prompt: string
  aspectRatio?: AiImageAspectRatio
  style?: AiImageStylePreset
  quality?: 'standard' | 'hd'
  count?: number
  surface?: string
  redactSensitive?: boolean
  saveAttachment?: SaveVaultAttachmentFn
  signal?: AbortSignal
  fetchFn?: AiFetchFn
  usageDir?: string
}): Promise<AiImageGenerationResult> {
  const startedAt = Date.now()
  const release = await defaultAiLimiter.acquire(params.target.profileId, params.signal)
  let ok = false
  const safePrompt =
    params.redactSensitive && !params.target.isLocal
      ? redactSensitiveForAi(params.prompt).text
      : redactForcedSecrets(params.prompt).text
  try {
    const raw = await generateAiImagesRaw({
      baseUrl: params.target.baseUrl,
      apiKey: params.target.apiKey,
      model: params.target.model,
      prompt: safePrompt,
      aspectRatio: params.aspectRatio,
      style: params.style,
      quality: params.quality,
      count: params.count,
      connectTimeoutMs: params.target.connectTimeoutMs,
      signal: params.signal,
      fetchFn: params.fetchFn
    })

    const images: AiGeneratedImageItem[] = []
    for (const extracted of raw.images) {
      const item = await materializeExtractedImage({
        image: extracted,
        alt: sanitizeImageAlt(params.prompt),
        saveAttachment: params.saveAttachment,
        fetchFn: params.fetchFn,
        signal: params.signal
      })
      if (item) images.push(item)
    }

    if (images.length === 0) {
      throw new Error('图片生成完成，但未能解析出可展示的图片内容')
    }

    const mdLines = images.map((img) => `![${img.alt}](${img.relPath || img.url})`)
    const revisedNote = raw.revisedPrompt?.trim()
      ? `\n\n> 画面提示词：${raw.revisedPrompt.trim()}`
      : ''
    const extraText =
      raw.text?.trim() && !raw.text.includes('![') && !raw.text.includes('data:image/')
        ? `\n\n${raw.text.trim()}`
        : ''

    ok = true
    return {
      ok: true,
      images,
      markdown: `${mdLines.join('\n\n')}${revisedNote}${extraText}`,
      revisedPrompt: raw.revisedPrompt,
      model: params.target.model,
      elapsedMs: Date.now() - startedAt
    }
  } catch (err) {
    return {
      ok: false,
      images: [],
      markdown: '',
      model: params.target.model,
      elapsedMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : String(err)
    }
  } finally {
    release()
    if (params.usageDir) {
      const promptTokens = estimateTokens(safePrompt)
      recordAiUsage(params.usageDir, {
        ts: Date.now(),
        capability: 'media.generate-image',
        surface: params.surface || 'panel',
        profileId: params.target.profileId,
        model: params.target.model,
        promptTokens,
        completionTokens: 0,
        totalTokens: promptTokens,
        elapsedMs: Date.now() - startedAt,
        ok
      })
    }
  }
}
