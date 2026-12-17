import crypto from 'node:crypto'
import type {
  AiGeneratedImageItem,
  AiImageAspectRatio,
  AiImageStylePreset,
  AiLocalizeImageResult
} from '../../../shared/types'
import { isChatImageGenModel, isDedicatedImageGenModel } from '../../../shared/aiPresets'
import { extFromMimeType } from '../../core/pathUtils'
import { buildChatCompletionsUrl } from './openaiChat'
import {
  appendPathPreservingQuery,
  buildAiAuthHeaders,
  extractImagesFromJsonPayload,
  extractJsonResponseText,
  humanizeAiHttpError,
  normalizeAiBaseUrl,
  parseSseBuffer,
  resolveFetch,
  validateAiBaseUrl,
  type AiExtractedImage,
  type AiFetchFn
} from './types'

export type SaveVaultAttachmentFn = (
  buffer: Buffer,
  fileName: string,
  mimeType: string
) => { relPath: string } | null

const MAX_REMOTE_IMAGE_BYTES = 20 * 1024 * 1024

const STYLE_PROMPT_SUFFIX: Record<AiImageStylePreset, string> = {
  auto: '',
  illustration: '，现代极简扁平矢量插画风格，柔和协调配色，构图干净克制，高细节清晰度',
  infographic: '，杂志级信息图与概念图解风格，视觉层次清晰，留白优雅，高级设计感',
  photo: '，自然光写实摄影风格，电影级质感与浅景深，细节真实细腻',
  '3d': '，精致柔和的 3D 等距渲染风格，细腻磨砂材质，柔和工作室漫射光',
  watercolor: '，细腻水彩手绘插画风格，通透纸面肌理，柔和自然色彩过渡',
  cyber: '，精致未来科技霓虹风格，克制暗调光影层次，锐利细节'
}

export function buildImagesGenerationsUrl(baseUrl: string): string {
  const clean = validateAiBaseUrl(baseUrl)
  const parsed = new URL(clean)
  const trimmedPath = parsed.pathname.replace(/\/+$/, '')
  if (/\/images\/generations$/i.test(trimmedPath)) {
    parsed.pathname = trimmedPath
    return parsed.toString()
  }
  const normalizedBase = normalizeAiBaseUrl(clean)
  return appendPathPreservingQuery(normalizedBase, '/images/generations')
}

export function resolveImageSizeForModel(
  aspectRatio: AiImageAspectRatio = '1:1',
  model = ''
): string {
  const lower = model.toLowerCase()
  const isGptImage = /gpt-image/i.test(lower)
  const isDalle3 = /dall-e-3/i.test(lower)
  if (aspectRatio === '16:9') {
    if (isGptImage) return '1536x1024'
    if (isDalle3) return '1792x1024'
    return '1344x768'
  }
  if (aspectRatio === '9:16') {
    if (isGptImage) return '1024x1536'
    if (isDalle3) return '1024x1792'
    return '768x1344'
  }
  if (aspectRatio === '4:3') {
    if (isGptImage) return '1536x1024'
    if (isDalle3) return '1792x1024'
    return '1152x896'
  }
  if (aspectRatio === '3:4') {
    if (isGptImage) return '1024x1536'
    if (isDalle3) return '1024x1792'
    return '896x1152'
  }
  return '1024x1024'
}

export function buildStyledImagePrompt(prompt: string, style?: AiImageStylePreset): string {
  const clean = prompt.trim()
  if (!clean) return ''
  const suffix = style && style !== 'auto' ? STYLE_PROMPT_SUFFIX[style] ?? '' : ''
  return suffix ? `${clean}${suffix}` : clean
}

function sniffImageMimeFromBuffer(buf: Buffer, fallback = 'image/png'): string {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png'
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg'
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp'
  }
  if (buf.length >= 6 && buf.subarray(0, 4).toString('ascii') === 'GIF8') {
    return 'image/gif'
  }
  const head = buf.subarray(0, 256).toString('utf8').trimStart()
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) {
    return 'image/svg+xml'
  }
  const normalized = fallback.split(';')[0].trim().toLowerCase()
  if (normalized === 'image/jpg') return 'image/jpeg'
  return normalized.startsWith('image/') ? normalized : 'image/png'
}

