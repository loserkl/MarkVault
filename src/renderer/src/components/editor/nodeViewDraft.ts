import { useEffect, useRef } from 'react'

const commitEvent = 'markvault:commit-node-view-draft'
const draftCommitters = new Set<() => void>()
const contentFlushers = new Set<() => void>()

export function registerEditorContentFlusher(flusher: () => void): () => void {
  contentFlushers.add(flusher)
  return () => {
    contentFlushers.delete(flusher)
  }
}

export function commitFocusedNodeViewDraft(): void {
  // Commit ALL active NodeView drafts exactly once (never double-fire via synthetic DOM event)
  const committed = new Set<() => void>()
  for (const commit of Array.from(draftCommitters)) {
    committed.add(commit)
    commit()
  }
  const focused = document.activeElement
  if (
    committed.size === 0 &&
    (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement)
  ) {
    focused.dispatchEvent(new Event(commitEvent))
  }
  for (const flush of Array.from(contentFlushers)) {
    flush()
  }
}

export function useNodeViewDraftInput<T extends HTMLInputElement | HTMLTextAreaElement>(
  editing: boolean,
  commit: () => void
) {
  const inputRef = useRef<T>(null)
  const commitRef = useRef(commit)
  commitRef.current = commit

  useEffect(() => {
    if (!editing) return
    const save = () => commitRef.current()
    draftCommitters.add(save)
    const input = inputRef.current
    input?.addEventListener(commitEvent, save)
    return () => {
      draftCommitters.delete(save)
      input?.removeEventListener(commitEvent, save)
    }
  }, [editing])

  return inputRef
}
