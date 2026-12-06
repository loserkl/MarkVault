import React from 'react'
import { createPortal } from 'react-dom'
import {
  Bold,
  Italic,
  Underline,
  Strikethrough,
  Highlighter,
  Code,
  Link as LinkIcon
} from 'lucide-react'
import type { SelectionBubbleState } from './useCodeMirror'

interface SelectionBubbleProps {
  position: SelectionBubbleState | null
  onLinePrefix: (prefix: string) => void
  onWrap: (before: string, after?: string) => void
}

const BubbleBtn: React.FC<{
  label: string
  onClick: () => void
  children: React.ReactNode
}> = ({ label, onClick, children }) => (
  <button
    type="button"
    aria-label={label}
    onClick={onClick}
    className="w-7 h-7 rounded-sm hover:bg-subtle-hover transition-colors flex items-center justify-center"
  >
    {children}
  </button>
)

export const SelectionBubble: React.FC<SelectionBubbleProps> = ({
  position,
  onLinePrefix,
  onWrap
}) => {
  if (!position) return null

  return createPortal(
    <div
      style={{
        left: `${position.x}px`,
        top: `${position.y}px`,
        transform: 'translateX(-50%)'
      }}
      onMouseDown={(e) => e.preventDefault()}
      className="fixed z-[85] px-1 py-1 rounded-lg bg-hud text-hud-text backdrop-blur-md shadow-popover border border-separator-strong flex items-center gap-0.5 mv-animate-in"
    >
      <BubbleBtn label="二级标题" onClick={() => onLinePrefix('## ')}>
        <span className="text-caption font-semibold">H2</span>
      </BubbleBtn>
      <div className="w-px h-4 bg-separator-strong mx-0.5" />
      <BubbleBtn label="加粗" onClick={() => onWrap('**', '**')}>
        <Bold className="w-4 h-4" strokeWidth={1.75} />
      </BubbleBtn>
      <BubbleBtn label="斜体" onClick={() => onWrap('*', '*')}>
        <Italic className="w-4 h-4" strokeWidth={1.75} />
      </BubbleBtn>
      <BubbleBtn label="下划线" onClick={() => onWrap('<u>', '</u>')}>
        <Underline className="w-4 h-4" strokeWidth={1.75} />
      </BubbleBtn>
      <BubbleBtn label="删除线" onClick={() => onWrap('~~', '~~')}>
        <Strikethrough className="w-4 h-4" strokeWidth={1.75} />
      </BubbleBtn>
      <BubbleBtn label="高亮" onClick={() => onWrap('==', '==')}>
        <Highlighter className="w-4 h-4 text-warning" strokeWidth={1.75} />
      </BubbleBtn>
      <BubbleBtn label="行内代码" onClick={() => onWrap('`', '`')}>
        <Code className="w-4 h-4" strokeWidth={1.75} />
      </BubbleBtn>
      <BubbleBtn label="超链接" onClick={() => onWrap('[', '](https://)')}>
        <LinkIcon className="w-4 h-4" strokeWidth={1.75} />
      </BubbleBtn>
    </div>,
    document.body
  )
}
