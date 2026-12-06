import React from 'react'
import type { NoteSummary } from '@shared/types'

export interface TocHeading {
  id: string
  level: number
  text: string
  line: number
}

interface OutlinePanelProps {
  noteTitle: string
  headings: TocHeading[]
  backlinks: NoteSummary[]
  onJumpHeading: (heading: TocHeading) => void
  onSelectNote: (noteId: string) => void
}

export const OutlinePanel: React.FC<OutlinePanelProps> = React.memo(({
  noteTitle,
  headings,
  backlinks,
  onJumpHeading,
  onSelectNote
}) => (
  <aside className="w-56 shrink-0 h-full overflow-y-auto border-l border-separator bg-list p-4 space-y-6 mv-slide-left">
    <div>
      <div className="text-caption font-semibold text-secondary mb-2">文档大纲</div>
      {headings.length === 0 ? (
        <div className="text-footnote text-tertiary">输入 # 创建标题</div>
      ) : (
        <div className="space-y-0.5">
          {headings.map((h) => (
            <button
              key={h.id}
              type="button"
              onClick={() => onJumpHeading(h)}
              style={{ paddingLeft: `${(h.level - 1) * 12 + 8}px` }}
              className="w-full text-left text-footnote py-1 pr-2 rounded-sm hover:bg-subtle hover:translate-x-0.5 text-primary truncate block transition-all duration-150"
            >
              {h.text}
            </button>
          ))}
        </div>
      )}
    </div>

    <div className="border-t border-separator pt-4">
      <div className="text-caption font-semibold text-secondary mb-2 flex items-center justify-between">
        <span>反向链接</span>
        <span className="font-mono tabular-nums">{backlinks.length}</span>
      </div>
      {backlinks.length === 0 ? (
        <div className="text-footnote text-tertiary leading-relaxed">
          在其他笔记中写 <code>[[{noteTitle}]]</code> 建立双链
        </div>
      ) : (
        <div className="space-y-2">
          {backlinks.map((bl) => (
            <button
              key={bl.id}
              type="button"
              onClick={() => onSelectNote(bl.id)}
              className="w-full text-left p-2 rounded-md bg-elevated border border-separator hover:border-accent transition-colors"
            >
              <div className="text-footnote font-medium text-primary truncate">{bl.title}</div>
              <div className="text-caption text-secondary truncate mt-0.5">
                {bl.summary || '点击跳转'}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  </aside>
))
OutlinePanel.displayName = 'OutlinePanel'
