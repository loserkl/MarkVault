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
  const [activeNote, setActiveNote] = useState<Note | null>(null)
  const [backlinks, setBacklinks] = useState<NoteSummary[]>([])
  const [saving, setSaving] = useState(false)

  const activeNoteRef = useRef<Note | null>(null)
  activeNoteRef.current = activeNote
  const savingRef = useRef(false)
  const setSavingState = useCallback((next: boolean) => {
    if (savingRef.current !== next) {
      savingRef.current = next
      setSaving(next)
    }
  }, [])
  const onNoteSavedRef = useRef(onNoteSaved)
  onNoteSavedRef.current = onNoteSaved

  // Track pending unsaved patch + baseRevision for optimistic concurrency (B5)
  const pendingRef = useRef<PendingPatch | null>(null)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const inFlightRef = useRef<Promise<void> | null>(null)
  const selectSeqRef = useRef(0)

  const markDirty = useCallback(() => {
    setSavingState(true)
  }, [setSavingState])

  const refreshBacklinks = useCallback(async (noteId: string | null) => {
    if (!noteId) {
      setBacklinks([])
      return
    }
    try {
      const bl = await window.api.getBacklinks(noteId)
      setBacklinks(bl)
    } catch {
      setBacklinks([])
    }
  }, [])

  useEffect(() => {
    void refreshBacklinks(activeNote?.id ?? null)
  }, [activeNote?.id, refreshBacklinks])

  const drainPendingSaves = useCallback(async () => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }

    // If a save is already in-flight, wait for it to finish, then re-check if more edits queued
    if (inFlightRef.current) {
      await inFlightRef.current
      if (!pendingRef.current) return
    }

    if (!pendingRef.current) {
      setSavingState(false)
      return
    }

    const readPending = (): PendingPatch | null => pendingRef.current

    const runLoop = async () => {
      setSavingState(true)
      try {
        while (readPending()) {
          const pending = readPending()!
          pendingRef.current = null

          const res = await window.api.updateNoteChecked(
            pending.noteId,
            { title: pending.title, contentMd: pending.contentMd },
            pending.baseRevision
          )

          if (res.status === 'conflict') {
            // Drop stale follow-up queued against the conflicted baseRevision
            const queuedAfterConflict = readPending()
            if (queuedAfterConflict && queuedAfterConflict.noteId === res.note.id) {
              pendingRef.current = null
            }
            if (activeNoteRef.current?.id === res.note.id) {
              setActiveNote(res.note)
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
          const queuedAfterSave = readPending()
          if (queuedAfterSave && queuedAfterSave.noteId === saved.id) {
            queuedAfterSave.baseRevision = saved.revision
          }

          setActiveNote((prev) =>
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
      } catch (err) {
        toast({
          kind: 'error',
          message: `保存失败：${err instanceof Error ? err.message : String(err)}`
        })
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
    await promise
  }, [onAfterSave, onOpenConflictCopy, setSavingState, toast])

  const scheduleSave = useCallback(
    (note: Note, nextTitle: string, nextContentMd: string) => {
      setSavingState(true)
      const prevPending = pendingRef.current
      const baseRevision =
        prevPending && prevPending.noteId === note.id ? prevPending.baseRevision : note.revision
      pendingRef.current = {
        noteId: note.id,
        title: nextTitle,
        contentMd: nextContentMd,
        baseRevision
      }
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
      saveTimerRef.current = setTimeout(() => {
        void drainPendingSaves()
      }, 240)
    },
    [drainPendingSaves, setSavingState]
  )

  const handleChangeTitle = useCallback(
    (title: string) => {
      const curr = activeNoteRef.current
      if (!curr || curr.isDeleted) return
      const next = { ...curr, title }
      setActiveNote(next)
      scheduleSave(curr, title, curr.contentMd)
    },
    [scheduleSave]
  )

  const handleChangeContent = useCallback(
    (contentMd: string) => {
      const curr = activeNoteRef.current
      if (!curr || curr.isDeleted) return
      const next = { ...curr, contentMd }
      setActiveNote(next)
      scheduleSave(curr, curr.title, contentMd)
    },
    [scheduleSave]
  )

  const flushPendingSave = useCallback(() => {
    commitFocusedNodeViewDraft()
    return drainPendingSaves()
  }, [drainPendingSaves])

  const selectNote = useCallback(
    async (id: string) => {
      const seq = ++selectSeqRef.current
      await flushPendingSave()
      const loaded = await window.api.getNote(id)
      // Ignore stale IPC responses when user clicks rapidly or holds ArrowDown
      if (selectSeqRef.current !== seq) return
      setActiveNote(loaded)
    },
    [flushPendingSave]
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
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = null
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
      if ((pendingRef.current && pendingRef.current.noteId === curr.id) || inFlightRef.current) {
        await drainPendingSaves()
      }
      const fresh = await window.api.getNote(curr.id)
      if (activeNoteRef.current?.id === curr.id) {
        setActiveNote(fresh)
      }
      await refreshBacklinks(fresh?.id ?? null)
    },
    [drainPendingSaves, refreshBacklinks]
  )

  return {
    activeNote,
    setActiveNote,
    backlinks,
    saving,
    markDirty,
    flushPendingSave,
    selectNote,
    handleChangeTitle,
    handleChangeContent,
    handleVaultReloaded,
    refreshBacklinks
  }
}
