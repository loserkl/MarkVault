import { Extension, type Editor } from '@tiptap/core'
import { Fragment, type Node as PMNode } from '@tiptap/pm/model'
import { type EditorState, Selection, TextSelection, type Transaction } from '@tiptap/pm/state'
import { normalizeNoteColorValue } from '@shared/noteColors'

const CARD_CONTAINERS = ['callout', 'detailsBlock'] as const
const ENTER_CONTAINED_BLOCKS = [
  'callout',
  'detailsBlock',
  'blockquote',
  'tableCell',
  'tableHeader'
] as const
const MOD_ENTER_EXIT_BLOCKS = [
  'codeBlock',
  'callout',
  'detailsBlock',
  'blockquote',
  'table'
] as const
const INNER_LIST_OR_CODE = ['listItem', 'taskItem', 'codeBlock'] as const

/**
 * Safely returns the live mounted ProseMirror EditorView, or null if the editor is
 * missing, destroyed, or not yet mounted (preventing Tiptap v3's unmounted view proxy throws).
 */
export function getMountedEditorView(editor: Editor | null | undefined): Editor['view'] | null {
  if (!editor || editor.isDestroyed) return null
  try {
    const view = editor.view
    if (!view || view.isDestroyed) return null
    if (!view.dom) return null
    return view
  } catch {
    return null
  }
}

function isComposing(editor: Editor): boolean {
  try {
    return Boolean(getMountedEditorView(editor)?.composing)
  } catch {
    return false
  }
}

/**
 * Focus ProseMirror without letting Chromium run a native focus-scroll jump
 * (which fights ProseMirror's own scrollIntoView and causes visible vertical page jitter).
 */
export function focusViewWithoutScroll(view: Editor['view'] | null | undefined): void {
  if (!view || view.isDestroyed) return
  try {
    if (typeof view.dom?.focus === 'function') {
      view.dom.focus({ preventScroll: true })
      return
    }
  } catch {
    // fallback for older/headless environments
  }
  try {
    view.focus()
  } catch {
    // ignore
  }
}

export function focusEditorWithoutScroll(editor: Editor | null | undefined): void {
  focusViewWithoutScroll(getMountedEditorView(editor))
}

function safeEndOfTextblock(editor: Editor, dir: 'up' | 'down'): boolean | null {
  try {
    const view = getMountedEditorView(editor)
    if (view && typeof view.endOfTextblock === 'function') {
      return view.endOfTextblock(dir)
    }
  } catch {
    // Headless / test environments without layout metrics fall back to logical offsets
  }
  return null
}

/**
 * Find the innermost ancestor depth whose node type name is in `names`. Returns -1 if none.
 */
export function findAncestorDepth(state: EditorState, names: readonly string[]): number {
  const { $from } = state.selection
  for (let d = $from.depth; d > 0; d--) {
    if (names.includes($from.node(d).type.name)) {
      return d
    }
  }
  return -1
}

/**
 * Move selection cleanly into the paragraph right after the node at `pos`,
 * inserting a new empty paragraph if the node is followed by another non-paragraph block
 * or sits at the very end of the document.
 */
export function continueAfterNode(editor: Editor, pos: number | undefined): boolean {
  if (editor.isDestroyed || !editor.isEditable || typeof pos !== 'number') return false
  const view = getMountedEditorView(editor)
  if (!view) return false
  const { state } = editor
  const node = state.doc.nodeAt(pos)
  if (!node) return false

  const after = pos + node.nodeSize
  const $after = state.doc.resolve(after)
  const paragraph = state.schema.nodes.paragraph
  const tr = state.tr
  let selection: Selection | null

  if ($after.parent.isTextblock) {
    selection = TextSelection.create(state.doc, after)
  } else if ($after.nodeAfter?.type === paragraph) {
    selection = TextSelection.create(state.doc, after + 1)
  } else if ($after.parent.canReplaceWith($after.index(), $after.index(), paragraph)) {
    tr.insert(after, paragraph.create())
    selection = TextSelection.create(tr.doc, after + 1)
  } else {
    selection = Selection.findFrom($after, 1, true)
  }

  if (!selection) return false
  view.dispatch(tr.setSelection(selection).scrollIntoView())
  focusViewWithoutScroll(view)
  return true
}

/**
 * Insert a paragraph immediately before `pos` (typically pos === 0) and focus it,
 * so the user is never trapped when a note starts with a card, code block, or table.
 */
export function insertParagraphBeforeNode(editor: Editor, pos: number): boolean {
  if (editor.isDestroyed || !editor.isEditable) return false
  const view = getMountedEditorView(editor)
  if (!view) return false
  const { state } = editor
  const $before = state.doc.resolve(pos)
  const paragraph = state.schema.nodes.paragraph
  if (!$before.parent.canReplaceWith($before.index(), $before.index(), paragraph)) return false
  const tr = state.tr.insert(pos, paragraph.create())
  tr.setSelection(TextSelection.create(tr.doc, pos + 1)).scrollIntoView()
  view.dispatch(tr)
  focusViewWithoutScroll(view)
  return true
}

/**
 * Scoped Cmd/Ctrl+A: first press selects all content inside the enclosing block/card/cell;
 * second press falls through to ProseMirror's default whole-document select-all.
 */
export function selectAncestorContentFirst(editor: Editor, depth: number): boolean {
  const view = getMountedEditorView(editor)
  if (depth <= 0 || !view) return false
  const { state } = editor
  const { $from, from, to } = state.selection
  const start = $from.start(depth)
  const end = $from.end(depth)
  const targetSel = TextSelection.between(state.doc.resolve(start), state.doc.resolve(end))
  if (from === targetSel.from && to === targetSel.to) {
    return false
  }
  view.dispatch(state.tr.setSelection(targetSel))
  return true
}

/**
 * Insert a container card (`callout` or `detailsBlock`) cleanly without self-nesting
 * and place the cursor directly inside its inner paragraph.
 */
export function insertContainerCard(
  editor: Editor,
  type: 'callout' | 'detailsBlock',
  attrs: Record<string, unknown>
): boolean {
  if (editor.isDestroyed || !editor.isEditable) return false
  const view = getMountedEditorView(editor)
  if (!view) return false
  const { state } = editor

  const cardType = state.schema.nodes[type]
  const paragraph = state.schema.nodes.paragraph
  if (!cardType || !paragraph) return false

  const cardNode = cardType.create(attrs, paragraph.create())
  const { $from } = state.selection

  // Avoid illegal/confusing nesting inside the same card type or inside a table
  const blockDepth = findAncestorDepth(state, [type, 'table'])
  if (blockDepth > 0) {
    const insertPos = $from.after(blockDepth)
    const tr = state.tr.insert(insertPos, cardNode)
    const cursorPos = insertPos + 2
    tr.setSelection(TextSelection.create(tr.doc, cursorPos)).scrollIntoView()
    view.dispatch(tr)
    focusViewWithoutScroll(view)
    return true
  }

  // Replace empty top-level paragraph in-place so no stray empty line is left above the card
  if (
    $from.depth === 1 &&
    $from.parent.type === paragraph &&
    $from.parent.content.size === 0
  ) {
    const start = $from.before(1)
    const end = $from.after(1)
    const tr = state.tr.replaceWith(start, end, cardNode)
    tr.setSelection(TextSelection.create(tr.doc, start + 2)).scrollIntoView()
    view.dispatch(tr)
    focusViewWithoutScroll(view)
    return true
  }

  // Otherwise insert cleanly right after the current top-level block
  const insertPos = $from.depth >= 1 ? $from.after(1) : state.doc.content.size
  const tr = state.tr.insert(insertPos, cardNode)
  tr.setSelection(TextSelection.create(tr.doc, insertPos + 2)).scrollIntoView()
  view.dispatch(tr)
  focusViewWithoutScroll(view)
  return true
}

