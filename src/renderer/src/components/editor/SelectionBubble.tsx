import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Bold,
  Italic,
  Underline,
  Strikethrough,
  Highlighter,
  Code,
  Link as LinkIcon,
  Sparkles,
  X
} from 'lucide-react'
import { Tooltip } from '../../ui'
import type { SelectionBubbleState } from './useCodeMirror'
import type { ActiveFormatState } from './RichMarkdownEditor'

export type SelectionAiAction = 'polish' | 'concise' | 'translate' | 'explain' | 'ask'

interface SelectionBubbleProps {
  position: SelectionBubbleState | null
  active?: Partial<ActiveFormatState>
  onToggleHeading?: () => void
  onToggleBold?: () => void
  onToggleItalic?: () => void
  onToggleUnderline?: () => void
  onToggleStrike?: () => void
  onToggleHighlight?: () => void
  onToggleCode?: () => void
  onOpenLink?: () => void
  onAiAction?: (action: SelectionAiAction) => void
  // Legacy raw-mode callbacks (used in Source/Split CodeMirror view)
  onLinePrefix?: (prefix: string) => void
  onWrap?: (before: string, after?: string) => void
}

const AI_SELECTION_ACTIONS: Array<{ id: SelectionAiAction; label: string }> = [
  { id: 'polish', label: '润色' },
  { id: 'concise', label: '精简' },
  { id: 'translate', label: '翻译' },
  { id: 'explain', label: '解释' },
  { id: 'ask', label: '提问' }
]

const BubbleBtn: React.FC<{
  label: string
  active?: boolean
  onClick: () => void
  children: React.ReactNode
}> = ({ label, active, onClick, children }) => (
  <Tooltip label={label}><button
    type="button"
    aria-label={label}
    onClick={onClick}
    className={`w-7 h-7 rounded-md transition-colors flex items-center justify-center ${
      active
        ? 'bg-accent-soft text-accent font-semibold'
        : 'text-secondary hover:bg-subtle hover:text-primary'
    }`}
  >
    {children}
  </button></Tooltip>
)

export const SelectionBubble: React.FC<SelectionBubbleProps> = ({
  position,
  active,
  onToggleHeading,
  onToggleBold,
  onToggleItalic,
  onToggleUnderline,
  onToggleStrike,
  onToggleHighlight,
  onToggleCode,
  onOpenLink,
  onAiAction,
  onLinePrefix,
  onWrap
}) => {
  const [aiMode, setAiMode] = useState(false)

  useEffect(() => {
    setAiMode(false)
  }, [position?.x, position?.y])

  if (!position) return null

  return createPortal(
    <div
      style={{
        left: `${position.x}px`,
        top: `${position.y}px`,
        transform: 'translateX(-50%)'
      }}
      onMouseDown={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      onClick={(e) => e.stopPropagation()}
      className="fixed z-editor-popover px-1.5 py-1 rounded-xl bg-elevated shadow-floating-bar border border-separator-strong ring-1 ring-black/[0.04] dark:ring-white/[0.06] flex items-center gap-0.5 select-none mv-animate-in"
    >
      {aiMode && onAiAction ? (
        <>
          <span className="inline-flex items-center gap-1 pl-1.5 pr-1 text-caption font-semibold text-accent">
            <Sparkles className="w-3.5 h-3.5" strokeWidth={2} />
            <span>AI</span>
          </span>
          <div className="w-px h-4 bg-separator mx-0.5" />
          {AI_SELECTION_ACTIONS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setAiMode(false)
                onAiAction(item.id)
              }}
              className="h-7 px-2.5 rounded-md text-caption font-medium text-primary hover:bg-accent-soft hover:text-accent transition-colors active:scale-95"
            >
              {item.label}
            </button>
          ))}
          <button
            type="button"
            aria-label="返回格式栏"
            onClick={() => setAiMode(false)}
            className="w-6 h-7 rounded-md flex items-center justify-center text-tertiary hover:bg-subtle hover:text-primary transition-colors"
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
        </>
      ) : (
        <>
          <BubbleBtn
            label="二级标题"
            active={active?.h2}
            onClick={() => (onToggleHeading ? onToggleHeading() : onLinePrefix?.('## '))}
          >
            <span className="text-caption font-semibold">H2</span>
          </BubbleBtn>
          <div className="w-px h-4 bg-separator mx-0.5" />
          <BubbleBtn
            label="加粗"
            active={active?.bold}
            onClick={() => (onToggleBold ? onToggleBold() : onWrap?.('**', '**'))}
          >
            <Bold className="w-4 h-4" strokeWidth={1.75} />
          </BubbleBtn>
          <BubbleBtn
            label="斜体"
            active={active?.italic}
            onClick={() => (onToggleItalic ? onToggleItalic() : onWrap?.('*', '*'))}
          >
            <Italic className="w-4 h-4" strokeWidth={1.75} />
          </BubbleBtn>
          <BubbleBtn
            label="下划线"
            active={active?.underline}
            onClick={() => (onToggleUnderline ? onToggleUnderline() : onWrap?.('<u>', '</u>'))}
          >
            <Underline className="w-4 h-4" strokeWidth={1.75} />
          </BubbleBtn>
          <BubbleBtn
            label="删除线"
            active={active?.strike}
            onClick={() => (onToggleStrike ? onToggleStrike() : onWrap?.('~~', '~~'))}
          >
            <Strikethrough className="w-4 h-4" strokeWidth={1.75} />
          </BubbleBtn>
          <BubbleBtn
            label="高亮"
            active={active?.highlight}
            onClick={() => (onToggleHighlight ? onToggleHighlight() : onWrap?.('==', '=='))}
          >
            <Highlighter className="w-4 h-4" strokeWidth={1.75} />
          </BubbleBtn>
          <BubbleBtn
            label="行内代码"
            active={active?.code}
            onClick={() => (onToggleCode ? onToggleCode() : onWrap?.('`', '`'))}
          >
            <Code className="w-4 h-4" strokeWidth={1.75} />
          </BubbleBtn>
          <BubbleBtn
            label="超链接 (⌘⇧K)"
            onClick={() => (onOpenLink ? onOpenLink() : onWrap?.('[', '](https://)'))}
          >
            <LinkIcon className="w-4 h-4" strokeWidth={1.75} />
          </BubbleBtn>
          {onAiAction && (
            <>
              <div className="w-px h-4 bg-separator mx-0.5" />
              <button
                type="button"
                title="AI 润色 / 精简 / 翻译 / 解释选中文本"
                aria-label="AI 助手处理选中文本"
                onClick={() => setAiMode(true)}
                className="h-7 px-2 rounded-md inline-flex items-center gap-1 text-caption font-medium text-accent hover:bg-accent-soft transition-colors active:scale-95"
              >
                <Sparkles className="w-3.5 h-3.5" strokeWidth={2} />
                <span>AI</span>
              </button>
            </>
          )}
        </>
      )}
    </div>,
    document.body
  )
}
