import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  Copy,
  Download,
  Image as ImageIcon,
  Pencil,
  Workflow,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import { Button, CloseButton, IconButton, Sheet } from '../../ui'
import { copyTextToClipboard } from '../../utils/clipboardWrite'
import { parseMermaidFlowchart } from '../../utils/flowchartCodec'
import {
  copyMermaidDiagramAsPng,
  downloadMermaidDiagramPng,
  parseMermaidSvgDimensions,
  scopeMermaidSvgIds
} from '../../utils/mermaidExport'

export interface MermaidLightboxPayload {
  code: string
  svgHtml: string
  isDark: boolean
  title?: string
  onEdit?: () => void
}

interface MermaidLightboxModalProps {
  payload: MermaidLightboxPayload | null
  onClose: () => void
  onToast?: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

const MIN_ZOOM = 0.3
const MAX_ZOOM = 4
const ZOOM_STEP = 0.25

function clampZoom(value: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(value * 100) / 100))
}

export const MermaidLightboxModal: React.FC<MermaidLightboxModalProps> = ({
  payload,
  onClose,
  onToast
}) => {
  const rawScopeId = useId()
  const svgScopeSuffix = useMemo(
    () => `lb${rawScopeId.replace(/[^A-Za-z0-9_-]/g, '') || '0'}`,
    [rawScopeId]
  )

  const lastPayloadRef = useRef<MermaidLightboxPayload | null>(null)
  if (payload) lastPayloadRef.current = payload
  const active = payload ?? lastPayloadRef.current

  const viewportRef = useRef<HTMLDivElement | null>(null)
  const backdropMouseDownRef = useRef(false)
  const dragRef = useRef<{
    active: boolean
    moved: boolean
    startX: number
    startY: number
    scrollLeft: number
    scrollTop: number
  } | null>(null)
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const zoomRef = useRef(1)

  const [zoom, setZoom] = useState(1)
  zoomRef.current = zoom
  const [fitScale, setFitScale] = useState(1)
  const [dragging, setDragging] = useState(false)
  const [busyPng, setBusyPng] = useState(false)
  const [copiedKind, setCopiedKind] = useState<'png' | 'code' | null>(null)

  const svgDims = useMemo(
    () => (active?.svgHtml ? parseMermaidSvgDimensions(active.svgHtml) : { width: 720, height: 360 }),
    [active?.svgHtml]
  )

  // Scope all SVG DOM IDs & style/marker references so lightbox SVG never collides with the editor card SVG
  const scopedSvgHtml = useMemo(
    () => (active?.svgHtml ? scopeMermaidSvgIds(active.svgHtml, svgScopeSuffix) : ''),
    [active?.svgHtml, svgScopeSuffix]
  )

  const parsedFlow = useMemo(
    () => (active?.code ? parseMermaidFlowchart(active.code) : null),
    [active?.code]
  )

  const directionLabel = parsedFlow
    ? parsedFlow.direction === 'LR'
      ? '横向'
      : parsedFlow.direction === 'RL'
        ? '反向横'
        : parsedFlow.direction === 'BT'
          ? '自下而上'
          : '纵向'
    : ''

  const computeFitScale = useCallback(() => {
    const vp = viewportRef.current
    if (!vp || vp.clientWidth <= 0 || vp.clientHeight <= 0) return 1
    const availW = Math.max(240, vp.clientWidth - 64)
    const availH = Math.max(200, vp.clientHeight - 64)
    return clampZoom(Math.min(availW / svgDims.width, availH / svgDims.height))
  }, [svgDims.height, svgDims.width])

  const applyZoomAnchored = useCallback(
    (nextZoomRaw: number, anchorClientX?: number, anchorClientY?: number) => {
      const nextZoom = clampZoom(nextZoomRaw)
      const prevZoom = zoomRef.current
      if (Math.abs(nextZoom - prevZoom) < 0.001) return

      const vp = viewportRef.current
      let anchorOffsetX = 0
      let anchorOffsetY = 0
      let relContentX = 0.5
      let relContentY = 0.5
      let hadViewport = false

      if (vp && vp.clientWidth > 0 && vp.clientHeight > 0 && vp.scrollWidth > 0 && vp.scrollHeight > 0) {
        hadViewport = true
        const rect = vp.getBoundingClientRect()
        anchorOffsetX =
          typeof anchorClientX === 'number' ? anchorClientX - rect.left : vp.clientWidth / 2
        anchorOffsetY =
          typeof anchorClientY === 'number' ? anchorClientY - rect.top : vp.clientHeight / 2
        relContentX = (vp.scrollLeft + anchorOffsetX) / vp.scrollWidth
        relContentY = (vp.scrollTop + anchorOffsetY) / vp.scrollHeight
      }

      setZoom(nextZoom)

      if (hadViewport) {
        requestAnimationFrame(() => {
          const curVp = viewportRef.current
          if (!curVp) return
          curVp.scrollLeft = Math.max(0, relContentX * curVp.scrollWidth - anchorOffsetX)
          curVp.scrollTop = Math.max(0, relContentY * curVp.scrollHeight - anchorOffsetY)
        })
      }
    },
    []
  )

  useLayoutEffect(() => {
    if (!payload) return
    const nextFit = computeFitScale()
    setFitScale(nextFit)
    // Open wide diagrams at crisp 100% native size so small labels stay readable immediately;
    // gently expand compact diagrams up to 125% to fill the lightbox.
    const initialZoom = nextFit < 0.78 ? 1 : Math.min(1.25, Math.max(1, nextFit))
    setZoom(initialZoom)
    setCopiedKind(null)
    setBusyPng(false)

    const raf = requestAnimationFrame(() => {
      const vp = viewportRef.current
      if (!vp) return
      const refreshedFit = computeFitScale()
      setFitScale(refreshedFit)
      // For wide/tall diagrams, start cleanly at the top-left reading origin; otherwise center.
      vp.scrollLeft =
        vp.scrollWidth > vp.clientWidth + 4 ? 0 : Math.max(0, (vp.scrollWidth - vp.clientWidth) / 2)
      vp.scrollTop =
        vp.scrollHeight > vp.clientHeight + 4
          ? 0
          : Math.max(0, (vp.scrollHeight - vp.clientHeight) / 2)
    })
    return () => cancelAnimationFrame(raf)
  }, [payload, computeFitScale])

  useEffect(() => {
    if (!payload) return
    const vp = viewportRef.current
    const onResize = () => setFitScale(computeFitScale())
    window.addEventListener('resize', onResize)
    let observer: ResizeObserver | null = null
    if (vp && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(onResize)
      observer.observe(vp)
    }
    return () => {
      window.removeEventListener('resize', onResize)
      observer?.disconnect()
    }
  }, [payload, computeFitScale])

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
    }
  }, [])

  // Trackpad pinch / Ctrl+Wheel smooth cursor-anchored zoom inside the lightbox viewport
  useEffect(() => {
    if (!payload) return
    const vp = viewportRef.current
    if (!vp) return
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12
      applyZoomAnchored(zoomRef.current * factor, event.clientX, event.clientY)
    }
    vp.addEventListener('wheel', onWheel, { passive: false })
    return () => vp.removeEventListener('wheel', onWheel)
  }, [payload, applyZoomAnchored])

  // Keyboard zoom shortcuts inside lightbox (+, -, 0, f)
  useEffect(() => {
    if (!payload) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return
      }
      if (event.key === '+' || event.key === '=') {
        event.preventDefault()
        applyZoomAnchored(zoomRef.current + ZOOM_STEP)
      } else if (event.key === '-' || event.key === '_') {
        event.preventDefault()
        applyZoomAnchored(zoomRef.current - ZOOM_STEP)
      } else if (event.key === '0') {
        event.preventDefault()
        applyZoomAnchored(1)
      } else if (event.key === 'f' || event.key === 'F') {
        event.preventDefault()
        applyZoomAnchored(computeFitScale())
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [payload, applyZoomAnchored, computeFitScale])

  const flashCopied = (kind: 'png' | 'code') => {
    setCopiedKind(kind)
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
    copiedTimerRef.current = setTimeout(() => setCopiedKind(null), 1500)
  }

  const handleCopyPng = async () => {
    if (!active || busyPng) return
    setBusyPng(true)
    try {
      const res = await copyMermaidDiagramAsPng({
        rawSvg: active.svgHtml,
        code: active.code,
        isDark: active.isDark
      })
      if (res.ok) {
        flashCopied('png')
        onToast?.('已复制图片到剪贴板', 'success')
      } else {
        onToast?.(`复制图片失败：${res.error || '请重试'}`, 'error')
      }
    } finally {
      setBusyPng(false)
    }
  }

  const handleDownloadPng = async () => {
    if (!active || busyPng) return
    setBusyPng(true)
    try {
      const res = await downloadMermaidDiagramPng({
        rawSvg: active.svgHtml,
        code: active.code,
        isDark: active.isDark
      })
      if (res.ok) {
        onToast?.('已导出 PNG 图片', 'success')
      } else {
        onToast?.(`导出 PNG 失败：${res.error || '请重试'}`, 'error')
      }
    } finally {
      setBusyPng(false)
    }
  }

  const handleCopyCode = () => {
    if (!active?.code) return
    void copyTextToClipboard(active.code).then((ok) => {
      if (ok) {
        flashCopied('code')
        onToast?.('已复制流程图源码', 'success')
      } else {
        onToast?.('复制源码失败', 'error')
      }
    })
  }

  const handlePointerDown = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    const vp = viewportRef.current
    if (!vp) return
    dragRef.current = {
      active: true,
      moved: false,
      startX: event.clientX,
      startY: event.clientY,
      scrollLeft: vp.scrollLeft,
      scrollTop: vp.scrollTop
    }
    setDragging(true)
  }

  useEffect(() => {
    if (!dragging) return
    const onMove = (event: MouseEvent) => {
      const state = dragRef.current
      const vp = viewportRef.current
      if (!state?.active || !vp) return
      const dx = event.clientX - state.startX
      const dy = event.clientY - state.startY
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) state.moved = true
      vp.scrollLeft = state.scrollLeft - dx
      vp.scrollTop = state.scrollTop - dy
    }
    const onUp = () => {
      dragRef.current = null
      setDragging(false)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [dragging])

  const displayWidth = Math.max(120, Math.round(svgDims.width * zoom))
  const isFitActive = Math.abs(zoom - fitScale) < 0.02

  return (
    <Sheet
      open={Boolean(payload)}
      title={active?.title || '流程图预览'}
      variant="lightbox"
      hideHeader
      onClose={onClose}
    >
      <div
        className="relative flex-1 min-h-0 flex items-center justify-center p-4 sm:p-6 cursor-zoom-out"
        onMouseDown={(e) => {
          backdropMouseDownRef.current = e.target === e.currentTarget
        }}
        onClick={(e) => {
          if (backdropMouseDownRef.current && e.target === e.currentTarget) {
            backdropMouseDownRef.current = false
            onClose()
          }
        }}
      >
        {active && (
          <div
            className="w-[min(95vw,1520px)] h-[min(90vh,960px)] rounded-xl border border-separator bg-window shadow-modal flex flex-col overflow-hidden cursor-default"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-11 shrink-0 px-3.5 border-b border-hairline bg-chrome flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Workflow className="w-4 h-4 text-accent shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span className="text-callout font-semibold text-primary truncate">
                  {active.title || '流程图预览'}
                </span>
                {parsedFlow && (
                  <span className="text-caption text-tertiary tabular-nums hidden sm:inline shrink-0">
                    {parsedFlow.nodes.length} 步
                    {parsedFlow.subgraphs?.length ? ` · ${parsedFlow.subgraphs.length} 分组` : ''} ·{' '}
                    {directionLabel}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0 flex-wrap justify-end">
                <div className="flex items-center gap-0.5 pr-1 mr-1 border-r border-separator/80">
                  <IconButton
                    size="xs"
                    type="button"
                    label="缩小 (-)"
                    disabled={zoom <= MIN_ZOOM}
                    onClick={() => applyZoomAnchored(zoom - ZOOM_STEP)}
                  >
                    <ZoomOut className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                  <Button
                    size="xs"
                    variant="plain"
                    type="button"
                    title="重置为 100% 原始尺寸 (0)"
                    className="min-w-[46px] px-1 font-mono tabular-nums text-caption"
                    onClick={() => applyZoomAnchored(1)}
                  >
                    {Math.round(zoom * 100)}%
                  </Button>
                  <IconButton
                    size="xs"
                    type="button"
                    label="放大 (+)"
                    disabled={zoom >= MAX_ZOOM}
                    onClick={() => applyZoomAnchored(zoom + ZOOM_STEP)}
                  >
                    <ZoomIn className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                  <Button
                    size="xs"
                    variant={isFitActive ? 'secondary' : 'plain'}
                    type="button"
                    title="适应窗口 (F)"
                    onClick={() => applyZoomAnchored(computeFitScale())}
                  >
                    适应
                  </Button>
                </div>

                <Button
                  size="xs"
                  variant={copiedKind === 'png' ? 'primary' : 'secondary'}
                  type="button"
                  disabled={busyPng}
                  onClick={() => void handleCopyPng()}
                >
                  {copiedKind === 'png' ? (
                    <Check className="w-3.5 h-3.5 mv-check-pop" strokeWidth={2} />
                  ) : (
                    <ImageIcon className="w-3.5 h-3.5" strokeWidth={1.75} />
                  )}
                  <span>{copiedKind === 'png' ? '已复制图片' : '复制图片'}</span>
                </Button>
                <Button
                  size="xs"
                  variant="secondary"
                  type="button"
                  disabled={busyPng}
                  onClick={() => void handleDownloadPng()}
                >
                  <Download className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span className="hidden sm:inline">导出 PNG</span>
                </Button>
                {active.code && (
                  <IconButton
                    size="xs"
                    type="button"
                    label={copiedKind === 'code' ? '已复制源码' : '复制源码'}
                    onClick={handleCopyCode}
                  >
                    {copiedKind === 'code' ? (
                      <Check className="w-3.5 h-3.5 text-success mv-check-pop" strokeWidth={2} />
                    ) : (
                      <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                    )}
                  </IconButton>
                )}
                {active.onEdit && (
                  <Button
                    size="xs"
                    variant="secondary"
                    type="button"
                    onClick={() => {
                      const editFn = active.onEdit
                      onClose()
                      editFn?.()
                    }}
                  >
                    <Pencil className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span className="hidden sm:inline">编辑流程图</span>
                  </Button>
                )}
                <CloseButton size="xs" label="关闭预览 (Esc)" onClick={onClose} />
              </div>
            </div>

            <div
              ref={viewportRef}
              onMouseDown={handlePointerDown}
              onDoubleClick={(e) => {
                const targetFit = computeFitScale()
                applyZoomAnchored(Math.abs(zoom - targetFit) < 0.02 ? 1 : targetFit, e.clientX, e.clientY)
              }}
              className={`mv-flow-canvas flex-1 min-h-0 overflow-auto mv-thin-scroll select-none ${
                dragging ? 'cursor-grabbing' : 'cursor-grab'
              }`}
            >
              <div className="w-max min-w-full min-h-full p-8 flex items-center justify-center">
                <div
                  className={`mermaid-block mv-mermaid-zoomed mv-mermaid-lightbox-svg ${
                    parsedFlow ? 'mv-mermaid-flow-anim' : ''
                  }`}
                  style={{ width: `${displayWidth}px` }}
                  dangerouslySetInnerHTML={{ __html: scopedSvgHtml }}
                />
              </div>
            </div>

            <div className="h-7 shrink-0 px-3.5 border-t border-hairline bg-chrome flex items-center justify-between text-caption text-tertiary">
              <span>拖拽画布平移 · ⌘/Ctrl + 滚轮缩放 · 双击切换适应/100%</span>
              <span className="tabular-nums">
                {Math.round(svgDims.width)} × {Math.round(svgDims.height)} px
              </span>
            </div>
          </div>
        )}
      </div>
    </Sheet>
  )
}
