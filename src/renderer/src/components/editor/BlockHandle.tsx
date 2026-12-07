import { memo, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Editor } from '@tiptap/core'
import { Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Selection, TextSelection } from '@tiptap/pm/state'
import { ArrowDown, ArrowUp, Copy, GripVertical, Plus, Trash2 } from 'lucide-react'
import { IconButton, MenuItem, MenuSection, MenuSeparator, PortalMenu, useToast } from '../../ui'
import { moveSibling } from '../../utils/blockOrder'
import { commitFocusedNodeViewDraft } from './nodeViewDraft'

interface BlockTarget {
  pos: number
  node: ProseMirrorNode
  element: HTMLElement
}

const dragType = 'application/x-markvault-editor-block'

function targetAt(editor: Editor, target: EventTarget | null): BlockTarget | null {
  if (!(target instanceof HTMLElement)) return null
  const root = editor.view.dom
  if (!root.contains(target) || target === root) return null
  const listItem = target.closest('li')
  if (listItem && root.contains(listItem)) {
    try {
      const $pos = editor.state.doc.resolve(editor.view.posAtDOM(listItem, 0))
      for (let depth = $pos.depth; depth > 0; depth--) {
        const node = $pos.node(depth)
        if (node.type.name === 'listItem' || node.type.name === 'taskItem') {
          return { pos: $pos.before(depth), node, element: listItem }
        }
      }
    } catch { return null }
  }
  let element: HTMLElement = target
  while (element.parentElement && element.parentElement !== root) element = element.parentElement
  if (element.parentElement !== root) return null
  try {
    // O(1) ProseMirror DOM->doc lookup (avoids O(N) [...root.childNodes].indexOf on every mousemove)
    const rawPos = editor.view.posAtDOM(element, 0)
    const $pos = editor.state.doc.resolve(rawPos)
    const pos = $pos.depth >= 1 ? $pos.before(1) : rawPos
    const node = editor.state.doc.nodeAt(pos)
    return node ? { pos, node, element } : null
  } catch {
    return null
  }
}

interface HandlePosition {
  visible: boolean
  left: number
  top: number
}

function measureHandlePosition(editor: Editor, block: BlockTarget | null): HandlePosition {
  if (!block || !block.element.isConnected) {
    return { visible: false, left: 4, top: 56 }
  }
  const rect = block.element.getBoundingClientRect()
  const hostRect = editor.view.dom.closest('.mv-rich-scroll')?.getBoundingClientRect() ?? null
  const minLeft = hostRect ? hostRect.left + 4 : 4
  const minTop = hostRect ? hostRect.top + 6 : 56
  const maxBottom = hostRect ? hostRect.bottom - 16 : window.innerHeight - 16
  const visible = rect.bottom >= minTop && rect.top <= maxBottom
  return {
    visible,
    left: Math.max(minLeft, rect.left - 52),
    top: Math.max(minTop, rect.top + 2)
  }
}

