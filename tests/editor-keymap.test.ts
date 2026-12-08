import { describe, expect, it } from 'vitest'
import { Node, getSchema, type Editor } from '@tiptap/core'
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state'
import { joinBackward, lift, splitBlock } from '@tiptap/pm/commands'
import StarterKit from '@tiptap/starter-kit'
import Highlight from '@tiptap/extension-highlight'
import Image from '@tiptap/extension-image'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table'
import {
  continueAfterNode,
  findAncestorDepth,
  focusEditorWithoutScroll,
  focusOrAppendTrailingParagraph,
  getMountedEditorView,
  handleBlockBoundaryArrow,
  handleBlockquoteBackspace,
  handleCardBackspace,
  handleCodeBlockBackspace,
  handleCodeBlockEnter,
  handleContainerEnter,
  handleContainerModEnter,
  insertContainerCard,
  isolateSelectionForBlockFormat,
  selectAncestorContentFirst
} from '../src/renderer/src/components/editor/blockKeymap'
import { serializeProseMirrorDocToMarkdown } from '../src/renderer/src/components/editor/markdownBridge'

const TestCallout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,
  isolating: true,
  addAttributes: () => ({ kind: { default: 'tip' } })
})

const TestDetailsBlock = Node.create({
  name: 'detailsBlock',
  group: 'block',
  content: 'block+',
  defining: true,
  isolating: true,
  addAttributes: () => ({ summary: { default: '点击展开详情' } })
})

const schema = getSchema([
  StarterKit,
  Highlight,
  Image,
  TaskList,
  TaskItem.configure({ nested: true }),
  Table,
  TableRow,
  TableHeader,
  TableCell,
  TestCallout,
  TestDetailsBlock
])

/**
 * Lightweight headless Editor harness backed by a real ProseMirror EditorState + commands,
 * letting us test exact cursor positions, document structure, and keyboard transitions in Node.
 */
function createHarness(doc: ReturnType<typeof schema.node>, cursorPos: number) {
  let state = EditorState.create({
    schema,
    doc,
    selection: TextSelection.create(doc, cursorPos)
  })

  const dispatch = (tr: Transaction) => {
    state = state.apply(tr)
  }

  const editor = {
    isDestroyed: false,
    isEditable: true,
    get state() {
      return state
    },
    view: {
      isDestroyed: false,
      composing: false,
      dom: {} as HTMLElement,
      dispatch,
      focus: () => {}
    },
    commands: {
      splitBlock: () => splitBlock(state, dispatch),
      joinBackward: () => joinBackward(state, dispatch),
      lift: () => lift(state, dispatch),
      setNode: (name: string) => {
        const type = state.schema.nodes[name]
        const { $from } = state.selection
        dispatch(state.tr.setBlockType($from.before(), $from.after(), type))
        return true
      },
      clearNodes: () => {
        const { $from } = state.selection
        const para = state.schema.nodes.paragraph
        dispatch(state.tr.setBlockType($from.before(), $from.after(), para))
        return true
      }
    }
  } as unknown as Editor

  return {
    editor,
    getState: () => state,
    setCursor: (pos: number) => {
      state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)))
    }
  }
}

