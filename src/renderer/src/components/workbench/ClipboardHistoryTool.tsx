import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ClipboardWorkbenchItem } from '@shared/workbenchTypes'
import { Button, SearchField, Select } from '../../ui'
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
  const [type, setType] = useState('all')
  const [onlyFavorites, setOnlyFavorites] = useState(false)
  const [chosen, setChosen] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState('')
  const [reading, setReading] = useState(false)
  const readingManually = useRef(false)
  const inFlight = useRef<Promise<ClipboardWorkbenchItem | null> | null>(null)
  const mounted = useRef(false)
  const itemsRef = useRef(items)
  const engine = useRef(0)
  const lastFingerprint = useRef<string | undefined>(undefined)
  const selected = items.find(item => item.id === chosen)
  const replaceItems = useCallback((next: Entry[]) => {
    itemsRef.current = next
    setItems(next)
  }, [])
  const persistFavorites = (next: Entry[]) => {
    try {
      localStorage.setItem(KEY, JSON.stringify(next.filter(item => item.favorite)))
      setError('')
      return true
    } catch {
      setError('收藏储存空间不足，请删除部分图片收藏')
      return false
    }
  }
  const capture = useCallback(async (manual = false) => {
    if (readingManually.current || (!manual && inFlight.current)) return
    const request = engine.current
    const current = () => mounted.current && (manual || request === engine.current)
    if (manual) {
      readingManually.current = true
      setReading(true)
    }
    try {
      // A manual read always sees the current item, even if it follows a polling read.
      if (inFlight.current) await inFlight.current.catch(() => undefined)
      if (!current()) return
      const work = window.api.readWorkbenchClipboard(false, manual ? undefined : lastFingerprint.current)
      inFlight.current = work
      const next = await work
      if (!current()) return
      if (!next) {
        if (manual) setError('剪贴板没有可读取的文本或图片')
        return
      }
      lastFingerprint.current = next.fingerprint
      const entry: Entry = { ...next, id: crypto.randomUUID(), savedAt: Date.now(), favorite: false }
      const old = itemsRef.current
      const existing = old.find(item => item.kind === entry.kind && item.value === entry.value)
      const updated = { ...entry, id: existing?.id ?? entry.id, favorite: existing?.favorite ?? false }
      const nextItems = trimHistory([updated, ...old.filter(item => item !== existing)])
      replaceItems(nextItems)
      if (manual) {
        setError(nextItems.includes(updated) ? '' : '收藏已占满历史空间，请减少收藏后重试')
        if (nextItems.includes(updated)) {
          setChosen(updated.id)
          setDraft(updated.kind === 'text' ? updated.value : '')
          setQuery('')
          setType('all')
          setOnlyFavorites(false)
        }
      }
    } catch (err) {
      if (manual && current()) setError(err instanceof Error ? err.message : String(err))
    } finally {
      inFlight.current = null
      if (manual) {
        readingManually.current = false
        if (mounted.current) setReading(false)
      }
    }
  }, [replaceItems])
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
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      engine.current++
      lastFingerprint.current = undefined
    }
  }, [])
  useEffect(() => {
    if (chosen && !selected) {
      setChosen(null)
      setDraft('')
    }
  }, [chosen, selected])
  const visible = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return items.filter(item => (type === 'all' || item.kind === type) && (!onlyFavorites || item.favorite) &&
      (!keyword || (item.kind === 'text' ? item.value.toLowerCase().includes(keyword) : '图片 image'.includes(keyword))))
  }, [items, query, type, onlyFavorites])

  const favorite = () => {
    if (!selected) return
    const next = itemsRef.current.map(item => item.id === selected.id ? { ...item, favorite: !item.favorite } : item)
    if (persistFavorites(next)) replaceItems(next)
  }
  const remove = (id: string) => {
    const next = itemsRef.current.filter(item => item.id !== id)
    if (selected?.favorite && !persistFavorites(next)) return
    replaceItems(next)
    if (chosen === id) { setChosen(null); setDraft('') }
  }
  const clearTemporary = () => {
    engine.current++
    replaceItems(itemsRef.current.filter(item => item.favorite))
    if (selected && !selected.favorite) { setChosen(null); setDraft('') }
  }
  const copy = async () => {
    if (!selected) return
    try {
      if (selected.kind === 'image') {
        if (!await window.api.writeWorkbenchImage(selected.value)) throw new Error('图片未能写入剪贴板')
      }
      else await navigator.clipboard.writeText(draft)
      setError('')
      tool.onToast('已放入剪贴板，可在其他应用中粘贴', 'success')
    } catch (err) { setError(String(err)) }
  }

  return <WorkbenchLayout {...tool} title="剪贴板历史" actions={<>
    <Button disabled={!selected} onClick={favorite}>{selected?.favorite ? '取消收藏' : '收藏'}</Button>
    <Button disabled={!selected} onClick={() => selected && remove(selected.id)}>删除</Button>
    <Button disabled={selected?.kind !== 'text' || !draft || !tool.hasActiveNote} onClick={() => tool.onInsertToNote(draft)}>插入笔记</Button>
    <Button variant="primary" disabled={!selected || (selected.kind === 'text' && !draft)} onClick={() => void copy()}>{selected?.kind === 'image' ? '复制图片' : '复制文本'}</Button>
  </>}>
    <div className="flex items-center gap-2 flex-wrap">
      <Button variant={recording ? 'danger' : 'primary'} onClick={() => setRecording(v => !v)}>{recording ? '停止记录' : '开启记录'}</Button>
      <Button loading={reading} disabled={reading} onClick={() => void capture(true)}>读取当前剪贴板</Button>
      <Button onClick={clearTemporary} disabled={reading || !items.some(item => !item.favorite)}>清空临时历史</Button>
      <span className="text-caption text-secondary ml-auto">{items.length}/{MAX_ITEMS} 条</span>
    </div>
    <p className="text-caption text-secondary">仅开启记录且窗口显示时读取系统剪贴板。临时历史随窗口释放，点击收藏后才会保存在本机。大图片会自动缩小。</p>
    {error && <p role="alert" className="text-danger text-caption">{error}</p>}
    <div className="grid grid-cols-1 min-[680px]:grid-cols-[minmax(180px,0.8fr)_minmax(0,1.2fr)] gap-3 min-h-0 flex-1">
      <div className="flex flex-col gap-2 min-w-0">
        <SearchField aria-label="搜索剪贴板" placeholder="搜索文本或图片…" value={query} onValueChange={setQuery} />
        <div className="flex flex-wrap items-center gap-2">
          <Select controlSize="sm" ariaLabel="剪贴板内容类型" value={type} onChange={e => setType(e.target.value)}>
            <option value="all">全部类型</option><option value="text">文本</option><option value="image">图片</option>
          </Select>
          <Button size="sm" variant={onlyFavorites ? 'secondary' : 'plain'} aria-pressed={onlyFavorites} onClick={() => setOnlyFavorites(v => !v)}>仅看收藏</Button>
        </div>
        <div className="overflow-auto min-h-0 max-h-[52vh] space-y-1 mv-thin-scroll">
          {visible.map(item => <button key={item.id} type="button" data-composite-row onClick={() => { setChosen(item.id); setDraft(item.kind === 'text' ? item.value : '') }}
            className={'w-full text-left flex gap-2 items-center rounded-lg p-2 border ' + (chosen === item.id ? 'border-accent bg-accent-soft' : 'border-separator hover:bg-subtle')}>
            {item.kind === 'image' && <img src={item.value} alt="剪贴板图片" className="h-10 w-14 object-contain rounded-sm" loading="lazy" />}
            <div className="min-w-0 flex-1"><div className="truncate text-footnote">{item.favorite ? '★ ' : ''}{item.kind === 'image' ? '图片' : item.value.slice(0, 160)}</div><div className="text-caption text-tertiary">{new Date(item.savedAt).toLocaleTimeString()}</div></div>
          </button>)}
          {!visible.length && <p className="text-caption text-tertiary text-center py-10">{items.length ? '暂无匹配记录' : '读取当前剪贴板，或开启记录以捕获后续内容'}</p>}
        </div>
      </div>
      <div className="min-w-0 flex flex-col gap-2">
        {selected?.kind === 'image' ? <div className="bg-subtle rounded-lg p-2 flex items-center justify-center min-h-36"><img src={selected.value} alt="图片预览" className="max-w-full max-h-[48vh] object-contain" /></div> :
          <textarea aria-label="剪贴板文本编辑" className={workbenchEditorClass} rows={12} value={draft} maxLength={250_000} disabled={!selected} placeholder="选择一条记录后编辑" onChange={e => setDraft(e.target.value)} />}
        {selected?.kind === 'text' && draft !== selected.value && <div className="flex items-center justify-end gap-2">
          <Button size="sm" variant="plain" onClick={() => setDraft(selected.value)}>恢复原文</Button>
          <Button size="sm" disabled={!draft} onClick={() => {
            const next = trimHistory(itemsRef.current.map(item => item.id === selected.id ? { ...item, value: draft } : item))
            if (!next.some(item => item.id === selected.id)) {
              setError('历史空间不足，无法保存这条记录')
              return
            }
            if (selected.favorite && !persistFavorites(next)) return
            replaceItems(next)
            setError('')
            tool.onToast('文本已保存', 'success')
          }}>保存文本修改</Button>
        </div>}
      </div>
    </div>
  </WorkbenchLayout>
}
