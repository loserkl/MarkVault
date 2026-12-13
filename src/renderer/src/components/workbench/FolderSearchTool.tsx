import { lazy, Suspense, useCallback, useContext, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { Copy, File, Folder, FolderOpen, FolderSearch, Keyboard, RefreshCw, X } from 'lucide-react'
import { PATH_SEARCH_QUERY_LIMIT, type PathSearchResult } from '@shared/workbenchTypes'
import { Button, IconButton, PluginSheet, SearchField, StandalonePluginContext } from '../../ui'
import { registerMemoryCache } from '../../utils/cacheRegistry'
import { scrollItemIntoView } from '../../utils/scrollItemIntoView'
import type { WorkbenchToolProps } from './WorkbenchLayout'

const PluginShortcutDialog = lazy(() => import('../PluginShortcutDialog'))

function messageFor(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return fallback
  return error.message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '') || fallback
}

export default function FolderSearchTool(tool: WorkbenchToolProps) {
  const standalone = useContext(StandalonePluginContext)
  const visible = standalone?.visible ?? true
  const [query, setQuery] = useState('')
  const [directory, setDirectory] = useState<string | null>(null)
  const [result, setResult] = useState<PathSearchResult | null>(null)
  const [error, setError] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [composing, setComposing] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const [refreshSeq, setRefreshSeq] = useState(0)
  const [rehydrateSeq, setRehydrateSeq] = useState(0)
  const [resultsEvicted, setResultsEvicted] = useState(false)
  const [shortcutOpen, setShortcutOpen] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const resultRef = useRef(result)
  resultRef.current = result
  const composingRef = useRef(composing)
  composingRef.current = composing
  const queryRef = useRef(query)
  queryRef.current = query
  const resultsEvictedRef = useRef(resultsEvicted)
  resultsEvictedRef.current = resultsEvicted
  const listId = useId()
  const items = result?.items ?? []
  const selected = items[activeIndex]
  const actionLabel = selected?.kind === 'file' ? '定位' : '打开'
  const pending = visible && !composing && !resultsEvicted && Boolean(query.trim()) && result === null && !error
  const plugin = tool.plugins.find(({ manifest }) => manifest.id === tool.pluginId)?.manifest

  const clearResult = useCallback(() => {
    setResult(null)
    setError('')
    setActiveIndex(0)
    setResultsEvicted(false)
  }, [])

  const resetSearch = useCallback(() => {
    setQuery('')
    setComposing(false)
    clearResult()
  }, [clearResult])

  useEffect(() => {
    if (!visible) {
      resetSearch()
      setShortcutOpen(false)
      return
    }
    return registerMemoryCache({
      id: 'folder-search-results',
      label: '文件搜索结果',
      getStats: () => {
        const current = resultRef.current?.items ?? []
        return {
          entries: current.length,
          approxBytes: current.reduce((bytes, item) => bytes + 2 * (item.name.length + item.path.length), 0)
        }
      },
      trim: (mode) => {
        // Never wipe user's query or active IME composition; on unfocused deep trim release only re-queryable results
        if (mode === 'deep' && !document.hasFocus() && !composingRef.current) {
          if (resultRef.current) {
            setResult(null)
            setActiveIndex(0)
            setResultsEvicted(true)
          }
        }
      }
    })
  }, [resetSearch, visible])

  useEffect(() => {
    if (!visible || !resultsEvicted) return
    const rehydrateOnFocus = () => {
      if (resultsEvictedRef.current && !composingRef.current && queryRef.current.trim()) {
        setResultsEvicted(false)
        setRehydrateSeq((n) => n + 1)
      }
    }
    window.addEventListener('focus', rehydrateOnFocus)
    return () => window.removeEventListener('focus', rehydrateOnFocus)
  }, [resultsEvicted, visible])

  useEffect(() => {
    const text = query.trim()
    if (!visible || composing || resultsEvicted || !text) return
    let current = true
    let running = false
    const forceRefresh = refreshSeq > 0
    const delayMs = forceRefresh ? 0 : 80
    const timer = window.setTimeout(() => {
      running = true
      void window.api.searchWorkbenchPaths(text, directory, forceRefresh).then((next) => {
        if (current) setResult(next)
      }).catch((failure) => {
        if (current) setError(messageFor(failure, '搜索失败'))
      }).finally(() => {
        running = false
        if (current && forceRefresh) setRefreshSeq(0)
      })
    }, delayMs)
    return () => {
      current = false
      window.clearTimeout(timer)
      if (running) void window.api.cancelWorkbenchJob().catch(() => undefined)
    }
  }, [composing, directory, query, refreshSeq, rehydrateSeq, resultsEvicted, visible])

  const changeQuery = (value: string) => {
    if (value === query) return
    clearResult()
    setQuery(value)
  }

  const chooseDirectory = async () => {
    if (choosing) return
    setChoosing(true)
    try {
      const picked = await window.api.chooseFolderSearchDirectory()
      if (picked && picked !== directory) {
        clearResult()
        setDirectory(picked)
      }
    } catch (failure) {
      tool.onToast(messageFor(failure, '无法选择目录'), 'error')
    } finally {
      setChoosing(false)
      inputRef.current?.focus({ preventScroll: true })
    }
  }

  const openResult = async (entryPath: string) => {
    try {
      await window.api.openWorkbenchSearchResult(entryPath)
    } catch (failure) {
      tool.onToast(messageFor(failure, '无法打开所选路径'), 'error')
    }
  }

  const copyPath = async (entryPath: string) => {
    try {
      await navigator.clipboard.writeText(entryPath)
      tool.onToast('路径已复制', 'success')
    } catch {
      tool.onToast('复制路径失败', 'error')
    }
  }

  const handleQueryKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || !selected) return
    if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault()
      if (!event.repeat) void openResult(selected.path)
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const step = event.key === 'ArrowDown' ? 1 : -1
    const next = (activeIndex + step + items.length) % items.length
    setActiveIndex(next)
    const item = document.getElementById(`${listId}-${next}`)
    if (listRef.current && item) scrollItemIntoView(listRef.current, item)
  }

  return (
    <PluginSheet
      open
      pluginId={tool.pluginId}
      title="文件搜索"
      icon={<FolderSearch size={16} strokeWidth={1.75} />}
      onClose={tool.onClose}
      onPrimary={() => { if (selected) void openResult(selected.path) }}
      onFind={() => inputRef.current?.focus({ preventScroll: true })}
      headerExtra={plugin && (
        <IconButton size="xs" label="设置文件搜索快捷键" onClick={() => setShortcutOpen(true)}>
          <Keyboard size={15} strokeWidth={1.75} />
        </IconButton>
      )}
    >
      <div className="mv-plugin-toolbar shrink-0 space-y-2 px-4 py-3">
        <SearchField
          ref={inputRef}
          data-initial-focus
          aria-label="搜索文件和文件夹"
          role="combobox"
          aria-autocomplete="list"
          aria-controls={listId}
          aria-expanded={items.length > 0}
          aria-activedescendant={selected ? `${listId}-${activeIndex}` : undefined}
          autoComplete="off"
          spellCheck={false}
          maxLength={PATH_SEARCH_QUERY_LIMIT}
          placeholder="文件名、路径或空格分隔关键词（如 src settings）"
          value={query}
          onValueChange={changeQuery}
          onCompositionStart={() => { clearResult(); setComposing(true) }}
          onCompositionEnd={(event) => { changeQuery(event.currentTarget.value); setComposing(false) }}
          onKeyDown={handleQueryKey}
        />
        <div className="flex items-center gap-2">
          <FolderOpen size={15} strokeWidth={1.75} className="shrink-0 text-tertiary" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-footnote text-secondary" title={directory ?? '全系统（系统索引 + 全盘并行深度扫描）'}>
            {directory ?? '全系统'}
          </span>
          {directory && (
            <IconButton size="xs" label="恢复全系统搜索" onClick={() => { clearResult(); setDirectory(null) }}>
              <X size={14} strokeWidth={1.75} />
            </IconButton>
          )}
          <IconButton
            size="xs"
            label="刷新目录索引"
            disabled={pending || !query.trim()}
            onClick={() => {
              clearResult()
              setRefreshSeq((n) => n + 1)
            }}
          >
            <RefreshCw size={14} strokeWidth={1.75} className={pending && refreshSeq > 0 ? 'animate-spin' : ''} />
          </IconButton>
          <Button data-guide-target="folder-search-scope" variant="secondary" size="xs" disabled={choosing} onClick={() => void chooseDirectory()}>
            选择目录
          </Button>
        </div>
      </div>

      <div className="relative min-h-0 flex-1 bg-window">
        <div ref={listRef} id={listId} role="listbox" aria-label="搜索结果" aria-busy={pending}
          className="h-full overflow-y-auto overflow-x-hidden mv-thin-scroll px-2 py-1.5">
          {items.map((item, index) => {
            const isFile = item.kind === 'file'
            const ItemIcon = isFile ? File : Folder
            return (
              <button
                key={item.path}
                id={`${listId}-${index}`}
                type="button"
                role="option"
                aria-label={`${isFile ? '文件' : '文件夹'} ${item.path}`}
                aria-selected={index === activeIndex}
                tabIndex={index === activeIndex ? 0 : -1}
                className={`mv-keyboard-focus flex w-full min-w-0 items-center gap-3 rounded-md px-2.5 py-1.5 text-left ${index === activeIndex ? 'bg-accent-soft' : 'hover:bg-subtle'}`}
                onFocus={() => setActiveIndex(index)}
                onClick={() => setActiveIndex(index)}
                onDoubleClick={() => void openResult(item.path)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                  event.preventDefault()
                  if (!event.repeat) void openResult(item.path)
                }}
              >
                <ItemIcon size={17} strokeWidth={1.75} className={`shrink-0 ${isFile ? 'text-secondary' : 'text-accent'}`} aria-hidden="true" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-body font-medium text-primary">{item.name}</span>
                  <span className="truncate text-caption text-secondary" title={item.path}>{item.path}</span>
                </span>
              </button>
            )
          })}
        </div>
        {!items.length && (
          <div
            className={`${error ? 'select-text' : 'pointer-events-none'} absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center text-footnote text-secondary`}
          >
            {error ? (
              <p role="alert" className="text-danger max-w-md break-words">{error}</p>
            ) : pending ? (
              <p>正在索引并搜索…</p>
            ) : result ? (
              <>
                <p>{result.limited ? '当前范围索引未覆盖全部系统目录，可选择目录缩小范围再试' : '没有匹配结果'}</p>
                {!directory && <p className="text-caption text-tertiary">支持空格分隔多关键词；如需查找系统底层目录，可点击「选择目录」。</p>}
              </>
            ) : (
              <p className="text-caption text-tertiary">输入文件名或关键词开始快速检索，支持空格分隔多个条件</p>
            )}
          </div>
        )}
      </div>

      <div className="mv-plugin-statusbar flex min-h-[38px] shrink-0 flex-wrap items-center justify-between gap-2 px-3.5 py-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 text-caption text-secondary" aria-live="polite">
          {result && <span>{items.length} 项{result.limited ? ' · 部分结果' : ''}</span>}
          {selected && <span>↑ ↓ 选择 · Enter {actionLabel}</span>}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button size="xs" variant="secondary" disabled={!selected} icon={<Copy size={14} strokeWidth={1.75} />}
            onClick={() => { if (selected) void copyPath(selected.path) }}>
            复制路径
          </Button>
          <Button size="xs" variant="primary" disabled={!selected}
            onClick={() => { if (selected) void openResult(selected.path) }}>
            {actionLabel}
          </Button>
        </div>
      </div>

      {shortcutOpen && plugin && (
        <Suspense fallback={null}>
          <PluginShortcutDialog plugin={plugin} onClose={() => setShortcutOpen(false)} />
        </Suspense>
      )}
    </PluginSheet>
  )
}