/**
 * Ensure clicking blank whitespace below the last block (e.g. Callout, CodeBlock, Table, Mermaid)
 * always creates/focuses a plain trailing paragraph instead of trapping the cursor inside the card.
 */
export function focusOrAppendTrailingParagraph(editor: Editor): boolean {
  if (editor.isDestroyed || !editor.isEditable) return false
  const view = getMountedEditorView(editor)
  if (!view) return false
  const { state } = editor

  const paragraph = state.schema.nodes.paragraph
  const lastChild = state.doc.lastChild
  if (lastChild && lastChild.type === paragraph) {
    const pos = Math.max(1, state.doc.content.size - 1)
    view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, pos)))
    focusViewWithoutScroll(view)
    return true
  }

  const endPos = state.doc.content.size
  const tr = state.tr.insert(endPos, paragraph.create())
  tr.setSelection(TextSelection.create(tr.doc, endPos + 1))
  view.dispatch(tr)
  focusViewWithoutScroll(view)
  return true
}

/**
 * Prevents ProseMirror's `liftEmptyBlock` from unexpectedly ejecting the cursor out of
 * Callout, DetailsBlock, Blockquote, or TableCell on double-Enter, splitting cards/cells
 * on empty middle lines, or deleting newly inserted empty cards on the first Enter!
 */
export function handleContainerEnter(editor: Editor): boolean {
  if (isComposing(editor)) return false
  const { state } = editor
  const containerDepth = findAncestorDepth(state, ENTER_CONTAINED_BLOCKS)
  if (containerDepth < 0) return false

  // Let nested list items / task items / code blocks inside a container handle Enter themselves
  const innerDepth = findAncestorDepth(state, INNER_LIST_OR_CODE)
  if (innerDepth > containerDepth) return false

  const { $from } = state.selection
  if (!$from.parent.isTextblock) return false

  // Always split into a new paragraph cleanly INSIDE the container (never lift/eject/split container)
  return editor.commands.splitBlock()
}

/**
 * Safe Backspace inside Callout & DetailsBlock cards:
 * - Never unexpectedly unwraps or deletes a non-empty card at offset 0 of its first paragraph
 * - Converts a completely empty card cleanly back into a normal paragraph
 * - Lets paragraph 2+ merge normally into paragraph 1 inside the card
 */
export function handleCardBackspace(editor: Editor): boolean {
  if (isComposing(editor)) return false
  const view = getMountedEditorView(editor)
  if (!view) return false
  const { state } = editor
  const { selection } = state
  if (!selection.empty) return false

  const cardDepth = findAncestorDepth(state, CARD_CONTAINERS)
  if (cardDepth < 0) return false

  // Let inner lists or code blocks handle their own Backspace
  const innerDepth = findAncestorDepth(state, INNER_LIST_OR_CODE)
  if (innerDepth > cardDepth) return false

  const { $from } = selection
  if ($from.parentOffset !== 0) return false

  // Only intercept at the very first child of the card
  const isFirstChild = $from.index(cardDepth) === 0
  if (!isFirstChild) return false

  const cardNode = $from.node(cardDepth)
  const cardPos = $from.before(cardDepth)
  const paragraph = state.schema.nodes.paragraph

  // If the first child is a heading, convert heading -> paragraph inside the card first
  if ($from.parent.type.name === 'heading') {
    return editor.commands.setNode('paragraph')
  }

  // Completely empty single-child card -> remove the card cleanly and keep a normal paragraph
  if (cardNode.childCount === 1 && cardNode.textContent.length === 0) {
    const tr = state.tr.replaceWith(cardPos, cardPos + cardNode.nodeSize, paragraph.create())
    tr.setSelection(TextSelection.create(tr.doc, cardPos + 1)).scrollIntoView()
    view.dispatch(tr)
    return true
  }

  // Non-empty card at very start -> consume Backspace so the card is never silently smashed/unwrapped
  return true
}

/**
 * Clean Backspace inside Blockquote:
 * - Fixes Tiptap Blockquote's default handler that splits/lifts paragraph 2+ out of the quote!
 * - At child 2+ offset 0: merges cleanly with the previous paragraph INSIDE the blockquote
 * - At child 1 offset 0: converts heading->paragraph, or unwraps the quote cleanly keeping text
 */
export function handleBlockquoteBackspace(editor: Editor): boolean {
  if (isComposing(editor)) return false
  const view = getMountedEditorView(editor)
  if (!view) return false
  const { state } = editor
  const { selection } = state
  if (!selection.empty) return false

  const bqDepth = findAncestorDepth(state, ['blockquote'])
  if (bqDepth < 0) return false

  const innerDepth = findAncestorDepth(state, INNER_LIST_OR_CODE)
  if (innerDepth > bqDepth) return false

  const { $from } = selection
  if ($from.parentOffset !== 0) return false

  // Only handle direct textblock children of blockquote
  if ($from.depth !== bqDepth + 1) return false

  const childIdx = $from.index(bqDepth)
  if (childIdx > 0) {
    // Merge paragraph 2+ back into the previous paragraph INSIDE the blockquote (never lift/split!)
    return editor.commands.joinBackward()
  }

  // First child at offset 0
  if ($from.parent.type.name === 'heading') {
    return editor.commands.setNode('paragraph')
  }

  const bqNode = $from.node(bqDepth)
  const bqPos = $from.before(bqDepth)
  if (bqNode.childCount === 1 && bqNode.textContent.length === 0) {
    const tr = state.tr.replaceWith(
      bqPos,
      bqPos + bqNode.nodeSize,
      state.schema.nodes.paragraph.create()
    )
    tr.setSelection(TextSelection.create(tr.doc, bqPos + 1)).scrollIntoView()
    view.dispatch(tr)
    return true
  }

  // Unwrap the quote cleanly while preserving all text
  return editor.commands.lift('blockquote')
}

/**
 * IDE-grade Enter inside CodeBlock:
 * - Always inserts a newline inside the code block (never ejects on triple-Enter!)
 * - Preserves the current line's leading indentation (spaces/tabs)
 */
export function handleCodeBlockEnter(editor: Editor): boolean {
  if (isComposing(editor)) return false
  const view = getMountedEditorView(editor)
  if (!view) return false
  const { state } = editor
  const { $from, from, to } = state.selection
  if ($from.parent.type.name !== 'codeBlock') return false

  const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\n', '\n')
  const lastNl = textBefore.lastIndexOf('\n')
  const currentLine = textBefore.slice(lastNl + 1)
  const indentMatch = /^([ \t]*)/.exec(currentLine)
  const indent = indentMatch ? indentMatch[1] : ''

  const tr = state.tr.insertText(`\n${indent}`, from, to).scrollIntoView()
  view.dispatch(tr)
  return true
}

/**
 * Safe Backspace inside CodeBlock:
 * - Fixes @tiptap/extension-code-block's bug where Backspace at pos===1 turns a non-empty
 *   50-line code block into plain text!
 * - Only converts to a paragraph when the code block is completely empty.
 */
export function handleCodeBlockBackspace(editor: Editor): boolean {
  if (isComposing(editor)) return false
  const { state } = editor
  const { selection } = state
  if (!selection.empty) return false

  const { $anchor } = selection
  if ($anchor.parent.type.name !== 'codeBlock') return false
  if ($anchor.parentOffset !== 0) return false

  if ($anchor.parent.textContent.length === 0) {
    return editor.commands.clearNodes()
  }

  // Non-empty code block at offset 0: protect code from accidental destruction!
  return true
}

/**
 * Universal Cmd/Ctrl+Enter (`Mod-Enter`): cleanly jump out below the enclosing card/block/table.
 */
export function handleContainerModEnter(editor: Editor): boolean {
  if (isComposing(editor)) return false
  const { state } = editor
  const depth = findAncestorDepth(state, MOD_ENTER_EXIT_BLOCKS)
  if (depth < 0) return false
  return continueAfterNode(editor, state.selection.$from.before(depth))
}

