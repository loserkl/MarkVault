import { useEffect, useRef } from 'react'
import { shortcut, type ShortcutId } from '../data/shortcuts'
import { hasOpenPortalMenu } from '../ui/Menu'
import { isPageGuideTourOpen } from '../ui/PageGuide'
import { isModalOpen } from '../ui/Sheet'
import { matchesHotkey } from '../utils/hotkeyMatch'

export { matchesHotkey }

export type Hotkey = {
  id: ShortcutId
  scope: 'global' | 'editor' | 'list' | 'tabs' | 'modal' | 'plugin'
  allowInOverlay?: boolean
  when?: () => boolean
  run: () => void
}

export function isHotkeyRecordingActive(): boolean {
  return !!document.querySelector('[data-hotkey-recording="true"]')
}

export function isConfirmDialogOpen(): boolean {
  return !!document.querySelector('[role="alertdialog"][aria-modal="true"]:not([inert])')
}

export function isWorkspaceOverlayOpen(): boolean {
  return (
    isModalOpen() ||
    hasOpenPortalMenu() ||
    !!document.querySelector(
      '[aria-modal="true"]:not([inert]), .mv-slash-menu, .mv-wiki-menu, .mv-link-popover, .mv-find-bar, .cm-search'
    )
  )
}

export function useHotkeys(bindings: Hotkey[], enabled = true) {
  const current = useRef(bindings)
  current.current = bindings
  useEffect(() => {
    if (!enabled) return

    const dispatch = (event: KeyboardEvent, capturePhase: boolean) => {
      if (event.defaultPrevented) return
      const hasCommandModifier = event.metaKey || event.ctrlKey || event.altKey
      // High-priority capture phase handles all command-modifier hotkeys BEFORE editors/inputs can swallow them;
      // bubble phase handles plain single-key shortcuts (Space/Enter/Escape/P/S/Backspace) after inputs/menus.
      if (capturePhase !== hasCommandModifier) return
      if (!hasCommandModifier) {
        if (event.isComposing || event.keyCode === 229) return
        // Fast-skip normal character typing inside editable targets BEFORE any DOM queries!
        const k = event.key
        if (
          k !== 'Escape' &&
          k !== 'Enter' &&
          k !== ' ' &&
          k !== 'Backspace' &&
          k !== 'F10' &&
          k !== 'p' &&
          k !== 'P' &&
          k !== 's' &&
          k !== 'S'
        ) {
          return
        }
        if (k !== 'Escape') {
          const target = event.target as HTMLElement | null
          if (
            target &&
            (target.tagName === 'INPUT' ||
              target.tagName === 'TEXTAREA' ||
              target.tagName === 'SELECT' ||
              target.isContentEditable)
          ) {
            return
          }
        }
      }
      if (isHotkeyRecordingActive() || isPageGuideTourOpen()) return
      const overlay = isWorkspaceOverlayOpen()
      const binding = current.current.find(
        (item) =>
          (overlay
            ? item.scope === 'modal' || item.scope === 'plugin' || Boolean(item.allowInOverlay)
            : item.scope !== 'modal' && item.scope !== 'plugin') &&
          (!item.when || item.when()) &&
          matchesHotkey(event, shortcut(item.id))
      )
      if (!binding) return
      event.preventDefault()
      if (capturePhase) {
        event.stopPropagation()
      }
      binding.run()
    }

    const onCaptureKey = (event: KeyboardEvent) => dispatch(event, true)
    const onBubbleKey = (event: KeyboardEvent) => dispatch(event, false)

    window.addEventListener('keydown', onCaptureKey, true)
    window.addEventListener('keydown', onBubbleKey, false)
    return () => {
      window.removeEventListener('keydown', onCaptureKey, true)
      window.removeEventListener('keydown', onBubbleKey, false)
    }
  }, [enabled])
}
