import { useEffect, useMemo, useRef, useState } from 'react'
import { Ellipsis, LayoutGrid, List, Package, Plus, Star } from 'lucide-react'
import {
  boxKinds,
  inferBoxKind,
  type BoxChange,
  type BoxInput,
  type BoxItem,
  type BoxKind,
  type BoxState
} from '@shared/universalBox'
import { Button, DropdownSelect, EmptyState, IconButton, MenuItem, Popover, SegmentedControl, TextArea, TextField } from '../../ui'
import { BoundedCache } from '../../utils/boundedCache'
import { registerMemoryCache } from '../../utils/cacheRegistry'
import { copyTextToClipboard } from '../../utils/clipboardWrite'
import { formatColorAll, parseColorInput } from '../../utils/workbenchExtras'
import { WorkbenchLayout, type WorkbenchToolProps, useInitialToolText } from './WorkbenchLayout'
import { useToolVisible } from './useToolVisible'

const labels = { text: '文本', url: '链接', image: '图片', file: '文件', code: '代码', color: '色卡' }
const blank: BoxState = { items: [], boxes: [], canUndo: false }
const match = (item: BoxItem, id: string) =>
  id === 'all' || (id === 'stars' ? item.starred : item.boxId === (id || null))
const external = (item: BoxItem) => item.kind === 'file' || item.kind === 'image'
function readImage(file: File) {
  return new Promise<string>((resolve, reject) => {
    if (file.size > 20 * 1024 * 1024) return reject(new Error('图片超过 20 MiB'))
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
}
function Colors({ value, copy }: { value: string; copy: (value: string) => void }) {
  const rgb = parseColorInput(value)
  if (!rgb) return <span>{value}</span>
  const colors = formatColorAll(rgb)
  return (
    <div className="flex flex-wrap gap-1 items-center">
      <div className="w-9 h-9 rounded-lg" style={{ backgroundColor: colors.hex }} />
      {(['hex', 'rgb', 'hsl'] as const).map((k) => (
        <Button
          key={k}
          size="xs"
          title={colors[k]}
          onClick={(e) => {
            e.stopPropagation()
            copy(colors[k])
          }}
        >
          {k.toUpperCase()}
        </Button>
      ))}
    </div>
  )
}
type Editor = { id?: string; title: string; value: string; tags: string; language: string; kind?: BoxKind }
const empty: Editor = { title: '', value: '', tags: '', language: '' }
export default function UniversalBoxTool(tool: WorkbenchToolProps) {
  const visible = useToolVisible()
  const [data, set] = useState(blank)
  const [folder, choose] = useState('all')
  const [group, rename] = useState<{ id?: string; name: string }>()
  const [query, search] = useState('')
  const [kind, filter] = useState('')
  const [grid, layout] = useState(true)
  const [selected, select] = useState<string[]>([])
  const [editor, edit] = useState<Editor>()
  const [menu, show] = useState<{ item: BoxItem; x: number; y: number }>()
  const [limit, more] = useState(100)
  const anchor = useRef('')
  const revision = useRef(0)
  const received = useRef('')
  const cache = useMemo(() => new BoundedCache<string, string>(3, 12 * 1024 * 1024), [])
  const target = folder === 'all' || folder === 'stars' ? null : folder || null
  const fail = (e: unknown) => tool.onToast(e instanceof Error ? e.message : '操作失败', 'error')
  useEffect(() => {
    if (!visible) return
    const refresh = () => {
      const seq = ++revision.current
      window.api
        .boxState()
        .then((d) => {
          if (seq === revision.current) set(d)
        })
        .catch(fail)
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      ++revision.current
      cache.clear()
      window.removeEventListener('focus', refresh)
    }
  }, [visible])
  useEffect(
    () =>
      registerMemoryCache({
        id: tool.pluginId,
        label: '收纳盒原图',
        getStats: () => ({ entries: cache.getStats().entries, approxBytes: cache.getStats().bytes }),
        trim: () => {
          cache.clear()
          if (!visible) set(blank)
        }
      }),
    [visible]
  )
  async function apply(change: BoxChange) {
    try {
      const seq = ++revision.current
      const next = await window.api.boxApply(change)
      if (seq === revision.current) set(next)
      if (['delete', 'undo'].includes(change.type)) cache.clear()
      select([])
      show(undefined)
      if (change.type === 'delete-box' || change.type === 'undo') choose('all')
      return true
    } catch (e) {
      fail(e)
      return false
    }
  }
  async function add(items: BoxInput[]) {
    if (!items.length) throw new Error('没有可收纳的内容')
    if (await apply({ type: 'add', items: items.map((r) => ({ ...r, boxId: target })) })) {
      if (folder === 'stars') choose('all')
      filter('')
      search('')
      edit(undefined)
      tool.onToast('已收纳 ' + items.length + ' 项', 'success')
    }
  }
  useInitialToolText(tool.initialText, (value) => edit({ ...empty, value }))
  useEffect(() => {
    const h = tool.handoff
    if (!visible || h?.kind !== 'universal-box-stash' || received.current === h.id) return
    received.current = h.id
    tool.onConsumeHandoff?.(h.id)
    const values = h.filePaths?.length ? h.filePaths : [h.dataUrl || h.text || ''].filter(Boolean)
    void add(
      values.map((value) => ({ value, title: h.title, kind: h.itemKind === 'text' ? undefined : h.itemKind }))
    ).catch(fail)
  }, [tool.handoff, visible])
  async function paste() {
    const item = await window.api.readWorkbenchClipboard()
    if (!item) throw new Error('剪贴板中没有可收纳的文字或图片')
    await add([{ value: item.value }])
  }
  async function drop(dt: DataTransfer) {
    const files = Array.from(dt.files)
    if (!files.length) return add([{ value: dt.getData('text/plain') || dt.getData('text/uri-list') }])
    const items: BoxInput[] = []
    for (const f of files) {
      const image = /^image\/(png|jpeg|webp)$/.test(f.type)
      items.push({
        value: image ? await readImage(f) : window.api.getPathForFile(f),
        kind: image ? 'image' : 'file',
        title: f.name
      })
    }
    await add(items)
  }
  async function getImage(i: BoxItem) {
    const hit = cache.get(i.id)
    if (hit) return hit
    const url = await window.api.boxImage(i.id)
    if (!document.hidden) cache.set(i.id, url, url.length * 2)
    return url
  }
  async function copy(i: BoxItem | string) {
    const ok =
      typeof i === 'string'
        ? await copyTextToClipboard(i)
        : i.kind === 'image'
          ? await window.api.writeWorkbenchImage(await getImage(i))
          : i.kind === 'file'
            ? await window.api.boxFileAction(i.id, 'copy')
            : await copyTextToClipboard(i.value)
    if (!ok) throw new Error('复制失败')
    tool.onToast('已复制', 'success')
  }
  async function insert(i: BoxItem) {
    if (i.kind === 'image') {
      const url = await getImage(i)
      const mimeType = url.slice(5, url.indexOf(';'))
      const result = await window.api.insertPluginWithAttachments({
        markdownTemplate: '\n![收纳图片]({{IMG}})\n',
        attachments: [
          {
            fileName: '收纳图片.' + mimeType.split('/')[1],
            placeholder: '{{IMG}}',
            dataBase64: url.split(',')[1],
            mimeType
          }
        ]
      })
      if (!result.ok) throw new Error(result.error || '插入失败')
    } else
      await tool.onInsertToNote(
        i.kind === 'code' ? '\n\x60\x60\x60' + (i.language || '') + '\n' + i.value + '\n\x60\x60\x60\n' : i.value
      )
  }
  async function send(i: BoxItem, to: string) {
    const base = { id: crypto.randomUUID(), sourcePluginId: tool.pluginId, createdAt: Date.now() }
    const sent = await tool.onOpenPluginWithHandoff?.(
      'builtin.' + to,
      to === 'ocr-tool'
        ? { ...base, kind: 'ocr-image-data', dataUrl: await getImage(i) }
        : to === 'screenshot-beautifier'
          ? { ...base, kind: 'image-beautify-transfer', dataUrl: await getImage(i) }
          : to === 'file-shelf'
            ? { ...base, kind: 'universal-box-stash', itemKind: 'file', filePaths: [i.value] }
            : { ...base, kind: 'text-card-transfer', title: i.title, text: i.value }
    )
    if (!sent) throw new Error('请先安装并开启目标插件')
  }
  const groups = [
    { id: 'all', name: '全部' },
    { id: 'stars', name: '星标' },
    { id: '', name: '未归类' },
    ...data.boxes
  ]
  const folders = groups.map(({ id, name }) => ({
    value: id,
    label: name + ' · ' + data.items.filter((i) => match(i, id)).length
  }))
  const rows = data.items.filter(
    (i) =>
      match(i, folder) &&
      (!kind || kind === i.kind) &&
      [i.title, ...i.tags, i.value, i.language].join(' ').toLowerCase().includes(query.toLowerCase())
  )
  const active = menu?.item
  const move = (ids: string[], boxId: string) => apply({ type: 'move', ids, boxId: boxId || null })
  const menuAction = (label: string, fn: () => unknown) => (
    <MenuItem
      label={label}
      onSelect={() => {
        show(undefined)
        void Promise.resolve().then(fn).catch(fail)
      }}
    />
  )
  const switchFolder = (id: string) => {
    choose(id)
    select([])
    more(100)
  }
  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="万能收纳盒"
      icon={<Package size={16} />}
      toolbar={
        <>
          <div className="min-[700px]:hidden">
            <DropdownSelect size="sm" className="w-32" value={folder} options={folders} onChange={switchFolder} />
          </div>
          <TextField
            type="search"
            className="flex-1 min-w-28"
            placeholder="搜索标题、内容或标签"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <DropdownSelect
            size="sm"
            className="w-28"
            ariaLabel="素材类型"
            value={kind}
            onChange={filter}
            options={[{ value: '', label: '全部类型' }, ...boxKinds.map((v) => ({ value: v, label: labels[v] }))]}
          />
          <SegmentedControl
            size="sm"
            label="视图模式"
            value={grid ? 'grid' : 'list'}
            options={[
              { value: 'grid', label: '', ariaLabel: '网格视图', icon: <LayoutGrid size={14} strokeWidth={1.75} /> },
              { value: 'list', label: '', ariaLabel: '列表视图', icon: <List size={14} strokeWidth={1.75} /> }
            ]}
            onChange={(v) => layout(v === 'grid')}
          />
          <Button size="sm" onClick={() => paste().catch(fail)}>粘贴入盒</Button>
          <Button size="sm" variant="primary" onClick={() => edit(empty)}>
            ＋ 新建素材
          </Button>
        </>
      }
      statusBar={rows.length + ' 项' + (selected.length ? ' · 已选 ' + selected.length : '')}
      actions={
        <>
          {selected.length > 0 && (
            <>
              <DropdownSelect
                size="sm"
                className="w-32"
                value="-"
                placeholder="移动到…"
                options={folders.slice(2)}
                onChange={(v) => move(selected, v)}
              />
              <Button variant="danger" onClick={() => apply({ type: 'delete', ids: selected })}>
                删除所选
              </Button>
            </>
          )}
          {data.canUndo && <Button size="sm" onClick={() => apply({ type: 'undo' })}>撤销</Button>}
          <Button
            size="sm"
            onClick={() =>
              window.api
                .boxImport()
                .then((d) => {
                  if (d) {
                    cache.clear()
                    set(d)
                  }
                })
                .catch(fail)
            }
          >
            导入
          </Button>
          <Button size="sm" onClick={() => window.api.boxExport().catch(fail)}>导出</Button>
        </>
      }
    >
      {group && (
        <div className="flex gap-2 p-3 items-center">
          <TextField
            autoFocus
            className="flex-1"
            value={group.name}
            maxLength={48}
            placeholder="盒子名称"
            onChange={(e) => rename({ ...group, name: e.target.value })}
          />
          <Button onClick={() => rename(undefined)}>取消</Button>
          <Button
            disabled={!group.name.trim()}
            onClick={async () => {
              if (
                await apply(
                  group.id
                    ? { type: 'rename-box', id: group.id, name: group.name }
                    : { type: 'create-box', name: group.name }
                )
              )
                rename(undefined)
            }}
          >
            确定
          </Button>
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <aside
          data-guide-target="box-folders"
          className="hidden min-[700px]:flex flex-col w-44 border-r border-separator p-3 gap-1.5 overflow-y-auto mv-thin-scroll"
        >
          <div className="flex items-center justify-between px-1.5 pb-1">
            <span className="text-caption font-medium text-tertiary">收纳分组</span>
            <IconButton size="xs" label="新建盒子" onClick={() => rename({ name: '' })}>
              <Plus size={14} strokeWidth={1.75} />
            </IconButton>
          </div>
          {folders.map(({ label, value }, idx) => (
            <div
              key={value}
              onDragOver={(e) => {
                if (idx >= 2) e.preventDefault()
              }}
              onDrop={(e) => {
                e.preventDefault()
                const id = e.dataTransfer.getData('application/x-mv-box')
                if (id && idx >= 2) void move(selected.includes(id) ? selected : [id], value)
              }}
            >
              <Button
                className="w-full justify-start truncate"
                pressed={folder === value}
                variant="plain"
                onClick={() => switchFolder(value)}
              >
                {label}
              </Button>
            </div>
          ))}
        </aside>
        <main
          data-guide-target="box-items"
          className="flex-1 min-w-0 overflow-y-auto p-4 bg-subtle"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            if (!e.dataTransfer.getData('application/x-mv-box')) void drop(e.dataTransfer).catch(fail)
          }}
        >
          {target && (
            <div className="flex gap-2 mb-3">
              <Button
                onClick={() => rename({ id: target, name: data.boxes.find((b) => b.id === target)?.name || '' })}
              >
                重命名
              </Button>
              <Button
                variant="plain"
                title="素材移回未归类"
                onClick={() => apply({ type: 'delete-box', id: target })}
              >
                删除盒子
              </Button>
            </div>
          )}
          {editor && (
            <form
              className="rounded-lg space-y-2 p-3 bg-elevated mb-3 border border-separator"
              onSubmit={(e) => {
                e.preventDefault()
                const tags = editor.tags.split(/[,，\s]+/).filter(Boolean)
                const values = { title: editor.title, tags, language: editor.language }
                if (editor.id)
                  void apply({
                    type: 'edit',
                    id: editor.id,
                    ...values,
                    value: ['file', 'image'].includes(editor.kind || '') ? undefined : editor.value
                  }).then((ok) => {
                    if (ok) edit(undefined)
                  })
                else void add([{ ...values, value: editor.value, kind: editor.kind }]).catch(fail)
              }}
            >
              <div className="flex gap-2">
                <TextField
                  className="flex-1"
                  placeholder="标题（可选）"
                  value={editor.title}
                  onChange={(e) => edit({ ...editor, title: e.target.value })}
                />
                {!editor.id && (
                  <DropdownSelect
                    className="w-36"
                    value={editor.kind || ''}
                    onChange={(v) => edit({ ...editor, kind: (v as BoxKind) || undefined })}
                    options={[
                      { value: '', label: '自动识别' },
                      ...boxKinds.filter((k) => k !== 'image').map((value) => ({ value, label: labels[value] }))
                    ]}
                  />
                )}
              </div>
              {!(editor.id && ['file', 'image'].includes(editor.kind || '')) && (
                <TextArea
                  autoFocus
                  required
                  rows={4}
                  value={editor.value}
                  placeholder="内容、网址、代码或色值"
                  onChange={(e) => edit({ ...editor, value: e.target.value })}
                />
              )}
              <div className="flex gap-2 items-center">
                <TextField
                  className="flex-1"
                  placeholder="标签，用逗号分隔"
                  value={editor.tags}
                  onChange={(e) => edit({ ...editor, tags: e.target.value })}
                />
                {(editor.kind || inferBoxKind(editor.value)) === 'code' && (
                  <TextField
                    className="w-28"
                    placeholder="语言"
                    value={editor.language}
                    onChange={(e) => edit({ ...editor, language: e.target.value })}
                  />
                )}
                <Button onClick={() => edit(undefined)}>取消</Button>
                <Button type="submit" variant="primary">
                  保存
                </Button>
              </div>
            </form>
          )}
          {!rows.length && !editor && (
            <EmptyState
              icon={<Package size={20} strokeWidth={1.75} />}
              title={query || kind ? '没有匹配的素材' : '将文字、链接、图片或文件拖到这里'}
              description={
                query || kind
                  ? '尝试清空搜索词或切换素材类型'
                  : '支持文本、网址、代码片段、色卡、图片与文件引用'
              }
              actions={
                query || kind ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      search('')
                      filter('')
                    }}
                  >
                    清空筛选
                  </Button>
                ) : (
                  <>
                    <Button size="sm" variant="primary" onClick={() => paste().catch(fail)}>
                      粘贴入盒
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => edit(empty)}>
                      新建素材
                    </Button>
                  </>
                )
              }
            />
          )}
          <div
            className="grid gap-3"
            style={{ gridTemplateColumns: grid ? 'repeat(auto-fill,minmax(245px,1fr))' : '1fr' }}
          >
            {rows.slice(0, limit).map((i, index) => (
              <article
                draggable
                key={i.id}
                className={
                  'rounded-xl border bg-elevated p-3 space-y-2 min-w-0 ' +
                  (selected.includes(i.id) ? 'border-accent' : 'border-separator')
                }
                onDragStart={(e) => e.dataTransfer.setData('application/x-mv-box', i.id)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  show({ item: i, x: e.clientX, y: e.clientY })
                }}
                onClick={(e) => {
                  const from = rows.findIndex((r) => r.id === anchor.current)
                  if (e.shiftKey && from >= 0)
                    select(rows.slice(Math.min(index, from), Math.max(index, from) + 1).map((r) => r.id))
                  else if (e.metaKey || e.ctrlKey)
                    select(selected.includes(i.id) ? selected.filter((id) => id !== i.id) : [...selected, i.id])
                  else select([i.id])
                  anchor.current = i.id
                }}
              >
                <div className="flex gap-2 items-center">
                  <span className="text-caption text-accent">{i.language || labels[i.kind]}</span>
                  <span className="truncate flex-1 font-semibold text-body">
                    {i.title || i.domain || i.value.slice(0, 32) || '图片'}
                  </span>
                  <IconButton
                    label="星标"
                    size="xs"
                    onClick={(e) => {
                      e.stopPropagation()
                      void apply({ type: 'star', id: i.id })
                    }}
                  >
                    <Star fill={i.starred ? 'currentColor' : 'none'} className={i.starred ? 'text-warning' : ''} />
                  </IconButton>
                </div>
                {i.kind === 'image' ? (
                  <img
                    className="w-full h-24 object-contain rounded-md"
                    draggable={false}
                    loading="lazy"
                    src={i.thumbnail}
                    alt={i.title}
                  />
                ) : i.kind === 'color' ? (
                  <Colors value={i.value} copy={(v) => void copy(v).catch(fail)} />
                ) : (
                  <p
                    className={
                      'whitespace-pre-wrap break-all text-footnote text-secondary ' +
                      (grid ? 'line-clamp-3 h-16 ' : 'truncate ') +
                      (i.kind === 'code' ? 'font-mono' : '')
                    }
                  >
                    {i.value.slice(0, 300)}
                  </p>
                )}
                <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                  <span className="text-caption truncate flex-1 text-tertiary">
                    {i.exists === false
                      ? '文件已失效'
                      : i.domain || i.tags.join(' · ') || (i.size ? Math.ceil(i.size / 1024) + ' KB' : '')}
                  </span>
                  {external(i) && (
                    <span
                      draggable
                      className="text-caption cursor-grab text-secondary"
                      onDragStart={(e) => {
                        e.stopPropagation()
                        e.preventDefault()
                        window.api.startBoxDrag(i.id)
                      }}
                    >
                      拖出
                    </span>
                  )}
                  <Button size="xs" onClick={() => copy(i).catch(fail)}>
                    复制
                  </Button>
                  <IconButton
                    label="更多操作"
                    size="xs"
                    onClick={(e) => show({ x: e.clientX, y: e.clientY, item: i })}
                  >
                    <Ellipsis />
                  </IconButton>
                </div>
              </article>
            ))}
          </div>
          {rows.length > limit && <Button onClick={() => more(limit + 100)}>加载更多</Button>}
        </main>
      </div>
      {menu && active && (
        <Popover open label="素材操作" point={menu} onClose={() => show(undefined)}>
          <DropdownSelect
            size="sm"
            placeholder="移动到…"
            options={folders.slice(2)}
            value="-"
            onChange={(v) => move(selected.includes(active.id) ? selected : [active.id], v)}
          />
          {menuAction('编辑标题与标签', () =>
            edit({ ...active, tags: active.tags.join(', '), language: active.language || '' })
          )}
          {tool.hasActiveNote && menuAction('插入笔记', () => insert(active))}
          {external(active) && menuAction('复制为文件', () => window.api.boxFileAction(active.id, 'copy'))}
          {active.kind === 'file' ? (
            <>
              {menuAction('打开文件', () => window.api.boxFileAction(active.id, 'open'))}
              {menuAction('显示所在位置', () => window.api.boxFileAction(active.id, 'reveal'))}
              {menuAction('送往文件中转站', () => send(active, 'file-shelf'))}
            </>
          ) : active.kind === 'image' ? (
            <>
              {menuAction('截图美化', () => send(active, 'screenshot-beautifier'))}
              {menuAction('识别文字', () => send(active, 'ocr-tool'))}
            </>
          ) : (
            menuAction('发往文字卡片', () => send(active, 'text-card'))
          )}
          {menuAction('删除', () => apply({ type: 'delete', ids: [active.id] }))}
        </Popover>
      )}
    </WorkbenchLayout>
  )
}