function isAtAllAncestorBoundary(
  $from: import('@tiptap/pm/model').ResolvedPos,
  ancestorDepth: number,
  dir: 'up' | 'down'
): boolean {
  for (let d = ancestorDepth; d < $from.depth; d++) {
    const idx = $from.index(d)
    if (dir === 'up') {
      if (idx !== 0) return false
    } else {
      if (idx !== $from.node(d).childCount - 1) return false
    }
  }
  return true
}

/**
 * Smooth ArrowUp / ArrowDown boundary navigation for isolated cards, code blocks, quotes, and tables:
 * - Never traps the cursor at the top or bottom of the document
 * - Only exits on ArrowUp/ArrowDown when actually at the first/last line across all nested children
 */
export function handleBlockBoundaryArrow(editor: Editor, dir: 'up' | 'down'): boolean {
  if (isComposing(editor)) return false
  const view = getMountedEditorView(editor)
  if (!view) return false
  const { state } = editor
  const { selection, doc } = state
  if (!selection.empty) return false
  const { $from } = selection

  // 1. CodeBlock boundary navigation (line-based)
  if ($from.parent.type.name === 'codeBlock') {
    const codePos = $from.before()
    const fullText = $from.parent.textContent
    if (dir === 'up') {
      const beforeText = fullText.slice(0, $from.parentOffset)
      if (beforeText.includes('\n')) return false
      const visualEnd = safeEndOfTextblock(editor, 'up')
      if (visualEnd === false) return false
      if (codePos === 0) return insertParagraphBeforeNode(editor, 0)
      const prevSel = Selection.near(doc.resolve(codePos), -1)
      if (prevSel.from < codePos) {
        view.dispatch(state.tr.setSelection(prevSel).scrollIntoView())
        return true
      }
      return false
    } else {
      const afterText = fullText.slice($from.parentOffset)
      if (afterText.includes('\n')) return false
      const visualEnd = safeEndOfTextblock(editor, 'down')
      if (visualEnd === false) return false
      return continueAfterNode(editor, codePos)
    }
  }

  // 2. Table boundary navigation (first/last row & first/last block inside cell)
  const tableDepth = findAncestorDepth(state, ['table'])
  if (tableDepth > 0) {
    const tablePos = $from.before(tableDepth)
    const tableNode = $from.node(tableDepth)
    const rowDepth = tableDepth + 1
    if ($from.depth >= rowDepth) {
      const rowIdx = $from.index(tableDepth)
      const cellDepth = findAncestorDepth(state, ['tableCell', 'tableHeader'])
      if (dir === 'up' && rowIdx === 0 && tablePos === 0 && cellDepth > 0) {
        if (!isAtAllAncestorBoundary($from, cellDepth, 'up')) return false
        const visualEnd = safeEndOfTextblock(editor, 'up')
        if (visualEnd === false) return false
        if (visualEnd === null && $from.parentOffset !== 0) return false
        return insertParagraphBeforeNode(editor, 0)
      }
      if (dir === 'down' && rowIdx === tableNode.childCount - 1 && cellDepth > 0) {
        if (!isAtAllAncestorBoundary($from, cellDepth, 'down')) return false
        const visualEnd = safeEndOfTextblock(editor, 'down')
        if (visualEnd === false) return false
        if (visualEnd === null && $from.parentOffset !== $from.parent.content.size) return false
        return continueAfterNode(editor, tablePos)
      }
    }
    return false
  }

  // 3. Callout / DetailsBlock / Blockquote boundary navigation (checks every nested depth!)
  const boxDepth = findAncestorDepth(state, ['callout', 'detailsBlock', 'blockquote'])
  if (boxDepth > 0) {
    const boxPos = $from.before(boxDepth)
    if (dir === 'up' && isAtAllAncestorBoundary($from, boxDepth, 'up')) {
      const visualEnd = safeEndOfTextblock(editor, 'up')
      if (visualEnd === false) return false
      if (visualEnd === null && $from.parentOffset !== 0) return false
      if (boxPos === 0) return insertParagraphBeforeNode(editor, 0)
      const prevSel = Selection.near(doc.resolve(boxPos), -1)
      if (prevSel.from < boxPos) {
        view.dispatch(state.tr.setSelection(prevSel).scrollIntoView())
        return true
      }
      return false
    }
    if (dir === 'down' && isAtAllAncestorBoundary($from, boxDepth, 'down')) {
      const visualEnd = safeEndOfTextblock(editor, 'down')
      if (visualEnd === false) return false
      if (visualEnd === null && $from.parentOffset !== $from.parent.content.size) return false
      return continueAfterNode(editor, boxPos)
    }
  }

  return false
}

/**
 * Move the active block (or active list/task item when inside a list) up or down by one sibling
 * in a single atomic, undoable ProseMirror transaction while preserving the caret's relative offset.
 */
export function moveCurrentBlock(editor: Editor, dir: 'up' | 'down'): boolean {
  if (isComposing(editor) || editor.isDestroyed || !editor.isEditable) return false
  const view = getMountedEditorView(editor)
  if (!view) return false
  const { state } = editor
  const { $from } = state.selection
  if ($from.depth < 1) return false

  // Prefer moving the enclosing listItem/taskItem if inside a list; otherwise move top-level block (depth 1)
  const listItemDepth = findAncestorDepth(state, ['listItem', 'taskItem'])
  const targetDepth = listItemDepth > 0 ? listItemDepth : 1
  const parentDepth = targetDepth - 1
  const parentNode = $from.node(parentDepth)
  const index = $from.index(parentDepth)

  if (dir === 'up' && index <= 0) return false
  if (dir === 'down' && index >= parentNode.childCount - 1) return false

  const currentNode = parentNode.child(index)
  const currentStart = $from.before(targetDepth)
  const currentEnd = $from.after(targetDepth)
  const relOffset = Math.max(1, Math.min(currentNode.nodeSize - 1, state.selection.from - currentStart))

  const tr = state.tr
  let nextBlockStart: number

  if (dir === 'up') {
    const prevNode = parentNode.child(index - 1)
    const prevStart = currentStart - prevNode.nodeSize
    tr.delete(currentStart, currentEnd)
    tr.insert(prevStart, currentNode)
    nextBlockStart = prevStart
  } else {
    const nextNode = parentNode.child(index + 1)
    const nextEnd = currentEnd + nextNode.nodeSize
    tr.delete(currentStart, currentEnd)
    // After deleting currentNode, nextNode shifts left by currentNode.nodeSize
    const insertPos = nextEnd - currentNode.nodeSize
    tr.insert(insertPos, currentNode)
    nextBlockStart = insertPos
  }

  const targetPos = Math.max(0, Math.min(tr.doc.content.size, nextBlockStart + relOffset))
  const nextSel = Selection.near(tr.doc.resolve(targetPos))
  view.dispatch(tr.setSelection(nextSel).scrollIntoView())
  focusViewWithoutScroll(view)
  return true
}

/**
 * Set GFM column text alignment across every header & body cell in the active table column
 * in one atomic undoable ProseMirror transaction.
 */
export function setTableColumnAlignment(
  editor: Editor,
  align: 'left' | 'center' | 'right' | null
): boolean {
  if (editor.isDestroyed || !editor.isEditable) return false
  const view = getMountedEditorView(editor)
  if (!view) return false
  const { state } = editor

  const tableDepth = findAncestorDepth(state, ['table'])
  const cellDepth = findAncestorDepth(state, ['tableCell', 'tableHeader'])
  if (tableDepth < 0 || cellDepth < 0) return false

  const { $from } = state.selection
  const rowDepth = tableDepth + 1
  if (cellDepth <= rowDepth) return false
  const colIdx = $from.index(rowDepth)

  const tableNode = $from.node(tableDepth)
  const tableStart = $from.start(tableDepth)

  const tr = state.tr
  let changed = false
  let rowOffset = 0

  for (let r = 0; r < tableNode.childCount; r++) {
    const rowNode = tableNode.child(r)
    let cellOffset = 1 // inside row node
    for (let c = 0; c < rowNode.childCount; c++) {
      const cellNode = rowNode.child(c)
      if (c === colIdx) {
        const cellPos = tableStart + rowOffset + cellOffset
        if ((cellNode.attrs.textAlign || null) !== align) {
          tr.setNodeMarkup(cellPos, undefined, { ...cellNode.attrs, textAlign: align })
          changed = true
        }
        break
      }
      cellOffset += cellNode.nodeSize
    }
    rowOffset += rowNode.nodeSize
  }

  if (changed) {
    view.dispatch(tr)
  }
  focusViewWithoutScroll(view)
  return true
}

