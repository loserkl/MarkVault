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

interface FormatBarProps {
  onUndo: () => void
  onRedo: () => void
  onLinePrefix: (prefix: string) => void
  onWrap: (before: string, after?: string, placeholder?: string) => void
}

export const FormatBar: React.FC<FormatBarProps> = ({
  onUndo,
  onRedo,
  onLinePrefix,
  onWrap
}) => (
  <div className="h-9 shrink-0 px-4 border-b border-separator bg-list flex items-center gap-1 overflow-x-auto">
    <IconButton label="撤销" shortcut="Mod+Z" onClick={onUndo}>
      <Undo2 className="w-4 h-4" strokeWidth={1.75} />
    </IconButton>
    <IconButton label="重做" shortcut="Mod+Shift+Z" onClick={onRedo}>
      <Redo2 className="w-4 h-4" strokeWidth={1.75} />
    </IconButton>

    <div className="w-px h-4 bg-separator mx-1 shrink-0" />

    <IconButton label="一级标题" onClick={() => onLinePrefix('# ')}>
      <Heading1 className="w-4 h-4" strokeWidth={1.75} />
    </IconButton>
    <IconButton label="二级标题" onClick={() => onLinePrefix('## ')}>
      <Heading2 className="w-4 h-4" strokeWidth={1.75} />
    </IconButton>
    <IconButton label="三级标题" onClick={() => onLinePrefix('### ')}>
      <Heading3 className="w-4 h-4" strokeWidth={1.75} />
    </IconButton>

    <div className="w-px h-4 bg-separator mx-1 shrink-0" />

    <IconButton label="加粗" shortcut="Mod+B" onClick={() => onWrap('**', '**', '加粗')}>
      <Bold className="w-4 h-4" strokeWidth={1.75} />
    </IconButton>
    <IconButton label="斜体" shortcut="Mod+I" onClick={() => onWrap('*', '*', '斜体')}>
      <Italic className="w-4 h-4" strokeWidth={1.75} />
    </IconButton>
    <IconButton label="下划线" onClick={() => onWrap('<u>', '</u>', '下划线')}>
      <Underline className="w-4 h-4" strokeWidth={1.75} />
    </IconButton>
    <IconButton label="高亮" shortcut="Mod+Shift+H" onClick={() => onWrap('==', '==', '高亮')}>
      <Highlighter className="w-4 h-4" strokeWidth={1.75} />
    </IconButton>
    <IconButton label="删除线" shortcut="Mod+Shift+X" onClick={() => onWrap('~~', '~~', '删除线')}>
      <Strikethrough className="w-4 h-4" strokeWidth={1.75} />
    </IconButton>
    <IconButton label="行内代码" shortcut="Mod+E" onClick={() => onWrap('`', '`', 'code')}>
      <Code className="w-4 h-4" strokeWidth={1.75} />
    </IconButton>

    <div className="w-px h-4 bg-separator mx-1 shrink-0" />

    <IconButton label="引用" onClick={() => onLinePrefix('> ')}>
      <Quote className="w-4 h-4" strokeWidth={1.75} />
    </IconButton>
    <IconButton label="无序列表" onClick={() => onLinePrefix('- ')}>
      <List className="w-4 h-4" strokeWidth={1.75} />
    </IconButton>
    <IconButton label="有序列表" onClick={() => onLinePrefix('1. ')}>
      <ListOrdered className="w-4 h-4" strokeWidth={1.75} />
    </IconButton>
    <IconButton label="待办清单" shortcut="Mod+L" onClick={() => onLinePrefix('- [ ] ')}>
      <CheckSquare className="w-4 h-4" strokeWidth={1.75} />
    </IconButton>
  </div>
)
