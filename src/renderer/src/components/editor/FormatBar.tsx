import { ToolbarGroup } from '../../ui'
import React, { useEffect, useRef, useState } from 'react'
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
  CheckSquare,
  Table as TableIcon,
  Image as ImageIcon,
  FileCode,
  Plus,
  MoreHorizontal,
  MessageSquareQuote,
  Sigma,
  GitFork,
  ChevronsUpDown,
  Minus,
  Link as LinkIcon,
  FileSymlink,
  Calendar
} from 'lucide-react'
import { shortcut } from '../../data/shortcuts'
import { IconButton, MenuItem, MenuSection, MenuSeparator, PortalMenu } from '../../ui'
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
  onInsertCodeBlock: () => void
  onOpenTableModal: () => void
  onPickImage: () => void
  onInsertCallout: () => void
  onInsertMathBlock: () => void
  onInsertMermaidBlock: () => void
  onInsertDetailsBlock: () => void
  onInsertHorizontalRule: () => void
  onOpenLinkPrompt: () => void
  onOpenWikiLinkPrompt: () => void
  onInsertTimestamp: () => void
  onInsertToc?: () => void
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
  onToggleTaskList,
  onInsertCodeBlock,
  onOpenTableModal,
  onPickImage,
  onInsertCallout,
  onInsertMathBlock,
  onInsertMermaidBlock,
  onInsertDetailsBlock,
  onInsertHorizontalRule,
  onOpenLinkPrompt,
  onOpenWikiLinkPrompt,
  onInsertTimestamp,
  onInsertToc,
}) => {
  const barRef = useRef<HTMLDivElement | null>(null)
  const insertBtnRef = useRef<HTMLButtonElement | null>(null)
  const [openMenu, setOpenMenu] = useState<'insert' | null>(null)
  const [dimmed, setDimmed] = useState(false)

  useEffect(() => {
    const scope = barRef.current?.closest('.mv-document-center')
    if (!scope) return
    let lastScrollTop = 0
    const onScroll = (event: Event) => {
      const target = event.target
      if (!(target instanceof HTMLElement) || !target.matches('.mv-rich-scroll, .mv-preview-scroll, .cm-scroller')) return
      const top = target.scrollTop
      if (top !== lastScrollTop) setDimmed(top > 120 && top > lastScrollTop)
      lastScrollTop = top
    }
    const onPointer = (event: Event) => {
      if (event instanceof PointerEvent && event.clientY <= scope.getBoundingClientRect().top + 48) setDimmed(false)
    }
    scope.addEventListener('scroll', onScroll, true)
    scope.addEventListener('pointermove', onPointer)
    return () => {
      scope.removeEventListener('scroll', onScroll, true)
      scope.removeEventListener('pointermove', onPointer)
    }
  }, [])

  return (
    <div
      ref={barRef}
      onMouseDown={(e) => e.preventDefault()}
      className="mv-format-row shrink-0 select-none"
    >
      <div
        className="mv-format-bar flex max-w-full items-center gap-0.5"
        data-dimmed={dimmed && !openMenu}
      >
        <div
          className="mv-format-tools flex min-w-0 items-center gap-0.5 overflow-x-auto"
          onWheel={(event) => {
            const tools = event.currentTarget
            if (tools.scrollWidth > tools.clientWidth && Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
              event.preventDefault()
              tools.scrollLeft += event.deltaY
            }
          }}
        >
          <IconButton label="撤销" shortcut={shortcut('undo')} onClick={onUndo}>
            <Undo2 className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
          <IconButton label="重做" shortcut={shortcut('redo')} onClick={onRedo}>
            <Redo2 className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>

          <ToolbarGroup separated />

          <IconButton label="一级标题" active={active?.h1} onClick={() => onToggleHeading(1)}>
            <Heading1 className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
          <IconButton label="二级标题" active={active?.h2} onClick={() => onToggleHeading(2)}>
            <Heading2 className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
          <IconButton label="三级标题" active={active?.h3} onClick={() => onToggleHeading(3)}>
            <Heading3 className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>

          <ToolbarGroup separated />

          <IconButton label="加粗" shortcut={shortcut('bold')} active={active?.bold} onClick={onToggleBold}>
            <Bold className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
          <IconButton label="斜体" shortcut={shortcut('italic')} active={active?.italic} onClick={onToggleItalic}>
            <Italic className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
          <IconButton label="下划线" shortcut="Mod+U" active={active?.underline} onClick={onToggleUnderline}>
            <Underline className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
          <IconButton
            label="高亮"
            shortcut={shortcut('highlight')}
            active={active?.highlight}
            onClick={onToggleHighlight}
          >
            <Highlighter className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
          <IconButton
            label="删除线"
            shortcut={shortcut('strike')}
            active={active?.strike}
            onClick={onToggleStrike}
          >
            <Strikethrough className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
          <IconButton label="行内代码" shortcut={shortcut('inlineCode')} active={active?.code} onClick={onToggleCode}>
            <Code className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>

          <ToolbarGroup separated />

          <IconButton label="引用" active={active?.blockquote} onClick={onToggleBlockquote}>
            <Quote className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
          <IconButton label="无序列表" active={active?.bulletList} onClick={onToggleBulletList}>
            <List className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
          <IconButton label="有序列表" active={active?.orderedList} onClick={onToggleOrderedList}>
            <ListOrdered className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
          <IconButton
            label="待办清单"
            shortcut={shortcut('task')}
            active={active?.taskList}
            onClick={onToggleTaskList}
          >
            <CheckSquare className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
          <ToolbarGroup separated />
          <ToolbarGroup className="mv-format-direct-insert">
            <IconButton label="插入表格" onClick={onOpenTableModal}><TableIcon className="w-4 h-4" strokeWidth={1.75} /></IconButton>
            <IconButton label="插入图片" onClick={onPickImage}><ImageIcon className="w-4 h-4" strokeWidth={1.75} /></IconButton>
            <IconButton label="插入代码块" shortcut={shortcut('codeBlock')} onClick={onInsertCodeBlock}><FileCode className="w-4 h-4" strokeWidth={1.75} /></IconButton>
          </ToolbarGroup>
        </div>
        <IconButton ref={insertBtnRef} label="插入更多内容块" active={openMenu === 'insert'} aria-expanded={openMenu === 'insert'} onClick={() => setOpenMenu(m => m ? null : 'insert')}>
          <Plus className="mv-format-plus w-4 h-4" strokeWidth={1.75} />
          <MoreHorizontal className="mv-format-more w-4 h-4" strokeWidth={1.75} />
        </IconButton>
      </div>
        {/* Portal: Insert Block Menu */}
        <PortalMenu
          open={openMenu === 'insert'}
          anchorEl={insertBtnRef.current}
          align="right"
          widthClass="w-56"
          onClose={() => setOpenMenu(null)}
        >
          <MenuSection title="内容与媒体" />
          <MenuItem icon={<TableIcon className="w-4 h-4" strokeWidth={1.75} />} label="表格" onSelect={onOpenTableModal} />
          <MenuItem icon={<ImageIcon className="w-4 h-4" strokeWidth={1.75} />} label="图片" onSelect={onPickImage} />
          <MenuItem
            icon={<FileCode className="w-4 h-4" strokeWidth={1.75} />}
            label="代码块"
            shortcut={shortcut('codeBlock')}
            onSelect={onInsertCodeBlock}
          />
          <MenuItem
            icon={<MessageSquareQuote className="w-4 h-4" strokeWidth={1.75} />}
            label="提示卡片"
            onSelect={onInsertCallout}
          />
          <MenuItem
            icon={<Sigma className="w-4 h-4" strokeWidth={1.75} />}
            label="数学公式"
            onSelect={onInsertMathBlock}
          />
          <MenuItem
            icon={<GitFork className="w-4 h-4" strokeWidth={1.75} />}
            label="Mermaid 流程图"
            onSelect={onInsertMermaidBlock}
          />
          <MenuItem
            icon={<ChevronsUpDown className="w-4 h-4" strokeWidth={1.75} />}
            label="折叠详情块"
            onSelect={onInsertDetailsBlock}
          />
          <MenuItem
            icon={<Minus className="w-4 h-4" strokeWidth={1.75} />}
            label="分割线"
            onSelect={onInsertHorizontalRule}
          />
          <MenuSeparator />
          <MenuSection title="链接与引用" />
          <MenuItem
            icon={<LinkIcon className="w-4 h-4" strokeWidth={1.75} />}
            label="超链接"
            onSelect={onOpenLinkPrompt}
          />
          <MenuItem
            icon={<FileSymlink className="w-4 h-4" strokeWidth={1.75} />}
            label="双链笔记"
            onSelect={onOpenWikiLinkPrompt}
          />
          <MenuSeparator />
          <MenuSection title="文档结构" />
          <MenuItem
            icon={<Calendar className="w-4 h-4" strokeWidth={1.75} />}
            label="当前日期时间"
            onSelect={onInsertTimestamp}
          />
          {onInsertToc && (
            <MenuItem
              icon={<ListOrdered className="w-4 h-4" strokeWidth={1.75} />}
              label="一键生成文档目录 (TOC)"
              onSelect={onInsertToc}
            />
          )}
        </PortalMenu>

    </div>
  )
})
FormatBar.displayName = 'FormatBar'
