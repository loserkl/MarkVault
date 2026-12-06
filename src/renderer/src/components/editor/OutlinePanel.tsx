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
  <aside className="mv-thin-scroll w-60 shrink-0 h-full overflow-y-auto border-l border-separator bg-list/80 px-3.5 py-4 space-y-5 mv-slide-left">
    <div>
      <div className="px-2 text-caption font-semibold text-tertiary uppercase tracking-wider mb-2.5 flex items-center justify-between">
        <span>文档大纲</span>
        {headings.length > 0 && (
          <span className="font-mono tabular-nums text-[10px] opacity-75">{headings.length}</span>
        )}
      </div>
      {headings.length === 0 ? (
        <div className="px-2 text-footnote text-tertiary">输入 # 创建标题</div>
      ) : (
        <div className="space-y-0.5 border-l border-separator/75 ml-1.5 pl-1">
          {headings.map((h) => (
            <button
              key={h.id}
              type="button"
              onClick={() => onJumpHeading(h)}
              style={{ paddingLeft: `${(h.level - 1) * 11 + 8}px` }}
              className={`w-full text-left text-footnote py-1.5 pr-2 rounded-lg hover:bg-subtle hover:text-primary hover:translate-x-0.5 truncate block transition-all duration-150 ${
                h.level === 1 ? 'font-medium text-primary' : 'text-secondary'
              }`}
            >
              {h.text}
            </button>
          ))}
        </div>
      )}
    </div>

    <div className="border-t border-separator/80 pt-4">
      <div className="px-2 text-caption font-semibold text-tertiary uppercase tracking-wider mb-2.5 flex items-center justify-between">
        <span>反向链接</span>
        <span className="font-mono tabular-nums text-[10px] opacity-75">{backlinks.length}</span>
      </div>
      {backlinks.length === 0 ? (
        <div className="px-2 text-footnote text-tertiary leading-relaxed">
          在其他笔记中写{' '}
          <code className="px-1.5 py-0.5 rounded-sm bg-subtle border border-separator/70 text-secondary text-caption">
            [[{noteTitle}]]
          </code>{' '}
          建立双链
        </div>
      ) : (
        <div className="space-y-2 mv-stagger">
          {backlinks.map((bl) => (
            <button
              key={bl.id}
              type="button"
              onClick={() => onSelectNote(bl.id)}
              className="w-full text-left px-3 py-2.5 rounded-xl mv-surface-card mv-card-interactive hover:border-accent/45"
            >
              <div className="text-footnote font-medium text-primary truncate">{bl.title}</div>
              <div className="text-caption text-secondary truncate mt-1">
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