export const BlockHandle = memo(function BlockHandle({
  editor,
  disabled
}: {
  editor: Editor | null
  disabled: boolean
}) {
  const [hover, setHover] = useState<BlockTarget | null>(null)
  const [handlePos, setHandlePos] = useState<HandlePosition>({ visible: false, left: 4, top: 56 })
  const [menu, setMenu] = useState<{ block: BlockTarget; anchor: HTMLButtonElement } | null>(null)
  const [indicator, setIndicator] = useState<{ left: number; top: number; width: number } | null>(null)
  const drag = useRef<BlockTarget | null>(null)
  const hoverRef = useRef<BlockTarget | null>(null)
  const handleRef = useRef<HTMLDivElement | null>(null)
  const hideTimer = useRef<number>(0)
  const moveRaf = useRef<number | null>(null)
  const lastMoveTarget = useRef<EventTarget | null>(null)
  const typingUntil = useRef(0)
  const toast = useToast()
  const updateHover = (target: BlockTarget | null) => {
    hoverRef.current = target
    setHover(target)
    if (editor && !editor.isDestroyed && target) {
      setHandlePos(measureHandlePosition(editor, target))
    } else {
      setHandlePos((prev) => (prev.visible ? { ...prev, visible: false } : prev))
    }
  }

  const isCurrent = (block: BlockTarget) => editor && !editor.isDestroyed &&
    editor.state.doc.nodeAt(block.pos)?.eq(block.node)

  const move = (source: BlockTarget, dest: BlockTarget, after: boolean) => {
    if (!editor || !isCurrent(source) || !isCurrent(dest) || source.pos === dest.pos) return
    const { state, view } = editor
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
    updateHover(null)
  }

  useEffect(() => {
    if (!editor || disabled || !editor.isEditable) return
    const root = editor.view.dom
    const clear = () => {
      drag.current = null
      setIndicator(null)
    }
    let pendingTarget: EventTarget | null = null
    const mouseMove = (event: MouseEvent) => {
      window.clearTimeout(hideTimer.current)
      if (performance.now() < typingUntil.current || event.buttons !== 0 || menu || drag.current) return
      if (event.target === lastMoveTarget.current && hoverRef.current) return
      pendingTarget = event.target
      if (moveRaf.current !== null) return
      moveRaf.current = window.requestAnimationFrame(() => {
        moveRaf.current = null
        if (performance.now() < typingUntil.current || menu || drag.current) return
        const target = pendingTarget
        lastMoveTarget.current = target
        const block = targetAt(editor, target)
        if (
          block?.pos !== hoverRef.current?.pos ||
          block?.node !== hoverRef.current?.node ||
          block?.element !== hoverRef.current?.element
        ) {
          updateHover(block)
        }
      })
    }
    const mouseLeave = () => {
      lastMoveTarget.current = null
      hideTimer.current = window.setTimeout(() => {
        if (!handleRef.current?.matches(':hover') && !menu && !drag.current) updateHover(null)
      }, 160)
    }
    const keyDown = () => {
      lastMoveTarget.current = null
      typingUntil.current = performance.now() + 800
      if (hoverRef.current) updateHover(null)
    }
    const dragOver = (event: DragEvent) => {
      if (!drag.current || !event.dataTransfer?.types.includes(dragType)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      const dest = targetAt(editor, event.target)
      if (!dest || !isCurrent(drag.current)) return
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
      if (!source || !event.dataTransfer?.types.includes(dragType)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      const dest = targetAt(editor, event.target)
      clear()
      if (!dest) return
      const rect = dest.element.getBoundingClientRect()
      commitFocusedNodeViewDraft()
      move(source, dest, event.clientY >= rect.top + rect.height / 2)
    }
    root.addEventListener('mousemove', mouseMove)
    root.addEventListener('mouseleave', mouseLeave)
    root.addEventListener('keydown', keyDown)
    root.addEventListener('dragover', dragOver, true)
    root.addEventListener('drop', drop, true)
    window.addEventListener('dragend', clear)
    const onScroll = () => {
      lastMoveTarget.current = null
      if (!menu && !drag.current && hoverRef.current) updateHover(null)
    }
    const scrollHost = root.closest('.mv-rich-scroll')
    scrollHost?.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.clearTimeout(hideTimer.current)
      if (moveRaf.current !== null) {
        window.cancelAnimationFrame(moveRaf.current)
        moveRaf.current = null
      }
      root.removeEventListener('mousemove', mouseMove)
      root.removeEventListener('mouseleave', mouseLeave)
      root.removeEventListener('keydown', keyDown)
      root.removeEventListener('dragover', dragOver, true)
      root.removeEventListener('drop', drop, true)
      window.removeEventListener('dragend', clear)
      scrollHost?.removeEventListener('scroll', onScroll)
    }
  }, [editor, disabled, !!menu])

  if (!editor || disabled || !editor.isEditable) return null
  const current = menu?.block ?? hover
  const handleVisible = Boolean(current && handlePos.visible)
  const handleLeft = handlePos.left
  const handleTop = handlePos.top

  const insertAfter = (block: BlockTarget) => {
    if (!isCurrent(block)) return
    const { state, view } = editor
    const $pos = state.doc.resolve(block.pos)
    const paragraph = state.schema.nodes.paragraph.create(null, state.schema.text('/'))
    const isList = block.node.type.name === 'listItem' || block.node.type.name === 'taskItem'
    const next = isList ? block.node.type.create(block.node.attrs, paragraph) : paragraph
    if (!$pos.parent.canReplaceWith($pos.index() + 1, $pos.index() + 1, next.type)) return
    const pos = block.pos + block.node.nodeSize
    const tr = state.tr.insert(pos, next)
    view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + (isList ? 3 : 2))).scrollIntoView())
    view.focus()
    updateHover(null)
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
      {handleVisible && current && <div ref={handleRef}
        className="mv-block-handle fixed z-editor-float flex items-center rounded-md bg-window/95 backdrop-blur-sm"
        style={{ left: handleLeft, top: handleTop }}
        onMouseEnter={() => window.clearTimeout(hideTimer.current)}
        onMouseLeave={() => { if (!menu && !drag.current) updateHover(null) }}
        onMouseDown={(event) => { if (!(event.target as Element).closest('[draggable="true"]')) event.preventDefault() }}>
        <IconButton size="xs" label="在下方插入内容块" onClick={() => insertAfter(current)}><Plus size={14}/></IconButton>
        <IconButton size="xs" label="块操作（可拖动）" draggable className="cursor-grab" onClick={(event) => setMenu({ block: current, anchor: event.currentTarget })}
          onDragStart={(event) => {
            if (!isCurrent(current)) { event.preventDefault(); return }
            drag.current = current
            event.dataTransfer.setData(dragType, 'move')
            event.dataTransfer.effectAllowed = 'move'
          }}><GripVertical size={15}/></IconButton>
      </div>}
      {indicator && <div className="pointer-events-none fixed z-editor-popover h-0.5 rounded-sm bg-accent" style={indicator}/>}
      <PortalMenu open={!!menu} anchorEl={menu?.anchor} widthClass="w-48" onClose={() => setMenu(null)}>
        {menu && <>
          <MenuSection title="转换为"/>
          <MenuItem label="正文" onSelect={() => selectTextBlock(menu.block, (chain) => { chain.setParagraph().run() })}/>
          {[1,2,3].map((level) => <MenuItem key={level} label={`标题 H${level}`} onSelect={() => selectTextBlock(menu.block, (chain) => { chain.setHeading({ level: level as 1|2|3 }).run() })}/>)}
          <MenuItem label="引用" onSelect={() => selectTextBlock(menu.block, (chain) => { chain.toggleBlockquote().run() })}/>
          <MenuItem label="无序列表" onSelect={() => selectTextBlock(menu.block, (chain) => { chain.toggleBulletList().run() })}/>
          <MenuItem label="有序列表" onSelect={() => selectTextBlock(menu.block, (chain) => { chain.toggleOrderedList().run() })}/>
          <MenuItem label="待办清单" onSelect={() => selectTextBlock(menu.block, (chain) => { chain.toggleTaskList().run() })}/>
          <MenuSeparator/>
          <MenuItem icon={<Copy size={14}/>} label="复制块" onSelect={() => {
            const block = menu.block
            if (isCurrent(block)) editor.commands.insertContentAt(block.pos + block.node.nodeSize, block.node.toJSON())
          }}/>
          {([{ label: '上移', step: -1, Icon: ArrowUp }, { label: '下移', step: 1, Icon: ArrowDown }] as const).map(({ label, step, Icon }) => <MenuItem key={label} label={label} icon={<Icon size={14}/>} onSelect={() => {
            const block = menu.block
            if (!isCurrent(block)) return
            const $pos = editor.state.doc.resolve(block.pos)
            const index = $pos.index() + step
            const sibling = $pos.parent.maybeChild(index)
            if (sibling) move(block, { pos: step < 0 ? block.pos - sibling.nodeSize : block.pos + block.node.nodeSize, node: sibling, element: block.element }, step > 0)
          }}/>)}
          <MenuItem icon={<Trash2 size={14}/>} danger label="删除块" onSelect={() => {
            const block = menu.block
            if (isCurrent(block)) editor.chain().focus().deleteRange({ from: block.pos, to: block.pos + block.node.nodeSize }).run()
          }}/>
        </>}
      </PortalMenu>
    </>, document.body
  )
})
