import { useEffect, useState, type RefObject } from 'react'
import type { AiModelTier } from '@shared/types'
import { isAiConfigured, runAiStream } from '../services/ai/aiClient'
import { copyTextToClipboard, readTextFromClipboard } from '../utils/clipboardWrite'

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
  const { pluginId, pluginName, initialText, onInsertToNote, onCreateNoteWithText, onRequestAiConsent, onRuntimeError, onToast } = options
  const [theme, setTheme] = useState<'light' | 'dark'>(detectTheme)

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

    const onMessage = async (event: MessageEvent) => {
      const win = iframeRef.current?.contentWindow
      if (!win || event.source !== win) return
      const data = event.data
      if (!data || typeof data !== 'object' || data.__mvOfflineBridge !== true) return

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
        try {
          win.postMessage({ __mvOfflineEvent: 'theme', theme: detectTheme() }, '*')
          if (initialText?.trim()) {
            win.postMessage({ __mvOfflineEvent: 'initialText', text: initialText }, '*')
          }
        } catch {
          // ignore
        }
        return
      }

      if (action === 'runtimeError') {
        const message = typeof payload.message === 'string' ? payload.message.trim().slice(0, 400) : ''
        if (message && onRuntimeError) {
          onRuntimeError({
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
        if (ok) onToast?.('已复制到剪贴板', 'success')
        reply({ ok })
        return
      }

      if (action === 'readClipboard') {
        const text = (await readTextFromClipboard()) ?? ''
        reply({ ok: true, text })
        return
      }

      if (action === 'insertToNote') {
        const md = typeof payload.markdown === 'string' ? payload.markdown : ''
        if (!md.trim()) {
          reply({ ok: false })
          return
        }
        if (!onInsertToNote) {
          onToast?.('请先在主窗口打开一篇笔记，或点击复制结果', 'info')
          reply({ ok: false })
          return
        }
        try {
          await onInsertToNote(md)
          onToast?.('已插入当前笔记', 'success')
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
        if (!onCreateNoteWithText || !md.trim()) {
          onToast?.('当前无法新建笔记，请先打开笔记库', 'info')
          reply({ ok: false })
          return
        }
        try {
          await onCreateNoteWithText(title, md)
          onToast?.(`已另存为新笔记「${title}」`, 'success')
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
        if (msg) onToast?.(msg, kind)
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
          if (!onRequestAiConsent) {
            reply({ ok: false, error: '当前环境未授权扩展调用内置 AI 模型' })
            return
          }
          const allowed = await onRequestAiConsent(
            pluginName || pluginId,
            prompt.replace(/\s+/g, ' ').slice(0, 140)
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
        const sysPrompt =
          typeof payload.systemPrompt === 'string' && payload.systemPrompt.trim()
            ? payload.systemPrompt.trim().slice(0, 2000)
            : '你是 MarkVault 扩展助手，请根据用户请求给出简洁、准确、结构化的结果。'
        const reqTier =
          typeof payload.tier === 'string' && VALID_SDK_TIERS.has(payload.tier as AiModelTier)
            ? (payload.tier as AiModelTier)
            : 'main'
        try {
          const handle = runAiStream({
            messages: [
              { role: 'system', content: sysPrompt },
              { role: 'user', content: prompt }
            ],
            surface: 'plugin-sdk',
            tier: reqTier,
            maxOutputTokens: 4096
          })
          const result = await handle.promise
          reply({ ok: true, text: result.fullText, model: cfg?.model ?? '' })
        } catch (err) {
          reply({
            ok: false,
            error: err instanceof Error ? err.message : 'AI 调用失败'
          })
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
    return () => window.removeEventListener('message', onMessage)
  }, [iframeRef, initialText, onCreateNoteWithText, onInsertToNote, onRequestAiConsent, onRuntimeError, onToast, pluginId, pluginName])

  return { theme }
}
