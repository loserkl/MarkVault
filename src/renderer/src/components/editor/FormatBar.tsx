import React from 'react'
import {
  Undo2,
  Redo2,
  Heading1,
  Heading2,
  Heading3,
  Bold,
  Italic,
  Underline,
  Highlighter,
  Strikethrough,
  Code,
  Quote,
  List,
  ListOrdered,
  CheckSquare
} from 'lucide-react'
import { IconButton } from '../../ui'
import type { ActiveFormatState } from './RichMarkdownEditor'

interface FormatBarProps {
  active?: ActiveFormatState
  onUndo: () => void
  onRedo: () => void
  onToggleHeading: (level: 1 | 2 | 3) => void
  onToggleBold: () => void
  onToggleItalic: () => void
  onToggleUnderline: () => void
  onToggleHighlight: () => void
  onToggleStrike: () => void
  onToggleCode: () => void
  onToggleBlockquote: () => void
  onToggleBulletList: () => void
  onToggleOrderedList: () => void
  onToggleTaskList: () => void
}

export const FormatBar: React.FC<FormatBarProps> = React.memo(({
  active,
  onUndo,
  onRedo,
  onToggleHeading,
  onToggleBold,
  onToggleItalic,
  onToggleUnderline,
  onToggleHighlight,
  onToggleStrike,
  onToggleCode,
  onToggleBlockquote,
  onToggleBulletList,
  onToggleOrderedList,
  onToggleTaskList
}) => (
  <div
    onMouseDown={(e) => e.preventDefault()}
    className="shrink-0 px-4 pt-2.5 pb-1 flex justify-center select-none"
  >
    <div className="mv-format-bar inline-flex items-center gap-0.5 px-1.5 py-1 rounded-[11px] mv-floating-dock border border-separator/80 ring-1 ring-black/[0.03] dark:ring-white/[0.06] max-w-full overflow-x-auto mv-thin-scroll">
      <IconButton label="撤销" shortcut="Mod+Z" onClick={onUndo}>
        <Undo2 className="w-3.5 h-3.5" strokeWidth={1.85} />
      </IconButton>
      <IconButton label="重做" shortcut="Mod+Shift+Z" onClick={onRedo}>
        <Redo2 className="w-3.5 h-3.5" strokeWidth={1.85} />
      </IconButton>

      <div className="w-px h-3.5 bg-separator/80 mx-1 shrink-0" />

      <IconButton label="一级标题" active={active?.h1} onClick={() => onToggleHeading(1)}>
        <Heading1 className="w-3.5 h-3.5" strokeWidth={1.85} />
      </IconButton>
      <IconButton label="二级标题" active={active?.h2} onClick={() => onToggleHeading(2)}>
        <Heading2 className="w-3.5 h-3.5" strokeWidth={1.85} />
      </IconButton>
      <IconButton label="三级标题" active={active?.h3} onClick={() => onToggleHeading(3)}>
        <Heading3 className="w-3.5 h-3.5" strokeWidth={1.85} />
      </IconButton>

      <div className="w-px h-3.5 bg-separator/80 mx-1 shrink-0" />

      <IconButton label="加粗" shortcut="Mod+B" active={active?.bold} onClick={onToggleBold}>
        <Bold className="w-3.5 h-3.5" strokeWidth={1.85} />
      </IconButton>
      <IconButton label="斜体" shortcut="Mod+I" active={active?.italic} onClick={onToggleItalic}>
        <Italic className="w-3.5 h-3.5" strokeWidth={1.85} />
      </IconButton>
      <IconButton label="下划线" shortcut="Mod+U" active={active?.underline} onClick={onToggleUnderline}>
        <Underline className="w-3.5 h-3.5" strokeWidth={1.85} />
      </IconButton>
      <IconButton
        label="高亮"
        shortcut="Mod+Shift+H"
        active={active?.highlight}
        onClick={onToggleHighlight}
      >
        <Highlighter className="w-3.5 h-3.5" strokeWidth={1.85} />
      </IconButton>
      <IconButton
        label="删除线"
        shortcut="Mod+Shift+X"
        active={active?.strike}
        onClick={onToggleStrike}
      >
        <Strikethrough className="w-3.5 h-3.5" strokeWidth={1.85} />
      </IconButton>
      <IconButton label="行内代码" shortcut="Mod+E" active={active?.code} onClick={onToggleCode}>
        <Code className="w-3.5 h-3.5" strokeWidth={1.85} />
      </IconButton>

      <div className="w-px h-3.5 bg-separator/80 mx-1 shrink-0" />

      <IconButton label="引用" active={active?.blockquote} onClick={onToggleBlockquote}>
        <Quote className="w-3.5 h-3.5" strokeWidth={1.85} />
      </IconButton>
      <IconButton label="无序列表" active={active?.bulletList} onClick={onToggleBulletList}>
        <List className="w-3.5 h-3.5" strokeWidth={1.85} />
      </IconButton>
      <IconButton label="有序列表" active={active?.orderedList} onClick={onToggleOrderedList}>
        <ListOrdered className="w-3.5 h-3.5" strokeWidth={1.85} />
      </IconButton>
      <IconButton
        label="待办清单"
        shortcut="Mod+L"
        active={active?.taskList}
        onClick={onToggleTaskList}
      >
        <CheckSquare className="w-3.5 h-3.5" strokeWidth={1.85} />
      </IconButton>
    </div>
  </div>
))
FormatBar.displayName = 'FormatBar'
