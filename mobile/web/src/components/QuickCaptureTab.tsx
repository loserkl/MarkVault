import React, { useRef, useState } from 'react'
import { Camera, FileText, Send, Sparkles, X } from 'lucide-react'
import type { DailySummary, Folder } from '@shared/types'
import { api, compressImageFileToDataUrl, isDirectMode } from '../lib/api'
import { offlineDb } from '../lib/offlineDb'

interface QuickCaptureTabProps {
  dailySummary: DailySummary | null
  folders: Folder[]
  online: boolean
  pendingCount: number
  onCaptured: (newNoteId?: string) => void
  onOpenNote: (noteId: string) => void
  onToast: (msg: string) => void
}

export const QuickCaptureTab: React.FC<QuickCaptureTabProps> = ({
  dailySummary,
  folders,
  online,
  pendingCount,
  onCaptured,
  onOpenNote,
  onToast
}) => {
  const [mode, setMode] = useState<'memo' | 'note'>('memo')
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [folderId, setFolderId] = useState<string>('')
  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(null)
  const [photoName, setPhotoName] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const fileInputRef = useRef<HTMLInputElement>(null)

  const handlePickPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const compressed = await compressImageFileToDataUrl(file)
      setPhotoDataUrl(compressed.dataUrl)
      setPhotoName(compressed.fileName)
    } catch (err) {
      onToast(err instanceof Error ? err.message : '读取图片失败')
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return
    const cleaned = text.trim()
    if (!cleaned && !photoDataUrl) {
      onToast('请输入内容或拍一张照片')
      return
    }

    setSubmitting(true)
    try {
      if (!online && !isDirectMode()) {
        if (mode === 'memo') {
          await offlineDb.enqueuePending({
            kind: 'daily_memo',
            payload: { text: cleaned, imageDataUrl: photoDataUrl || undefined, imageName: photoName || undefined }
          })
        } else {
          await offlineDb.enqueuePending({
            kind: 'create_note',
            payload: {
              title: title.trim() || cleaned.split(/\r?\n/)[0].slice(0, 48) || '离线速记',
              contentMd: cleaned,
              folderId: folderId || null
            }
          })
        }
        setText('')
        setTitle('')
        setPhotoDataUrl(null)
        setPhotoName('')
        onCaptured()
        onToast('当前离线，已暂存本地队列，联网后自动同步')
        return
      }

      if (mode === 'memo') {
        await api.appendDailyMemo({
          text: cleaned,
          imageDataUrl: photoDataUrl || undefined,
          imageName: photoName || undefined
        })
        setText('')
        setPhotoDataUrl(null)
        setPhotoName('')
        onCaptured()
        onToast('已记入今日速记')
      } else {
        let finalContent = cleaned
        if (photoDataUrl) {
          const uploaded = await api.uploadAttachment(photoDataUrl, photoName || `photo-${Date.now()}.jpg`)
          finalContent = finalContent ? `${finalContent}\n\n${uploaded.markdown}` : uploaded.markdown
        }
        const fallbackTitle =
          title.trim() ||
          cleaned
            .split(/\r?\n/)[0]
            .replace(/^#+\s*/, '')
            .slice(0, 48) ||
          `速记 ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}`
        const res = await api.createNote({
          title: fallbackTitle,
          contentMd: finalContent,
          folderId: folderId || null
        })
        setTitle('')
        setText('')
        setPhotoDataUrl(null)
        setPhotoName('')
        onCaptured(res.note.id)
        onToast('已创建笔记并加入同步队列')
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <header className="mv-topbar">
        <div className="mv-topbar-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h1 className="mv-title">速记</h1>
            {pendingCount > 0 && (
              <span className="mv-pill warning">待同步 {pendingCount} 条</span>
            )}
          </div>
          {dailySummary?.noteId && (
            <button
              type="button"
              className="mv-btn mv-btn-secondary"
              style={{ minHeight: 32, padding: '0 10px', fontSize: 13 }}
              onClick={() => onOpenNote(dailySummary.noteId!)}
            >
              <FileText size={14} /> 今日日记
            </button>
          )}
        </div>

        <div className="mv-chips">
          <button
            type="button"
            className={`mv-chip ${mode === 'memo' ? 'active' : ''}`}
            onClick={() => setMode('memo')}
          >
            <Sparkles size={13} /> 记入今日速记
          </button>
          <button
            type="button"
            className={`mv-chip ${mode === 'note' ? 'active' : ''}`}
            onClick={() => setMode('note')}
          >
            <FileText size={13} /> 新建独立笔记
          </button>
        </div>
      </header>

      <main className="mv-scroll">
        <form className="mv-card" onSubmit={handleSubmit}>
          {mode === 'note' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 10 }}>
              <input
                type="text"
                className="mv-input"
                placeholder="笔记标题（留空则自动取首行）"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <select
                className="mv-select"
                value={folderId}
                onChange={(e) => setFolderId(e.target.value)}
              >
                <option value="">默认根目录（未分类）</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    文件夹：{f.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <textarea
            className="mv-textarea"
            rows={5}
            placeholder={
              mode === 'memo'
                ? '随时记录想法、会议纪要、网址或拍张白板照，会自动按时间追加到今天日记里...'
                : '输入 Markdown 笔记内容...'
            }
            value={text}
            onChange={(e) => setText(e.target.value)}
          />

          {photoDataUrl && (
            <div style={{ position: 'relative', marginTop: 10, display: 'inline-block' }}>
              <img
                src={photoDataUrl}
                alt="待上传图片"
                style={{
                  maxHeight: 150,
                  borderRadius: 10,
                  border: '1px solid var(--mv-border)',
                  display: 'block'
                }}
              />
              <button
                type="button"
                onClick={() => {
                  setPhotoDataUrl(null)
                  setPhotoName('')
                }}
                style={{
                  position: 'absolute',
                  top: -8,
                  right: -8,
                  width: 24,
                  height: 24,
                  borderRadius: '50%',
                  background: 'rgba(17,24,39,0.85)',
                  color: '#fff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}
                aria-label="移除图片"
              >
                <X size={14} />
              </button>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={handlePickPhoto}
          />

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginTop: 12,
              gap: 10
            }}
          >
            <button
              type="button"
              className="mv-btn mv-btn-secondary"
              onClick={() => fileInputRef.current?.click()}
            >
              <Camera size={16} /> 拍照 / 相册
            </button>

            <button
              type="submit"
              className="mv-btn mv-btn-primary"
              disabled={submitting || (!text.trim() && !photoDataUrl)}
            >
              <Send size={15} />
              {submitting ? '保存中...' : mode === 'memo' ? '存入今日速记' : '创建笔记'}
            </button>
          </div>
        </form>

        <div className="mv-section-label">
          今日速记（{dailySummary?.dateKey || '今天'} · {dailySummary?.memos.length ?? 0} 条）
        </div>

        {!dailySummary || dailySummary.memos.length === 0 ? (
          <div className="mv-card" style={{ textAlign: 'center', color: 'var(--mv-text-muted)', padding: 24 }}>
            今天还没有速记，写下一句话吧
          </div>
        ) : (
          <div className="mv-card" style={{ padding: '6px 14px' }}>
            {dailySummary.memos.map((m, idx) => (
              <div
                key={`${m.time}-${idx}`}
                style={{
                  padding: '10px 0',
                  borderBottom:
                    idx < dailySummary.memos.length - 1 ? '1px solid var(--mv-border)' : 'none',
                  display: 'flex',
                  gap: 10,
                  alignItems: 'flex-start'
                }}
              >
                <span className="mv-pill accent" style={{ flexShrink: 0, marginTop: 2 }}>
                  {m.time}
                </span>
                <div style={{ fontSize: 14.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                  {m.text}
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </>
  )
}
