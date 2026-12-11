import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { CircleHelp } from 'lucide-react'
import type { PageGuideContent } from '../data/pageGuides'
import { hasSeenPageGuide, markPageGuideSeen } from '../utils/pageGuideSeen'
import { Button } from './Button'
import { IconButton } from './IconButton'
import { Popover } from './Menu'

// A workspace can contain an editor, a list and an inspector at the same time.
// Present their first-visit guides in order without stacking popovers.
interface GuideRequest {
  token: symbol
  id: string
  scope: string | null
}

export const PageGuideScopeContext = createContext<string | null>(null)
const guideScopes: string[] = []
let currentGuide: GuideRequest | null = null
const pendingGuides = new Map<symbol, GuideRequest>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function getCurrentGuide() {
  return currentGuide?.token ?? null
}

function setCurrentGuide(next: GuideRequest | null) {
  if (currentGuide?.token === next?.token) return
  currentGuide = next
  listeners.forEach((listener) => listener())
}

function activeScope() {
  return guideScopes.at(-1) ?? null
}

function nextGuide(): GuideRequest | null {
  for (const [token, request] of pendingGuides) {
    if (hasSeenPageGuide(request.id)) pendingGuides.delete(token)
    else if (request.scope === activeScope()) {
      pendingGuides.delete(token)
      return request
    }
  }
  return null
}

function syncScope() {
  if (currentGuide && currentGuide.scope === activeScope()) return
  if (currentGuide && !hasSeenPageGuide(currentGuide.id)) pendingGuides.set(currentGuide.token, currentGuide)
  setCurrentGuide(nextGuide())
}

// A guide belongs to the topmost open sheet. Background pages resume only after it closes.
export function pushPageGuideScope(scope: string) {
  guideScopes.push(scope)
  syncScope()
}

export function popPageGuideScope(scope: string) {
  const index = guideScopes.lastIndexOf(scope)
  if (index !== -1) guideScopes.splice(index, 1)
  syncScope()
}

function requestGuide(request: GuideRequest, manual = false) {
  if (request.scope === activeScope() && (manual || !currentGuide)) {
    pendingGuides.delete(request.token)
    setCurrentGuide(request)
  } else if (currentGuide?.token !== request.token) {
    pendingGuides.set(request.token, request)
  }
}

function releaseGuide(token: symbol) {
  pendingGuides.delete(token)
  if (currentGuide?.token === token) setCurrentGuide(nextGuide())
}

export function PageGuide({ guide, active = true, scope }: { guide: PageGuideContent; active?: boolean; scope?: string | null }) {
  const sheetScope = useContext(PageGuideScopeContext)
  return active ? <ActivePageGuide key={guide.id} guide={guide} scope={scope === undefined ? sheetScope : scope} /> : null
}

function ActivePageGuide({ guide, scope }: { guide: PageGuideContent; scope: string | null }) {
  const [token] = useState(() => Symbol(guide.id))
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null)
  const [manual, setManual] = useState(false)
  const contentId = useId()
  const open = useSyncExternalStore(subscribe, getCurrentGuide) === token && Boolean(anchor)

  useLayoutEffect(() => {
    if (!hasSeenPageGuide(guide.id)) requestGuide({ token, id: guide.id, scope })
    return () => releaseGuide(token)
  }, [guide.id, scope, token])

  useEffect(() => {
    if (!open) return
    let frame = 0
    const splash = document.getElementById('mv-boot-splash')
    const markAfterPaint = () => { frame = requestAnimationFrame(() => markPageGuideSeen(guide.id)) }
    const parent = splash?.parentElement
    if (!parent) {
      markAfterPaint()
      return () => cancelAnimationFrame(frame)
    }
    const observer = new MutationObserver(() => {
      if (splash.isConnected) return
      observer.disconnect()
      markAfterPaint()
    })
    observer.observe(parent, { childList: true })
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [guide.id, open])

  const close = useCallback(() => {
    markPageGuideSeen(guide.id)
    setManual(false)
    releaseGuide(token)
  }, [guide.id, token])

  const label = `${guide.title} 操作指引`
  return (
    <>
      <IconButton
        ref={setAnchor}
        size="sm"
        nativeTooltip
        label={label}
        aria-expanded={open}
        aria-controls={open ? contentId : undefined}
        aria-haspopup="dialog"
        className="titlebar-no-drag"
        onClick={() => {
          if (open) close()
          else {
            setManual(true)
            requestGuide({ token, id: guide.id, scope }, true)
          }
        }}
      >
        <CircleHelp size={16} strokeWidth={1.75} />
      </IconButton>
      {open && (
        <Popover label={label} open anchorEl={anchor} align="right"
          nonModal focusOnOpen={manual} widthClass="w-[min(360px,calc(100vw-16px))]" onClose={close}>
          <div id={contentId} data-page-guide={guide.id} className="p-3 text-body leading-relaxed">
            <div className="flex items-center gap-2 text-primary">
              <CircleHelp size={18} strokeWidth={1.75} className="shrink-0 text-accent" />
              <h2 className="text-headline font-semibold">{guide.title} · 操作指引</h2>
            </div>
            <dl className="mt-3 space-y-3">
              {guide.items.map(([feature, instruction]) => (
                <div key={feature} className="space-y-0.5">
                  <dt className="font-medium text-primary">{feature}</dt>
                  <dd className="text-footnote text-secondary">{instruction}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-4 flex items-center justify-between gap-2 border-t border-separator pt-3">
              <span className="text-caption text-tertiary">随时点击 ? 查看</span>
              <Button variant="primary" size="sm" onClick={() => {
                anchor?.focus({ preventScroll: true })
                close()
              }}>知道了</Button>
            </div>
          </div>
        </Popover>
      )}
    </>
  )
}
