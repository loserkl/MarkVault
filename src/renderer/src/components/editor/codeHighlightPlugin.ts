import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import type { Node as PMNode } from '@tiptap/pm/model'
import {
  clearCodeDetectCache,
  detectCodeLanguage,
  detectCodeLanguageFast,
  lowlight,
  normalizeCodeLanguage
} from './lowlightSetup'
import { BoundedCache } from '../../utils/boundedCache'
import { registerMemoryCache } from '../../utils/cacheRegistry'
import { hasLineLongerThan, MAX_SAFE_HIGHLIGHT_LINE_LEN } from '../../utils/largePasteGuard'

interface HighlightSpan {
  from: number
  to: number
  cls: string
}

interface HastNode {
  type: string
  value?: string
  properties?: { className?: string[] }
  children?: HastNode[]
}

interface CodeBlockEntry {
  pos: number
  node: PMNode
}

const spanCache = new BoundedCache<string, HighlightSpan[]>(180, 4 * 1024 * 1024)
const MAX_CACHED_CODE_LEN = 24_000
const MAX_HIGHLIGHT_CODE_LEN = 24_000
/** 单块 inline Decoration 上限：防止密集 JSON（如 24KB = 5,000+ token）在 contenteditable 中生成数千个 span 锁死 Blink */
const MAX_HIGHLIGHT_SPANS = 2_000

// Frame-0 synchronous budget for uncached code blocks on note open/switch:
// highlights visible above-the-fold blocks immediately while deferring offscreen blocks 32ms post-paint.
const SYNC_UNCACHED_BLOCK_BUDGET = 8
const SYNC_UNCACHED_CHAR_BUDGET = 12_000

// WeakMap keyed by immutable PMNode doc for O(changed code blocks) incremental decoration updates
const docBlocksCache = new WeakMap<PMNode, CodeBlockEntry[]>()

export function clearCodeHighlightCache(): void {
  spanCache.clear()
  clearCodeDetectCache()
}

registerMemoryCache({
  id: 'code-highlight',
  label: '代码语法高亮缓存',
  getStats: () => {
    const st = spanCache.getStats()
    return { entries: st.entries, approxBytes: st.bytes }
  },
  trim: (mode) => {
    if (mode === 'gentle') {
      spanCache.trimTo(48, 1024 * 1024)
    } else {
      clearCodeHighlightCache()
    }
  }
})

/** Dual 32-bit FNV-1a hash so spanCache keys stay ~24 bytes instead of retaining 32 KB code strings in Map keys. */
function hashCodeKey(lang: string, code: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b1
  for (let i = 0; i < code.length; i++) {
    const ch = code.charCodeAt(i)
    h1 ^= ch
    h1 = Math.imul(h1, 0x01000193)
    h2 ^= ch
    h2 = Math.imul(h2, 0x85ebca6b)
  }
  return `${lang}:${code.length}:${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`
}

function isBlockHighlightCached(entry: CodeBlockEntry): boolean {
  const code = entry.node.textContent
  if (!code || code.length > MAX_HIGHLIGHT_CODE_LEN || hasLineLongerThan(code, MAX_SAFE_HIGHLIGHT_LINE_LEN)) {
    return true
  }
  const lang = String(entry.node.attrs.language || '').trim().toLowerCase()
  if (lang === 'text' || lang === 'plaintext') {
    return true
  }
  if (code.length > MAX_CACHED_CODE_LEN) {
    return false
  }
  return spanCache.get(hashCodeKey(lang || 'auto', code)) !== undefined
}

function collectSpans(
  nodes: HastNode[],
  inheritedClasses: string[],
  out: HighlightSpan[],
  cursor: { offset: number; overflowed: boolean }
): void {
  for (const node of nodes) {
    if (cursor.overflowed) return
    const nodeClasses = node.properties?.className || []
    const classes = nodeClasses.length > 0 ? [...inheritedClasses, ...nodeClasses] : inheritedClasses

    if (node.type === 'text' && typeof node.value === 'string') {
      const len = node.value.length
      if (len > 0 && classes.length > 0) {
        if (out.length >= MAX_HIGHLIGHT_SPANS) {
          cursor.overflowed = true
          return
        }
        out.push({
          from: cursor.offset,
          to: cursor.offset + len,
          cls: classes.join(' ')
        })
      }
      cursor.offset += len
    } else if (node.children && node.children.length > 0) {
      collectSpans(node.children, classes, out, cursor)
    }
  }
}

