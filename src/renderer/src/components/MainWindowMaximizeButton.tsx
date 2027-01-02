// 主窗口最大化与还原切换按钮，多顶栏共享单份窗口状态订阅。
import { useEffect, useState } from 'react'
import { Maximize2, Minimize2 } from 'lucide-react'
import { IconButton } from '../ui'

let sharedMaximized = false
let sharedHydrated = false
let unsubscribeIpc: (() => void) | null = null
const listeners = new Set<(maximized: boolean) => void>()

function emitMaximized(next: boolean): void {
  if (sharedMaximized === next) return
  sharedMaximized = next
  listeners.forEach((listener) => listener(next))
}

function subscribeMaximized(listener: (maximized: boolean) => void): () => void {
  listeners.add(listener)
  if (!unsubscribeIpc && window.api?.onMainWindowMaximizedChanged) {
    unsubscribeIpc = window.api.onMainWindowMaximizedChanged((next) => {
      sharedHydrated = true
      emitMaximized(Boolean(next))
    })
  }
  if (!sharedHydrated && window.api?.getMainWindowMaximized) {
    void window.api.getMainWindowMaximized().then((next) => {
      sharedHydrated = true
      emitMaximized(Boolean(next))
    }).catch(() => undefined)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && unsubscribeIpc) {
      unsubscribeIpc()
      unsubscribeIpc = null
    }
  }
}

export function MainWindowMaximizeButton() {
  const [maximized, setMaximized] = useState(sharedMaximized)

  useEffect(() => {
    setMaximized(sharedMaximized)
    return subscribeMaximized(setMaximized)
  }, [])

  const handleToggle = async () => {
    if (!window.api?.toggleMainWindowMaximize) return
    try {
      const next = await window.api.toggleMainWindowMaximize()
      sharedHydrated = true
      emitMaximized(Boolean(next))
    } catch {
      // ignore window IPC failure during teardown
    }
  }

  return (
    <span className="mv-window-max-group titlebar-no-drag">
      <IconButton
        size="xs"
        tooltipSide="bottom"
        label={maximized ? '还原窗口大小' : '最大化窗口'}
        className="mv-window-max-btn"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => void handleToggle()}
      >
        {maximized ? (
          <Minimize2 className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
        ) : (
          <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
        )}
      </IconButton>
    </span>
  )
}
