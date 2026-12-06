import React, { useEffect, useMemo, useRef, useState } from 'react'
import { EditorState, Compartment } from '@codemirror/state'
import { EditorView, keymap, placeholder as cmPlaceholder, drawSelection } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { languages } from '@codemirror/language-data'
import { syntaxHighlighting, defaultHighlightStyle, HighlightStyle } from '@codemirror/language'
import { tags as lezerTags } from '@lezer/highlight'
import {
  Bold,
  Italic,
  Strikethrough,
  Heading1,
  Heading2,
  Heading3,
  Code,
  FileCode,
  Quote,
  List,
  CheckSquare,
  Table as TableIcon,
  Link as LinkIcon,
  Image as ImageIcon,
  Columns2,
  Eye,
  PencilLine,
  ListTree,
  Plus,
  X,
  Folder as FolderIcon,
  AlertTriangle,
  Check,
  Trash2,
  RotateCcw
} from 'lucide-react'
import type { Folder, Note } from '@shared/types'
import { renderMarkdownWithToc, toggleTaskCheckboxInMarkdown } from '../utils/markdown'

export type EditorViewMode = 'split' | 'edit' | 'preview'

interface MarkdownEditorProps {
  note: Note | null
  folders: Folder[]
  isDark: boolean
  onChangeTitle: (title: string) => void
  onChangeContent: (contentMd: string) => void
  onChangeFolder: (folderId: string | null) => void
  onAddTag: (noteId: string, tagName: string) => Promise<void>
  onRemoveTag: (noteId: string, tagId: string) => Promise<void>
  onResolveConflict: (noteId: string, action: 'keep_as_normal' | 'delete') => Promise<void>
  onRestoreNote: (noteId: string) => Promise<void>
  onToast: (msg: string) => void
}

const darkHighlightStyle = HighlightStyle.define([
  { tag: lezerTags.heading, color: '#60a5fa', fontWeight: 'bold' },
  { tag: lezerTags.strong, color: '#f8fafc', fontWeight: 'bold' },
  { tag: lezerTags.emphasis, color: '#cbd5e1', fontStyle: 'italic' },
  { tag: lezerTags.strikethrough, textDecoration: 'line-through', color: '#94a3b8' },
  { tag: lezerTags.link, color: '#38bdf8' },
  { tag: lezerTags.url, color: '#38bdf8' },
  { tag: lezerTags.monospace, color: '#f472b6' },
  { tag: lezerTags.quote, color: '#94a3b8', fontStyle: 'italic' },
  { tag: lezerTags.keyword, color: '#c084fc' },
  { tag: lezerTags.string, color: '#86efac' },
  { tag: lezerTags.comment, color: '#64748b' },
  { tag: lezerTags.number, color: '#fbbf24' }
])

function readFileAsBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const str = String(reader.result || '')
      const comma = str.indexOf(',')
      resolve(comma >= 0 ? str.slice(comma + 1) : str)
    }
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

