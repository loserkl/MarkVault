import React from 'react'
import { ArrowDown } from 'lucide-react'

interface AiScrollToBottomPillProps {
  visible: boolean
  streaming?: boolean
  onClick: () => void
  className?: string
}

/**
 * Floating scroll-to-bottom pill shown when the user scrolls up in an AI conversation.
 */
export const AiScrollToBottomPill: React.FC<AiScrollToBottomPillProps> = React.memo(
  ({ visible, streaming = false, onClick, className = '' }) => {
    if (!visible) return null
    return (
      <div className={`pointer-events-none flex justify-center ${className}`}>
        <button
          type="button"
          data-composite-row
          onClick={onClick}
          aria-label="回到底部"
          className="mv-glass mv-scroll-pill mv-keyboard-focus pointer-events-auto inline-flex items-center gap-1.5 h-7 px-3 rounded-full border border-separator-strong/90 text-caption font-medium text-primary hover:bg-elevated"
        >
          {streaming && (
            <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-accent mv-pulse-dot shrink-0" />
          )}
          <ArrowDown className="w-3.5 h-3.5 text-secondary shrink-0" strokeWidth={1.75} />
          <span>{streaming ? '正在输出 · 回到底部' : '回到底部'}</span>
        </button>
      </div>
    )
  }
)
AiScrollToBottomPill.displayName = 'AiScrollToBottomPill'
