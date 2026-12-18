import React, { useEffect, useMemo, useRef, useState } from 'react'
import 'katex/dist/katex.min.css'
import {
  ArrowLeft,
  Camera,
  ChevronDown,
  ChevronUp,
  Copy,
  Edit3,
  Link2,
  List,
  Lock,
  MoreHorizontal,
  Pin,
  Save,
  Search,
  Star,
  Trash2,
  X
} from 'lucide-react'
import type { Note, NoteSummary } from '@shared/types'
import { api, compressImageFileToDataUrl, isDirectMode } from '../lib/api'
import { browserDirectVault } from '../lib/directGit/browserVault'
import { renderMobileMarkdown } from '../lib/markdown'
import { offlineDb } from '../lib/offlineDb'
import { BottomSheet } from './BottomSheet'

interface NoteReaderViewProps {
  noteId: string
  initialEditing?: boolean
  onBack: () => void
  onOpenNote: (id: string) => void
  onNoteChanged: () => void
  onToast: (msg: string) => void
}

type FontScale = 'sm' | 'md' | 'lg'

export const NoteReaderView: React.FC<NoteReaderViewProps> = ({
  noteId,
  initialEditing = false,
  onBack,
  onOpenNote,
  onNoteChanged,
  onToast
}) => {
  const [note, setNote] = useState<Note | null>(null)
  const [backlinks, setBacklinks] = useState<NoteSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [offlineFallback, setOfflineFallback] = useState(false)

  const [editing, setEditing] = useState(initialEditing)
  const [draftTitle, setDraftTitle] = useState('')
  const [draftContent, setDraftContent] = useState('')
  const [saving, setSaving] = useState(false)
  const [uploadingPhoto, setUploadingPhoto] = useState(false)

  const [tocOpen, setTocOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [backlinksOpen, setBacklinksOpen] = useState(false)
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null)

  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [findMatchCount, setFindMatchCount] = useState(0)
  const [findActiveIdx, setFindActiveIdx] = useState(0)

  const [unlockPwd, setUnlockPwd] = useState('')
  const [unlocking, setUnlocking] = useState(false)
  const [unlockErr, setUnlockErr] = useState('')

  const [fontScale, setFontScale] = useState<FontScale>(() => {
    const saved = localStorage.getItem('mv_mobile_font_scale')
    return saved === 'sm' || saved === 'lg' ? saved : 'md'
  })

  const contentRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const photoInputRef = useRef<HTMLInputElement>(null)

  const loadNote = async () => {
    setLoading(true)
    try {
      const res = await api.getNote(noteId)
      setNote(res.note)
      setBacklinks(res.backlinks)
      setDraftTitle(res.note.title)
      setDraftContent(res.note.contentMd)
      setOfflineFallback(false)
      if (!isDirectMode()) offlineDb.saveNoteBody(res.note)
    } catch {
      const cached = await offlineDb.getNoteBody(noteId)
      if (cached) {
        setNote(cached)
        setDraftTitle(cached.title)
        setDraftContent(cached.contentMd)
        setOfflineFallback(true)
      } else {
        setNote(null)
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    setEditing(initialEditing)
    setFindOpen(false)
    setFindQuery('')
    loadNote()
  }, [noteId])

  const directMode = isDirectMode()

  const rendered = useMemo(() => {
    if (!note || note.lockedContentRedacted) return { html: '', headings: [] }
    return renderMobileMarkdown(note.contentMd, directMode)
  }, [note?.contentMd, note?.lockedContentRedacted, directMode])

  // Resolve vault images from IndexedDB / Gitee / GitHub blobs in Direct-Git mode
  useEffect(() => {
    if (!directMode || editing) return
    const root = contentRef.current
    if (!root) return
    const imgs = Array.from(root.querySelectorAll<HTMLImageElement>('img[data-vault-asset]'))
    if (imgs.length === 0) return
    let cancelled = false
    for (const img of imgs) {
      const relPath = img.dataset.vaultAsset
      if (!relPath) continue
      browserDirectVault.resolveAssetUrl(relPath).then((blobUrl) => {
        if (!cancelled && blobUrl) {
          img.src = blobUrl
        }
      })
    }
    return () => {
      cancelled = true
    }
  }, [directMode, editing, rendered.html])

  // In-note find highlighting in DOM
  useEffect(() => {
    const root = contentRef.current
    if (!root || editing) return

    // Clear previous marks
    const existing = root.querySelectorAll('mark.mv-find-mark')
    existing.forEach((m) => {
      const parent = m.parentNode
      if (!parent) return
      parent.replaceChild(document.createTextNode(m.textContent || ''), m)
      parent.normalize()
    })

    const q = findQuery.trim()
    if (!findOpen || !q) {
      setFindMatchCount(0)
      setFindActiveIdx(0)
      return
    }

    const lowerQ = q.toLowerCase()
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const nodes: Text[] = []
    let node: Node | null
    while ((node = walker.nextNode())) {
      if (node.textContent && node.textContent.toLowerCase().includes(lowerQ)) {
        nodes.push(node as Text)
      }
    }

    const marks: HTMLElement[] = []
    for (const textNode of nodes) {
      const text = textNode.textContent || ''
      const lower = text.toLowerCase()
      const frag = document.createDocumentFragment()
      let last = 0
      let idx = lower.indexOf(lowerQ, last)
      while (idx !== -1) {
        if (idx > last) frag.appendChild(document.createTextNode(text.slice(last, idx)))
        const mark = document.createElement('mark')
        mark.className = 'mv-find-mark'
        mark.textContent = text.slice(idx, idx + q.length)
        frag.appendChild(mark)
        marks.push(mark)
        last = idx + q.length
        idx = lower.indexOf(lowerQ, last)
      }
      if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)))
      textNode.parentNode?.replaceChild(frag, textNode)
    }

    setFindMatchCount(marks.length)
    setFindActiveIdx(0)
    if (marks[0]) {
      marks[0].classList.add('active')
      marks[0].scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }, [findQuery, findOpen, rendered.html, editing])

  const jumpFind = (delta: number) => {
    const root = contentRef.current
    if (!root || findMatchCount === 0) return
    const marks = Array.from(root.querySelectorAll('mark.mv-find-mark'))
    if (marks.length === 0) return
    marks.forEach((m) => m.classList.remove('active'))
    const nextIdx = (findActiveIdx + delta + marks.length) % marks.length
    setFindActiveIdx(nextIdx)
    marks[nextIdx].classList.add('active')
    marks[nextIdx].scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  const handleReaderClick = async (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement

    // 1. Tap to copy code block
    const copyBtn = target.closest<HTMLButtonElement>('button[data-copy-code]')
    if (copyBtn) {
      const block = copyBtn.closest('.mv-code-block')
      const code = block?.querySelector('pre code')?.textContent || ''
      if (code) {
        try {
          await navigator.clipboard.writeText(code)
          copyBtn.textContent = '已复制'
          setTimeout(() => {
            copyBtn.textContent = '复制'
          }, 1500)
        } catch {
          onToast('复制失败，请手动长按选择')
        }
      }
      return
    }

    // 2. Interactive checkbox toggle directly in reading mode!
    const checkbox = target.closest<HTMLInputElement>('input[data-task-line]')
    if (checkbox && note) {
      const lineIndex = Number(checkbox.dataset.taskLine)
      if (!Number.isInteger(lineIndex)) return
      try {
        const res = await api.toggleNoteTask(note.id, lineIndex)
        setNote(res.note)
        setDraftContent(res.note.contentMd)
        offlineDb.saveNoteBody(res.note)
        onNoteChanged()
      } catch (err) {
        checkbox.checked = !checkbox.checked
        onToast(err instanceof Error ? err.message : '离线时无法修改待办状态')
      }
      return
    }

    // 3. Clickable [[WikiLinks]]
    const wikiBtn = target.closest<HTMLButtonElement>('button[data-wikilink]')
    if (wikiBtn) {
      const rawTarget = wikiBtn.dataset.wikilink || ''
      if (!rawTarget) return
      try {
        const resolved = await api.resolveWiki(rawTarget)
        if (resolved.found && resolved.noteId) {
          onOpenNote(resolved.noteId)
        } else {
          onToast(`未找到关联笔记「${rawTarget}」`)
        }
      } catch {
        onToast('当前无法解析双链目标')
      }
      return
    }

    // 4. Tap image to open fullscreen lightbox
    if (target.tagName === 'IMG') {
      const img = target as HTMLImageElement
      if (img.src) setLightboxSrc(img.src)
    }
  }

  const handleSave = async () => {
    if (!note || saving) return
    setSaving(true)
    try {
      const res = await api.updateNote(note.id, {
        title: draftTitle.trim() || '未命名笔记',
        contentMd: draftContent,
        baseRevision: note.revision
      })
      setNote(res.note)
      setDraftTitle(res.note.title)
      setDraftContent(res.note.contentMd)
      offlineDb.saveNoteBody(res.note)
      setEditing(false)
      onNoteChanged()
      if (res.status === 'conflict') {
        onToast('检测到其他端同时修改，已自动生成冲突副本保留双方内容')
      } else {
        onToast('已保存并加入同步队列')
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const insertSnippet = (before: string, after = '', placeholder = '') => {
    const el = textareaRef.current
    if (!el) {
      setDraftContent((prev) => `${prev}${before}${placeholder}${after}`)
      return
    }
    const start = el.selectionStart
    const end = el.selectionEnd
    const selected = draftContent.slice(start, end) || placeholder
    const next = draftContent.slice(0, start) + before + selected + after + draftContent.slice(end)
    setDraftContent(next)
    requestAnimationFrame(() => {
      el.focus()
      const cursorPos = start + before.length + selected.length
      el.setSelectionRange(cursorPos, cursorPos)
    })
  }

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setUploadingPhoto(true)
    try {
      const { dataUrl, fileName } = await compressImageFileToDataUrl(file)
      const uploaded = await api.uploadAttachment(dataUrl, fileName)
      insertSnippet(`\n${uploaded.markdown}\n`)
      onToast('图片已压缩并插入笔记')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '图片上传失败')
    } finally {
      setUploadingPhoto(false)
    }
  }

  const handleUnlockNote = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!unlockPwd.trim() || unlocking) return
    setUnlocking(true)
    setUnlockErr('')
    try {
      await api.unlockNotes(unlockPwd.trim())
      setUnlockPwd('')
      onToast('私密笔记已解锁（30 分钟有效）')
      await loadNote()
      onNoteChanged()
    } catch (err) {
      setUnlockErr(err instanceof Error ? err.message : '密码错误')
    } finally {
      setUnlocking(false)
    }
  }

  const toggleFlag = async (field: 'isPinned' | 'isFavorite') => {
    if (!note) return
    try {
      const res = await api.updateNote(note.id, { [field]: !note[field] })
      setNote(res.note)
      onNoteChanged()
      onToast(
        field === 'isPinned'
          ? res.note.isPinned
            ? '已置顶笔记'
            : '已取消置顶'
          : res.note.isFavorite
            ? '已加入收藏'
            : '已取消收藏'
      )
    } catch (err) {
      onToast(err instanceof Error ? err.message : '操作失败')
    }
  }

  const handleDelete = async () => {
    if (!note) return
    if (!window.confirm(`确定将「${note.title}」移入回收站吗？`)) return
    try {
      await api.deleteNote(note.id)
      onNoteChanged()
      onToast('已移入回收站')
      onBack()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除失败')
    }
  }

  const changeFontScale = (scale: FontScale) => {
    setFontScale(scale)
    try {
      localStorage.setItem('mv_mobile_font_scale', scale)
    } catch {
      // ignore
    }
  }

  return (
    <div className="mv-shell">
      <header className="mv-topbar">
        <div className="mv-topbar-row">
          <button type="button" className="mv-icon-btn" onClick={onBack} aria-label="返回">
            <ArrowLeft size={20} />
          </button>

          <div
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: 15.5,
              fontWeight: 600,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap'
            }}
          >
            {editing ? '编辑笔记' : note?.title || '笔记详情'}
          </div>

          {!editing && note && !note.lockedContentRedacted && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              <button
                type="button"
                className={`mv-icon-btn ${findOpen ? 'accent' : ''}`}
                onClick={() => setFindOpen((v) => !v)}
                aria-label="页内查找"
              >
                <Search size={18} />
              </button>
              {rendered.headings.length > 0 && (
                <button
                  type="button"
                  className="mv-icon-btn"
                  onClick={() => setTocOpen(true)}
                  aria-label="目录大纲"
                >
                  <List size={18} />
                </button>
              )}
              <button
                type="button"
                className="mv-icon-btn"
                onClick={() => setMoreOpen(true)}
                aria-label="更多操作"
              >
                <MoreHorizontal size={18} />
              </button>
              {!offlineFallback && (
                <button
                  type="button"
                  className="mv-icon-btn accent"
                  onClick={() => setEditing(true)}
                  aria-label="编辑"
                >
                  <Edit3 size={18} />
                </button>
              )}
            </div>
          )}

          {editing && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button
                type="button"
                className="mv-btn mv-btn-secondary"
                style={{ minHeight: 34, padding: '0 10px' }}
                onClick={() => {
                  setDraftTitle(note?.title || '')
                  setDraftContent(note?.contentMd || '')
                  setEditing(false)
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="mv-btn mv-btn-primary"
                style={{ minHeight: 34, padding: '0 12px' }}
                onClick={handleSave}
                disabled={saving}
              >
                <Save size={15} />
                {saving ? '保存中' : '保存'}
              </button>
            </div>
          )}
        </div>

        {findOpen && !editing && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8 }}>
            <div className="mv-search-box" style={{ flex: 1, marginTop: 0, height: 34 }}>
              <Search size={14} style={{ color: 'var(--mv-text-muted)' }} />
              <input
                type="text"
                placeholder="在本文内查找..."
                value={findQuery}
                onChange={(e) => setFindQuery(e.target.value)}
                autoFocus
              />
              {findQuery && (
                <span style={{ fontSize: 12, color: 'var(--mv-text-muted)', whiteSpace: 'nowrap' }}>
                  {findMatchCount > 0 ? `${findActiveIdx + 1}/${findMatchCount}` : '0'}
                </span>
              )}
            </div>
            <button type="button" className="mv-icon-btn" onClick={() => jumpFind(-1)} aria-label="上一个">
              <ChevronUp size={17} />
            </button>
            <button type="button" className="mv-icon-btn" onClick={() => jumpFind(1)} aria-label="下一个">
              <ChevronDown size={17} />
            </button>
            <button
              type="button"
              className="mv-icon-btn"
              onClick={() => {
                setFindOpen(false)
                setFindQuery('')
              }}
              aria-label="关闭查找"
            >
              <X size={17} />
            </button>
          </div>
        )}
      </header>

      {loading ? (
        <div className="mv-empty">正在读取笔记...</div>
      ) : !note ? (
        <div className="mv-empty">未能加载该笔记（离线状态下仅已缓存的笔记可读）</div>
      ) : note.lockedContentRedacted ? (
        <main className="mv-scroll-fullscreen">
          <div className="mv-card" style={{ padding: 24, marginTop: 24, textAlign: 'center' }}>
            <Lock size={34} style={{ color: 'var(--mv-accent)', marginBottom: 10 }} />
            <h2 style={{ margin: '0 0 6px', fontSize: 18 }}>此笔记已加锁保护</h2>
            <p style={{ margin: '0 0 18px', fontSize: 13.5, color: 'var(--mv-text-secondary)' }}>
              请输入你在桌面端 MarkVault 设置的笔记锁密码以查看内容
            </p>
            <form onSubmit={handleUnlockNote}>
              <input
                type="password"
                className="mv-input"
                placeholder="输入笔记解锁密码"
                value={unlockPwd}
                onChange={(e) => setUnlockPwd(e.target.value)}
                autoFocus
              />
              {unlockErr && (
                <div style={{ marginTop: 8, fontSize: 13, color: 'var(--mv-danger)' }}>{unlockErr}</div>
              )}
              <button
                type="submit"
                className="mv-btn mv-btn-primary"
                style={{ width: '100%', marginTop: 12, minHeight: 42 }}
                disabled={unlocking || !unlockPwd.trim()}
              >
                {unlocking ? '正在解锁...' : '解锁查看'}
              </button>
            </form>
          </div>
        </main>
      ) : editing ? (
        <>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', padding: '12px 16px 0' }}>
            <input
              type="text"
              className="mv-input"
              placeholder="笔记标题"
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              style={{ fontSize: 17, fontWeight: 700, marginBottom: 10 }}
            />
            <textarea
              ref={textareaRef}
              className="mv-textarea"
              placeholder="支持标准 Markdown、- [ ] 待办项、代码块、公式与 [[双链]]..."
              value={draftContent}
              onChange={(e) => setDraftContent(e.target.value)}
              style={{
                flex: 1,
                fontFamily: 'var(--mv-font-mono)',
                fontSize: 14.5,
                resize: 'none',
                marginBottom: 8
              }}
            />
          </div>

          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={handlePhotoUpload}
          />
          <div className="mv-edit-toolbar">
            <button type="button" className="mv-edit-tool" onClick={() => insertSnippet('\n## ', '', '小标题')}>
              H2
            </button>
            <button type="button" className="mv-edit-tool" onClick={() => insertSnippet('**', '**', '加粗')}>
              B
            </button>
            <button type="button" className="mv-edit-tool" onClick={() => insertSnippet('\n- [ ] ', '', '待办事项')}>
              待办
            </button>
            <button type="button" className="mv-edit-tool" onClick={() => insertSnippet('\n```\n', '\n```\n', '')}>
              代码块
            </button>
            <button type="button" className="mv-edit-tool" onClick={() => insertSnippet('[[', ']]', '关联笔记')}>
              双链
            </button>
            <button
              type="button"
              className="mv-edit-tool"
              onClick={() => photoInputRef.current?.click()}
              disabled={uploadingPhoto}
            >
              <Camera size={14} /> {uploadingPhoto ? '上传中...' : '插图'}
            </button>
          </div>
        </>
      ) : (
        <main className="mv-scroll-fullscreen">
          {offlineFallback && (
            <div className="mv-pill warning" style={{ marginBottom: 10 }}>
              离线只读模式（来自本地缓存）
            </div>
          )}
          <h1 style={{ margin: '0 0 8px', fontSize: 23, lineHeight: 1.3, letterSpacing: '-0.02em' }}>
            {note.title || '未命名笔记'}
          </h1>
          <div className="mv-note-meta" style={{ marginTop: 0, marginBottom: 16 }}>
            <span>更新于 {new Date(note.updatedAt).toLocaleString('zh-CN', { hour12: false })}</span>
            <span>{note.wordCount} 字</span>
            {note.tags.map((t) => (
              <span key={t.id} className="mv-pill accent">
                #{t.name}
              </span>
            ))}
          </div>

          <div
            ref={contentRef}
            className={`mv-md font-${fontScale}`}
            onClick={handleReaderClick}
            dangerouslySetInnerHTML={{ __html: rendered.html }}
          />

          {backlinks.length > 0 && (
            <div className="mv-card" style={{ marginTop: 28 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13.5, fontWeight: 600, marginBottom: 8 }}>
                <Link2 size={15} style={{ color: 'var(--mv-accent)' }} />
                反向链接（{backlinks.length}）
              </div>
              {backlinks.map((bl) => (
                <button
                  key={bl.id}
                  type="button"
                  className="mv-list-row"
                  style={{ minHeight: 38, padding: '6px 8px' }}
                  onClick={() => onOpenNote(bl.id)}
                >
                  <span>{bl.title}</span>
                </button>
              ))}
            </div>
          )}
        </main>
      )}

      <BottomSheet open={tocOpen} title="文章目录大纲" onClose={() => setTocOpen(false)}>
        {rendered.headings.map((h) => (
          <button
            key={h.slug}
            type="button"
            className="mv-list-row"
            style={{ paddingLeft: 12 + (h.level - 1) * 14 }}
            onClick={() => {
              setTocOpen(false)
              setTimeout(() => {
                document.getElementById(h.slug)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }, 80)
            }}
          >
            <span style={{ fontWeight: h.level <= 2 ? 600 : 400 }}>{h.text}</span>
          </button>
        ))}
      </BottomSheet>

      <BottomSheet open={moreOpen} title="阅读与操作" onClose={() => setMoreOpen(false)}>
        <div style={{ padding: '6px 4px 12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 14, fontWeight: 600 }}>阅读字号</span>
          <div style={{ display: 'flex', gap: 6 }}>
            {(['sm', 'md', 'lg'] as FontScale[]).map((s) => (
              <button
                key={s}
                type="button"
                className={`mv-chip ${fontScale === s ? 'active' : ''}`}
                onClick={() => changeFontScale(s)}
              >
                {s === 'sm' ? '小' : s === 'md' ? '标准' : '大'}
              </button>
            ))}
          </div>
        </div>
        {note && (
          <>
            <button
              type="button"
              className="mv-list-row"
              onClick={() => {
                setMoreOpen(false)
                toggleFlag('isPinned')
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Pin size={16} /> {note.isPinned ? '取消置顶' : '置顶笔记'}
              </span>
            </button>
            <button
              type="button"
              className="mv-list-row"
              onClick={() => {
                setMoreOpen(false)
                toggleFlag('isFavorite')
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Star size={16} /> {note.isFavorite ? '取消收藏' : '加入收藏'}
              </span>
            </button>
            <button
              type="button"
              className="mv-list-row"
              onClick={async () => {
                setMoreOpen(false)
                try {
                  await navigator.clipboard.writeText(note.contentMd)
                  onToast('已复制全文 Markdown')
                } catch {
                  onToast('复制失败')
                }
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Copy size={16} /> 复制 Markdown 原文
              </span>
            </button>
            {backlinks.length > 0 && (
              <button
                type="button"
                className="mv-list-row"
                onClick={() => {
                  setMoreOpen(false)
                  setBacklinksOpen(true)
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Link2 size={16} /> 查看反向链接 ({backlinks.length})
                </span>
              </button>
            )}
            <button
              type="button"
              className="mv-list-row"
              style={{ color: 'var(--mv-danger)' }}
              onClick={() => {
                setMoreOpen(false)
                handleDelete()
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Trash2 size={16} /> 移入回收站
              </span>
            </button>
          </>
        )}
      </BottomSheet>

      <BottomSheet open={backlinksOpen} title="反向链接" onClose={() => setBacklinksOpen(false)}>
        {backlinks.map((bl) => (
          <button
            key={bl.id}
            type="button"
            className="mv-list-row"
            onClick={() => {
              setBacklinksOpen(false)
              onOpenNote(bl.id)
            }}
          >
            <span>{bl.title}</span>
          </button>
        ))}
      </BottomSheet>

      {lightboxSrc && (
        <div className="mv-lightbox" onClick={() => setLightboxSrc(null)}>
          <img src={lightboxSrc} alt="大图预览" />
        </div>
      )}
    </div>
  )
}
