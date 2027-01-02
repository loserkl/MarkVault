import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Archive, ChevronDown, ChevronUp, Ellipsis, Pin, X } from 'lucide-react'
import { stickyThemes, toggleTask, type StickyAction, type StickyNote, type StickyState } from '@shared/stickyNotes'
import { IconButton } from '../../ui/IconButton'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/FormControls'
import { MenuItem, MenuSeparator, Popover } from '../../ui/Menu'
import '../../styles/sticky-notes.css'

const id = new URLSearchParams(window.location.hash.split('?')[1]).get('id') ?? ''
const names = ['经典黄', '薄荷绿', '天空蓝', '樱花粉', '淡紫', '极简白']
const task = /^- \[([ xX])\] /
const message = (e: unknown) => e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : '操作失败'

function Checklist({ text, change }: { text: string; change: (text: string) => void }) {
  const lines = text.split('\n')
  const container = useRef<HTMLDivElement>(null)
  const nextFocus = useRef<{ line: number; caret: number } | null>(null)
  useLayoutEffect(() => {
    const target = nextFocus.current
    nextFocus.current = null
    if (!target) return
    const line = container.current?.querySelectorAll('textarea')[target.line]
    line?.focus()
    line?.setSelectionRange(target.caret, target.caret)
  }, [text])
  return <div ref={container} className="mv-thin-scroll flex-1 overflow-y-auto px-3 py-2">
    {lines.map((line, i) => {
      const prefix = line.match(task)?.[0] ?? ''
      const value = line.slice(prefix.length)
      const done = prefix.toLowerCase() === '- [x] '
      return <div key={i} className="flex items-start gap-2 py-0.5">
        <Checkbox className="mt-1 shrink-0" aria-label={'完成第 ' + (i + 1) + ' 项'} checked={done}
          onChange={() => change(toggleTask(text, i))} />
        <textarea rows={1} spellCheck={false} aria-label={'第 ' + (i + 1) + ' 项'} autoFocus={i === 0}
          className={'mv-sticky-line' + (done ? ' line-through opacity-60' : '')}
          placeholder={i === 0 ? '输入待办，回车继续' : '待办事项'} value={value}
          onChange={e => {
            const copy = [...lines]
            copy[i] = (prefix || '- [ ] ') + e.target.value
            change(copy.join('\n'))
          }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            const { selectionStart: start, selectionEnd: end } = e.currentTarget
            const copy = [...lines]
            if (e.key === 'Enter') {
              e.preventDefault()
              copy.splice(i, 1, (prefix || '- [ ] ') + value.slice(0, start), '- [ ] ' + value.slice(end))
              nextFocus.current = { line: i + 1, caret: 0 }
            } else if (e.key === 'Backspace' && i > 0 && start === 0 && end === 0) {
              e.preventDefault()
              nextFocus.current = { line: i - 1, caret: lines[i - 1].replace(task, '').length }
              copy.splice(i - 1, 2, lines[i - 1] + value)
            } else return
            change(copy.join('\n'))
          }} />
      </div>
    })}
  </div>
}