export function computeCodeHighlightSpans(code: string, rawLang: string): HighlightSpan[] {
  if (!code || code.length > MAX_HIGHLIGHT_CODE_LEN || hasLineLongerThan(code, MAX_SAFE_HIGHLIGHT_LINE_LEN)) {
    return []
  }
  const lang = rawLang.trim().toLowerCase()
  if (lang === 'text' || lang === 'plaintext') {
    return []
  }

  const cacheKey = code.length <= MAX_CACHED_CODE_LEN ? hashCodeKey(lang || 'auto', code) : null
  if (cacheKey) {
    const cached = spanCache.get(cacheKey)
    if (cached) {
      return cached
    }
  }

  let effectiveLang = lang
  if (!effectiveLang || effectiveLang === 'auto' || !lowlight.registered(effectiveLang)) {
    const detected = detectCodeLanguage(code)
    effectiveLang = detected !== 'auto' && lowlight.registered(detected) ? detected : ''
  }

  let tree: { children?: HastNode[] } | null = null
  try {
    if (
      effectiveLang &&
      effectiveLang !== 'text' &&
      effectiveLang !== 'plaintext' &&
      lowlight.registered(effectiveLang)
    ) {
      tree = lowlight.highlight(effectiveLang, code) as unknown as { children?: HastNode[] }
    }
  } catch {
    tree = null
  }

  const spans: HighlightSpan[] = []
  const cursor = { offset: 0, overflowed: false }
  if (tree?.children) {
    collectSpans(tree.children, [], spans, cursor)
  }
  // 若 token 密度极高（如超密集 JSON）越过安全上限，直接回退纯文本渲染以免半截高亮或 DOM 爆炸
  const resultSpans = cursor.overflowed ? [] : spans

  if (cacheKey) {
    const bytes = cacheKey.length * 2 + resultSpans.reduce((total, span) => total + 64 + span.cls.length * 2, 0)
    spanCache.set(cacheKey, resultSpans, bytes)
  }
  return resultSpans
}

function collectCodeBlocks(doc: PMNode, nodeTypeName: string): CodeBlockEntry[] {
  const blocks: CodeBlockEntry[] = []
  doc.descendants((node, pos) => {
    if (node.type.name === nodeTypeName) {
      blocks.push({ pos, node })
      return false
    }
    // Skip leaf textblocks (paragraphs, headings) immediately without visiting inline children
    if (node.isTextblock) {
      return false
    }
    return true
  })
  return blocks
}

function buildDecorationsForBlock(entry: CodeBlockEntry, out: Decoration[]): void {
  const code = entry.node.textContent
  if (!code) {
    return
  }
  const lang = String(entry.node.attrs.language || '')
  const spans = computeCodeHighlightSpans(code, lang)
  const contentStart = entry.pos + 1
  const contentEnd = entry.pos + entry.node.nodeSize - 1

  for (const sp of spans) {
    if (sp.to > sp.from && contentStart + sp.to <= contentEnd) {
      out.push(
        Decoration.inline(contentStart + sp.from, contentStart + sp.to, {
          class: sp.cls
        })
      )
    }
  }
}

export function buildCodeBlockDecorations(doc: PMNode, nodeTypeName = 'codeBlock'): DecorationSet {
  const blocks = collectCodeBlocks(doc, nodeTypeName)
  docBlocksCache.set(doc, blocks)
  const decorations: Decoration[] = []
  for (const entry of blocks) {
    buildDecorationsForBlock(entry, decorations)
  }
  return DecorationSet.create(doc, decorations)
}

const DEFER_HIGHLIGHT_LEN = 2400
const deferredHighlightDocs = new WeakSet<PMNode>()
const urgentDeferredDocs = new WeakSet<PMNode>()

function buildBudgetedInitialDecorations(doc: PMNode, nodeTypeName: string): DecorationSet {
  const blocks = collectCodeBlocks(doc, nodeTypeName)
  docBlocksCache.set(doc, blocks)
  const decorations: Decoration[] = []
  let uncachedBlocks = 0
  let uncachedChars = 0
  let hasDeferred = false

  for (const entry of blocks) {
    if (isBlockHighlightCached(entry)) {
      buildDecorationsForBlock(entry, decorations)
      continue
    }
    if (
      uncachedBlocks < SYNC_UNCACHED_BLOCK_BUDGET &&
      uncachedChars < SYNC_UNCACHED_CHAR_BUDGET
    ) {
      uncachedBlocks++
      uncachedChars += entry.node.textContent.length
      buildDecorationsForBlock(entry, decorations)
    } else {
      hasDeferred = true
    }
  }

  if (hasDeferred) {
    deferredHighlightDocs.add(doc)
    urgentDeferredDocs.add(doc)
  }
  return DecorationSet.create(doc, decorations)
}

