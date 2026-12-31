/**
 * 360 风格轻量桌面悬浮球：支持自由拖动、贴边半隐藏、焦点进度环、到期红点与右键菜单。
 * 不使用 -webkit-app-region: drag，以保证单击/双击/右键在 macOS 与 Windows 上均可靠响应。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import owlOrbUrl from '../../assets/owl-orb.png'
import {
  ORB_DEFAULT_SIZE,
  clampOrbOpacity,
  clampOrbSize,
  type FloatingOrbStatus
} from '@shared/floatingOrb'

const DRAG_THRESHOLD_PX = 6
const DRAG_FAST_THRESHOLD_PX = 10
const DRAG_CONFIRM_MS = 16
const CLICK_BOUNCE_GUARD_MS = 75
const DOUBLE_CLICK_WINDOW_MS = 260

function formatCountdown(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds))
  const m = String(Math.floor(clamped / 60)).padStart(2, '0')
  const s = String(clamped % 60).padStart(2, '0')
  return `${m}:${s}`
}

export function FloatingOrbWindow() {
  const [status, setStatus] = useState<FloatingOrbStatus | null>(null)
  const [hovered, setHovered] = useState(false)
  const [dragging, setDragging] = useState(false)

  const pointerDownRef = useRef<{
    id: number
    startX: number
    startY: number
    moved: boolean
    dragExceedAt: number
  } | null>(null)
  const blurClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastClickAtRef = useRef(0)
  const lastTriggerAtRef = useRef(0)

  const clearBlurFallbackTimer = useCallback(() => {
    if (blurClearTimerRef.current) {
      clearTimeout(blurClearTimerRef.current)
      blurClearTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    let active = true
    window.api
      .getOrbStatus()
      .then((snap) => {
        if (active) setStatus(snap)
      })
      .catch(() => undefined)
    const unsub = window.api.onOrbStatusChanged((next) => {
      if (active) setStatus(next)
    })
    return () => {
      active = false
      unsub()
    }
  }, [])

  const progressRatio = useMemo(() => {
    if (!status?.focusActive || status.focusTotalSeconds <= 0) return 0
    return Math.max(0, Math.min(1, status.focusRemainingSeconds / status.focusTotalSeconds))
  }, [status?.focusActive, status?.focusRemainingSeconds, status?.focusTotalSeconds])

  const tooltip = useMemo(() => {
    if (!status) return 'MarkVault 悬浮球'
    const parts: string[] = ['MarkVault']
    if (status.focusActive) {
      const stateText = status.focusPaused
        ? '已暂停'
        : status.focusKind === 'break'
          ? '休息中'
          : '专注中'
      parts.push(`${stateText} ${formatCountdown(status.focusRemainingSeconds)}`)
    } else if (status.dueCount > 0) {
      parts.push(`${status.dueCount} 项提醒已到期`)
    } else if (status.pendingCount > 0) {
      parts.push(`${status.pendingCount} 项待办`)
    } else if (!status.hasVault) {
      parts.push('尚未打开仓库')
    } else {
      parts.push('待命')
    }
    return `${parts.join(' · ')}\n单击展开快捷面板 · 双击打开主窗口 · 右键更多操作`
  }, [status])

  const triggerOrbClick = useCallback(() => {
    const now = performance.now()
    // Suppress Windows touch/pen/mouse compatibility double-pointer bursts (< 75ms) without blocking real double-clicks (100-260ms).
    if (lastTriggerAtRef.current > 0 && now - lastTriggerAtRef.current < CLICK_BOUNCE_GUARD_MS) {
      return
    }
    lastTriggerAtRef.current = now
    if (lastClickAtRef.current > 0 && now - lastClickAtRef.current <= DOUBLE_CLICK_WINDOW_MS) {
      lastClickAtRef.current = 0
      void window.api.orbDoubleClick()
      return
    }
    // Open launcher immediately (0ms wait) instead of stalling 160ms on every single click.
    lastClickAtRef.current = now
    void window.api.orbPrimaryClick()
  }, [])

  const finishPointerGesture = useCallback(
    (pointerId: number | null, allowClick: boolean) => {
      clearBlurFallbackTimer()
      const state = pointerDownRef.current
      if (!state) return
      if (pointerId !== null && state.id !== pointerId) return
      pointerDownRef.current = null
      if (state.moved) {
        setDragging(false)
        void window.api.orbDragEnd()
      } else if (allowClick) {
        triggerOrbClick()
      }
    },
    [clearBlurFallbackTimer, triggerOrbClick]
  )

  const preserveUnmovedClickBriefly = useCallback(
    (pointerId: number | null) => {
      const state = pointerDownRef.current
      if (!state) return
      if (pointerId !== null && state.id !== pointerId) return
      if (state.moved) {
        finishPointerGesture(pointerId, false)
        return
      }
      // Keep unmoved click alive briefly across OS window handoff / pointercancel so fallback mouseup still delivers it.
      clearBlurFallbackTimer()
      blurClearTimerRef.current = setTimeout(() => {
        blurClearTimerRef.current = null
        if (pointerDownRef.current && !pointerDownRef.current.moved) {
          pointerDownRef.current = null
        }
      }, 400)
    },
    [clearBlurFallbackTimer, finishPointerGesture]
  )

  useEffect(() => {
    const onWindowPointerMove = (event: PointerEvent) => {
      const state = pointerDownRef.current
      if (!state || state.id !== event.pointerId) return
      if ((event.buttons & 1) === 0) {
        finishPointerGesture(event.pointerId, false)
        return
      }
      if (state.moved) return
      const dist = Math.hypot(event.screenX - state.startX, event.screenY - state.startY)
      const now = performance.now()
      if (dist < DRAG_THRESHOLD_PX) {
        state.dragExceedAt = 0
        return
      }
      if (state.dragExceedAt === 0) {
        state.dragExceedAt = now
      }
      // Require 16ms sustained movement (>= 6px) or >= 10px fast drag so click micro-jitter is
      // absorbed while real dragging engages immediately before the cursor leaves the orb.
      if (dist >= DRAG_FAST_THRESHOLD_PX || now - state.dragExceedAt >= DRAG_CONFIRM_MS) {
        state.moved = true
        lastClickAtRef.current = 0
        setDragging(true)
        void window.api.orbDragStart()
      }
    }
    const onWindowPointerUp = (event: PointerEvent) => {
      if (event.button !== 0) return
      finishPointerGesture(event.pointerId, true)
    }
    const onWindowPointerCancel = (event: PointerEvent) => {
      preserveUnmovedClickBriefly(event.pointerId)
    }
    const onWindowMouseUp = (event: MouseEvent) => {
      // Fallback if pointerup was dropped during an OS window focus/hide handoff while primary button released.
      if (event.button !== 0) return
      finishPointerGesture(null, true)
    }
    const onWindowBlur = () => {
      preserveUnmovedClickBriefly(null)
    }
    window.addEventListener('pointermove', onWindowPointerMove)
    window.addEventListener('pointerup', onWindowPointerUp)
    window.addEventListener('pointercancel', onWindowPointerCancel)
    window.addEventListener('mouseup', onWindowMouseUp)
    window.addEventListener('blur', onWindowBlur)
    return () => {
      clearBlurFallbackTimer()
      window.removeEventListener('pointermove', onWindowPointerMove)
      window.removeEventListener('pointerup', onWindowPointerUp)
      window.removeEventListener('pointercancel', onWindowPointerCancel)
      window.removeEventListener('mouseup', onWindowMouseUp)
      window.removeEventListener('blur', onWindowBlur)
    }
  }, [clearBlurFallbackTimer, finishPointerGesture, preserveUnmovedClickBriefly])

  const handlePointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    // Ignore overlapping compatibility pointer (e.g. Windows touch + emulated mouse pointerId) while a gesture is active.
    if (pointerDownRef.current && pointerDownRef.current.id !== event.pointerId) return
    clearBlurFallbackTimer()
    void window.api.orbPointerDown?.()
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // macOS non-key panels can throw if capture is unavailable; window listeners still finish drag
    }
    pointerDownRef.current = {
      id: event.pointerId,
      startX: event.screenX,
      startY: event.screenY,
      moved: false,
      dragExceedAt: 0
    }
  }, [])

  const handlePointerUp = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return
      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId)
        }
      } catch {
        // ignore capture release error
      }
      // Dispatch directly from pointerup (never wait for brittle synthetic DOM click on Windows).
      finishPointerGesture(event.pointerId, true)
    },
    [finishPointerGesture]
  )

  const handlePointerCancel = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId)
        }
      } catch {
        // ignore capture release error
      }
      preserveUnmovedClickBriefly(event.pointerId)
    },
    [preserveUnmovedClickBriefly]
  )

  const handleContextMenu = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    event.preventDefault()
    lastClickAtRef.current = 0
    void window.api.orbContextMenu()
  }, [])

  const coreSize = clampOrbSize(status?.size ?? ORB_DEFAULT_SIZE)
  const ringSvgSize = coreSize + 8
  const ringCenter = ringSvgSize / 2
  const ringRadius = ringSvgSize / 2 - 2
  const ringCircumference = 2 * Math.PI * ringRadius
  const badgeMinW = coreSize <= 34 ? 15 : 17

  const dueCount = status?.dueCount ?? 0
  const badgeText = dueCount > 99 ? '99+' : String(dueCount)
  const menuOpen = Boolean(status?.menuOpen)
  const tucked = Boolean(status?.tucked) && !hovered && !dragging && !menuOpen
  const dockEdge = status?.dockEdge ?? 'none'
  const baseOpacity = clampOrbOpacity(status?.opacity)
  const effectiveOpacity =
    dragging || hovered || menuOpen
      ? Math.min(1, Number((baseOpacity + 0.18).toFixed(2)))
      : tucked
        ? Math.max(0.18, Number((baseOpacity * 0.85).toFixed(2)))
        : baseOpacity
  const ringStrokeClass = status?.focusPaused
    ? 'stroke-warning'
    : status?.focusKind === 'break'
      ? 'stroke-success'
      : 'stroke-accent'

  return (
    <div
      className="h-full w-full flex items-center justify-center bg-transparent select-none overflow-hidden"
      onMouseEnter={(event) => {
        if ((event.buttons & 1) === 0 && pointerDownRef.current && !pointerDownRef.current.moved) {
          clearBlurFallbackTimer()
          pointerDownRef.current = null
        }
        setHovered(true)
        void window.api.orbHoverChange(true)
      }}
      onMouseLeave={(event) => {
        if ((event.buttons & 1) === 1 && pointerDownRef.current && !pointerDownRef.current.moved) {
          const dist = Math.hypot(
            event.screenX - pointerDownRef.current.startX,
            event.screenY - pointerDownRef.current.startY
          )
          if (dist >= DRAG_THRESHOLD_PX) {
            pointerDownRef.current.moved = true
            lastClickAtRef.current = 0
            setDragging(true)
            void window.api.orbDragStart()
            return
          }
        }
        setHovered(false)
        lastClickAtRef.current = 0
        void window.api.orbHoverChange(false)
      }}
    >
      <div
        role="button"
        tabIndex={0}
        aria-label="MarkVault 桌面悬浮球"
        title={tooltip}
        onMouseDown={(event) => {
          if (event.button === 0) event.preventDefault()
        }}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onContextMenu={handleContextMenu}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            void window.api.orbPrimaryClick()
          }
        }}
        className={`mv-floating-orb relative flex items-center justify-center rounded-full cursor-pointer outline-none transition-[transform,opacity,box-shadow,border-color] duration-100 ${
          dragging
            ? 'scale-95 cursor-grabbing'
            : hovered || menuOpen
              ? 'scale-[1.03] active:scale-[0.98]'
              : 'active:scale-[0.98]'
        }`}
        style={{ width: coreSize, height: coreSize, opacity: effectiveOpacity }}
      >
        {/* Invisible expanded circular hit halo inside the 12px transparent window padding */}
        <span aria-hidden="true" className="absolute -inset-2 rounded-full" />

        {/* Focus countdown ring */}
        {status?.focusActive && (
          <svg
            aria-hidden="true"
            width={ringSvgSize}
            height={ringSvgSize}
            viewBox={`0 0 ${ringSvgSize} ${ringSvgSize}`}
            className="pointer-events-none absolute -inset-1 -rotate-90"
          >
            <circle
              cx={ringCenter}
              cy={ringCenter}
              r={ringRadius}
              fill="none"
              strokeWidth="2.5"
              className="stroke-separator/70"
            />
            <circle
              cx={ringCenter}
              cy={ringCenter}
              r={ringRadius}
              fill="none"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeDasharray={ringCircumference}
              strokeDashoffset={ringCircumference * (1 - progressRatio)}
              className={ringStrokeClass}
            />
          </svg>
        )}

        {/* Core circular icon */}
        <div className="mv-floating-orb-core h-full w-full rounded-full overflow-hidden border border-separator-strong/90 bg-elevated flex items-center justify-center pointer-events-none">
          <img
            src={owlOrbUrl}
            alt="MarkVault"
            draggable={false}
            className="h-full w-full object-cover scale-125 pointer-events-none"
          />
        </div>

        {/* Subtle tuck chevron hint when peeking from screen edge */}
        {tucked && dockEdge === 'left' && (
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute right-0.5 flex items-center justify-center rounded-full bg-elevated/95 border border-separator text-secondary ${
              coreSize <= 34 ? 'w-2.5 h-2.5' : 'w-3 h-3'
            }`}
          >
            <ChevronRight className={coreSize <= 34 ? 'w-2 h-2' : 'w-2.5 h-2.5'} strokeWidth={2} />
          </span>
        )}
        {tucked && dockEdge === 'right' && (
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute left-0.5 flex items-center justify-center rounded-full bg-elevated/95 border border-separator text-secondary ${
              coreSize <= 34 ? 'w-2.5 h-2.5' : 'w-3 h-3'
            }`}
          >
            <ChevronLeft className={coreSize <= 34 ? 'w-2 h-2' : 'w-2.5 h-2.5'} strokeWidth={2} />
          </span>
        )}

        {/* Due reminder badge */}
        {dueCount > 0 && !tucked && (
          <span
            aria-label={`${dueCount} 项提醒已到期`}
            style={{ minWidth: badgeMinW, height: badgeMinW }}
            className="pointer-events-none absolute -top-1 -right-1 px-1 rounded-full bg-danger text-on-danger text-micro font-semibold leading-none flex items-center justify-center tabular-nums border border-elevated shadow-xs"
          >
            {badgeText}
          </span>
        )}
      </div>
    </div>
  )
}

export default FloatingOrbWindow