export default function StickyNoteWindow() {
  const [note, setNote] = useState<StickyNote>()
  const [menu, setMenu] = useState<'theme' | 'more' | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [actionBusy, setActionBusy] = useState(false)
  const actionBusyRef = useRef(false)
  const more = useRef<HTMLButtonElement>(null)
  const color = useRef<HTMLButtonElement>(null)
  const pending = useRef(0)
  const version = useRef(0)
  const receive = (state: StickyState) => {
    const current = state.notes.find(n => n.id === id)
    if (current && !pending.current) setNote(prev => prev && prev.updatedAt > current.updatedAt ? prev : current)
  }
  useEffect(() => {
    let live = true
    let changed = false
    const off = window.api.onStickyChanged(state => { changed = true; receive(state) })
    void window.api.stickyState().then(state => {
      if (live && !changed) receive(state)
    }).catch(err => { if (live) setError(message(err)) })
    return () => { live = false; off() }
  }, [])

  // Send each edit immediately. The main process owns disk coalescing and flushes on close.
  // Never replace local input with the response to an earlier keystroke.
  async function run(action: StickyAction) {
    const isBlockingAction =
      action.type === 'note' || action.type === 'archive' || action.type === 'delete'
    if (isBlockingAction) {
      if (actionBusyRef.current) return
      actionBusyRef.current = true
      setActionBusy(true)
    }
    const seq = ++version.current
    pending.current++
    setNotice('')
    try {
      const state = await window.api.stickyAction(action)
      if (seq === version.current) {
        const latest = state.notes.find(n => n.id === id)
        if (latest) setNote(latest)
        setError('')
        if (action.type === 'copy') setNotice('已复制')
        if (action.type === 'note') setNotice('已转为笔记')
      }
    } catch (err) {
      if (seq === version.current) setError(message(err))
    } finally {
      pending.current--
      if (isBlockingAction) {
        actionBusyRef.current = false
        setActionBusy(false)
      }
    }
  }
  if (!note) return error ? <p role="alert" className="p-3 text-footnote text-danger">{error}</p> : null
  const update = (patch: Partial<StickyNote>) => {
    setNote(current => current && { ...current, ...patch })
    void run({ type: 'update', id, patch })
  }
  const change = (text: string) => {
    if (text.length > 250_000) return setError('便签最多可存 25 万字，请分张保存')
    update({ text })
  }
  const collapse = () => { setMenu(null); update({ collapsed: !note.collapsed }) }
  const nextOpacity = note.opacity === 1 ? 0.88 : note.opacity === 0.88 ? 0.75 : 1
  const title = note.text.split('\n', 1)[0].replace(task, '') || '空白便签'

  return <main data-sticky-theme={note.theme} className="mv-sticky-paper mv-sticky-window">
    <header className="mv-sticky-titlebar" onDoubleClick={e => {
      if (!(e.target as HTMLElement).closest('button')) collapse()
    }}>
      <IconButton size="xs" nativeTooltip label={'纸张颜色 · ' + names[stickyThemes.indexOf(note.theme)]} ref={color}
        onClick={() => note.collapsed ? update({ theme: stickyThemes[(stickyThemes.indexOf(note.theme) + 1) % stickyThemes.length] }) :
          setMenu(menu === 'theme' ? null : 'theme')}>
        <span className="mv-sticky-dot" />
      </IconButton>
      <span className="min-w-0 flex-1" />
      <span data-sticky-title title="双击折叠或展开" className="max-w-[40%] truncate px-1 text-caption font-medium">
        {note.collapsed ? title : '便签'}
      </span>
      <span className="min-w-0 flex-1" />
      <IconButton size="xs" nativeTooltip label={note.pinned ? '取消置顶' : '置顶'} active={note.pinned}
        onClick={() => update({ pinned: !note.pinned })}><Pin size={13} strokeWidth={1.75} className={note.pinned ? 'fill-current' : ''} /></IconButton>
      <IconButton size="xs" className="w-9 text-micro tabular-nums" nativeTooltip label="切换透明度"
        onClick={() => update({ opacity: nextOpacity })}>{Math.round(note.opacity * 100)}%</IconButton>
      <IconButton size="xs" nativeTooltip label={note.collapsed ? '展开' : '折叠'} onClick={collapse}>
        {note.collapsed ? <ChevronDown size={14} strokeWidth={1.75} /> : <ChevronUp size={14} strokeWidth={1.75} />}
      </IconButton>
      {!note.collapsed && <IconButton size="xs" nativeTooltip label="更多操作" ref={more}
        onClick={() => setMenu(menu === 'more' ? null : 'more')}><Ellipsis size={15} strokeWidth={1.75} /></IconButton>}
      <IconButton size="xs" nativeTooltip label="归档并关闭" disabled={actionBusy} onClick={() => void run({ type: 'archive', id })}><X size={14} strokeWidth={1.75} /></IconButton>
    </header>
    {!note.collapsed && <>
      {(error || notice) && <div role="status" className={`flex items-center gap-1.5 border-b border-separator px-2.5 py-1 text-caption ${error ? 'bg-danger-soft text-danger' : 'bg-subtle text-secondary'}`}>
        <span className="flex-1 break-words">{error || notice}</span>
        <IconButton size="xs" nativeTooltip label="关闭提示" onClick={() => { setError(''); setNotice('') }}><X size={12} strokeWidth={1.75} /></IconButton>
      </div>}
      <div className="flex min-h-0 flex-1 flex-col" style={{ fontSize: note.fontSize }}>
        {note.checklist && note.text.split('\n', 1001).length <= 1000 ? <Checklist text={note.text} change={change} /> :
          <textarea aria-label="便签正文" placeholder="写点什么…" autoFocus spellCheck={false}
            className="mv-sticky-editor mv-thin-scroll" value={note.text} onChange={e => change(e.target.value)} />}
      </div>
      <Popover open={menu === 'theme'} label="便签颜色" anchorEl={color.current} onClose={() => setMenu(null)} widthClass="w-44">
        <div className="flex justify-around p-1">
          {stickyThemes.map((theme, i) => <IconButton key={theme} nativeTooltip label={names[i]} size="xs"
            onClick={() => { update({ theme }); setMenu(null) }}>
            <span data-sticky-theme={theme} className="mv-sticky-dot" data-current={note.theme === theme} />
          </IconButton>)}
        </div>
      </Popover>
      <Popover open={menu === 'more'} label="便签操作" anchorEl={more.current} align="right" onClose={() => setMenu(null)} widthClass="w-44">
        <MenuItem label={note.checklist ? '切换为文本' : '切换为清单'} onSelect={() => update({ checklist: !note.checklist })} />
        <div className="flex gap-1 p-1">
          {[13, 15, 18].map((fontSize, i) => <Button key={fontSize} size="xs" variant="plain" className="flex-1"
            pressed={note.fontSize === fontSize} onClick={() => update({ fontSize })}>{['小', '中', '大'][i]}</Button>)}
        </div>
        <MenuSeparator />
        <MenuItem label="复制全部" disabled={!note.text} onSelect={() => void run({ type: 'copy', id })} />
        <MenuItem label="转为 MarkVault 笔记" disabled={actionBusy || !note.text.trim()} onSelect={() => void run({ type: 'note', id })} />
        <MenuItem icon={<Archive size={13} strokeWidth={1.75} />} label="归档并关闭" disabled={actionBusy} onSelect={() => void run({ type: 'archive', id })} />
        <MenuItem danger label="移入回收站" disabled={actionBusy} onSelect={() => void run({ type: 'delete', id })} />
      </Popover>
    </>}
  </main>
}
