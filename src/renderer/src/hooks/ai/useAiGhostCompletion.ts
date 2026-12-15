import { useCallback, useEffect, useRef, useState } from 'react'
import { AI_PROMPTS_ZH } from '../../../../shared/ai/prompts'
import { aiClient, type RunningAiStreamHandle } from '../../services/ai/aiClient'

const GHOST_DEBOUNCE_MS = 800
const DAILY_COUNT_STORAGE_KEY = 'mv:ai:ghostDailyCount'

function getTodayKey(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function readDailyGhostCount(): number {
  try {
    const raw = JSON.parse(localStorage.getItem(DAILY_COUNT_STORAGE_KEY) || '{}') as {
      date?: string
      count?: number
    }
    return raw.date === getTodayKey() ? Number(raw.count) || 0 : 0
  } catch {
    return 0
  }
}

function incrementDailyGhostCount(): number {
  const next = readDailyGhostCount() + 1
  try {
    localStorage.setItem(
      DAILY_COUNT_STORAGE_KEY,
      JSON.stringify({ date: getTodayKey(), count: next })
    )
  } catch {
    // ignore
  }
  return next
}

/**
 * Opt-in experimental ghost completion hook:
 * - Zero timers, zero listeners, zero network requests when `enabled === false`.
 * - Triggers 800ms after typing stops at a plain paragraph tail (outside fences/tables/IME).
 * - Enforces daily cap (default 300) and aborts immediately on any new keystroke or lock.
 */
export function useAiGhostCompletion(params: {
  enabled: boolean
  dailyCap: number
  isLocked: boolean
  noteId: string | null
  noteTitle: string
  textBeforeCursor: string
  inCodeOrTable: boolean
  isComposing: boolean
}): {
  suggestion: string
  dismiss: () => void
  consume: () => string
} {
  const [suggestion, setSuggestion] = useState('')
  const streamRef = useRef<RunningAiStreamHandle | null>(null)
  const timerRef = useRef<number | null>(null)

  const cancel = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
    if (streamRef.current) {
      streamRef.current.abort()
      streamRef.current = null
    }
  }, [])

  const dismiss = useCallback(() => {
    cancel()
    setSuggestion('')
  }, [cancel])

  const consume = useCallback(() => {
    const current = suggestion
    cancel()
    setSuggestion('')
    return current
  }, [cancel, suggestion])

  useEffect(() => {
    cancel()
    setSuggestion('')
    if (
      !params.enabled ||
      params.isLocked ||
      !params.noteId ||
      params.inCodeOrTable ||
      params.isComposing
    ) {
      return
    }
    const tail = params.textBeforeCursor
    if (tail.trim().length < 24 || tail.endsWith('\n\n')) {
      return
    }
    if (readDailyGhostCount() >= params.dailyCap) {
      return
    }

    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      incrementDailyGhostCount()
      const contextSlice = tail.slice(-1500)
      const handle = aiClient.runStream({
        messages: [
          {
            role: 'user',
            content: `${AI_PROMPTS_ZH['write.ghost']}\n\n笔记标题：${params.noteTitle || '无标题'}\n光标前文：\n${contextSlice}`
          }
        ],
        capability: 'write.ghost',
        surface: 'inline-ghost',
        tier: 'fast',
        maxOutputTokens: 60,
        handlers: {
          onDone: ({ fullText }) => {
            streamRef.current = null
            const clean = fullText.replace(/^[\r\n]+/, '').split('\n')[0]?.trimEnd() || ''
            if (clean && clean.length <= 120) {
              setSuggestion(clean)
            }
          },
          onError: () => {
            streamRef.current = null
          }
        }
      })
      streamRef.current = handle
    }, GHOST_DEBOUNCE_MS)

    return cancel
  }, [
    cancel,
    params.dailyCap,
    params.enabled,
    params.inCodeOrTable,
    params.isComposing,
    params.isLocked,
    params.noteId,
    params.noteTitle,
    params.textBeforeCursor
  ])

  return { suggestion, dismiss, consume }
}