/**
 * Sets GFM text alignment across every header & body cell of the active table in one atomic transaction.
 */
export function setAllTableCellsAlignment(
  editor: Editor,
  align: 'left' | 'center' | 'right' | null
): boolean {
  if (editor.isDestroyed || !editor.isEditable) return false
  const view = getMountedEditorView(editor)
  if (!view) return false
  const { state } = editor
  const tableDepth = findAncestorDepth(state, ['table'])
  if (tableDepth < 0) return false
  const tableNode = state.selection.$from.node(tableDepth)
  const tableStart = state.selection.$from.start(tableDepth)
  const tr = state.tr
  let changed = false
  let rowOffset = 0
  for (let r = 0; r < tableNode.childCount; r++) {
    const rowNode = tableNode.child(r)
    let cellOffset = 1
    for (let c = 0; c < rowNode.childCount; c++) {
      const cellNode = rowNode.child(c)
      const cellPos = tableStart + rowOffset + cellOffset
      if ((cellNode.attrs.textAlign || null) !== align) {
        tr.setNodeMarkup(cellPos, undefined, { ...cellNode.attrs, textAlign: align })
        changed = true
      }
      cellOffset += cellNode.nodeSize
    }
    rowOffset += rowNode.nodeSize
  }
  if (changed) view.dispatch(tr)
  return true
}

export function getActiveTableColumnAlignment(editor: Editor): 'left' | 'center' | 'right' | null {
  if (editor.isDestroyed) return null
  const { state } = editor
  const cellDepth = findAncestorDepth(state, ['tableCell', 'tableHeader'])
  if (cellDepth < 0) return null
  const align = state.selection.$from.node(cellDepth).attrs.textAlign
  if (align === 'left' || align === 'center' || align === 'right') return align
  return null
}

interface CellSelectionLike {
  forEachCell: (fn: (node: PMNode, pos: number) => void) => void
}

export function isTableCellSelection(
  selection: Selection
): selection is Selection & CellSelectionLike {
  return (
    '$anchorCell' in selection &&
    '$headCell' in selection &&
    typeof (selection as unknown as { forEachCell?: unknown }).forEachCell === 'function'
  )
}

function collectSelectedTableCells(state: EditorState): Array<{ node: PMNode; pos: number }> {
  const { selection } = state
  if (isTableCellSelection(selection)) {
    const cells: Array<{ node: PMNode; pos: number }> = []
    selection.forEachCell((node, pos) => {
      cells.push({ node, pos })
    })
    return cells
  }
  const cellDepth = findAncestorDepth(state, ['tableCell', 'tableHeader'])
  if (cellDepth < 0) return []
  const pos = selection.$from.before(cellDepth)
  const node = selection.$from.node(cellDepth)
  return [{ node, pos }]
}

/** Reads the active table cell's background color (first cell when multiple cells are selected). */
export function getActiveTableCellBg(state: EditorState): string | null {
  const cells = collectSelectedTableCells(state)
  if (cells.length === 0) return null
  return normalizeNoteColorValue(cells[0].node.attrs.cellBg, 'bg')
}

/** Reads the first text node's foreground color inside a CellSelection (for toolbar indicator). */
export function getActiveTableCellTextColor(state: EditorState): string | null {
  const cells = collectSelectedTableCells(state)
  if (cells.length === 0) return null
  let found: string | null = null
  cells[0].node.descendants((child) => {
    if (found) return false
    if (child.isText && child.text) {
      const m = child.marks.find((mark) => mark.type.name === 'textColor')
      if (m) found = normalizeNoteColorValue(m.attrs.color, 'fg')
      return false
    }
    return true
  })
  return found
}

/**
 * Applies or clears text foreground color across the active TextSelection or Table CellSelection
 * (or the entire active table cell when invoked from the Table Toolbar with collapsed caret).
 */
export function applyTextColor(
  editor: Editor,
  rawColor: string | null,
  options?: { preferTableCell?: boolean }
): boolean {
  if (editor.isDestroyed || !editor.isEditable) return false
  const view = getMountedEditorView(editor)
  if (!view) return false
  const { state } = editor
  const markType = state.schema.marks.textColor
  if (!markType) return false

  const color = rawColor ? normalizeNoteColorValue(rawColor, 'fg') : null
  const mark = color ? markType.create({ color }) : null
  const { selection } = state
  const tr = state.tr

  if (isTableCellSelection(selection) || (options?.preferTableCell && selection.empty)) {
    const cells = collectSelectedTableCells(state)
    if (cells.length === 0) return false
    for (const { node, pos } of cells) {
      const from = pos + 1
      const to = pos + node.nodeSize - 1
      if (to <= from) continue
      if (mark) tr.addMark(from, to, mark)
      else tr.removeMark(from, to, markType)
    }
    view.dispatch(tr)
    focusViewWithoutScroll(view)
    return true
  }

  if (selection.empty) {
    if (mark) tr.addStoredMark(mark)
    else tr.removeStoredMark(markType)
    view.dispatch(tr)
    focusViewWithoutScroll(view)
    return true
  }

  if (mark) tr.addMark(selection.from, selection.to, mark)
  else tr.removeMark(selection.from, selection.to, markType)
  view.dispatch(tr)
  focusViewWithoutScroll(view)
  return true
}

/**
 * Applies or clears background color:
 * - On Table CellSelection (or when invoked from Table Toolbar): fills whole table cell(s) (`cellBg`).
 * - On normal text selection: sets/clears inline `textBg` highlight mark.
 */
export function applyTextBackground(
  editor: Editor,
  rawBg: string | null,
  options?: { preferTableCell?: boolean }
): boolean {
  if (editor.isDestroyed || !editor.isEditable) return false
  const view = getMountedEditorView(editor)
  if (!view) return false
  const { state } = editor
  const bg = rawBg ? normalizeNoteColorValue(rawBg, 'bg') : null
  const { selection } = state
  const tr = state.tr

  if (isTableCellSelection(selection) || options?.preferTableCell) {
    const cells = collectSelectedTableCells(state)
    if (cells.length === 0) return false
    let changed = false
    for (const { node, pos } of cells) {
      const prev = normalizeNoteColorValue(node.attrs.cellBg, 'bg')
      if (prev !== bg) {
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, cellBg: bg })
        changed = true
      }
    }
    if (changed) view.dispatch(tr)
    focusViewWithoutScroll(view)
    return true
  }

  const markType = state.schema.marks.textBg
  if (!markType) return false
  const mark = bg ? markType.create({ bg }) : null
  if (selection.empty) {
    if (mark) tr.addStoredMark(mark)
    else tr.removeStoredMark(markType)
    view.dispatch(tr)
    focusViewWithoutScroll(view)
    return true
  }

  if (mark) tr.addMark(selection.from, selection.to, mark)
  else tr.removeMark(selection.from, selection.to, markType)
  view.dispatch(tr)
  focusViewWithoutScroll(view)
  return true
}

/**
 * Clears all inline marks across the active TextSelection (or clears all inline marks + `cellBg`
 * across selected table cells when a Table CellSelection is active) in one undoable transaction.
 */
