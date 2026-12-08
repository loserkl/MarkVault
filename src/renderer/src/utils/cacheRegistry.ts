/**
 * Zero-dependency renderer cache registry so App.tsx can reclaim memory from lazily loaded
 * modules (Tiptap highlight spans, Mermaid SVGs, markdown hljs/KaTeX caches, Wiki previews)
 * on `app:memory-trim` or vault switch WITHOUT statically importing those heavy modules!
 */
const trimHandlers = new Set<() => void>()

export function registerMemoryTrimHandler(handler: () => void): () => void {
  trimHandlers.add(handler)
  return () => {
    trimHandlers.delete(handler)
  }
}

export function runMemoryTrimHandlers(): void {
  for (const fn of trimHandlers) {
    try {
      fn()
    } catch {
      // ignore individual cache clear errors
    }
  }
}
