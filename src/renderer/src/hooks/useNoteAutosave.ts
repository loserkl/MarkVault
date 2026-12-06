import { useCallback, useEffect, useRef, useState } from 'react'
import type { Note, NoteSummary, VaultReloadPayload } from '@shared/types'
import { useToast } from '../ui'

interface UseNoteAutosaveParams {
  onAfterSave: () => Promise<void>
  onOpenConflictCopy: (conflictCopyId: string) => void
}

export function useNoteAutosave({ onAfterSave, onOpenConflictCopy }: UseNoteAutosaveParams) {
  const toast = useToast()
  const [activeNote, setActiveNote] = useState<Note | null>(null)
  const [backlinks, setBacklinks] = useState<NoteSummary[]>([])
  const [saving, setSaving] = useState(false)

  const activeNoteRef = useRef<Note | null>(null)
  activeNoteRef.current = activeNote

  // Track pending unsaved patch + baseRevision for optimistic concurrency (B5)
  const pendingRef = useRef<{
    noteId: string
    title: string
    contentMd: string
    baseRevision: number
  } | null>(null)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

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

  const commitPending = useCallback(async () => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    const pending = pendingRef.current
    if (!pending) return
    pendingRef.current = null

    setSaving(true)
    try {
      const res = await window.api.updateNoteChecked(
        pending.noteId,
        { title: pending.title, contentMd: pending.contentMd },
        pending.baseRevision
      )

      if (res.status === 'conflict') {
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
        return
      }

      const saved = res.note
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
      await onAfterSave()
    } catch (err) {
      toast({
        kind: 'error',
        message: `保存失败：${err instanceof Error ? err.message : String(err)}`
      })
    } finally {
      setSaving(false)
    }
  }, [onAfterSave, onOpenConflictCopy, toast])

  const scheduleSave = useCallback(
    (note: Note, nextTitle: string, nextContentMd: string) => {
      setSaving(true)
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
        void commitPending()
      }, 420)
    },
    [commitPending]
  )

  const handleChangeTitle = useCallback(
    (title: string) => {
      const curr = activeNoteRef.current
      if (!curr) return
      const next = { ...curr, title }
      setActiveNote(next)
      scheduleSave(curr, title, curr.contentMd)
    },
    [scheduleSave]
  )

  const handleChangeContent = useCallback(
    (contentMd: string) => {
      const curr = activeNoteRef.current
      if (!curr) return
      const next = { ...curr, contentMd }
      setActiveNote(next)
      scheduleSave(curr, curr.title, contentMd)
    },
    [scheduleSave]
  )

  const selectNote = useCallback(
    async (id: string) => {
      await commitPending()
      const loaded = await window.api.getNote(id)
      setActiveNote(loaded)
    },
    [commitPending]
  )

  // Flush on window blur and on main-process pre-integration sync:flush-request (B4)
  useEffect(() => {
    const onBlur = () => void commitPending()
    window.addEventListener('blur', onBlur)
    const unsubFlush = window.api.onSyncFlushRequest((requestId) => {
      void commitPending().finally(() => {
        window.api.ackSyncFlush(requestId)
      })
    })
    return () => {
      window.removeEventListener('blur', onBlur)
      unsubFlush()
    }
  }, [commitPending])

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
      // If user has unsaved edits in flight, flush them via baseRevision check so nothing is lost
      if (pendingRef.current && pendingRef.current.noteId === curr.id) {
        await commitPending()
      }
      const fresh = await window.api.getNote(curr.id)
      setActiveNote(fresh)
      await refreshBacklinks(fresh?.id ?? null)
    },
    [commitPending, refreshBacklinks]
  )

  return {
    activeNote,
    setActiveNote,
    backlinks,
    saving,
    flushPendingSave: commitPending,
    selectNote,
    handleChangeTitle,
    handleChangeContent,
    handleVaultReloaded,
    refreshBacklinks
  }
}
