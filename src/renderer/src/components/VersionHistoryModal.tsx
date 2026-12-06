import React, { useEffect, useState } from 'react'
import { X, History, RotateCcw, Save, Clock, FileText } from 'lucide-react'
import type { NoteVersion } from '@shared/types'
import { formatDateTime } from '../utils/format'

interface VersionHistoryModalProps {
  open: boolean
  noteId: string | null
  noteTitle: string
  onClose: () => void
  onRestored: (noteId: string) => Promise<void>
  onToast: (msg: string) => void
}

export const VersionHistoryModal: React.FC<VersionHistoryModalProps> = ({
  open,
  noteId,
  noteTitle,
  onClose,
  onRestored,
  onToast
}) => {
  const [versions, setVersions] = useState<NoteVersion[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)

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

  if (!open || !noteId) return null

  const selected = versions.find((v) => v.id === selectedId) || versions[0] || null

  const handleSaveManual = async () => {
    await window.api.saveNoteVersion(noteId, '手动保存快照')
    await loadVersions()
    onToast('已为当前笔记保存一个历史版本快照')
  }

  const handleRestore = async (ver: NoteVersion) => {
    if (
      !window.confirm(
        `确定将《${noteTitle}》恢复到 ${formatDateTime(ver.createdAt)} 的历史版本吗？\n\n（系统会先自动备份你当前的内容，随时可以反悔恢复）`
      )
    ) {
      return
    }
    await window.api.restoreNoteVersion(noteId, ver.id)
    await onRestored(noteId)
    onToast('已安全恢复到选定历史版本（原当前版本已自动留存快照）')
    onClose()
  }

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[60] bg-slate-950/50 backdrop-blur-[3px] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl h-[620px] max-h-[88vh] bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 flex flex-col overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <History className="w-4 h-4 text-indigo-500 shrink-0" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
              历史版本时光机 · {noteTitle}
            </h3>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => void handleSaveManual()}
              className="px-3 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-xs font-medium flex items-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5" />
              保存当前快照
            </button>
            <button
              onClick={onClose}
              className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Left Timeline */}
          <div className="w-64 shrink-0 border-r border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 overflow-y-auto p-2.5 space-y-1.5">
            {loading ? (
              <div className="p-6 text-center text-xs text-slate-400">加载历史记录中...</div>
            ) : versions.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400 leading-relaxed">
                暂无历史快照。点击右上角「保存当前快照」或在继续编辑时自动留存。
              </div>
            ) : (
              versions.map((v, idx) => (
                <button
                  key={v.id}
                  onClick={() => setSelectedId(v.id)}
                  className={`w-full text-left p-2.5 rounded-xl border transition-all ${
                    selected?.id === v.id
                      ? 'bg-white dark:bg-slate-900 border-indigo-400 shadow-sm'
                      : 'border-transparent hover:bg-white/70 dark:hover:bg-slate-900/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300">
                      {idx === 0 ? '最新 · ' : ''}
                      {v.reason}
                    </span>
                    <span className="text-[10.5px] text-slate-400 tabular-nums">
                      {v.wordCount} 字
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    <Clock className="w-3 h-3" />
                    {formatDateTime(v.createdAt)}
                  </div>
                </button>
              ))
            )}
          </div>

          {/* Right Version Content Preview */}
          <div className="flex-1 min-w-0 flex flex-col">
            {selected ? (
              <>
                <div className="px-5 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50/40 dark:bg-slate-900/40">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {selected.title}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      保存于 {formatDateTime(selected.createdAt)} · 共 {selected.wordCount} 字
                    </div>
                  </div>
                  <button
                    onClick={() => void handleRestore(selected)}
                    className="shrink-0 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium flex items-center gap-1.5 shadow-sm"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    恢复到此版本
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto p-5">
                  <pre className="text-xs font-mono leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-wrap break-words select-text">
                    {selected.contentMd || '（空白内容）'}
                  </pre>
                </div>
              </>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center text-slate-400 text-xs">
                <FileText className="w-8 h-8 mb-2 opacity-30" />
                <span>选择左侧任意历史版本预览内容</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
