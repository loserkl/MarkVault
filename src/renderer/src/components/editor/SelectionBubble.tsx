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
import type { ActiveFormatState } from './RichMarkdownEditor'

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
  // Legacy raw-mode callbacks (used in Source/Split CodeMirror view)
  onLinePrefix?: (prefix: string) => void
  onWrap?: (before: string, after?: string) => void
}

const BubbleBtn: React.FC<{
  label: string
  active?: boolean
  onClick: () => void
  children: React.ReactNode
}> = ({ label, active, onClick, children }) => (
  <button
    type="button"
    aria-label={label}
    onClick={onClick}
    className={`w-7 h-7 rounded-sm transition-colors flex items-center justify-center ${
      active ? 'bg-accent text-on-accent' : 'hover:bg-subtle-hover'
    }`}
  >
    {children}
  </button>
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
      className="fixed z-[50] px-1.5 py-1 rounded-xl bg-hud text-hud-text backdrop-blur-md shadow-popover ring-1 ring-white/10 dark:ring-black/10 flex items-center gap-0.5 mv-animate-in"
    >
      <BubbleBtn
        label="二级标题"
        active={active?.h2}
        onClick={() => (onToggleHeading ? onToggleHeading() : onLinePrefix?.('## '))}
      >
        <span className="text-caption font-semibold">H2</span>
      </BubbleBtn>
      <div className="w-px h-4 bg-separator-strong mx-0.5" />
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
        <Highlighter
          className={`w-4 h-4 ${active?.highlight ? 'text-on-accent' : 'text-warning'}`}
          strokeWidth={1.75}
        />
      </BubbleBtn>
      <BubbleBtn
        label="行内代码"
        active={active?.code}
        onClick={() => (onToggleCode ? onToggleCode() : onWrap?.('`', '`'))}
      >
        <Code className="w-4 h-4" strokeWidth={1.75} />
      </BubbleBtn>
      <BubbleBtn
        label="超链接"
        onClick={() => (onOpenLink ? onOpenLink() : onWrap?.('[', '](https://)'))}
      >
        <LinkIcon className="w-4 h-4" strokeWidth={1.75} />
      </BubbleBtn>
    </div>,
    document.body
  )
}
