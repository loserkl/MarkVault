import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight } from 'lucide-react'
import type { PageGuideContent, PageGuideTarget } from '../data/pageGuides'
import { positionPageGuide, type GuidePosition, type GuideRect } from '../utils/pageGuideLayout'
import { markPageGuideSeen } from '../utils/pageGuideSeen'
import { Button } from './Button'
import './PageGuideTour.css'

export interface PageGuideStepAction {
  label: string
  icon?: ReactNode
  variant?: 'secondary' | 'plain' | 'danger'
  disabled?: boolean
  loading?: boolean
  closeOnClick?: boolean
  onClick: () => void
}

interface TourLayout {
  target: GuideRect | null
  position: GuidePosition
}

function findTarget(surface: HTMLElement, selectors?: PageGuideTarget): HTMLElement | undefined {
  if (!selectors) return undefined
  for (const selector of typeof selectors === 'string' ? [selectors] : selectors) {
    const visible = Array.from(surface.querySelectorAll<HTMLElement>(selector)).find((element) =>
      element.getClientRects().length && !element.closest('[inert]') && getComputedStyle(element).visibility === 'visible'
    )
    if (visible) return visible
  }
  return undefined
}

function targetOutline(element: HTMLElement | undefined, width: number, height: number): GuideRect | null {
  if (!element) return null
  const rect = element.getBoundingClientRect()
  let left = rect.left
  let top = rect.top
  let right = rect.right
  let bottom = rect.bottom

  for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(parent)
    if (overflowX === 'visible' && overflowY === 'visible') continue
    const bounds = parent.getBoundingClientRect()
    if (overflowX !== 'visible') {
      left = Math.max(left, bounds.left)
      right = Math.min(right, bounds.right)
    }
    if (overflowY !== 'visible') {
      top = Math.max(top, bounds.top)
      bottom = Math.min(bottom, bounds.bottom)
    }
  }

  if (right <= Math.max(0, left) || bottom <= Math.max(0, top) || left >= width || top >= height) return null
  const inset = 5
  left = Math.max(1, Math.floor(left - inset))
  top = Math.max(1, Math.floor(top - inset))
  right = Math.min(width - 1, Math.ceil(right + inset))
  bottom = Math.min(height - 1, Math.ceil(bottom + inset))
  return right > left && bottom > top ? { left, top, width: right - left, height: bottom - top } : null
}

