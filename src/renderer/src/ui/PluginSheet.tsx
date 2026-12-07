import React from 'react'
import { Sheet, type SheetProps } from './Sheet'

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
      maximizeStorageKey={`mv:pluginMax:${pluginId}`}
    >
      <div
        className="flex-1 min-h-0 flex flex-col overflow-hidden"
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || !(event.metaKey || event.ctrlKey)) return
          const operation =
            event.key === 'Enter' ? onPrimary : event.key.toLowerCase() === 'f' ? onFind : undefined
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
