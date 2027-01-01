import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Copy,
  Download,
  Eye,
  FilePlus2,
  Ghost,
  Loader2,
  Minimize2,
  Pencil,
  Pin,
  RotateCw,
  ScanText,
  X
} from 'lucide-react'
import type { PinnedScreenshotDetail } from '../../../shared/types'
import { Button, IconButton } from '../ui'

const OPACITY_PRESETS = [1, 0.85, 0.7, 0.5, 0.35]
const IS_MAC = typeof navigator !== 'undefined' && navigator.platform.includes('Mac')
const MOD_LABEL = IS_MAC ? '⌘' : 'Ctrl+'

function readPinIdFromHash(): string {
  const [, query = ''] = window.location.hash.split('?', 2)
  return new URLSearchParams(query).get('id') ?? ''
}

export default function PinnedScreenshotWindow() {
  const pinId = useMemo(() => readPinIdFromHash(), [])
  const [detail, setDetail] = useState<PinnedScreenshotDetail | null>(null)
  const [hudMessage, setHudMessage] = useState<string | null>(null)
  const [compactBar, setCompactBar] = useState<boolean>(() => window.innerWidth < 310)
  const [dragging, setDragging] = useState(false)
  const [ocrBusy, setOcrBusy] = useState(false)
  const [ocrText, setOcrText] = useState<string | null>(null)
  const ocrBusyRef = useRef(false)

  const hudTimerRef = useRef<number | null>(null)
  const notifiedReadyRef = useRef(false)
  const signalPinReady = useCallback(() => {
    if (notifiedReadyRef.current || !pinId) return
    notifiedReadyRef.current = true
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.api.notifyPinReady?.(pinId)
      })
    })
  }, [pinId])
  const detailRef = useRef<PinnedScreenshotDetail | null>(null)
  detailRef.current = detail
  const pendingZoomRef = useRef<number | null>(null)
  const pendingOpacityRef = useRef<number | null>(null)
  const wheelFlushingRef = useRef(false)
  const dragRef = useRef<{
    pointerId: number
    startMouseX: number
    startMouseY: number
    startWinX: number
    startWinY: number
    rafId: number | null
    pendingX: number
    pendingY: number
    lastSentX: number
    lastSentY: number
  } | null>(null)

  const showHud = useCallback((text: string) => {
    setHudMessage(text)
    if (hudTimerRef.current !== null) {
      window.clearTimeout(hudTimerRef.current)
    }
    hudTimerRef.current = window.setTimeout(() => {
      hudTimerRef.current = null
      setHudMessage(null)
    }, 1100)
  }, [])

  useEffect(() => {
    if (!pinId) return
    let active = true
    void window.api.getPinDetail(pinId).then((res) => {
      if (active && res) setDetail(res)
    })
    const offPin = window.api.onPinUpdated((updated) => {
      if (!updated || updated.id !== pinId) return
      setDetail((prev) => {
        if (prev) {
          return {
            ...prev,
            ...updated,
            dataUrl: updated.dataUrl || prev.dataUrl
          }
        }
        return updated.dataUrl ? (updated as PinnedScreenshotDetail) : null
      })
    })
    const onResize = () => setCompactBar(window.innerWidth < 310)
    window.addEventListener('resize', onResize)
    return () => {
      active = false
      offPin()
      window.removeEventListener('resize', onResize)
      if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current)
      if (dragRef.current?.rafId !== null && dragRef.current?.rafId !== undefined) {
        window.cancelAnimationFrame(dragRef.current.rafId)
      }
      dragRef.current = null
    }
  }, [pinId])

  const handleCopy = useCallback(async () => {
    if (!pinId) return
    const ok = await window.api.copyPinToClipboard(pinId)
    showHud(ok ? '已复制到剪贴板' : '复制失败')
  }, [pinId, showHud])

  const handleSave = useCallback(async () => {
    if (!pinId) return
    const res = await window.api.savePinAsPng(pinId)
    if (res?.filePath) showHud('已保存 PNG')
  }, [pinId, showHud])

  const handleInsertToNote = useCallback(async () => {
    if (!pinId) return
    const ok = await window.api.insertPinToActiveNote(pinId)
    showHud(ok ? '已插入当前笔记' : '请先打开一个笔记库')
  }, [pinId, showHud])

  const handleRotate = useCallback(async () => {
    if (!pinId) return
    const next = await window.api.rotatePinWindow(pinId)
    if (next) showHud(`旋转 ${next.rotation}°`)
  }, [pinId, showHud])

  const handleCycleOpacity = useCallback(async () => {
    if (!pinId || !detail) return
    const cur = detail.opacity
    const nextVal = OPACITY_PRESETS.find((v) => v < cur - 0.04) ?? OPACITY_PRESETS[0]
    const updated = await window.api.setPinOpacity(pinId, nextVal)
    if (updated) showHud(`透明度 ${Math.round(updated.opacity * 100)}%`)
  }, [detail, pinId, showHud])

  const handleResetZoom = useCallback(async () => {
    if (!pinId) return
    const updated = await window.api.zoomPinWindow(pinId, 1)
    if (updated) showHud('100%')
  }, [pinId, showHud])

  const handleStepZoom = useCallback(
    async (factor: number) => {
      if (!pinId || !detail) return
      const target = Math.round(detail.zoom * factor * 100) / 100
      const updated = await window.api.zoomPinWindow(pinId, target)
      if (updated) showHud(`${Math.round(updated.zoom * 100)}%`)
    },
    [detail, pinId, showHud]
  )

  const handleToggleCollapse = useCallback(async () => {
    if (!pinId) return
    await window.api.togglePinCollapsed(pinId)
  }, [pinId])

  const handleEditInWorkbench = useCallback(async () => {
    if (!pinId) return
    await window.api.editPinInWorkbench(pinId)
  }, [pinId])

  const handleToggleClickThrough = useCallback(async () => {
    if (!pinId || !detailRef.current) return
    const nextEnabled = !detailRef.current.clickThrough
    const updated = await window.api.setPinClickThrough(pinId, nextEnabled)
    if (updated) {
      showHud(nextEnabled ? '已开启鼠标穿透（可从管理面板或快捷键恢复）' : '已取消鼠标穿透')
    }
  }, [pinId, showHud])

  const handleRunOcr = useCallback(async () => {
    if (!pinId || ocrBusyRef.current) return
    ocrBusyRef.current = true
    setOcrBusy(true)
    showHud('正在识别文字…')
    try {
      const res = await window.api.ocrPinWindow(pinId, 'auto')
      if (!res?.ok) {
        showHud(res?.error || '识别失败')
        return
      }
      const trimmed = (res.text || '').trim()
      if (!trimmed) {
        setOcrText(null)
        showHud('未识别到文字')
        return
      }
      const canShowDrawer = window.innerWidth >= 220 && window.innerHeight >= 140
      if (canShowDrawer) {
        setOcrText(trimmed)
      }
      showHud(`已提取并复制 ${trimmed.length} 字`)
    } catch {
      showHud('离线 OCR 识别失败')
    } finally {
      ocrBusyRef.current = false
      setOcrBusy(false)
    }
  }, [pinId, showHud])

  const handleCopyOcrText = useCallback(async () => {
    if (!ocrText) return
    const ok = await window.api.copyCaptureText(ocrText)
    showHud(ok ? '已复制识别文字' : '复制失败')
  }, [ocrText, showHud])

  const handleOpenInOcrTool = useCallback(() => {
    if (!pinId) return
    void window.api.openPinInOcr(pinId)
  }, [pinId])

  const handleClose = useCallback(() => {
    if (!pinId) return
    void window.api.closePinWindow(pinId)
  }, [pinId])

  useEffect(() => {
    if (!pinId) return
    return window.api.onPinTriggerOcr?.((targetPinId) => {
      if (targetPinId === pinId) void handleRunOcr()
    })
  }, [handleRunOcr, pinId])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (e.key === 'Escape') {
        e.preventDefault()
        if (ocrText !== null) {
          setOcrText(null)
          return
        }
        handleClose()
      } else if (mod && e.key.toLowerCase() === 'c') {
        const selected = window.getSelection?.()?.toString()
        if (ocrText !== null && selected) return
        e.preventDefault()
        if (ocrText !== null) void handleCopyOcrText()
        else void handleCopy()
      } else if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void handleSave()
      } else if (mod && e.key === '0') {
        e.preventDefault()
        void handleResetZoom()
      } else if (e.key === '=' || e.key === '+') {
        e.preventDefault()
        void handleStepZoom(1.15)
      } else if (e.key === '-') {
        e.preventDefault()
        void handleStepZoom(1 / 1.15)
      } else if (!mod && e.key.toLowerCase() === 'r') {
        e.preventDefault()
        void handleRotate()
      } else if (!mod && e.key.toLowerCase() === 'o') {
        e.preventDefault()
        void handleRunOcr()
      } else if (!mod && e.key.toLowerCase() === 'e') {
        e.preventDefault()
        void handleEditInWorkbench()
      } else if (e.key === ' ') {
        e.preventDefault()
        void handleToggleCollapse()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    handleClose,
    handleCopy,
    handleCopyOcrText,
    handleEditInWorkbench,
    handleResetZoom,
    handleRotate,
    handleRunOcr,
    handleSave,
    handleStepZoom,
    handleToggleCollapse,
    ocrText
  ])

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button === 1) {
        e.preventDefault()
        handleClose()
        return
      }
      if (e.button !== 0 || !pinId) return
      const target = e.target as HTMLElement | null
      if (target?.closest('[data-pin-control="true"]')) return
      e.currentTarget.setPointerCapture(e.pointerId)
      dragRef.current = {
        pointerId: e.pointerId,
        startMouseX: e.screenX,
        startMouseY: e.screenY,
        startWinX: window.screenX,
        startWinY: window.screenY,
        rafId: null,
        pendingX: window.screenX,
        pendingY: window.screenY,
        lastSentX: window.screenX,
        lastSentY: window.screenY
      }
      setDragging(true)
    },
    [handleClose, pinId]
  )

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current
      if (!drag || drag.pointerId !== e.pointerId || !pinId) return
      drag.pendingX = drag.startWinX + (e.screenX - drag.startMouseX)
      drag.pendingY = drag.startWinY + (e.screenY - drag.startMouseY)
      if (drag.rafId === null) {
        drag.rafId = window.requestAnimationFrame(() => {
          const cur = dragRef.current
          if (!cur) return
          cur.rafId = null
          const rx = Math.round(cur.pendingX)
          const ry = Math.round(cur.pendingY)
          if (rx === cur.lastSentX && ry === cur.lastSentY) return
          cur.lastSentX = rx
          cur.lastSentY = ry
          window.api.movePinWindow(pinId, rx, ry)
        })
      }
    },
    [pinId]
  )

  const finishDrag = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    if (drag.rafId !== null) window.cancelAnimationFrame(drag.rafId)
    if (pinId && e.type === 'pointerup') {
      const fx = Math.round(drag.startWinX + (e.screenX - drag.startMouseX))
      const fy = Math.round(drag.startWinY + (e.screenY - drag.startMouseY))
      if (fx !== drag.lastSentX || fy !== drag.lastSentY) {
        window.api.movePinWindow(pinId, fx, fy)
      }
    }
    dragRef.current = null
    setDragging(false)
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // ignore if already released
    }
  }, [pinId])

  const flushWheelQueue = useCallback(async () => {
    if (!pinId || wheelFlushingRef.current) return
    wheelFlushingRef.current = true
    try {
      while (pendingOpacityRef.current !== null || pendingZoomRef.current !== null) {
        if (pendingOpacityRef.current !== null) {
          const targetOpacity = pendingOpacityRef.current
          pendingOpacityRef.current = null
          const updated = await window.api.setPinOpacity(pinId, targetOpacity)
          if (updated) showHud(`透明度 ${Math.round(updated.opacity * 100)}%`)
        }
        if (pendingZoomRef.current !== null) {
          const targetZoom = pendingZoomRef.current
          pendingZoomRef.current = null
          const updated = await window.api.zoomPinWindow(pinId, targetZoom)
          if (updated) showHud(`${Math.round(updated.zoom * 100)}%`)
        }
      }
    } finally {
      wheelFlushingRef.current = false
    }
  }, [pinId, showHud])

  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement | null)?.closest('[data-pin-control="true"]')) return
      const cur = detailRef.current
      if (!pinId || !cur) return
      e.preventDefault()
      if (e.altKey) {
        const delta = e.deltaY < 0 ? 0.08 : -0.08
        const base = pendingOpacityRef.current ?? cur.opacity
        pendingOpacityRef.current = Math.max(0.2, Math.min(1, Math.round((base + delta) * 100) / 100))
        void flushWheelQueue()
        return
      }
      if (cur.collapsed) return
      const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1
      const base = pendingZoomRef.current ?? cur.zoom
      pendingZoomRef.current = Math.max(0.2, Math.min(4, Math.round(base * factor * 100) / 100))
      void flushWheelQueue()
    },
    [flushWheelQueue, pinId]
  )

  const handleDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null
      if (target?.closest('[data-pin-control="true"]')) return
      void handleToggleCollapse()
    },
    [handleToggleCollapse]
  )

  const handleContextMenu = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      e.preventDefault()
      if (!pinId) return
      void window.api.showPinContextMenu(pinId)
    },
    [pinId]
  )

  if (!detail) {
    return <div className="h-full w-full" />
  }

  const isSideways = detail.rotation === 90 || detail.rotation === 270
  const imageStyle: React.CSSProperties = detail.collapsed
    ? {}
    : isSideways
      ? {
          width: '100vh',
          height: '100vw',
          transform: `rotate(${detail.rotation}deg)`
        }
      : {
          width: '100%',
          height: '100%',
          transform: detail.rotation === 180 ? 'rotate(180deg)' : undefined
        }

  return (
    <div
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onWheel={handleWheel}
      onDoubleClick={handleDoubleClick}
      onContextMenu={handleContextMenu}
      className={`group relative flex h-full w-full select-none items-center justify-center overflow-hidden rounded-lg border bg-window ${
        detail.clickThrough
          ? 'border-dashed border-warning/80'
          : 'border-separator-strong/90 hover:border-accent/80'
      } ${dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
    >
      <img
        src={detail.collapsed ? detail.thumbnailDataUrl : detail.dataUrl}
        alt="固定贴图"
        draggable={false}
        onLoad={signalPinReady}
        onError={signalPinReady}
        style={imageStyle}
        className={
          detail.collapsed
            ? 'pointer-events-none h-full w-full object-cover'
            : 'pointer-events-none shrink-0 object-contain'
        }
      />

      {detail.collapsed ? (
        <>
          <button
            type="button"
            data-pin-control="true"
            data-composite-row="true"
            aria-label="关闭贴图"
            title="关闭贴图 (Esc)"
            onClick={handleClose}
            className="absolute right-0.5 top-0.5 z-popover flex h-4 w-4 items-center justify-center rounded-full bg-hud/90 text-hud-text opacity-0 shadow-card transition-opacity hover:bg-danger hover:text-on-danger group-hover:opacity-100 focus-visible:opacity-100"
          >
            <X className="h-2.5 w-2.5" strokeWidth={2} />
          </button>
          <div className="pointer-events-none absolute bottom-1 left-1 flex h-4 w-4 items-center justify-center rounded-full bg-accent text-on-accent shadow-card">
            <Pin className="h-2.5 w-2.5" strokeWidth={2} />
          </div>
        </>
      ) : (
        <>
          {/* Always-visible, unmistakable top-right close button */}
          <button
            type="button"
            data-pin-control="true"
            data-composite-row="true"
            aria-label="关闭贴图"
            title="关闭贴图 (Esc / 中键)"
            onClick={handleClose}
            className="absolute right-1.5 top-1.5 z-popover flex h-6 w-6 items-center justify-center rounded-full bg-hud/75 text-hud-text opacity-75 shadow-card transition-colors hover:bg-danger hover:text-on-danger group-hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" strokeWidth={2} />
          </button>

          {/* Compact bottom-center hover action dock (never collides with close button) */}
          <div className={`pointer-events-none absolute inset-x-1.5 bottom-1.5 z-panel flex justify-center opacity-0 transition-opacity duration-150 ${dragging ? '' : 'group-hover:opacity-100 group-focus-within:opacity-100'}`}>
            <div
              data-pin-control="true"
              className="pointer-events-auto max-w-full overflow-x-auto mv-thin-scroll flex items-center gap-0.5 rounded-lg border border-separator-strong bg-elevated/95 px-1 py-0.5"
            >
              <button
                type="button"
                data-pin-control="true"
                data-composite-row="true"
                onClick={() => void handleResetZoom()}
                title="点击还原 100% 缩放"
                className="mv-keyboard-focus inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-caption font-medium tabular-nums text-primary hover:bg-subtle"
              >
                <span>{Math.round(detail.zoom * 100)}%</span>
                {detail.opacity < 0.99 && (
                  <span className="text-tertiary">· {Math.round(detail.opacity * 100)}%</span>
                )}
              </button>

              <div className="mx-0.5 h-3.5 w-px shrink-0 bg-separator-strong" />

              <IconButton
                size="xs"
                tooltipSide="top"
                label={`复制图片 (${MOD_LABEL}C)`}
                onClick={() => void handleCopy()}
              >
                <Copy strokeWidth={1.75} />
              </IconButton>
              <IconButton
                size="xs"
                tooltipSide="top"
                active={ocrText !== null}
                disabled={ocrBusy}
                label="提取文字并复制 (O)"
                onClick={() => void handleRunOcr()}
              >
                {ocrBusy ? (
                  <Loader2 className="animate-spin" strokeWidth={1.75} />
                ) : (
                  <ScanText strokeWidth={1.75} />
                )}
              </IconButton>
              <IconButton
                size="xs"
                tooltipSide="top"
                label="在工作台标注编辑 (E)"
                onClick={() => void handleEditInWorkbench()}
              >
                <Pencil strokeWidth={1.75} />
              </IconButton>
              {!compactBar && (
                <>
                  <IconButton
                    size="xs"
                    tooltipSide="top"
                    label="插入当前笔记"
                    onClick={() => void handleInsertToNote()}
                  >
                    <FilePlus2 strokeWidth={1.75} />
                  </IconButton>
                  <IconButton
                    size="xs"
                    tooltipSide="top"
                    label="顺时针旋转 90° (R)"
                    onClick={() => void handleRotate()}
                  >
                    <RotateCw strokeWidth={1.75} />
                  </IconButton>
                  <IconButton
                    size="xs"
                    tooltipSide="top"
                    label="切换透明度（或 Alt+滚轮）"
                    onClick={() => void handleCycleOpacity()}
                  >
                    <Eye strokeWidth={1.75} />
                  </IconButton>
                  <IconButton
                    size="xs"
                    tooltipSide="top"
                    active={detail.clickThrough}
                    label={detail.clickThrough ? '取消鼠标穿透' : '开启鼠标穿透'}
                    onClick={() => void handleToggleClickThrough()}
                  >
                    <Ghost strokeWidth={1.75} />
                  </IconButton>
                  <IconButton
                    size="xs"
                    tooltipSide="top"
                    label={`保存为 PNG (${MOD_LABEL}S)`}
                    onClick={() => void handleSave()}
                  >
                    <Download strokeWidth={1.75} />
                  </IconButton>
                </>
              )}
              <IconButton
                size="xs"
                tooltipSide="top"
                label="折叠为缩略图（双击）"
                onClick={() => void handleToggleCollapse()}
              >
                <Minimize2 strokeWidth={1.75} />
              </IconButton>
            </div>
          </div>

          {ocrText !== null && (
            <div
              data-pin-control="true"
              className="absolute inset-x-2 bottom-10 z-popover flex max-h-[55%] flex-col overflow-hidden rounded-lg border border-separator-strong bg-elevated/95 shadow-popover"
            >
              <div className="flex items-center justify-between gap-2 border-b border-separator px-2.5 py-1.5">
                <span className="inline-flex items-center gap-1 text-caption font-medium text-primary">
                  <ScanText className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
                  <span>识别结果（已复制）</span>
                </span>
                <div className="flex items-center gap-1">
                  <Button size="xs" variant="plain" onClick={() => void handleCopyOcrText()}>
                    复制
                  </Button>
                  <Button size="xs" variant="secondary" onClick={handleOpenInOcrTool}>
                    去细调
                  </Button>
                  <IconButton size="xs" label="收起识别结果 (Esc)" onClick={() => setOcrText(null)}>
                    <X strokeWidth={1.75} />
                  </IconButton>
                </div>
              </div>
              <pre className="mv-thin-scroll m-0 max-h-40 overflow-auto whitespace-pre-wrap break-words px-2.5 py-2 text-caption text-primary select-text">
                {ocrText}
              </pre>
            </div>
          )}

          {detail.clickThrough && (
            <div className="pointer-events-none absolute left-1.5 top-1.5 z-panel inline-flex items-center gap-1 rounded-md bg-hud/90 px-2 py-0.5 text-caption font-medium text-hud-text">
              <Ghost className="h-3 w-3" strokeWidth={1.75} />
              <span>穿透中</span>
            </div>
          )}
        </>
      )}

      {hudMessage && (
        <div className="pointer-events-none absolute inset-0 z-toast flex items-center justify-center">
          <div className="rounded-lg bg-hud/90 px-3 py-1 text-footnote font-medium text-hud-text shadow-card">
            {hudMessage}
          </div>
        </div>
      )}
    </div>
  )
}
