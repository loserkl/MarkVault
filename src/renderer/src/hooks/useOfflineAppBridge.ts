import { useEffect, useState, type RefObject } from 'react'
import { copyTextToClipboard, readTextFromClipboard } from '../utils/clipboardWrite'

interface OfflineBridgeOptions {
  pluginId: string
  initialText?: string | null
  onInsertToNote?: (markdown: string) => void | Promise<boolean | void>
  onCreateNoteWithText?: (title: string, markdown: string) => void | Promise<boolean | void>
  onToast?: (message: string, kind?: 'info' | 'success' | 'error') => void
}

const MAX_STORAGE_VALUE_CHARS = 128 * 1024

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
  const { pluginId, initialText, onInsertToNote, onCreateNoteWithText, onToast } = options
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
  }, [iframeRef, initialText, onCreateNoteWithText, onInsertToNote, onToast, pluginId])

  return { theme }
}
