import { useEffect, useRef, useState } from 'react'
import { File, Folder, Inbox, X } from 'lucide-react'
import { groupShelfItems, shelfSummary } from '@shared/fileShelf'
import type { ShelfAction, ShelfView } from '@shared/shelfWindow'
import type { WorkbenchToolProps } from '../workbench/WorkbenchLayout'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { Checkbox } from '../../ui/FormControls'

function bytes(size: number) {
  if (size < 1024) return size + ' B'
  if (size < 1048576) return (size / 1024).toFixed(1) + ' KB'
  return (size / 1048576).toFixed(1) + ' MB'
}
function dataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    if (file.size > 20 * 1024 * 1024) return reject(new Error('图片过大'))
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('图片读取失败'))
    reader.readAsDataURL(file)
  })
}
export default function ShelfWindow({ tool }: { tool?: WorkbenchToolProps }) {
  const [view, set] = useState<ShelfView>()
  const [picked, select] = useState<string[]>([])
  const [message, tell] = useState('')
  const [settings, prefs] = useState(false)
  const [dragging, drag] = useState(false)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const mountedRef = useRef(true)
  const reqSeqRef = useRef(0)
  const last = useRef('')
  const dock = !tool
  const all = view?.items ?? []
  const rows = picked.length ? all.filter((i) => picked.includes(i.id)) : all
  const ids = rows.map((i) => i.id)
  const summary = shelfSummary(rows)
  const p = view?.prefs
  const fail = (e: unknown) => tell(e instanceof Error ? e.message : '操作失败')
  async function act(a: ShelfAction, nested = false) {
    const isMutation = !nested && a.type !== 'state' && a.type !== 'expand' && a.type !== 'collapse'
    if (isMutation && busyRef.current) return
    const seq = ++reqSeqRef.current
    if (isMutation) {
      busyRef.current = true
      setBusy(true)
    }
    try {
      const next = await window.api.shelfAction(a)
      if (!mountedRef.current) return
      if (reqSeqRef.current === seq) {
        set(next)
      }
      if (a.type === 'remove' || a.type === 'clear') select([])
      if (a.type === 'copy') tell('已复制文件')
      else if (a.type !== 'state') tell('')
    } catch (err) {
      if (mountedRef.current) fail(err)
    } finally {
      if (isMutation) {
        busyRef.current = false
        if (mountedRef.current) setBusy(false)
      }
    }
  }
  useEffect(() => {
    mountedRef.current = true
    const off = window.api.onShelfChanged((s) => {
      reqSeqRef.current += 1
      set(s)
      select((ids) => ids.filter((id) => s.items.some((i) => i.id === id)))
    })
    const refresh = () => void act({ type: 'state' })
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      mountedRef.current = false
      reqSeqRef.current += 1
      off()
      window.removeEventListener('focus', refresh)
    }
  }, [])
  useEffect(() => {
    const h = tool?.handoff
    if (h?.kind !== 'universal-box-stash' || h.id === last.current) return
    last.current = h.id
    tool?.onConsumeHandoff?.(h.id)
    if (h.filePaths?.length) {
      const seq = ++reqSeqRef.current
      window.api
        .addShelfPaths(h.filePaths)
        .then((next) => {
          if (reqSeqRef.current === seq) set(next)
        })
        .catch(fail)
    } else if (h.dataUrl || h.text)
      void act({ type: 'stage', kind: h.dataUrl ? 'image' : 'text', value: h.dataUrl || h.text || '' })
  }, [tool?.handoff])
  async function drop(dt: DataTransfer) {
    drag(false)
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    tell('')
    try {
      const files = Array.from(dt.files)
      const refs = files.map((f) => window.api.getPathForFile(f))
      const text = dt.getData('text/plain') || dt.getData('text/uri-list')
      if (refs.some(Boolean)) {
        const seq = ++reqSeqRef.current
        const next = await window.api.addShelfPaths(refs.filter(Boolean))
        if (reqSeqRef.current === seq) set(next)
      }
      for (const [i, f] of files.entries())
        if (!refs[i] && f.type.startsWith('image/'))
          await act({ type: 'stage', kind: 'image', value: await dataUrl(f) }, true)
      if (!files.length && text) await act({ type: 'stage', kind: 'text', value: text }, true)
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }
  async function insert() {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      for (let i = 0; i < ids.length; i += 4) {
        const payload = await window.api.shelfAttachments(ids.slice(i, i + 4))
        const result = await window.api.insertPluginWithAttachments(payload)
        if (!result.ok) throw new Error(result.error || '无法插入附件')
      }
      tell('已插入笔记')
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }
  async function stash() {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      if (rows.some((i) => i.temporary)) throw new Error('请先将临时文件保存到本地，以免引用失效')
      const ok = await tool?.onOpenPluginWithHandoff?.('builtin.universal-box', {
        id: crypto.randomUUID(),
        sourcePluginId: tool.pluginId,
        kind: 'universal-box-stash',
        itemKind: 'file',
        filePaths: rows.map((r) => r.path),
        createdAt: Date.now()
      })
      if (!ok) throw new Error('请先安装并开启万能收纳盒')
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }
  const groups = p?.grouped ? [...groupShelfItems(all).values()] : [all]
  return (
    <main
      className="h-full flex flex-col text-primary bg-window text-footnote"
      onMouseEnter={() => {
        if (dock && view?.compact) void act({ type: 'expand' })
      }}
      onMouseLeave={() => {
        if (dock && p?.autoCollapse && !dragging) void act({ type: 'collapse' })
      }}
      onDragOver={(e) => {
        e.preventDefault()
        drag(true)
        if (dock && view?.compact) void act({ type: 'expand' })
      }}
      onDrop={(e) => {
        e.preventDefault()
        void drop(e.dataTransfer).catch(fail)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) drag(false)
      }}
    >
      {dock && view?.compact ? (
        <div className="flex flex-col h-full bg-accent-soft items-center justify-center gap-3">
          <Inbox size={16} />
          {all.length}
        </div>
      ) : (
        <>
          <div className="flex items-center px-3 py-2 gap-1.5 border-b border-hairline bg-chrome">
            {dock ? (
              <span className="flex-1 font-semibold" style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}>
                中转托盘
              </span>
            ) : (
              <Button size="sm" onClick={() => act({ type: 'dock' })}>贴边悬浮</Button>
            )}
            <Button size="sm" variant="plain" onClick={() => prefs(!settings)}>
              选项
            </Button>
            {view?.undoUntil && (
              <Button size="sm" variant="plain" disabled={busy} onClick={() => act({ type: 'undo' })}>
                撤销
              </Button>
            )}
            <Button
              size="sm"
              className="ml-auto"
              variant="plain"
              disabled={busy || !all.length}
              onClick={() => act({ type: 'clear' })}
            >
              清空
            </Button>
            {dock && (
              <IconButton size="xs" label="退出悬浮" onClick={() => act({ type: 'undock' })}>
                <X className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
            )}
          </div>
          {p && settings && (
            <div className="grid grid-cols-2 gap-2.5 px-3 py-2.5 bg-sidebar border-b border-hairline">
              {(['left', 'autoCollapse', 'autoRemove', 'grouped'] as const).map((key, i) => (
                <label className="flex items-center gap-1.5 cursor-pointer select-none text-caption text-secondary" key={key}>
                  <Checkbox
                    checked={p[key]}
                    onChange={(e) => act({ type: 'prefs', patch: { [key]: e.target.checked } })}
                  />
                  {['停靠左侧', '移出折叠', '拖出后移除', '按批次分组'][i]}
                </label>
              ))}
            </div>
          )}
          <section
            data-guide-target="shelf-list"
            className={'overflow-y-auto mv-thin-scroll p-2.5 flex-1 min-h-0 ' + (dragging ? 'bg-accent-soft' : 'bg-window')}
          >
            {!all.length && (
              <div className="h-full flex flex-col justify-center items-center gap-2.5 text-secondary">
                <Inbox size={28} strokeWidth={1.75} className="text-accent" />
                <span>拖入文件、文件夹或文字</span>
                <p className="text-caption text-tertiary">原文件保留在原位</p>
              </div>
            )}
            {groups.map((g, j) => (
              <div key={g[0]?.id ?? j}>
                {p?.grouped && (
                  <Button size="xs" variant="plain" onClick={() => select(g.map((r) => r.id))}>
                    第 {groups.length - j} 组 · {g.length} 项
                  </Button>
                )}
                {g.map((i) => (
                  <div
                    key={i.id}
                    draggable={i.exists}
                    onDragStart={(e) => {
                      e.preventDefault()
                      window.api.startFileShelfDrag(picked.includes(i.id) ? ids : [i.id])
                    }}
                    className="mb-1.5 rounded-lg border border-separator bg-elevated p-2 flex gap-2.5 items-center cursor-grab"
                  >
                    <Checkbox
                      checked={picked.includes(i.id)}
                      aria-label={'选择 ' + i.name}
                      onChange={(e) =>
                        select(e.target.checked ? [...picked, i.id] : picked.filter((id) => id !== i.id))
                      }
                    />
                    {i.icon ? (
                      <img width={26} height={26} src={i.icon} alt="" draggable={false} />
                    ) : i.isDirectory ? (
                      <Folder size={18} strokeWidth={1.75} className="text-secondary shrink-0" />
                    ) : (
                      <File size={18} strokeWidth={1.75} className="text-secondary shrink-0" />
                    )}
                    <div className="flex-1 min-w-0">
                      <p className={'truncate font-medium ' + (!i.exists ? 'text-danger' : '')}>
                        {!i.exists ? '已失效 · ' : ''}
                        {i.temporary ? '暂存 · '+new Date(i.createdAt).toLocaleTimeString()+i.name.slice(i.name.lastIndexOf('.')) : i.name}
                      </p>
                      <p className="truncate text-caption text-tertiary" title={i.parentDir}>
                        {i.isDirectory ? '文件夹' : bytes(i.size)} · {i.temporary ? '临时文件' : i.parentDir}
                      </p>
                    </div>
                    <IconButton size="xs" label="移除此项" disabled={busy} onClick={() => act({ type: 'remove', ids: [i.id] })}>
                      <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </IconButton>
                  </div>
                ))}
              </div>
            ))}
          </section>
          <footer data-guide-target="shelf-actions" className="p-3 border-t border-hairline bg-chrome space-y-2">
            <div className="flex gap-1.5 items-center text-caption text-tertiary">
              <Button size="xs" variant="plain" onClick={() => select(picked.length ? [] : all.map((i) => i.id))}>
                {picked.length ? '取消选择' : '全选'}
              </Button>
              <span className="truncate tabular-nums">
                {message ||
                  [rows.length + ' 项', bytes(summary.bytes), summary.missing ? summary.missing + ' 项失效' : '']
                    .filter(Boolean)
                    .join(' · ')}
              </span>
            </div>
            <div className="flex gap-1.5 flex-wrap">
              <Button size="sm" disabled={busy || !ids.length} variant="primary" onClick={() => act({ type: 'copy', ids })}>
                复制文件
              </Button>
              <Button size="sm" disabled={busy || !ids.length} onClick={() => act({ type: 'zip', ids })}>
                打包 ZIP
              </Button>
              <Button size="sm" disabled={busy || !ids.length} onClick={() => act({ type: 'save-zip', ids })}>
                另存 ZIP
              </Button>
              {!dock && (
                <>
                  <Button size="sm" disabled={busy || !ids.length} onClick={() => stash().catch(fail)}>
                    入盒
                  </Button>
                  <Button size="sm" disabled={busy || !ids.length || !tool?.hasActiveNote} onClick={() => insert().catch(fail)}>
                    插入笔记
                  </Button>
                </>
              )}
            </div>
          </footer>
        </>
      )}
    </main>
  )
}
