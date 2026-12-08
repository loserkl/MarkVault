import React from 'react'
import { Sheet, type SheetProps } from './Sheet'
import { matchesHotkey } from '../hooks/useHotkeys'
import { shortcut } from '../data/shortcuts'

export function PluginSheet({
  pluginId,
  onPrimary,
  onFind,
  children,
  ...props
}: SheetProps & { pluginId: string; onPrimary?: () => void; onFind?: () => void }) {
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
      <div
        className="flex-1 min-h-0 flex flex-col overflow-hidden"
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          const operation = matchesHotkey(event.nativeEvent, shortcut('pluginRun')) ? onPrimary : matchesHotkey(event.nativeEvent, shortcut('find')) ? onFind : undefined
          if (operation && !event.defaultPrevented) {
            event.preventDefault()
            event.stopPropagation()
            operation()
          }
        }}
      >
        {children}
      </div>
    </Sheet>
  )
}
