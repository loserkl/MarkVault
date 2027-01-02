import React, { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Check, Table2, X } from 'lucide-react'
import { Button, IconButton, hasOpenPortalMenu, isPageGuideTourOpen } from '../../ui'
import { isConfirmDialogOpen } from '../../hooks/useHotkeys'

export interface TablePasteBannerState {
  rows: number
  cols: number
  hasHeader: boolean
  x: number
  y: number
}

interface TablePasteBannerProps {
  banner: TablePasteBannerState | null
  onToggleHeader: () => void
  onConvert: () => void
  onDismiss: () => void
}

export const TablePasteBanner: React.FC<TablePasteBannerProps> = ({
  banner,
  onToggleHeader,
  onConvert,
  onDismiss
}) => {
  useEffect(() => {
    if (!banner) return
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
      onDismiss()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [Boolean(banner), onDismiss])

  if (!banner || typeof document === 'undefined') return null

  const clampedX = Math.max(180, Math.min(window.innerWidth - 180, banner.x))
  const clampedY = Math.max(56, Math.min(window.innerHeight - 56, banner.y))

  return createPortal(
    <div
      role="region"
      aria-label="表格粘贴转换"
      onMouseDown={(e) => e.preventDefault()}
      style={{
        left: `${clampedX}px`,
        top: `${clampedY}px`,
        transform: 'translateX(-50%)'
      }}
      className="fixed z-editor-popover flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg mv-glass border border-separator-strong shadow-popover mv-animate-in select-none"
    >
      <Table2 className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
      <span className="text-caption text-secondary tabular-nums whitespace-nowrap">
        表格 {banner.rows} × {banner.cols}
      </span>
      <Button
        size="xs"
        variant="plain"
        pressed={banner.hasHeader}
        onClick={onToggleHeader}
        icon={banner.hasHeader ? <Check className="w-3 h-3" strokeWidth={2} /> : undefined}
      >
        首行作表头
      </Button>
      <Button size="xs" variant="primary" onClick={onConvert}>
        转为表格
      </Button>
      <IconButton size="xs" label="保留原文本" onClick={onDismiss}>
        <X className="w-3.5 h-3.5" strokeWidth={1.75} />
      </IconButton>
    </div>,
    document.body
  )
}
