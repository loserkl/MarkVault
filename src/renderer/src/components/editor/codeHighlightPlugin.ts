import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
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
const MAX_CACHED_CODE_LEN = 32_000
const MAX_HIGHLIGHT_CODE_LEN = 48_000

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

function collectSpans(
  nodes: HastNode[],
  inheritedClasses: string[],
  out: HighlightSpan[],
  cursor: { offset: number }
): void {
  for (const node of nodes) {
    const nodeClasses = node.properties?.className || []
    const classes = nodeClasses.length > 0 ? [...inheritedClasses, ...nodeClasses] : inheritedClasses

    if (node.type === 'text' && typeof node.value === 'string') {
      const len = node.value.length
      if (len > 0 && classes.length > 0) {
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
  if (!code || code.length > MAX_HIGHLIGHT_CODE_LEN) return []
  const lang = rawLang.trim().toLowerCase()
  if (lang === 'text' || lang === 'plaintext') return []

  const cacheKey = code.length <= MAX_CACHED_CODE_LEN ? hashCodeKey(lang || 'auto', code) : null
  if (cacheKey) {
    const cached = spanCache.get(cacheKey)
    if (cached) return cached
  }

  let effectiveLang = lang
  if (!effectiveLang || effectiveLang === 'auto' || !lowlight.registered(effectiveLang)) {
    const detected = detectCodeLanguage(code)
    effectiveLang = detected !== 'auto' && lowlight.registered(detected) ? detected : ''
  }

  let tree: { children?: HastNode[] } | null = null
  try {
    if (effectiveLang && effectiveLang !== 'text' && effectiveLang !== 'plaintext' && lowlight.registered(effectiveLang)) {
      tree = lowlight.highlight(effectiveLang, code) as unknown as { children?: HastNode[] }
    }
  } catch {
    tree = null
  }

  const spans: HighlightSpan[] = []
  if (tree?.children) {
    collectSpans(tree.children, [], spans, { offset: 0 })
  }

  if (cacheKey) {
    const bytes = cacheKey.length * 2 + spans.reduce((total, span) => total + 64 + span.cls.length * 2, 0)
    spanCache.set(cacheKey, spans, bytes)
  }
  return spans
}

function collectCodeBlocks(doc: PMNode, nodeTypeName: string): CodeBlockEntry[] {
  const blocks: CodeBlockEntry[] = []
  doc.descendants((node, pos) => {
    if (node.type.name === nodeTypeName) {
      blocks.push({ pos, node })
      return false
    }
    // Skip leaf textblocks (paragraphs, headings) immediately without visiting inline children
    if (node.isTextblock) return false
    return true
  })
  return blocks
}

function buildDecorationsForBlock(entry: CodeBlockEntry, out: Decoration[]): void {
  const code = entry.node.textContent
  if (!code) return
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

export const codeHighlightPluginKey = new PluginKey<DecorationSet>('mvCodeHighlight')

/**
 * Incremental ProseMirror Syntax Highlighting Plugin:
 * - Leverages ProseMirror's immutable PMNode structural sharing: untouched code blocks
 *   reuse mapped decorations in O(1) without touching lowlight or allocating Decorations.
 * - During active typing inside large or unresolved 'auto'-language blocks, maps existing spans
 *   in 0ms and schedules a 150ms debounced refresh so 29-grammar highlightAuto never blocks keystrokes.
 */
export function createCodeHighlightPlugin(nodeTypeName = 'codeBlock'): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: codeHighlightPluginKey,
    state: {
      init: (_, { doc }) => buildCodeBlockDecorations(doc, nodeTypeName),
      apply: (tr, oldSet, oldState, newState) => {
        const meta = tr.getMeta(codeHighlightPluginKey) as { refresh?: boolean } | undefined
        if (meta?.refresh) {
          deferredHighlightDocs.delete(newState.doc)
          return buildCodeBlockDecorations(newState.doc, nodeTypeName)
        }
        if (!tr.docChanged) return oldSet

        const prevBlocks = docBlocksCache.get(oldState.doc)
        if (!prevBlocks) {
          return buildCodeBlockDecorations(newState.doc, nodeTypeName)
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
          mappedPrevRanges.push({ start: startRes.pos, end: Math.max(startRes.pos, endPos), pos: startRes.pos })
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
        let deferred = false

        // Synchronously highlight small explicit/heuristic-detected blocks; defer large or unresolved 'auto' blocks
        const syncBlocks: CodeBlockEntry[] = []
        const deferredPositions = new Set<number>()
        for (const block of changedBlocks) {
          const code = block.node.textContent
          const rawLang = normalizeCodeLanguage(String(block.node.attrs.language || ''))
          const fastLang = rawLang === 'auto' ? detectCodeLanguageFast(code) : rawLang
          if (code.length > DEFER_HIGHLIGHT_LEN || (rawLang === 'auto' && fastLang === 'auto')) {
            deferred = true
            deferredPositions.add(block.pos)
          } else {
            syncBlocks.push(block)
          }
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

        if (deferred || deferredHighlightDocs.has(oldState.doc)) {
          deferredHighlightDocs.add(newState.doc)
        }
        return nextSet
      }
    },
    view() {
      let timer: number | null = null
      return {
        update(view) {
          if (!deferredHighlightDocs.has(view.state.doc)) return
          if (timer !== null) window.clearTimeout(timer)
          timer = window.setTimeout(() => {
            timer = null
            if (view.isDestroyed || !deferredHighlightDocs.has(view.state.doc)) return
            view.dispatch(
              view.state.tr
                .setMeta(codeHighlightPluginKey, { refresh: true })
                .setMeta('addToHistory', false)
            )
          }, 150)
        },
        destroy() {
          if (timer !== null) window.clearTimeout(timer)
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