export function PageGuideTour({ guide, stepActions, anchor, id, onClose }: {
  guide: PageGuideContent
  stepActions?: Readonly<Partial<Record<number, readonly PageGuideStepAction[]>>>
  anchor: HTMLElement
  id: string
  onClose: () => void
}) {
  const [step, setStep] = useState(0)
  const [layout, setLayout] = useState<TourLayout | null>(null)
  const titleId = useId()
  const descriptionId = useId()
  const cardRef = useRef<HTMLElement>(null)
  const nextRef = useRef<HTMLButtonElement>(null)
  const hasMeasured = useRef(false)
  const scrollPositions = useRef(new Map<HTMLElement, { left: number; top: number }>())
  const [title, instruction, selector] = guide.items[step]
  const currentActions = stepActions?.[step]
  const lastStep = step === guide.items.length - 1
  const presented = layout !== null

  useLayoutEffect(() => {
    const surface = anchor.closest<HTMLElement>('[data-page-guide-surface]') ?? document.getElementById('root')
    const card = cardRef.current
    if (!surface || !card) return
    let target: HTMLElement | undefined
    let frame = 0
    const waitForTargetUntil = performance.now() + 270
    const update = () => {
      frame = 0
      const nextTarget = findTarget(surface, selector)
      if (target !== nextTarget) {
        if (target) resize.unobserve(target)
        target = nextTarget
        if (target) {
          for (let parent = target.parentElement; parent; parent = parent.parentElement) {
            if (scrollPositions.current.has(parent)) continue
            if (parent.scrollHeight > parent.clientHeight || parent.scrollWidth > parent.clientWidth) {
              scrollPositions.current.set(parent, { left: parent.scrollLeft, top: parent.scrollTop })
            }
          }
          target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
          resize.observe(target)
        }
      }
      const viewport = { width: window.innerWidth, height: window.innerHeight }
      const outline = targetOutline(target, viewport.width, viewport.height)
      if (!outline && selector && !hasMeasured.current && performance.now() < waitForTargetUntil) {
        // A drawer or sheet can still be moving into view when its guide first mounts.
        schedule()
        return
      }
      const position = positionPageGuide(outline, { width: card.offsetWidth, height: card.offsetHeight }, viewport)
      hasMeasured.current = true
      setLayout({ target: outline, position })
    }
    const schedule = () => { if (frame === 0) frame = requestAnimationFrame(update) }
    const resize = new ResizeObserver(schedule)
    const mutations = new MutationObserver(schedule)
    resize.observe(card)
    resize.observe(surface)
    mutations.observe(surface, { childList: true, subtree: true })
    surface.addEventListener('animationend', schedule)
    surface.addEventListener('transitionend', schedule)
    window.addEventListener('scroll', schedule, true)
    window.addEventListener('resize', schedule)
    update()
    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      mutations.disconnect()
      surface.removeEventListener('animationend', schedule)
      surface.removeEventListener('transitionend', schedule)
      window.removeEventListener('scroll', schedule, true)
      window.removeEventListener('resize', schedule)
    }
  }, [anchor, selector, step])

  useEffect(() => {
    const initialScroll = scrollPositions.current
    return () => {
      for (const [element, position] of initialScroll) {
        if (element.isConnected) element.scrollTo({ ...position, behavior: 'instant' })
      }
      initialScroll.clear()
    }
  }, [])

  useLayoutEffect(() => {
    if (!presented) return
    const previousFocus = document.activeElement
    if (cardRef.current) cardRef.current.dataset.suppressAutoFocusRing = 'true'
    nextRef.current?.focus({ preventScroll: true })
    const seenFrame = requestAnimationFrame(() => markPageGuideSeen(guide.id))

    const handleKey = (event: KeyboardEvent) => {
      if (
        cardRef.current?.dataset.suppressAutoFocusRing === 'true' &&
        (event.key === 'Tab' || event.key.startsWith('Arrow'))
      ) {
        delete cardRef.current.dataset.suppressAutoFocusRing
      }
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault()
        event.stopImmediatePropagation()
        onClose()
      } else if (event.key === 'ArrowLeft' && !event.isComposing) {
        event.preventDefault()
        event.stopImmediatePropagation()
        setStep((value) => Math.max(0, value - 1))
      } else if (event.key === 'ArrowRight' && !event.isComposing) {
        event.preventDefault()
        event.stopImmediatePropagation()
        setStep((value) => Math.min(guide.items.length - 1, value + 1))
      } else if (event.key === 'Tab') {
        const buttons = cardRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
        if (!buttons?.length) return
        event.stopImmediatePropagation()
        event.preventDefault()
        const current = Array.from(buttons).findIndex((button) => button === document.activeElement)
        const index = current < 0 ? 0 : (current + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length
        buttons[index]?.focus({ preventScroll: true })
      }
    }
    window.addEventListener('keydown', handleKey, true)
    return () => {
      cancelAnimationFrame(seenFrame)
      window.removeEventListener('keydown', handleKey, true)
      if (document.activeElement === document.body || cardRef.current?.contains(document.activeElement)) {
        const restore = previousFocus instanceof HTMLElement && previousFocus !== document.body && previousFocus.isConnected
          ? previousFocus : anchor
        restore.focus({ preventScroll: true })
      }
    }
  }, [anchor, guide.id, guide.items.length, onClose, presented])

  const position = layout?.position
  const arrowIsVertical = position?.side === 'above' || position?.side === 'below'

  return createPortal(
    <div className="mv-page-guide-layer titlebar-no-drag" data-page-guide={guide.id}
      data-guide-step={step + 1} data-guide-has-target={Boolean(layout?.target)}
      style={presented ? undefined : { visibility: 'hidden' }}
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
      onContextMenu={(event) => {
        event.preventDefault()
        event.stopPropagation()
      }}
      onKeyDown={(event) => event.stopPropagation()}>
      {layout?.target ? <div className="mv-page-guide-spotlight" style={layout.target} aria-hidden="true" /> : (
        <div className="mv-page-guide-backdrop" aria-hidden="true" />
      )}
      <section ref={cardRef} id={id} role="dialog" aria-modal={presented || undefined} aria-labelledby={titleId} aria-describedby={descriptionId}
        className="mv-page-guide-card" style={position ? { left: position.left, top: position.top } : { visibility: 'hidden' }}>
        {position?.side && (
          <span className="mv-page-guide-arrow" data-side={position.side} aria-hidden="true"
            style={arrowIsVertical ? { left: position.arrowOffset } : { top: position.arrowOffset }} />
        )}
        <div className="mv-page-guide-card-content">
          <div className="flex min-w-0 items-center justify-between gap-3 text-caption text-secondary">
            <span className="truncate font-medium">{guide.title}</span>
            <div className="flex shrink-0 items-center gap-2">
              {guide.items.length > 1 && (
                <div className="mv-page-guide-dots" role="tablist" aria-label="指引步骤">
                  {guide.items.map(([itemTitle], idx) => (
                    <button
                      key={idx}
                      type="button"
                      role="tab"
                      aria-selected={idx === step}
                      aria-label={`第 ${idx + 1} 步：${itemTitle}`}
                      title={itemTitle}
                      className="mv-page-guide-dot mv-keyboard-focus"
                      onClick={() => setStep(idx)}
                    />
                  ))}
                </div>
              )}
              <span className="shrink-0 tabular-nums" aria-label={`第 ${step + 1} 步，共 ${guide.items.length} 步`}>
                {step + 1} / {guide.items.length}
              </span>
            </div>
          </div>
          <div className="mt-2.5" aria-live="polite">
            <h2 id={titleId} className="text-headline font-semibold leading-tight text-primary">{title}</h2>
            <p id={descriptionId} className="mt-1.5 break-words text-body leading-relaxed text-secondary">{instruction}</p>
            {currentActions && currentActions.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                {currentActions.map((action, idx) => (
                  <Button
                    key={idx}
                    size="xs"
                    variant={action.variant ?? 'secondary'}
                    icon={action.icon}
                    disabled={action.disabled}
                    loading={action.loading}
                    onClick={() => {
                      if (action.closeOnClick !== false) onClose()
                      action.onClick()
                    }}
                  >
                    {action.label}
                  </Button>
                ))}
              </div>
            )}
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-1.5">
            <Button variant="plain" size="sm" onClick={onClose}>跳过</Button>
            <div className="ml-auto flex items-center gap-1.5">
              {step > 0 && <Button variant="plain" size="sm" onClick={() => {
                setStep((value) => Math.max(0, value - 1))
                nextRef.current?.focus({ preventScroll: true })
              }}>上一步</Button>}
              <Button ref={nextRef} variant="primary" size="sm" className="mv-page-guide-next" onClick={lastStep ? onClose : () => setStep((value) => Math.min(guide.items.length - 1, value + 1))}>
                {lastStep ? '完成' : '下一步'}
                {!lastStep && <ChevronRight size={14} strokeWidth={1.75} aria-hidden="true" />}
              </Button>
            </div>
          </div>
        </div>
      </section>
    </div>, document.body
  )
}
