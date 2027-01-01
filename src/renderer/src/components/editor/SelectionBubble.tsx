import React, { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Bold,
  Italic,
  Underline,
  Strikethrough,
  Highlighter,
  Code,
  Link as LinkIcon,
  BellPlus,
  BookmarkPlus,
  FileOutput,
  Paintbrush,
  Puzzle,
  RemoveFormatting,
  Sparkles,
  X
} from 'lucide-react'
import type { PluginIconName } from '@shared/types'
import { shortcut } from '../../data/shortcuts'
import { Button, IconButton, ToolbarGroup, Tooltip } from '../../ui'
import { PluginIcon } from '../PluginIcon'
import type { SelectionBubbleState } from './useCodeMirror'
import type { ActiveFormatState } from './RichMarkdownEditor'
import { TextColorPopover } from './TextColorPopover'

export type SelectionAiAction = 'polish' | 'concise' | 'translate' | 'explain' | 'flowchart' | 'ask' | 'more'

export interface SelectionPluginOption {
  id: string
  label: string
  icon: PluginIconName
}

interface SelectionBubbleProps {
  position: SelectionBubbleState | null
  active?: Partial<ActiveFormatState>
  plugins?: SelectionPluginOption[]
  onToggleHeading?: () => void
  onToggleBold?: () => void
  onToggleItalic?: () => void
  onToggleUnderline?: () => void
  onToggleStrike?: () => void
  onToggleHighlight?: () => void
  onSetTextColor?: (color: string | null) => void
  onSetTextBg?: (bg: string | null) => void
  onToggleCode?: () => void
  onClearFormatting?: () => void
  formatBrushActive?: boolean
  onToggleFormatBrush?: (lockContinuous?: boolean) => void
  onOpenLink?: () => void
  onSaveSnippet?: () => void
  onCreateReminder?: () => void
  onExtractToNote?: () => void
  onAiAction?: (action: SelectionAiAction) => void
  onPluginAction?: (pluginId: string) => void
  onOpenPluginCenter?: () => void
  // Legacy raw-mode callbacks (used in Source/Split CodeMirror view)
  onLinePrefix?: (prefix: string) => void
  onWrap?: (before: string, after?: string) => void
}

const AI_SELECTION_ACTIONS: Array<{ id: SelectionAiAction; label: string }> = [
  { id: 'polish', label: '润色' },
  { id: 'concise', label: '精简' },
  { id: 'translate', label: '翻译' },
  { id: 'explain', label: '解释' },
  { id: 'flowchart', label: '转流程图' },
  { id: 'ask', label: '问 AI' },
  { id: 'more', label: '更多…' }
]

const BubbleBtn: React.FC<{
  label: string
  shortcutKeys?: string
  active?: boolean
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void
  children: React.ReactNode
}> = ({ label, shortcutKeys, active, onClick, children }) => (
  <IconButton
    size="sm"
    type="button"
    label={label}
    shortcut={shortcutKeys}
    tooltipSide="top"
    active={active}
    onClick={onClick}
  >
    {children}
  </IconButton>
)

