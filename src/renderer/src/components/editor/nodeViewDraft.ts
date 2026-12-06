import { useEffect, useRef } from 'react'

const commitEvent = 'markvault:commit-node-view-draft'

export function commitFocusedNodeViewDraft(): void {
  const focused = document.activeElement
  if (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement) {
    focused.dispatchEvent(new Event(commitEvent))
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
