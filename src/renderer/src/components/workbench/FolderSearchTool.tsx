import { lazy, Suspense, useCallback, useContext, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { Copy, Folder, FolderOpen, FolderSearch, Keyboard, X } from 'lucide-react'
import { FOLDER_SEARCH_QUERY_LIMIT, type FolderSearchResult } from '@shared/workbenchTypes'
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
  const [result, setResult] = useState<FolderSearchResult | null>(null)
  const [error, setError] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [composing, setComposing] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const [shortcutOpen, setShortcutOpen] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const resultRef = useRef(result)
  resultRef.current = result
  const listId = useId()
  const folders = result?.folders ?? []
  const selected = folders[activeIndex]
  const pending = visible && !composing && Boolean(query.trim()) && result === null && !error
  const plugin = tool.plugins.find(({ manifest }) => manifest.id === tool.pluginId)?.manifest

  const clearResult = useCallback(() => {
    setResult(null)
    setError('')
    setActiveIndex(0)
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
      label: '文件夹搜索结果',
      getStats: () => {
        const current = resultRef.current?.folders ?? []
        return {
          entries: current.length,
          approxBytes: current.reduce((bytes, item) => bytes + 2 * (item.name.length + item.path.length), 0)
        }
      },
      trim: (mode) => {
        if (mode === 'deep' && !document.hasFocus()) resetSearch()
      }
    })
  }, [resetSearch, visible])

  useEffect(() => {
    const text = query.trim()
    if (!visible || composing || !text) return
    let current = true
    let running = false
    const timer = window.setTimeout(() => {
      running = true
      void window.api.searchWorkbenchFolders(text, directory).then((next) => {
        if (current) setResult(next)
      }).catch((failure) => {
        if (current) setError(messageFor(failure, '搜索文件夹失败'))
      }).finally(() => {
        running = false
      })
    }, 200)
    return () => {
      current = false
      window.clearTimeout(timer)
      if (running) void window.api.cancelWorkbenchJob().catch(() => undefined)
    }
  }, [composing, directory, query, visible])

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

  const openFolder = async (folderPath: string) => {
    try {
      await window.api.openWorkbenchFolder(folderPath)
    } catch (failure) {
      tool.onToast(messageFor(failure, '无法打开该文件夹'), 'error')
    }
  }

  const copyFolder = async (folderPath: string) => {
    try {
      await navigator.clipboard.writeText(folderPath)
      tool.onToast('已复制文件夹路径', 'success')
    } catch {
      tool.onToast('复制路径失败', 'error')
    }
  }

  const handleQueryKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || !selected) return
    if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault()
      if (!event.repeat) void openFolder(selected.path)
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const step = event.key === 'ArrowDown' ? 1 : -1
    const next = (activeIndex + step + folders.length) % folders.length
    setActiveIndex(next)
    const item = document.getElementById(`${listId}-${next}`)
    if (listRef.current && item) scrollItemIntoView(listRef.current, item)
  }

  return (
    <PluginSheet
      open
      pluginId={tool.pluginId}
      title="文件夹搜索"
      icon={<FolderSearch size={16} strokeWidth={1.75} />}
      onClose={tool.onClose}
      onPrimary={() => { if (selected) void openFolder(selected.path) }}
      onFind={() => inputRef.current?.focus({ preventScroll: true })}
      headerExtra={plugin && (
        <IconButton size="xs" label="设置文件夹搜索快捷键" onClick={() => setShortcutOpen(true)}>
          <Keyboard size={15} strokeWidth={1.75} />
        </IconButton>
      )}
    >
      <div className="mv-plugin-toolbar shrink-0 space-y-2 px-4 py-3">
        <SearchField
          ref={inputRef}
          data-initial-focus
          aria-label="搜索文件夹"
          role="combobox"
          aria-autocomplete="list"
          aria-controls={listId}
          aria-expanded={folders.length > 0}
          aria-activedescendant={selected ? `${listId}-${activeIndex}` : undefined}
          autoComplete="off"
          spellCheck={false}
          maxLength={FOLDER_SEARCH_QUERY_LIMIT}
          placeholder="输入文件夹名称或路径"
          value={query}
          onValueChange={changeQuery}
          onCompositionStart={() => { clearResult(); setComposing(true) }}
          onCompositionEnd={(event) => { changeQuery(event.currentTarget.value); setComposing(false) }}
          onKeyDown={handleQueryKey}
        />
        <div className="flex items-center gap-2">
          <FolderOpen size={15} strokeWidth={1.75} className="shrink-0 text-tertiary" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-footnote text-secondary" title={directory ?? undefined}>
            {directory ?? '系统索引'}
          </span>
          {directory && (
            <IconButton size="xs" label="恢复系统索引" onClick={() => { clearResult(); setDirectory(null) }}>
              <X size={14} strokeWidth={1.75} />
            </IconButton>
          )}
          <Button data-guide-target="folder-search-scope" variant="secondary" size="xs" disabled={choosing} onClick={() => void chooseDirectory()}>
            选择目录
          </Button>
        </div>
      </div>

      <div className="relative min-h-0 flex-1 bg-window">
        <div ref={listRef} id={listId} role="listbox" aria-label="文件夹搜索结果" aria-busy={pending}
          className="h-full overflow-y-auto overflow-x-hidden mv-thin-scroll px-2 py-1.5">
          {folders.map((item, index) => (
            <button
              key={item.path}
              id={`${listId}-${index}`}
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              tabIndex={index === activeIndex ? 0 : -1}
              className={`mv-keyboard-focus flex w-full min-w-0 items-center gap-3 rounded-md px-2.5 py-1.5 text-left ${index === activeIndex ? 'bg-accent-soft' : 'hover:bg-subtle'}`}
              onFocus={() => setActiveIndex(index)}
              onClick={() => setActiveIndex(index)}
              onDoubleClick={() => void openFolder(item.path)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                event.preventDefault()
                if (!event.repeat) void openFolder(item.path)
              }}
            >
              <Folder size={17} strokeWidth={1.75} className="shrink-0 text-accent" aria-hidden="true" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-body font-medium text-primary">{item.name}</span>
                <span className="truncate text-caption text-secondary" title={item.path}>{item.path}</span>
              </span>
            </button>
          ))}
        </div>
        {!folders.length && (error || pending || result) && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center text-footnote text-secondary">
            {error ? (
              <p role="alert">{error}</p>
            ) : pending ? (
              <p>搜索中…</p>
            ) : result ? (
              <>
                <p>{result.limited ? '缩小范围再试' : '没有匹配的文件夹'}</p>
                {!directory && <p className="text-caption text-tertiary">索引未收录的文件夹可用「选择目录」查找。</p>}
              </>
            ) : null}
          </div>
        )}
      </div>

      <div className="mv-plugin-statusbar flex min-h-[38px] shrink-0 items-center justify-between gap-2 px-3.5 py-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 text-caption text-secondary" aria-live="polite">
          {result && <span>{folders.length} 个文件夹{result.limited ? ' · 部分结果' : ''}</span>}
          {selected && <span>↑ ↓ 选择 · Enter 打开</span>}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button size="xs" variant="secondary" disabled={!selected} icon={<Copy size={14} strokeWidth={1.75} />}
            onClick={() => { if (selected) void copyFolder(selected.path) }}>
            复制路径
          </Button>
          <Button size="xs" variant="primary" disabled={!selected}
            onClick={() => { if (selected) void openFolder(selected.path) }}>
            打开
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