export function clearInlineFormatting(editor: Editor): boolean {
  if (editor.isDestroyed || !editor.isEditable) return false
  const view = getMountedEditorView(editor)
  if (!view) return false
  const { state } = editor
  const { selection } = state
  const tr = state.tr

  if (isTableCellSelection(selection)) {
    const cells = collectSelectedTableCells(state)
    if (cells.length === 0) return false
    for (const { node, pos } of cells) {
      const from = pos + 1
      const to = pos + node.nodeSize - 1
      if (to > from) {
        tr.removeMark(from, to)
      }
      if (normalizeNoteColorValue(node.attrs.cellBg, 'bg') !== null) {
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, cellBg: null })
      }
    }
    tr.setStoredMarks([])
    view.dispatch(tr)
    focusViewWithoutScroll(view)
    return true
  }

  if (selection.empty) {
    tr.setStoredMarks([])
    view.dispatch(tr)
    focusViewWithoutScroll(view)
    return true
  }

  tr.removeMark(selection.from, selection.to)
  tr.setStoredMarks([])
  view.dispatch(tr)
  focusViewWithoutScroll(view)
  return true
}

export interface FormatBrushPayload {
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  highlight: boolean
  code: boolean
  textColor: string | null
  textBg: string | null
  cellBg: string | null
  fromTableCell: boolean
}

const BRUSHABLE_MARK_NAMES = [
  'bold',
  'italic',
  'underline',
  'strike',
  'highlight',
  'code',
  'textColor',
  'textBg'
] as const

/**
 * Captures the inline marks (and table `cellBg` when inside a table cell) from the active selection.
 */
export function captureFormatBrush(state: EditorState): FormatBrushPayload {
  const { selection } = state
  const inCellSel = isTableCellSelection(selection)
  const cellDepth = findAncestorDepth(state, ['tableCell', 'tableHeader'])
  const fromTableCell = inCellSel || cellDepth > 0
  const cellBg = fromTableCell ? getActiveTableCellBg(state) : null

  let marks = selection.$from.marks()
  if (!selection.empty) {
    state.doc.nodesBetween(selection.from, selection.to, (node) => {
      if (node.isText && node.text?.trim()) {
        marks = node.marks
        return false
      }
      return true
    })
  }

  const out: FormatBrushPayload = {
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    highlight: false,
    code: false,
    textColor: null,
    textBg: null,
    cellBg,
    fromTableCell
  }
  for (const m of marks) {
    const name = m.type.name
    if (name === 'bold') out.bold = true
    else if (name === 'italic') out.italic = true
    else if (name === 'underline') out.underline = true
    else if (name === 'strike') out.strike = true
    else if (name === 'highlight') out.highlight = true
    else if (name === 'code') out.code = true
    else if (name === 'textColor') out.textColor = normalizeNoteColorValue(m.attrs.color, 'fg')
    else if (name === 'textBg') out.textBg = normalizeNoteColorValue(m.attrs.bg, 'bg')
  }
  return out
}

/**
 * Applies a captured FormatBrushPayload onto the current TextSelection or Table CellSelection
 * (preserving existing hyperlink `link` marks while replacing typography/color marks) in one undoable transaction.
 */
export function applyFormatBrush(editor: Editor, brush: FormatBrushPayload): boolean {
  if (editor.isDestroyed || !editor.isEditable) return false
  const view = getMountedEditorView(editor)
  if (!view) return false
  const { state } = editor
  const { selection, schema } = state
  const tr = state.tr

  const buildMarks = () => {
    const list = []
    if (brush.code && schema.marks.code) {
      list.push(schema.marks.code.create())
      return list
    }
    if (brush.bold && schema.marks.bold) list.push(schema.marks.bold.create())
    if (brush.italic && schema.marks.italic) list.push(schema.marks.italic.create())
    if (brush.underline && schema.marks.underline) list.push(schema.marks.underline.create())
    if (brush.strike && schema.marks.strike) list.push(schema.marks.strike.create())
    if (brush.highlight && schema.marks.highlight) list.push(schema.marks.highlight.create())
    if (brush.textColor && schema.marks.textColor) {
      list.push(schema.marks.textColor.create({ color: brush.textColor }))
    }
    if (brush.textBg && schema.marks.textBg) {
      list.push(schema.marks.textBg.create({ bg: brush.textBg }))
    }
    return list
  }

  const applyMarksToRange = (from: number, to: number) => {
    if (to <= from) return
    for (const name of BRUSHABLE_MARK_NAMES) {
      const mt = schema.marks[name]
      if (mt) tr.removeMark(from, to, mt)
    }
    for (const mk of buildMarks()) {
      tr.addMark(from, to, mk)
    }
  }

  if (isTableCellSelection(selection)) {
    const cells = collectSelectedTableCells(state)
    if (cells.length === 0) return false
    for (const { node, pos } of cells) {
      applyMarksToRange(pos + 1, pos + node.nodeSize - 1)
      if (brush.fromTableCell) {
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, cellBg: brush.cellBg })
      }
    }
    view.dispatch(tr)
    focusViewWithoutScroll(view)
    return true
  }

  if (selection.empty) {
    // Clicking inside a table cell when the brush was copied from a table cell applies cellBg + cell text style
    const cellDepth = findAncestorDepth(state, ['tableCell', 'tableHeader'])
    if (brush.fromTableCell && cellDepth > 0) {
      const pos = selection.$from.before(cellDepth)
      const node = selection.$from.node(cellDepth)
      applyMarksToRange(pos + 1, pos + node.nodeSize - 1)
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, cellBg: brush.cellBg })
      view.dispatch(tr)
      focusViewWithoutScroll(view)
      return true
    }
    return false
  }

  applyMarksToRange(selection.from, selection.to)
  view.dispatch(tr)
  focusViewWithoutScroll(view)
  return true
}

// ==================== Table Productivity (Cell Summary, Row/Col Move, Column Sort) ====================

const SINGLE_CELL_NUMBER_RE =
  /^[+-]?\s*(?:[¥￥$€£]\s*)?\d[\d,]*(?:\.\d+)?(?:\s*(?:%|元|万|人天|天|h|hr|hrs|小时|个|件|单|次|条|项|kg|g|ms|s))?$/i

const ADDITIVE_CELL_EXPR_RE =
  /^\s*(?:[+-]\s*)?(?:[¥￥$€£]\s*)?\d[\d,]*(?:\.\d+)?(?:\s*(?:\+\s*|\s-\s)\s*(?:[¥￥$€£]\s*)?\d[\d,]*(?:\.\d+)?)+(?:\s*(?:元|人天|天|h|小时|个|件|单))?\s*$/i

const SUMMARY_ROW_HEAD_RE = /^(?:总计|合计|总合|汇总|total|sum)$/i
const TABLE_CELL_COLLATOR = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

/**
 * Parses a table cell's display text into a numeric value when the cell represents a number
 * or an explicit additive expression (e.g. `3,700`, `¥ 29,250`, `122 人天`, `900 + 2,400 + 2,400`),
 * while safely rejecting ISO dates (`2026-12-07`), IDs (`702-8353114`), placeholders (`—`), and prose.
 */
export function parseTableCellNumericValue(raw: string): number | null {
  const trimmed = raw.replace(/\u00a0/g, ' ').trim()
  if (!trimmed || trimmed === '-' || trimmed === '—' || trimmed === '--') return null

  if (SINGLE_CELL_NUMBER_RE.test(trimmed)) {
    const isWan = /万\s*$/.test(trimmed)
    const numStr = trimmed
      .replace(/[¥￥$€£,\s]/g, '')
      .replace(/(?:%|元|万|人天|天|hrs?|小时|个|件|单|次|条|项|kg|g|ms|s)$/i, '')
    const val = Number(numStr)
    if (!Number.isFinite(val)) return null
    return isWan ? val * 10_000 : val
  }

  if (ADDITIVE_CELL_EXPR_RE.test(trimmed)) {
    // Reject hyphenated dates/codes where `-` has no surrounding whitespace
    if (/\d-\d/.test(trimmed)) return null
    const cleaned = trimmed
      .replace(/[¥￥$€£,]/g, '')
      .replace(/(?:元|人天|天|h|小时|个|件|单)\s*$/i, '')
      .trim()
    const tokens = cleaned.match(/[+-]?\s*\d+(?:\.\d+)?/g)
    if (!tokens || tokens.length < 2) return null
    let sum = 0
    for (const tok of tokens) {
      const n = Number(tok.replace(/\s+/g, ''))
      if (!Number.isFinite(n)) return null
      sum += n
    }
    return Number(sum.toFixed(6))
  }

  return null
}

