import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ClipboardWorkbenchItem } from '@shared/workbenchTypes'
import { Button, TextField } from '../../ui'
import { WorkbenchLayout, workbenchEditorClass, type WorkbenchToolProps } from './WorkbenchLayout'

type Entry = ClipboardWorkbenchItem & { id: string; savedAt: number; favorite: boolean }
const KEY = 'mv:workbench:clipboard-favorites'
const MAX_ITEMS = 40
const MAX_UNITS = 2_000_000

function trimHistory(entries: Entry[]): Entry[] {
  let size = 0
  const selected: Entry[] = []
  // Keep explicitly saved items before evicting the oldest temporary entries.
  const ordered = [...entries.filter(item => item.favorite), ...entries.filter(item => !item.favorite)]
  for (const item of ordered) {
    if (selected.length >= MAX_ITEMS || size + item.value.length > MAX_UNITS) continue
    selected.push(item)
    size += item.value.length
  }
  return selected.sort((a, b) => b.savedAt - a.savedAt)
}

function loadFavorites(): Entry[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) || '[]')
    if (!Array.isArray(raw)) return []
    return trimHistory(raw.filter((item): item is Entry => item && item.favorite === true && typeof item.id === 'string' &&
      typeof item.value === 'string' && typeof item.savedAt === 'number' && (item.kind === 'text' || item.kind === 'image')))
  } catch { return [] }
}