export const SelectionBubble: React.FC<SelectionBubbleProps> = React.memo(({
  position,
  active,
  plugins = [],
  onToggleHeading,
  onToggleBold,
  onToggleItalic,
  onToggleUnderline,
  onToggleStrike,
  onToggleHighlight,
  onSetTextColor,
  onSetTextBg,
  onToggleCode,
  onClearFormatting,
  formatBrushActive = false,
  onToggleFormatBrush,
  onOpenLink,
  onSaveSnippet,
  onCreateReminder,
  onExtractToNote,
  onAiAction,
  onPluginAction,
  onOpenPluginCenter,
  onLinePrefix,
  onWrap
}) => {
  const [mode, setMode] = useState<'format' | 'ai' | 'plugin'>('format')
  const bubbleRef = useRef<HTMLDivElement | null>(null)

  useLayoutEffect(() => {
    setMode('format')
  }, [position?.x, position?.y])

  // Single-pass clamp directly onto DOM ref (avoids 2nd React commit & layout thrash)
  // Clamps horizontally inside the active editor canvas so the bubble never spills over the left sidebar or right inspector.
  useLayoutEffect(() => {
    const el = bubbleRef.current
    if (!position || !el) return
    const width = el.offsetWidth || 320
    const height = el.offsetHeight || 38
    const half = width / 2
    const pad = 12
    const canvas =
      document.querySelector<HTMLElement>('.mv-rich-scroll, .mv-split-editor, .mv-editor-canvas') ??
      document.querySelector<HTMLElement>('main.mv-editor-shell')
    const bounds = canvas?.getBoundingClientRect()
    const minLeft = bounds && bounds.width > 120 ? Math.max(pad, bounds.left + pad) : pad
    const maxRight =
      bounds && bounds.width > 120
        ? Math.min(window.innerWidth - pad, bounds.right - pad)
        : window.innerWidth - pad
    const clampedLeft =
      maxRight - minLeft >= width
        ? Math.max(minLeft + half, Math.min(position.x, maxRight - half))
        : (minLeft + maxRight) / 2
    const left = Math.round(Math.max(half + pad, Math.min(clampedLeft, window.innerWidth - half - pad)))
    const top = Math.round(
      position.y < 52
        ? Math.min(window.innerHeight - height - pad, position.y + 68)
        : Math.max(pad, Math.min(position.y, window.innerHeight - height - pad))
    )
    el.style.transform = `translate3d(${left}px, ${top}px, 0) translateX(-50%)`
    el.style.visibility = 'visible'
  }, [position, mode, plugins.length])

  if (!position) return null

  return createPortal(
    <div
      ref={bubbleRef}
      style={{
        left: 0,
        top: 0,
        visibility: 'hidden',
        transform: `translate3d(${Math.round(position.x)}px, ${Math.round(position.y)}px, 0) translateX(-50%)`
      }}
      onMouseDown={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      onClick={(e) => e.stopPropagation()}
      className="fixed z-editor-popover max-w-[calc(100vw-24px)] overflow-x-auto mv-thin-scroll px-1.5 py-1 rounded-xl mv-glass border border-separator-strong flex items-center select-none mv-animate-in"
    >
      <div key={mode} className="mv-bubble-mode-in flex items-center gap-0.5">
      {mode === 'ai' && onAiAction ? (
        <>
          <span className="inline-flex items-center gap-1 pl-1.5 pr-1 text-caption font-semibold text-accent shrink-0">
            <Sparkles className="w-3.5 h-3.5" strokeWidth={2} />
            <span>AI</span>
          </span>
          <ToolbarGroup separated />
          {AI_SELECTION_ACTIONS.map((item) => (
            <Button
              variant="plain"
              size="sm"
              key={item.id}
              type="button"
              onClick={() => {
                setMode('format')
                onAiAction(item.id)
              }}
            >
              {item.label}
            </Button>
          ))}
          <IconButton
            size="sm"
            type="button"
            label="返回格式栏"
            tooltipSide="top"
            onClick={() => setMode('format')}
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
        </>
      ) : mode === 'plugin' && onPluginAction ? (
        <>
          <span className="inline-flex items-center gap-1 pl-1.5 pr-1 text-caption font-semibold text-important shrink-0">
            <Puzzle className="w-3.5 h-3.5" strokeWidth={2} />
            <span>工具</span>
          </span>
          <ToolbarGroup separated />
          {plugins.slice(0, 4).map((p) => (
            <Button
              variant="plain"
              size="sm"
              key={p.id}
              type="button"
              onClick={() => {
                setMode('format')
                onPluginAction(p.id)
              }}
            >
              <PluginIcon icon={p.icon} className="w-3 h-3 shrink-0" />
              <span className="max-w-[72px] truncate">{p.label}</span>
            </Button>
          ))}
          {onOpenPluginCenter && (
            <Button
              variant="plain"
              size="sm"
              type="button"
              onClick={() => {
                setMode('format')
                onOpenPluginCenter()
              }}
            >
              更多…
            </Button>
          )}
          <IconButton
            size="sm"
            type="button"
            label="返回格式栏"
            tooltipSide="top"
            onClick={() => setMode('format')}
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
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
          <ToolbarGroup separated />
          <BubbleBtn
            label="加粗"
            shortcutKeys={shortcut('bold')}
            active={active?.bold}
            onClick={() => (onToggleBold ? onToggleBold() : onWrap?.('**', '**'))}
          >
            <Bold className="w-4 h-4" strokeWidth={1.75} />
          </BubbleBtn>
          <BubbleBtn
            label="斜体"
            shortcutKeys={shortcut('italic')}
            active={active?.italic}
            onClick={() => (onToggleItalic ? onToggleItalic() : onWrap?.('*', '*'))}
          >
            <Italic className="w-4 h-4" strokeWidth={1.75} />
          </BubbleBtn>
          <BubbleBtn
            label="下划线"
            shortcutKeys="Mod+U"
            active={active?.underline}
            onClick={() => (onToggleUnderline ? onToggleUnderline() : onWrap?.('<u>', '</u>'))}
          >
            <Underline className="w-4 h-4" strokeWidth={1.75} />
          </BubbleBtn>
          <BubbleBtn
            label="删除线"
            shortcutKeys={shortcut('strike')}
            active={active?.strike}
            onClick={() => (onToggleStrike ? onToggleStrike() : onWrap?.('~~', '~~'))}
          >
            <Strikethrough className="w-4 h-4" strokeWidth={1.75} />
          </BubbleBtn>
          <BubbleBtn
            label="高亮"
            shortcutKeys={shortcut('highlight')}
            active={active?.highlight}
            onClick={() => (onToggleHighlight ? onToggleHighlight() : onWrap?.('==', '=='))}
          >
            <Highlighter className="w-4 h-4" strokeWidth={1.75} />
          </BubbleBtn>
          {onSetTextColor && onSetTextBg && (
            <TextColorPopover
              size="sm"
              label="文字与背景颜色"
              tooltipSide="top"
              bgMode="text"
              activeFg={active?.textColor}
              activeBg={active?.textBg}
              onSelectFg={onSetTextColor}
              onSelectBg={onSetTextBg}
            />
          )}
          <BubbleBtn
            label="行内代码"
            shortcutKeys={shortcut('inlineCode')}
            active={active?.code}
            onClick={() => (onToggleCode ? onToggleCode() : onWrap?.('`', '`'))}
          >
            <Code className="w-4 h-4" strokeWidth={1.75} />
          </BubbleBtn>
          <BubbleBtn
            label="超链接"
            shortcutKeys={shortcut('link')}
            onClick={() => (onOpenLink ? onOpenLink() : onWrap?.('[', '](https://)'))}
          >
            <LinkIcon className="w-4 h-4" strokeWidth={1.75} />
          </BubbleBtn>
          {onClearFormatting && (
            <BubbleBtn
              label="清除格式"
              shortcutKeys={shortcut('clearFormat')}
              onClick={onClearFormatting}
            >
              <RemoveFormatting className="w-4 h-4" strokeWidth={1.75} />
            </BubbleBtn>
          )}
          {onToggleFormatBrush && (
            <BubbleBtn
              label="格式刷（单击刷一次 · 双击连续刷）"
              active={formatBrushActive}
              onClick={(e) => onToggleFormatBrush(e.detail >= 2)}
            >
              <Paintbrush className="w-4 h-4" strokeWidth={1.75} />
            </BubbleBtn>
          )}
          {onSaveSnippet && (
            <>
              <ToolbarGroup separated />
              <Tooltip label="将选中正文存为可复用片段（保留格式）" side="top">
                <Button
                  variant="plain"
                  size="sm"
                  type="button"
                  aria-label="存为片段"
                  onClick={onSaveSnippet}
                >
                  <BookmarkPlus className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span>存为片段</span>
                </Button>
              </Tooltip>
            </>
          )}
          {onCreateReminder && (
            <BubbleBtn label="设为提醒（关联当前笔记）" onClick={onCreateReminder}>
              <BellPlus className="w-4 h-4" strokeWidth={1.75} />
            </BubbleBtn>
          )}
          {onExtractToNote && (
            <BubbleBtn label="提取为新笔记（原处替换为双链）" onClick={onExtractToNote}>
              <FileOutput className="w-4 h-4" strokeWidth={1.75} />
            </BubbleBtn>
          )}
          {onAiAction && (
            <>
              <ToolbarGroup separated />
              <Tooltip label="AI 润色 / 精简 / 翻译 / 解释选中文本" side="top">
                <Button
                  variant="plain"
                  size="sm"
                  type="button"
                  aria-label="AI 助手处理选中文本"
                  onClick={() => setMode('ai')}
                >
                  <Sparkles className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>AI</span>
                </Button>
              </Tooltip>
            </>
          )}
          {onPluginAction && plugins.length > 0 && (
            <Tooltip label="用插件工具处理选中文本" side="top">
              <Button
                variant="plain"
                size="sm"
                type="button"
                aria-label="用插件处理选中文本"
                onClick={() => setMode('plugin')}
              >
                <Puzzle className="w-3.5 h-3.5 text-important" strokeWidth={1.75} />
                <span>工具</span>
              </Button>
            </Tooltip>
          )}
        </>
      )}
      </div>
    </div>,
    document.body
  )
})
SelectionBubble.displayName = 'SelectionBubble'
