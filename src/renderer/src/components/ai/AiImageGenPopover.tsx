import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Image, Settings2, Sparkles, Wand2 } from 'lucide-react'
import type { AiConfig, AiImageAspectRatio, AiImageStylePreset } from '@shared/types'
import { isImageCapableModel } from '@shared/aiPresets'
import { Button, CloseButton, FilterChip, formatShortcut, Popover, SegmentedControl } from '../../ui'

export type AiImageGenMode = 'raster' | 'svg'

export interface AiImageGenSubmitPayload {
  mode: AiImageGenMode
  prompt: string
  aspectRatio: AiImageAspectRatio
  style: AiImageStylePreset
  profileId?: string
  model?: string
}

interface AiImageGenPopoverProps {
  open: boolean
  anchorEl: HTMLElement | null
  aiConfig: AiConfig | null
  sessionProfileId?: string | null
  sessionModel?: string | null
  initialPrompt?: string
  noteTitle?: string
  hasNoteContent?: boolean
  disabled?: boolean
  onClose: () => void
  onSubmit: (payload: AiImageGenSubmitPayload) => void
  onOpenSettings: () => void
}

const ASPECT_OPTIONS: ReadonlyArray<{ value: AiImageAspectRatio; label: string }> = [
  { value: '1:1', label: '1:1 方图' },
  { value: '16:9', label: '16:9 横版' },
  { value: '9:16', label: '9:16 竖版' },
  { value: '4:3', label: '4:3 幻灯' }
]

const STYLE_OPTIONS: ReadonlyArray<{ value: AiImageStylePreset; label: string }> = [
  { value: 'auto', label: '自然' },
  { value: 'illustration', label: '极简插画' },
  { value: 'infographic', label: '信息图解' },
  { value: 'photo', label: '写实摄影' },
  { value: '3d', label: '3D 渲染' },
  { value: 'watercolor', label: '水彩手绘' },
  { value: 'cyber', label: '科技霓虹' }
]

