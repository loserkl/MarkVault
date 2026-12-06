import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node as PMNode } from '@tiptap/pm/model'
import { lowlight } from './lowlightSetup'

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

const spanCache = new Map<string, HighlightSpan[]>()
const MAX_CACHE = 180
const MAX_CACHED_CODE_LEN = 32_000

export function clearCodeHighlightCache(): void {
  spanCache.clear()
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
  if (!code) return []
  const lang = rawLang.trim().toLowerCase()
  if (lang === 'text' || lang === 'plaintext') return []

  const cacheKey = code.length <= MAX_CACHED_CODE_LEN ? `${lang || 'auto'}\0${code}` : null
  if (cacheKey) {
    const cached = spanCache.get(cacheKey)
    if (cached) {
      // Refresh LRU position
      spanCache.delete(cacheKey)
      spanCache.set(cacheKey, cached)
      return cached
    }
  }

  let tree: { children?: HastNode[] } | null = null
  try {
    if (lang && lang !== 'auto' && lowlight.registered(lang)) {
      tree = lowlight.highlight(lang, code) as unknown as { children?: HastNode[] }
    } else if (code.trim().length > 0) {
      tree = lowlight.highlightAuto(code) as unknown as { children?: HastNode[] }
    }
  } catch {
    tree = null
  }

  const spans: HighlightSpan[] = []
  if (tree?.children) {
    collectSpans(tree.children, [], spans, { offset: 0 })
  }

  if (cacheKey) {
    if (spanCache.size >= MAX_CACHE) {
      const oldest = spanCache.keys().next().value
      if (oldest) spanCache.delete(oldest)
    }
    spanCache.set(cacheKey, spans)
  }
  return spans
}

export function buildCodeBlockDecorations(doc: PMNode, nodeTypeName = 'codeBlock'): DecorationSet {
  const decorations: Decoration[] = []

  doc.descendants((node, pos) => {
    if (node.type.name !== nodeTypeName) return true
    const code = node.textContent
    if (!code) return false

    const lang = String(node.attrs.language || '')
    const spans = computeCodeHighlightSpans(code, lang)
    const contentStart = pos + 1

    for (const sp of spans) {
      if (sp.to > sp.from && contentStart + sp.to <= pos + node.nodeSize - 1) {
        decorations.push(
          Decoration.inline(contentStart + sp.from, contentStart + sp.to, {
            class: sp.cls
          })
        )
      }
    }
    return false
  })

  return DecorationSet.create(doc, decorations)
}

export const codeHighlightPluginKey = new PluginKey<DecorationSet>('mvCodeHighlight')

/**
 * Bulletproof ProseMirror Syntax Highlighting Plugin:
 * Unlike @tiptap/extension-code-block-lowlight's default plugin, this ALWAYS recomputes
 * on ANY docChanged (including AttrStep language changes, setContent, paste, and formatting)
 * with sub-millisecond LRU caching per (language, code).
 */
export function createCodeHighlightPlugin(nodeTypeName = 'codeBlock'): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: codeHighlightPluginKey,
    state: {
      init: (_, { doc }) => buildCodeBlockDecorations(doc, nodeTypeName),
      apply: (tr, oldSet, _oldState, newState) => {
        if (!tr.docChanged) return oldSet
        return buildCodeBlockDecorations(newState.doc, nodeTypeName)
      }
    },
    props: {
      decorations(state) {
        return codeHighlightPluginKey.getState(state)
      }
    }
  })
}
