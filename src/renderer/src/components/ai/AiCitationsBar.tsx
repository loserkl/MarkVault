import React from 'react'
import { BookOpen } from 'lucide-react'
import type { AiCitationItem } from '../../../../shared/types'

interface AiCitationsBarProps {
  citations: readonly AiCitationItem[]
  onOpenCitation: (citation: AiCitationItem) => void
}

export const AiCitationsBar: React.FC<AiCitationsBarProps> = ({ citations, onOpenCitation }) => {
  if (!citations || citations.length === 0) return null
  return (
    <div className="mt-2 pt-2 border-t border-hairline space-y-1.5">
      <div className="flex items-center gap-1.5 text-caption font-medium text-tertiary">
        <BookOpen className="w-3 h-3 shrink-0" strokeWidth={1.75} />
        <span>引用来源（点击跳转原文）</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {citations.map((cit) => (
          <button
            key={`${cit.noteId}-${cit.index}`}
            type="button"
            data-composite-row
            onClick={() => onOpenCitation(cit)}
            title={cit.snippet.slice(0, 180)}
            className="inline-flex items-center gap-1.5 max-w-full px-2 py-1 rounded-lg border border-separator bg-sidebar hover:bg-subtle hover:border-separator-strong text-left transition-colors"
          >
            <span className="inline-flex items-center justify-center w-4 h-4 rounded-sm bg-accent-soft text-accent text-caption font-mono font-semibold shrink-0">
              {cit.index}
            </span>
            <span className="text-caption text-primary font-medium truncate max-w-[140px]">
              {cit.noteTitle}
            </span>
            {cit.headingPath && cit.headingPath !== cit.noteTitle && (
              <span className="text-caption text-tertiary truncate max-w-[120px]">
                › {cit.headingPath}
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  )
}
