import { useEffect, useRef } from 'react'
import { Sheet, type SheetProps } from './Sheet'
import { isConfirmDialogOpen, matchesHotkey } from '../hooks/useHotkeys'
import { hasOpenPortalMenu } from './Menu'
import { shortcut } from '../data/shortcuts'

export function PluginSheet({
  pluginId,
  onPrimary,
  onFind,
  children,
  ...props
}: SheetProps & { pluginId: string; onPrimary?: () => void; onFind?: () => void }) {
  const onPrimaryRef = useRef(onPrimary)
  onPrimaryRef.current = onPrimary
  const onFindRef = useRef(onFind)
  onFindRef.current = onFind
  const open = props.open

  // Listen at window level while this PluginSheet is open so Mod+Enter & Mod+F still work
  // when focus is inside the header switcher, toolbar, or on the Sheet root after Escape.
  useEffect(() => {
    if (!open) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
      if (isConfirmDialogOpen() || hasOpenPortalMenu()) return
      const operation = matchesHotkey(event, shortcut('pluginRun'))
        ? onPrimaryRef.current
        : matchesHotkey(event, shortcut('find'))
          ? onFindRef.current
          : undefined
      if (!operation) return
      event.preventDefault()
      event.stopPropagation()
      operation()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open])

  return (
    <Sheet
      {...props}
      size="workbench"
      maximizable
      closeOnBackdrop={false}
      popoutPluginId={pluginId === 'center' ? '__plugin-center__' : pluginId}
      maximizeStorageKey={`mv:pluginMax:${pluginId}`}
      resizeStorageKey={`mv:sheetSize:plugin:${pluginId}`}
    >
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {children}
      </div>
    </Sheet>
  )
}
