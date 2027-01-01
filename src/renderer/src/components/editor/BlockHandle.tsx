import { memo, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Editor } from '@tiptap/core'
import { Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Selection, TextSelection } from '@tiptap/pm/state'
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  BellPlus,
  CheckSquare,
  Copy,
  GripVertical,
  Plus,
  Trash2
} from 'lucide-react'
import { formatShortcut, IconButton, MenuItem, MenuSection, MenuSeparator, PortalMenu, useToast } from '../../ui'
import { moveSibling } from '../../utils/blockOrder'
import { computeBlockHandlePlacement } from '../../utils/blockHandleLayout'
import { getMountedEditorView } from './blockKeymap'
import { copyTextToClipboard } from '../../utils/clipboardWrite'
import { serializeProseMirrorSelectionToMarkdown } from './markdownBridge'
import { commitFocusedNodeViewDraft } from './nodeViewDraft'
import {
  countTaskListStats,
  createClearCompletedTasksTransaction,
  createSortCompletedTasksTransaction,
  findEnclosingTaskList,
  sanitizeReminderPrefillTitle
} from './taskListActions'

interface BlockTarget {
  pos: number
  node: ProseMirrorNode
  element: HTMLElement
}

const dragType = 'application/x-markvault-editor-block'

function findBlockElement(root: HTMLElement, target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof HTMLElement)) return null
  if (!root.contains(target) || target === root) return null
  const listItem = target.closest('li')
  if (listItem && root.contains(listItem)) return listItem
  let element: HTMLElement = target
  while (element.parentElement && element.parentElement !== root) element = element.parentElement
  return element.parentElement === root ? element : null
}

function targetAt(editor: Editor, target: EventTarget | null): BlockTarget | null {
  const view = getMountedEditorView(editor)
  if (!view) return null
  const root = view.dom
  const element = findBlockElement(root, target)
  if (!element) return null
  if (element.tagName === 'LI') {
    try {
      const $pos = editor.state.doc.resolve(view.posAtDOM(element, 0))
      for (let depth = $pos.depth; depth > 0; depth--) {
        const node = $pos.node(depth)
        if (node.type.name === 'listItem' || node.type.name === 'taskItem') {
          return { pos: $pos.before(depth), node, element }
        }
      }
    } catch { return null }
  }
  try {
    const rawPos = view.posAtDOM(element, 0)
    const $pos = editor.state.doc.resolve(rawPos)
    const pos = $pos.depth >= 1 ? $pos.before(1) : rawPos
    const node = editor.state.doc.nodeAt(pos)
    return node ? { pos, node, element } : null
  } catch {
    return null
  }
}

interface HostRectCache {
  left: number
  top: number
  bottom: number
  scrollHost: Element | null
}

function resolveLeftMarkerReserve(blockEl: HTMLElement): number {
  const tag = blockEl.tagName
  const parent = blockEl.parentElement
  const root = blockEl.closest('.mv-rich-prosemirror') as HTMLElement | null
  const zoomRaw = root ? parseFloat(window.getComputedStyle(root).zoom || '1') : 1
  const zoom = Number.isFinite(zoomRaw) && zoomRaw > 0 ? zoomRaw : 1

  if (/^H[1-6]$/.test(tag) && parent === root) {
    const narrow = (root?.closest('.mv-document')?.clientWidth ?? 999) <= 640
    return Math.round((narrow ? 17 : 24) * zoom)
  }
  if (tag === 'LI' && parent && parent.getAttribute('data-type') !== 'taskList') {
    return Math.round(18 * zoom)
  }
  return 0
}

