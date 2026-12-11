import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { CircleHelp } from 'lucide-react'
import type { PageGuideContent } from '../data/pageGuides'
import { hasSeenPageGuide, markPageGuideSeen } from '../utils/pageGuideSeen'
import { IconButton } from './IconButton'
import { PageGuideTour } from './PageGuideTour'

// A workspace can contain an editor, a list and an inspector at the same time.
// Present their first-visit guides in order without stacking tours.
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

export function isPageGuideTourOpen(): boolean {
  return currentGuide !== null && Boolean(document.querySelector('[data-page-guide] [aria-modal="true"]'))
}

export function isPageGuidePreparing(): boolean {
  return currentGuide !== null && !isPageGuideTourOpen()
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
  const [ready, setReady] = useState(() => {
    const splash = document.getElementById('mv-boot-splash')
    return !splash || splash.dataset.contentReady === 'true'
  })
  const contentId = useId()
  const requested = useSyncExternalStore(subscribe, getCurrentGuide) === token
  const open = requested && ready && anchor !== null

  useLayoutEffect(() => {
    if (!hasSeenPageGuide(guide.id)) requestGuide({ token, id: guide.id, scope })
    return () => releaseGuide(token)
  }, [guide.id, scope, token])

  useEffect(() => {
    if (!requested || ready) return
    const splash = document.getElementById('mv-boot-splash')
    const parent = splash?.parentElement
    if (!splash || !parent || splash.dataset.contentReady === 'true') {
      setReady(true)
      return
    }
    const observer = new MutationObserver(() => {
      if (splash.isConnected && splash.dataset.contentReady !== 'true') return
      observer.disconnect()
      setReady(true)
    })
    observer.observe(splash, { attributes: true, attributeFilter: ['data-content-ready'] })
    observer.observe(parent, { childList: true })
    return () => observer.disconnect()
  }, [requested, ready])

  const close = useCallback(() => {
    markPageGuideSeen(guide.id)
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
          else requestGuide({ token, id: guide.id, scope }, true)
        }}
      >
        <CircleHelp size={16} strokeWidth={1.75} />
      </IconButton>
      {open && anchor && <PageGuideTour guide={guide} anchor={anchor} id={contentId} onClose={close} />}
    </>
  )
}
