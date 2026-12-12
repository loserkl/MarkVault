import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Bookmark, CornerDownLeft, FileText } from 'lucide-react'
import type { Note } from '@shared/types'
import { getNoteTemplates, suggestSnippetName, type NoteTemplate } from '../../data/templates'
import { Button, SearchField, Sheet, TextField } from '../../ui'

export { suggestSnippetName }

export interface SnippetItem {
  id: string
  name: string
  category: string
  description: string
  contentMd: string
  isCustom: boolean
}

function customNoteToSnippet(note: Note): SnippetItem {
  const cleanTitle = note.title.replace(/^\[模板\]\s*/, '').trim() || '自定义片段'
  const firstLine =
    note.contentMd
      .split('\n')
      .map((line) => line.replace(/^#+\s*/, '').trim())
      .find(Boolean) || '我的常用片段'
  return {
    id: `custom-${note.id}`,
    name: cleanTitle,
    category: '我的模板',
    description: firstLine.slice(0, 48),
    contentMd: note.contentMd.trim(),
    isCustom: true
  }
}

function builtinTemplateToSnippet(tpl: NoteTemplate): SnippetItem {
  return {
    id: tpl.id,
    name: tpl.name,
    category: tpl.category,
    description: tpl.description,
    contentMd: tpl.contentMd.trim(),
    isCustom: false
  }
}

interface SnippetPickerModalProps {
  open: boolean
  onClose: () => void
  onPick: (snippet: SnippetItem) => void
}

export const SnippetPickerModal: React.FC<SnippetPickerModalProps> = ({
  open,
  onClose,
  onPick
}) => {
  const [query, setQuery] = useState('')
  const [customNotes, setCustomNotes] = useState<Note[]>([])
  const [activeIdx, setActiveIdx] = useState(0)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setQuery('')
    setActiveIdx(0)
    window.api
      .listCustomTemplates()
      .then((list) => {
        if (!cancelled) setCustomNotes(list)
      })
      .catch(() => {
        if (!cancelled) setCustomNotes([])
      })
    requestAnimationFrame(() => {
      searchInputRef.current?.focus()
    })
    return () => {
      cancelled = true
    }
  }, [open])

  const allSnippets = useMemo<SnippetItem[]>(() => {
    const custom = customNotes.map(customNoteToSnippet)
    const builtins = getNoteTemplates().map(builtinTemplateToSnippet)
    return [...custom, ...builtins]
  }, [customNotes])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return allSnippets
    const terms = q.split(/\s+/).filter(Boolean)
    return allSnippets.filter((item) => {
      const hay = `${item.name} ${item.category} ${item.description} ${item.contentMd}`.toLowerCase()
      return terms.every((term) => hay.includes(term))
    })
  }, [allSnippets, query])

  const clampedIdx = filtered.length > 0 ? Math.min(activeIdx, filtered.length - 1) : 0
  const activeItem = filtered[clampedIdx] ?? null

  useEffect(() => {
    setActiveIdx(0)
  }, [query])

  useEffect(() => {
    if (!open) return
    const el = listRef.current?.querySelector<HTMLElement>('[data-snippet-active="true"]')
    el?.scrollIntoView({ block: 'nearest' })
  }, [open, clampedIdx, filtered.length])

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'ArrowDown') {
      if (filtered.length === 0) return
      e.preventDefault()
      setActiveIdx((prev) => (prev + 1) % filtered.length)
    } else if (e.key === 'ArrowUp') {
      if (filtered.length === 0) return
      e.preventDefault()
      setActiveIdx((prev) => (prev - 1 + filtered.length) % filtered.length)
    } else if (e.key === 'Enter') {
      if (!activeItem) return
      e.preventDefault()
      e.stopPropagation()
      onPick(activeItem)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onClose()
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="lg"
      title="插入常用片段"
      subtitle="在原光标处插入正文 Markdown，不附加标签"
      footer={
        <div className="flex items-center justify-between w-full gap-3">
          <span className="text-caption text-tertiary">
            ↑↓ 选择 · ↵ 插入到光标处 · Esc 恢复原光标
          </span>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={onClose}>
              取消
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={!activeItem}
              icon={<CornerDownLeft className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => activeItem && onPick(activeItem)}
            >
              插入到光标处
            </Button>
          </div>
        </div>
      }
    >
      <div
        className="flex flex-col h-[420px] max-h-[70vh] min-h-0"
        onKeyDown={handleKeyDown}
      >
        <div className="px-4 py-2.5 border-b border-separator bg-window shrink-0">
          <SearchField
            ref={searchInputRef}
            value={query}
            onValueChange={setQuery}
            placeholder="搜索内置模板与我的模板…"
            aria-label="搜索常用片段"
          />
        </div>

        <div className="flex-1 min-h-0 flex flex-col sm:flex-row overflow-hidden">
          <div
            ref={listRef}
            role="listbox"
            aria-label="可插入片段列表"
            className="w-full sm:w-[270px] shrink-0 overflow-y-auto mv-thin-scroll p-2 space-y-1 border-b sm:border-b-0 sm:border-r border-separator bg-sidebar/40"
          >
            {filtered.length === 0 ? (
              <div className="py-10 px-3 text-center space-y-1.5">
                <p className="text-footnote text-secondary">没有匹配的模板或片段</p>
                <p className="text-caption text-tertiary">
                  选中正文点击「存为片段」即可沉淀常用段落
                </p>
              </div>
            ) : (
              filtered.map((item, idx) => {
                const isActive = idx === clampedIdx
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    data-composite-row
                    data-snippet-active={isActive || undefined}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => onPick(item)}
                    className={`w-full text-left px-2.5 py-2 rounded-lg transition-colors flex items-start gap-2 ${
                      isActive
                        ? 'bg-selected text-primary'
                        : 'text-primary hover:bg-subtle'
                    }`}
                  >
                    <span
                      className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 mt-0.5 ${
                        item.isCustom
                          ? 'bg-accent-soft text-accent'
                          : 'bg-subtle text-secondary'
                      }`}
                    >
                      {item.isCustom ? (
                        <Bookmark className="w-3.5 h-3.5" strokeWidth={1.75} />
                      ) : (
                        <FileText className="w-3.5 h-3.5" strokeWidth={1.75} />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-1.5">
                        <span className="text-footnote font-medium truncate">
                          {item.name}
                        </span>
                        <span className="text-caption text-tertiary shrink-0">
                          {item.category}
                        </span>
                      </span>
                      <span className="block text-caption text-secondary truncate mt-0.5">
                        {item.description}
                      </span>
                    </span>
                  </button>
                )
              })
            )}
          </div>

          <div className="flex-1 min-w-0 min-h-0 overflow-y-auto mv-thin-scroll p-4 bg-window">
            {activeItem ? (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-body font-semibold text-primary truncate">
                    {activeItem.name}
                  </span>
                  <span className="px-1.5 py-0.5 rounded-sm bg-subtle text-caption text-secondary shrink-0">
                    {activeItem.isCustom ? '我的模板' : activeItem.category}
                  </span>
                </div>
                <pre className="p-3 rounded-lg bg-sidebar/50 border border-separator/80 font-mono text-caption text-secondary whitespace-pre-wrap break-words leading-relaxed select-text">
                  {activeItem.contentMd}
                </pre>
              </div>
            ) : (
              <div className="h-full flex items-center justify-center text-caption text-tertiary">
                选择一条片段预览其 Markdown 正文
              </div>
            )}
          </div>
        </div>
      </div>
    </Sheet>
  )
}

interface SaveSnippetModalProps {
  open: boolean
  initialName: string
  contentMd: string
  saving?: boolean
  onClose: () => void
  onConfirm: (name: string) => void
}

export const SaveSnippetModal: React.FC<SaveSnippetModalProps> = ({
  open,
  initialName,
  contentMd,
  saving = false,
  onClose,
  onConfirm
}) => {
  const [name, setName] = useState(initialName)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (!open) return
    setName(initialName)
    requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    })
  }, [open, initialName])

  const submit = () => {
    const clean = name.trim()
    if (!clean || saving) return
    onConfirm(clean)
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="sm"
      title="存为常用片段"
      subtitle="保存到「我的模板」，在任意正文输入 /片段 即可插入"
      footer={
        <div className="flex items-center justify-end gap-2 w-full">
          <Button variant="secondary" size="sm" onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!name.trim() || saving}
            onClick={submit}
          >
            {saving ? '保存中…' : '保存片段'}
          </Button>
        </div>
      }
    >
      <div className="p-4 space-y-3">
        <div className="space-y-1.5">
          <label
            htmlFor="mv-snippet-name-input"
            className="block text-footnote font-medium text-primary"
          >
            片段名称
          </label>
          <TextField
            id="mv-snippet-name-input"
            ref={inputRef}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === 'Enter') {
                e.preventDefault()
                submit()
              }
            }}
            placeholder="例如：行动项清单、会议纪要结论"
          />
        </div>

        <div className="space-y-1">
          <div className="text-caption text-tertiary">
            将保留选中正文的链接、强调和列表格式
          </div>
          <pre className="max-h-48 overflow-y-auto mv-thin-scroll p-3 rounded-lg bg-sidebar/50 border border-separator/80 font-mono text-caption text-secondary whitespace-pre-wrap break-words leading-relaxed select-text">
            {contentMd}
          </pre>
        </div>
      </div>
    </Sheet>
  )
}
