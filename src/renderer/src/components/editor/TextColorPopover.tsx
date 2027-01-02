import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Ban, Pipette } from 'lucide-react'
import {
  NOTE_COLOR_PRESETS,
  normalizeNoteColorValue,
  resolveNoteBgColor,
  resolveNoteFgColor,
  resolveUiColorPreview
} from '@shared/noteColors'
import { Button, IconButton } from '../../ui'

interface TextColorPopoverProps {
  size?: 'xs' | 'sm'
  label?: string
  tooltipSide?: 'top' | 'bottom' | 'right'
  bgMode?: 'text' | 'cell'
  activeFg?: string | null
  activeBg?: string | null
  resetKey?: string | number
  onSelectFg: (color: string | null) => void
  onSelectBg: (bg: string | null) => void
}

const POPOVER_WIDTH = 264
const POPOVER_HEIGHT = 136

export const TextColorPopover: React.FC<TextColorPopoverProps> = React.memo(({
  size = 'xs',
  label = '文字与背景颜色',
  tooltipSide = 'bottom',
  bgMode = 'text',
  activeFg = null,
  activeBg = null,
  resetKey,
  onSelectFg,
  onSelectBg
}) => {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const fgInputRef = useRef<HTMLInputElement | null>(null)
  const bgInputRef = useRef<HTMLInputElement | null>(null)

  const normFg = normalizeNoteColorValue(activeFg, 'fg')
  const normBg = normalizeNoteColorValue(activeBg, 'bg')
  const previewFg = resolveUiColorPreview(normFg, 'fg')
  const previewBg = resolveUiColorPreview(normBg, 'bg')
  const customFgHex = resolveNoteFgColor(normFg)?.hex ?? resolveNoteFgColor('red')!.hex
  const customBgHex = resolveNoteBgColor(normBg, bgMode)?.hex ?? resolveNoteBgColor('yellow', bgMode)!.hex
  const isCustomFg = Boolean(normFg && normFg.startsWith('#'))
  const isCustomBg = Boolean(normBg && normBg.startsWith('#'))

  useEffect(() => {
    setOpen(false)
  }, [resetKey])

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !panelRef.current) return
    const rect = triggerRef.current.getBoundingClientRect()
    const panel = panelRef.current
    const width = panel.offsetWidth || POPOVER_WIDTH
    const height = panel.offsetHeight || POPOVER_HEIGHT
    const pad = 8
    const centerLeft = rect.left + rect.width / 2 - width / 2
    const left = Math.round(Math.max(pad, Math.min(centerLeft, window.innerWidth - width - pad)))
    const openBelow = rect.bottom + 6 + height <= window.innerHeight - pad
    const top = Math.round(
      openBelow
        ? rect.bottom + 6
        : Math.max(pad, rect.top - height - 6)
    )
    panel.style.transform = `translate3d(${left}px, ${top}px, 0)`
    panel.style.visibility = 'visible'
  }, [open, bgMode])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null
      if (!target) return
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        setOpen(false)
      }
    }
    window.addEventListener('mousedown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('mousedown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [open])

  const hasAnyColor = Boolean(normFg || normBg)

  return (
    <>
      <IconButton
        ref={triggerRef}
        size={size}
        type="button"
        label={label}
        tooltipSide={tooltipSide}
        active={open || hasAnyColor}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="inline-flex flex-col items-center justify-center leading-none">
          <span
            className="px-0.5 text-caption font-semibold leading-none rounded-sm"
            style={{
              color: previewFg ?? undefined,
              backgroundColor: previewBg ?? undefined
            }}
          >
            A
          </span>
          <span
            aria-hidden="true"
            className="mt-0.5 h-0.5 w-3.5 rounded-full"
            style={{
              backgroundColor: previewFg ?? previewBg ?? 'currentColor',
              opacity: hasAnyColor ? 1 : 0.45
            }}
          />
        </span>
      </IconButton>

      {open &&
        createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label={label}
            data-mv-color-popover="open"
            style={{ left: 0, top: 0, visibility: 'hidden' }}
            onMouseDown={(e) => {
              if ((e.target as HTMLElement | null)?.tagName !== 'INPUT') {
                e.preventDefault()
              }
              e.stopPropagation()
            }}
            onClick={(e) => e.stopPropagation()}
            className="fixed z-popover w-64 rounded-xl border border-separator-strong p-2.5 select-none mv-glass mv-animate-in space-y-2.5"
          >
            {/* Row 1: Text Foreground Color */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between px-0.5">
                <span className="text-caption font-medium text-secondary">文字颜色</span>
                {hasAnyColor && (
                  <Button
                    type="button"
                    variant="plain"
                    size="xs"
                    onClick={() => {
                      if (normFg) onSelectFg(null)
                      if (normBg) onSelectBg(null)
                    }}
                    className="px-1 text-tertiary hover:text-primary"
                  >
                    全部清除
                  </Button>
                )}
              </div>
              <div className="grid grid-cols-10 gap-1" role="listbox" aria-label="文字颜色选项">
                <button
                  type="button"
                  role="option"
                  aria-selected={!normFg}
                  title="默认文字颜色"
                  onClick={() => onSelectFg(null)}
                  className={`flex h-5 w-5 items-center justify-center rounded-md border text-caption font-semibold transition-colors ${
                    !normFg
                      ? 'border-accent bg-accent-soft text-primary'
                      : 'border-separator bg-elevated text-secondary hover:border-separator-strong'
                  }`}
                >
                  A
                </button>
                {NOTE_COLOR_PRESETS.map((preset) => {
                  const selected = normFg === preset.id
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      title={`${preset.label}文字`}
                      onClick={() => onSelectFg(selected ? null : preset.id)}
                      style={{ color: preset.fgVar }}
                      className={`flex h-5 w-5 items-center justify-center rounded-md border text-caption font-semibold transition-colors ${
                        selected
                          ? 'border-accent ring-1 ring-accent bg-elevated'
                          : 'border-separator bg-elevated hover:border-separator-strong'
                      }`}
                    >
                      A
                    </button>
                  )
                })}
                <button
                  type="button"
                  role="option"
                  aria-selected={isCustomFg}
                  title="自定义文字颜色"
                  onClick={() => fgInputRef.current?.click()}
                  style={isCustomFg ? { color: previewFg ?? undefined } : undefined}
                  className={`relative flex h-5 w-5 items-center justify-center rounded-md border transition-colors ${
                    isCustomFg
                      ? 'border-accent ring-1 ring-accent bg-elevated'
                      : 'border-separator bg-elevated text-tertiary hover:text-primary hover:border-separator-strong'
                  }`}
                >
                  <Pipette className="h-3 w-3" strokeWidth={1.75} />
                </button>
              </div>
              <input
                ref={fgInputRef}
                type="color"
                tabIndex={-1}
                aria-label="选择自定义文字颜色"
                value={customFgHex}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => onSelectFg(e.target.value)}
                className="sr-only"
              />
            </div>

            {/* Row 2: Text Background or Table Cell Background */}
            <div className="space-y-1.5 border-t border-separator/75 pt-2">
              <div className="flex items-center justify-between px-0.5">
                <span className="text-caption font-medium text-secondary">
                  {bgMode === 'cell' ? '单元格底色' : '背景颜色'}
                </span>
              </div>
              <div
                className="grid grid-cols-10 gap-1"
                role="listbox"
                aria-label={bgMode === 'cell' ? '单元格底色选项' : '背景颜色选项'}
              >
                <button
                  type="button"
                  role="option"
                  aria-selected={!normBg}
                  title={bgMode === 'cell' ? '无单元格底色' : '无背景颜色'}
                  onClick={() => onSelectBg(null)}
                  className={`flex h-5 w-5 items-center justify-center rounded-md border transition-colors ${
                    !normBg
                      ? 'border-accent bg-accent-soft text-primary'
                      : 'border-separator bg-elevated text-tertiary hover:text-primary hover:border-separator-strong'
                  }`}
                >
                  <Ban className="h-3 w-3" strokeWidth={1.75} />
                </button>
                {NOTE_COLOR_PRESETS.map((preset) => {
                  const selected = normBg === preset.id
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      title={`${preset.label}${bgMode === 'cell' ? '单元格底色' : '背景'}`}
                      onClick={() => onSelectBg(selected ? null : preset.id)}
                      style={{ backgroundColor: preset.bgVar }}
                      className={`h-5 w-5 rounded-md border transition-colors ${
                        selected
                          ? 'border-accent ring-1 ring-accent'
                          : 'border-separator/80 hover:border-separator-strong'
                      }`}
                    />
                  )
                })}
                <button
                  type="button"
                  role="option"
                  aria-selected={isCustomBg}
                  title={bgMode === 'cell' ? '自定义单元格底色' : '自定义背景颜色'}
                  onClick={() => bgInputRef.current?.click()}
                  style={isCustomBg ? { backgroundColor: previewBg ?? undefined } : undefined}
                  className={`relative flex h-5 w-5 items-center justify-center rounded-md border transition-colors ${
                    isCustomBg
                      ? 'border-accent ring-1 ring-accent text-primary'
                      : 'border-separator bg-elevated text-tertiary hover:text-primary hover:border-separator-strong'
                  }`}
                >
                  <Pipette className="h-3 w-3" strokeWidth={1.75} />
                </button>
              </div>
              <input
                ref={bgInputRef}
                type="color"
                tabIndex={-1}
                aria-label={bgMode === 'cell' ? '选择自定义单元格底色' : '选择自定义背景颜色'}
                value={customBgHex}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => onSelectBg(e.target.value)}
                className="sr-only"
              />
            </div>
          </div>,
          document.body
        )}
    </>
  )
})

TextColorPopover.displayName = 'TextColorPopover'