export const AiImageGenPopover: React.FC<AiImageGenPopoverProps> = ({
  open,
  anchorEl,
  aiConfig,
  sessionProfileId,
  sessionModel,
  initialPrompt = '',
  noteTitle,
  hasNoteContent = false,
  disabled = false,
  onClose,
  onSubmit,
  onOpenSettings
}) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  const resolvedImageTarget = useMemo(() => {
    const profiles = aiConfig?.profiles ?? []
    const routed = aiConfig?.routing?.image
    if (routed?.profileId && routed.model) {
      const p = profiles.find((item) => item.id === routed.profileId)
      return {
        profileId: routed.profileId,
        model: routed.model,
        label: p ? `${p.name} · ${routed.model}` : routed.model,
        explicit: true
      }
    }
    if (sessionModel && isImageCapableModel(sessionModel)) {
      return {
        profileId: sessionProfileId || aiConfig?.activeProfileId,
        model: sessionModel,
        label: sessionModel,
        explicit: true
      }
    }
    for (const p of profiles) {
      const candidates = [p.model, ...(p.savedModels ?? [])].filter(Boolean)
      const hit = candidates.find((m) => isImageCapableModel(m))
      if (hit) {
        return {
          profileId: p.id,
          model: hit,
          label: `${p.name} · ${hit}`,
          explicit: true
        }
      }
    }
    return null
  }, [aiConfig?.activeProfileId, aiConfig?.profiles, aiConfig?.routing?.image, sessionModel, sessionProfileId])

  const [mode, setMode] = useState<AiImageGenMode>(() => (resolvedImageTarget ? 'raster' : 'svg'))
  const [prompt, setPrompt] = useState(initialPrompt)
  const [aspectRatio, setAspectRatio] = useState<AiImageAspectRatio>('16:9')
  const [style, setStyle] = useState<AiImageStylePreset>('illustration')
  const prevOpenRef = useRef(false)

  useEffect(() => {
    const justOpened = open && !prevOpenRef.current
    prevOpenRef.current = open
    if (!justOpened) return
    if (initialPrompt.trim()) setPrompt(initialPrompt)
    setMode(resolvedImageTarget ? 'raster' : 'svg')
    window.requestAnimationFrame(() => textareaRef.current?.focus())
  }, [initialPrompt, open, resolvedImageTarget])

  const handleConfirm = () => {
    const trimmed = prompt.trim()
    if (!trimmed || disabled) return
    onSubmit({
      mode,
      prompt: trimmed,
      aspectRatio,
      style,
      profileId: mode === 'raster' ? resolvedImageTarget?.profileId : undefined,
      model: mode === 'raster' ? resolvedImageTarget?.model : undefined
    })
    setPrompt('')
    onClose()
  }

  return (
    <Popover
      open={open}
      anchorEl={anchorEl}
      label="AI 图像创作"
      align="left"
      widthClass="w-[340px]"
      onClose={onClose}
    >
      <div className="p-3 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Image className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
            <span className="text-footnote font-semibold text-primary truncate">AI 图像创作</span>
          </div>
          <CloseButton size="xs" label="关闭生图面板" onClick={onClose} />
        </div>

        <SegmentedControl<AiImageGenMode>
          size="sm"
          fullWidth
          value={mode}
          onChange={setMode}
          options={[
            { value: 'raster', label: 'AI 绘图模型' },
            { value: 'svg', label: 'SVG 矢量插画' }
          ]}
        />

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-micro font-medium text-secondary">画面描述</span>
            {hasNoteContent && noteTitle && (
              <button
                type="button"
                onClick={() =>
                  setPrompt(`为笔记《${noteTitle}》绘制一张主题鲜明、构图克制的封面配图`)
                }
                className="inline-flex items-center gap-1 text-micro text-accent hover:underline"
              >
                <Wand2 className="w-2.5 h-2.5" strokeWidth={2} />
                <span>按当前笔记配图</span>
              </button>
            )}
          </div>
          <textarea
            ref={textareaRef}
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault()
                handleConfirm()
              }
            }}
            placeholder={
              mode === 'svg'
                ? '描述想要的矢量插画、概念信息图或架构示意图，任意文本模型即可实时出图…'
                : '描述画面主体、构图、光线与氛围，例如：极简科技感笔记本在晨光书桌上…'
            }
            className="w-full resize-none rounded-lg border border-separator bg-window px-2.5 py-2 text-caption text-primary placeholder:text-tertiary focus:outline-none focus:border-accent leading-relaxed select-text mv-thin-scroll"
          />
        </div>

        <div className="space-y-1.5">
          <span className="text-micro font-medium text-secondary">画面比例</span>
          <div className="grid grid-cols-4 gap-1">
            {ASPECT_OPTIONS.map((opt) => (
              <FilterChip
                key={opt.value}
                type="button"
                active={aspectRatio === opt.value}
                onClick={() => setAspectRatio(opt.value)}
                className="justify-center px-1.5"
              >
                {opt.label}
              </FilterChip>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <span className="text-micro font-medium text-secondary">视觉风格</span>
          <div className="flex flex-wrap gap-1">
            {STYLE_OPTIONS.map((opt) => (
              <FilterChip
                key={opt.value}
                type="button"
                active={style === opt.value}
                onClick={() => setStyle(opt.value)}
              >
                {opt.label}
              </FilterChip>
            ))}
          </div>
        </div>

        {mode === 'raster' ? (
          <div className="rounded-lg border border-hairline bg-subtle/50 px-2.5 py-2 flex items-center justify-between gap-2 text-micro">
            {resolvedImageTarget ? (
              <span className="text-secondary truncate" title={resolvedImageTarget.label}>
                绘图模型：<strong className="text-primary font-medium">{resolvedImageTarget.label}</strong>
              </span>
            ) : (
              <span className="text-tertiary leading-snug">
                未单独指定生图模型，将尝试用当前模型生图；也可切到「SVG 矢量插画」免配置出图
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                onClose()
                onOpenSettings()
              }}
              className="inline-flex items-center gap-1 text-accent hover:underline shrink-0"
            >
              <Settings2 className="w-3 h-3" strokeWidth={1.75} />
              <span>配置</span>
            </button>
          </div>
        ) : (
          <div className="rounded-lg border border-hairline bg-subtle/50 px-2.5 py-1.5 text-micro text-secondary flex items-center gap-1.5">
            <Sparkles className="w-3 h-3 text-accent shrink-0" strokeWidth={1.75} />
            <span>支持所有文本模型实时预览，可一键导出高清 PNG 或插入笔记</span>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pt-0.5">
          <span className="text-micro text-tertiary">{formatShortcut('Mod+Enter')} 生成</span>
          <div className="flex items-center gap-1.5">
            <Button type="button" size="xs" variant="plain" onClick={onClose}>
              取消
            </Button>
            <Button
              type="button"
              size="xs"
              variant="primary"
              disabled={!prompt.trim() || disabled}
              icon={<Sparkles className="w-3 h-3" strokeWidth={2} />}
              onClick={handleConfirm}
            >
              {mode === 'svg' ? '生成矢量图' : '生成图片'}
            </Button>
          </div>
        </div>
      </div>
    </Popover>
  )
}
