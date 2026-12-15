import React, { useEffect, useState } from 'react'
import { FileText, Sparkles } from 'lucide-react'
import { aiClient } from '../../services/ai/aiClient'

interface AiRelatedNotesPanelProps {
  noteId: string | null
  enabled: boolean
  isLocked: boolean
  onSelectNote: (noteId: string) => void
}

/**
 * Local-only semantically related notes section in Inspector (zero network requests).
 * Automatically hidden when semantic index is disabled or has no matches.
 */
export const AiRelatedNotesPanel: React.FC<AiRelatedNotesPanelProps> = ({
  noteId,
  enabled,
  isLocked,
  onSelectNote
}) => {
  const [items, setItems] = useState<Array<{ noteId: string; title: string; score: number }>>([])

  useEffect(() => {
    if (!enabled || !noteId || isLocked) {
      setItems([])
      return
    }
    let alive = true
    void aiClient.getRelatedNotes(noteId, 5).then((list) => {
      if (alive) setItems(list)
    })
    return () => {
      alive = false
    }
  }, [enabled, isLocked, noteId])

  if (!enabled || isLocked || items.length === 0) return null

  return (
    <div className="pt-3 border-t border-hairline space-y-1.5">
      <div className="flex items-center gap-1.5 text-caption font-semibold text-secondary px-1">
        <Sparkles className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
        <span>语义相关笔记</span>
      </div>
      <div className="space-y-1">
        {items.map((item) => (
          <button
            key={item.noteId}
            type="button"
            data-composite-row
            onClick={() => onSelectNote(item.noteId)}
            className="w-full px-2 py-1.5 rounded-lg hover:bg-subtle text-left flex items-center justify-between gap-2 transition-colors"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <FileText className="w-3.5 h-3.5 text-tertiary shrink-0" strokeWidth={1.75} />
              <span className="text-footnote text-primary truncate">{item.title}</span>
            </span>
            <span className="text-caption text-tertiary tabular-nums shrink-0">
              {Math.round(item.score * 100)}%
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}
