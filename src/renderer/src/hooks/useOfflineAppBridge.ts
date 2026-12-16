import { useEffect, useRef, useState, type RefObject } from 'react'
import { isLoopbackAiEndpoint } from '@shared/ai/hosts'
import type { AiModelTier } from '@shared/types'
import { isAiConfigured, runAiStream, type RunningAiStreamHandle } from '../services/ai/aiClient'
import { copyTextToClipboard, readTextFromClipboard } from '../utils/clipboardWrite'

export type OfflineSdkCapabilityConsentKind = 'clipboardImage' | 'sensitiveAi'

export interface OfflineAppRuntimeError {
  kind: 'error' | 'unhandledrejection'
  message: string
  line?: number
  col?: number
}

interface OfflineBridgeOptions {
  pluginId: string
  pluginName?: string
  initialText?: string | null
  onInsertToNote?: (markdown: string) => void | Promise<boolean | void>
  onCreateNoteWithText?: (title: string, markdown: string) => void | Promise<boolean | void>
  onRequestAiConsent?: (pluginName: string, promptPreview: string) => Promise<boolean>
  onRequestCapabilityConsent?: (
    kind: OfflineSdkCapabilityConsentKind,
    pluginName: string,
    detail?: string
  ) => Promise<boolean>
  onRuntimeError?: (error: OfflineAppRuntimeError) => void
  onToast?: (message: string, kind?: 'info' | 'success' | 'error') => void
}

const MAX_STORAGE_VALUE_CHARS = 128 * 1024
const VALID_SDK_TIERS = new Set<AiModelTier>(['main', 'fast', 'reasoning', 'vision'])

function detectTheme(): 'light' | 'dark' {
  if (typeof document === 'undefined') return 'light'
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light'
}

/**
 * Shared sandboxed `window.MarkVault` postMessage bridge for AI-generated offline plugins.
 * Works identically inside both the standalone OfflineAppPluginModal and the AI Studio live preview.
 */
