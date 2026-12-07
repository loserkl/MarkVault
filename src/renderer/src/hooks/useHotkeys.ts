import { useEffect, useRef } from 'react'
import { shortcut, type ShortcutId } from '../data/shortcuts'
import { hasOpenPortalMenu } from '../ui/Menu'
import { isModalOpen } from '../ui/Sheet'

export type Hotkey = {
  id: ShortcutId
  scope: 'global' | 'editor' | 'list' | 'tabs' | 'modal' | 'plugin'
  allowInOverlay?: boolean
  when?: () => boolean
  run: () => void
}
const keyNames: Record<string, string> = {
  Space: ' ',
  '↑': 'ArrowUp',
  '↓': 'ArrowDown',
  '[': 'BracketLeft',
  ']': 'BracketRight',
  '\\': 'Backslash',
  '/': 'Slash'
}

export function matchesHotkey(event: KeyboardEvent, keys: string): boolean {
  const parts = keys.split('+')
  const name = parts.at(-1)!
  const mod = parts.includes('Mod')
  const ctrl = parts.includes('Ctrl')
  if (
    (mod ? !(event.metaKey || event.ctrlKey) : event.metaKey || event.ctrlKey !== ctrl) ||
    event.altKey !== parts.includes('Alt') ||
    event.shiftKey !== parts.includes('Shift')
  )
    return false
  const normal = keyNames[name] ?? name
  return (
    event.key.toLowerCase() === normal.toLowerCase() ||
    event.code === normal ||
    (/^[0-9]$/.test(name) && event.code === `Digit${name}`) ||
    (/^[A-Z]$/.test(name) && event.code === `Key${name}`)
  )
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
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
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
      binding.run()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled])
}