export const MarkdownEditor: React.FC<MarkdownEditorProps> = ({
  note,
  folders,
  isDark,
  onChangeTitle,
  onChangeContent,
  onChangeFolder,
  onAddTag,
  onRemoveTag,
  onResolveConflict,
  onRestoreNote,
  onToast
}) => {
  const [viewMode, setViewMode] = useState<EditorViewMode>('split')
  const [showToc, setShowToc] = useState(false)
  const [addingTag, setAddingTag] = useState(false)
  const [tagInput, setTagInput] = useState('')

  const cmContainerRef = useRef<HTMLDivElement | null>(null)
  const cmViewRef = useRef<EditorView | null>(null)
  const themeCompRef = useRef(new Compartment())
  const previewRef = useRef<HTMLDivElement | null>(null)
  const onChangeContentRef = useRef(onChangeContent)
  const onToastRef = useRef(onToast)
  const currentNoteIdRef = useRef<string | null>(note?.id ?? null)

  onChangeContentRef.current = onChangeContent
  onToastRef.current = onToast

  const { html: previewHtml, headings } = useMemo(
    () => renderMarkdownWithToc(note?.contentMd || ''),
    [note?.contentMd]
  )

  const insertSnippet = (before: string, after = '', placeholderText = '') => {
    const view = cmViewRef.current
    if (!view) return
    const { from, to } = view.state.selection.main
    const selected = view.state.sliceDoc(from, to) || placeholderText
    const insert = `${before}${selected}${after}`
    view.dispatch({
      changes: { from, to, insert },
      selection: {
        anchor: from + before.length,
        head: from + before.length + selected.length
      }
    })
    view.focus()
  }

  const insertLinePrefix = (prefix: string) => {
    const view = cmViewRef.current
    if (!view) return
    const { from } = view.state.selection.main
    const line = view.state.doc.lineAt(from)
    view.dispatch({
      changes: { from: line.from, to: line.from, insert: prefix }
    })
    view.focus()
  }

  const handleInsertImageFiles = async (files: File[]) => {
    const view = cmViewRef.current
    if (!view) return
    const imageFiles = files.filter((f) => f.type.startsWith('image/'))
    if (imageFiles.length === 0) return

    const inserts: string[] = []
    for (const file of imageFiles) {
      try {
        const b64 = await readFileAsBase64(file)
        const name = file.name || `paste-${Date.now()}.png`
        const att = await window.api.saveAttachmentBuffer(b64, name, file.type)
        inserts.push(`![${name}](${att.relPath})`)
      } catch (err) {
        onToastRef.current(`保存图片失败: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    if (inserts.length > 0) {
      const { from, to } = view.state.selection.main
      const text = inserts.join('\n')
      view.dispatch({
        changes: { from, to, insert: text },
        selection: { anchor: from + text.length }
      })
      onToastRef.current(`已保存 ${inserts.length} 张图片到本地 assets/ 目录`)
    }
  }

  const handlePickImageButton = async () => {
    const atts = await window.api.pickAndSaveImages()
    if (!atts || atts.length === 0) return
    const mdLines = atts.map((a) => `![${a.originalName}](${a.relPath})`).join('\n')
    const view = cmViewRef.current
    if (view) {
      const { from, to } = view.state.selection.main
      view.dispatch({ changes: { from, to, insert: mdLines } })
      view.focus()
    } else if (note) {
      onChangeContent(`${note.contentMd}\n${mdLines}`)
    }
  }

  // Mount CodeMirror 6 instance when editor pane is visible
  useEffect(() => {
    if (!note || viewMode === 'preview' || !cmContainerRef.current) {
      if (cmViewRef.current) {
        cmViewRef.current.destroy()
        cmViewRef.current = null
      }
      return
    }

    const themeExt = isDark
      ? [
          EditorView.theme(
            {
              '&': { color: '#e2e8f0' },
              '.cm-cursor': { borderLeftColor: '#60a5fa' },
              '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
                backgroundColor: 'rgba(59, 130, 246, 0.35)'
              }
            },
            { dark: true }
          ),
          syntaxHighlighting(darkHighlightStyle)
        ]
      : [
          EditorView.theme({
            '&': { color: '#1e293b' },
            '.cm-cursor': { borderLeftColor: '#2563eb' },
            '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
              backgroundColor: 'rgba(59, 130, 246, 0.2)'
            }
          }),
          syntaxHighlighting(defaultHighlightStyle)
        ]

    const state = EditorState.create({
      doc: note.contentMd,
      extensions: [
        history(),
        drawSelection(),
        EditorView.lineWrapping,
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        markdown({ base: markdownLanguage, codeLanguages: languages }),
        cmPlaceholder('开始用 Markdown 书写笔记... 支持粘贴截图 (Cmd/Ctrl+V) 或直接拖入 Word/Markdown 文件'),
        themeCompRef.current.of(themeExt),
        EditorView.editable.of(!note.isDeleted),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeContentRef.current(update.state.doc.toString())
          }
        }),
        EditorView.domEventHandlers({
          paste: (event) => {
            const items = event.clipboardData?.items
            if (!items) return false
            const imgFiles: File[] = []
            for (const item of Array.from(items)) {
              if (item.kind === 'file' && item.type.startsWith('image/')) {
                const file = item.getAsFile()
                if (file) imgFiles.push(file)
              }
            }
            if (imgFiles.length > 0) {
              event.preventDefault()
              void handleInsertImageFiles(imgFiles)
              return true
            }
            return false
          },
          drop: (event) => {
            const files = Array.from(event.dataTransfer?.files || [])
            const imgFiles = files.filter((f) => f.type.startsWith('image/'))
            if (imgFiles.length > 0) {
              event.preventDefault()
              event.stopPropagation()
              void handleInsertImageFiles(imgFiles)
              return true
            }
            return false
          }
        })
      ]
    })

    const view = new EditorView({
      state,
      parent: cmContainerRef.current
    })
    cmViewRef.current = view
    currentNoteIdRef.current = note.id

    return () => {
      view.destroy()
      cmViewRef.current = null
    }
    // Re-create editor when switching note, viewMode, dark theme, or deleted state
  }, [note?.id, note?.isDeleted, viewMode, isDark])

  // Sync external content changes (e.g. task checkbox click in preview, or Git reload) into CodeMirror
  useEffect(() => {
    const view = cmViewRef.current
    if (!view || !note) return
    const currentDoc = view.state.doc.toString()
    if (currentDoc !== note.contentMd) {
      view.dispatch({
        changes: { from: 0, to: currentDoc.length, insert: note.contentMd }
      })
    }
  }, [note?.contentMd])

  const handlePreviewClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement
    if (target.tagName === 'INPUT' && target.getAttribute('type') === 'checkbox' && note && !note.isDeleted) {
      const idxAttr = target.getAttribute('data-task-index')
      if (idxAttr !== null) {
        const idx = parseInt(idxAttr, 10)
        if (!Number.isNaN(idx)) {
          const updated = toggleTaskCheckboxInMarkdown(note.contentMd, idx)
          onChangeContent(updated)
        }
      }
    }
  }

  const handleSubmitTag = async () => {
    if (!note) return
    const trimmed = tagInput.trim()
    if (trimmed) {
      await onAddTag(note.id, trimmed)
    }
    setTagInput('')
    setAddingTag(false)
  }

  if (!note) {
    return (
      <main className="flex-1 h-full flex flex-col items-center justify-center bg-white dark:bg-slate-950 text-slate-400 select-none">
        <PencilLine className="w-12 h-12 mb-3 opacity-25" />
        <p className="text-sm font-medium text-slate-500 dark:text-slate-400">选择一篇笔记开始阅读或编辑</p>
        <p className="mt-1.5 text-xs text-slate-400">
          支持直接拖入 .docx / .doc / .md 文件到此窗口快速导入
        </p>
      </main>
    )
  }

  return (
    <main className="flex-1 min-w-0 h-full flex flex-col bg-white dark:bg-slate-950">
      {/* Deleted / Trash Banner */}
      {note.isDeleted && (
        <div className="px-5 py-2 bg-rose-50 dark:bg-rose-950/50 border-b border-rose-200 dark:border-rose-900 flex items-center justify-between text-xs text-rose-700 dark:text-rose-300">
          <span>该笔记位于回收站中（只读状态）</span>
          <button
            onClick={() => void onRestoreNote(note.id)}
            className="px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white font-medium flex items-center gap-1"
          >
            <RotateCcw className="w-3 h-3" />
            恢复此笔记
          </button>
        </div>
      )}

      {/* Conflict Copy Banner */}
      {note.isConflictCopy && !note.isDeleted && (
        <div className="px-5 py-2.5 bg-amber-50 dark:bg-amber-950/50 border-b border-amber-200 dark:border-amber-900 flex items-center justify-between gap-3 text-xs text-amber-800 dark:text-amber-200">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
            <span>
              这是多台电脑并发修改同一篇笔记时，SQLite 行级合并引擎为您自动保留的<strong>冲突副本</strong>，原笔记已保留最新版本。
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => void onResolveConflict(note.id, 'keep_as_normal')}
              className="px-2.5 py-1 rounded-md bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 hover:bg-amber-100 dark:hover:bg-amber-900/50 font-medium flex items-center gap-1"
            >
              <Check className="w-3 h-3" />
              保留为普通笔记
            </button>
            <button
              onClick={() => void onResolveConflict(note.id, 'delete')}
              className="px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-medium flex items-center gap-1"
            >
              <Trash2 className="w-3 h-3" />
              已合并，删除副本
            </button>
          </div>
        </div>
      )}

      {/* Note Title & Metadata Bar */}
      <div className="px-6 pt-4 pb-2.5 border-b border-slate-100 dark:border-slate-800/80 space-y-2.5">
        <input
          type="text"
          disabled={note.isDeleted}
          value={note.title}
          onChange={(e) => onChangeTitle(e.target.value)}
          placeholder="输入笔记标题..."
          className="w-full text-xl font-bold tracking-tight bg-transparent text-slate-900 dark:text-white placeholder:text-slate-300 dark:placeholder:text-slate-700 focus:outline-none select-text"
        />

        <div className="flex items-center flex-wrap gap-2 text-xs">
          {/* Folder Picker */}
          <div className="flex items-center gap-1 px-2 py-1 rounded-md bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
            <FolderIcon className="w-3 h-3 text-slate-400" />
            <select
              disabled={note.isDeleted}
              value={note.folderId || ''}
              onChange={(e) => onChangeFolder(e.target.value || null)}
              className="bg-transparent focus:outline-none text-xs cursor-pointer"
            >
              <option value="">根目录 (未分类)</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>

          {/* Tags */}
          {note.tags.map((tag) => (
            <span
              key={tag.id}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-100 dark:border-blue-900/60"
            >
              <span>#{tag.name}</span>
              {!note.isDeleted && (
                <button
                  onClick={() => void onRemoveTag(note.id, tag.id)}
                  className="hover:text-rose-500"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </span>
          ))}

          {!note.isDeleted &&
            (addingTag ? (
              <input
                autoFocus
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onBlur={() => void handleSubmitTag()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleSubmitTag()
                  if (e.key === 'Escape') {
                    setAddingTag(false)
                    setTagInput('')
                  }
                }}
                placeholder="输入标签回车..."
                className="w-28 px-2 py-0.5 text-xs rounded-full border border-blue-500 bg-white dark:bg-slate-900 focus:outline-none select-text"
              />
            ) : (
              <button
                onClick={() => setAddingTag(true)}
                className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <Plus className="w-3 h-3" />
                标签
              </button>
            ))}
        </div>
      </div>

      {/* Formatting & View Mode Toolbar */}
      <div className="px-4 py-1.5 border-b border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2 bg-slate-50/50 dark:bg-slate-900/40">
        <div className="flex items-center gap-0.5 flex-wrap">
          {viewMode !== 'preview' && !note.isDeleted && (
            <>
              <ToolbarBtn title="一级标题" onClick={() => insertLinePrefix('# ')}>
                <Heading1 className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <ToolbarBtn title="二级标题" onClick={() => insertLinePrefix('## ')}>
                <Heading2 className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <ToolbarBtn title="三级标题" onClick={() => insertLinePrefix('### ')}>
                <Heading3 className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <div className="w-px h-4 bg-slate-200 dark:bg-slate-700 mx-1" />
              <ToolbarBtn title="加粗" onClick={() => insertSnippet('**', '**', '加粗文本')}>
                <Bold className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <ToolbarBtn title="斜体" onClick={() => insertSnippet('*', '*', '斜体文本')}>
                <Italic className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <ToolbarBtn title="删除线" onClick={() => insertSnippet('~~', '~~', '删除线')}>
                <Strikethrough className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <ToolbarBtn title="行内代码" onClick={() => insertSnippet('`', '`', 'code')}>
                <Code className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <div className="w-px h-4 bg-slate-200 dark:bg-slate-700 mx-1" />
              <ToolbarBtn title="引用" onClick={() => insertLinePrefix('> ')}>
                <Quote className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <ToolbarBtn title="无序列表" onClick={() => insertLinePrefix('- ')}>
                <List className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <ToolbarBtn title="任务清单" onClick={() => insertLinePrefix('- [ ] ')}>
                <CheckSquare className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <ToolbarBtn
                title="代码块"
                onClick={() => insertSnippet('\n```ts\n', '\n```\n', '// code')}
              >
                <FileCode className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <ToolbarBtn
                title="表格"
                onClick={() =>
                  insertSnippet(
                    '\n| 列1 | 列2 | 列3 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |\n'
                  )
                }
              >
                <TableIcon className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <ToolbarBtn
                title="插入链接"
                onClick={() => insertSnippet('[', '](https://)', '链接文字')}
              >
                <LinkIcon className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <ToolbarBtn title="插入本地图片" onClick={() => void handlePickImageButton()}>
                <ImageIcon className="w-3.5 h-3.5" />
              </ToolbarBtn>
            </>
          )}
        </div>

        {/* View Mode Switcher + TOC */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="inline-flex rounded-lg bg-slate-200/70 dark:bg-slate-800 p-0.5 text-xs">
            <button
              title="纯源码编辑"
              onClick={() => setViewMode('edit')}
              className={`px-2 py-1 rounded-md flex items-center gap-1 transition-colors ${
                viewMode === 'edit'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <PencilLine className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">源码</span>
            </button>
            <button
              title="分屏实时预览"
              onClick={() => setViewMode('split')}
              className={`px-2 py-1 rounded-md flex items-center gap-1 transition-colors ${
                viewMode === 'split'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">分屏</span>
            </button>
            <button
              title="纯阅读预览"
              onClick={() => setViewMode('preview')}
              className={`px-2 py-1 rounded-md flex items-center gap-1 transition-colors ${
                viewMode === 'preview'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">预览</span>
            </button>
          </div>

          <button
            title="目录大纲 (TOC)"
            onClick={() => setShowToc((v) => !v)}
            className={`p-1.5 rounded-lg transition-colors ${
              showToc
                ? 'bg-blue-100 dark:bg-blue-900/60 text-blue-600 dark:text-blue-300'
                : 'text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800'
            }`}
          >
            <ListTree className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Editor + Preview + Optional TOC Area */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {viewMode !== 'preview' && (
          <div
            ref={cmContainerRef}
            className={`h-full min-w-0 overflow-hidden select-text ${
              viewMode === 'split'
                ? 'w-1/2 border-r border-slate-200 dark:border-slate-800'
                : 'flex-1'
            }`}
          />
        )}

        {viewMode !== 'edit' && (
          <div
            ref={previewRef}
            onClick={handlePreviewClick}
            className={`h-full min-w-0 overflow-y-auto px-8 py-6 pb-28 ${
              viewMode === 'split' ? 'w-1/2' : 'flex-1'
            }`}
          >
            <article
              className="markdown-preview max-w-3xl mx-auto"
              dangerouslySetInnerHTML={{ __html: previewHtml }}
            />
          </div>
        )}

        {showToc && (
          <aside className="w-52 shrink-0 h-full overflow-y-auto border-l border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
              文档大纲
            </div>
            {headings.length === 0 ? (
              <div className="text-xs text-slate-400">暂无标题（使用 # 创建标题）</div>
            ) : (
              <div className="space-y-1">
                {headings.map((h) => (
                  <button
                    key={h.id}
                    onClick={() => {
                      const el = previewRef.current?.querySelector(`#${h.id}`)
                      el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                    }}
                    style={{ paddingLeft: `${(h.level - 1) * 10}px` }}
                    className="w-full text-left text-xs py-1 px-1.5 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 truncate block"
                  >
                    {h.text}
                  </button>
                ))}
              </div>
            )}
          </aside>
        )}
      </div>
    </main>
  )
}

const ToolbarBtn: React.FC<{
  title: string
  onClick: () => void
  children: React.ReactNode
}> = ({ title, onClick, children }) => (
  <button
    type="button"
    title={title}
    onClick={onClick}
    className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors"
  >
    {children}
  </button>
)