export function useOfflineAppBridge(
  iframeRef: RefObject<HTMLIFrameElement | null>,
  options: OfflineBridgeOptions
): { theme: 'light' | 'dark' } {
  const optionsRef = useRef(options)
  optionsRef.current = options
  const { pluginId, initialText } = options
  const [theme, setTheme] = useState<'light' | 'dark'>(detectTheme)
  const sensitiveSourcesRef = useRef<Set<'folder' | 'capture' | 'clipboardImage'>>(new Set())
  const sensitiveAiConfirmedRef = useRef(false)
  const activeAiHandlesRef = useRef<Set<RunningAiStreamHandle>>(new Set())
  const pendingConsentRef = useRef<Map<string, Promise<boolean>>>(new Map())

  useEffect(() => {
    sensitiveSourcesRef.current.clear()
    sensitiveAiConfirmedRef.current = false
  }, [pluginId])

  // Track MarkVault dark/light theme changes and push into the offline plugin iframe
  useEffect(() => {
    const syncTheme = () => {
      const next = detectTheme()
      setTheme(next)
      try {
        iframeRef.current?.contentWindow?.postMessage(
          { __mvOfflineEvent: 'theme', theme: next },
          '*'
        )
      } catch {
        // ignore if iframe not yet attached
      }
    }
    const observer = new MutationObserver(syncTheme)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class']
    })
    return () => observer.disconnect()
  }, [iframeRef])

  // Forward incoming initialText updates (e.g. selected text from note editor)
  useEffect(() => {
    if (!initialText?.trim()) return
    try {
      iframeRef.current?.contentWindow?.postMessage(
        { __mvOfflineEvent: 'initialText', text: initialText },
        '*'
      )
    } catch {
      // ignore
    }
  }, [iframeRef, initialText])

  // Whitelisted postMessage RPC handler strictly bound to this iframe instance
  useEffect(() => {
    const storagePrefix = `mv:offlineApp:${pluginId.replace(/[^a-zA-Z0-9._-]/g, '_')}:`

    const coalesceConsent = (key: string, promptFn: () => Promise<boolean>): Promise<boolean> => {
      const existing = pendingConsentRef.current.get(key)
      if (existing) return existing
      const promise = Promise.resolve()
        .then(promptFn)
        .finally(() => {
          pendingConsentRef.current.delete(key)
        })
      pendingConsentRef.current.set(key, promise)
      return promise
    }

    const onMessage = async (event: MessageEvent) => {
      const win = iframeRef.current?.contentWindow
      if (!win || event.source !== win) return
      const data = event.data
      if (!data || typeof data !== 'object' || data.__mvOfflineBridge !== true) return

      const opts = optionsRef.current
      const id = typeof data.id === 'string' ? data.id : ''
      const action = typeof data.action === 'string' ? data.action : ''
      const payload = (data.payload && typeof data.payload === 'object' ? data.payload : {}) as Record<
        string,
        unknown
      >

      const reply = (body: Record<string, unknown>) => {
        try {
          win.postMessage({ __mvOfflineBridgeReply: true, id, ...body }, '*')
        } catch {
          // ignore if iframe unmounted
        }
      }

      if (action === 'ready') {
        sensitiveSourcesRef.current.clear()
        sensitiveAiConfirmedRef.current = false
        for (const h of activeAiHandlesRef.current) {
          try {
            h.abort()
          } catch {
            // ignore
          }
        }
        activeAiHandlesRef.current.clear()
        try {
          win.postMessage({ __mvOfflineEvent: 'theme', theme: detectTheme() }, '*')
          if (opts.initialText?.trim()) {
            win.postMessage({ __mvOfflineEvent: 'initialText', text: opts.initialText }, '*')
          }
        } catch {
          // ignore
        }
        return
      }

      if (action === 'runtimeError') {
        const message = typeof payload.message === 'string' ? payload.message.trim().slice(0, 400) : ''
        if (message && opts.onRuntimeError) {
          opts.onRuntimeError({
            kind: payload.kind === 'unhandledrejection' ? 'unhandledrejection' : 'error',
            message,
            line: typeof payload.line === 'number' && payload.line > 0 ? payload.line : undefined,
            col: typeof payload.col === 'number' && payload.col > 0 ? payload.col : undefined
          })
        }
        return
      }

      if (action === 'copy') {
        const text = typeof payload.text === 'string' ? payload.text : ''
        const ok = text ? await copyTextToClipboard(text) : false
        if (ok) opts.onToast?.('已复制到剪贴板', 'success')
        reply({ ok })
        return
      }

      if (action === 'readClipboard') {
        const text = (await readTextFromClipboard()) ?? ''
        reply({ ok: true, text })
        return
      }

      if (action === 'readClipboardImage') {
        const safeId = pluginId.replace(/[^a-zA-Z0-9._-]/g, '_')
        const consentKey = `mv:pluginClipImgConsent:${safeId}`
        let consented = false
        try {
          consented = localStorage.getItem(consentKey) === '1'
        } catch {
          consented = false
        }
        if (!consented) {
          if (!opts.onRequestCapabilityConsent) {
            reply({ ok: false, dataUrl: null, error: '当前环境未授权读取剪贴板图片' })
            return
          }
          const allowed = await coalesceConsent(`clipImg:${pluginId}`, () =>
            opts.onRequestCapabilityConsent!('clipboardImage', opts.pluginName || pluginId)
          )
          if (!allowed) {
            reply({ ok: false, dataUrl: null, error: '用户取消了剪贴板图片读取授权' })
            return
          }
          try {
            localStorage.setItem(consentKey, '1')
          } catch {
            // ignore storage limit
          }
        }
        try {
          const res = await window.api?.pluginSdkReadClipboardImage?.(pluginId)
          if (res?.ok && res.dataUrl) {
            sensitiveSourcesRef.current.add('clipboardImage')
          }
          reply({
            ok: Boolean(res?.ok),
            dataUrl: res?.dataUrl ?? null,
            width: res?.width,
            height: res?.height,
            error: res?.error
          })
        } catch {
          reply({ ok: false, dataUrl: null, error: '读取剪贴板图片失败' })
        }
        return
      }

      if (action === 'captureRegion') {
        try {
          const res = await window.api?.pluginSdkCaptureRegion?.(pluginId)
          if (res?.ok && res.dataUrl) {
            sensitiveSourcesRef.current.add('capture')
          }
          reply({
            ok: Boolean(res?.ok),
            canceled: Boolean(res?.canceled),
            dataUrl: res?.dataUrl,
            width: res?.width,
            height: res?.height,
            error: res?.error
          })
        } catch {
          reply({ ok: false, error: '截图选区失败' })
        }
        return
      }

      if (action === 'ocrImage') {
        const dataUrl = typeof payload.dataUrl === 'string' ? payload.dataUrl : ''
        if (!dataUrl || dataUrl.length > 8 * 1024 * 1024) {
          reply({ ok: false, text: '', lines: [], lineCount: 0, error: '图片无效或超过 8 MB 上限' })
          return
        }
        const language: 'auto' | 'zh' | 'en' =
          payload.language === 'zh' || payload.language === 'en' ? payload.language : 'auto'
        try {
          const res = await window.api?.pluginSdkOcrImage?.(pluginId, dataUrl, language)
          reply({
            ok: Boolean(res?.ok),
            text: res?.text ?? '',
            lines: Array.isArray(res?.lines) ? res.lines : [],
            lineCount: typeof res?.lineCount === 'number' ? res.lineCount : 0,
            engine: res?.engine,
            error: res?.error
          })
        } catch {
          reply({ ok: false, text: '', lines: [], lineCount: 0, error: '本地 OCR 识别失败' })
        }
        return
      }

      if (action === 'folderPick') {
        try {
          const res = await window.api?.pluginSdkPickFolder?.(pluginId)
          if (res?.ok && res.scopeId) {
            sensitiveSourcesRef.current.add('folder')
          }
          reply({
            ok: Boolean(res?.ok),
            canceled: Boolean(res?.canceled),
            scopeId: res?.scopeId,
            folderName: res?.folderName,
            error: res?.error
          })
        } catch {
          reply({ ok: false, error: '目录选择失败' })
        }
        return
      }

      if (action === 'folderSearch') {
        const scopeId = typeof payload.scopeId === 'string' ? payload.scopeId : ''
        try {
          const res = await window.api?.pluginSdkSearchFolder?.(pluginId, scopeId, {
            query: typeof payload.query === 'string' ? payload.query : undefined,
            mode: payload.mode === 'content' ? 'content' : 'name',
            extensions: Array.isArray(payload.extensions)
              ? payload.extensions.map((x) => String(x ?? ''))
              : undefined,
            maxResults: typeof payload.maxResults === 'number' ? payload.maxResults : undefined
          })
          if (res?.ok) {
            sensitiveSourcesRef.current.add('folder')
          }
          reply({
            ok: Boolean(res?.ok),
            folderName: res?.folderName,
            items: Array.isArray(res?.items) ? res.items : [],
            truncated: Boolean(res?.truncated),
            scannedFiles: typeof res?.scannedFiles === 'number' ? res.scannedFiles : 0,
            error: res?.error
          })
        } catch {
          reply({ ok: false, items: [], truncated: false, scannedFiles: 0, error: '目录搜索失败' })
        }
        return
      }

      if (action === 'folderReadFile') {
        const scopeId = typeof payload.scopeId === 'string' ? payload.scopeId : ''
        const relativePath = typeof payload.relativePath === 'string' ? payload.relativePath : ''
        const maxChars = typeof payload.maxChars === 'number' ? payload.maxChars : undefined
        try {
          const res = await window.api?.pluginSdkReadFolderFile?.(
            pluginId,
            scopeId,
            relativePath,
            maxChars
          )
          if (res?.ok) {
            sensitiveSourcesRef.current.add('folder')
          }
          reply({
            ok: Boolean(res?.ok),
            relativePath: res?.relativePath,
            content: res?.content,
            truncated: res?.truncated,
            size: res?.size,
            error: res?.error
          })
        } catch {
          reply({ ok: false, error: '文件读取失败' })
        }
        return
      }

      if (action === 'insertToNote') {
        const md = typeof payload.markdown === 'string' ? payload.markdown : ''
        if (!md.trim()) {
          reply({ ok: false })
          return
        }
        if (!opts.onInsertToNote) {
          opts.onToast?.('请先在主窗口打开一篇笔记，或点击复制结果', 'info')
          reply({ ok: false })
          return
        }
        try {
          const inserted = await opts.onInsertToNote(md)
          if (inserted === false) {
            reply({ ok: false })
            return
          }
          opts.onToast?.('已插入当前笔记', 'success')
          reply({ ok: true })
        } catch {
          reply({ ok: false })
        }
        return
      }

      if (action === 'createNote') {
        const title = typeof payload.title === 'string' && payload.title.trim()
          ? payload.title.trim().slice(0, 80)
          : 'AI 扩展输出'
        const md = typeof payload.markdown === 'string' ? payload.markdown : ''
        if (!opts.onCreateNoteWithText || !md.trim()) {
          opts.onToast?.('当前无法新建笔记，请先打开笔记库', 'info')
          reply({ ok: false })
          return
        }
        try {
          const created = await opts.onCreateNoteWithText(title, md)
          if (created === false) {
            reply({ ok: false })
            return
          }
          opts.onToast?.(`已另存为新笔记「${title}」`, 'success')
          reply({ ok: true })
        } catch {
          reply({ ok: false })
        }
        return
      }

      if (action === 'toast') {
        const msg = typeof payload.message === 'string' ? payload.message.trim().slice(0, 140) : ''
        const kind =
          payload.kind === 'success' || payload.kind === 'error' ? payload.kind : 'info'
        if (msg) opts.onToast?.(msg, kind)
        reply({ ok: true })
        return
      }

      if (action === 'getCurrentNote') {
        try {
          const note = (await window.api?.getActiveNoteForPluginSdk?.()) ?? null
          reply({ ok: true, note })
        } catch {
          reply({ ok: false, note: null })
        }
        return
      }

      if (action === 'searchNotes') {
        const query = typeof payload.query === 'string' ? payload.query.trim().slice(0, 120) : ''
        const rawLimit = typeof payload.limit === 'number' ? payload.limit : 10
        const limit = Math.max(1, Math.min(20, Math.round(rawLimit)))
        if (!query || !window.api?.searchNotes) {
          reply({ ok: true, items: [] })
          return
        }
        try {
          const hits = await window.api.searchNotes(query)
          const items = hits
            .filter((h) => !h.note.isLocked)
            .slice(0, limit)
            .map((h) => ({
              id: h.note.id,
              title: h.note.title,
              snippet: h.snippet,
              updatedAt: h.note.updatedAt
            }))
          reply({ ok: true, items })
        } catch {
          reply({ ok: false, items: [] })
        }
        return
      }

      if (action === 'aiAsk') {
        const prompt = typeof payload.prompt === 'string' ? payload.prompt.trim().slice(0, 12000) : ''
        if (!prompt) {
          reply({ ok: false, error: 'AI 提问内容不能为空' })
          return
        }
        const cfg = await window.api?.getAiConfig?.().catch(() => null)
        if (!isAiConfigured(cfg)) {
          reply({ ok: false, error: '请先在主窗口「设置 → AI 模型」配置可用模型' })
          return
        }
        const safeId = pluginId.replace(/[^a-zA-Z0-9._-]/g, '_')
        const consentKey = `mv:pluginAiConsent:${safeId}`
        let consented = false
        try {
          consented = localStorage.getItem(consentKey) === '1'
        } catch {
          consented = false
        }
        if (!consented) {
          if (!opts.onRequestAiConsent) {
            reply({ ok: false, error: '当前环境未授权扩展调用内置 AI 模型' })
            return
          }
          const allowed = await coalesceConsent(`aiAsk:${pluginId}`, () =>
            opts.onRequestAiConsent!(
              opts.pluginName || pluginId,
              prompt.replace(/\s+/g, ' ').slice(0, 140)
            )
          )
          if (!allowed) {
            reply({ ok: false, error: '用户取消了扩展调用内置 AI 模型的请求' })
            return
          }
          try {
            localStorage.setItem(consentKey, '1')
          } catch {
            // ignore storage limit
          }
        }
        // Indirect exfiltration guard: when a plugin has read local folder/capture/clipboard image data
        // and tries to send a prompt to a non-local remote AI endpoint, require explicit session confirmation.
        if (
          sensitiveSourcesRef.current.size > 0 &&
          !sensitiveAiConfirmedRef.current &&
          !isLoopbackAiEndpoint(cfg?.baseUrl || '')
        ) {
          if (!opts.onRequestCapabilityConsent) {
            reply({ ok: false, error: '检测到本地扩展已读取本机文件或截图数据，已拦截向远端 AI 发送' })
            return
          }
          const sourceLabels: string[] = []
          if (sensitiveSourcesRef.current.has('folder')) sourceLabels.push('本地目录文件')
          if (sensitiveSourcesRef.current.has('capture')) sourceLabels.push('屏幕截图')
          if (sensitiveSourcesRef.current.has('clipboardImage')) sourceLabels.push('剪贴板图片')
          const preview = prompt.replace(/\s+/g, ' ').slice(0, 120)
          const confirmed = await coalesceConsent(`sensitiveAi:${pluginId}`, () =>
            opts.onRequestCapabilityConsent!(
              'sensitiveAi',
              opts.pluginName || pluginId,
              `已接触来源：${sourceLabels.join('、')}\n提示词预览：「${preview}」`
            )
          )
          if (!confirmed) {
            reply({ ok: false, error: '用户取消了将本机数据摘要发往远端 AI 的请求' })
            return
          }
          sensitiveAiConfirmedRef.current = true
        }
        const sysPrompt =
          typeof payload.systemPrompt === 'string' && payload.systemPrompt.trim()
            ? payload.systemPrompt.trim().slice(0, 2000)
            : '你是 MarkVault 扩展助手，请根据用户请求给出简洁、准确、结构化的结果。'
        const reqTier =
          typeof payload.tier === 'string' && VALID_SDK_TIERS.has(payload.tier as AiModelTier)
            ? (payload.tier as AiModelTier)
            : 'main'
        let handle: RunningAiStreamHandle | null = null
        try {
          handle = runAiStream({
            messages: [
              { role: 'system', content: sysPrompt },
              { role: 'user', content: prompt }
            ],
            surface: 'plugin-sdk',
            tier: reqTier,
            maxOutputTokens: 4096
          })
          activeAiHandlesRef.current.add(handle)
          const result = await handle.promise
          reply({ ok: true, text: result.fullText, model: cfg?.model ?? '' })
        } catch (err) {
          reply({
            ok: false,
            error: err instanceof Error ? err.message : 'AI 调用失败'
          })
        } finally {
          if (handle) activeAiHandlesRef.current.delete(handle)
        }
        return
      }

      if (action === 'storageGet') {
        const key = typeof payload.key === 'string' ? payload.key.trim().slice(0, 64) : ''
        if (!key) {
          reply({ ok: false, value: null })
          return
        }
        try {
          const val = localStorage.getItem(`${storagePrefix}${key}`)
          reply({ ok: true, value: val })
        } catch {
          reply({ ok: false, value: null })
        }
        return
      }

      if (action === 'storageSet') {
        const key = typeof payload.key === 'string' ? payload.key.trim().slice(0, 64) : ''
        const val = typeof payload.value === 'string' ? payload.value.slice(0, MAX_STORAGE_VALUE_CHARS) : ''
        if (!key) {
          reply({ ok: false })
          return
        }
        try {
          localStorage.setItem(`${storagePrefix}${key}`, val)
          reply({ ok: true })
        } catch {
          reply({ ok: false })
        }
        return
      }

      reply({ ok: false, error: 'unsupported action' })
    }

    window.addEventListener('message', onMessage)
    return () => {
      window.removeEventListener('message', onMessage)
      for (const h of activeAiHandlesRef.current) {
        try {
          h.abort()
        } catch {
          // ignore
        }
      }
      activeAiHandlesRef.current.clear()
      pendingConsentRef.current.clear()
    }
  }, [iframeRef, pluginId])

  return { theme }
}
