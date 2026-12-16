import React, { useEffect } from 'react'
import { ArrowUp, Square } from 'lucide-react'
import type { AiConfig, AiReasoningEffort } from '@shared/types'
import { AiModelSwitcher, type AiComposerStylePreset } from './AiModelSwitcher'

export interface AiHubChatComposerProps {
  inputRef: React.RefObject<HTMLTextAreaElement | null>
  value: string
  placeholder: string
  streaming: boolean
  configured: boolean
  aiConfig: AiConfig | null
  sessionProfileId: string | null
  sessionModel: string | null
  reasoningEffort: AiReasoningEffort
  stylePreset: AiComposerStylePreset
  onChange: (val: string) => void
  onSend: () => void
  onStop: () => void
  onReasoningEffortChange: (val: AiReasoningEffort) => void
  onStylePresetChange: (val: AiComposerStylePreset) => void
  onSelectProfileModel: (profileId: string, model?: string) => void
  onSetAsDefault: (profileId: string, model?: string) => void
  onOpenSettings: () => void
}

export const AiHubChatComposer: React.FC<AiHubChatComposerProps> = ({
  inputRef,
  value,
  placeholder,
  streaming,
  configured,
  aiConfig,
  sessionProfileId,
  sessionModel,
  reasoningEffort,
  stylePreset,
  onChange,
  onSend,
  onStop,
  onReasoningEffortChange,
  onStylePresetChange,
  onSelectProfileModel,
  onSetAsDefault,
  onOpenSettings
}) => {
  // Auto-grow textarea cleanly up to 160px
  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(160, Math.max(40, el.scrollHeight))}px`
  }, [inputRef, value])

  const canSend = Boolean(value.trim()) && !streaming

  return (
    <div className="shrink-0 px-6 pb-4 pt-2 bg-window">
      <div className="max-w-3xl mx-auto">
        <div className="mv-codex-composer rounded-xl px-3.5 pt-2.5 pb-2 transition-shadow">
          <textarea
            ref={inputRef}
            rows={1}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                e.preventDefault()
                if (canSend) onSend()
              }
            }}
            placeholder={placeholder}
            aria-label="发送消息继续对话"
            className="w-full resize-none bg-transparent text-body text-primary placeholder:text-tertiary leading-relaxed focus:outline-none select-text mv-thin-scroll"
          />

          <div className="mt-1.5 flex items-end justify-between gap-2">
            <div className="min-w-0 flex flex-wrap items-center gap-1.5">
              <AiModelSwitcher
                variant="composer"
                aiConfig={aiConfig}
                isConfigured={configured}
                disabled={streaming}
                sessionProfileId={sessionProfileId}
                sessionModel={sessionModel}
                reasoningEffort={reasoningEffort}
                onReasoningEffortChange={onReasoningEffortChange}
                stylePreset={stylePreset}
                onStylePresetChange={onStylePresetChange}
                onSelectProfileModel={onSelectProfileModel}
                onSetAsDefault={onSetAsDefault}
                onOpenSettings={onOpenSettings}
              />
            </div>

            <div className="shrink-0 flex items-center gap-1.5">
              {streaming ? (
                <button
                  type="button"
                  data-composite-row
                  onClick={onStop}
                  aria-label="停止生成"
                  title="停止生成"
                  className="mv-codex-stop-btn w-7 h-7 rounded-full inline-flex items-center justify-center transition-colors"
                >
                  <Square className="w-3 h-3 fill-current" strokeWidth={2} />
                </button>
              ) : (
                <button
                  type="button"
                  data-composite-row
                  disabled={!canSend}
                  onClick={onSend}
                  aria-label="发送消息"
                  title="发送消息 (Enter)"
                  className="mv-codex-send-btn w-7 h-7 rounded-full inline-flex items-center justify-center transition-[opacity,transform,background-color] disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ArrowUp className="w-3.5 h-3.5" strokeWidth={2} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
