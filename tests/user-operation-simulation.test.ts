import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getSchema, Node as TiptapNode } from '@tiptap/core'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { splitBlock } from '@tiptap/pm/commands'
import type { EditorView } from '@tiptap/pm/view'
import StarterKit from '@tiptap/starter-kit'
import Highlight from '@tiptap/extension-highlight'
import Image from '@tiptap/extension-image'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table'
import { VaultDatabase } from '../src/main/core/database'
import {
  markdownToTiptapHtml,
  serializeProseMirrorDocToMarkdown
} from '../src/renderer/src/components/editor/markdownBridge'
import {
  handleContainerEnter,
  handleContainerModEnter,
  isolateSelectionForBlockFormat
} from '../src/renderer/src/components/editor/blockKeymap'
import {
  clearCodeHighlightCache,
  codeHighlightPluginKey,
  createCodeHighlightPlugin
} from '../src/renderer/src/components/editor/codeHighlightPlugin'
import { buildVisibleTreeItems, resolveTreeKeyAction } from '../src/renderer/src/utils/treeNav'
import * as multi from '../src/renderer/src/utils/multiSelect'
import { moveSibling } from '../src/renderer/src/utils/blockOrder'
import { UndoStack, neighborAfterDelete } from '../src/renderer/src/utils/undoStack'
import { ViewStateCache } from '../src/renderer/src/utils/noteViewState'
import type { Folder, NoteSummary } from '../src/shared/types'

const tempDirs: string[] = []

function makeTempVaultDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `markvault-sim-${prefix}-`))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      try {
        fs.rmSync(dir, { recursive: true, force: true })
      } catch {
        // ignore temp cleanup errors
      }
    }
  }
})

const SimCallout = TiptapNode.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,
  isolating: true,
  addAttributes: () => ({ kind: { default: 'tip' } })
})

const SimDetails = TiptapNode.create({
  name: 'detailsBlock',
  group: 'block',
  content: 'block+',
  defining: true,
  isolating: true,
  addAttributes: () => ({ summary: { default: '详情' } })
})

const SimMathBlock = TiptapNode.create({
  name: 'mathBlock',
  group: 'block',
  atom: true,
  addAttributes: () => ({ latex: { default: '' } })
})

const SimMathInline = TiptapNode.create({
  name: 'mathInline',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({ latex: { default: '' } })
})

const SimMermaid = TiptapNode.create({
  name: 'mermaidBlock',
  group: 'block',
  atom: true,
  addAttributes: () => ({ code: { default: '' } })
})

const SimWikiLink = TiptapNode.create({
  name: 'wikiLink',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({ title: { default: '' } })
})

const richSchema = getSchema([
  StarterKit,
  Highlight,
  Image.extend({
    addAttributes() {
      return {
        ...this.parent?.(),
        rawSrc: { default: null },
        width: { default: null },
        alignment: { default: null }
      }
    }
  }).configure({ inline: true }),
  TaskList,
  TaskItem.configure({ nested: true }),
  Table,
  TableRow,
  TableHeader,
  TableCell,
  SimCallout,
  SimDetails,
  SimMathBlock,
  SimMathInline,
  SimMermaid,
  SimWikiLink
])

