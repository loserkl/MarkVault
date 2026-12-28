import { FeatureBoundary } from '../ui/FeatureBoundary'
// 拖拽和右键共用相对位置操作，筛选结果只确定移动目标。
import { lazy, useCallback, useEffect, useRef, useState, type DragEvent, type HTMLAttributes } from 'react'
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpRight,
  ArrowUpToLine,
  FolderCog,
  Keyboard,
  Minus,
  Pencil,
  Pin,
  PinOff,
  Power,
  Tag,
  Trash2,
  X,
  XCircle
} from 'lucide-react'
import type {
  InstalledPluginRecord,
  PluginBatchAction,
  PluginBatchActionResult,
  PluginCustomCategory,
  PluginMove,
  PluginRepeatShortcutBehavior
} from '@shared/types'
import { MenuItem, MenuSection, MenuSeparator, PortalMenu } from '../ui'
import { isScrollingActive } from '../utils/spotlight'

export interface PluginCardActions {
  onMovePlugin: (move: PluginMove) => Promise<boolean>
  onTogglePinned: (id: string, pinned: boolean) => Promise<void>
  onToggleEnabled: (id: string, enabled: boolean) => Promise<void>
  onSetRepeatShortcutBehavior?: (id: string, behavior: PluginRepeatShortcutBehavior) => Promise<void>
  onSetPluginCustomCategories?: (id: string, categoryIds: string[]) => Promise<void>
  onUninstallPlugin?: (id: string) => Promise<void>
  onBatchPluginAction?: (
    pluginIds: string[],
    action: PluginBatchAction
  ) => Promise<PluginBatchActionResult | null>
}

interface CardMenu {
  id: string
  anchor: HTMLElement
  point?: { x: number; y: number }
}

interface DropTarget {
  id: string
  position: PluginMove['position']
  edge: 'left' | 'right' | 'top' | 'bottom'
}

export const PLUGIN_DRAG_TYPE = 'application/x-markvault-plugin'
const DRAG_TYPE = PLUGIN_DRAG_TYPE
const PluginShortcutDialog = lazy(() => import('./PluginShortcutDialog'))
const PluginRenameDialog = lazy(() => import('./PluginRenameDialog'))

export function usePluginPrewarm(active: boolean) {
  const timer = useRef<number | undefined>(undefined)
  const cancelPrewarm = useCallback(() => {
    window.clearTimeout(timer.current)
    timer.current = undefined
  }, [])
  useEffect(() => cancelPrewarm, [active, cancelPrewarm])
  const schedulePrewarm = (id: string) => {
    cancelPrewarm()
    if (!active || isScrollingActive()) return
    timer.current = window.setTimeout(() => {
      timer.current = undefined
      if (!isScrollingActive()) window.api.prewarmPluginWindow(id)
    }, 80)
  }
  const prewarmNow = (id: string) => {
    cancelPrewarm()
    if (!active) return
    window.api.prewarmPluginWindow(id)
  }
  return { schedulePrewarm, prewarmNow, cancelPrewarm }
}

function dropTargetAtPointer(id: string, event: DragEvent<HTMLElement>): DropTarget {
  const card = event.currentTarget
  const rect = card.getBoundingClientRect()
  const singleColumn = card.offsetWidth >= (card.parentElement?.clientWidth ?? 0) - 1
  if (singleColumn) {
    const after = event.clientY >= rect.top + rect.height / 2
    return { id, position: after ? 'after' : 'before', edge: after ? 'bottom' : 'top' }
  }
  const after = event.clientX >= rect.left + rect.width / 2
  return { id, position: after ? 'after' : 'before', edge: after ? 'right' : 'left' }
}

