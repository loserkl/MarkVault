import React, { useEffect, useState } from 'react'
import { History, RotateCcw, Save, Clock, FileText } from 'lucide-react'
import type { NoteVersion } from '@shared/types'
import { formatDateTime } from '../utils/format'
import { Button, EmptyState, Sheet, useConfirm } from '../ui'

interface VersionHistoryModalProps {
  open: boolean
  noteId: string | null
  noteTitle: string
  onBeforeSnapshot?: () => Promise<void>
  onClose: () => void
  onRestored: (noteId: string) => Promise<void>
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

export const VersionHistoryModal: React.FC<VersionHistoryModalProps> = ({
  open,
  noteId,
  noteTitle,
  onBeforeSnapshot,
  onClose,
  onRestored,
  onToast
}) => {
  const confirm = useConfirm()
  const [versions, setVersions] = useState<NoteVersion[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [restoring, setRestoring] = useState(false)

  const loadVersions = async () => {
    if (!noteId) return
    setLoading(true)
    try {
      const list = await window.api.listNoteVersions(noteId)
      setVersions(list)
      if (list.length > 0) setSelectedId(list[0].id)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (open && noteId) {
      void loadVersions()
    }
  }, [open, noteId])

  const selected = versions.find((v) => v.id === selectedId) || versions[0] || null

  const handleSaveManual = async () => {
    if (!noteId) return
    await onBeforeSnapshot?.()
    await window.api.saveNoteVersion(noteId, '手动快照')
    await loadVersions()
    onToast('已保存当前快照', 'success')
  }

  const handleRestore = async (ver: NoteVersion) => {
    if (!noteId) return
    const ok = await confirm({
      title: '恢复此历史版本？',
      message: `将把「${noteTitle}」恢复到 ${formatDateTime(ver.createdAt)} 的内容。恢复前会自动保留当前版本快照。`,
      confirmText: '恢复此版本'
    })
    if (!ok) return

    setRestoring(true)
    try {
      await window.api.restoreNoteVersion(noteId, ver.id)
      await onRestored(noteId)
      onToast('已恢复选定版本', 'success')
      onClose()
    } finally {
      setRestoring(false)
    }
  }

  return (
    <Sheet
      open={open && Boolean(noteId)}
      title={`历史版本 · ${noteTitle}`}
      icon={<History className="w-4 h-4" strokeWidth={1.75} />}
      widthClass="max-w-4xl"
      heightClass="h-[600px] max-h-[86vh]"
      headerExtra={
        <Button
          variant="secondary"
          size="sm"
          icon={<Save className="w-3.5 h-3.5" strokeWidth={1.75} />}
          onClick={() => void handleSaveManual()}
        >
          保存快照
        </Button>
      }
      onClose={onClose}
    >
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <div className="w-64 shrink-0 border-r border-separator bg-sidebar overflow-y-auto p-2 space-y-1">
          {loading ? (
            <div className="p-6 text-center text-footnote text-secondary">加载中…</div>
          ) : versions.length === 0 ? (
            <EmptyState
              compact
              icon={<History className="w-7 h-7" strokeWidth={1.5} />}
              title="暂无历史快照"
              description="编辑时会自动保存版本"
            />
          ) : (
            versions.map((v, idx) => (
              <button
                key={v.id}
                type="button"
                onClick={() => setSelectedId(v.id)}
                className={`w-full text-left p-2.5 rounded-md border transition-colors ${
                  selected?.id === v.id
                    ? 'bg-elevated border-accent'
                    : 'border-transparent hover:bg-subtle'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-caption font-medium px-1.5 py-0.5 rounded-sm bg-accent-soft text-accent truncate">
                    {idx === 0 ? '最新 · ' : ''}
                    {v.reason}
                  </span>
                  <span className="text-caption text-secondary tabular-nums shrink-0">
                    {v.wordCount} 字
                  </span>
                </div>
                <div className="mt-1.5 flex items-center gap-1 text-caption text-secondary tabular-nums">
                  <Clock className="w-3 h-3" strokeWidth={1.75} />
                  <span>{formatDateTime(v.createdAt)}</span>
                </div>
              </button>
            ))
          )}
        </div>

        <div className="flex-1 min-w-0 flex flex-col bg-window">
          {selected ? (
            <>
              <div className="px-5 py-3 border-b border-separator flex items-center justify-between gap-3 bg-list">
                <div className="min-w-0">
                  <div className="text-body font-semibold text-primary truncate">
                    {selected.title}
                  </div>
                  <div className="text-caption text-secondary">
                    保存于 {formatDateTime(selected.createdAt)} · {selected.wordCount} 字
                  </div>
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  loading={restoring}
                  icon={<RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  onClick={() => void handleRestore(selected)}
                >
                  恢复此版本
                </Button>
              </div>
              <div className="flex-1 overflow-y-auto p-5">
                <pre className="text-footnote font-mono leading-relaxed text-primary whitespace-pre-wrap break-words select-text">
                  {selected.contentMd || '（空白内容）'}
                </pre>
              </div>
            </>
          ) : (
            <EmptyState
              compact
              icon={<FileText className="w-8 h-8" strokeWidth={1.5} />}
              title="选择历史版本查看内容"
            />
          )}
        </div>
      </div>
    </Sheet>
  )
}
