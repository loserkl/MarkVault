import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Bold,
  Italic,
  Underline,
  Strikethrough,
  Highlighter,
  Code,
  Link as LinkIcon,
  Puzzle,
  Sparkles,
  X
} from 'lucide-react'
import type { PluginIconName } from '@shared/types'
import { shortcut } from '../../data/shortcuts'
import { Button, IconButton, ToolbarGroup, Tooltip } from '../../ui'
import { PluginIcon } from '../PluginIcon'
import type { SelectionBubbleState } from './useCodeMirror'
import type { ActiveFormatState } from './RichMarkdownEditor'

export type SelectionAiAction = 'polish' | 'concise' | 'translate' | 'explain' | 'ask'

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
  onToggleCode?: () => void
  onOpenLink?: () => void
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
  { id: 'ask', label: '提问' }
]

const BubbleBtn: React.FC<{
  label: string
  shortcutKeys?: string
  active?: boolean
  onClick: () => void
  children: React.ReactNode
}> = ({ label, shortcutKeys, active, onClick, children }) => (
  <Tooltip label={label} shortcut={shortcutKeys}>
    <Button
      variant="plain"
      size="sm"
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
    </Button>
  </Tooltip>
)

export const SelectionBubble: React.FC<SelectionBubbleProps> = ({
  position,
  active,
  plugins = [],
  onToggleHeading,
  onToggleBold,
  onToggleItalic,
  onToggleUnderline,
  onToggleStrike,
  onToggleHighlight,
  onToggleCode,
  onOpenLink,
  onAiAction,
  onPluginAction,
  onOpenPluginCenter,
  onLinePrefix,
  onWrap
}) => {
  const [mode, setMode] = useState<'format' | 'ai' | 'plugin'>('format')
  const bubbleRef = useRef<HTMLDivElement | null>(null)
  const [clampedPos, setClampedPos] = useState<{ left: number; top: number } | null>(null)

  useEffect(() => {
    setMode('format')
  }, [position?.x, position?.y])

  useLayoutEffect(() => {
    if (!position) {
      setClampedPos(null)
      return
    }
    const el = bubbleRef.current
    const width = el?.offsetWidth || 320
    const height = el?.offsetHeight || 38
    const half = width / 2
    const pad = 12
    const left = Math.max(half + pad, Math.min(position.x, window.innerWidth - half - pad))
    const top = position.y < 52 ? Math.min(window.innerHeight - height - pad, position.y + 68) : Math.max(pad, Math.min(position.y, window.innerHeight - height - pad))
    setClampedPos({ left, top })
  }, [position, mode, plugins.length])

  if (!position) return null

  const pos = clampedPos ?? { left: position.x, top: position.y }

  return createPortal(
    <div
      ref={bubbleRef}
      style={{
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        visibility: clampedPos ? 'visible' : 'hidden',
        transform: 'translateX(-50%)'
      }}
      onMouseDown={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      onClick={(e) => e.stopPropagation()}
      className="fixed z-editor-popover max-w-[calc(100vw-24px)] overflow-x-auto mv-thin-scroll px-1.5 py-1 rounded-xl bg-elevated shadow-floating-bar border border-separator-strong ring-1 ring-hairline flex items-center gap-0.5 select-none mv-animate-in"
    >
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
            onClick={() => setMode('format')}
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
        </>
      ) : mode === 'plugin' && onPluginAction ? (
        <>
          <span className="inline-flex items-center gap-1 pl-1.5 pr-1 text-caption font-semibold text-[var(--mv-fill-important)] shrink-0">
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
          {onAiAction && (
            <>
              <ToolbarGroup separated />
              <Tooltip label="AI 润色 / 精简 / 翻译 / 解释选中文本">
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
            <Tooltip label="用插件工具处理选中文本">
              <Button
                variant="plain"
                size="sm"
                type="button"
                aria-label="用插件处理选中文本"
                onClick={() => setMode('plugin')}
              >
                <Puzzle className="w-3.5 h-3.5 text-[var(--mv-fill-important)]" strokeWidth={2} />
                <span>工具</span>
              </Button>
            </Tooltip>
          )}
        </>
      )}
    </div>,
    document.body
  )
}