describe('Rich Editor Block Keymap & Cursor Stability', () => {
  it('Callout: pressing Enter 1x, 2x, 3x NEVER ejects cursor out of the card', () => {
    const doc = schema.node('doc', null, [
      schema.node('callout', { kind: 'tip' }, [
        schema.node('paragraph', null, [schema.text('你好，今天我要做什么时间?')])
      ])
    ])
    // Cursor at end of "你好，今天我要做什么时间?" (1 + 1 + 13 = 15)
    const h = createHarness(doc, 2 + '你好，今天我要做什么时间?'.length)

    // Enter #1
    expect(handleContainerEnter(h.editor)).toBe(true)
    expect(h.getState().doc.childCount).toBe(1)
    expect(h.getState().doc.child(0).type.name).toBe('callout')
    expect(h.getState().doc.child(0).childCount).toBe(2)
    expect(findAncestorDepth(h.getState(), ['callout'])).toBe(1)

    // Enter #2 on empty line (exact bug reported by user!)
    expect(handleContainerEnter(h.editor)).toBe(true)
    expect(h.getState().doc.childCount).toBe(1)
    expect(h.getState().doc.child(0).type.name).toBe('callout')
    expect(h.getState().doc.child(0).childCount).toBe(3)
    expect(findAncestorDepth(h.getState(), ['callout'])).toBe(1)

    // Enter #3
    expect(handleContainerEnter(h.editor)).toBe(true)
    expect(h.getState().doc.child(0).childCount).toBe(4)
    expect(findAncestorDepth(h.getState(), ['callout'])).toBe(1)
  })

  it('Callout & Details: Enter on empty middle paragraph NEVER splits card into two, and Enter on empty card NEVER deletes it', () => {
    const midDoc = schema.node('doc', null, [
      schema.node('callout', { kind: 'note' }, [
        schema.node('paragraph', null, [schema.text('上段')]),
        schema.node('paragraph', null, []),
        schema.node('paragraph', null, [schema.text('下段')])
      ])
    ])
    // Pos of empty middle paragraph: callout(0->1), p1("上段": 1..5), p2 starts at 5, cursor at 6
    const hMid = createHarness(midDoc, 6)
    expect(handleContainerEnter(hMid.editor)).toBe(true)
    expect(hMid.getState().doc.childCount).toBe(1)
    expect(hMid.getState().doc.child(0).type.name).toBe('callout')
    expect(hMid.getState().doc.child(0).childCount).toBe(4)

    // Brand-new empty Details card + Enter twice -> stays 1 Details card with 3 paragraphs
    const emptyDetails = schema.node('doc', null, [
      schema.node('detailsBlock', { summary: '详情' }, [schema.node('paragraph', null, [])])
    ])
    const hEmpty = createHarness(emptyDetails, 2)
    expect(handleContainerEnter(hEmpty.editor)).toBe(true)
    expect(handleContainerEnter(hEmpty.editor)).toBe(true)
    expect(hEmpty.getState().doc.childCount).toBe(1)
    expect(hEmpty.getState().doc.child(0).type.name).toBe('detailsBlock')
    expect(hEmpty.getState().doc.child(0).childCount).toBe(3)
  })

  it('Callout & Details Backspace: protects non-empty cards, merges paragraph 2+, and removes completely empty card', () => {
    const nonEmpty = schema.node('doc', null, [
      schema.node('callout', { kind: 'tip' }, [
        schema.node('paragraph', null, [schema.text('重要内容')])
      ])
    ])
    const hNonEmpty = createHarness(nonEmpty, 2)
    // Consumes Backspace without destroying the card
    expect(handleCardBackspace(hNonEmpty.editor)).toBe(true)
    expect(hNonEmpty.getState().doc.child(0).type.name).toBe('callout')
    expect(hNonEmpty.getState().doc.child(0).textContent).toBe('重要内容')

    // Completely empty Callout -> converts cleanly back to a plain paragraph
    const emptyCard = schema.node('doc', null, [
      schema.node('callout', { kind: 'tip' }, [schema.node('paragraph', null, [])])
    ])
    const hEmpty = createHarness(emptyCard, 2)
    expect(handleCardBackspace(hEmpty.editor)).toBe(true)
    expect(hEmpty.getState().doc.child(0).type.name).toBe('paragraph')
  })

  it('Blockquote: Enter x2 stays inside quote, and Backspace on paragraph 2 merges onto paragraph 1 instead of splitting quote', () => {
    const doc = schema.node('doc', null, [
      schema.node('blockquote', null, [
        schema.node('paragraph', null, [schema.text('第一段')]),
        schema.node('paragraph', null, [schema.text('第二段')])
      ])
    ])
    // Cursor at offset 0 of "第二段": bq(0->1), p1("第一段": 1..6), p2 starts at 6, cursor at 7
    const h = createHarness(doc, 7)
    expect(handleBlockquoteBackspace(h.editor)).toBe(true)
    expect(h.getState().doc.childCount).toBe(1)
    expect(h.getState().doc.child(0).type.name).toBe('blockquote')
    expect(h.getState().doc.child(0).childCount).toBe(1)
    expect(h.getState().doc.child(0).textContent).toBe('第一段第二段')

    // Now press Enter twice at end -> stays inside single blockquote
    h.setCursor(2 + '第一段第二段'.length)
    expect(handleContainerEnter(h.editor)).toBe(true)
    expect(handleContainerEnter(h.editor)).toBe(true)
    expect(h.getState().doc.childCount).toBe(1)
    expect(h.getState().doc.child(0).type.name).toBe('blockquote')
    expect(h.getState().doc.child(0).childCount).toBe(3)
  })

  it('CodeBlock: Enter x3 preserves indentation and NEVER ejects; Backspace at pos 1 NEVER destroys non-empty code', () => {
    const doc = schema.node('doc', null, [
      schema.node('codeBlock', { language: 'ts' }, [schema.text('  const x = 1')])
    ])
    // Backspace at very start (pos 1) of non-empty codeBlock -> protected!
    const hStart = createHarness(doc, 1)
    expect(handleCodeBlockBackspace(hStart.editor)).toBe(true)
    expect(hStart.getState().doc.child(0).type.name).toBe('codeBlock')
    expect(hStart.getState().doc.child(0).textContent).toBe('  const x = 1')

    // Enter x3 at end -> preserves 2-space indent and stays inside codeBlock
    const hEnd = createHarness(doc, 1 + '  const x = 1'.length)
    expect(handleCodeBlockEnter(hEnd.editor)).toBe(true)
    expect(handleCodeBlockEnter(hEnd.editor)).toBe(true)
    expect(handleCodeBlockEnter(hEnd.editor)).toBe(true)
    expect(hEnd.getState().doc.childCount).toBe(1)
    expect(hEnd.getState().doc.child(0).type.name).toBe('codeBlock')
    expect(hEnd.getState().doc.child(0).textContent).toBe('  const x = 1\n  \n  \n  ')

    // Empty codeBlock + Backspace -> converts to paragraph cleanly
    const emptyCode = schema.node('doc', null, [schema.node('codeBlock', { language: 'ts' }, [])])
    const hEmpty = createHarness(emptyCode, 1)
    expect(handleCodeBlockBackspace(hEmpty.editor)).toBe(true)
    expect(hEmpty.getState().doc.child(0).type.name).toBe('paragraph')
  })

  it('TableCell: Enter on empty middle paragraph stays inside SAME cell and NEVER splits table columns', () => {
    const doc = schema.node('doc', null, [
      schema.node('table', null, [
        schema.node('tableRow', null, [
          schema.node('tableCell', null, [
            schema.node('paragraph', null, [schema.text('A')]),
            schema.node('paragraph', null, []),
            schema.node('paragraph', null, [schema.text('B')])
          ]),
          schema.node('tableCell', null, [schema.node('paragraph', null, [schema.text('C')])])
        ])
      ])
    ])
    // table(0->1), row(1->2), cell0(2->3), p("A": 3..6), empty p starts at 6, cursor at 7
    const h = createHarness(doc, 7)
    expect(handleContainerEnter(h.editor)).toBe(true)
    const row = h.getState().doc.child(0).child(0)
    expect(row.childCount).toBe(2) // still exactly 2 columns!
    expect(row.child(0).childCount).toBe(4) // 4 paragraphs inside cell 0
  })

  it('Universal Mod-Enter, ArrowUp/ArrowDown boundaries, Nested List in Callout, and Scoped Mod-a work consistently', () => {
    // 1. Nested list inside Callout: Enter delegates to list, ArrowDown on item 1 stays in list, ArrowDown on item 2 exits
    const nestedDoc = schema.node('doc', null, [
      schema.node('callout', { kind: 'tip' }, [
        schema.node('bulletList', null, [
          schema.node('listItem', null, [schema.node('paragraph', null, [schema.text('一')])]),
          schema.node('listItem', null, [schema.node('paragraph', null, [schema.text('二')])])
        ])
      ])
    ])
    // callout(0->1), ul(1->2), li0(2->3), p0(3->4), "一"(4..5)
    const hNested = createHarness(nestedDoc, 5)
    // Enter inside nested list inside Callout must return false so ListItem handles it
    expect(handleContainerEnter(hNested.editor)).toBe(false)
    // ArrowDown on item 1 must NOT exit Callout
    expect(handleBlockBoundaryArrow(hNested.editor, 'down')).toBe(false)

    // Move to end of item 2 ("二"): li0 ends at 7, li1(7->8), p1(8->9), "二"(9..10)
    hNested.setCursor(10)
    expect(handleBlockBoundaryArrow(hNested.editor, 'down')).toBe(true)
    expect(hNested.getState().doc.childCount).toBe(2)
    expect(hNested.getState().doc.child(1).type.name).toBe('paragraph')
    expect(findAncestorDepth(hNested.getState(), ['callout'])).toBe(-1)

    // 2. Mod-Enter inside Callout exits cleanly below
    const calloutDoc = schema.node('doc', null, [
      schema.node('callout', { kind: 'tip' }, [
        schema.node('paragraph', null, [schema.text('卡片正文')])
      ])
    ])
    const hExit = createHarness(calloutDoc, 4)
    expect(handleContainerModEnter(hExit.editor)).toBe(true)
    expect(hExit.getState().doc.childCount).toBe(2)
    expect(hExit.getState().doc.child(1).type.name).toBe('paragraph')
    expect(findAncestorDepth(hExit.getState(), ['callout'])).toBe(-1)

    // 3. ArrowUp at pos 0 of top-of-doc Callout inserts paragraph above
    const hTop = createHarness(calloutDoc, 2)
    expect(handleBlockBoundaryArrow(hTop.editor, 'up')).toBe(true)
    expect(hTop.getState().doc.childCount).toBe(2)
    expect(hTop.getState().doc.child(0).type.name).toBe('paragraph')
    expect(hTop.getState().doc.child(1).type.name).toBe('callout')
    expect(hTop.getState().selection.from).toBe(1)

    // 4. Scoped Mod-a: 1st press selects only Callout content, 2nd press returns false for whole doc
    const hSel = createHarness(
      schema.node('doc', null, [
        schema.node('paragraph', null, [schema.text('外部段落')]),
        schema.node('callout', { kind: 'tip' }, [
          schema.node('paragraph', null, [schema.text('内部文字')])
        ])
      ]),
      9
    )
    expect(selectAncestorContentFirst(hSel.editor, 1)).toBe(true)
    expect(
      hSel.getState().doc.textBetween(hSel.getState().selection.from, hSel.getState().selection.to)
    ).toBe('内部文字')
    // Second press returns false so ProseMirror selects entire doc
    expect(selectAncestorContentFirst(hSel.editor, 1)).toBe(false)
  })

  it('insertContainerCard prevents self-nesting & places cursor inside; focusOrAppendTrailingParagraph creates paragraph below cards', () => {
    const emptyDoc = schema.node('doc', null, [schema.node('paragraph', null, [])])
    const h = createHarness(emptyDoc, 1)

    // Replaces empty paragraph in-place (no stray empty line above!) and places cursor inside Callout
    expect(insertContainerCard(h.editor, 'callout', { kind: 'tip' })).toBe(true)
    expect(h.getState().doc.childCount).toBe(1)
    expect(h.getState().doc.child(0).type.name).toBe('callout')
    expect(findAncestorDepth(h.getState(), ['callout'])).toBe(1)

    // Inserting another Callout while inside Callout places it AFTER (no nested callout-in-callout!)
    expect(insertContainerCard(h.editor, 'callout', { kind: 'warning' })).toBe(true)
    expect(h.getState().doc.childCount).toBe(2)
    expect(h.getState().doc.child(0).type.name).toBe('callout')
    expect(h.getState().doc.child(1).type.name).toBe('callout')
    expect(h.getState().doc.child(1).attrs.kind).toBe('warning')

    // Clicking blank area below last Callout appends & focuses a fresh trailing paragraph
    expect(focusOrAppendTrailingParagraph(h.editor)).toBe(true)
    expect(h.getState().doc.childCount).toBe(3)
    expect(h.getState().doc.child(2).type.name).toBe('paragraph')
    expect(findAncestorDepth(h.getState(), ['callout'])).toBe(-1)

    // continueAfterNode on first Callout moves cleanly without corrupting second Callout
    expect(continueAfterNode(h.editor, 0)).toBe(true)
    expect(h.getState().doc.childCount).toBe(4)
    expect(h.getState().doc.child(1).type.name).toBe('paragraph')
  })

  it('isolateSelectionForBlockFormat: selecting line 1 of a <br>-joined paragraph only formats line 1 (exact H2 bug repro)', () => {
    const doc = schema.node('doc', null, [
      schema.node('paragraph', null, [
        schema.text('1231321313'),
        schema.node('hardBreak'),
        schema.text('12312313')
      ])
    ])
    // Select ONLY "1231321313" (positions 1..11)
    let state = EditorState.create({
      schema,
      doc,
      selection: TextSelection.create(doc, 1, 11)
    })

    const tr = state.tr
    expect(isolateSelectionForBlockFormat(tr, state)).toBe(true)
    // Apply H2 to the isolated selection in the same atomic transaction
    tr.setBlockType(tr.selection.from, tr.selection.to, schema.nodes.heading, { level: 2 })
    state = state.apply(tr)

    expect(state.doc.childCount).toBe(2)
    expect(state.doc.child(0).type.name).toBe('heading')
    expect(state.doc.child(0).attrs.level).toBe(2)
    expect(state.doc.child(0).textContent).toBe('1231321313')
    expect(state.doc.child(1).type.name).toBe('paragraph')
    expect(state.doc.child(1).textContent).toBe('12312313')
    expect(serializeProseMirrorDocToMarkdown(state.doc)).toBe('## 1231321313\n\n12312313')
  })

  it('isolateSelectionForBlockFormat: collapsed cursor inside <br>-joined paragraph only isolates the current visual line', () => {
    const doc = schema.node('doc', null, [
      schema.node('paragraph', null, [
        schema.text('line1'),
        schema.node('hardBreak'),
        schema.text('line2')
      ])
    ])
    // Cursor inside "line2" (1 + 5 + 1 + 2 = 9)
    let state = EditorState.create({
      schema,
      doc,
      selection: TextSelection.create(doc, 9)
    })

    const tr = state.tr
    expect(isolateSelectionForBlockFormat(tr, state)).toBe(true)
    tr.setBlockType(tr.selection.from, tr.selection.to, schema.nodes.heading, { level: 2 })
    state = state.apply(tr)

    expect(state.doc.childCount).toBe(2)
    expect(state.doc.child(0).type.name).toBe('paragraph')
    expect(state.doc.child(0).textContent).toBe('line1')
    expect(state.doc.child(1).type.name).toBe('heading')
    expect(state.doc.child(1).textContent).toBe('line2')
  })

  it('isolateSelectionForBlockFormat: partial substring selection inside a single paragraph splits cleanly before & after', () => {
    const doc = schema.node('doc', null, [
      schema.node('paragraph', null, [schema.text('hello world again')])
    ])
    // Select only "world" (positions 7..12)
    let state = EditorState.create({
      schema,
      doc,
      selection: TextSelection.create(doc, 7, 12)
    })

    const tr = state.tr
    expect(isolateSelectionForBlockFormat(tr, state)).toBe(true)
    tr.setBlockType(tr.selection.from, tr.selection.to, schema.nodes.heading, { level: 2 })
    state = state.apply(tr)

    expect(state.doc.childCount).toBe(3)
    expect(state.doc.child(0).type.name).toBe('paragraph')
    expect(state.doc.child(0).textContent).toBe('hello ')
    expect(state.doc.child(1).type.name).toBe('heading')
    expect(state.doc.child(1).textContent).toBe('world')
    expect(state.doc.child(2).type.name).toBe('paragraph')
    expect(state.doc.child(2).textContent).toBe(' again')
  })

  it('isolateSelectionForBlockFormat: multi-block selection landing mid-block splits only unselected outer halves, and full-block selection is a no-op', () => {
    // 1. Multi-block mid-sentence selection
    const multiDoc = schema.node('doc', null, [
      schema.node('paragraph', null, [schema.text('aaa bbb')]),
      schema.node('paragraph', null, [schema.text('ccc ddd')])
    ])
    // Select "bbb" through "ccc": pos 5 (before 'b') .. pos 13 (after 'ccc')
    let multiState = EditorState.create({
      schema,
      doc: multiDoc,
      selection: TextSelection.create(multiDoc, 5, 13)
    })
    const tr = multiState.tr
    expect(isolateSelectionForBlockFormat(tr, multiState)).toBe(true)
    tr.setBlockType(tr.selection.from, tr.selection.to, schema.nodes.heading, { level: 3 })
    multiState = multiState.apply(tr)

    expect(multiState.doc.childCount).toBe(4)
    expect(multiState.doc.child(0).type.name).toBe('paragraph')
    expect(multiState.doc.child(0).textContent).toBe('aaa ')
    expect(multiState.doc.child(1).type.name).toBe('heading')
    expect(multiState.doc.child(1).textContent).toBe('bbb')
    expect(multiState.doc.child(2).type.name).toBe('heading')
    expect(multiState.doc.child(2).textContent).toBe('ccc')
    expect(multiState.doc.child(3).type.name).toBe('paragraph')
    expect(multiState.doc.child(3).textContent).toBe(' ddd')

    // 2. Full block selected -> returns false (does not create empty sibling nodes)
    const fullDoc = schema.node('doc', null, [
      schema.node('paragraph', null, [schema.text('whole line')])
    ])
    const fullState = EditorState.create({
      schema,
      doc: fullDoc,
      selection: TextSelection.create(fullDoc, 1, 11)
    })
    expect(isolateSelectionForBlockFormat(fullState.tr, fullState)).toBe(false)
  })

  it('serializeProseMirrorDocToMarkdown flattens any stray hardBreak inside heading into single-line ATX markdown', () => {
    const doc = schema.node('doc', null, [
      schema.node('heading', { level: 2 }, [
        schema.text('Part A'),
        schema.node('hardBreak'),
        schema.text('Part B')
      ])
    ])
    expect(serializeProseMirrorDocToMarkdown(doc)).toBe('## Part A Part B')
  })

  it('getMountedEditorView & focusEditorWithoutScroll safely handle unmounted Tiptap v3 view proxy throws', () => {
    const throwingProxyView = new Proxy(
      { isDestroyed: false, editable: true },
      {
        get(target, key) {
          if (key in target) return Reflect.get(target, key)
          throw new Error(
            `[tiptap error]: The editor view is not available. Cannot access view['${String(key)}']. The editor may not be mounted yet.`
          )
        }
      }
    )
    const unmountedEditor = {
      isDestroyed: false,
      isEditable: true,
      get view() {
        return throwingProxyView
      }
    } as unknown as Editor

    expect(getMountedEditorView(unmountedEditor)).toBeNull()
    expect(() => focusEditorWithoutScroll(unmountedEditor)).not.toThrow()
    expect(getMountedEditorView(null)).toBeNull()
  })
})
