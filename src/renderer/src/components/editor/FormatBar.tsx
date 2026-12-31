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
  Calendar,
  RefreshCw,
  RemoveFormatting,
  Paintbrush
} from 'lucide-react'
import { shortcut } from '../../data/shortcuts'
import { IconButton, MenuItem, MenuSection, MenuSeparator, PortalMenu } from '../../ui'
import type { ActiveFormatState } from './RichMarkdownEditor'
import { TextColorPopover } from './TextColorPopover'

interface FormatBarProps {
  active?: ActiveFormatState
  onUndo: () => void
  onRedo: () => void
  onToggleHeading: (level: 1 | 2 | 3) => void
  onToggleBold: () => void
  onToggleItalic: () => void
  onToggleUnderline: () => void
  onToggleHighlight: () => void
  onSetTextColor?: (color: string | null) => void
  onSetTextBg?: (bg: string | null) => void
  onToggleStrike: () => void
  onToggleCode: () => void
  onClearFormatting?: () => void
  formatBrushMode?: 'off' | 'once' | 'locked'
  onToggleFormatBrush?: (lockContinuous?: boolean) => void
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
  onUpdateToc?: () => void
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
  onSetTextColor,
  onSetTextBg,
  onToggleStrike,
  onToggleCode,
  onClearFormatting,
  formatBrushMode = 'off',
  onToggleFormatBrush,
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
  onUpdateToc,
}) => {
  const toolsRef = useRef<HTMLDivElement | null>(null)
  const insertBtnRef = useRef<HTMLButtonElement | null>(null)
  const [openMenu, setOpenMenu] = useState<'insert' | null>(null)

  // Non-passive horizontal wheel scroll + edge fade masks when format tools overflow horizontally
  useEffect(() => {
    const tools = toolsRef.current
    if (!tools) {
      return
    }
    let resizeRaf: number | null = null
    let scrollRaf: number | null = null
    const updateFade = () => {
      if (tools.clientWidth === 0) {
        return
      }
      const nextLeft = tools.scrollLeft > 2 ? 'true' : 'false'
      const nextRight =
        tools.scrollLeft + tools.clientWidth < tools.scrollWidth - 2 ? 'true' : 'false'
      if (tools.dataset.fadeLeft !== nextLeft) {
        tools.dataset.fadeLeft = nextLeft
      }
      if (tools.dataset.fadeRight !== nextRight) {
        tools.dataset.fadeRight = nextRight
      }
    }
    const scheduleResizeFade = () => {
      if (resizeRaf !== null) {
        return
      }
      resizeRaf = window.requestAnimationFrame(() => {
        resizeRaf = null
        updateFade()
      })
    }
    const onScroll = () => {
      if (scrollRaf !== null) {
        return
      }
      scrollRaf = window.requestAnimationFrame(() => {
        scrollRaf = null
        updateFade()
      })
    }
    const onWheel = (event: WheelEvent) => {
      if (tools.scrollWidth > tools.clientWidth && Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
        event.preventDefault()
        tools.scrollLeft += event.deltaY
      }
    }
    const ro = new ResizeObserver(scheduleResizeFade)
    ro.observe(tools)
    updateFade()
    tools.addEventListener('scroll', onScroll, { passive: true })
    tools.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      if (resizeRaf !== null) {
        window.cancelAnimationFrame(resizeRaf)
      }
      if (scrollRaf !== null) {
        window.cancelAnimationFrame(scrollRaf)
      }
      ro.disconnect()
      tools.removeEventListener('scroll', onScroll)
      tools.removeEventListener('wheel', onWheel)
    }
  }, [])

  return (
    <div
      onMouseDown={(e) => e.preventDefault()}
      className="mv-format-row shrink-0 select-none"
    >
      <div className="mv-format-bar flex max-w-full items-center gap-0.5">
        <div
          ref={toolsRef}
          className="mv-format-tools flex min-w-0 items-center gap-0.5 overflow-x-auto"
        >
          <IconButton size="xs" label="撤销" shortcut={shortcut('undo')} onClick={onUndo}>
            <Undo2 className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          <IconButton size="xs" label="重做" shortcut={shortcut('redo')} onClick={onRedo}>
            <Redo2 className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>

          <ToolbarGroup separated />

          <IconButton size="xs" label="一级标题" active={active?.h1} onClick={() => onToggleHeading(1)}>
            <Heading1 className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          <IconButton size="xs" label="二级标题" active={active?.h2} onClick={() => onToggleHeading(2)}>
            <Heading2 className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          <IconButton size="xs" label="三级标题" active={active?.h3} onClick={() => onToggleHeading(3)}>
            <Heading3 className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>

          <ToolbarGroup separated />

          <IconButton size="xs" label="加粗" shortcut={shortcut('bold')} active={active?.bold} onClick={onToggleBold}>
            <Bold className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          <IconButton size="xs" label="斜体" shortcut={shortcut('italic')} active={active?.italic} onClick={onToggleItalic}>
            <Italic className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          <IconButton size="xs" label="下划线" shortcut="Mod+U" active={active?.underline} onClick={onToggleUnderline}>
            <Underline className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          <IconButton
            size="xs"
            label="高亮"
            shortcut={shortcut('highlight')}
            active={active?.highlight}
            onClick={onToggleHighlight}
          >
            <Highlighter className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          {onSetTextColor && onSetTextBg && (
            <TextColorPopover
              size="xs"
              label={active?.inTableCellSelection ? '单元格文字与底色' : '文字与背景颜色'}
              bgMode={active?.inTableCellSelection ? 'cell' : 'text'}
              activeFg={active?.textColor}
              activeBg={active?.inTableCellSelection ? active?.cellBg : active?.textBg}
              onSelectFg={onSetTextColor}
              onSelectBg={onSetTextBg}
            />
          )}
          <IconButton
            size="xs"
            label="删除线"
            shortcut={shortcut('strike')}
            active={active?.strike}
            onClick={onToggleStrike}
          >
            <Strikethrough className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          <IconButton size="xs" label="行内代码" shortcut={shortcut('inlineCode')} active={active?.code} onClick={onToggleCode}>
            <Code className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          {onClearFormatting && (
            <IconButton
              size="xs"
              label="清除格式"
              shortcut={shortcut('clearFormat')}
              onClick={onClearFormatting}
            >
              <RemoveFormatting className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          )}
          {onToggleFormatBrush && (
            <IconButton
              size="xs"
              active={formatBrushMode !== 'off'}
              label={
                formatBrushMode === 'locked'
                  ? '连续格式刷已锁定（点击或按 Esc 退出）'
                  : formatBrushMode === 'once'
                    ? '格式刷已就绪（框选目标文字/单元格即可套用，双击可连续刷）'
                    : '格式刷（单击刷一次 · 双击锁定连续刷）'
              }
              onClick={(e) => onToggleFormatBrush(e.detail >= 2)}
            >
              <Paintbrush className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          )}

          <ToolbarGroup separated />

          <IconButton size="xs" label="引用" active={active?.blockquote} onClick={onToggleBlockquote}>
            <Quote className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          <IconButton size="xs" label="无序列表" active={active?.bulletList} onClick={onToggleBulletList}>
            <List className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          <IconButton size="xs" label="有序列表" active={active?.orderedList} onClick={onToggleOrderedList}>
            <ListOrdered className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          <IconButton
            size="xs"
            label="待办清单"
            shortcut={shortcut('task')}
            active={active?.taskList}
            onClick={onToggleTaskList}
          >
            <CheckSquare className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          <ToolbarGroup separated separatorClassName="mv-format-direct-sep" />
          <ToolbarGroup className="mv-format-direct-insert">
            <IconButton size="xs" label="插入表格" onClick={onOpenTableModal}><TableIcon className="w-3.5 h-3.5" strokeWidth={1.75} /></IconButton>
            <IconButton size="xs" label="插入图片" onClick={onPickImage}><ImageIcon className="w-3.5 h-3.5" strokeWidth={1.75} /></IconButton>
            <IconButton size="xs" label="插入代码块" shortcut={shortcut('codeBlock')} onClick={onInsertCodeBlock}><FileCode className="w-3.5 h-3.5" strokeWidth={1.75} /></IconButton>
          </ToolbarGroup>
        </div>
        <IconButton size="xs" ref={insertBtnRef} label="插入更多内容块" active={openMenu === 'insert'} aria-expanded={openMenu === 'insert'} onClick={() => setOpenMenu(m => m ? null : 'insert')}>
          <Plus className="mv-format-plus w-3.5 h-3.5" strokeWidth={1.75} />
          <MoreHorizontal className="mv-format-more w-3.5 h-3.5" strokeWidth={1.75} />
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
            label="流程图"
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
              label="插入文档目录 (TOC)"
              onSelect={onInsertToc}
            />
          )}
          {onUpdateToc && (
            <MenuItem
              icon={<RefreshCw className="w-4 h-4" strokeWidth={1.75} />}
              label="更新目录"
              onSelect={onUpdateToc}
            />
          )}
        </PortalMenu>

    </div>
  )
})
FormatBar.displayName = 'FormatBar'
