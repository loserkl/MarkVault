import { useEffect, useRef } from 'react'

const commitEvent = 'markvault:commit-node-view-draft'
const contentFlushers = new Set<() => void>()

export function registerEditorContentFlusher(flusher: () => void): () => void {
  contentFlushers.add(flusher)
  return () => {
    contentFlushers.delete(flusher)
  }
}

export function commitFocusedNodeViewDraft(): void {
  const focused = document.activeElement
  if (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement) {
    focused.dispatchEvent(new Event(commitEvent))
  }
  for (const flush of contentFlushers) {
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
    const input = inputRef.current
    if (!editing || !input) return
    const save = () => commitRef.current()
    input.addEventListener(commitEvent, save)
    return () => input.removeEventListener(commitEvent, save)
  }, [editing])

  return inputRef
}
