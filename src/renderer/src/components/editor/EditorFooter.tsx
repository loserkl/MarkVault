import React from 'react'

interface EditorFooterProps {
  wordCount: number
  saving: boolean
}

export const EditorFooter: React.FC<EditorFooterProps> = React.memo(({ wordCount, saving }) => {
  const readingMinutes = Math.max(1, Math.ceil((wordCount || 1) / 350))
  return (
    <footer className="h-9 shrink-0 px-5 border-t border-separator bg-window flex items-center justify-between text-caption text-tertiary select-none">
      <div className="flex items-center gap-2 tabular-nums">
        <span>{wordCount.toLocaleString()} 字</span>
        <span className="opacity-45">·</span>
        <span>约 {readingMinutes} 分钟阅读</span>
      </div>
      <div className="inline-flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className={`w-1.5 h-1.5 rounded-full transition-colors duration-200 ${
            saving ? 'bg-warning animate-pulse' : 'bg-success/80'
          }`}
        />
        <span className={saving ? 'text-secondary' : ''}>{saving ? '正在保存…' : '已保存'}</span>
      </div>
    </footer>
  )
})
EditorFooter.displayName = 'EditorFooter'