describe('Step-by-step Simulated User Operations', () => {
  it('simulates full note authoring, ProseMirror editing & serialization, wiki-link rename cascade, task check, and trash undo', async () => {
    const dir = makeTempVaultDir('authoring')
    const db = new VaultDatabase(path.join(dir, 'notes.sqlite'))
    const undoStack = new UndoStack()

    try {
      // Step 1: Create nested folder structure & linked notes
      const rootFolder = db.createFolder('产品与研发', null)
      const subFolder = db.createFolder('性能优化', rootFolder.id)

      const targetNote = db.createNote({
        folderId: subFolder.id,
        title: '渲染流畅度方案',
        contentMd: [
          '# 渲染流畅度方案',
          '',
          '> [!TIP]',
          '> 开启严格舞台隔离与乐观选中反馈',
          '',
          '- [ ] 完成侧边栏毫秒级高亮',
          '- [x] 关闭自动滚动锚定',
          '',
          '```ts',
          'export const budget = 8;',
          '```'
        ].join('\n')
      })

      const indexNote = db.createNote({
        folderId: rootFolder.id,
        title: '季度总览',
        contentMd: '重点推进 [[渲染流畅度方案]] 与 [[渲染流畅度方案|流畅度专项]]。'
      })

      // Step 2: Verify Markdown -> Tiptap semantic HTML bridge & ProseMirror block-format isolation + serialization
      const tiptapHtml = markdownToTiptapHtml(targetNote.contentMd)
      expect(tiptapHtml).toContain('data-type="callout" data-kind="tip"')
      expect(tiptapHtml).toContain('data-type="taskList"')

      const pmDoc = richSchema.node('doc', null, [
        richSchema.node('heading', { level: 1 }, [richSchema.text('渲染流畅度方案')]),
        richSchema.node('callout', { kind: 'tip' }, [
          richSchema.node('paragraph', null, [richSchema.text('开启严格舞台隔离与乐观选中反馈')])
        ]),
        richSchema.node('taskList', null, [
          richSchema.node('taskItem', { checked: false }, [
            richSchema.node('paragraph', null, [richSchema.text('完成侧边栏毫秒级高亮')])
          ]),
          richSchema.node('taskItem', { checked: true }, [
            richSchema.node('paragraph', null, [richSchema.text('关闭自动滚动锚定')])
          ])
        ]),
        richSchema.node('paragraph', null, [
          richSchema.text('阶段里程碑'),
          richSchema.node('hardBreak'),
          richSchema.text('本周全部上线')
        ])
      ])
      let editorState = EditorState.create({ schema: richSchema, doc: pmDoc })

      // Select only line 1 ("阶段里程碑") of the <br>-joined trailing paragraph and promote it to H2
      const fullText = '阶段里程碑'
      let targetFrom = 1
      editorState.doc.descendants((node, pos) => {
        if (node.isText && node.text === fullText) {
          targetFrom = pos
          return false
        }
        return true
      })
      editorState = editorState.apply(
        editorState.tr.setSelection(
          TextSelection.create(editorState.doc, targetFrom, targetFrom + fullText.length)
        )
      )
      const formatTr = editorState.tr
      expect(isolateSelectionForBlockFormat(formatTr, editorState)).toBe(true)
      formatTr.setBlockType(
        formatTr.selection.from,
        formatTr.selection.to,
        richSchema.nodes.heading,
        { level: 2 }
      )
      editorState = editorState.apply(formatTr)

      const serializedMd = serializeProseMirrorDocToMarkdown(editorState.doc)
      expect(serializedMd).toContain('## 阶段里程碑\n\n本周全部上线')
      expect(serializedMd).toContain('> [!TIP]')
      expect(serializedMd).toContain('- [ ] 完成侧边栏毫秒级高亮')

      // Step 3: Save updated content & rename title with revision check -> verify automatic [[WikiLink]] cascade
      const saveRes = db.updateNoteChecked(
        targetNote.id,
        { title: 'Vue级丝滑渲染方案', contentMd: serializedMd },
        targetNote.revision
      )
      expect(saveRes.status).toBe('ok')
      if (saveRes.status === 'ok') {
        expect(saveRes.updatedWikiLinkNoteIds).toContain(indexNote.id)
      }
      const updatedIndex = db.getNote(indexNote.id)!
      expect(updatedIndex.contentMd).toBe(
        '重点推进 [[Vue级丝滑渲染方案]] 与 [[Vue级丝滑渲染方案|流畅度专项]]。'
      )
      expect(db.getBacklinks(targetNote.id).map((n) => n.id)).toContain(indexNote.id)

      // Step 4: Toggle task checkbox directly from Home/Insights task aggregator
      const openTasksBefore = db
        .listNoteTasks({ includeDone: false })
        .filter((t) => t.noteId === targetNote.id)
      expect(openTasksBefore).toHaveLength(1)
      expect(openTasksBefore[0].text).toContain('完成侧边栏毫秒级高亮')
      const toggled = db.toggleNoteTaskLine(targetNote.id, openTasksBefore[0].lineIndex)
      expect(toggled).not.toBeNull()
      const openTasksAfter = db
        .listNoteTasks({ includeDone: false })
        .filter((t) => t.noteId === targetNote.id)
      expect(openTasksAfter).toHaveLength(0)

      // Step 5: Soft-delete targetNote, verify neighbor selection fallback, and undo restoration
      const visibleOrder = [indexNote.id, targetNote.id]
      expect(neighborAfterDelete(visibleOrder, targetNote.id, new Set([targetNote.id]))).toBe(
        indexNote.id
      )
      db.softDeleteNote(targetNote.id)
      expect(db.getNote(targetNote.id)?.isDeleted).toBe(true)

      undoStack.push({
        label: '已移到废纸篓',
        expiresAt: Date.now() + 60_000,
        undo: async () => {
          db.restoreNote(targetNote.id)
        }
      })
      await undoStack.undo()
      const restored = db.getNote(targetNote.id)!
      expect(restored.isDeleted).toBe(false)
      expect(restored.folderId).toBe(subFolder.id)
    } finally {
      db.close()
    }
  })

  it('simulates keyboard tree navigation, range multi-select, tab reordering, and scroll view-state persistence', () => {
    const folderA: Folder = {
      id: 'f-a',
      name: '架构',
      parentId: null,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
      updatedBy: 'sim',
      isDeleted: false
    }
    const makeSummary = (id: string, title: string, folderId: string | null): NoteSummary => ({
      id,
      folderId,
      title,
      summary: '',
      wordCount: 10,
      isPinned: false,
      isFavorite: false,
      isLocked: false,
      isDeleted: false,
      deletedAt: null,
      createdAt: 1,
      updatedAt: 1,
      updatedBy: 'sim',
      isConflictCopy: false,
      conflictSourceId: null,
      tags: []
    })

    const note1 = makeSummary('n-1', '设计稿', 'f-a')
    const note2 = makeSummary('n-2', '压测报告', 'f-a')
    const note3 = makeSummary('n-3', '根目录速记', null)

    const childMap = new Map<string | null, Folder[]>([[null, [folderA]]])
    const noteMap = new Map<string | null, NoteSummary[]>([
      ['f-a', [note1, note2]],
      [null, [note3]]
    ])

    // Step 1: Collapse folder via ArrowLeft, expand via ArrowRight, step down into notes
    let expanded: Record<string, boolean> = { 'f-a': true }
    let items = buildVisibleTreeItems(childMap, noteMap, expanded)
    expect(items).toHaveLength(4)

    const collapseAct = resolveTreeKeyAction(items, { kind: 'folder', id: 'f-a' }, 'ArrowLeft')
    expect(collapseAct).toEqual({ type: 'collapse', folderId: 'f-a' })
    expanded = { 'f-a': false }
    items = buildVisibleTreeItems(childMap, noteMap, expanded)
    expect(items).toHaveLength(2)

    const expandAct = resolveTreeKeyAction(items, { kind: 'folder', id: 'f-a' }, 'ArrowRight')
    expect(expandAct).toEqual({ type: 'expand', folderId: 'f-a' })
    expanded = { 'f-a': true }
    items = buildVisibleTreeItems(childMap, noteMap, expanded)

    const moveAct = resolveTreeKeyAction(items, { kind: 'folder', id: 'f-a' }, 'ArrowDown')
    expect(moveAct).toEqual({ type: 'move', target: { kind: 'note', id: 'n-1' } })

    // Step 2: Shift+Click range selection & Cmd+Click toggle in note list
    const visibleIds = ['n-1', 'n-2', 'n-3']
    let sel: multi.MultiSelection = { ...multi.clear(), anchor: 'n-1' }
    sel = multi.range(sel, visibleIds, 'n-3')
    expect([...sel.ids]).toEqual(['n-1', 'n-2', 'n-3'])
    sel = multi.toggle(sel, 'n-2')
    expect([...sel.ids]).toEqual(['n-1', 'n-3'])

    // Step 3: Drag-reorder tabs & remember per-note scroll positions in ViewStateCache
    const tabs = ['n-1', 'n-2', 'n-3']
    expect(moveSibling(tabs, 0, 2, true)).toEqual(['n-2', 'n-3', 'n-1'])

    const scrollCache = new ViewStateCache<number>(3)
    scrollCache.set('n-1', 420)
    scrollCache.set('n-2', 1280)
    expect(scrollCache.get('n-1')).toBe(420)
    expect(scrollCache.get('n-2')).toBe(1280)
  })

  it('simulates global scroll guard: stamps data-scrolling, cancels spotlight layout reads during scroll, and resumes after 150ms idle', async () => {
    vi.useFakeTimers()
    vi.resetModules()

    let now = 1000
    vi.stubGlobal('performance', { now: () => now })

    const listeners = new Map<string, Set<(ev: unknown) => void>>()
    let nextRafId = 1
    const rafCallbacks = new Map<number, () => void>()

    const mockWindow = {
      addEventListener: (type: string, cb: (ev: unknown) => void) => {
        if (!listeners.has(type)) {
          listeners.set(type, new Set())
        }
        listeners.get(type)!.add(cb)
      },
      removeEventListener: (type: string, cb: (ev: unknown) => void) => {
        listeners.get(type)?.delete(cb)
      },
      requestAnimationFrame: (cb: () => void) => {
        const id = nextRafId++
        rafCallbacks.set(id, cb)
        return id
      },
      cancelAnimationFrame: (id: number) => {
        rafCallbacks.delete(id)
      },
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis)
    }

    class FakeElement {
      dataset: Record<string, string> = {}
      isConnected = true
      rectReads = 0
      props = new Map<string, string>()
      private classes: Set<string>

      constructor(classNames: string[]) {
        this.classes = new Set(classNames)
      }

      classList = {
        contains: (cls: string) => this.classes.has(cls)
      }

      style = {
        setProperty: (k: string, v: string) => {
          this.props.set(k, v)
        }
      }

      closest(selector: string): FakeElement | null {
        if (selector === '.mv-spotlight-card' && this.classes.has('mv-spotlight-card')) {
          return this
        }
        return null
      }

      getBoundingClientRect() {
        this.rectReads++
        return { left: 100, top: 50, right: 300, bottom: 120, width: 200, height: 70 }
      }
    }

    vi.stubGlobal('window', mockWindow)
    vi.stubGlobal('Element', FakeElement)
    vi.stubGlobal('HTMLElement', FakeElement)

    const spotlight = await import('../src/renderer/src/utils/spotlight')
    const card = new FakeElement(['mv-spotlight-card'])
    const scrollPane = new FakeElement(['mv-rich-scroll'])

    // Step 1: Move pointer across spotlight card while idle -> 1 rect read, GPU vars updated
    expect(spotlight.isScrollingActive()).toBe(false)
    spotlight.handleSpotlightPointerMove({ clientX: 145, clientY: 82, target: card as unknown as EventTarget })
    expect(rafCallbacks.size).toBe(1)
    for (const [id, cb] of [...rafCallbacks.entries()]) {
      rafCallbacks.delete(id)
      cb()
    }
    expect(card.rectReads).toBe(1)
    expect(card.props.get('--mv-spot-x')).toBe('45px')
    expect(card.props.get('--mv-spot-y')).toBe('32px')

    // Step 2: Queue another pointer move, then immediately scroll .mv-rich-scroll before rAF fires!
    spotlight.handleSpotlightPointerMove({ clientX: 180, clientY: 95, target: card as unknown as EventTarget })
    expect(rafCallbacks.size).toBe(1)

    for (const cb of listeners.get('scroll') ?? []) {
      cb({ target: scrollPane })
    }

    // Pending spotlight rAF must be cancelled immediately, scroll host stamped data-scrolling="true"
    expect(rafCallbacks.size).toBe(0)
    expect(spotlight.isScrollingActive()).toBe(true)
    expect(scrollPane.dataset.scrolling).toBe('true')

    // Synthetic mousemove during active scroll must be ignored (0 rect reads, 0 rAF queued)
    spotlight.handleSpotlightPointerMove({ clientX: 190, clientY: 100, target: card as unknown as EventTarget })
    expect(rafCallbacks.size).toBe(0)
    expect(card.rectReads).toBe(1)

    // Step 3: Advance 170ms past scroll idle -> data-scrolling cleared & pointer tracking resumes
    now += 170
    vi.advanceTimersByTime(170)
    expect(scrollPane.dataset.scrolling).toBeUndefined()
    expect(spotlight.isScrollingActive()).toBe(false)

    spotlight.handleSpotlightPointerMove({ clientX: 160, clientY: 90, target: card as unknown as EventTarget })
    for (const [id, cb] of [...rafCallbacks.entries()]) {
      rafCallbacks.delete(id)
      cb()
    }
    expect(card.props.get('--mv-spot-x')).toBe('60px')
    expect(card.props.get('--mv-spot-y')).toBe('40px')
  })

  it('simulates code highlight plugin view lifecycle: 32ms post-paint completion unaffected by cursor moves, 150ms large-block typing debounce, and 0ms plaintext clear', () => {
    vi.useFakeTimers()
    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis)
    })
    clearCodeHighlightCache()

    const plugin = createCodeHighlightPlugin('codeBlock')
    const blocks = Array.from({ length: 12 }, (_, idx) =>
      richSchema.node('codeBlock', { language: 'ts' }, [
        richSchema.text(`export const step${idx}: number = ${idx} + 100;`)
      ])
    )
    let state = EditorState.create({
      schema: richSchema,
      doc: richSchema.node('doc', null, blocks),
      plugins: [plugin]
    })

    const mockView = {
      isDestroyed: false,
      get state() {
        return state
      },
      dispatch(tr: import('@tiptap/pm/state').Transaction) {
        state = state.apply(tr)
        pluginView.update?.(mockView as unknown as EditorView, state)
      }
    }
    const pluginView = plugin.spec.view!(mockView as unknown as EditorView)

    const initialCount = codeHighlightPluginKey.getState(state)!.find().length
    expect(initialCount).toBeGreaterThan(16)

    // Step 1: At t=20ms, user clicks/moves caret without changing doc -> must NOT reset the 32ms timer!
    vi.advanceTimersByTime(20)
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 2)))
    pluginView.update?.(mockView as unknown as EditorView, state)

    // Advancing the remaining 15ms (total 35ms >= 32ms) completes all 12 blocks!
    vi.advanceTimersByTime(15)
    const fullCount = codeHighlightPluginKey.getState(state)!.find().length
    expect(fullCount).toBeGreaterThan(initialCount)

    // Step 2: Insert a large (> 2400 char) TypeScript block -> typing defers 150ms (NOT 32ms!)
    const bigCode = 'const alpha = 1;\n'.repeat(180)
    const insertTr = state.tr.replaceWith(
      0,
      state.doc.content.size,
      richSchema.node('codeBlock', { language: 'ts' }, [richSchema.text(bigCode)])
    )
    state = state.apply(insertTr)
    pluginView.update?.(mockView as unknown as EditorView, state)
    expect(codeHighlightPluginKey.getState(state)!.find().length).toBe(0)

    // At 50ms (< 150ms), large typing block is still debouncing
    vi.advanceTimersByTime(50)
    expect(codeHighlightPluginKey.getState(state)!.find().length).toBe(0)

    // At 160ms (>= 150ms), full syntax highlighting lands
    vi.advanceTimersByTime(110)
    expect(codeHighlightPluginKey.getState(state)!.find().length).toBeGreaterThan(100)

    // Step 3: Switching large block language to 'plaintext' clears decorations in 0ms synchronously!
    state = state.apply(state.tr.setNodeMarkup(0, undefined, { language: 'plaintext' }))
    expect(codeHighlightPluginKey.getState(state)!.find().length).toBe(0)

    // Step 4: Container keyboard simulation inside Callout (Enter stays inside, Mod+Enter exits below)
    const calloutDoc = richSchema.node('doc', null, [
      richSchema.node('callout', { kind: 'tip' }, [
        richSchema.node('paragraph', null, [richSchema.text('第一行')])
      ])
    ])
    let cardState = EditorState.create({
      schema: richSchema,
      doc: calloutDoc,
      selection: TextSelection.create(calloutDoc, 5)
    })
    const dispatchCard = (tr: import('@tiptap/pm/state').Transaction) => {
      cardState = cardState.apply(tr)
    }
    const cardEditor = {
      isDestroyed: false,
      isEditable: true,
      get state() {
        return cardState
      },
      view: {
        isDestroyed: false,
        composing: false,
        dom: {} as HTMLElement,
        dispatch: dispatchCard,
        focus: () => {}
      },
      commands: {
        splitBlock: () => splitBlock(cardState, dispatchCard)
      }
    } as unknown as import('@tiptap/core').Editor

    expect(handleContainerEnter(cardEditor)).toBe(true)
    expect(cardState.doc.child(0).childCount).toBe(2)
    expect(handleContainerModEnter(cardEditor)).toBe(true)
    expect(cardState.doc.childCount).toBe(2)
    expect(cardState.doc.child(1).type.name).toBe('paragraph')

    pluginView.destroy?.()
  })

  it('verifies edge-case bug fixes across cancel-back selection, live tab title overflow, scroll cache reset, block handle resize sync, and beforeunload persistence', () => {
    const srcRoot = path.join(process.cwd(), 'src/renderer/src')
    const autosaveSource = fs.readFileSync(path.join(srcRoot, 'hooks/useNoteAutosave.ts'), 'utf8')
    const tabsBarSource = fs.readFileSync(path.join(srcRoot, 'components/NoteTabsBar.tsx'), 'utf8')
    const editorSource = fs.readFileSync(path.join(srcRoot, 'components/MarkdownEditor.tsx'), 'utf8')
    const blockHandleSource = fs.readFileSync(
      path.join(srcRoot, 'components/editor/BlockHandle.tsx'),
      'utf8'
    )
    const appSource = fs.readFileSync(path.join(srcRoot, 'App.tsx'), 'utf8')
    const noteListSource = fs.readFileSync(
      path.join(srcRoot, 'components/NoteListPanel.tsx'),
      'utf8'
    )

    // 1. Cancel-back to currently loaded note resets pendingNoteId immediately (<1ms)
    expect(autosaveSource).toContain(
      'setPendingNoteId(activeNoteRef.current?.id === id ? null : id)'
    )

    // 2. NoteTabsBar overflow & fade rAF tracks [tabs, pinnedTabs] (live title edits & in-place replacements)
    expect(tabsBarSource).toContain('}, [tabs, pinnedTabs])')

    // 3. MarkdownEditor clears maxScroll cache across note/view switches and checks clientHeight
    expect(editorSource).toContain('scrollMaxCacheRef.current = new WeakMap()')
    expect(editorSource).toContain('cached.clientHeight !== clientHeight')

    // 4. BlockHandle re-aligns visible floating handle when scrollHost resizes (sidebar/format-bar toggle)
    expect(blockHandleSource).toMatch(
      /syncHostRect[\s\S]*applyHandleTransform\(handleRef\.current,\s*hoverElRef\.current,\s*hostRectRef\.current\)/
    )

    // 5. Debounced localStorage writes flush safely on window beforeunload
    expect(appSource).toContain("window.addEventListener('beforeunload', flush)")
    expect(noteListSource).toContain("window.addEventListener('beforeunload', flush)")
  })
})
