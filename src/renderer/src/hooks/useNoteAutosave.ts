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
  const [saveFailed, setSaveFailed] = useState(false)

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
  const inFlightRef = useRef<Promise<boolean> | null>(null)
  const selectSeqRef = useRef(0)
  const backlinksSeqRef = useRef(0)

  const markDirty = useCallback(() => {
    setSavingState(true)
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

    if (!pendingRef.current) {
      setSavingState(false)
      return true
    }

    const readPending = (): PendingPatch | null => pendingRef.current

    const runLoop = async () => {
      setSavingState(true)
      setSaveFailed(false)
      try {
        while (readPending()) {
          const pending = readPending()!
          pendingRef.current = null

          let res: Awaited<ReturnType<typeof window.api.updateNoteChecked>>
          try {
            res = await window.api.updateNoteChecked(
              pending.noteId,
              { title: pending.title, contentMd: pending.contentMd },
              pending.baseRevision
            )
          } catch (err) {
            pendingRef.current = readPending() ?? pending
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
        return true
      } catch (err) {
        toast({
          kind: 'error',
          message: `刷新笔记时出错：${err instanceof Error ? err.message : String(err)}`
        })
        return !readPending()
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
      if (!curr || curr.isDeleted || curr.lockedContentRedacted) return
      const next = { ...curr, title }
      activeNoteRef.current = next
      setActiveNote(next)
      scheduleSave(curr, title, curr.contentMd)
    },
    [scheduleSave]
  )

  const handleChangeContent = useCallback(
    (contentMd: string) => {
      const curr = activeNoteRef.current
      if (!curr || curr.isDeleted || curr.lockedContentRedacted) return
      const next = { ...curr, contentMd }
      activeNoteRef.current = next
      setActiveNote(next)
      scheduleSave(curr, curr.title, contentMd)
    },
    [scheduleSave]
  )

  const discardPendingForNote = useCallback(
    (noteId?: string) => {
      if (pendingRef.current && (!noteId || pendingRef.current.noteId === noteId)) {
        pendingRef.current = null
        if (saveTimerRef.current) {
          clearTimeout(saveTimerRef.current)
          saveTimerRef.current = null
        }
        setSavingState(false)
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
      if (!(await flushPendingSave()) || selectSeqRef.current !== seq) return false
      try {
        const loaded = await window.api.getNote(id)
        if (selectSeqRef.current !== seq) return false
        if (!loaded) {
          toast({ kind: 'info', message: '这篇笔记已不存在' })
          return false
        }
        setActiveNote(loaded)
        return true
      } catch (err) {
        if (selectSeqRef.current === seq) {
          toast({ kind: 'error', message: `打开笔记失败：${err instanceof Error ? err.message : String(err)}` })
        }
        return false
      }
    },
    [flushPendingSave, toast]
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
      commitFocusedNodeViewDraft()
      if ((pendingRef.current && pendingRef.current.noteId === curr.id) || inFlightRef.current) {
        if (!(await drainPendingSaves())) return
      }
      const fresh = await window.api.getNote(curr.id)
      // Never clobber fresh typing that started while getNote() was in-flight
      if (
        activeNoteRef.current?.id === curr.id &&
        !pendingRef.current &&
        !inFlightRef.current
      ) {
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
    saveFailed,
    markDirty,
    flushPendingSave,
    discardPendingForNote,
    selectNote,
    handleChangeTitle,
    handleChangeContent,
    handleVaultReloaded
  }
}