export function usePluginCardInteractions<T extends HTMLElement>({
  plugins, active, canDrag, onOpenPlugin, onMovePlugin, onTogglePinned, onToggleEnabled,
  onSetRepeatShortcutBehavior, onSetPluginCustomCategories, onUninstallPlugin,
  customCategories, onManageCategories,
  runningWebToolIds, onDestroyWebTool
}: PluginCardActions & {
  plugins: readonly InstalledPluginRecord[]
  active: boolean
  canDrag: boolean
  onOpenPlugin: (id: string) => void
  customCategories?: readonly PluginCustomCategory[]
  onManageCategories?: (pluginId?: string) => void
  runningWebToolIds?: ReadonlySet<string>
  onDestroyWebTool?: (id: string, name: string) => void | Promise<void>
}) {
  const [context, setContext] = useState<CardMenu | null>(null)
  const [shortcutPluginId, setShortcutPluginId] = useState<string | null>(null)
  const [renamePluginId, setRenamePluginId] = useState<string | null>(null)
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null)
  const dragSource = useRef<string | null>(null)
  const { schedulePrewarm, prewarmNow, cancelPrewarm } = usePluginPrewarm(active)

  const closeMenu = () => setContext(null)
  const clearDrag = () => {
    dragSource.current = null
    setDraggedId(null)
    setDropTarget(null)
  }
  useEffect(() => {
    if (active) return
    setContext(null)
    setShortcutPluginId(null)
    setRenamePluginId(null)
    dragSource.current = null
    setDraggedId(null)
    setDropTarget(null)
  }, [active])

  function cardProps(id: string): HTMLAttributes<T> & {
    'data-plugin-id': string
    'data-plugin-dragging'?: boolean
    'data-plugin-drop-edge'?: DropTarget['edge']
  } {
    return {
      'data-plugin-id': id,
      'data-plugin-dragging': draggedId === id || undefined,
      'data-plugin-drop-edge': dropTarget?.id === id ? dropTarget.edge : undefined,
      draggable: active && canDrag,
      'aria-haspopup': 'menu',
      'aria-expanded': active && context?.id === id,
      onPointerEnter(event) {
        if (event.pointerType === 'mouse' && !dragSource.current) schedulePrewarm(id)
      },
      onPointerDown(event) {
        if (event.button === 0 && !dragSource.current) prewarmNow(id)
      },
      onPointerLeave: cancelPrewarm,
      onContextMenu(event) {
        if (!active || dragSource.current) return
        event.preventDefault()
        event.stopPropagation()
        cancelPrewarm()
        setContext({ id, anchor: event.currentTarget, point: { x: event.clientX, y: event.clientY } })
      },
      onKeyDown(event) {
        if (!active || (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10'))) return
        event.preventDefault()
        event.stopPropagation()
        const anchor = event.target instanceof HTMLElement ? event.target : event.currentTarget
        setContext({ id, anchor })
      },
      onDragStart(event) {
        cancelPrewarm()
        const pressedControl = document.elementFromPoint(event.clientX, event.clientY)?.closest('button, input, a')
        if (!active || !canDrag || (pressedControl && pressedControl !== event.currentTarget && event.currentTarget.contains(pressedControl))) {
          event.preventDefault()
          return
        }
        event.dataTransfer.setData(DRAG_TYPE, id)
        event.dataTransfer.effectAllowed = 'move'
        dragSource.current = id
        setDraggedId(id)
        closeMenu()
      },
      onDragOver(event) {
        if (!active || !dragSource.current || dragSource.current === id) return
        event.preventDefault()
        event.stopPropagation()
        event.dataTransfer.dropEffect = 'move'
        const target = dropTargetAtPointer(id, event)
        setDropTarget((previous) => previous?.id === id && previous.edge === target.edge ? previous : target)
      },
      onDragLeave(event) {
        if (!dragSource.current || event.currentTarget.contains(event.relatedTarget as Node | null)) return
        setDropTarget((previous) => previous?.id === id ? null : previous)
      },
      onDrop(event) {
        const source = dragSource.current
        if (!active || !source || event.dataTransfer.getData(DRAG_TYPE) !== source) return
        event.preventDefault()
        event.stopPropagation()
        const { position } = dropTargetAtPointer(id, event)
        const from = plugins.findIndex(({ manifest }) => manifest.id === source)
        const target = plugins.findIndex(({ manifest }) => manifest.id === id)
        const insertion = target + (position === 'after' ? 1 : 0) - (from < target ? 1 : 0)
        clearDrag()
        if (from >= 0 && target >= 0 && from !== target && from !== insertion) {
          void onMovePlugin({ id: source, targetId: id, position })
        }
      },
      onDragEnd: clearDrag
    }
  }

  const index = active && context ? plugins.findIndex(({ manifest }) => manifest.id === context.id) : -1
  const plugin = plugins[index]
  const shortcutPlugin = active && shortcutPluginId
    ? plugins.find(({ manifest, enabled }) => enabled && manifest.id === shortcutPluginId)
    : undefined
  const renamePlugin = active && renamePluginId
    ? plugins.find(
        ({ builtin, manifest }) =>
          !builtin && manifest.kind === 'web-tool' && !manifest.aiAppGenerated && manifest.id === renamePluginId
      )
    : undefined
  const canRenamePlugin = Boolean(
    plugin && !plugin.builtin && plugin.manifest.kind === 'web-tool' && !plugin.manifest.aiAppGenerated
  )
  const after = index + 1 < plugins.length
  const select = (action: () => void) => () => {
    context?.anchor.focus({ preventScroll: true })
    action()
  }
  const moveTo = (targetIndex: number, position: PluginMove['position']) => select(() => {
    const target = plugins[targetIndex]
    if (plugin && target) void onMovePlugin({ id: plugin.manifest.id, targetId: target.manifest.id, position })
  })

  const repeatBehavior: PluginRepeatShortcutBehavior =
    plugin?.repeatShortcutBehavior === 'minimize' ? 'minimize' : 'close'
  const showRepeatBehaviorControls = Boolean(
    plugin && plugin.manifest.id !== 'builtin.screenshot-pin' && onSetRepeatShortcutBehavior
  )
  const quickCustomCategories = (customCategories ?? []).slice(0, 6)
  const showCustomCategoryMenu = Boolean(
    plugin && (onManageCategories || (quickCustomCategories.length > 0 && onSetPluginCustomCategories))
  )

  const togglePluginCustomCategory = (targetPlugin: InstalledPluginRecord, categoryId: string) => {
    if (!onSetPluginCustomCategories) return
    const current = new Set(targetPlugin.customCategories ?? [])
    if (current.has(categoryId)) current.delete(categoryId)
    else current.add(categoryId)
    void onSetPluginCustomCategories(targetPlugin.manifest.id, [...current])
  }

  const menu = <>
    <PortalMenu open={Boolean(plugin)} anchorEl={context?.anchor} point={context?.point} onClose={closeMenu}>
      {plugin && <>
        <MenuSection title={plugin.manifest.name} />
        <MenuItem icon={<ArrowUpRight size={14} />} label="打开插件" disabled={!plugin.enabled}
          onSelect={select(() => onOpenPlugin(plugin.manifest.id))} />
        {canRenamePlugin && (
          <MenuItem icon={<Pencil size={14} />} label="修改名称…"
            onSelect={select(() => setRenamePluginId(plugin.manifest.id))} />
        )}
        <MenuItem icon={<Keyboard size={14} />} label="设置快捷键" disabled={!plugin.enabled}
          onSelect={select(() => setShortcutPluginId(plugin.manifest.id))} />
        <MenuItem icon={plugin.pinned ? <PinOff size={14} /> : <Pin size={14} />}
          label={plugin.pinned ? '取消固定' : '固定到快捷区'} disabled={!plugin.enabled}
          onSelect={select(() => void onTogglePinned(plugin.manifest.id, !plugin.pinned))} />
        {showRepeatBehaviorControls && (
          <>
            <MenuSeparator />
            <MenuSection title="二次按快捷键" />
            <MenuItem
              icon={<X size={14} />}
              label="关闭插件"
              checked={repeatBehavior !== 'minimize'}
              disabled={!plugin.enabled}
              onSelect={select(() => void onSetRepeatShortcutBehavior?.(plugin.manifest.id, 'close'))}
            />
            <MenuItem
              icon={<Minus size={14} />}
              label="最小化窗口"
              checked={repeatBehavior === 'minimize'}
              disabled={!plugin.enabled}
              onSelect={select(() => void onSetRepeatShortcutBehavior?.(plugin.manifest.id, 'minimize'))}
            />
          </>
        )}
        {showCustomCategoryMenu && (
          <>
            <MenuSeparator />
            <MenuSection title="自定义分类" />
            {quickCustomCategories.map((cat) => {
              const inCat = Boolean(plugin.customCategories?.includes(cat.id))
              return (
                <MenuItem
                  key={cat.id}
                  icon={<Tag size={14} />}
                  label={cat.name}
                  checked={inCat}
                  disabled={!plugin.enabled || !onSetPluginCustomCategories}
                  onSelect={select(() => togglePluginCustomCategory(plugin, cat.id))}
                />
              )
            })}
            {onManageCategories && (
              <MenuItem
                icon={<FolderCog size={14} />}
                label={quickCustomCategories.length > 0 ? '管理分类…' : '新建并加入分类…'}
                onSelect={select(() => onManageCategories(plugin.manifest.id))}
              />
            )}
          </>
        )}
        <MenuSeparator />
        <MenuItem icon={<ArrowUp size={14} />} label="前移一位" disabled={index === 0}
          onSelect={moveTo(index - 1, 'before')} />
        <MenuItem icon={<ArrowDown size={14} />} label="后移一位" disabled={!after}
          onSelect={moveTo(index + 1, 'after')} />
        <MenuItem icon={<ArrowUpToLine size={14} />} label="移到首位" disabled={index === 0}
          onSelect={moveTo(0, 'before')} />
        <MenuItem icon={<ArrowDownToLine size={14} />} label="移到末尾" disabled={!after}
          onSelect={moveTo(plugins.length - 1, 'after')} />
        <MenuSeparator />
        {plugin.manifest.kind === 'web-tool' && runningWebToolIds?.has(plugin.manifest.id) && (
          <MenuItem
            danger
            icon={<XCircle size={14} />}
            label="彻底关闭网页（释放内存）"
            onSelect={select(() => {
              if (onDestroyWebTool) {
                void onDestroyWebTool(plugin.manifest.id, plugin.manifest.name)
              } else {
                void window.api?.destroyWebTool?.(plugin.manifest.id)
              }
            })}
          />
        )}
        <MenuItem icon={<Power size={14} />} label={plugin.enabled ? '停用插件' : '启用插件'}
          onSelect={select(() => void onToggleEnabled(plugin.manifest.id, !plugin.enabled))} />
        {!plugin.builtin && onUninstallPlugin && (
          <MenuItem
            danger
            icon={<Trash2 size={14} />}
            label="卸载插件"
            onSelect={select(() => void onUninstallPlugin(plugin.manifest.id))}
          />
        )}
      </>}
    </PortalMenu>
    {shortcutPlugin && (
      <FeatureBoundary>
        <PluginShortcutDialog key={shortcutPlugin.manifest.id} plugin={shortcutPlugin.manifest}
          onClose={() => setShortcutPluginId(null)} />
      </FeatureBoundary>
    )}
    {renamePlugin && (
      <FeatureBoundary>
        <PluginRenameDialog key={renamePlugin.manifest.id} plugin={renamePlugin.manifest}
          onClose={() => setRenamePluginId(null)} />
      </FeatureBoundary>
    )}
  </>

  return { cardProps, closeMenu, menu }
}
