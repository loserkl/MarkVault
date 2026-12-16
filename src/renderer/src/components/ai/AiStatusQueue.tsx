import React from 'react'
import { AlertTriangle, Lock, RotateCcw, X } from 'lucide-react'
import type { PluginToAiHandoffPayload } from '@shared/workbenchTypes'
import type { AiTaskKind, OverLimitAiMaterial } from '../../utils/aiContext'
import { Button, Checkbox, IconButton } from '../../ui'

export interface AiUndoBanner {
  id: string
  label: string
  onUndo: () => void
}

interface AiStatusQueueProps {
  isNoteLocked: boolean
  stagedPluginHandoff: PluginToAiHandoffPayload | null
  stagedDisplayLabel?: string
  stagedDisclosure?: string
  stagedRouteLabel?: string
  attachHistoryForPlugin: boolean
  historyMessageCount: number
  streaming: boolean
  onToggleAttachHistoryForPlugin: (checked: boolean) => void
  onRemoveStagedItem: (itemId: string) => void
  onCancelPluginHandoff: () => void
  onConfirmPluginHandoff: () => void
  pendingOverLimit: {
    promptText: string
    promptLabel: string
    taskKind: AiTaskKind
    info: OverLimitAiMaterial
  } | null
  onSelectOverLimitSection: () => void
  onSelectOverLimitSegment: (index: number, label: string) => void
  onCancelOverLimit: () => void
  materialNotice: string | null
  canEnableNoteContext: boolean
  onEnableNoteContext: () => void
  onDismissMaterialNotice: () => void
  undoBanner: AiUndoBanner | null
  onDismissUndo: () => void
}

/**
 * Single-slot floating status queue positioned calmly above the Composer.
 * Priority: Locked > Staged Plugin Handoff > Over-limit Scope Choice > Material Notice > Undo Pill.
 */