function applyHandleTransform(
  handleEl: HTMLDivElement | null,
  blockEl: HTMLElement | null,
  hostRect: HostRectCache | null
): boolean {
  if (!handleEl) return false
  if (!blockEl || !blockEl.isConnected) {
    handleEl.style.opacity = '0'
    handleEl.style.pointerEvents = 'none'
    return false
  }
  const rect = blockEl.getBoundingClientRect()
  const placement = computeBlockHandlePlacement({
    blockLeft: rect.left,
    blockTop: rect.top,
    blockBottom: rect.bottom,
    blockHeight: rect.height,
    hostLeft: hostRect ? hostRect.left : 0,
    hostTop: hostRect ? hostRect.top : 50,
    hostBottom: hostRect ? hostRect.bottom : window.innerHeight,
    leftMarkerReserve: resolveLeftMarkerReserve(blockEl)
  })
  if (!placement.visible) {
    handleEl.style.opacity = '0'
    handleEl.style.pointerEvents = 'none'
    return false
  }
  handleEl.dataset.compact = placement.compact ? 'true' : 'false'
  handleEl.style.transform = `translate3d(${placement.left}px, ${placement.top}px, 0)`
  handleEl.style.opacity = '1'
  handleEl.style.pointerEvents = 'auto'
  return true
}

