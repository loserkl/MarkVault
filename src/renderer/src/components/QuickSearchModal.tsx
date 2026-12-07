import { CloseButton, FilterChip } from '../ui'
import { Button } from '../ui'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Command, FilePlus2, FileText, Folder as FolderIcon, Search, Tag as TagIcon, X } from 'lucide-react'
import type { Folder, Note, NoteSummary, SearchResult, Tag } from '@shared/types'
import { usePresence } from '../hooks/usePresence'
import { formatRelativeTime } from '../utils/format'
import { getPref, rememberPrefItem } from '../utils/prefs'
import { hasUnfinishedTask } from '../utils/markdownTasks'
import { matchNoteFilters, parsePaletteQuery } from '../utils/paletteQuery'
import { renderMarkdownWithToc } from '../utils/markdown'
import { EmptyState, IconButton, Kbd, ResizeHandles, Skeleton, TagPill, useDelayedLoading, useModalResize } from '../ui'

const COMMAND_CATEGORIES = ['笔记与编辑', '日程与统计', '工具与插件', '仓库与设置'] as const

export interface PaletteCommandItem {
  id: string
  category: typeof COMMAND_CATEGORIES[number]
  label: string
  description?: string
  keywords: string
  shortcut?: string
  icon: React.ReactNode
  run: () => void
}

export interface RecentNoteRef {
  id: string
  title: string
  updatedAt: number
}

interface QuickSearchModalProps {
  open: boolean
  onClose: () => void
  onSelectNote: (noteId: string, newTab?: boolean) => void
  onCreateNoteWithTitle?: (title: string) => void
  folderNameById?: Record<string, string>
  folders: Folder[]
  tags: Tag[]
  onSelectTag: (id: string) => void
  onSelectFolder: (id: string) => void
  recentNotes?: RecentNoteRef[]
  commands?: PaletteCommandItem[]
}

type Filter = 'all' | 'notes' | 'commands' | 'tags' | 'folders'
type UnifiedRow =
  | { kind: 'command'; key: string; cmd: PaletteCommandItem; group: string }
  | { kind: 'note'; key: string; result: SearchResult; group: string }
  | { kind: 'tag'; key: string; tag: Tag; group: string }
  | { kind: 'folder'; key: string; folder: Folder; group: string }
  | { kind: 'create'; key: string; title: string; group: string }

const filterOptions: Array<{ id: Filter; label: string }> = [
  { id: 'all', label: '全部' }, { id: 'notes', label: '笔记' }, { id: 'commands', label: '命令' },
  { id: 'tags', label: '标签' }, { id: 'folders', label: '文件夹' }
]

function wordPattern(query: string): RegExp | null {
  const tokens = query.trim().split(/\s+/).filter(Boolean)
  if (!tokens.length) return null
  const escaped = tokens.map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).sort((a, b) => b.length - a.length)
  return new RegExp(`(${escaped.join('|')})`, 'gi')
}

function highlightTokens(text: string, query: string): React.ReactNode {
  const pattern = wordPattern(query)
  if (!pattern) return text
  return text.split(pattern).map((part, index) => index % 2 === 1 ?
    <mark key={index} className="mv-palette-mark">{part}</mark> : <React.Fragment key={index}>{part}</React.Fragment>)
}

