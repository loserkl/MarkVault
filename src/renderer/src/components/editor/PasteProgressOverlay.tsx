import React, { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { CheckCircle2, Loader2, X } from 'lucide-react'
import { IconButton, hasOpenPortalMenu, isPageGuideTourOpen } from '../../ui'
import { isConfirmDialogOpen } from '../../hooks/useHotkeys'
import type { LargePasteProgress } from '../../utils/largePasteGuard'

interface PasteProgressOverlayProps {
  progress: LargePasteProgress | null
  onCancel: () => void
}

export const PasteProgressOverlay: React.FC<PasteProgressOverlayProps> = ({
  progress,
  onCancel
}) => {
  const active = Boolean(progress)
  const cancellable = Boolean(progress?.cancellable)

  useEffect(() => {
    if (!active || !cancellable) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
      if (event.key !== 'Escape') return
      if (
        isConfirmDialogOpen() ||
        hasOpenPortalMenu() ||
        isPageGuideTourOpen() ||
        document.querySelector(
          '[aria-modal="true"]:not([inert]), [role="dialog"], [role="alertdialog"], [data-portal-menu="true"]'
        )
      ) {
        return
      }
      event.preventDefault()
      onCancel()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [active, cancellable, onCancel])

  if (!progress || typeof document === 'undefined') return null

  const clampedPercent = Math.max(0, Math.min(100, Math.round(progress.percent)))
  const isDone = progress.phase === 'done'
  const processedStr = progress.processedRows.toLocaleString('zh-CN')
  const totalStr = Math.max(progress.processedRows, progress.totalRows).toLocaleString('zh-CN')

  const detailText =
    progress.totalRows > 0
      ? progress.cols && progress.cols > 1
        ? `${processedStr} / ${totalStr} 行 · ${progress.cols} 列`
        : `${processedStr} / ${totalStr} 行`
      : '准备处理剪贴板数据…'

  return createPortal(
    <div
      role="status"
      aria-live="polite"
      aria-label="大数据粘贴进度"
      onMouseDown={(e) => e.preventDefault()}
      className="fixed bottom-12 left-1/2 -translate-x-1/2 z-editor-popover w-80 max-w-[calc(100vw-32px)] px-3.5 py-2.5 rounded-lg mv-glass border border-separator-strong shadow-popover mv-animate-in select-none"
    >
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          {isDone ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-success shrink-0" strokeWidth={2} />
          ) : (
            <Loader2 className="w-3.5 h-3.5 text-accent shrink-0 animate-spin" strokeWidth={1.75} />
          )}
          <span className="text-caption font-medium text-primary truncate">
            {progress.label}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <span
            className={`text-caption font-mono tabular-nums ${
              isDone ? 'text-success' : 'text-accent'
            }`}
          >
            {clampedPercent}%
          </span>
          {progress.cancellable && (
            <IconButton size="xs" label="取消粘贴" onClick={onCancel}>
              <X className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          )}
        </div>
      </div>

      <div className="h-1.5 w-full rounded-full bg-subtle overflow-hidden">
        <div
          className={`h-full w-full origin-left transition-transform duration-[var(--mv-dur-fast)] ${
            isDone ? 'bg-success' : 'bg-accent'
          }`}
          style={{ transform: `scaleX(${Math.max(0, Math.min(1, clampedPercent / 100))})` }}
        />
      </div>

      <div className="flex items-center justify-between gap-2 mt-1.5">
        <span className="text-caption text-tertiary font-mono tabular-nums truncate">
          {detailText}
        </span>
        {progress.cancellable && (
          <span className="text-caption text-tertiary shrink-0">Esc 取消</span>
        )}
      </div>
    </div>,
    document.body
  )
}
