import type {
  AiActionPlan,
  AiChatMessage,
  AiCitationItem,
  AiConfig,
  AiContentPart,
  AiImageGenerationParams,
  AiImageGenerationResult,
  AiIndexStatus,
  AiLocalizeImageResult,
  AiModelOption,
  AiModelTier,
  AiReasoningEffort,
  AiRetrieveResult,
  AiStreamEvent,
  AiTokenUsage,
  AiToolTraceItem,
  AiUsageSummary
} from '../../../../shared/types'
import { isLocalAiEndpoint } from '../../../../shared/ai/hosts'

export interface AiStreamHandlers {
  onDelta?: (delta: string, fullText: string) => void
  onReasoning?: (delta: string, fullReasoning: string) => void
  onToolTrace?: (trace: AiToolTraceItem) => void
  onActionPlan?: (plan: AiActionPlan) => void
  onDone?: (result: {
    fullText: string
    fullReasoning?: string
    usage?: AiTokenUsage
    elapsedMs?: number
  }) => void
  onError?: (error: string) => void
}

interface ActiveStreamEntry {
  fullText: string
  fullReasoning: string
  handlers: AiStreamHandlers
}

const activeStreams = new Map<string, ActiveStreamEntry>()
let globalUnsub: (() => void) | null = null

function ensureStreamSubscription(): void {
  if (globalUnsub || !window.api?.onAiStreamEvent) return
  globalUnsub = window.api.onAiStreamEvent((evt: AiStreamEvent) => {
    const entry = activeStreams.get(evt.requestId)
    if (!entry) return
    if (evt.type === 'delta' && evt.delta) {
      entry.fullText += evt.delta
      entry.handlers.onDelta?.(evt.delta, entry.fullText)
    } else if (evt.type === 'reasoning' && evt.reasoningDelta) {
      entry.fullReasoning += evt.reasoningDelta
      entry.handlers.onReasoning?.(evt.reasoningDelta, entry.fullReasoning)
    } else if (evt.type === 'tool-trace' && evt.toolTrace) {
      entry.handlers.onToolTrace?.(evt.toolTrace)
    } else if (evt.type === 'action-plan' && evt.actionPlan) {
      entry.handlers.onActionPlan?.(evt.actionPlan)
    } else if (evt.type === 'done') {
      activeStreams.delete(evt.requestId)
      const finalText = evt.fullText ?? entry.fullText
      const finalReasoning = evt.fullReasoning ?? (entry.fullReasoning || undefined)
      entry.handlers.onDone?.({
        fullText: finalText,
        fullReasoning: finalReasoning,
        usage: evt.usage,
        elapsedMs: evt.elapsedMs
      })
      maybeTeardownSubscription()
    } else if (evt.type === 'error') {
      activeStreams.delete(evt.requestId)
      entry.handlers.onError?.(evt.error || '生成失败')
      maybeTeardownSubscription()
    }
  })
}

function maybeTeardownSubscription(): void {
  if (activeStreams.size === 0 && globalUnsub) {
    globalUnsub()
    globalUnsub = null
  }
}

export function isAiConfigured(cfg: AiConfig | null | undefined): boolean {
  if (!cfg) return false
  const profiles = cfg.profiles ?? []
  if (profiles.length === 0) {
    return Boolean(
      cfg.model?.trim() &&
        (cfg.hasApiKey ||
          isLocalAiEndpoint(cfg.baseUrl) ||
          cfg.provider === 'ollama' ||
          cfg.provider === 'lmstudio')
    )
  }
  return profiles.some(
    (p) =>
      Boolean(p.model?.trim()) &&
      (p.hasApiKey ||
        p.provider === 'ollama' ||
        p.provider === 'lmstudio' ||
        p.provider === 'custom' ||
        isLocalAiEndpoint(p.baseUrl))
  )
}

export interface RunAiStreamOptions {
  messages: AiChatMessage[]
  expectedBaseUrl?: string
  sources?: AiCitationItem[]
  capability?: string
  surface?: string
  tier?: AiModelTier
  profileId?: string
  model?: string
  temperature?: number
  maxOutputTokens?: number
  reasoningEffort?: AiReasoningEffort
  enableTools?: boolean
  enablePluginTools?: boolean
  handlers?: AiStreamHandlers
}

