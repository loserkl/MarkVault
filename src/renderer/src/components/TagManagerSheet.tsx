import { useMemo, useState } from 'react'
import { Pencil, Search, Tag as TagIcon, Trash2 } from 'lucide-react'
import type { Tag } from '@shared/types'
import { Button, EmptyState, IconButton, Popover, Sheet, TagPill, useConfirm, useToast } from '../ui'
import { resolveTagColor, TAG_PALETTE } from '../utils/tagColor'

const colorNames = ['石板灰', '红色', '橙色', '琥珀', '绿色', '蓝绿', '蓝色', '紫色']

export function TagManagerSheet({ open, tags, onClose, onSelect, onRename, onDelete }: {
  open: boolean
  tags: Tag[]
  onClose: () => void
  onSelect: (id: string) => void
  onRename: (id: string, name: string, color?: string) => Promise<void>
  onDelete: (ids: string[]) => Promise<void>
}) {
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState('count')
  const [editing, setEditing] = useState<{ id: string; value: string } | null>(null)
  const [colorPopup, setColorPopup] = useState<{ id: string; anchor: HTMLButtonElement } | null>(null)
  const [pending, setPending] = useState(false)
  const [tagOverrides, setTagOverrides] = useState<Record<string, string>>({})
  const confirm = useConfirm()
  const toast = useToast()
  const shown = useMemo(() => tags.filter((tag) => tag.name.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => (sort === 'count' ? (b.noteCount ?? 0) - (a.noteCount ?? 0) : 0) || a.name.localeCompare(b.name, 'zh-CN')), [tags, query, sort])
  const unused = shown.filter((tag) => !tag.noteCount)
  const used = shown.filter((tag) => tag.noteCount)
  const pickedTag = tags.find((tag) => tag.id === colorPopup?.id)

  const rename = async (tag: Tag, value: string, color?: string) => {
    const name = value.trim()
    if (!name || pending) return
    if (tags.some((other) => other.id !== tag.id && other.name.toLowerCase() === name.toLowerCase())) {
      toast({ kind: 'warning', message: '已存在同名标签' })
      return
    }
    setPending(true)
    if (color) setTagOverrides((prev) => ({ ...prev, [tag.id]: color }))
    try {
      await onRename(tag.id, name, color)
      setEditing(null)
    } catch (error) {
      toast({ kind: 'error', message: `更新标签失败：${error instanceof Error ? error.message : String(error)}，请重试` })
    } finally {
      setPending(false)
      if (color) setTagOverrides((prev) => {
        const next = { ...prev }
        delete next[tag.id]
        return next
      })
    }
  }

  const remove = async (items: Tag[]) => {
    if (pending || !await confirm({
      title: items.length > 1 ? `删除 ${items.length} 个未使用的标签？` : '删除此标签？',
      message: '删除标签不会删除笔记。',
      confirmText: '删除标签',
      destructive: true
    })) return
    setPending(true)
    try {
      await onDelete(items.map((tag) => tag.id))
    } catch (error) {
      toast({ kind: 'error', message: `删除标签失败：${error instanceof Error ? error.message : String(error)}，请刷新后重试` })
    } finally {
      setPending(false)
    }
  }

  const row = (tag: Tag) => (
    <div key={tag.id} className="flex items-center gap-1 rounded-lg py-1 hover:bg-subtle">
      {editing?.id === tag.id ? (
        <form className="min-w-0 flex-1" onSubmit={(event) => { event.preventDefault(); void rename(tag, editing.value) }}>
          <input autoFocus aria-label={`重命名 ${tag.name}`} className="mv-pref-input w-full" value={editing.value} disabled={pending}
            onChange={(event) => setEditing({ id: tag.id, value: event.target.value })}
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return
              event.preventDefault()
              setEditing(null)
            }} />
        </form>
      ) : (
        <button type="button" className="mv-keyboard-focus flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left" onClick={() => onSelect(tag.id)}>
          <TagPill tag={{ ...tag, color: tagOverrides[tag.id] ?? tag.color }} />
          <span className="shrink-0 text-caption text-tertiary">{tag.noteCount ?? 0} 篇</span>
        </button>
      )}
      <IconButton label={`更改 ${tag.name} 的颜色`} disabled={pending} onClick={(event) => setColorPopup({ id: tag.id, anchor: event.currentTarget })}>
        <span className="mv-tag-dot" style={{ background: resolveTagColor({ ...tag, color: tagOverrides[tag.id] ?? tag.color }) }} />
      </IconButton>
      <IconButton label={`重命名标签 ${tag.name}`} disabled={pending} onClick={() => setEditing({ id: tag.id, value: tag.name })}><Pencil size={14} /></IconButton>
      <IconButton label={`删除标签 ${tag.name}`} danger disabled={pending} onClick={() => void remove([tag])}><Trash2 size={14} /></IconButton>
    </div>
  )

  return (
    <Sheet open={open} side="right" title="标签管理" widthClass="max-w-[420px]" heightClass="h-full" onClose={onClose}>
      <div className="flex items-center gap-2 border-b border-separator p-3">
        <label className="flex min-w-0 flex-1 items-center gap-2 rounded-lg bg-subtle px-2 py-1.5 text-tertiary">
          <Search size={14} /><input className="min-w-0 flex-1 bg-transparent text-body text-primary outline-none" aria-label="搜索标签" placeholder="搜索标签" value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
        <select className="rounded-lg bg-subtle p-1.5 text-footnote" aria-label="标签排序" value={sort} onChange={(event) => setSort(event.target.value)}>
          <option value="count">使用次数</option><option value="name">标签名称</option>
        </select>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {used.map(row)}
        {!!unused.length && (
          <>
            <div className="my-2 flex items-center justify-between border-t border-separator pt-2 text-caption text-tertiary">
              <span>未使用的标签（{unused.length}）</span>
              <Button size="sm" variant="plain" disabled={pending} onClick={() => void remove(unused)}>全部删除</Button>
            </div>
            {unused.map(row)}
          </>
        )}
        {!shown.length && <EmptyState icon={<TagIcon size={32} />} title={query ? '没有匹配的标签' : '还没有标签'} />}
      </div>
      <Popover label="标签颜色" open={open && !!pickedTag} anchorEl={colorPopup?.anchor} align="right" widthClass="w-40" onClose={() => setColorPopup(null)}>
        <div className="grid grid-cols-4 gap-1 p-1">
          {Object.values(TAG_PALETTE).map((color, index) => (
            <IconButton key={color} label={colorNames[index]} aria-pressed={pickedTag && resolveTagColor(pickedTag) === color}
              onClick={() => {
                setColorPopup(null)
                if (pickedTag) void rename(pickedTag, pickedTag.name, color)
              }}>
              <span className="h-4 w-4 rounded-full" style={{ background: color }} />
            </IconButton>
          ))}
        </div>
      </Popover>
    </Sheet>
  )
}
