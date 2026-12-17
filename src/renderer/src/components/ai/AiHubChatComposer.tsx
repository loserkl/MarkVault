import React, { useEffect, useRef, useState } from 'react'
import { ArrowUp, Image, ImagePlus, Square, X } from 'lucide-react'
import type { AiConfig, AiReasoningEffort } from '@shared/types'
import { Button, IconButton } from '../../ui'
import { AiImageGenPopover, type AiImageGenSubmitPayload } from './AiImageGenPopover'
import { AiModelSwitcher } from './AiModelSwitcher'

export interface AiHubPendingImage {
  dataUrl: string
  name: string
}

export interface AiHubChatComposerProps {
  inputRef: React.RefObject<HTMLTextAreaElement | null>
  value: string
  placeholder: string
  sendDisabled: boolean
  streaming: boolean
  configured: boolean
  aiConfig: AiConfig | null
  sessionProfileId: string | null
  sessionModel: string | null
  reasoningEffort: AiReasoningEffort
  pendingImage?: AiHubPendingImage | null
  onChange: (val: string) => void
  onPickImage?: (file: File) => void
  onRemoveImage?: () => void
  onGenerateImage?: (payload: AiImageGenSubmitPayload) => void
  onSend: () => void
  onStop: () => void
  onReasoningEffortChange: (val: AiReasoningEffort) => void
  onSelectProfileModel: (profileId: string, model?: string) => void
  onSetAsDefault: (profileId: string, model?: string) => void
  onOpenSettings: () => void
}

export const AiHubChatComposer: React.FC<AiHubChatComposerProps> = ({
  inputRef,
  value,
  placeholder,
  streaming,
  sendDisabled,
  configured,
  aiConfig,
  sessionProfileId,
  sessionModel,
  reasoningEffort,
  pendingImage,
  onChange,
  onPickImage,
  onRemoveImage,
  onGenerateImage,
  onSend,
  onStop,
  onReasoningEffortChange,
  onSelectProfileModel,
  onSetAsDefault,
  onOpenSettings
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const imageGenBtnRef = useRef<HTMLButtonElement | null>(null)
  const [imageGenOpen, setImageGenOpen] = useState(false)

  // Auto-grow textarea cleanly up to 160px
  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(160, Math.max(40, el.scrollHeight))}px`
  }, [inputRef, value])

  const canSend = Boolean(value.trim() || pendingImage) && !streaming && !sendDisabled

  return (
    <div className="shrink-0 px-6 pb-4 pt-2 bg-window">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f && onPickImage) onPickImage(f)
          e.target.value = ''
        }}
      />
      <div className="max-w-3xl mx-auto">
        <div className="mv-codex-composer rounded-xl px-3.5 pt-2.5 pb-2 transition-shadow space-y-1.5">
          {pendingImage && (
            <div className="flex items-center gap-2">
              <div className="inline-flex items-center gap-2 px-2 py-1 rounded-sm bg-subtle border border-hairline text-caption text-primary max-w-full">
                <img
                  src={pendingImage.dataUrl}
                  alt={pendingImage.name}
                  className="w-7 h-7 rounded-sm object-cover border border-hairline shrink-0"
                />
                <span className="truncate max-w-[180px]">{pendingImage.name}</span>
                {onRemoveImage && (
                  <IconButton size="xs" label="移除图片" onClick={onRemoveImage}>
                    <X className="w-3 h-3" strokeWidth={2} />
                  </IconButton>
                )}
              </div>
            </div>
          )}

          <textarea
            ref={inputRef}
            rows={1}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onPaste={(e) => {
              if (!onPickImage) return
              const items = Array.from(e.clipboardData?.items ?? [])
              const imgItem = items.find((it) => it.kind === 'file' && it.type.startsWith('image/'))
              const file = imgItem?.getAsFile()
              if (file) {
                e.preventDefault()
                onPickImage(file)
              }
            }}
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
              {onPickImage && (
                <IconButton
                  size="xs"
                  label="附加图片识图"
                  disabled={streaming}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <ImagePlus className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              )}
              {onGenerateImage && (
                <IconButton
                  ref={imageGenBtnRef}
                  size="xs"
                  label="AI 生成图片 / 矢量插画"
                  active={imageGenOpen}
                  disabled={streaming}
                  onClick={() => setImageGenOpen((v) => !v)}
                >
                  <Image className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              )}
              <AiModelSwitcher
                variant="composer"
                aiConfig={aiConfig}
                isConfigured={configured}
                disabled={streaming}
                sessionProfileId={sessionProfileId}
                sessionModel={sessionModel}
                reasoningEffort={reasoningEffort}
                onReasoningEffortChange={onReasoningEffortChange}
                onSelectProfileModel={onSelectProfileModel}
                onSetAsDefault={onSetAsDefault}
                onOpenSettings={onOpenSettings}
              />
            </div>

            <div className="shrink-0 flex items-center gap-1.5">
              {streaming ? (
                <Button
                  variant="secondary"
                  size="xs"
                  onClick={onStop}
                  aria-label="停止生成"
                  title="停止生成"
                  className="mv-codex-stop-btn"
                >
                  <Square className="w-3 h-3 fill-current" strokeWidth={2} />
                </Button>
              ) : (
                <Button
                  variant="primary"
                  size="xs"
                  disabled={!canSend}
                  onClick={onSend}
                  aria-label="发送消息"
                  title="发送消息 (Enter)"
                  className="mv-codex-send-btn"
                >
                  <ArrowUp className="w-3.5 h-3.5" strokeWidth={2} />
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>

      {onGenerateImage && (
        <AiImageGenPopover
          open={imageGenOpen}
          anchorEl={imageGenBtnRef.current}
          aiConfig={aiConfig}
          sessionProfileId={sessionProfileId}
          sessionModel={sessionModel}
          initialPrompt={value}
          disabled={streaming}
          onClose={() => setImageGenOpen(false)}
          onSubmit={onGenerateImage}
          onOpenSettings={onOpenSettings}
        />
      )}
    </div>
  )
}