export default function ClipboardHistoryTool(tool: WorkbenchToolProps) {
  const [items, setItems] = useState<Entry[]>(loadFavorites)
  const [recording, setRecording] = useState(false)
  const [query, setQuery] = useState('')
  const [onlyFavorites, setOnlyFavorites] = useState(false)
  const [chosen, setChosen] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState('')
  const inFlight = useRef(false)
  const engine = useRef(0)
  const last = useRef<ClipboardWorkbenchItem | null>(null)
  const selected = items.find(item => item.id === chosen)
  const persistFavorites = (next: Entry[]) => {
    try {
      localStorage.setItem(KEY, JSON.stringify(next.filter(item => item.favorite)))
    } catch {
      setError('收藏储存空间不足，请删除部分图片收藏')
    }
  }
  const capture = useCallback(async (manual = false) => {
    if (inFlight.current) return
    const request = engine.current
    inFlight.current = true
    try {
      const next = await window.api.readWorkbenchClipboard()
      if (request !== engine.current) return
      if (!next) {
        if (manual) setError('剪贴板没有可读取的文本或图片')
        return
      }
      if (!manual && last.current?.kind === next.kind && last.current.value === next.value) return
      last.current = next
      const entry: Entry = { ...next, id: crypto.randomUUID(), savedAt: Date.now(), favorite: false }
      setItems(old => {
        const existing = old.find(item => item.kind === entry.kind && item.value === entry.value)
        return trimHistory([{ ...entry, id: existing?.id ?? entry.id, favorite: existing?.favorite ?? false }, ...old.filter(item => item !== existing)])
      })
      setError('')
    } catch (err) {
      if (request === engine.current && manual) setError(String(err))
    } finally {
      inFlight.current = false
    }
  }, [])
  useEffect(() => {
    if (!recording) return
    let timer: number | undefined
    let live = true
    let ticking = false
    const tick = async () => {
      timer = undefined
      if (!live || document.hidden || ticking) return
      ticking = true
      try { await capture() }
      finally { ticking = false }
      if (live && !document.hidden) timer = window.setTimeout(tick, 1800)
    }
    const sync = () => {
      window.clearTimeout(timer)
      timer = undefined
      if (!document.hidden && !ticking) void tick()
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => {
      live = false
      engine.current++
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [capture, recording])
  useEffect(() => () => { engine.current++; last.current = null }, [])
  const visible = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return items.filter(item => (!onlyFavorites || item.favorite) &&
      (!keyword || (item.kind === 'text' ? item.value.toLowerCase().includes(keyword) : '图片 image'.includes(keyword))))
  }, [items, query, onlyFavorites])

  const favorite = () => {
    if (!selected) return
    const next = items.map(item => item.id === selected.id ? { ...item, favorite: !item.favorite } : item)
    setItems(next)
    persistFavorites(next)
  }
  const remove = (id: string) => {
    const next = items.filter(item => item.id !== id)
    setItems(next)
    if (chosen === id) { setChosen(null); setDraft('') }
    persistFavorites(next)
  }
  const clearTemporary = () => {
    setItems(items.filter(item => item.favorite))
    if (selected && !selected.favorite) { setChosen(null); setDraft('') }
  }
  const copy = async () => {
    if (!selected) return
    try {
      if (selected.kind === 'image') await window.api.writeWorkbenchImage(selected.value)
      else await navigator.clipboard.writeText(draft)
      tool.onToast('已放入剪贴板，可在其他应用中粘贴', 'success')
    } catch (err) { setError(String(err)) }
  }

  return <WorkbenchLayout {...tool} title="剪贴板历史" actions={<>
    <Button disabled={!selected} onClick={favorite}>{selected?.favorite ? '取消收藏' : '收藏'}</Button>
    <Button disabled={!selected} onClick={() => selected && remove(selected.id)}>删除</Button>
    <Button disabled={selected?.kind !== 'text' || !draft || !tool.hasActiveNote} onClick={() => tool.onInsertToNote(draft)}>插入笔记</Button>
    <Button variant="primary" disabled={!selected} onClick={() => void copy()}>复制 / 粘贴使用</Button>
  </>}>
    <div className="flex items-center gap-2 flex-wrap">
      <Button variant={recording ? 'danger' : 'primary'} onClick={() => setRecording(v => !v)}>{recording ? '停止记录' : '开启记录'}</Button>
      <Button onClick={() => void capture(true)}>读取当前剪贴板</Button>
      <Button onClick={clearTemporary} disabled={!items.some(item => !item.favorite)}>清空临时历史</Button>
      <span className="text-caption text-secondary ml-auto">{items.length}/{MAX_ITEMS} 条</span>
    </div>
    <p className="text-caption text-secondary">仅开启记录且窗口显示时读取系统剪贴板。临时历史随窗口释放，点击收藏后才会保存在本机。大图片会自动缩小。</p>
    {error && <p role="alert" className="text-danger text-caption">{error}</p>}
    <div className="grid grid-cols-[minmax(180px,0.8fr)_minmax(0,1.2fr)] gap-3 min-h-0 flex-1">
      <div className="flex flex-col gap-2 min-w-0">
        <TextField aria-label="搜索剪贴板" placeholder="搜索文本或图片…" value={query} onChange={e => setQuery(e.target.value)} />
        <Button size="sm" variant={onlyFavorites ? 'secondary' : 'plain'} onClick={() => setOnlyFavorites(v => !v)}>{onlyFavorites ? '仅收藏 ✓' : '查看收藏'}</Button>
        <div className="overflow-auto min-h-0 max-h-[52vh] space-y-1 mv-thin-scroll">
          {visible.map(item => <button key={item.id} type="button" data-composite-row onClick={() => { setChosen(item.id); setDraft(item.kind === 'text' ? item.value : '') }}
            className={'w-full text-left flex gap-2 items-center rounded-lg p-2 border ' + (chosen === item.id ? 'border-accent bg-accent-soft' : 'border-separator hover:bg-subtle')}>
            {item.kind === 'image' && <img src={item.value} alt="剪贴板图片" className="h-10 w-14 object-contain rounded-sm" loading="lazy" />}
            <div className="min-w-0 flex-1"><div className="truncate text-footnote">{item.favorite ? '★ ' : ''}{item.kind === 'image' ? '图片' : item.value.slice(0, 160)}</div><div className="text-caption text-tertiary">{new Date(item.savedAt).toLocaleTimeString()}</div></div>
          </button>)}
          {!visible.length && <p className="text-caption text-tertiary text-center py-10">暂无匹配记录</p>}
        </div>
      </div>
      <div className="min-w-0 flex flex-col gap-2">
        {selected?.kind === 'image' ? <div className="bg-subtle rounded-lg p-2 flex items-center justify-center min-h-36"><img src={selected.value} alt="图片预览" className="max-w-full max-h-[48vh] object-contain" /></div> :
          <textarea aria-label="剪贴板文本编辑" className={workbenchEditorClass} rows={12} value={draft} disabled={!selected} placeholder="选择一条记录后编辑" onChange={e => setDraft(e.target.value)} />}
        {selected?.kind === 'text' && <Button size="sm" disabled={draft === selected.value || draft.length > 250_000} onClick={() => {
          const next = trimHistory(items.map(item => item.id === selected.id ? { ...item, value: draft } : item))
          setItems(next)
          if (selected.favorite) persistFavorites(next)
        }}>保存文本修改</Button>}
      </div>
    </div>
  </WorkbenchLayout>
}
