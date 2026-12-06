import type { AiChatMessage } from '../../shared/types'
export { AI_PROVIDER_PRESETS, getAiProviderPreset, type AiProviderPresetMeta } from '../../shared/aiPresets'

export function validateAiBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '')
  if (!trimmed) throw new Error('请填写 AI 接口 Base URL')
  const parsed = URL.parse(trimmed)
  if (!parsed) throw new Error('AI 接口地址格式无效')
  const isLocal =
    parsed.hostname === 'localhost' ||
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === '::1'
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
    throw new Error('远程 AI 接口必须使用 https://（仅本机 Ollama 允许 http://127.0.0.1）')
  }
  if (parsed.username || parsed.password) {
    throw new Error('请勿将密钥写入 URL，请填写在 API Key 字段中')
  }
  return trimmed
}

export function buildChatCompletionsUrl(baseUrl: string): string {
  const clean = validateAiBaseUrl(baseUrl)
  if (/\/chat\/completions$/i.test(clean)) return clean
  return `${clean}/chat/completions`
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