function formatTableStatNumber(val: number): string {
  const rounded = Math.round(val * 100) / 100
  return rounded.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2
  })
}

export interface TableSelectionSummary {
  cellCount: number
  numericCount: number
  sum: number
  avg: number
  formattedSum: string
  formattedAvg: string
}

/**
 * Computes live sum / average / count when 2 or more table cells are selected via CellSelection.
 * Returns null for single-cell editing or selections with zero numeric cells so text tables stay uncluttered.
 */
export function computeSelectedTableCellsSummary(
  state: EditorState
): TableSelectionSummary | null {
  if (!isTableCellSelection(state.selection)) return null
  const cells = collectSelectedTableCells(state)
  if (cells.length < 2) return null
  let sum = 0
  let numericCount = 0
  for (const { node } of cells) {
    const num = parseTableCellNumericValue(node.textContent)
    if (num !== null) {
      sum += num
      numericCount++
    }
  }
  if (numericCount === 0) return null
  const cleanSum = Number(sum.toFixed(6))
  const avg = Number((cleanSum / numericCount).toFixed(6))
  return {
    cellCount: cells.length,
    numericCount,
    sum: cleanSum,
    avg,
    formattedSum: formatTableStatNumber(cleanSum),
    formattedAvg: formatTableStatNumber(avg)
  }
}

function isUniformRectangularTable(tableNode: PMNode): boolean {
  if (tableNode.childCount < 1) return false
  const cols = tableNode.child(0).childCount
  if (cols < 1) return false
  for (let r = 0; r < tableNode.childCount; r++) {
    const row = tableNode.child(r)
    if (row.childCount !== cols) return false
    for (let c = 0; c < cols; c++) {
      const cell = row.child(c)
      if ((Number(cell.attrs.colspan) || 1) !== 1 || (Number(cell.attrs.rowspan) || 1) !== 1) {
        return false
      }
    }
  }
  return true
}

function resolveActiveTableCoords(state: EditorState): {
  tableNode: PMNode
  tablePos: number
  rowIdx: number
  colIdx: number
  relCellOffset: number
} | null {
  const { selection } = state
  const $probe =
    isTableCellSelection(selection) && '$anchorCell' in selection
      ? ((selection as unknown as { $anchorCell: typeof selection.$from }).$anchorCell ??
        selection.$from)
      : selection.$from
  let tableDepth = -1
  for (let d = $probe.depth; d > 0; d--) {
    if ($probe.node(d).type.name === 'table') {
      tableDepth = d
      break
    }
  }
  if (tableDepth < 0 || $probe.depth < tableDepth + 1) return null
  const tableNode = $probe.node(tableDepth)
  const tablePos = $probe.before(tableDepth)
  const rowIdx = $probe.index(tableDepth)
  const colIdx = $probe.index(tableDepth + 1)
  if (
    rowIdx < 0 ||
    rowIdx >= tableNode.childCount ||
    colIdx < 0 ||
    colIdx >= tableNode.child(rowIdx).childCount
  ) {
    return null
  }
  const cellNode = tableNode.child(rowIdx).child(colIdx)
  let relCellOffset = Math.min(2, Math.max(1, cellNode.nodeSize - 1))
  if (!isTableCellSelection(selection) && selection.$from.depth >= tableDepth + 2) {
    const cellPos = selection.$from.before(tableDepth + 2)
    relCellOffset = Math.max(1, Math.min(cellNode.nodeSize - 1, selection.from - cellPos))
  }
  return { tableNode, tablePos, rowIdx, colIdx, relCellOffset }
}

function computeTableCellStartPos(
  tablePos: number,
  tableNode: PMNode,
  targetRow: number,
  targetCol: number
): number {
  let pos = tablePos + 1
  for (let r = 0; r < targetRow; r++) {
    pos += tableNode.child(r).nodeSize
  }
  pos += 1
  const rowNode = tableNode.child(targetRow)
  for (let c = 0; c < targetCol; c++) {
    pos += rowNode.child(c).nodeSize
  }
  return pos
}

/** Moves the active data row up or down (keeping GFM header row 0 fixed) in one undoable transaction. */
export function moveTableRow(editor: Editor, dir: 'up' | 'down'): boolean {
  if (editor.isDestroyed || !editor.isEditable) return false
  const view = getMountedEditorView(editor)
  if (!view) return false
  const coords = resolveActiveTableCoords(editor.state)
  if (!coords || !isUniformRectangularTable(coords.tableNode)) return false
  const { tableNode, tablePos, rowIdx, colIdx, relCellOffset } = coords
  if (rowIdx < 1) return false
  const targetRow = dir === 'up' ? rowIdx - 1 : rowIdx + 1
  if (targetRow < 1 || targetRow >= tableNode.childCount) return false

  const rows: PMNode[] = []
  for (let r = 0; r < tableNode.childCount; r++) rows.push(tableNode.child(r))
  const tmp = rows[rowIdx]
  rows[rowIdx] = rows[targetRow]
  rows[targetRow] = tmp

  const nextTable = tableNode.type.create(tableNode.attrs, rows, tableNode.marks)
  const tr = editor.state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, nextTable)
  const nextCellStart = computeTableCellStartPos(tablePos, nextTable, targetRow, colIdx)
  const nextCell = nextTable.child(targetRow).child(colIdx)
  const caretPos = Math.min(
    tr.doc.content.size,
    nextCellStart + Math.max(1, Math.min(nextCell.nodeSize - 1, relCellOffset))
  )
  tr.setSelection(Selection.near(tr.doc.resolve(caretPos), 1))
  view.dispatch(tr)
  focusViewWithoutScroll(view)
  return true
}

/** Moves the active table column left or right across header & all body rows in one undoable transaction. */
export function moveTableColumn(editor: Editor, dir: 'left' | 'right'): boolean {
  if (editor.isDestroyed || !editor.isEditable) return false
  const view = getMountedEditorView(editor)
  if (!view) return false
  const coords = resolveActiveTableCoords(editor.state)
  if (!coords || !isUniformRectangularTable(coords.tableNode)) return false
  const { tableNode, tablePos, rowIdx, colIdx, relCellOffset } = coords
  const colCount = tableNode.child(0).childCount
  const targetCol = dir === 'left' ? colIdx - 1 : colIdx + 1
  if (targetCol < 0 || targetCol >= colCount) return false

  const rows: PMNode[] = []
  for (let r = 0; r < tableNode.childCount; r++) {
    const row = tableNode.child(r)
    const cells: PMNode[] = []
    for (let c = 0; c < colCount; c++) cells.push(row.child(c))
    const tmp = cells[colIdx]
    cells[colIdx] = cells[targetCol]
    cells[targetCol] = tmp
    rows.push(row.type.create(row.attrs, cells, row.marks))
  }

  const nextTable = tableNode.type.create(tableNode.attrs, rows, tableNode.marks)
  const tr = editor.state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, nextTable)
  const nextCellStart = computeTableCellStartPos(tablePos, nextTable, rowIdx, targetCol)
  const nextCell = nextTable.child(rowIdx).child(targetCol)
  const caretPos = Math.min(
    tr.doc.content.size,
    nextCellStart + Math.max(1, Math.min(nextCell.nodeSize - 1, relCellOffset))
  )
  tr.setSelection(Selection.near(tr.doc.resolve(caretPos), 1))
  view.dispatch(tr)
  focusViewWithoutScroll(view)
  return true
}