function parseDataImageUri(uri: string): { mime: string; buffer: Buffer } | null {
  const trimmed = uri.trim()
  const match =
    /^data:(image\/[a-z0-9.+-]+)(?:;charset=[a-z0-9._-]+)?;base64,([\s\S]+)$/i.exec(trimmed)
  if (!match) return null
  const rawMime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase()
  const b64 = match[2].replace(/\s+/g, '')
  if (!b64) return null
  try {
    const buffer = Buffer.from(b64, 'base64')
    if (buffer.length === 0) return null
    return { mime: sniffImageMimeFromBuffer(buffer, rawMime), buffer }
  } catch {
    return null
  }
}

export function sanitizeImageAlt(raw?: string): string {
  const clean = (raw || 'AI 生成图片')
    .replace(/[\r\n\[\]()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64)
  return clean || 'AI 生成图片'
}

async function fetchRemoteImageBuffer(
  url: string,
  fetchFn: AiFetchFn,
  signal?: AbortSignal
): Promise<{ buffer: Buffer; mime: string } | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 25_000)
  const onAbort = () => controller.abort()
  if (signal) {
    if (signal.aborted) return null
    signal.addEventListener('abort', onAbort, { once: true })
  }
  try {
    const res = await fetchFn(url, {
      method: 'GET',
      headers: {
        Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.9,*/*;q=0.5'
      },
      signal: controller.signal
    })
    if (!res.ok) return null
    const contentLen = Number(res.headers.get('content-length') || 0)
    if (contentLen > MAX_REMOTE_IMAGE_BYTES) return null
    const arrBuf = await res.arrayBuffer()
    if (arrBuf.byteLength === 0 || arrBuf.byteLength > MAX_REMOTE_IMAGE_BYTES) return null
    const buffer = Buffer.from(arrBuf)
    const contentType = res.headers.get('content-type') || ''
    const mime = sniffImageMimeFromBuffer(buffer, contentType)
    return { buffer, mime }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    if (signal) signal.removeEventListener('abort', onAbort)
  }
}

/**
 * Persists an extracted AI image (base64, data URI, or remote HTTP URL) into the active Vault's
 * `assets/` directory so it renders instantaneously via `vault-asset://`, never expires, and works offline.
 * Falls back cleanly to a `data:image/...` URI or original URL if no vault is open.
 */
export async function materializeExtractedImage(params: {
  image: AiExtractedImage
  alt?: string
  saveAttachment?: SaveVaultAttachmentFn
  fetchFn?: AiFetchFn
  signal?: AbortSignal
}): Promise<AiGeneratedImageItem | null> {
  const doFetch = resolveFetch(params.fetchFn)
  const alt = sanitizeImageAlt(params.alt || params.image.alt || params.image.revisedPrompt)
  let buffer: Buffer | null = null
  let mime = params.image.mime || 'image/png'
  let fallbackUrl = ''

  if (params.image.b64Json) {
    const cleanB64 = params.image.b64Json.replace(/\s+/g, '')
    if (cleanB64) {
      buffer = Buffer.from(cleanB64, 'base64')
      mime = sniffImageMimeFromBuffer(buffer, mime)
      fallbackUrl = `data:${mime};base64,${cleanB64}`
    }
  } else if (params.image.url) {
    const rawUrl = params.image.url.trim()
    if (/^data:image\//i.test(rawUrl)) {
      const parsed = parseDataImageUri(rawUrl)
      if (parsed) {
        buffer = parsed.buffer
        mime = parsed.mime
        fallbackUrl = `data:${mime};base64,${buffer.toString('base64')}`
      } else {
        fallbackUrl = rawUrl
      }
    } else if (/^https?:\/\//i.test(rawUrl)) {
      fallbackUrl = rawUrl
      const downloaded = await fetchRemoteImageBuffer(rawUrl, doFetch, params.signal)
      if (downloaded) {
        buffer = downloaded.buffer
        mime = downloaded.mime
        // Keep data URL as fallback when vault is unavailable so expired signed URLs still display
        if (!params.saveAttachment) {
          fallbackUrl = `data:${mime};base64,${buffer.toString('base64')}`
        }
      }
    }
  }

  if (buffer && buffer.length > 0 && params.saveAttachment) {
    const ext = extFromMimeType(mime)
    const fileExt = ext === 'bin' ? 'png' : ext
    const stamp = crypto.randomUUID().slice(0, 8)
    try {
      const saved = params.saveAttachment(buffer, `ai-image-${stamp}.${fileExt}`, mime)
      if (saved?.relPath) {
        return {
          relPath: saved.relPath,
          url: saved.relPath,
          mime,
          revisedPrompt: params.image.revisedPrompt,
          alt
        }
      }
    } catch {
      // Fall back to inline URL if vault write fails
    }
  }

  if (!fallbackUrl) return null
  return {
    url: fallbackUrl,
    mime,
    revisedPrompt: params.image.revisedPrompt,
    alt
  }
}

/**
 * Scans finished AI Markdown replies for large embedded `data:image/...;base64,...` links
 * (e.g. emitted directly as Markdown text by multimodal proxies) and persists them to Vault `assets/`
 * so SQLite/localStorage history stays compact and rendering stays instant.
 */
export async function localizeInlineDataImagesInMarkdown(
  markdown: string,
  saveAttachment?: SaveVaultAttachmentFn
): Promise<string> {
  if (!saveAttachment || !markdown || !markdown.includes('data:image/')) return markdown
  const re = /!\[([^\]]*)\]\((data:image\/[a-z0-9.+-]+(?:;charset=[a-z0-9._-]+)?;base64,[^)\s]+)\)/gi
  let out = ''
  let lastIdx = 0
  let match: RegExpExecArray | null
  while ((match = re.exec(markdown)) !== null) {
    out += markdown.slice(lastIdx, match.index)
    const alt = match[1] || 'AI 生成图片'
    const dataUri = match[2]
    const parsed = parseDataImageUri(dataUri)
    if (parsed) {
      const ext = extFromMimeType(parsed.mime)
      const fileExt = ext === 'bin' ? 'png' : ext
      try {
        const saved = saveAttachment(
          parsed.buffer,
          `ai-image-${crypto.randomUUID().slice(0, 8)}.${fileExt}`,
          parsed.mime
        )
        if (saved?.relPath) {
          out += `![${alt}](${saved.relPath})`
          lastIdx = match.index + match[0].length
          continue
        }
      } catch {
        // Keep original data URI on failure
      }
    }
    out += match[0]
    lastIdx = match.index + match[0].length
  }
  if (lastIdx === 0) return markdown
  out += markdown.slice(lastIdx)
  return out
}

/**
 * Main-process on-demand image localization helper used by renderer when an external image
 * needs Vault persistence (for inserting into a note) or fails direct browser load (CORS/hotlink).
 */
export async function localizeRemoteImageToVault(params: {
  url: string
  saveAttachment?: SaveVaultAttachmentFn
  fetchFn?: AiFetchFn
  signal?: AbortSignal
}): Promise<AiLocalizeImageResult> {
  const raw = (params.url || '').trim()
  if (!raw) return { ok: false, error: '图片地址为空' }

  if (/^data:image\//i.test(raw)) {
    const parsed = parseDataImageUri(raw)
    if (!parsed) return { ok: false, error: '无效的 Base64 图片数据' }
    if (params.saveAttachment) {
      const ext = extFromMimeType(parsed.mime)
      const saved = params.saveAttachment(
        parsed.buffer,
        `ai-image-${crypto.randomUUID().slice(0, 8)}.${ext === 'bin' ? 'png' : ext}`,
        parsed.mime
      )
      if (saved?.relPath) {
        return { ok: true, relPath: saved.relPath, mime: parsed.mime }
      }
    }
    return {
      ok: true,
      dataUrl: `data:${parsed.mime};base64,${parsed.buffer.toString('base64')}`,
      mime: parsed.mime
    }
  }

  if (!/^https?:\/\//i.test(raw)) {
    return { ok: false, error: '仅支持 http(s) 或 data:image 图片地址' }
  }

  const doFetch = resolveFetch(params.fetchFn)
  const downloaded = await fetchRemoteImageBuffer(raw, doFetch, params.signal)
  if (!downloaded) {
    return { ok: false, error: '无法拉取该图片（可能已过期、需登录或处于离线模式）' }
  }

  if (params.saveAttachment) {
    const ext = extFromMimeType(downloaded.mime)
    const saved = params.saveAttachment(
      downloaded.buffer,
      `ai-image-${crypto.randomUUID().slice(0, 8)}.${ext === 'bin' ? 'png' : ext}`,
      downloaded.mime
    )
    if (saved?.relPath) {
      return { ok: true, relPath: saved.relPath, mime: downloaded.mime }
    }
  }

  return {
    ok: true,
    dataUrl: `data:${downloaded.mime};base64,${downloaded.buffer.toString('base64')}`,
    mime: downloaded.mime
  }
}

export interface GenerateAiImagesRawResult {
  images: AiExtractedImage[]
  text?: string
  revisedPrompt?: string
}

/**
 * Generates images via either:
 * 1) OpenAI-compatible `/images/generations` (DALL-E 3, gpt-image-1, FLUX, Kolors, CogView, Grok-2-Image, etc.)
 * 2) Multimodal `/chat/completions` with `modalities: ['image', 'text']` (Gemini Image / Nano Banana / GPT-4o-image),
 *    also used automatically as a fallback if `/images/generations` returns 404/405/501.
 */
export async function generateAiImagesRaw(params: {
  baseUrl: string
  apiKey: string
  model: string
  prompt: string
  aspectRatio?: AiImageAspectRatio
  style?: AiImageStylePreset
  quality?: 'standard' | 'hd'
  count?: number
  connectTimeoutMs?: number
  signal?: AbortSignal
  fetchFn?: AiFetchFn
}): Promise<GenerateAiImagesRawResult> {
  const doFetch = resolveFetch(params.fetchFn)
  const model = params.model.trim()
  if (!model) throw new Error('请先在设置中配置支持生图的模型')
  const styledPrompt = buildStyledImagePrompt(params.prompt, params.style)
  if (!styledPrompt) throw new Error('请输入要生成的画面描述')

  const headers = buildAiAuthHeaders({
    useAnthropic: false,
    apiKey: params.apiKey,
    contentType: 'application/json',
    accept: 'application/json'
  })

  const timeoutMs = Math.max(45_000, params.connectTimeoutMs ?? 60_000)

  const postWithTimeout = async (url: string, body: Record<string, unknown>): Promise<Response> => {
    const controller = new AbortController()
    let timedOut = false
    const onParentAbort = () => controller.abort()
    if (params.signal) {
      if (params.signal.aborted) throw new Error('已停止生成')
      params.signal.addEventListener('abort', onParentAbort, { once: true })
    }
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)
    try {
      return await doFetch(url, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify(body)
      })
    } catch (err) {
      if (params.signal?.aborted) throw new Error('已停止生成')
      if (timedOut) throw new Error(`生图请求超时（${Math.round(timeoutMs / 1000)} 秒无响应），请稍后重试`)
      throw new Error(`生图连接失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      clearTimeout(timer)
      if (params.signal) params.signal.removeEventListener('abort', onParentAbort)
    }
  }

  const callChatImageEndpoint = async (): Promise<GenerateAiImagesRawResult> => {
    const chatUrl = buildChatCompletionsUrl(params.baseUrl)
    const ratioHint = params.aspectRatio ? `（画面比例 ${params.aspectRatio}）` : ''
    const baseBody: Record<string, unknown> = {
      model,
      stream: false,
      modalities: ['image', 'text'],
      messages: [
        {
          role: 'user',
          content: `${styledPrompt}${ratioHint}`
        }
      ]
    }
    let res = await postWithTimeout(chatUrl, baseBody)
    if (!res.ok) {
      const errTxt = await res.text().catch(() => '')
      if (res.status === 400 && /modalit|unknown.*param|unrecognized|extra_forbidden/i.test(errTxt)) {
        const retryBody = { ...baseBody }
        delete retryBody.modalities
        res = await postWithTimeout(chatUrl, retryBody)
      } else {
        throw new Error(humanizeAiHttpError(res.status, errTxt, chatUrl))
      }
    }
    if (!res.ok) {
      const errTxt = await res.text().catch(() => '')
      throw new Error(humanizeAiHttpError(res.status, errTxt, chatUrl))
    }

    const ct = res.headers.get('content-type') || ''
    if (ct.includes('text/event-stream')) {
      const sseText = await res.text()
      const parsed = parseSseBuffer(`${sseText}\n`)
      const text = parsed.deltas.join('')
      const mdImages = extractMarkdownImageLinks(text)
      return {
        images: parsed.images.length > 0 ? parsed.images : mdImages,
        text
      }
    }

    const data = (await res.json()) as unknown
    const extracted = extractImagesFromJsonPayload(data)
    const text = extractJsonResponseText(data)
    if (extracted.length > 0) {
      return { images: extracted, text }
    }
    const mdImages = extractMarkdownImageLinks(text)
    if (mdImages.length > 0) {
      return { images: mdImages, text }
    }
    throw new Error(
      text.trim()
        ? `当前模型「${model}」仅返回了文字而未返回图片（可在「设置 → AI 模型 → 模型分工」中为「AI 生图」指定绘图模型，或切换到「SVG 矢量插画」模式）`
        : `模型「${model}」未返回图片数据，请确认该模型支持图像生成`
    )
  }

  // Chat-multimodal image models (Gemini Image / Nano Banana / GPT-4o-image) go straight to /chat/completions
  if (isChatImageGenModel(model)) {
    return callChatImageEndpoint()
  }

  const imagesUrl = buildImagesGenerationsUrl(params.baseUrl)
  const size = resolveImageSizeForModel(params.aspectRatio, model)
  const count = Math.max(1, Math.min(4, Math.round(params.count ?? 1)))
  const body: Record<string, unknown> = {
    model,
    prompt: styledPrompt,
    n: count,
    size
  }
  // DALL-E 3 / OpenAI-compat support `quality`; avoid sending `response_format` for gpt-image-1 (always returns b64_json)
  if (/dall-e-3/i.test(model) && params.quality === 'hd') {
    body.quality = 'hd'
  }
  if (/dall-e/i.test(model)) {
    body.response_format = 'b64_json'
  }

  let res = await postWithTimeout(imagesUrl, body)
  if (!res.ok) {
    const errTxt = await res.text().catch(() => '')
    // Fallback to chat endpoint if upstream doesn't expose /images/generations (or user selected a multimodal chat model)
    if (
      !isDedicatedImageGenModel(model) &&
      (res.status === 404 || res.status === 405 || res.status === 501 || res.status === 400)
    ) {
      return callChatImageEndpoint()
    }
    if (res.status === 400 && /response_format|quality|size|\bn\b|unknown|invalid/i.test(errTxt)) {
      const minimalBody: Record<string, unknown> = {
        model,
        prompt: styledPrompt
      }
      if (!/size/i.test(errTxt)) minimalBody.size = size
      res = await postWithTimeout(imagesUrl, minimalBody)
    } else if (res.status === 404 || res.status === 405 || res.status === 501) {
      return callChatImageEndpoint()
    } else {
      throw new Error(humanizeAiHttpError(res.status, errTxt, imagesUrl))
    }
  }

  if (!res.ok) {
    const errTxt = await res.text().catch(() => '')
    throw new Error(humanizeAiHttpError(res.status, errTxt, imagesUrl))
  }

  const data = (await res.json()) as unknown
  const images = extractImagesFromJsonPayload(data)
  if (images.length === 0) {
    throw new Error(`生图接口未返回有效图片数据（模型：${model}）`)
  }
  const revisedPrompt = images.find((i) => i.revisedPrompt)?.revisedPrompt
  return { images, revisedPrompt }
}

function extractMarkdownImageLinks(markdown: string): AiExtractedImage[] {
  if (!markdown) return []
  const out: AiExtractedImage[] = []
  const re = /!\[([^\]]*)\]\(((?:https?:\/\/|data:image\/)[^)\s]+)\)/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(markdown)) !== null) {
    out.push({ alt: m[1] || undefined, url: m[2] })
  }
  return out
}
