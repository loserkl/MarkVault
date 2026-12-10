import { useCallback, useEffect, useRef, useState } from 'react'
import type { Note, NoteSummary, VaultReloadPayload } from '@shared/types'
import { useToast } from '../ui'
import { commitFocusedNodeViewDraft } from '../components/editor/nodeViewDraft'

interface PendingPatch {
  noteId: string
  title: string
  contentMd: string
  baseRevision: number
}

interface UseNoteAutosaveParams {
  onAfterSave: () => Promise<void>
  onNoteSaved?: (saved: Note) => void
  onOpenConflictCopy: (conflictCopyId: string) => void
}

export function useNoteAutosave({
  onAfterSave,
  onNoteSaved,
  onOpenConflictCopy
}: UseNoteAutosaveParams) {
  const toast = useToast()
  const [activeNote, setActiveNoteState] = useState<Note | null>(null)
  const [pendingNoteId, setPendingNoteId] = useState<string | null>(null)
  const [backlinks, setBacklinks] = useState<NoteSummary[]>([])
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)

  const activeNoteRef = useRef<Note | null>(null)
  activeNoteRef.current = activeNote
  const savingRef = useRef(false)
  const savingIndicatorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const setSavingState = useCallback((next: boolean) => {
    if (savingIndicatorTimerRef.current) {
      clearTimeout(savingIndicatorTimerRef.current)
      savingIndicatorTimerRef.current = null
    }
    if (savingRef.current !== next) {
      savingRef.current = next
      setSaving(next)
    }
  }, [])
  const scheduleDelayedSavingIndicator = useCallback(() => {
    if (savingRef.current || savingIndicatorTimerRef.current) {
      return
    }
    // Local SQLite saves finish in ~2ms; delay visual spinner by 450ms so typing never
    // triggers 2x whole-app re-renders or flashes yellow "保存中…" every 500ms.
    savingIndicatorTimerRef.current = setTimeout(() => {
      savingIndicatorTimerRef.current = null
      if (inFlightRef.current && !savingRef.current) {
        savingRef.current = true
        setSaving(true)
      }
    }, 450)
  }, [])
  const onNoteSavedRef = useRef(onNoteSaved)
  onNoteSavedRef.current = onNoteSaved

  // Per-note pending patch map so fast note switches NEVER drop Note A's queued save (B5)
  const pendingMapRef = useRef<Map<string, PendingPatch>>(new Map())
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const inFlightRef = useRef<Promise<boolean> | null>(null)
  const selectSeqRef = useRef(0)
  const backlinksSeqRef = useRef(0)

  const cancelPendingSelect = useCallback(() => {
    selectSeqRef.current++
    setPendingNoteId(null)
  }, [])

  // Safe setter that synchronously updates activeNoteRef and invalidates any stale in-flight selectNote()
  const setActiveNote = useCallback<React.Dispatch<React.SetStateAction<Note | null>>>(
    (action) => {
      selectSeqRef.current++
      setPendingNoteId(null)
      if (typeof action === 'function') {
        setActiveNoteState((prev) => {
          const next = action(prev)
          activeNoteRef.current = next
          return next
        })
      } else {
        activeNoteRef.current = action
        setActiveNoteState(action)
      }
    },
    []
  )

  const markDirty = useCallback(() => {
    // Kept for editor dirty lifecycle compatibility without forcing immediate whole-app re-render
  }, [])

  const markClean = useCallback(() => {
    if (pendingMapRef.current.size === 0 && !inFlightRef.current) {
      setSavingState(false)
    }
  }, [setSavingState])

  const refreshBacklinks = useCallback(async (noteId: string | null) => {
    const seq = ++backlinksSeqRef.current
    if (!noteId) {
      setBacklinks([])
      return
    }
    try {
      const bl = await window.api.getBacklinks(noteId)
      if (seq === backlinksSeqRef.current) setBacklinks(bl)
    } catch {
      if (seq === backlinksSeqRef.current) setBacklinks([])
    }
  }, [])

  useEffect(() => {
    void refreshBacklinks(activeNote?.id ?? null)
  }, [activeNote?.id, refreshBacklinks])

  const drainPendingSaves = useCallback(async () => {
    // Mesa-monitor loop: if multiple flush callers await the same in-flight save,
    // re-check inFlightRef after each wake so two runLoop() instances never overlap.
    while (inFlightRef.current) {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }
      const saved = await inFlightRef.current
      if (!saved) return false
    }

    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }

    if (pendingMapRef.current.size === 0) {
      setSavingState(false)
      return true
    }

    const takeNextPending = (): PendingPatch | null => {
      const first = pendingMapRef.current.entries().next()
      if (first.done) return null
      const [id, patch] = first.value
      pendingMapRef.current.delete(id)
      return patch
    }

    const runLoop = async () => {
      scheduleDelayedSavingIndicator()
      setSaveFailed((prev) => (prev ? false : prev))
      try {
        while (pendingMapRef.current.size > 0) {
          const pending = takeNextPending()
          if (!pending) break

          let res: Awaited<ReturnType<typeof window.api.updateNoteChecked>>
          try {
            res = await window.api.updateNoteChecked(
              pending.noteId,
              { title: pending.title, contentMd: pending.contentMd },
              pending.baseRevision
            )
          } catch (err) {
            if (!pendingMapRef.current.has(pending.noteId)) {
              pendingMapRef.current.set(pending.noteId, pending)
            }
            if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
            saveTimerRef.current = null
            setSaveFailed(true)
            toast({
              kind: 'error',
              message: `保存失败，草稿已保留：${err instanceof Error ? err.message : String(err)}`
            })
            return false
          }

          if (res.status === 'conflict') {
            // Drop stale follow-up queued against the conflicted baseRevision
            pendingMapRef.current.delete(res.note.id)
            if (activeNoteRef.current?.id === res.note.id) {
              activeNoteRef.current = res.note
              setActiveNoteState(res.note)
            }
            await onAfterSave()
            toast({
              kind: 'info',
              message: '此笔记已在其他设备更新，你的修改已另存为冲突副本',
              action: {
                label: '查看',
                onClick: () => onOpenConflictCopy(res.conflictCopyId)
              },
              durationMs: 6000
            })
            continue
          }

          const saved = res.note
          if (res.updatedWikiLinkNoteIds && res.updatedWikiLinkNoteIds.length > 0) {
            toast({
              kind: 'info',
              message: `已同步更新 ${res.updatedWikiLinkNoteIds.length} 篇笔记中的双链引用`
            })
            void refreshBacklinks(saved.id)
          }
          // Critical concurrency fix: if user kept typing while IPC was in flight,
          // advance queued patch's baseRevision so the follow-up save never triggers a false conflict!
          const queuedAfterSave = pendingMapRef.current.get(saved.id)
          if (queuedAfterSave) {
            queuedAfterSave.baseRevision = saved.revision
          }

          // Synchronously advance activeNoteRef.current.revision BEFORE React's next render
          // so edits arriving immediately after IPC resolution never queue a stale baseRevision.
          if (activeNoteRef.current && activeNoteRef.current.id === saved.id) {
            activeNoteRef.current = {
              ...activeNoteRef.current,
              summary: saved.summary,
              wordCount: saved.wordCount,
              updatedAt: saved.updatedAt,
              revision: saved.revision
            }
          }

          setActiveNoteState((prev) =>
            prev && prev.id === saved.id
              ? {
                  ...prev,
                  summary: saved.summary,
                  wordCount: saved.wordCount,
                  updatedAt: saved.updatedAt,
                  revision: saved.revision
                }
              : prev
          )
          if (onNoteSavedRef.current) {
            onNoteSavedRef.current(saved)
          } else {
            await onAfterSave()
          }
        }
        return true
      } catch (err) {
        toast({
          kind: 'error',
          message: `刷新笔记时出错：${err instanceof Error ? err.message : String(err)}`
        })
        return pendingMapRef.current.size === 0
      } finally {
        setSavingState(false)
      }
    }

    const promise = runLoop().finally(() => {
      if (inFlightRef.current === promise) {
        inFlightRef.current = null
      }
    })
    inFlightRef.current = promise
    return promise
  }, [onAfterSave, onOpenConflictCopy, refreshBacklinks, scheduleDelayedSavingIndicator, setSavingState, toast])

  const scheduleSave = useCallback(
    (note: Note, nextTitle: string, nextContentMd: string) => {
      const prevPending = pendingMapRef.current.get(note.id)
      const baseRevision = prevPending ? prevPending.baseRevision : note.revision
      pendingMapRef.current.set(note.id, {
        noteId: note.id,
        title: nextTitle,
        contentMd: nextContentMd,
        baseRevision
      })
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
      saveTimerRef.current = setTimeout(() => {
        void drainPendingSaves()
      }, 240)
    },
    [drainPendingSaves, setSavingState]
  )

  const handleChangeTitle = useCallback(
    (title: string, targetNoteId?: string) => {
      const curr = activeNoteRef.current
      if (!curr || curr.isDeleted || curr.lockedContentRedacted) return
      if (targetNoteId && curr.id !== targetNoteId) return
      const next = { ...curr, title }
      activeNoteRef.current = next
      setActiveNoteState(next)
      scheduleSave(curr, title, curr.contentMd)
    },
    [scheduleSave]
  )

  const handleChangeContent = useCallback(
    (contentMd: string, targetNoteId?: string) => {
      const curr = activeNoteRef.current
      if (!curr || curr.isDeleted || curr.lockedContentRedacted) return
      if (targetNoteId && curr.id !== targetNoteId) return
      const next = { ...curr, contentMd }
      activeNoteRef.current = next
      setActiveNoteState(next)
      scheduleSave(curr, curr.title, contentMd)
    },
    [scheduleSave]
  )

  const discardPendingForNote = useCallback(
    (noteId?: string) => {
      if (noteId) {
        pendingMapRef.current.delete(noteId)
      } else {
        pendingMapRef.current.clear()
      }
      if (pendingMapRef.current.size === 0) {
        if (saveTimerRef.current) {
          clearTimeout(saveTimerRef.current)
          saveTimerRef.current = null
        }
        if (!inFlightRef.current) {
          setSavingState(false)
        }
        setSaveFailed(false)
      }
    },
    [setSavingState]
  )

  const flushPendingSave = useCallback(() => {
    commitFocusedNodeViewDraft()
    return drainPendingSaves()
  }, [drainPendingSaves])

  const selectNote = useCallback(
    async (id: string) => {
      const seq = ++selectSeqRef.current
      if (activeNoteRef.current?.id !== id) {
        setPendingNoteId(id)
      }
      if (!(await flushPendingSave()) || selectSeqRef.current !== seq) {
        if (selectSeqRef.current === seq) {
          setPendingNoteId(null)
        }
        return false
      }
      try {
        const loaded = await window.api.getNote(id)
        if (selectSeqRef.current !== seq) {
          return false
        }
        if (!loaded) {
          setPendingNoteId(null)
          toast({ kind: 'info', message: '这篇笔记已不存在' })
          return false
        }
        // Flush any late edits typed into the previous note while getNote() was in flight
        commitFocusedNodeViewDraft()
        if (pendingMapRef.current.size > 0 && loaded.id !== activeNoteRef.current?.id) {
          void drainPendingSaves()
        }
        activeNoteRef.current = loaded
        setPendingNoteId(null)
        setActiveNoteState(loaded)
        return true
      } catch (err) {
        if (selectSeqRef.current === seq) {
          setPendingNoteId(null)
          toast({ kind: 'error', message: `打开笔记失败：${err instanceof Error ? err.message : String(err)}` })
        }
        return false
      }
    },
    [drainPendingSaves, flushPendingSave, toast]
  )

  // Flush on window blur and on main-process pre-integration sync:flush-request (B4)
  useEffect(() => {
    const onBlur = () => void flushPendingSave()
    window.addEventListener('blur', onBlur)
    const unsubFlush = window.api.onSyncFlushRequest((requestId) => {
      void flushPendingSave().finally(() => {
        window.api.ackSyncFlush(requestId)
      })
    })
    return () => {
      window.removeEventListener('blur', onBlur)
      unsubFlush()
    }
  }, [flushPendingSave])

  useEffect(() => () => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    if (savingIndicatorTimerRef.current) {
      clearTimeout(savingIndicatorTimerRef.current)
      savingIndicatorTimerRef.current = null
    }
  }, [])

  // Refresh active note safely on vault:reloaded without clobbering unsaved edits
  const handleVaultReloaded = useCallback(
    async (payload?: VaultReloadPayload) => {
      const curr = activeNoteRef.current
      if (!curr) return
      const changedIds = payload?.changedNoteIds
      if (changedIds && changedIds.length > 0 && !changedIds.includes(curr.id)) {
        await refreshBacklinks(curr.id)
        return
      }
      commitFocusedNodeViewDraft()
      if (pendingMapRef.current.has(curr.id) || inFlightRef.current) {
        if (!(await drainPendingSaves())) return
      }
      const fresh = await window.api.getNote(curr.id)
      // Never clobber fresh typing that started while getNote() was in-flight
      if (
        activeNoteRef.current?.id === curr.id &&
        !pendingMapRef.current.has(curr.id) &&
        !inFlightRef.current
      ) {
        activeNoteRef.current = fresh
        setActiveNoteState(fresh)
      }
      await refreshBacklinks(fresh?.id ?? null)
    },
    [drainPendingSaves, refreshBacklinks]
  )

  return {
    activeNote,
    pendingNoteId,
    setActiveNote,
    backlinks,
    saving,
    saveFailed,
    markDirty,
    markClean,
    cancelPendingSelect,
    flushPendingSave,
    discardPendingForNote,
    selectNote,
    handleChangeTitle,
    handleChangeContent,
    handleVaultReloaded
  }
}