function isEmptyTableSortCell(text: string): boolean {
  return !text || text === '-' || text === '—' || text === '--'
}

function compareTableSortTexts(a: string, b: string, dir: 1 | -1): number {
  const aEmpty = isEmptyTableSortCell(a)
  const bEmpty = isEmptyTableSortCell(b)
  if (aEmpty && bEmpty) return 0
  // Keep empty / placeholder cells pinned at the bottom regardless of asc/desc
  if (aEmpty) return 1
  if (bEmpty) return -1

  const aNum = parseTableCellNumericValue(a)
  const bNum = parseTableCellNumericValue(b)
  if (aNum !== null && bNum !== null) {
    return (aNum - bNum) * dir
  }
  return TABLE_CELL_COLLATOR.compare(a, b) * dir
}

/**
 * Sorts data rows by the active column (numeric-aware + `zh-CN` natural order), automatically
 * toggling ascending ↔ descending when already sorted ascending, and keeping trailing `总计/合计`
 * summary rows pinned at the bottom.
 */
export function sortTableByActiveColumn(editor: Editor): 'asc' | 'desc' | false {
  if (editor.isDestroyed || !editor.isEditable) return false
  const view = getMountedEditorView(editor)
  if (!view) return false
  const coords = resolveActiveTableCoords(editor.state)
  if (!coords || !isUniformRectangularTable(coords.tableNode)) return false
  const { tableNode, tablePos, rowIdx, colIdx, relCellOffset } = coords
  if (tableNode.childCount < 3) return false

  const headerRow = tableNode.child(0)
  const lastIdx = tableNode.childCount - 1
  const lastRowFirstText = tableNode.child(lastIdx).child(0).textContent.trim()
  const pinSummaryTail = tableNode.childCount >= 4 && SUMMARY_ROW_HEAD_RE.test(lastRowFirstText)
  const sortableEnd = pinSummaryTail ? lastIdx - 1 : lastIdx
  if (sortableEnd < 2) return false

  const items: Array<{ row: PMNode; origRowIdx: number; text: string }> = []
  for (let r = 1; r <= sortableEnd; r++) {
    const row = tableNode.child(r)
    items.push({ row, origRowIdx: r, text: row.child(colIdx).textContent.trim() })
  }

  const ascSorted = [...items].sort((x, y) => compareTableSortTexts(x.text, y.text, 1))
  const alreadyAsc = ascSorted.every((item, i) => item.origRowIdx === items[i].origRowIdx)
  const chosenDir: 'asc' | 'desc' = alreadyAsc ? 'desc' : 'asc'
  const finalItems =
    chosenDir === 'asc'
      ? ascSorted
      : [...items].sort((x, y) => compareTableSortTexts(x.text, y.text, -1))

  const rows: PMNode[] = [headerRow, ...finalItems.map((it) => it.row)]
  if (pinSummaryTail) {
    rows.push(tableNode.child(lastIdx))
  }

  let nextActiveRow = rowIdx
  if (rowIdx >= 1 && rowIdx <= sortableEnd) {
    const movedIdx = finalItems.findIndex((it) => it.origRowIdx === rowIdx)
    if (movedIdx >= 0) nextActiveRow = movedIdx + 1
  }

  const nextTable = tableNode.type.create(tableNode.attrs, rows, tableNode.marks)
  const tr = editor.state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, nextTable)
  const nextCellStart = computeTableCellStartPos(tablePos, nextTable, nextActiveRow, colIdx)
  const nextCell = nextTable.child(nextActiveRow).child(colIdx)
  const caretPos = Math.min(
    tr.doc.content.size,
    nextCellStart + Math.max(1, Math.min(nextCell.nodeSize - 1, relCellOffset))
  )
  tr.setSelection(Selection.near(tr.doc.resolve(caretPos), 1))
  view.dispatch(tr)
  focusViewWithoutScroll(view)
  return chosenDir
}

// ==================== Scoped Partial-Selection Block Formatting ====================

const SPLITTABLE_TEXTBLOCKS = new Set(['paragraph', 'heading'])

function trimFragmentHardBreaks(
  fragment: Fragment,
  side: 'start' | 'end' | 'both'
): Fragment {
  let start = 0
  let end = fragment.childCount
  if (side === 'start' || side === 'both') {
    while (start < end && fragment.child(start).type.name === 'hardBreak') {
      start++
    }
  }
  if (side === 'end' || side === 'both') {
    while (end > start && fragment.child(end - 1).type.name === 'hardBreak') {
      end--
    }
  }
  if (start === 0 && end === fragment.childCount) return fragment
  const kept: PMNode[] = []
  for (let i = start; i < end; i++) {
    kept.push(fragment.child(i))
  }
  return Fragment.fromArray(kept)
}

function hasMeaningfulFragmentContent(fragment: Fragment): boolean {
  let found = false
  fragment.forEach((child) => {
    if (found) return
    if (child.type.name === 'hardBreak') return
    if (child.isText) {
      if ((child.text || '').trim().length > 0) found = true
    } else {
      found = true
    }
  })
  return found
}

/**
 * Isolates a partial text selection (or a single `<br>`-separated visual line) into its own
 * sibling block(s) inside `tr` BEFORE running block-level formatting (Heading, Blockquote, List).
 * Prevents selecting one line / phrase inside a paragraph (or `<br>`-joined lines) from
 * accidentally converting all unselected surrounding text into a heading/list!
 */