export const AiStatusQueue: React.FC<AiStatusQueueProps> = React.memo(
  ({
    isNoteLocked,
    stagedPluginHandoff,
    stagedDisplayLabel,
    stagedDisclosure,
    stagedRouteLabel,
    attachHistoryForPlugin,
    historyMessageCount,
    streaming,
    onToggleAttachHistoryForPlugin,
    onRemoveStagedItem,
    onCancelPluginHandoff,
    onConfirmPluginHandoff,
    pendingOverLimit,
    onSelectOverLimitSection,
    onSelectOverLimitSegment,
    onCancelOverLimit,
    materialNotice,
    canEnableNoteContext,
    onEnableNoteContext,
    onDismissMaterialNotice,
    undoBanner,
    onDismissUndo
  }) => {
    // Slot 1: Locked Note
    if (isNoteLocked) {
      return (
        <div className="mv-ai-status-card px-3 py-2 flex items-center gap-2 text-caption text-warning mv-animate-in">
          <Lock className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
          <span className="truncate">当前笔记已加锁，解锁后可关联正文</span>
        </div>
      )
    }

    // Slot 2: Staged External Plugin Material
    if (stagedPluginHandoff) {
      const totalChars = stagedPluginHandoff.items.reduce((sum, item) => sum + item.text.length, 0)
      return (
        <div className="mv-ai-status-card p-3 text-caption space-y-2 mv-animate-in">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="font-semibold text-primary truncate" title={stagedDisplayLabel}>
                来自插件 · {stagedDisplayLabel || stagedPluginHandoff.sourceLabel}
              </div>
              <div className="text-micro text-tertiary tabular-nums mt-0.5">
                {stagedPluginHandoff.items.length} 段 · {totalChars.toLocaleString()} 字
                {stagedRouteLabel ? ` · ${stagedRouteLabel}` : ''}
              </div>
              {stagedDisclosure && (
                <div className="text-micro text-secondary mt-0.5">{stagedDisclosure}</div>
              )}
            </div>
            <IconButton size="xs" label="取消发送" onClick={onCancelPluginHandoff}>
              <X className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          </div>

          <div className="max-h-32 overflow-y-auto mv-thin-scroll space-y-1">
            {stagedPluginHandoff.items.map((item) => (
              <div
                key={item.id}
                className="flex items-start justify-between gap-1.5 px-2.5 py-1.5 rounded-lg bg-subtle/50 border border-hairline"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-micro text-tertiary truncate">{item.label}</div>
                  <div className="text-caption text-primary whitespace-pre-wrap break-words line-clamp-2">
                    {item.text}
                  </div>
                </div>
                <IconButton
                  size="xs"
                  label={`移出「${item.label}」`}
                  onClick={() => onRemoveStagedItem(item.id)}
                >
                  <X className="w-3 h-3" strokeWidth={2} />
                </IconButton>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between gap-2 pt-0.5">
            {historyMessageCount > 0 ? (
              <label className="inline-flex items-center gap-1.5 text-micro text-secondary cursor-pointer min-w-0">
                <Checkbox
                  checked={attachHistoryForPlugin}
                  onChange={(e) => onToggleAttachHistoryForPlugin(e.target.checked)}
                />
                <span className="truncate">附带最近 {Math.min(10, historyMessageCount)} 条对话</span>
              </label>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-1.5 shrink-0">
              <Button size="xs" variant="plain" onClick={onCancelPluginHandoff}>
                取消
              </Button>
              <Button
                size="xs"
                variant="primary"
                disabled={stagedPluginHandoff.items.length === 0 || streaming}
                onClick={onConfirmPluginHandoff}
              >
                确认发送
              </Button>
            </div>
          </div>
        </div>
      )
    }

    // Slot 3: Over-limit Scope Choice
    if (pendingOverLimit) {
      return (
        <div className="mv-ai-status-card p-3 text-caption space-y-2 mv-animate-in">
          <div className="flex items-start justify-between gap-2">
            <div className="font-medium text-primary">
              正文共 {pendingOverLimit.info.totalSourceChars.toLocaleString()} 字（超过单次{' '}
              {pendingOverLimit.info.maxChars.toLocaleString()} 字），请选择范围：
            </div>
            <IconButton size="xs" label="取消" onClick={onCancelOverLimit}>
              <X className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {pendingOverLimit.info.currentSection && (
              <Button size="xs" variant="primary" onClick={onSelectOverLimitSection}>
                当前节「{pendingOverLimit.info.currentSection.title}」
              </Button>
            )}
            {pendingOverLimit.info.segments.slice(0, 4).map((seg) => (
              <Button
                key={seg.index}
                size="xs"
                variant="secondary"
                onClick={() => onSelectOverLimitSegment(seg.index, seg.label)}
              >
                分段 {seg.index + 1}（{seg.label}）
              </Button>
            ))}
          </div>
        </div>
      )
    }

    // Slot 4: Material Missing Notice
    if (materialNotice) {
      return (
        <div
          role="alert"
          className="mv-ai-status-card px-3 py-2 flex items-center justify-between gap-2 text-caption mv-animate-in"
        >
          <div className="flex items-center gap-2 min-w-0 text-primary">
            <AlertTriangle className="w-3.5 h-3.5 text-warning shrink-0" strokeWidth={2} />
            <span className="truncate">{materialNotice}</span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {canEnableNoteContext && (
              <Button size="xs" variant="primary" onClick={onEnableNoteContext}>
                关联笔记
              </Button>
            )}
            <IconButton size="xs" label="关闭提示" onClick={onDismissMaterialNotice}>
              <X className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          </div>
        </div>
      )
    }

    // Slot 5: Quiet Undo Action Pill
    if (undoBanner) {
      return (
        <div className="mv-ai-status-card px-3 py-1.5 flex items-center justify-between gap-2 text-caption mv-animate-in">
          <span className="text-secondary truncate">{undoBanner.label}</span>
          <div className="flex items-center gap-1 shrink-0">
            <Button
              size="xs"
              variant="secondary"
              icon={<RotateCcw className="w-3 h-3" strokeWidth={1.75} />}
              onClick={() => {
                undoBanner.onUndo()
                onDismissUndo()
              }}
            >
              撤销
            </Button>
            <IconButton size="xs" label="关闭" onClick={onDismissUndo}>
              <X className="w-3 h-3" strokeWidth={1.75} />
            </IconButton>
          </div>
        </div>
      )
    }

    return null
  }
)
AiStatusQueue.displayName = 'AiStatusQueue'
