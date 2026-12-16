import React from 'react'
import { ArrowUpRight, Sparkles } from 'lucide-react'
import type { AiConversationSummary } from '@shared/types'
import { formatCompactRelativeTime } from '../../utils/format'
import { Button } from '../../ui'

export interface AiStarterCard {
  id: string
  label: string
  subtitle: string
  icon: React.FC<{ className?: string; strokeWidth?: number }>
  onClick: () => void
}

interface AiEmptyStateProps {
  isWide: boolean
  isConfigured: boolean
  isNoteLocked: boolean
  hasSelection: boolean
  hasNoteContent: boolean
  noteTitle?: string
  starters: readonly AiStarterCard[]
  recentThreads: readonly AiConversationSummary[]
  onOpenSettings: () => void
  onSelectConversation: (id: string) => void
  onOpenSlashPalette: () => void
}

export const AiEmptyState: React.FC<AiEmptyStateProps> = React.memo(
  ({
    isWide,
    isConfigured,
    isNoteLocked,
    hasSelection,
    hasNoteContent,
    noteTitle,
    starters,
    recentThreads,
    onOpenSettings,
    onSelectConversation,
    onOpenSlashPalette
  }) => {
    if (!isConfigured) {
      return (
        <div className="my-auto py-8 px-2 max-w-md mx-auto w-full mv-view-enter">
          <div className="rounded-xl border border-separator bg-elevated shadow-card p-6 text-center space-y-4">
            <div className="mv-ai-emblem mx-auto flex items-center justify-center">
              <Sparkles className="w-5 h-5 text-accent" strokeWidth={1.75} />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-callout font-semibold text-primary">连接你的 AI 模型</h2>
              <p className="text-caption text-secondary leading-relaxed">
                支持 DeepSeek、Claude、Gemini、OpenAI 及本地 Ollama，密钥仅存于本机。
              </p>
            </div>
            <Button type="button" variant="primary" size="sm" onClick={onOpenSettings}>
              前往配置模型
            </Button>
          </div>
        </div>
      )
    }

    const subtitle = hasSelection
      ? '已锁定当前选区，可直接润色、精简或改写'
      : hasNoteContent && noteTitle
        ? `围绕《${noteTitle}》提问，或输入 / 调用写作模板`
        : '输入问题开始对话，或使用 / 指令 · @ 引用笔记'

    return (
      <div
        className={`${
          isWide ? 'my-auto py-8 max-w-xl mx-auto w-full space-y-6' : 'my-auto py-5 space-y-5'
        } mv-view-enter`}
      >
        <div className="text-center space-y-2 px-2">
          <div className="mv-ai-emblem mx-auto flex items-center justify-center">
            <Sparkles className="w-5 h-5 text-accent" strokeWidth={1.75} />
          </div>
          <div className="text-headline font-semibold tracking-[-0.018em] text-primary pt-0.5">
            有什么可以帮你？
          </div>
          <p className="text-caption text-tertiary leading-relaxed truncate max-w-md mx-auto">
            {subtitle}
          </p>
        </div>

        {/* 4 Context-Aware Tactile Starter Cards */}
        <div className={`grid grid-cols-2 ${isWide ? 'gap-3' : 'gap-2.5'}`}>
          {starters.slice(0, 4).map((card) => {
            const Icon = card.icon
            return (
              <button
                key={card.id}
                type="button"
                data-composite-row
                disabled={isNoteLocked}
                onClick={card.onClick}
                className="group mv-codex-starter rounded-xl p-3 text-left flex flex-col gap-2 min-w-0 disabled:opacity-45"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="w-7 h-7 rounded-lg bg-subtle/80 border border-hairline flex items-center justify-center shrink-0">
                    <Icon className="w-3.5 h-3.5 text-secondary group-hover:text-accent transition-colors" strokeWidth={1.75} />
                  </span>
                  <ArrowUpRight
                    className="w-3.5 h-3.5 text-tertiary opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                    strokeWidth={1.75}
                  />
                </div>
                <div className="min-w-0 space-y-0.5">
                  <div className="text-footnote font-semibold text-primary truncate leading-snug">
                    {card.label}
                  </div>
                  <div className="text-micro text-tertiary truncate">{card.subtitle}</div>
                </div>
              </button>
            )
          })}
        </div>

        <div className="flex justify-center">
          <Button
            type="button"
            size="xs"
            variant="plain"
            onClick={onOpenSlashPalette}
            className="text-micro text-tertiary"
          >
            输入 <span className="font-mono text-secondary">/</span> 查看全部指令与自定义模板
          </Button>
        </div>

        {!isWide && recentThreads.length > 0 && (
          <div className="pt-3 border-t border-hairline space-y-1">
            <div className="px-1 text-micro font-medium text-tertiary">继续最近对话</div>
            <div className="space-y-0.5">
              {recentThreads.slice(0, 3).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  data-composite-row
                  onClick={() => onSelectConversation(item.id)}
                  className="group w-full h-8 px-2 rounded-lg hover:bg-subtle/70 flex items-center justify-between gap-2 text-left transition-colors"
                >
                  <span className="min-w-0 flex-1 truncate text-caption text-secondary group-hover:text-primary">
                    {item.title}
                  </span>
                  <span className="shrink-0 text-micro text-tertiary tabular-nums">
                    {formatCompactRelativeTime(item.updatedAt)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    )
  }
)
AiEmptyState.displayName = 'AiEmptyState'
