// 改色先在列表预览，保存失败时撤销临时颜色。
import { useMemo, useState } from 'react'
import { Check, Palette, Pencil, Tag as TagIcon, Trash2, X } from 'lucide-react'
import type { Tag } from '@shared/types'
import { PAGE_GUIDES } from '../data/pageGuides'
import {
  Button,
  EmptyState,
  IconButton,
  Popover,
  SearchField,
  Select,
  Sheet,
  TagPill,
  TextField,
  useToast
} from '../ui'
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
  const toast = useToast()

  const totalUsedCount = useMemo(() => tags.filter((tag) => (tag.noteCount ?? 0) > 0).length, [tags])
  const allUnused = useMemo(() => tags.filter((tag) => !tag.noteCount), [tags])
  const shown = useMemo(
    () =>
      tags
        .filter((tag) => tag.name.toLowerCase().includes(query.trim().toLowerCase()))
        .sort(
          (a, b) =>
            (sort === 'count' ? (b.noteCount ?? 0) - (a.noteCount ?? 0) : 0) ||
            a.name.localeCompare(b.name, 'zh-CN')
        ),
    [tags, query, sort]
  )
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
      if (color) {
        setTagOverrides((prev) => {
          const next = { ...prev }
          delete next[tag.id]
          return next
        })
      }
    }
  }

  const remove = async (items: Tag[]) => {
    if (pending || items.length === 0) return
    setPending(true)
    try {
      await onDelete(items.map((tag) => tag.id))
    } catch (error) {
      toast({ kind: 'error', message: `删除标签失败：${error instanceof Error ? error.message : String(error)}，请刷新后重试` })
    } finally {
      setPending(false)
    }
  }

  const renderRow = (tag: Tag) => {
    const isEditing = editing?.id === tag.id
    const count = tag.noteCount ?? 0
    return (
      <div
        key={tag.id}
        data-guide-target="tag-row"
        className="group flex items-center gap-2.5 px-3.5 py-2.5 transition-colors hover:bg-subtle"
      >
        {isEditing ? (
          <form
            className="flex min-w-0 flex-1 items-center gap-1.5"
            onSubmit={(event) => {
              event.preventDefault()
              void rename(tag, editing.value)
            }}
          >
            <div className="min-w-0 flex-1">
              <TextField
                autoFocus
                controlSize="sm"
                aria-label={`重命名 ${tag.name}`}
                value={editing.value}
                disabled={pending}
                onChange={(event) => setEditing({ id: tag.id, value: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key !== 'Escape') return
                  event.preventDefault()
                  event.stopPropagation()
                  setEditing(null)
                }}
              />
            </div>
            <IconButton size="xs" type="submit" label="保存标签名" disabled={pending || !editing.value.trim()}>
              <Check className="h-3.5 w-3.5 text-accent" strokeWidth={2} />
            </IconButton>
            <IconButton size="xs" type="button" label="取消重命名" onClick={() => setEditing(null)}>
              <X className="h-3.5 w-3.5" strokeWidth={2} />
            </IconButton>
          </form>
        ) : (
          <>
            <button
              data-composite-row
              type="button"
              className="mv-keyboard-focus flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg py-0.5 text-left"
              onClick={() => onSelect(tag.id)}
            >
              <TagPill tag={{ ...tag, color: tagOverrides[tag.id] ?? tag.color }} />
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-caption font-medium tabular-nums ${
                  count > 0 ? 'bg-subtle text-secondary' : 'text-tertiary'
                }`}
              >
                {count} 篇
              </span>
            </button>
            <div className="flex shrink-0 items-center gap-0.5 opacity-60 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
              <IconButton
                size="xs"
                label={`更改 ${tag.name} 的颜色`}
                disabled={pending}
                onClick={(event) => setColorPopup({ id: tag.id, anchor: event.currentTarget })}
              >
                <Palette className="h-3.5 w-3.5" strokeWidth={1.75} />
              </IconButton>
              <IconButton
                size="xs"
                label={`重命名标签 ${tag.name}`}
                disabled={pending}
                onClick={() => setEditing({ id: tag.id, value: tag.name })}
              >
                <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
              </IconButton>
              <IconButton
                size="xs"
                label={`删除标签 ${tag.name}`}
                danger
                disabled={pending}
                onClick={() => void remove([tag])}
              >
                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              </IconButton>
            </div>
          </>
        )}
      </div>
    )
  }

  return (
    <Sheet
      open={open}
      side="right"
      title="标签管理"
      subtitle={tags.length > 0 ? `共 ${tags.length} 个标签 · 点击可快速筛选笔记` : '统一管理笔记标签与配色'}
      icon={<TagIcon className="h-4 w-4" strokeWidth={1.75} />}
      pageGuide={PAGE_GUIDES.tags}
      size="md"
      heightClass="h-full"
      onClose={onClose}
    >
      {tags.length > 0 && (
        <div className="grid grid-cols-3 divide-x divide-hairline border-b border-hairline bg-chrome/60 shrink-0">
          <div className="px-4 py-2.5">
            <div className="text-caption text-tertiary">全部标签</div>
            <div className="mt-0.5 text-callout font-semibold text-primary tabular-nums">{tags.length}</div>
          </div>
          <div className="px-4 py-2.5">
            <div className="text-caption text-tertiary">使用中</div>
            <div className="mt-0.5 text-callout font-semibold text-accent tabular-nums">{totalUsedCount}</div>
          </div>
          <div className="px-4 py-2.5 flex items-center justify-between gap-2">
            <div>
              <div className="text-caption text-tertiary">未使用</div>
              <div className="mt-0.5 text-callout font-semibold text-secondary tabular-nums">{allUnused.length}</div>
            </div>
            {allUnused.length > 0 && (
              <Button size="xs" variant="plain" disabled={pending} onClick={() => void remove(allUnused)}>
                清理
              </Button>
            )}
          </div>
        </div>
      )}

      <div className="flex items-center gap-2.5 border-b border-hairline bg-window px-4 py-3 shrink-0">
        <SearchField
          controlSize="sm"
          className="flex-1"
          aria-label="搜索标签"
          placeholder="搜索标签名称…"
          value={query}
          onValueChange={setQuery}
        />
        <Select
          controlSize="sm"
          className="w-[116px] shrink-0"
          ariaLabel="标签排序"
          value={sort}
          onChange={(event) => setSort(event.target.value)}
        >
          <option value="count">使用次数</option>
          <option value="name">标签名称</option>
        </Select>
      </div>

      <div
        data-guide-target="tags-list"
        className="min-h-0 flex-1 overflow-y-auto mv-thin-scroll bg-window px-4 py-4 space-y-5"
      >
        {used.length > 0 && (
          <section className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <span className="text-caption font-semibold text-secondary">
                使用中 · {used.length}
              </span>
              <span className="text-caption text-tertiary">点击筛选 · 右侧调色或编辑</span>
            </div>
            <div className="overflow-hidden rounded-xl border border-separator bg-elevated divide-y divide-hairline shadow-xs">
              {used.map(renderRow)}
            </div>
          </section>
        )}

        {unused.length > 0 && (
          <section className="space-y-2">
            <div data-guide-target="unused-tags" className="flex items-center justify-between px-1">
              <span className="text-caption font-semibold text-secondary">
                未使用的标签 · {unused.length}
              </span>
              <Button size="xs" variant="plain" disabled={pending} onClick={() => void remove(unused)}>
                全部删除
              </Button>
            </div>
            <div className="overflow-hidden rounded-xl border border-separator bg-chrome/40 divide-y divide-hairline">
              {unused.map(renderRow)}
            </div>
          </section>
        )}

        {!shown.length && (
          <EmptyState
            icon={<TagIcon className="h-8 w-8" strokeWidth={1.75} />}
            title={query ? '没有匹配的标签' : '还没有标签'}
            description={query ? '尝试更换关键词，或清空搜索条件' : '在任意笔记标题下方添加标签，即可在此统一整理和配色'}
          />
        )}
      </div>

      <Popover
        label="标签颜色"
        open={open && !!pickedTag}
        anchorEl={colorPopup?.anchor}
        align="right"
        widthClass="w-64"
        onClose={() => setColorPopup(null)}
      >
        <div className="px-3 pt-2.5 pb-1.5 text-caption font-medium text-tertiary">
          选择标签颜色
        </div>
        <div className="grid grid-cols-4 gap-1 px-2 pb-2.5">
          {Object.values(TAG_PALETTE).map((color, index) => {
            const selected = Boolean(pickedTag && resolveTagColor(pickedTag) === color)
            return (
              <button
                key={color}
                type="button"
                data-composite-row
                aria-label={colorNames[index]}
                aria-pressed={selected}
                onClick={() => {
                  setColorPopup(null)
                  if (pickedTag) void rename(pickedTag, pickedTag.name, color)
                }}
                className={`mv-keyboard-focus flex flex-col items-center gap-1.5 rounded-lg px-1 py-2 transition-colors ${
                  selected ? 'bg-accent-soft/70 text-primary font-medium' : 'text-secondary hover:bg-subtle'
                }`}
              >
                <span
                  className="flex h-5 w-5 items-center justify-center rounded-full border border-separator-strong"
                  style={{ background: color }}
                >
                  {selected && <Check className="h-3 w-3 text-on-accent" strokeWidth={2} />}
                </span>
                <span className="text-caption leading-none whitespace-nowrap">{colorNames[index]}</span>
              </button>
            )
          })}
        </div>
      </Popover>
    </Sheet>
  )
}