function NotePreview({ note, query, folderName }: { note: Note; query: string; folderName?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const html = useMemo(() => renderMarkdownWithToc(note.contentMd.slice(0, 3000)).html, [note.contentMd])
  useEffect(() => {
    const root = ref.current
    if (!root) return
    root.innerHTML = html
    const pattern = wordPattern(query)
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const nodes: Text[] = []
    while (walker.nextNode()) nodes.push(walker.currentNode as Text)
    if (pattern) {
      for (const node of nodes) {
        const parts = node.data.split(pattern)
        if (parts.length === 1) continue
        const fragment = document.createDocumentFragment()
        parts.forEach((part, index) => {
          if (index % 2 === 0) fragment.append(document.createTextNode(part))
          else {
            const mark = document.createElement('mark')
            mark.className = 'mv-palette-mark'
            mark.textContent = part
            fragment.append(mark)
          }
        })
        node.replaceWith(fragment)
      }
    }
    root.querySelectorAll<HTMLElement>('a, input, button').forEach((element) => {
      element.tabIndex = -1
      if (element instanceof HTMLInputElement || element instanceof HTMLButtonElement) element.disabled = true
    })
    const first = root.querySelector('mark.mv-palette-mark')
    if (first) first.scrollIntoView({ block: 'nearest' })
    else root.parentElement?.scrollTo({ top: 0 })
  }, [html, query])
  return (
    <>
      <h2 className="break-words text-headline font-bold">{note.title || '无标题笔记'}</h2>
      <div className="mb-3 mt-2 flex flex-wrap items-center gap-1.5 text-caption text-tertiary">
        {folderName && <><FolderIcon size={13}/><span>{folderName}</span>·</>}
        <span>{formatRelativeTime(note.updatedAt)}</span>
        {note.tags.map((tag) => <TagPill key={tag.id} tag={tag}/>)}
      </div>
      <div className="border-t border-separator pt-3">
        <div ref={ref} className="markdown-preview mv-palette-preview-markdown" onClick={(event) => event.preventDefault()}/>
      </div>
    </>
  )
}

export const QuickSearchModal: React.FC<QuickSearchModalProps> = ({
  open, onClose, onSelectNote, onCreateNoteWithTitle, folderNameById = {}, recentNotes = [], commands = [],
  folders, tags, onSelectTag, onSelectFolder
}) => {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [allNotes, setAllNotes] = useState<NoteSummary[]>([])
  const [search, setSearch] = useState<{ query: string; results: SearchResult[]; failed: boolean } | null>(null)
  const [retry, setRetry] = useState(0)
  const [activeIndex, setActiveIndex] = useState(0)
  const [preview, setPreview] = useState<{ key: string; note: Note | null; failed?: boolean } | null>(null)
  const [wide, setWide] = useState(() => window.innerWidth >= 900)
  const sequence = useRef(0)
  const previewSequence = useRef(0)
  const listRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const backdropDownRef = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const previewRef = useRef<HTMLDivElement>(null)
  const { customRect, resizing, justResizedRef, startResize, resetSize } = useModalResize({
    open,
    enabled: true,
    anchor: 'top-center',
    minW: 480,
    minH: 300,
    storageKey: 'mv:sheetSize:quick-search',
    panelRef,
    initialTopRatio: 0.12
  })
  const showPreview = customRect ? customRect.width >= 600 : wide
  const parsed = useMemo(() => parsePaletteQuery(query), [query])
  const hasFilters = !!(parsed.tags.length || parsed.folder || parsed.flags.size)
  const noteSearch = !parsed.commandOnly && (filter === 'all' || filter === 'notes') && Boolean(parsed.text || hasFilters)
  const queryKey = `${query}\0${filter}\0${retry}`
  const currentSearch = search?.query === queryKey ? search : null
  const searching = noteSearch && !currentSearch
  const skeleton = useDelayedLoading(searching)

  useEffect(() => {
    if (!open) {
      setQuery('')
      setFilter('all')
      setSearch(null)
      setActiveIndex(0)
      setPreview(null)
      return
    }
    let alive = true
    const previous = document.activeElement as HTMLElement | null
    const frame = requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }))
    void window.api.listNotes({}).then((notes) => { if (alive) setAllNotes(notes) }).catch(() => { if (alive) setAllNotes([]) })
    const resize = () => setWide(window.innerWidth >= 900)
    window.addEventListener('resize', resize)
    return () => {
      alive = false
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', resize)
      if (previous?.isConnected && (document.activeElement === document.body || panelRef.current?.contains(document.activeElement))) previous.focus({ preventScroll: true })
    }
  }, [open])

  useEffect(() => {
    const request = ++sequence.current
    if (!open || !noteSearch) return
    const timer = window.setTimeout(async () => {
      try {
        const [results, tasks] = await Promise.all([
          parsed.text ? window.api.searchNotes(parsed.text) : window.api.listNotes({}).then((notes) => notes.map((note) => ({ note, snippet: note.summary }))),
          parsed.flags.has('task') ? window.api.listNoteTasks({ includeDone: false, limit: 500 }) : Promise.resolve([])
        ])
        if (sequence.current !== request) return
        const taskIds = new Set(tasks.filter((task) => !task.checked).map((task) => task.noteId))
        if (parsed.flags.has('task')) {
          const otherFilters = { ...parsed, flags: new Set([...parsed.flags].filter((flag) => flag !== 'task')) }
          const candidates = results.filter(({ note }) => !taskIds.has(note.id) && matchNoteFilters(note, otherFilters, folders))
          // The aggregate task IPC caps the number of scanned notes. Check the remaining
          // candidates in bounded batches to keep the is:task filter correct in large vaults.
          for (let index = 0; index < candidates.length; index += 20) {
            if (sequence.current !== request) return
            await Promise.all(candidates.slice(index, index + 20).map(async ({ note }) => {
              const full = await window.api.getNote(note.id)
              if (full && hasUnfinishedTask(full.contentMd)) taskIds.add(note.id)
            }))
          }
        }
        if (sequence.current === request) setSearch({ query: queryKey, results: results.filter(({ note }) => matchNoteFilters(note, parsed, folders, taskIds)), failed: false })
      } catch {
        if (sequence.current === request) setSearch({ query: queryKey, results: [], failed: true })
      }
    }, 120)
    return () => {
      window.clearTimeout(timer)
      sequence.current++
    }
  }, [open, noteSearch, parsed, folders, queryKey])

  const rows = useMemo((): UnifiedRow[] => {
    const result: UnifiedRow[] = []
    const empty = !query.trim()
    const cmdQuery = parsed.text.toLocaleLowerCase()
    if (!parsed.commandOnly && (filter === 'all' || filter === 'notes')) {
      if (empty && filter === 'notes') {
        for (const note of allNotes) result.push({ kind: 'note', key: note.id, result: { note, snippet: note.summary }, group: '笔记' })
      } else if (empty) {
        const ids = [...new Set([...getPref('recentNotes'), ...recentNotes.map((note) => note.id)])]
        const matching = ids.map((id) => allNotes.find((note) => note.id === id)).filter((note): note is NoteSummary => Boolean(note)).slice(0, 8)
        for (const note of matching) result.push({ kind: 'note', key: note.id, result: { note, snippet: note.summary }, group: '最近打开' })
      } else for (const found of currentSearch?.results ?? []) result.push({ kind: 'note', key: found.note.id, result: found, group: '笔记' })
    }
    if ((parsed.commandOnly || filter === 'commands' || filter === 'all') && (!hasFilters || filter === 'commands')) {
      const rank = (command: PaletteCommandItem) => {
        if (!cmdQuery) return 1
        const label = command.label.toLocaleLowerCase()
        if (label === cmdQuery) return 5
        if (label.startsWith(cmdQuery)) return 4
        if (label.includes(cmdQuery)) return 3
        if (`${command.keywords} ${command.category}`.toLocaleLowerCase().includes(cmdQuery)) return 2
        return command.description?.toLocaleLowerCase().includes(cmdQuery) ? 1 : 0
      }
      const recentIds = getPref('recentCommands')
      const ordered = commands.map((command) => ({ command, rank: rank(command) })).filter((item) => item.rank > 0).sort((a, b) => {
        const ar = recentIds.indexOf(a.command.id)
        const br = recentIds.indexOf(b.command.id)
        return b.rank - a.rank || (ar === -1 ? 999 : ar) - (br === -1 ? 999 : br)
      }).map((item) => item.command)
      const shown = empty && filter === 'all' && !parsed.commandOnly ? ordered.slice(0, 5) : ordered
      for (const cmd of shown) result.push({ kind: 'command', key: `cmd-${cmd.id}`, cmd, group: empty && filter === 'all' ? '常用命令' : '命令' })
    }
    if (!parsed.commandOnly && (filter === 'tags' || filter === 'all' && !!parsed.text && !hasFilters)) {
      const value = parsed.tags[0]?.toLocaleLowerCase() ?? cmdQuery
      for (const tag of tags.filter((tag) => tag.name.toLocaleLowerCase().includes(value))) result.push({ kind: 'tag', key: `tag-${tag.id}`, tag, group: '标签' })
    }
    if (!parsed.commandOnly && (filter === 'folders' || filter === 'all' && !!parsed.text && !hasFilters)) {
      const value = parsed.folder?.toLocaleLowerCase() ?? cmdQuery
      for (const folder of folders.filter((item) => item.name.toLocaleLowerCase().includes(value))) result.push({ kind: 'folder', key: `folder-${folder.id}`, folder, group: '文件夹' })
    }
    if (!result.length && onCreateNoteWithTitle && !hasFilters && noteSearch && parsed.text && currentSearch && !currentSearch.failed) {
      result.push({ kind: 'create', key: 'create', title: parsed.text, group: '新建' })
    }
    return result
  }, [query, parsed, filter, hasFilters, noteSearch, allNotes, currentSearch, commands, recentNotes, folders, tags, onCreateNoteWithTitle])

  const row = rows[Math.min(activeIndex, Math.max(0, rows.length - 1))]
  const noteId = row?.kind === 'note' ? row.result.note.id : null
  const showPreviewSkeleton = useDelayedLoading(!!noteId && preview?.key !== noteId)
  useEffect(() => {
    setActiveIndex((current) => Math.min(current, Math.max(0, rows.length - 1)))
  }, [rows.length])
  useEffect(() => {
    listRef.current?.querySelector(`[data-row-idx="${activeIndex}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, rows.length])
  useEffect(() => {
    const request = ++previewSequence.current
    setPreview(null)
    if (!open || !showPreview || !noteId) return
    const timer = window.setTimeout(async () => {
      try {
        const note = await window.api.getNote(noteId)
        if (request === previewSequence.current) setPreview({ key: noteId, note })
      } catch {
        if (request === previewSequence.current) setPreview({ key: noteId, note: null, failed: true })
      }
    }, 150)
    return () => {
      window.clearTimeout(timer)
      previewSequence.current++
    }
  }, [noteId, open, showPreview])

  const execute = (selected: UnifiedRow, newTab = false) => {
    onClose()
    switch (selected.kind) {
      case 'command': rememberPrefItem('recentCommands', selected.cmd.id, 5); selected.cmd.run(); break
      case 'note': onSelectNote(selected.result.note.id, newTab); break
      case 'create': onCreateNoteWithTitle?.(selected.title); break
      case 'tag': onSelectTag(selected.tag.id); break
      case 'folder': onSelectFolder(selected.folder.id); break
    }
  }
  const clearInput = () => { setQuery(''); setActiveIndex(0); inputRef.current?.focus() }
  const handleKey = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    const inPreview = !!previewRef.current?.contains(document.activeElement)
    const mod = event.metaKey || event.ctrlKey
    if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k') {
      event.preventDefault()
      event.stopPropagation()
      onClose()
      return
    }
    if (event.altKey && !mod && !event.shiftKey && /^[1-5]$/.test(event.key)) {
      const idx = Number(event.key) - 1
      if (filterOptions[idx]) {
        event.preventDefault()
        setFilter(filterOptions[idx].id)
        setActiveIndex(0)
        inputRef.current?.focus()
      }
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (inPreview) inputRef.current?.focus()
      else if (query) clearInput()
      else onClose()
    } else if (mod && event.key === 'Backspace') {
      event.preventDefault()
      clearInput()
    } else if (event.key === 'Backspace' && event.target === inputRef.current && inputRef.current?.selectionStart === query.length && inputRef.current.selectionEnd === query.length) {
      const token = query.trimEnd().match(/(?:^|\s)([#/]\S+|is:(?:pinned|fav|task))$/)
      if (token) {
        event.preventDefault()
        setQuery(query.trimEnd().slice(0, token.index).trimEnd())
      }
    } else if (
      event.target === inputRef.current &&
      !query &&
      !mod &&
      !event.altKey &&
      (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
    ) {
      event.preventDefault()
      const currentIdx = filterOptions.findIndex((o) => o.id === filter)
      const nextIdx = (currentIdx + (event.key === 'ArrowRight' ? 1 : -1) + filterOptions.length) % filterOptions.length
      setFilter(filterOptions[nextIdx].id)
      setActiveIndex(0)
    } else if (event.key === 'Tab') {
      event.preventDefault()
      if (showPreview && !inPreview && !event.shiftKey) previewRef.current?.focus()
      else inputRef.current?.focus()
    } else if (!inPreview && rows.length && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault()
      pointerActiveRef.current = false
      setActiveIndex((index) => (index + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length)
    } else if (event.key === 'Enter' && (event.target === inputRef.current || inPreview || mod) && row) {
      event.preventDefault()
      execute(row, mod)
    }
  }

  const pointerActiveRef = useRef(true)
  const { present } = usePresence(open, 190)
  if (!present) return null
  const filters = [...parsed.tags.map((name) => `#${name}`), ...(parsed.folder ? [`/${parsed.folder}`] : []), ...[...parsed.flags].map((flag) => `is:${flag}`)]
  const panelStyle: React.CSSProperties | undefined = customRect
    ? {
        width: `${customRect.width}px`,
        height: `${customRect.height}px`,
        maxWidth: 'none',
        maxHeight: 'none',
        transform:
          customRect.offsetX || customRect.offsetY
            ? `translate3d(${customRect.offsetX}px, ${customRect.offsetY}px, 0)`
            : undefined
      }
    : undefined
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="命令面板与全库搜索" inert={!open} aria-hidden={!open || undefined}
      onMouseDown={(event) => {
        backdropDownRef.current = event.target === event.currentTarget
      }}
      onClick={(event) => {
        if (justResizedRef.current) return
        if (!backdropDownRef.current || event.target !== event.currentTarget) return
        backdropDownRef.current = false
        onClose()
      }}
      className={`fixed inset-0 z-modal flex items-start justify-center bg-overlay pt-[12vh] backdrop-blur-[2px] ${open ? 'mv-backdrop-in' : 'mv-backdrop-out pointer-events-none'}`}>
      <div ref={panelRef} style={panelStyle} onClick={(event) => event.stopPropagation()} onKeyDown={handleKey}
        className={`mv-dialog-surface mv-palette-v3 relative shrink-0 flex flex-col overflow-hidden ${resizing ? '' : 'transition-[box-shadow] duration-[var(--mv-dur-fast)]'} ${open ? 'mv-sheet-in' : 'mv-sheet-out'}`}>
        <div className="mv-palette-field flex h-[52px] shrink-0 items-center gap-2">
          {parsed.commandOnly ? <Command size={17} className="text-accent"/> : <Search size={18} className="text-tertiary"/>}
          <input ref={inputRef} aria-label="检索笔记或命令" className="min-w-0 flex-1 bg-transparent text-callout outline-none" placeholder="搜索笔记、命令，输入 #标签 /文件夹" value={query} onChange={(event) => { setQuery(event.target.value); setActiveIndex(0) }}/>
          <div className="hidden max-w-[35%] flex-wrap gap-1 sm:flex">{filters.map((token) => <TagPill key={token} tag={{ name: token }} />)}</div>
          {query && (
            <>
              <Button variant="plain" size="xs" type="button" onClick={clearInput}>
                清除
              </Button>
              <span aria-hidden="true" className="h-4 w-px shrink-0 bg-separator" />
            </>
          )}
          <CloseButton onClick={onClose} />
        </div>
        <div className="flex h-8 shrink-0 items-center gap-1 overflow-x-auto mv-thin-scroll border-y border-separator bg-chrome px-3" role="group" aria-label="搜索类型">
          {filterOptions.map((option) => <FilterChip key={option.id} active={filter === option.id} onClick={() => { setFilter(option.id); setActiveIndex(0); inputRef.current?.focus() }}>{option.label}</FilterChip>)}
        </div>
        <div className="flex min-h-0 flex-1">
          <div
            ref={listRef}
            onMouseMove={() => { pointerActiveRef.current = true }}
            className="mv-palette-results mv-thin-scroll min-h-0 min-w-0 flex-1 overflow-y-auto px-2 py-2"
          >
            {currentSearch?.failed && <div className="p-2 text-footnote text-danger">搜索失败。 <Button variant="link" size="sm" onClick={() => setRetry((value) => value + 1)}>重试</Button></div>}
            {!rows.length && searching && skeleton && <div className="space-y-2 p-2">{[0,1,2,3].map((index) => <Skeleton key={index} className="h-10"/>)}</div>}
            {!rows.length && !searching && !currentSearch?.failed && <EmptyState compact icon={<Search size={24}/>} title="没有匹配的结果" description="试试其他关键词或筛选条件"/>}
            {rows.map((item, index) => <React.Fragment key={item.key}>
              {index === 0 || rows[index - 1].group !== item.group ? <h3 className="px-2 pb-1 pt-2 text-caption font-semibold text-tertiary">{item.group}</h3> : null}
              <button type="button" data-row-idx={index} data-active={index === activeIndex} className="mv-palette-row flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left hover:bg-subtle"
                onMouseEnter={() => { if (pointerActiveRef.current) setActiveIndex(index) }} onFocus={() => setActiveIndex(index)} onClick={(event) => execute(item, event.metaKey || event.ctrlKey)}>
                <span className="shrink-0 text-accent">{item.kind === 'command' ? item.cmd.icon : item.kind === 'folder' ? <FolderIcon size={16}/> : item.kind === 'tag' ? <TagIcon size={16}/> : item.kind === 'create' ? <FilePlus2 size={16}/> : <FileText size={16}/>}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body font-medium">{item.kind === 'command' ? item.cmd.label : item.kind === 'note' ? highlightTokens(item.result.note.title, parsed.text) : item.kind === 'tag' ? item.tag.name : item.kind === 'folder' ? item.folder.name : `新建笔记「${item.title}」`}</span>
                  {item.kind === 'note' && <span className="block truncate text-caption text-tertiary">{highlightTokens(item.result.snippet || item.result.note.summary, parsed.text)}</span>}
                  {item.kind === 'note' && item.result.note.folderId && <span className="block truncate text-caption text-tertiary">{folderNameById[item.result.note.folderId]}</span>}
                </span>
                {item.kind === 'note' && <span className="shrink-0 text-caption text-tertiary">{formatRelativeTime(item.result.note.updatedAt)}</span>}
                {item.kind === 'command' && item.cmd.shortcut && <Kbd keys={item.cmd.shortcut}/>}
                {item.kind === 'tag' && <span className="shrink-0 text-caption text-tertiary">{item.tag.noteCount ?? 0} 篇</span>}
              </button>
            </React.Fragment>)}
          </div>
          {showPreview && <div ref={previewRef} tabIndex={0} aria-label="结果预览" className="mv-palette-preview mv-keyboard-focus mv-thin-scroll min-w-0 overflow-y-auto border-l border-separator bg-window p-4">
            {row?.kind === 'note' ? preview?.key === row.result.note.id && preview.note ? <NotePreview note={preview.note} query={parsed.text} folderName={preview.note.folderId ? folderNameById[preview.note.folderId] : undefined}/>
              : preview?.failed ? <p className="text-danger">预览加载失败</p> : showPreviewSkeleton ? <div className="space-y-3"><Skeleton className="h-6 w-2/3"/><Skeleton className="h-3"/><Skeleton className="h-3 w-4/5"/></div> : null
              : row?.kind === 'command' ? <><h2 className="mb-2 text-headline font-bold">{row.cmd.label}</h2><p className="text-body text-secondary">{row.cmd.description}</p>{row.cmd.shortcut && <p className="mt-3"><Kbd keys={row.cmd.shortcut}/></p>}</>
              : row?.kind === 'tag' ? <><TagPill tag={row.tag}/><p className="mt-3 text-body text-tertiary">{row.tag.noteCount ?? 0} 篇笔记</p></>
              : row?.kind === 'folder' ? <h2 className="text-headline">{folderNameById[row.folder.id] || row.folder.name}</h2>
              : row?.kind === 'create' ? <p className="text-body text-secondary">以「{row.title}」为标题创建笔记</p>
              : <p className="text-body text-tertiary">选择一项查看预览</p>}
          </div>}
        </div>
        <div className="flex h-8 shrink-0 items-center gap-3 overflow-x-auto whitespace-nowrap border-t border-separator bg-chrome px-3 text-caption text-tertiary">
          <span><Kbd keys="↑↓"/> 选择</span><span><Kbd keys="↵"/> 打开</span><span><Kbd keys="Mod+↵"/> 新标签页</span>
          <span><Kbd keys="Tab"/> 预览</span><span><Kbd keys="←→"/> 切换分类</span><span><Kbd keys="Esc"/> 返回 / 关闭</span>
        </div>
        <ResizeHandles anchor="top-center" onResizeStart={startResize} onResetSize={resetSize} />
      </div>
    </div>, document.body
  )
}