export const BlockHandle = memo(function BlockHandle({
  editor,
  editable,
  disabled,
  onCreateReminderFromText
}: {
  editor: Editor | null
  editable: boolean
  disabled: boolean
  onCreateReminderFromText?: (text: string) => void
}) {
  const [menu, setMenu] = useState<{ block: BlockTarget; anchor: HTMLButtonElement } | null>(null)
  const [indicator, setIndicator] = useState<{ left: number; top: number; width: number } | null>(null)
  const drag = useRef<BlockTarget | null>(null)
  const hoverElRef = useRef<HTMLElement | null>(null)
  const handleRef = useRef<HTMLDivElement | null>(null)
  const hostRectRef = useRef<HostRectCache | null>(null)
  const hideTimer = useRef<number>(0)
  const moveRaf = useRef<number | null>(null)
  const typingUntil = useRef(0)
  const scrollingUntil = useRef(0)
  const lastPointerRef = useRef<{ x: number; y: number }>({ x: -1, y: -1 })
  const disabledRef = useRef(disabled)
  disabledRef.current = disabled
  const menuRef = useRef(menu)
  menuRef.current = menu
  const toast = useToast()

  const hideHandle = () => {
    hoverElRef.current = null
    applyHandleTransform(handleRef.current, null, hostRectRef.current)
  }

  useEffect(() => {
    if (!editable) {
      setMenu(null)
      hideHandle()
      return
    }
    if (disabled && !menuRef.current) {
      hideHandle()
    }
  }, [disabled, editable])

  const isCurrent = (block: BlockTarget) => editor && !editor.isDestroyed &&
    editor.state.doc.nodeAt(block.pos)?.eq(block.node)

  const move = (source: BlockTarget, dest: BlockTarget, after: boolean) => {
    const view = getMountedEditorView(editor)
    if (!editor || !view || !isCurrent(source) || !isCurrent(dest) || source.pos === dest.pos) return
    const { state } = editor
    const $source = state.doc.resolve(source.pos)
    const $dest = state.doc.resolve(dest.pos)
    if ($source.parent !== $dest.parent) return
    const parent = $source.parent
    const from = $source.index()
    const to = $dest.index()
    const nodes: ProseMirrorNode[] = []
    parent.forEach((node) => nodes.push(node))
    const ordered = moveSibling(nodes, from, to, after)
    if (ordered.every((node, index) => node === nodes[index])) return
    if (!parent.type.validContent(Fragment.fromArray(ordered))) return
    const start = $source.start()
    const tr = state.tr.replaceWith(start, start + parent.content.size, Fragment.fromArray(ordered))
    const offset = ordered.slice(0, ordered.indexOf(source.node)).reduce((total, node) => total + node.nodeSize, 0)
    view.dispatch(tr.setSelection(Selection.near(tr.doc.resolve(Math.min(tr.doc.content.size, start + offset + 1)))).scrollIntoView())
    view.focus()
    hideHandle()
  }

  useEffect(() => {
    if (!editable || !editor || editor.isDestroyed) return
    const view = getMountedEditorView(editor)
    if (!view) return
    const root = view.dom
    const scrollHost = root.closest('.mv-rich-scroll')
    let hostResizeRaf: number | null = null
    const syncHostRect = () => {
      if (!scrollHost) {
        hostRectRef.current = null
        return
      }
      const r = scrollHost.getBoundingClientRect()
      hostRectRef.current = { left: r.left, top: r.top, bottom: r.bottom, scrollHost }
      if (hoverElRef.current && !menuRef.current && !drag.current) {
        applyHandleTransform(handleRef.current, hoverElRef.current, hostRectRef.current)
      }
    }
    const scheduleSyncHostRect = () => {
      if (hostResizeRaf !== null) {
        return
      }
      hostResizeRaf = window.requestAnimationFrame(() => {
        hostResizeRaf = null
        syncHostRect()
      })
    }
    syncHostRect()
    const hostObserver = scrollHost ? new ResizeObserver(scheduleSyncHostRect) : null
    if (scrollHost && hostObserver) {
      hostObserver.observe(scrollHost)
    }
    window.addEventListener('resize', scheduleSyncHostRect, { passive: true })

    const clear = () => {
      drag.current = null
      setIndicator(null)
    }
    let pendingTarget: EventTarget | null = null
    const mouseMove = (event: MouseEvent) => {
      const now = performance.now()
      if (now < scrollingUntil.current) {
        return
      }
      if (
        event.clientX === lastPointerRef.current.x &&
        event.clientY === lastPointerRef.current.y
      ) {
        return
      }
      lastPointerRef.current = { x: event.clientX, y: event.clientY }
      if (hideTimer.current) {
        window.clearTimeout(hideTimer.current)
        hideTimer.current = 0
      }
      if (
        disabledRef.current ||
        now < typingUntil.current ||
        event.buttons !== 0 ||
        menuRef.current ||
        drag.current
      ) {
        return
      }
      // Keep current list item handle stable while pointer crosses spacing between sibling <li> elements
      if (hoverElRef.current?.tagName === 'LI' && event.target === hoverElRef.current.parentElement) {
        return
      }
      // Fast pure-DOM block check before scheduling rAF — zero ProseMirror posAtDOM/resolve on mousemove!
      const blockEl = findBlockElement(root, event.target)
      // Keep handle visible across inter-block margin gaps; mouseleave's 160ms timer hides it cleanly
      if (!blockEl || blockEl === hoverElRef.current) {
        return
      }
      pendingTarget = blockEl
      if (moveRaf.current !== null) {
        return
      }
      moveRaf.current = window.requestAnimationFrame(() => {
        moveRaf.current = null
        const rafNow = performance.now()
        if (
          disabledRef.current ||
          rafNow < typingUntil.current ||
          rafNow < scrollingUntil.current ||
          menuRef.current ||
          drag.current
        ) {
          return
        }
        const nextEl = pendingTarget as HTMLElement | null
        if (nextEl === hoverElRef.current) {
          return
        }
        hoverElRef.current = nextEl
        applyHandleTransform(handleRef.current, nextEl, hostRectRef.current)
      })
    }
    const mouseLeave = () => {
      hideTimer.current = window.setTimeout(() => {
        hideTimer.current = 0
        if (!handleRef.current?.matches(':hover') && !menuRef.current && !drag.current) {
          hideHandle()
        }
      }, 220)
    }
    const keyDown = () => {
      typingUntil.current = performance.now() + 800
      if (hoverElRef.current) {
        hideHandle()
      }
    }
    const mouseDown = () => {
      if (hoverElRef.current && !menuRef.current && !drag.current) {
        hideHandle()
      }
    }
    const dragOver = (event: DragEvent) => {
      if (!drag.current || !event.dataTransfer?.types.includes(dragType)) {
        return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
      const dest = targetAt(editor, event.target)
      if (!dest || !isCurrent(drag.current)) {
        return
      }
      if (editor.state.doc.resolve(dest.pos).parent !== editor.state.doc.resolve(drag.current.pos).parent) {
        setIndicator(null)
        event.dataTransfer.dropEffect = 'none'
        return
      }
      const rect = dest.element.getBoundingClientRect()
      setIndicator({ left: rect.left, width: rect.width, top: event.clientY >= rect.top + rect.height / 2 ? rect.bottom : rect.top })
      event.dataTransfer.dropEffect = 'move'
    }
    const drop = (event: DragEvent) => {
      const source = drag.current
      if (!source || !event.dataTransfer?.types.includes(dragType)) {
        return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
      const dest = targetAt(editor, event.target)
      clear()
      if (!dest) {
        return
      }
      const rect = dest.element.getBoundingClientRect()
      commitFocusedNodeViewDraft()
      move(source, dest, event.clientY >= rect.top + rect.height / 2)
    }
    root.addEventListener('mousemove', mouseMove, { passive: true })
    root.addEventListener('mouseleave', mouseLeave, { passive: true })
    root.addEventListener('mousedown', mouseDown, { passive: true })
    root.addEventListener('keydown', keyDown, { passive: true })
    root.addEventListener('dragover', dragOver, true)
    root.addEventListener('drop', drop, true)
    window.addEventListener('dragend', clear)
    const onScroll = () => {
      scrollingUntil.current = performance.now() + 180
      if (moveRaf.current !== null) {
        window.cancelAnimationFrame(moveRaf.current)
        moveRaf.current = null
      }
      if (!menuRef.current && !drag.current && hoverElRef.current) {
        hideHandle()
      }
    }
    scrollHost?.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.clearTimeout(hideTimer.current)
      if (hostResizeRaf !== null) {
        window.cancelAnimationFrame(hostResizeRaf)
        hostResizeRaf = null
      }
      if (moveRaf.current !== null) {
        window.cancelAnimationFrame(moveRaf.current)
        moveRaf.current = null
      }
      hostObserver?.disconnect()
      window.removeEventListener('resize', scheduleSyncHostRect)
      root.removeEventListener('mousemove', mouseMove)
      root.removeEventListener('mouseleave', mouseLeave)
      root.removeEventListener('mousedown', mouseDown)
      root.removeEventListener('keydown', keyDown)
      root.removeEventListener('dragover', dragOver, true)
      root.removeEventListener('drop', drop, true)
      window.removeEventListener('dragend', clear)
      scrollHost?.removeEventListener('scroll', onScroll)
    }
  }, [editor, editable])

  if (!editable || !editor || editor.isDestroyed) return null

  const resolveActiveBlock = (): BlockTarget | null => {
    if (menu?.block) return menu.block
    return hoverElRef.current ? targetAt(editor, hoverElRef.current) : null
  }

  const insertAfter = () => {
    const block = resolveActiveBlock()
    const view = getMountedEditorView(editor)
    if (!view || !block || !isCurrent(block)) return
    const { state } = editor
    const $pos = state.doc.resolve(block.pos)
    const paragraph = state.schema.nodes.paragraph.create(null, state.schema.text('/'))
    const isList = block.node.type.name === 'listItem' || block.node.type.name === 'taskItem'
    const nextAttrs =
      block.node.type.name === 'taskItem'
        ? { ...block.node.attrs, checked: false }
        : block.node.attrs
    const next = isList ? block.node.type.create(nextAttrs, paragraph) : paragraph
    if (!$pos.parent.canReplaceWith($pos.index() + 1, $pos.index() + 1, next.type)) return
    const pos = block.pos + block.node.nodeSize
    const tr = state.tr.insert(pos, next)
    view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + (isList ? 3 : 2))).scrollIntoView())
    view.focus()
    hideHandle()
  }

  const selectTextBlock = (block: BlockTarget, action: (chain: ReturnType<Editor['chain']>) => void) => {
    if (!isCurrent(block)) return
    const selection = Selection.findFrom(editor.state.doc.resolve(block.pos + 1), 1, true)
    if (!selection || selection.from >= block.pos + block.node.nodeSize) {
      toast({ kind: 'info', message: '此块没有可转换的正文' })
      return
    }
    action(editor.chain().focus().setTextSelection(selection.from))
  }

  return createPortal(
    <>
      <div
        ref={handleRef}
        className="mv-block-handle fixed left-0 top-0 z-editor-float flex items-center rounded-md bg-window border border-separator/80 shadow-control"
        style={{ opacity: 0, pointerEvents: 'none', transform: 'translate3d(4px, 56px, 0)' }}
        onMouseEnter={() => {
          if (hideTimer.current) {
            window.clearTimeout(hideTimer.current)
            hideTimer.current = 0
          }
        }}
        onMouseLeave={() => { if (!menuRef.current && !drag.current) hideHandle() }}
        onMouseDown={(event) => { if (!(event.target as Element).closest('[draggable="true"]')) event.preventDefault() }}
      >
        <IconButton size="xs" label="在下方插入内容块" className="mv-block-handle-add" onClick={insertAfter}><Plus size={13} strokeWidth={1.75} /></IconButton>
        <IconButton
          size="xs"
          label="块操作（可拖动）"
          draggable
          className="cursor-grab"
          onClick={(event) => {
            const block = resolveActiveBlock()
            if (block) setMenu({ block, anchor: event.currentTarget })
          }}
          onDragStart={(event) => {
            const block = resolveActiveBlock()
            if (!block || !isCurrent(block)) { event.preventDefault(); return }
            drag.current = block
            event.dataTransfer.setData(dragType, 'move')
            event.dataTransfer.effectAllowed = 'move'
          }}
        >
          <GripVertical size={13} strokeWidth={1.75} />
        </IconButton>
      </div>
      {indicator && <div className="pointer-events-none fixed z-editor-popover h-0.5 rounded-sm bg-accent" style={indicator}/>}
      <PortalMenu
        open={!!menu}
        anchorEl={menu?.anchor}
        widthClass="w-48"
        onClose={() => {
          setMenu(null)
          hideHandle()
        }}
      >
        {menu && <>
          <MenuSection title="转换为"/>
          <MenuItem label="正文" onSelect={() => selectTextBlock(menu.block, (chain) => { chain.setParagraph().run() })}/>
          {[1,2,3].map((level) => <MenuItem key={level} label={`标题 H${level}`} onSelect={() => selectTextBlock(menu.block, (chain) => { chain.setHeading({ level: level as 1|2|3 }).run() })}/>)}
          <MenuItem label="引用" onSelect={() => selectTextBlock(menu.block, (chain) => { chain.toggleBlockquote().run() })}/>
          <MenuItem label="无序列表" onSelect={() => selectTextBlock(menu.block, (chain) => { chain.toggleBulletList().run() })}/>
          <MenuItem label="有序列表" onSelect={() => selectTextBlock(menu.block, (chain) => { chain.toggleOrderedList().run() })}/>
          <MenuItem label="待办清单" onSelect={() => selectTextBlock(menu.block, (chain) => { chain.toggleTaskList().run() })}/>
          <MenuSeparator/>
          <MenuItem icon={<Plus size={14} strokeWidth={1.75} />} label="在下方插入块" onSelect={insertAfter}/>
          {(() => {
            const taskListTarget = editor
              ? findEnclosingTaskList(editor.state.doc, menu.block.pos, menu.block.node)
              : null
            if (!taskListTarget) return null
            const stats = countTaskListStats(taskListTarget.node)
            return (
              <>
                <MenuItem
                  icon={<ArrowDownToLine size={14} strokeWidth={1.75} />}
                  label="已完成沉底"
                  disabled={!stats.hasUnorderedCompleted}
                  onSelect={() => {
                    const view = getMountedEditorView(editor)
                    if (!editor || !view || !isCurrent(menu.block)) return
                    const target = findEnclosingTaskList(editor.state.doc, menu.block.pos, menu.block.node)
                    if (!target) return
                    const res = createSortCompletedTasksTransaction(editor.state, target.pos, target.node)
                    if (!res) {
                      toast({ kind: 'info', message: '已完成待办已在列表底部' })
                      return
                    }
                    view.dispatch(res.tr)
                    toast({
                      kind: 'success',
                      message: `已将 ${res.moved} 项已完成待办移至底部（支持 ${formatShortcut('Mod+Z')} 撤销）`
                    })
                  }}
                />
                <MenuItem
                  icon={<CheckSquare size={14} strokeWidth={1.75} />}
                  label={stats.checked > 0 ? `清理已完成（${stats.checked}）` : '清理已完成'}
                  disabled={stats.checked === 0}
                  onSelect={() => {
                    const view = getMountedEditorView(editor)
                    if (!editor || !view || !isCurrent(menu.block)) return
                    const target = findEnclosingTaskList(editor.state.doc, menu.block.pos, menu.block.node)
                    if (!target) return
                    const res = createClearCompletedTasksTransaction(editor.state, target.pos, target.node)
                    if (!res) return
                    view.dispatch(res.tr)
                    toast({
                      kind: 'success',
                      message: `已清理 ${res.removed} 项已完成待办（支持 ${formatShortcut('Mod+Z')} 撤销）`
                    })
                  }}
                />
              </>
            )
          })()}
          {onCreateReminderFromText &&
            ['taskItem', 'paragraph', 'heading', 'listItem'].includes(menu.block.node.type.name) &&
            sanitizeReminderPrefillTitle(menu.block.node.textContent).length > 0 && (
              <MenuItem
                icon={<BellPlus size={14} strokeWidth={1.75} />}
                label="设为提醒"
                onSelect={() => {
                  const text = sanitizeReminderPrefillTitle(menu.block.node.textContent)
                  if (text) onCreateReminderFromText(text)
                }}
              />
            )}
          {menu.block.node.type.name === 'heading' && (
            <MenuItem
              icon={<Copy size={14} strokeWidth={1.75} />}
              label="复制本节全部内容"
              onSelect={() => {
                const block = menu.block
                if (!isCurrent(block)) return
                const targetLevel = Number(block.node.attrs.level) || 1
                const doc = editor.state.doc
                let sectionEnd = doc.content.size
                let passedSelf = false
                doc.forEach((child, offset) => {
                  if (offset === block.pos) {
                    passedSelf = true
                    return
                  }
                  if (
                    passedSelf &&
                    sectionEnd === doc.content.size &&
                    child.type.name === 'heading' &&
                    (Number(child.attrs.level) || 1) <= targetLevel
                  ) {
                    sectionEnd = offset
                  }
                })
                const md = serializeProseMirrorSelectionToMarkdown(doc, block.pos, sectionEnd)
                if (md) {
                  void copyTextToClipboard(md).then((ok) => {
                    if (ok) toast({ kind: 'success', message: `已复制「${block.node.textContent.trim() || '当前章节'}」整节内容` })
                  })
                }
              }}
            />
          )}
          <MenuItem icon={<Copy size={14} strokeWidth={1.75} />} label="复制块" onSelect={() => {
            const block = menu.block
            if (isCurrent(block)) editor.commands.insertContentAt(block.pos + block.node.nodeSize, block.node.toJSON())
          }}/>
          {([{ label: '上移', step: -1, Icon: ArrowUp }, { label: '下移', step: 1, Icon: ArrowDown }] as const).map(({ label, step, Icon }) => <MenuItem key={label} label={label} icon={<Icon size={14} strokeWidth={1.75} />} onSelect={() => {
            const block = menu.block
            if (!isCurrent(block)) return
            const $pos = editor.state.doc.resolve(block.pos)
            const index = $pos.index() + step
            const sibling = $pos.parent.maybeChild(index)
            if (sibling) move(block, { pos: step < 0 ? block.pos - sibling.nodeSize : block.pos + block.node.nodeSize, node: sibling, element: block.element }, step > 0)
          }}/>)}
          <MenuItem icon={<Trash2 size={14} strokeWidth={1.75} />} danger label="删除块" onSelect={() => {
            const block = menu.block
            if (isCurrent(block)) editor.chain().focus().deleteRange({ from: block.pos, to: block.pos + block.node.nodeSize }).run()
          }}/>
        </>}
      </PortalMenu>
    </>, document.body
  )
})
