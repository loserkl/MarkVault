import React, { useEffect, useRef, useState } from 'react'
import { Sparkles, Tag, X } from 'lucide-react'
import { AI_PROMPTS_ZH } from '../../../../shared/ai/prompts'
import { aiClient } from '../../services/ai/aiClient'
import { Button, IconButton } from '../../ui'

interface AiTitleTagSuggestionBarProps {
  enabled: boolean
  noteId: string
  noteTitle: string
  contentMd: string
  existingTags: readonly string[]
  isLocked: boolean
  onApplyTitle: (title: string) => void
  onApplyTag: (tag: string) => void
}

const COOLDOWN_MS = 24 * 60 * 60 * 1000
const STORAGE_PREFIX = 'mv:ai:titleTagCooldown:'
const DISMISS_PREFIX = 'mv:ai:titleTagDismiss:'

function isDailyNoteTitle(title: string): boolean {
  return /^\d{4}-\d{2}-\d{2}\b/.test(title.trim())
}

/**
 * Opt-in (default OFF) subtle suggestion strip shown beneath the note title when a note >= 200 chars
 * has been saved. Never auto-writes; user clicks any title or tag chip to adopt it.
 */
export const AiTitleTagSuggestionBar: React.FC<AiTitleTagSuggestionBarProps> = ({
  enabled,
  noteId,
  noteTitle,
  contentMd,
  existingTags,
  isLocked,
  onApplyTitle,
  onApplyTag
}) => {
  const [titles, setTitles] = useState<string[]>([])
  const [tags, setTags] = useState<string[]>([])
  const [dismissed, setDismissed] = useState(false)
  const noteTitleRef = useRef(noteTitle)
  noteTitleRef.current = noteTitle
  const existingTagsRef = useRef(existingTags)
  existingTagsRef.current = existingTags

  useEffect(() => {
    setTitles([])
    setTags([])
    setDismissed(false)
    if (!enabled || isLocked || !noteId) return
    if (isDailyNoteTitle(noteTitleRef.current)) return
    if (contentMd.trim().length < 200) return

    try {
      if (localStorage.getItem(`${DISMISS_PREFIX}${noteId}`) === '1') {
        setDismissed(true)
        return
      }
      const lastTs = Number(localStorage.getItem(`${STORAGE_PREFIX}${noteId}`) || 0)
      if (lastTs > 0 && Date.now() - lastTs < COOLDOWN_MS) return
    } catch {
      // ignore storage errors
    }

    let cancelled = false
    const timer = window.setTimeout(() => {
      void aiClient
        .runJob<{ titles?: string[]; tags?: string[] }>({
          capability: 'write.title-tags-auto',
          surface: 'note-header',
          tier: 'fast',
          userPrompt: `${AI_PROMPTS_ZH['write.title-tags-json']}\n\n正文内容：\n${contentMd.slice(0, 3000)}`
        })
        .then((res) => {
          if (cancelled || !res.ok) return
          try {
            localStorage.setItem(`${STORAGE_PREFIX}${noteId}`, String(Date.now()))
          } catch {
            // ignore
          }
          const currentTitle = noteTitleRef.current.trim()
          const nextTitles = Array.isArray(res.data.titles)
            ? res.data.titles
                .map((s) => String(s).trim())
                .filter((s) => s && s !== currentTitle)
                .slice(0, 3)
            : []
          const existingSet = new Set(existingTagsRef.current.map((t) => t.toLowerCase()))
          const nextTags = Array.isArray(res.data.tags)
            ? res.data.tags
                .map((s) => String(s).replace(/^#/, '').trim())
                .filter((s) => s && !existingSet.has(s.toLowerCase()))
                .slice(0, 5)
            : []
          setTitles(nextTitles)
          setTags(nextTags)
        })
    }, 1800)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [enabled, isLocked, noteId, contentMd.length >= 200])

  if (!enabled || isLocked || dismissed || (titles.length === 0 && tags.length === 0)) {
    return null
  }

  const handleDismiss = () => {
    setDismissed(true)
    try {
      localStorage.setItem(`${DISMISS_PREFIX}${noteId}`, '1')
    } catch {
      // ignore
    }
  }

  return (
    <div
      data-ai-title-tag-bar
      className="mt-2 px-3 py-2 rounded-xl border border-separator bg-sidebar/60 flex flex-wrap items-center gap-2 text-caption mv-animate-in"
    >
      <span className="inline-flex items-center gap-1 text-accent font-medium shrink-0">
        <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
        <span>AI 建议</span>
      </span>

      {titles.map((t) => (
        <Button
          key={t}
          size="xs"
          variant="secondary"
          type="button"
          onClick={() => {
            onApplyTitle(t)
            setTitles([])
          }}
          title="点击采用为笔记标题"
        >
          {t}
        </Button>
      ))}

      {tags.map((tag) => (
        <Button
          key={tag}
          size="xs"
          variant="plain"
          type="button"
          icon={<Tag className="w-3 h-3 text-accent" strokeWidth={1.75} />}
          onClick={() => {
            onApplyTag(tag)
            setTags((prev) => prev.filter((x) => x !== tag))
          }}
          title="点击添加此标签"
        >
          #{tag}
        </Button>
      ))}

      <div className="ml-auto">
        <IconButton size="xs" label="忽略建议" onClick={handleDismiss}>
          <X className="w-3.5 h-3.5" strokeWidth={1.75} />
        </IconButton>
      </div>
    </div>
  )
}