export interface RunningAiStreamHandle {
  requestId: string
  abort: () => void
  promise: Promise<{ fullText: string; fullReasoning?: string; usage?: AiTokenUsage; elapsedMs?: number }>
}

/**
 * Starts a multiplexed streaming AI request via `ai:run` that safely coexists
 * with other surfaces (inline capsule, sidebar, ghost completion, plugins).
 */
export function runAiStream(options: RunAiStreamOptions): RunningAiStreamHandle {
  const requestId = `ai_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  ensureStreamSubscription()

  let resolvePromise!: (val: {
    fullText: string
    fullReasoning?: string
    usage?: AiTokenUsage
    elapsedMs?: number
  }) => void
  let rejectPromise!: (err: Error) => void

  const promise = new Promise<{
    fullText: string
    fullReasoning?: string
    usage?: AiTokenUsage
    elapsedMs?: number
  }>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })

  // Several composer surfaces consume events without awaiting the returned promise.
  if (options.handlers) void promise.catch(() => {})

  activeStreams.set(requestId, {
    fullText: '',
    fullReasoning: '',
    handlers: {
      ...options.handlers,
      onDone: (res) => {
        options.handlers?.onDone?.(res)
        resolvePromise(res)
      },
      onError: (errMsg) => {
        options.handlers?.onError?.(errMsg)
        rejectPromise(new Error(errMsg))
      }
    }
  })

  const starter = window.api?.runAiStream ?? window.api?.streamAiChat
  const failStart = (err: unknown) => {
    const entry = activeStreams.get(requestId)
    if (!entry) return
    activeStreams.delete(requestId)
    maybeTeardownSubscription()
    entry.handlers.onError?.(err instanceof Error ? err.message : String(err))
  }
  if (!starter || !globalUnsub) {
    queueMicrotask(() => failStart(new Error('AI 接口尚未就绪')))
  } else {
    void starter({
      requestId,
      messages: options.messages,
      expectedBaseUrl: options.expectedBaseUrl,
      sources: options.sources,
      capability: options.capability,
      surface: options.surface,
      tier: options.tier,
      profileId: options.profileId,
      model: options.model,
      temperature: options.temperature,
      maxOutputTokens: options.maxOutputTokens,
      reasoningEffort: options.reasoningEffort,
      enableTools: options.enableTools,
      enablePluginTools: options.enablePluginTools
    }).catch(failStart)
  }

  return {
    requestId,
    abort: () => {
      if (!activeStreams.delete(requestId)) return
      maybeTeardownSubscription()
      rejectPromise(new DOMException('已停止', 'AbortError'))
      void window.api?.abortAiChat?.(requestId).catch(() => {})
    },
    promise
  }
}

export async function runAiJob<T = Record<string, unknown>>(params: {
  capability: string
  surface?: string
  userPrompt: string
  systemPrompt?: string
  tier?: AiModelTier
  profileId?: string
  model?: string
  maxOutputTokens?: number
}): Promise<
  | { ok: true; data: T; raw: string; elapsedMs: number; repaired: boolean }
  | { ok: false; error: string; raw: string; elapsedMs: number }
> {
  if (!window.api?.runAiJob) {
    return { ok: false, error: 'AI 结构化任务接口不可用', raw: '', elapsedMs: 0 }
  }
  return window.api.runAiJob<T>(params)
}

export async function retrieveAiKnowledge(params: {
  query: string
  embeddingBaseUrl?: string
  excludeNoteIds?: string[]
  maxChars?: number
  topK?: number
}): Promise<AiRetrieveResult> {
  if (!window.api?.retrieveAiKnowledge) {
    return { query: params.query, mode: 'fts', items: [], materialText: '' }
  }
  return window.api.retrieveAiKnowledge(params)
}

export async function getAiRelatedNotes(
  noteId: string,
  limit = 5
): Promise<Array<{ noteId: string; title: string; score: number }>> {
  if (!window.api?.getAiRelatedNotes) return []
  return window.api.getAiRelatedNotes(noteId, limit)
}

export async function detectLocalAi(): Promise<{
  ok: boolean
  baseUrl: string
  models: AiModelOption[]
  message: string
}> {
  if (!window.api?.detectLocalAi) {
    return { ok: false, baseUrl: 'http://127.0.0.1:11434/v1', models: [], message: '当前环境不支持本机探测' }
  }
  return window.api.detectLocalAi()
}

export async function getAiUsageSummary(days = 30): Promise<AiUsageSummary | null> {
  if (!window.api?.getAiUsageSummary) return null
  return window.api.getAiUsageSummary(days)
}

export async function clearAiUsage(): Promise<number> {
  if (!window.api?.clearAiUsage) return 0
  return window.api.clearAiUsage()
}

export async function getAiIndexStatus(): Promise<AiIndexStatus | null> {
  if (!window.api?.getAiIndexStatus) return null
  return window.api.getAiIndexStatus()
}

export async function executeAiActionPlan(plan: AiActionPlan): Promise<AiActionPlan> {
  if (!window.api?.executeAiActionPlan) throw new Error('操作执行接口不可用')
  return window.api.executeAiActionPlan(plan)
}

export async function undoAiActionPlan(plan: AiActionPlan): Promise<AiActionPlan> {
  if (!window.api?.undoAiActionPlan) throw new Error('操作撤销接口不可用')
  return window.api.undoAiActionPlan(plan)
}

/**
 * Resizes an image data URL or blob URL to max longest edge 1568px & strips EXIF metadata
 * via an offscreen canvas before sending to a vision model.
 */
export async function prepareVisionImagePart(
  src: string,
  maxEdge = 1568
): Promise<{
  part: Extract<AiContentPart, { type: 'image' }>
  width: number
  height: number
  sizeKb: number
}> {
  const img = new window.Image()
  img.crossOrigin = 'anonymous'
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve()
    img.onerror = () => reject(new Error('无法加载图片用于 AI 识图'))
    img.src = src
  })
  const origW = img.naturalWidth || img.width || 800
  const origH = img.naturalHeight || img.height || 600
  const scale = Math.min(1, maxEdge / Math.max(origW, origH))
  const width = Math.max(1, Math.round(origW * scale))
  const height = Math.max(1, Math.round(origH * scale))

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建画布压缩图片')
  ctx.drawImage(img, 0, 0, width, height)
  // Re-encoding as JPEG strips all EXIF metadata cleanly and keeps payload compact
  const mime = 'image/jpeg'
  const encoded = canvas.toDataURL(mime, 0.88)
  canvas.width = canvas.height = 0
  const comma = encoded.indexOf(',')
  const dataBase64 = comma >= 0 ? encoded.slice(comma + 1) : encoded
  const sizeBytes = Math.round((dataBase64.length * 3) / 4)
  return {
    part: { type: 'image', mime, dataBase64, width, height, sizeBytes },
    width,
    height,
    sizeKb: Math.max(1, Math.round(sizeBytes / 1024))
  }
}

export async function generateAiImage(
  params: AiImageGenerationParams
): Promise<AiImageGenerationResult> {
  if (!window.api?.generateAiImage) {
    return { ok: false, images: [], markdown: '', elapsedMs: 0, error: 'AI 生图接口不可用' }
  }
  return window.api.generateAiImage(params)
}

export async function localizeAiImage(url: string): Promise<AiLocalizeImageResult> {
  if (!window.api?.localizeAiImage) {
    return { ok: false, error: '图片本地化接口不可用' }
  }
  return window.api.localizeAiImage(url)
}

export const aiClient = {
  isConfigured: isAiConfigured,
  runStream: runAiStream,
  runJob: runAiJob,
  retrieveKnowledge: retrieveAiKnowledge,
  getRelatedNotes: getAiRelatedNotes,
  detectLocal: detectLocalAi,
  getUsageSummary: getAiUsageSummary,
  clearUsage: clearAiUsage,
  getIndexStatus: getAiIndexStatus,
  executeActionPlan: executeAiActionPlan,
  undoActionPlan: undoAiActionPlan,
  generateImage: generateAiImage,
  localizeImage: localizeAiImage,
  prepareVisionImagePart
}
