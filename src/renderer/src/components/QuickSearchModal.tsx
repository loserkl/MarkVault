import { PAGE_GUIDES } from '../data/pageGuides'
import { isPageGuideTourOpen, PageGuide, popPageGuideScope, pushPageGuideScope } from '../ui/PageGuide'
import { CloseButton, FilterChip } from '../ui'
import { Button } from '../ui'
import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Command, FilePlus2, FileText, Folder as FolderIcon, Lock, Search, Tag as TagIcon } from 'lucide-react'
import type { Folder, Note, NoteSummary, SearchResult, Tag } from '@shared/types'
import { usePresence } from '../hooks/usePresence'
import { formatRelativeTime } from '../utils/format'
import { getPref, rememberPrefItem } from '../utils/prefs'
import { registerMemoryCache } from '../utils/cacheRegistry'
import { buildPaletteSearchFilter, matchNoteFilters, parsePaletteQuery } from '../utils/paletteQuery'
import { SearchEnterGuard } from '../utils/searchCommitGuard'
import { renderMarkdownWithToc } from '../utils/markdown'
import { scrollItemIntoView } from '../utils/scrollItemIntoView'
import { isScrollingActive } from '../utils/spotlight'
import { EmptyState, Kbd, ResizeHandles, Skeleton, TagPill, useDelayedLoading, useModalResize } from '../ui'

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
  const [katexVersion, setKatexVersion] = useState(0)
  const compiled = useMemo(
    () => renderMarkdownWithToc(note.contentMd.slice(0, 3000)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [note.contentMd, katexVersion]
  )
  const html = compiled.html
  useEffect(() => {
    if (!compiled.hasMath) return
    let alive = true
    void import('../utils/katexLoader')
      .then(({ getLoadedKatex, loadKatex }) => {
        if (getLoadedKatex()) return
        return loadKatex().then(() => {
          if (alive) setKatexVersion((v) => v + 1)
        })
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [compiled.hasMath])
  useLayoutEffect(() => {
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
    const viewport = root.closest<HTMLElement>('.mv-palette-preview')
    if (viewport) {
      const first = root.querySelector('mark.mv-palette-mark')
      if (first) scrollItemIntoView(viewport, first)
      else viewport.scrollTop = 0
    }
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
        {note.isLocked && note.lockedContentRedacted ? (
          <div className="py-10 flex flex-col items-center justify-center gap-2 text-center text-secondary">
            <Lock size={20} strokeWidth={1.75} className="text-accent" />
            <p className="text-footnote">此笔记已加锁，打开后输入密码查看</p>
          </div>
        ) : (
          <div ref={ref} className="markdown-preview mv-palette-preview-markdown" onClick={(event) => event.preventDefault()}/>
        )}
      </div>
    </>
  )
}

let cachedQuickSearchNotes: NoteSummary[] = []
let cachedQuickSearchFetchedAt = 0

registerMemoryCache({
  id: 'quick-search-notes',
  label: '快捷搜索笔记索引缓存',
  getStats: () => ({
    entries: cachedQuickSearchNotes.length,
    approxBytes: cachedQuickSearchNotes.length * 256
  }),
  trim: () => {
    cachedQuickSearchNotes = []
    cachedQuickSearchFetchedAt = 0
  }
})

export const QuickSearchModal: React.FC<QuickSearchModalProps> = ({
  open, onClose, onSelectNote, onCreateNoteWithTitle, folderNameById = {}, commands = [],
  folders, tags, onSelectTag, onSelectFolder
}) => {
  const guideScope = useId()
  useLayoutEffect(() => {
    if (!open) return
    pushPageGuideScope(guideScope)
    return () => popPageGuideScope(guideScope)
  }, [open, guideScope])
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [allNotes, setAllNotes] = useState<NoteSummary[]>(() => cachedQuickSearchNotes)
  const [search, setSearch] = useState<{ query: string; results: SearchResult[]; failed: boolean } | null>(null)
  const [retry, setRetry] = useState(0)
  const [activeIndex, setActiveIndex] = useState(0)
  const [visibleRowLimit, setVisibleRowLimit] = useState(60)
  const [preview, setPreview] = useState<{ key: string; note: Note | null; failed?: boolean } | null>(null)
  const [wide, setWide] = useState(() => window.innerWidth >= 900)
  const sequence = useRef(0)
  const previewSequence = useRef(0)
  const searchTimerRef = useRef<number | null>(null)
  const runSearchNowRef = useRef<(() => void) | null>(null)
  const enterGuardRef = useRef(new SearchEnterGuard<{ newTab: boolean }>())
  const listRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const backdropDownRef = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const previewRef = useRef<HTMLDivElement>(null)
  const { customRect, justResizedRef, startResize, resetSize } = useModalResize({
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

  const executedRef = useRef(false)
  const { present } = usePresence(open, 165)

  // Reset search state only after the exit animation finishes so closing never wipes content mid-fade
  useLayoutEffect(() => {
    if (present) return
    enterGuardRef.current.cancel()
    setQuery('')
    setFilter('all')
    setSearch(null)
    setActiveIndex(0)
    setPreview(null)
  }, [present])

  useLayoutEffect(() => {
    if (!open) return
    executedRef.current = false
    const previous = document.activeElement as HTMLElement | null
    if (!isPageGuideTourOpen()) inputRef.current?.focus({ preventScroll: true })
    return () => {
      if (
        !executedRef.current &&
        previous?.isConnected &&
        (document.activeElement === document.body || panelRef.current?.contains(document.activeElement))
      ) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    setVisibleRowLimit(60)
    let alive = true
    const now = Date.now()
    if (cachedQuickSearchNotes.length === 0 || now - cachedQuickSearchFetchedAt > 1500) {
      void window.api.listNotes({}).then((notes) => {
        if (alive) {
          cachedQuickSearchNotes = notes
          cachedQuickSearchFetchedAt = Date.now()
          setAllNotes(notes)
        }
      }).catch(() => {
        if (alive && cachedQuickSearchNotes.length === 0) setAllNotes([])
      })
    } else if (allNotes !== cachedQuickSearchNotes) {
      setAllNotes(cachedQuickSearchNotes)
    }
    const resize = () => setWide(window.innerWidth >= 900)
    window.addEventListener('resize', resize)
    return () => {
      alive = false
      window.removeEventListener('resize', resize)
    }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const request = ++sequence.current
    if (searchTimerRef.current !== null) {
      window.clearTimeout(searchTimerRef.current)
      searchTimerRef.current = null
    }
    if (!open || !noteSearch) {
      runSearchNowRef.current = null
      return
    }
    let started = false
    const executeQuery = async () => {
      if (started) return
      started = true
      if (searchTimerRef.current !== null) {
        window.clearTimeout(searchTimerRef.current)
        searchTimerRef.current = null
      }
      try {
        const taskNoteIds = parsed.flags.has('task') ? await window.api.listTaskNoteIds() : undefined
        if (sequence.current !== request) return
        const scopeFilter = buildPaletteSearchFilter(parsed, folders, tags, taskNoteIds)
        if (!scopeFilter) {
          setSearch({ query: queryKey, results: [], failed: false })
          return
        }
        const results = parsed.text
          ? await window.api.searchNotes(parsed.text, scopeFilter)
          : (await window.api.listNotes(scopeFilter)).map((note) => ({ note, snippet: note.summary }))
        if (sequence.current !== request) return
        const taskIds = new Set(taskNoteIds ?? [])
        setSearch({
          query: queryKey,
          results: results.filter(({ note }) => matchNoteFilters(note, parsed, folders, taskIds)),
          failed: false
        })
      } catch {
        if (sequence.current === request) {
          enterGuardRef.current.cancel()
          setSearch({ query: queryKey, results: [], failed: true })
        }
      }
    }
    runSearchNowRef.current = () => {
      void executeQuery()
    }
    searchTimerRef.current = window.setTimeout(() => {
      void executeQuery()
    }, 120)
    return () => {
      if (searchTimerRef.current !== null) {
        window.clearTimeout(searchTimerRef.current)
        searchTimerRef.current = null
      }
      runSearchNowRef.current = null
      sequence.current++
    }
  }, [open, noteSearch, parsed, folders, tags, queryKey])

  const rows = useMemo((): UnifiedRow[] => {
    const result: UnifiedRow[] = []
    const empty = !query.trim()
    const cmdQuery = parsed.text.toLocaleLowerCase()
    if (!parsed.commandOnly && (filter === 'all' || filter === 'notes')) {
      if (empty && filter === 'notes') {
        for (const note of allNotes) result.push({ kind: 'note', key: note.id, result: { note, snippet: note.summary }, group: '笔记' })
      } else if (empty) {
        const ids = getPref('recentNotes')
        const matching = ids.map((id) => allNotes.find((note) => note.id === id)).filter((note): note is NoteSummary => Boolean(note)).slice(0, 8)
        for (const note of matching) result.push({ kind: 'note', key: note.id, result: { note, snippet: note.summary }, group: '最近打开' })
      } else if (currentSearch) {
        for (const found of currentSearch.results) {
          result.push({ kind: 'note', key: found.note.id, result: found, group: '笔记' })
        }
      } else {
        // Optimistic synchronous title/summary match during 120ms debounce + IPC so note rows
        // never vanish/jump onto commands mid-typing and fast Enter selects the intended note.
        const q = cmdQuery
        const localHits = allNotes
          .filter((note) => {
            if (!matchNoteFilters(note, parsed, folders, new Set())) return false
            if (!q) return true
            return (
              (note.title || '').toLocaleLowerCase().includes(q) ||
              (note.summary || '').toLocaleLowerCase().includes(q)
            )
          })
          .slice(0, 12)
        for (const note of localHits) {
          result.push({ kind: 'note', key: note.id, result: { note, snippet: note.summary }, group: '笔记' })
        }
      }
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
  }, [query, parsed, filter, hasFilters, noteSearch, allNotes, currentSearch, commands, folders, tags, onCreateNoteWithTitle])

  const row = rows[Math.min(activeIndex, Math.max(0, rows.length - 1))]
  const noteId = row?.kind === 'note' ? row.result.note.id : null
  const showPreviewSkeleton = useDelayedLoading(!!noteId && preview?.key !== noteId)
  useEffect(() => {
    setActiveIndex((current) => Math.min(current, Math.max(0, rows.length - 1)))
  }, [rows.length])
  useLayoutEffect(() => {
    if (open && listRef.current) listRef.current.scrollTop = 0
  }, [open, query, filter])
  useEffect(() => {
    const request = ++previewSequence.current
    if (!open) return
    if (!showPreview || !noteId) {
      setPreview(null)
      return
    }
    const timer = window.setTimeout(async () => {
      try {
        const note = await window.api.getNote(noteId)
        if (request === previewSequence.current) setPreview({ key: noteId, note })
      } catch {
        if (request === previewSequence.current) setPreview({ key: noteId, note: null, failed: true })
      }
    }, 90)
    return () => {
      window.clearTimeout(timer)
      previewSequence.current++
    }
  }, [noteId, open, showPreview])

  const execute = (selected: UnifiedRow, newTab = false) => {
    enterGuardRef.current.cancel()
    executedRef.current = true
    onClose()
    switch (selected.kind) {
      case 'command': rememberPrefItem('recentCommands', selected.cmd.id, 5); selected.cmd.run(); break
      case 'note': onSelectNote(selected.result.note.id, newTab); break
      case 'create': onCreateNoteWithTitle?.(selected.title); break
      case 'tag': onSelectTag(selected.tag.id); break
      case 'folder': onSelectFolder(selected.folder.id); break
    }
  }
  const executeRef = useRef(execute)
  executeRef.current = execute
  // Reset progressive render window whenever query/filter changes
  useEffect(() => {
    setVisibleRowLimit(60)
  }, [queryKey])
  // Auto-expand render window if keyboard navigation approaches current limit
  useEffect(() => {
    if (activeIndex + 10 >= visibleRowLimit && visibleRowLimit < rows.length) {
      setVisibleRowLimit((prev) => Math.min(rows.length, prev + 60))
    }
  }, [activeIndex, visibleRowLimit, rows.length])
  // Complete any Enter pressed while a debounced/async search was in flight once that exact query settles
  useEffect(() => {
    if (!open || searching || currentSearch?.failed) return
    const armed = enterGuardRef.current.consumeIfSettled(queryKey)
    if (!armed) return
    const target = rows[Math.min(activeIndex, Math.max(0, rows.length - 1))]
    if (target) {
      executeRef.current(target, armed.payload.newTab)
    }
  }, [open, searching, currentSearch?.failed, queryKey, rows, activeIndex])
  const visibleRows = useMemo(
    () => (rows.length > visibleRowLimit ? rows.slice(0, visibleRowLimit) : rows),
    [rows, visibleRowLimit]
  )
  const clearInput = () => { enterGuardRef.current.cancel(); setQuery(''); setActiveIndex(0); inputRef.current?.focus() }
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
        enterGuardRef.current.cancel()
        setFilter(filterOptions[idx].id)
        setActiveIndex(0)
        inputRef.current?.focus()
      }
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      enterGuardRef.current.cancel()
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
        enterGuardRef.current.cancel()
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
      enterGuardRef.current.cancel()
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
      enterGuardRef.current.cancel()
      const next = (activeIndex + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length
      setActiveIndex(next)
      const list = listRef.current
      const item = list?.querySelector(`[data-row-idx="${next}"]`)
      if (list && item) scrollItemIntoView(list, item)
    } else if (event.key === 'Enter' && (event.target === inputRef.current || inPreview || mod)) {
      event.preventDefault()
      if (noteSearch && searching) {
        // Never execute stale/incomplete optimistic hits while debounced or async search is pending:
        // arm Enter for this exact queryKey and flush the search immediately!
        enterGuardRef.current.arm(queryKey, { newTab: mod })
        runSearchNowRef.current?.()
      } else if (row) {
        execute(row, mod)
      }
    }
  }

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
      className={`fixed inset-0 z-modal flex items-start justify-center pt-[12vh] ${open ? '' : 'pointer-events-none'}`}>
      <div aria-hidden="true" className={`pointer-events-none absolute inset-0 bg-overlay ${open ? 'mv-backdrop-in' : 'mv-backdrop-out'}`} />
      <div ref={panelRef} data-page-guide-surface style={panelStyle} onClick={(event) => event.stopPropagation()} onKeyDown={handleKey}
        className={`mv-dialog-surface mv-palette-v3 relative shrink-0 flex flex-col overflow-hidden ${open ? 'mv-sheet-in' : 'mv-sheet-out'}`}>
        <div className="mv-palette-field flex h-[52px] shrink-0 items-center gap-2">
          {parsed.commandOnly ? <Command size={17} className="text-accent"/> : <Search size={18} className="text-tertiary"/>}
          <input ref={inputRef} aria-label="检索笔记或命令" className="min-w-0 flex-1 bg-transparent text-callout outline-none" placeholder="搜索笔记、命令，输入 #标签 /文件夹" value={query} onChange={(event) => { enterGuardRef.current.cancel(); setQuery(event.target.value); setActiveIndex(0) }}/>
          <div className="hidden max-w-[38%] shrink-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex">{filters.map((token) => <TagPill key={token} tag={{ name: token }} />)}</div>
          {query && (
            <>
              <Button variant="plain" size="xs" type="button" onClick={clearInput}>
                清除
              </Button>
              <span aria-hidden="true" className="h-4 w-px shrink-0 bg-separator" />
            </>
          )}
          <PageGuide guide={PAGE_GUIDES.search} active={open} scope={guideScope} />
          <CloseButton onClick={onClose} />
        </div>
        <div className="flex min-h-8 shrink-0 items-center gap-1 overflow-x-auto py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden border-y border-separator bg-chrome px-3" role="group" aria-label="搜索类型">
          {filterOptions.map((option) => <FilterChip key={option.id} active={filter === option.id} onClick={() => { enterGuardRef.current.cancel(); setFilter(option.id); setActiveIndex(0); inputRef.current?.focus() }}>{option.label}</FilterChip>)}
        </div>
        <div className="flex min-h-0 flex-1">
          <div
            ref={listRef}
            onScroll={(e) => {
              const el = e.currentTarget
              if (visibleRowLimit < rows.length && el.scrollTop + el.clientHeight >= el.scrollHeight - 160) {
                setVisibleRowLimit((prev) => Math.min(rows.length, prev + 60))
              }
            }}
            className="mv-palette-results mv-thin-scroll min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-y-contain px-2 py-2"
          >
            {currentSearch?.failed && <div className="p-2 text-footnote text-danger">搜索失败。 <Button variant="link" size="sm" onClick={() => setRetry((value) => value + 1)}>重试</Button></div>}
            {!rows.length && searching && skeleton && <div className="space-y-2 p-2">{[0,1,2,3].map((index) => <Skeleton key={index} className="h-10"/>)}</div>}
            {!rows.length && !searching && !currentSearch?.failed && <EmptyState compact icon={<Search size={24}/>} title="没有匹配的结果" description="试试其他关键词或筛选条件"/>}
            {visibleRows.map((item, index) => <React.Fragment key={item.key}>
              {index === 0 || visibleRows[index - 1].group !== item.group ? <h3 className="px-2 pb-1 pt-2 text-caption font-semibold text-tertiary">{item.group}</h3> : null}
              <button type="button" data-row-idx={index} data-active={index === activeIndex} className="mv-palette-row flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left"
                onPointerMove={(event) => {
                  if (event.pointerType !== 'touch' && index !== activeIndex && !isScrollingActive()) setActiveIndex(index)
                }}
                onFocus={() => setActiveIndex(index)} onClick={(event) => execute(item, event.metaKey || event.ctrlKey)}>
                <span className="mv-palette-icon-badge">{item.kind === 'command' ? item.cmd.icon : item.kind === 'folder' ? <FolderIcon size={15} strokeWidth={1.75}/> : item.kind === 'tag' ? <TagIcon size={15} strokeWidth={1.75}/> : item.kind === 'create' ? <FilePlus2 size={15} strokeWidth={1.75}/> : item.result.note.isLocked ? <Lock size={14} strokeWidth={2}/> : <FileText size={15} strokeWidth={1.75}/>}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body font-medium">{item.kind === 'command' ? item.cmd.label : item.kind === 'note' ? highlightTokens(item.result.note.title, parsed.text) : item.kind === 'tag' ? item.tag.name : item.kind === 'folder' ? item.folder.name : `新建笔记「${item.title}」`}</span>
                  {item.kind === 'note' && <span className="block truncate text-caption text-tertiary">{item.result.note.isLocked ? '内容已锁定' : highlightTokens((item.result.snippet || item.result.note.summary).replace(/^\s*#{1,6}\s+/, ''), parsed.text)}</span>}
                  {item.kind === 'note' && item.result.note.folderId && <span className="block truncate text-caption text-tertiary">{folderNameById[item.result.note.folderId]}</span>}
                </span>
                {item.kind === 'note' && <span className="shrink-0 text-caption tabular-nums text-tertiary">{formatRelativeTime(item.result.note.updatedAt)}</span>}
                {item.kind === 'command' && item.cmd.shortcut && <Kbd keys={item.cmd.shortcut}/>}
                {item.kind === 'tag' && <span className="shrink-0 text-caption tabular-nums text-tertiary">{item.tag.noteCount ?? 0} 篇</span>}
                {!(item.kind === 'command' && item.cmd.shortcut) && (
                  <span aria-hidden="true" className="mv-palette-enter-hint shrink-0"><Kbd keys="↵" /></span>
                )}
              </button>
            </React.Fragment>)}
          </div>
          {showPreview && <div ref={previewRef} tabIndex={0} aria-label="结果预览" className="mv-palette-preview mv-keyboard-focus mv-thin-scroll min-w-0 overflow-y-auto overscroll-y-contain border-l border-separator bg-window p-4">
            {row?.kind === 'note' ? preview?.note ? (
              <div className={`transition-opacity duration-150 ${preview.key === row.result.note.id ? 'opacity-100' : 'opacity-55'}`}>
                <NotePreview note={preview.note} query={parsed.text} folderName={preview.note.folderId ? folderNameById[preview.note.folderId] : undefined}/>
              </div>
            ) : preview?.failed && preview.key === row.result.note.id ? (
              <p className="text-danger">预览加载失败</p>
            ) : showPreviewSkeleton ? (
              <div className="space-y-3"><Skeleton className="h-6 w-2/3"/><Skeleton className="h-3"/><Skeleton className="h-3 w-4/5"/></div>
            ) : null
              : row?.kind === 'command' ? <><h2 className="mb-2 text-headline font-bold">{row.cmd.label}</h2><p className="text-body text-secondary">{row.cmd.description}</p>{row.cmd.shortcut && <p className="mt-3"><Kbd keys={row.cmd.shortcut}/></p>}</>
              : row?.kind === 'tag' ? <><TagPill tag={row.tag}/><p className="mt-3 text-body text-tertiary">{row.tag.noteCount ?? 0} 篇笔记</p></>
              : row?.kind === 'folder' ? <h2 className="text-headline">{folderNameById[row.folder.id] || row.folder.name}</h2>
              : row?.kind === 'create' ? <p className="text-body text-secondary">以「{row.title}」为标题创建笔记</p>
              : <p className="text-body text-tertiary">选择一项查看预览</p>}
          </div>}
        </div>
        <div className="flex h-8 shrink-0 items-center gap-3 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden whitespace-nowrap border-t border-separator bg-chrome px-3 text-caption text-tertiary">
          <span><Kbd keys="↑↓"/> 选择</span><span><Kbd keys="↵"/> 打开</span><span><Kbd keys="Mod+↵"/> 新标签页</span>
          <span><Kbd keys="Tab"/> 预览</span><span><Kbd keys="←→"/> 切换分类</span><span><Kbd keys="Esc"/> 返回 / 关闭</span>
        </div>
        <ResizeHandles anchor="top-center" onResizeStart={startResize} onResetSize={resetSize} />
      </div>
    </div>, document.body
  )
}
