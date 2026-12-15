import type { AiModelOption } from '../../../shared/types'
import { humanizeAiHttpError, parseModelsResponse, resolveFetch, validateAiBaseUrl, type AiFetchFn } from './types'

export const DEFAULT_OLLAMA_ORIGIN = 'http://127.0.0.1:11434'

export function isOllamaEndpoint(baseUrl: string, provider?: string): boolean {
  if (provider === 'ollama') return true
  const parsed = URL.parse(baseUrl.trim())
  if (!parsed) return false
  return parsed.port === '11434' || /\/api\/(?:tags|embed|chat)/i.test(parsed.pathname)
}

/**
 * Explicit user-triggered local Ollama detection (never auto-probed on startup).
 */
export async function detectLocalOllama(fetchFn?: AiFetchFn): Promise<{
  ok: boolean
  baseUrl: string
  models: AiModelOption[]
  message: string
}> {
  const doFetch = resolveFetch(fetchFn)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 4_000)
  try {
    const res = await doFetch(`${DEFAULT_OLLAMA_ORIGIN}/api/tags`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal
    })
    if (!res.ok) {
      return {
        ok: false,
        baseUrl: `${DEFAULT_OLLAMA_ORIGIN}/v1`,
        models: [],
        message: `本机 Ollama 返回状态 ${res.status}`
      }
    }
    const payload = (await res.json()) as unknown
    const models = parseModelsResponse(payload)
    return {
      ok: true,
      baseUrl: `${DEFAULT_OLLAMA_ORIGIN}/v1`,
      models,
      message:
        models.length > 0
          ? `检测到本机 Ollama（${models.length} 个模型）`
          : '本机 Ollama 已启动，但尚未拉取任何模型（可运行 ollama pull qwen2.5:7b）'
    }
  } catch {
    return {
      ok: false,
      baseUrl: `${DEFAULT_OLLAMA_ORIGIN}/v1`,
      models: [],
      message: '未检测到运行中的本机 Ollama（127.0.0.1:11434）'
    }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Native Ollama batch embedding via POST /api/embed (Ollama 0.3+), with fallback to /api/embeddings.
 */
export async function embedOllamaNative(params: {
  baseUrl: string
  model: string
  texts: string[]
  signal?: AbortSignal
  fetchFn?: AiFetchFn
}): Promise<number[][]> {
  if (params.texts.length === 0) return []
  const doFetch = resolveFetch(params.fetchFn)
  const valid = validateAiBaseUrl(params.baseUrl)
  const originUrl = new URL(valid)
  originUrl.pathname = '/api/embed'
  const embedEndpoint = originUrl.toString()

  const res = await doFetch(embedEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    signal: params.signal,
    body: JSON.stringify({
      model: params.model.trim(),
      input: params.texts
    })
  })
  if (res.ok) {
    const data = (await res.json()) as { embeddings?: number[][] }
    if (Array.isArray(data.embeddings) && data.embeddings.length === params.texts.length) {
      return data.embeddings
    }
  } else if (res.status !== 404) {
    const errText = await res.text().catch(() => '')
    throw new Error(humanizeAiHttpError(res.status, errText, embedEndpoint))
  }

  // Fallback for older Ollama (/api/embeddings single-prompt endpoint)
  originUrl.pathname = '/api/embeddings'
  const legacyEndpoint = originUrl.toString()
  const out: number[][] = []
  for (const text of params.texts) {
    const r = await doFetch(legacyEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      signal: params.signal,
      body: JSON.stringify({ model: params.model.trim(), prompt: text })
    })
    if (!r.ok) {
      const errText = await r.text().catch(() => '')
      throw new Error(humanizeAiHttpError(r.status, errText, legacyEndpoint))
    }
    const d = (await r.json()) as { embedding?: number[] }
    out.push(Array.isArray(d.embedding) ? d.embedding : [])
  }
  return out
}
