import { useEffect, useRef } from 'react'
import { Sheet, type SheetProps } from './Sheet'
import { isConfirmDialogOpen, isHotkeyRecordingActive, matchesHotkey } from '../hooks/useHotkeys'
import { hasOpenPortalMenu } from './Menu'
import { isPageGuideTourOpen } from './PageGuide'
import { shortcut } from '../data/shortcuts'
import { getPluginPageGuide } from '../data/pageGuides'

const PLUGIN_CATEGORY_MAP: Record<string, 'developer' | 'data' | 'text' | 'format'> = {
  'builtin.sql-escape': 'data',
  'builtin.sql-workbench': 'data',
  'builtin.data-converter': 'data',
  'builtin.data-compare': 'data',
  'builtin.folder-search': 'data',
  'builtin.disk-analyzer': 'data',
  'builtin.json-extract': 'developer',
  'builtin.table-paste': 'data',
  'builtin.list-reconcile': 'data',
  'builtin.amount-tax': 'data',
  'builtin.log-analyzer': 'developer',
  'builtin.text-studio': 'text',
  'builtin.document-diff': 'text',
  'builtin.rich-paste': 'text',
  'builtin.text-redact': 'text',
  'builtin.scratch-note': 'text',
  'builtin.text-count': 'text',
  'builtin.link-extract': 'text',
  'builtin.task-filter': 'text',
  'builtin.pomodoro-focus': 'text',
  'builtin.chinese-typography': 'text',
  'builtin.clipboard-history': 'text',
  'builtin.screenshot-pin': 'format',
  'builtin.screenshot-pin:manager': 'format',
  'builtin.ocr-tool': 'text',
  'builtin.qr-tool': 'format',
  'builtin.keep-awake': 'format',
  'builtin.life-progress': 'format',
  'builtin.text-card': 'text',
  'builtin.screenshot-beautifier': 'format',
  'builtin.smart-ledger': 'data',
  'builtin.universal-box': 'data',
  'builtin.sticky-notes': 'text',
  'builtin.file-shelf': 'format',
  'builtin.screen-ruler': 'format',
  'builtin.window-manager': 'format',
  'builtin.wifi-password': 'format',
  'builtin.diagram-tool': 'format',
  'builtin.color-studio': 'format',
  'builtin.calc-converter': 'data',
  'builtin.image-studio': 'format',
  'builtin.image-stitch': 'format'
}

export function PluginSheet({
  pluginId,
  iconCategory,
  onPrimary,
  onFind,
  children,
  ...props
}: SheetProps & { pluginId: string; onPrimary?: () => void; onFind?: () => void }) {
  const resolvedCategory = iconCategory ?? PLUGIN_CATEGORY_MAP[pluginId] ?? 'developer'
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
      if (
        isConfirmDialogOpen() ||
        hasOpenPortalMenu() ||
        isPageGuideTourOpen() ||
        isHotkeyRecordingActive()
      ) {
        return
      }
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
      pageGuide={props.pageGuide ?? getPluginPageGuide(pluginId, props.title ?? '插件工具')}
      iconCategory={resolvedCategory}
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
