import React from 'react'

interface EditorFooterProps {
  wordCount: number
  saving: boolean
}

export const EditorFooter: React.FC<EditorFooterProps> = React.memo(({ wordCount, saving }) => {
  const readingMinutes = Math.max(1, Math.ceil((wordCount || 1) / 350))
  return (
    <footer className="h-6 shrink-0 px-6 border-t border-separator bg-window flex items-center justify-between text-caption text-secondary select-none">
      <span className="tabular-nums">
        {wordCount.toLocaleString()} 字 · 约 {readingMinutes} 分钟
      </span>
      <span>{saving ? '正在保存…' : '已保存'}</span>
    </footer>
  )
})
EditorFooter.displayName = 'EditorFooter'