export const codeHighlightPluginKey = new PluginKey<DecorationSet>('mvCodeHighlight')

/**
 * Incremental ProseMirror Syntax Highlighting Plugin:
 * - Leverages ProseMirror's immutable PMNode structural sharing: untouched code blocks
 *   reuse mapped decorations in O(1) without touching lowlight or allocating Decorations.
 * - Budgets Frame-0 uncached highlighting to above-the-fold blocks so switching into notes
 *   with 20+ code blocks never stalls the UI thread, completing remaining blocks 32ms post-paint.
 * - During active typing inside large or unresolved 'auto'-language blocks, maps existing spans
 *   in 0ms and schedules a 150ms debounced refresh so 29-grammar highlightAuto never blocks keystrokes.
 */
export function createCodeHighlightPlugin(nodeTypeName = 'codeBlock'): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: codeHighlightPluginKey,
    state: {
      init: (_, { doc }) => buildBudgetedInitialDecorations(doc, nodeTypeName),
      apply: (tr, oldSet, oldState, newState) => {
        const meta = tr.getMeta(codeHighlightPluginKey) as { refresh?: boolean } | undefined
        if (meta?.refresh) {
          deferredHighlightDocs.delete(newState.doc)
          urgentDeferredDocs.delete(newState.doc)
          return buildCodeBlockDecorations(newState.doc, nodeTypeName)
        }
        if (!tr.docChanged) {
          return oldSet
        }

        const prevBlocks = docBlocksCache.get(oldState.doc)
        if (!prevBlocks) {
          return buildBudgetedInitialDecorations(newState.doc, nodeTypeName)
        }

        // Fast path: pure inline text edit strictly inside a single top-level non-code textblock
        // cannot create, convert, edit, or delete any codeBlock elsewhere in the document.
        const oldSel = oldState.selection
        const newSel = newState.selection
        const step0 = tr.steps[0] as
          | {
              from?: number
              to?: number
              slice?: { content: { childCount: number; firstChild: PMNode | null } }
            }
          | undefined
        const isPureInlineEdit =
          tr.steps.length === 1 &&
          typeof step0?.from === 'number' &&
          typeof step0?.to === 'number' &&
          step0.slice !== undefined &&
          (step0.slice.content.childCount === 0 ||
            (step0.slice.content.childCount === 1 &&
              Boolean(step0.slice.content.firstChild?.isInline))) &&
          oldState.doc.childCount === newState.doc.childCount &&
          oldSel.$from.depth === 1 &&
          oldSel.$from.sameParent(oldSel.$to) &&
          oldSel.$from.parent.type.name !== nodeTypeName &&
          step0.from >= oldSel.$from.start(1) &&
          step0.to <= oldSel.$from.end(1) &&
          newSel.$from.depth === 1 &&
          newSel.$from.parent.type.name !== nodeTypeName &&
          oldSel.$from.index(0) === newSel.$from.index(0)
        if (isPureInlineEdit) {
          const editedChildEnd = oldSel.$from.after(1)
          const delta = newState.doc.content.size - oldState.doc.content.size
          const shiftedBlocks: CodeBlockEntry[] = new Array(prevBlocks.length)
          for (let i = 0; i < prevBlocks.length; i++) {
            const b = prevBlocks[i]
            shiftedBlocks[i] =
              b.pos >= editedChildEnd ? { pos: b.pos + delta, node: b.node } : b
          }
          docBlocksCache.set(newState.doc, shiftedBlocks)
          if (deferredHighlightDocs.has(oldState.doc)) deferredHighlightDocs.add(newState.doc)
          if (urgentDeferredDocs.has(oldState.doc)) urgentDeferredDocs.add(newState.doc)
          return oldSet.map(tr.mapping, newState.doc)
        }

        const nextBlocks = collectCodeBlocks(newState.doc, nodeTypeName)
        docBlocksCache.set(newState.doc, nextBlocks)

        // Map previous block positions through the transaction to detect untouched PMNode references
        const mappedPrevByPos = new Map<number, CodeBlockEntry>()
        const mappedPrevRanges: Array<{ start: number; end: number; pos: number }> = []
        for (const old of prevBlocks) {
          const startRes = tr.mapping.mapResult(old.pos, 1)
          const endPos = tr.mapping.map(old.pos + old.node.nodeSize, -1)
          if (!startRes.deleted) {
            mappedPrevByPos.set(startRes.pos, old)
          }
          mappedPrevRanges.push({
            start: startRes.pos,
            end: Math.max(startRes.pos, endPos),
            pos: startRes.pos
          })
        }

        const unchangedPositions = new Set<number>()
        const changedBlocks: CodeBlockEntry[] = []

        for (const block of nextBlocks) {
          const prevBlock = mappedPrevByPos.get(block.pos)
          if (prevBlock && prevBlock.node === block.node) {
            unchangedPositions.add(block.pos)
          } else {
            changedBlocks.push(block)
          }
        }

        let nextSet = oldSet.map(tr.mapping, newState.doc)
        let typingDeferred = false
        let budgetDeferred = false
        let syncUncachedBlocks = 0
        let syncUncachedChars = 0

        // Synchronously highlight plaintext clears and small explicit/heuristic-detected blocks
        // within Frame-0 budget; defer large typing blocks (150ms) or offscreen excess blocks (32ms).
        const syncBlocks: CodeBlockEntry[] = []
        const deferredPositions = new Set<number>()
        for (const block of changedBlocks) {
          const code = block.node.textContent
          const rawLang = normalizeCodeLanguage(String(block.node.attrs.language || ''))
          if (rawLang === 'text' || rawLang === 'plaintext') {
            syncBlocks.push(block)
            continue
          }
          const fastLang = rawLang === 'auto' ? detectCodeLanguageFast(code) : rawLang
          if (code.length > DEFER_HIGHLIGHT_LEN || (rawLang === 'auto' && fastLang === 'auto')) {
            typingDeferred = true
            deferredPositions.add(block.pos)
            continue
          }
          const cached = isBlockHighlightCached(block)
          if (
            !cached &&
            (syncUncachedBlocks >= SYNC_UNCACHED_BLOCK_BUDGET ||
              syncUncachedChars >= SYNC_UNCACHED_CHAR_BUDGET)
          ) {
            budgetDeferred = true
            deferredPositions.add(block.pos)
            continue
          }
          if (!cached) {
            syncUncachedBlocks++
            syncUncachedChars += code.length
          }
          syncBlocks.push(block)
        }

        // Remove stale decorations from deleted or synchronously re-highlighted blocks
        const toRemove: Decoration[] = []
        for (const r of mappedPrevRanges) {
          if (!unchangedPositions.has(r.pos) && !deferredPositions.has(r.pos) && r.end > r.start) {
            toRemove.push(...nextSet.find(r.start, r.end))
          }
        }
        for (const block of syncBlocks) {
          toRemove.push(...nextSet.find(block.pos, block.pos + block.node.nodeSize))
        }
        if (toRemove.length > 0) {
          nextSet = nextSet.remove(toRemove)
        }

        if (syncBlocks.length > 0) {
          const toAdd: Decoration[] = []
          for (const block of syncBlocks) {
            buildDecorationsForBlock(block, toAdd)
          }
          if (toAdd.length > 0) {
            nextSet = nextSet.add(newState.doc, toAdd)
          }
        }

        if (typingDeferred || budgetDeferred || deferredHighlightDocs.has(oldState.doc)) {
          deferredHighlightDocs.add(newState.doc)
        }
        if (budgetDeferred || (!typingDeferred && urgentDeferredDocs.has(oldState.doc))) {
          urgentDeferredDocs.add(newState.doc)
        }
        return nextSet
      }
    },
    view(editorView) {
      let timer: number | null = null
      let scheduledDoc: PMNode | null = null
      let scheduledDelay = 0
      const scheduleFlush = (targetView: EditorView) => {
        const currentDoc = targetView.state.doc
        if (!deferredHighlightDocs.has(currentDoc)) {
          if (timer !== null) {
            window.clearTimeout(timer)
            timer = null
          }
          scheduledDoc = null
          return
        }
        const delayMs = urgentDeferredDocs.has(currentDoc) ? 32 : 150
        if (timer !== null && scheduledDoc === currentDoc && scheduledDelay <= delayMs) {
          return
        }
        if (timer !== null) {
          window.clearTimeout(timer)
        }
        scheduledDoc = currentDoc
        scheduledDelay = delayMs
        timer = window.setTimeout(() => {
          timer = null
          scheduledDoc = null
          if (targetView.isDestroyed || !deferredHighlightDocs.has(targetView.state.doc)) {
            return
          }
          targetView.dispatch(
            targetView.state.tr
              .setMeta(codeHighlightPluginKey, { refresh: true })
              .setMeta('addToHistory', false)
          )
        }, delayMs)
      }
      scheduleFlush(editorView)
      return {
        update(view) {
          scheduleFlush(view)
        },
        destroy() {
          if (timer !== null) {
            window.clearTimeout(timer)
            timer = null
          }
          scheduledDoc = null
        }
      }
    },
    props: {
      decorations(state) {
        return codeHighlightPluginKey.getState(state)
      }
    }
  })
}