export function isolateSelectionForBlockFormat(tr: Transaction, state: EditorState): boolean {
  const { selection } = state
  if (!(selection instanceof TextSelection)) return false

  const { from, to, empty, $from, $to } = selection

  // Case 1: Collapsed cursor inside a paragraph/heading containing `<br>` hardBreaks -> isolate current visual line
  if (empty) {
    const parent = $from.parent
    if (!SPLITTABLE_TEXTBLOCKS.has(parent.type.name) || $from.depth < 1) return false

    const breakRanges: Array<{ start: number; end: number }> = []
    parent.forEach((child, offset) => {
      if (child.type.name === 'hardBreak') {
        breakRanges.push({ start: offset, end: offset + child.nodeSize })
      }
    })
    if (breakRanges.length === 0) return false

    const cursorOff = $from.parentOffset
    let lineStart = 0
    let lineEnd = parent.content.size
    for (const br of breakRanges) {
      if (br.end <= cursorOff) lineStart = br.end
      if (br.start >= cursorOff) {
        lineEnd = br.start
        break
      }
    }

    const beforeFrag = trimFragmentHardBreaks(parent.content.cut(0, lineStart), 'end')
    const midFrag = parent.content.cut(lineStart, lineEnd)
    const afterFrag = trimFragmentHardBreaks(parent.content.cut(lineEnd, parent.content.size), 'start')

    const blockBefore = $from.before()
    const blockAfter = $from.after()
    const nodes: PMNode[] = []
    let midNodeStart = blockBefore

    if (beforeFrag.size > 0) {
      const bNode = parent.type.create(parent.attrs, beforeFrag)
      nodes.push(bNode)
      midNodeStart += bNode.nodeSize
    }
    const midNode = parent.type.create(parent.attrs, midFrag)
    nodes.push(midNode)
    if (afterFrag.size > 0) {
      nodes.push(parent.type.create(parent.attrs, afterFrag))
    }

    tr.replaceWith(blockBefore, blockAfter, nodes)
    const nextCursor = midNodeStart + 1 + Math.max(0, Math.min(cursorOff - lineStart, midNode.content.size))
    tr.setSelection(TextSelection.create(tr.doc, nextCursor))
    return true
  }

  // Case 2: Range selection inside a single paragraph/heading -> split out unselected prefix / suffix
  if ($from.sameParent($to)) {
    const parent = $from.parent
    if (!SPLITTABLE_TEXTBLOCKS.has(parent.type.name) || $from.depth < 1) return false

    const startOff = $from.parentOffset
    const endOff = $to.parentOffset
    const beforeFrag = trimFragmentHardBreaks(parent.content.cut(0, startOff), 'end')
    const selFrag = trimFragmentHardBreaks(parent.content.cut(startOff, endOff), 'both')
    const afterFrag = trimFragmentHardBreaks(parent.content.cut(endOff, parent.content.size), 'start')

    if (selFrag.size === 0) return false
    const hasBefore = hasMeaningfulFragmentContent(beforeFrag)
    const hasAfter = hasMeaningfulFragmentContent(afterFrag)
    if (!hasBefore && !hasAfter) return false

    const blockBefore = $from.before()
    const blockAfter = $from.after()
    const nodes: PMNode[] = []
    let midNodeStart = blockBefore

    if (hasBefore) {
      const bNode = parent.type.create(parent.attrs, beforeFrag)
      nodes.push(bNode)
      midNodeStart += bNode.nodeSize
    }
    const midNode = parent.type.create(parent.attrs, selFrag)
    nodes.push(midNode)
    if (hasAfter) {
      nodes.push(parent.type.create(parent.attrs, afterFrag))
    }

    tr.replaceWith(blockBefore, blockAfter, nodes)
    tr.setSelection(
      TextSelection.create(tr.doc, midNodeStart + 1, midNodeStart + 1 + midNode.content.size)
    )
    return true
  }

  // Case 3: Multi-block range selection where start and/or end lands mid-block
  let changed = false
  let nextFrom = from
  let nextTo = to

  // Split end block first so earlier offsets stay intact
  if (
    SPLITTABLE_TEXTBLOCKS.has($to.parent.type.name) &&
    $to.depth >= 1 &&
    $to.parentOffset > 0 &&
    $to.parentOffset < $to.parent.content.size
  ) {
    const endParent = $to.parent
    const keepFrag = trimFragmentHardBreaks(endParent.content.cut(0, $to.parentOffset), 'end')
    const afterFrag = trimFragmentHardBreaks(
      endParent.content.cut($to.parentOffset, endParent.content.size),
      'start'
    )
    if (keepFrag.size > 0 && hasMeaningfulFragmentContent(afterFrag)) {
      const endBefore = $to.before()
      const endAfter = $to.after()
      const keepNode = endParent.type.create(endParent.attrs, keepFrag)
      const afterNode = endParent.type.create(endParent.attrs, afterFrag)
      tr.replaceWith(endBefore, endAfter, [keepNode, afterNode])
      nextTo = endBefore + 1 + keepNode.content.size
      changed = true
    }
  }

  // Re-resolve start block after optional end split
  const $start = tr.doc.resolve(nextFrom)
  if (
    SPLITTABLE_TEXTBLOCKS.has($start.parent.type.name) &&
    $start.depth >= 1 &&
    $start.parentOffset > 0 &&
    $start.parentOffset < $start.parent.content.size
  ) {
    const startParent = $start.parent
    const beforeFrag = trimFragmentHardBreaks(startParent.content.cut(0, $start.parentOffset), 'end')
    const keepFrag = trimFragmentHardBreaks(
      startParent.content.cut($start.parentOffset, startParent.content.size),
      'start'
    )
    if (hasMeaningfulFragmentContent(beforeFrag) && keepFrag.size > 0) {
      const startBefore = $start.before()
      const startAfter = $start.after()
      const beforeNode = startParent.type.create(startParent.attrs, beforeFrag)
      const keepNode = startParent.type.create(startParent.attrs, keepFrag)
      const beforeMapIdx = tr.steps.length
      tr.replaceWith(startBefore, startAfter, [beforeNode, keepNode])
      nextFrom = startBefore + beforeNode.nodeSize + 1
      nextTo = tr.mapping.slice(beforeMapIdx).map(nextTo)
      changed = true
    }
  }

  if (changed) {
    tr.setSelection(TextSelection.create(tr.doc, nextFrom, Math.max(nextFrom, nextTo)))
  }
  return changed
}

export type ScopedBlockFormatAction =
  | 'paragraph'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4'
  | 'blockquote'
  | 'bulletList'
  | 'orderedList'
  | 'taskList'

/**
 * Applies a block-level format cleanly to ONLY the selected range (or visual line),
 * isolating unselected text before/after in the same atomic undoable transaction.
 */
export function applyScopedBlockFormat(
  editor: Editor | null | undefined,
  action: ScopedBlockFormatAction
): boolean {
  if (!editor || editor.isDestroyed) return false
  const view = getMountedEditorView(editor)
  if (!view) return false
  focusViewWithoutScroll(view)
  return editor
    .chain()
    .focus(null, { scrollIntoView: false })
    .command(({ tr, state, commands }) => {
      isolateSelectionForBlockFormat(tr, state)
      let ok = false
      switch (action) {
        case 'paragraph':
          ok = commands.setParagraph()
          break
        case 'h1':
          ok = commands.toggleHeading({ level: 1 })
          break
        case 'h2':
          ok = commands.toggleHeading({ level: 2 })
          break
        case 'h3':
          ok = commands.toggleHeading({ level: 3 })
          break
        case 'h4':
          ok = commands.toggleHeading({ level: 4 })
          break
        case 'blockquote':
          ok = commands.toggleBlockquote()
          break
        case 'bulletList':
          ok = commands.toggleBulletList()
          break
        case 'orderedList':
          ok = commands.toggleOrderedList()
          break
        case 'taskList':
          ok = commands.toggleTaskList()
          break
      }
      // If the block format itself is rejected by schema (e.g. heading on taskItem's first child),
      // abort the entire transaction so we never leave behind a stray paragraph split.
      if (!ok) {
        tr.setMeta('preventDispatch', true)
      }
      return ok
    })
    .run()
}

/**
 * High-priority unified block keyboard extension (priority 200) so it runs cleanly BEFORE
 * Tiptap's default Keymap (`liftEmptyBlock`), HardBreak (`Mod-Enter`), Blockquote (`Backspace`),
 * and CodeBlock (`Backspace` pos===1 / `exitOnTripleEnter`).
 */
export const UnifiedBlockKeymapExtension = Extension.create({
  name: 'mvUnifiedBlockKeymap',
  priority: 200,

  addKeyboardShortcuts() {
    return {
      Enter: () => {
        if (handleCodeBlockEnter(this.editor)) return true
        if (handleContainerEnter(this.editor)) return true
        return false
      },
      'Shift-Enter': () => {
        if (isComposing(this.editor)) return false
        const { state, view } = this.editor
        if (state.selection.$from.parent.type.name === 'codeBlock') {
          const { from, to } = state.selection
          view.dispatch(state.tr.insertText('\n', from, to).scrollIntoView())
          return true
        }
        return false
      },
      'Mod-Enter': () => handleContainerModEnter(this.editor),
      'Mod-Shift-\\': () => clearInlineFormatting(this.editor),
      'Mod-Shift-ArrowUp': () => moveCurrentBlock(this.editor, 'up'),
      'Mod-Shift-ArrowDown': () => moveCurrentBlock(this.editor, 'down'),
      'Alt-ArrowUp': () => moveCurrentBlock(this.editor, 'up'),
      'Alt-ArrowDown': () => moveCurrentBlock(this.editor, 'down'),
      Backspace: () => {
        if (handleCodeBlockBackspace(this.editor)) return true
        if (handleCardBackspace(this.editor)) return true
        if (handleBlockquoteBackspace(this.editor)) return true
        return false
      },
      'Mod-a': () => {
        if (isComposing(this.editor)) return false
        const depth = findAncestorDepth(this.editor.state, [
          'codeBlock',
          'tableCell',
          'tableHeader',
          'callout',
          'detailsBlock',
          'blockquote'
        ])
        if (depth > 0) {
          return selectAncestorContentFirst(this.editor, depth)
        }
        return false
      },
      ArrowUp: () => handleBlockBoundaryArrow(this.editor, 'up'),
      ArrowDown: () => handleBlockBoundaryArrow(this.editor, 'down')
    }
  }
})
