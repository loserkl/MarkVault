import { useEffect, useRef, useState } from 'react'
import { Archive, Ellipsis, Eye, EyeOff, LayoutGrid, Pin, Plus, StickyNote as Paper } from 'lucide-react'
import { MAX_OPEN_STICKY_WINDOWS, stickyThemes, type StickyAction, type StickyNote, type StickyState, type StickyTheme } from '@shared/stickyNotes'
import { Button, FilterChip, IconButton, MenuItem, MenuSeparator, PortalMenu, SearchField, Switch } from '../../ui'
import { WorkbenchLayout, formatWorkbenchError, type WorkbenchToolProps } from './WorkbenchLayout'
import { useToolVisible } from './useToolVisible'
import '../../styles/sticky-notes.css'

const names = ['经典黄', '薄荷绿', '天空蓝', '樱花粉', '淡紫', '极简白']
const groups = ['全部', '打开中', '已归档', '回收站'] as const

export default function StickyNotesManagerTool(tool: WorkbenchToolProps) {
  const visible = useToolVisible()
  const [state, setState] = useState<StickyState>({ notes: [], openIds: [], restore: false })
  const [filter, choose] = useState<typeof groups[number]>('全部')
  const [query, setQuery] = useState('')
  const [theme, setTheme] = useState<StickyTheme>('yellow')
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const search = useRef<HTMLInputElement>(null)
  const revision = useRef(0)
  const report = (error: unknown) => tool.onToast(formatWorkbenchError(error), 'error')
  useEffect(() => {
    if (!visible) return
    const seq = ++revision.current
    const off = window.api.onStickyChanged(state => {
      ++revision.current
      setState(state)
    })
    void window.api.stickyState().then(state => {
      if (seq === revision.current) setState(state)
    }).catch(report)
    return () => { ++revision.current; off() }
  }, [visible])

  async function act(action: StickyAction) {
    const seq = ++revision.current
    try {
      const response = await window.api.stickyAction(action)
      if (seq === revision.current) setState(response)
      if (action.type === 'new') {
        choose('打开中')
        setQuery('')
        setTheme(stickyThemes[(stickyThemes.indexOf(theme) + 1) % stickyThemes.length])
      }
      if (action.type === 'recover') { choose('已归档'); tool.onToast('已恢复到归档', 'success') }
      if (action.type === 'note') tool.onToast('已转为笔记', 'success')
      if (action.type === 'copy') tool.onToast('已复制', 'success')
    } catch (error) { report(error) }
  }
  const opened = new Set(state.openIds)
  const inGroup = (note: StickyNote, group: typeof filter) => {
    if (group === '回收站') return note.deleted
    if (note.deleted) return false
    if (group === '已归档') return note.archived
    return group === '全部' || opened.has(note.id)
  }
  const keyword = query.trim().toLowerCase()
  const rows = state.notes.filter(n => inGroup(n, filter) && (!keyword || n.text.toLowerCase().includes(keyword)))
  const active = state.notes.find(n => n.id === menu?.id)
  const create = () => void act({ type: 'new', theme })
  return <WorkbenchLayout {...tool} title="桌面便签" icon={<Paper size={16} strokeWidth={1.75} />}
    onFind={() => search.current?.focus()} onPrimary={create}
    toolbar={<>
      <SearchField data-initial-focus ref={search} controlSize="sm" className="min-w-[140px] flex-1"
        aria-label="搜索便签" placeholder="搜索便签正文…" value={query} onValueChange={setQuery} />
      <div className="flex items-center gap-1" data-guide-target="sticky-new">
        {stickyThemes.map((value, index) =>
          <IconButton size="xs" key={value} label={names[index]} aria-pressed={value === theme} onClick={() => setTheme(value)}>
            <span className="mv-sticky-dot" data-sticky-theme={value} data-current={value === theme} />
          </IconButton>)}
        <Button size="sm" variant="primary" icon={<Plus size={14} strokeWidth={1.75} />} onClick={create}>新建便签</Button>
      </div>
    </>}
    statusBar={
      <label className="inline-flex items-center gap-2 cursor-pointer select-none">
        <Switch ariaLabel="启动时恢复桌面便签" checked={state.restore} onChange={enabled => void act({ type: 'restore', enabled })} />
        <span>启动时恢复桌面便签</span>
      </label>
    }
    actions={<>
      <Button size="sm" variant="plain" disabled={!opened.size} icon={<Eye size={14} strokeWidth={1.75} />} onClick={() => void act({ type: 'show' })}>全部显示</Button>
      <Button size="sm" variant="plain" disabled={!opened.size} icon={<EyeOff size={14} strokeWidth={1.75} />} onClick={() => void act({ type: 'hide' })}>全部隐藏</Button>
      <Button size="sm" disabled={!opened.size} icon={<LayoutGrid size={14} strokeWidth={1.75} />} onClick={() => void act({ type: 'arrange' })}>整齐排列</Button>
    </>}>
    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
      {groups.map(label => <FilterChip key={label} active={label === filter} count={state.notes.filter(n => inGroup(n, label)).length}
        onClick={() => choose(label)}>{label}</FilterChip>)}
      <span className="ml-auto text-caption tabular-nums text-tertiary">桌面 {opened.size} / {MAX_OPEN_STICKY_WINDOWS}</span>
    </div>
    <div className="grid shrink-0 gap-3" data-guide-target="sticky-list"
      style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(205px,1fr))' }}>
      {!rows.length && <div className="col-span-full flex min-h-48 flex-col items-center justify-center gap-3 text-footnote text-secondary">
        <Paper size={30} className="text-tertiary" strokeWidth={1.75} />
        {keyword ? '没有找到匹配的便签' : filter === '全部' ? '选一种纸张颜色，新建第一张便签' : '这里还没有便签'}
      </div>}
      {rows.map(note => {
        const open = opened.has(note.id)
        const time = new Date(note.updatedAt)
        const pick = () => void act({ type: note.deleted ? 'recover' : 'open', id: note.id })
        return <article key={note.id} className="mv-sticky-paper mv-sticky-card rounded-xl p-3 shadow-xs"
          data-sticky-theme={note.theme} onContextMenu={e => {
            e.preventDefault()
            setMenu({ id: note.id, x: e.clientX, y: e.clientY })
          }}>
          <header className="mb-2 flex items-center gap-1 text-caption">
            <span className="mv-sticky-dot mr-1" />
            <span>{note.deleted ? '回收站' : open ? '打开中' : note.archived ? '已归档' : '未打开'}</span>
            <span className="flex-1" />
            {note.pinned && <Pin size={12} strokeWidth={1.75} className="fill-current" />}
            <IconButton size="xs" label="更多操作" nativeTooltip onClick={e => {
              const rect = e.currentTarget.getBoundingClientRect()
              setMenu({ id: note.id, x: rect.right, y: rect.bottom })
            }}><Ellipsis size={15} strokeWidth={1.75} /></IconButton>
          </header>
          <button type="button" data-composite-row className="min-h-20 flex-1 text-left text-body leading-relaxed" onClick={pick}
            aria-label={(note.deleted ? '恢复便签 ' : '打开便签 ') + note.text.slice(0, 28)}>
            <span className="line-clamp-4 whitespace-pre-wrap break-all">{note.text.trim().slice(0, 350).replace(/^- \[([ xX])\] /gm,
              (_, mark: string) => mark === ' ' ? '☐ ' : '☑ ') || '空白便签'}</span>
          </button>
          <footer className="mt-3 flex items-center justify-between gap-2">
            <time className="mv-sticky-secondary text-caption tabular-nums" title={time.toLocaleString()}>
              {time.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })} {time.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
            </time>
            <Button size="xs" variant="plain" className="text-current" onClick={pick}>
              {note.deleted ? '恢复' : open ? '前置' : '打开'}
            </Button>
          </footer>
        </article>
      })}
    </div>
    <PortalMenu open={!!active} point={menu} onClose={() => setMenu(null)} widthClass="w-48">
      {active && (active.deleted ? <MenuItem label="恢复到归档" onSelect={() => void act({ type: 'recover', id: active.id })} /> : <>
        <MenuItem label="在桌面打开" onSelect={() => void act({ type: 'open', id: active.id })} />
        <MenuItem label={active.pinned ? '取消置顶' : '置顶'} onSelect={() => void act({ type: 'update', id: active.id, patch: { pinned: !active.pinned } })} />
        <MenuItem label="复制全部" disabled={!active.text} onSelect={() => void act({ type: 'copy', id: active.id })} />
        <MenuItem label="转为 MarkVault 笔记" disabled={!active.text.trim()} onSelect={() => void act({ type: 'note', id: active.id })} />
        <MenuSeparator />
        {!active.archived && <MenuItem icon={<Archive size={14} />} label="归档并关闭" onSelect={() => void act({ type: 'archive', id: active.id })} />}
        <MenuItem label="移入回收站" danger onSelect={() => void act({ type: 'delete', id: active.id })} />
      </>)}
    </PortalMenu>
  </WorkbenchLayout>
}
