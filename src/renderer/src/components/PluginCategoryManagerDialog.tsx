import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Check, FolderPlus, Pencil, Plus, Tag, Trash2, X } from 'lucide-react'
import type { InstalledPluginRecord, PluginCustomCategory } from '@shared/types'
import { Button, EmptyState, IconButton, SearchField, Sheet, TextField, useToast } from '../ui'
import { PluginIcon } from './PluginIcon'

interface PluginCategoryManagerDialogProps {
  open: boolean
  categories: readonly PluginCustomCategory[]
  plugins: readonly InstalledPluginRecord[]
  initialCategoryId?: string | null
  focusPluginId?: string | null
  onClose: () => void
  onSelectCategory?: (categoryId: string) => void
}

export const PluginCategoryManagerDialog: React.FC<PluginCategoryManagerDialogProps> = ({
  open,
  categories,
  plugins,
  initialCategoryId = null,
  focusPluginId = null,
  onClose,
  onSelectCategory
}) => {
  const toast = useToast()
  const [newName, setNewName] = useState('')
  const [busy, setBusy] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(initialCategoryId)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingName, setEditingName] = useState('')
  const [pluginSearch, setPluginSearch] = useState('')

  const categoriesRef = useRef(categories)
  categoriesRef.current = categories

  useEffect(() => {
    if (!open) return
    setEditingId(null)
    setPluginSearch('')
    const list = categoriesRef.current
    if (initialCategoryId && list.some((c) => c.id === initialCategoryId)) {
      setSelectedId(initialCategoryId)
    } else if (list.length > 0) {
      setSelectedId((prev) => (prev && list.some((c) => c.id === prev) ? prev : list[0].id))
    } else {
      setSelectedId(null)
    }
  }, [open, initialCategoryId])

  useEffect(() => {
    if (!open) return
    setSelectedId((prev) => {
      if (prev && categories.some((c) => c.id === prev)) return prev
      return categories[0]?.id ?? null
    })
  }, [open, categories])

  const selectedCategory = useMemo(
    () => categories.find((c) => c.id === selectedId) ?? null,
    [categories, selectedId]
  )

  const enabledPlugins = useMemo(() => {
    const q = pluginSearch.trim().toLowerCase()
    return plugins.filter((p) => {
      if (!p.enabled) return false
      if (!q) return true
      return (
        p.manifest.name.toLowerCase().includes(q) ||
        (p.manifest.shortName?.toLowerCase().includes(q) ?? false) ||
        p.manifest.description.toLowerCase().includes(q)
      )
    })
  }, [plugins, pluginSearch])

  const memberSet = useMemo(() => {
    const set = new Set<string>()
    if (!selectedCategory) return set
    for (const p of plugins) {
      if (p.customCategories?.includes(selectedCategory.id)) {
        set.add(p.manifest.id)
      }
    }
    return set
  }, [plugins, selectedCategory])

  const handleCreate = async () => {
    const name = newName.trim()
    if (!name || busy) return
    setBusy(true)
    try {
      const res = await window.api.createPluginCustomCategory(name)
      setNewName('')
      setSelectedId(res.category.id)
      if (focusPluginId) {
        const target = plugins.find((p) => p.manifest.id === focusPluginId)
        if (target) {
          const nextIds = [...new Set([...(target.customCategories ?? []), res.category.id])]
          await window.api.setPluginCustomCategories(focusPluginId, nextIds)
          toast({
            kind: 'success',
            message: `已创建分类「${res.category.name}」并加入「${target.manifest.shortName || target.manifest.name}」`
          })
          return
        }
      }
      toast({ kind: 'success', message: `已创建分类「${res.category.name}」` })
    } catch (err) {
      toast({
        kind: 'error',
        message: err instanceof Error ? err.message : '创建分类失败'
      })
    } finally {
      setBusy(false)
    }
  }

  const handleRename = async (id: string) => {
    const name = editingName.trim()
    if (!name || busy) return
    setBusy(true)
    try {
      await window.api.renamePluginCustomCategory(id, name)
      setEditingId(null)
      toast({ kind: 'success', message: `分类已重命名为「${name}」` })
    } catch (err) {
      toast({
        kind: 'error',
        message: err instanceof Error ? err.message : '重命名分类失败'
      })
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async (cat: PluginCustomCategory) => {
    if (busy) return
    setBusy(true)
    try {
      await window.api.deletePluginCustomCategory(cat.id)
      if (selectedId === cat.id) {
        const remaining = categories.filter((c) => c.id !== cat.id)
        setSelectedId(remaining[0]?.id ?? null)
      }
      toast({ kind: 'info', message: `已删除分类「${cat.name}」（工具本身不受影响）` })
    } catch (err) {
      toast({
        kind: 'error',
        message: err instanceof Error ? err.message : '删除分类失败'
      })
    } finally {
      setBusy(false)
    }
  }

  const handleToggleMember = async (pluginId: string) => {
    if (!selectedCategory || busy) return
    const next = new Set(memberSet)
    if (next.has(pluginId)) next.delete(pluginId)
    else next.add(pluginId)
    setBusy(true)
    try {
      await window.api.setCustomCategoryPlugins(selectedCategory.id, [...next])
    } catch (err) {
      toast({
        kind: 'error',
        message: err instanceof Error ? err.message : '更新分类归属失败'
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      open={open}
      title="管理工作台自定义分类"
      subtitle="保留默认分类的同时，可按业务场景自由分组；也可右键插件卡片或直接拖动卡片到分类标签上归类"
      icon={<Tag className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      size="lg"
      onClose={onClose}
    >
      <div className="flex flex-col gap-4 p-4 max-h-[72vh] overflow-hidden">
        <form
          className="flex items-center gap-2 shrink-0"
          onSubmit={(e) => {
            e.preventDefault()
            void handleCreate()
          }}
        >
          <div className="flex-1 min-w-0">
            <TextField
              controlSize="sm"
              value={newName}
              maxLength={20}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="输入新分类名，如：日常办公、内部系统、本地网页…"
            />
          </div>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={!newName.trim() || busy}
            icon={<Plus className="w-3.5 h-3.5" strokeWidth={1.75} />}
          >
            新建分类
          </Button>
        </form>

        {categories.length === 0 ? (
          <EmptyState
            compact
            icon={<FolderPlus className="w-6 h-6" strokeWidth={1.75} />}
            title="还没有自定义分类"
            description="在上方输入名称创建第一个分组，例如「ERP / 内部系统」「常用高频」「本地工具」"
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-[210px_1fr] gap-3 min-h-[260px] flex-1 overflow-hidden">
            <div className="rounded-xl border border-separator bg-sidebar p-2 overflow-y-auto mv-thin-scroll space-y-1">
              {categories.map((cat) => {
                const count = plugins.filter((p) => p.enabled && p.customCategories?.includes(cat.id)).length
                const isSelected = selectedCategory?.id === cat.id
                const isEditing = editingId === cat.id
                return (
                  <div
                    key={cat.id}
                    className={`group flex items-center gap-1.5 rounded-md px-2 py-1.5 text-footnote transition-colors duration-[var(--mv-dur-fast)] ${
                      isSelected
                        ? 'bg-accent-soft text-accent font-medium'
                        : 'text-primary hover:bg-subtle'
                    }`}
                  >
                    {isEditing ? (
                      <form
                        className="flex items-center gap-1 flex-1 min-w-0"
                        onSubmit={(e) => {
                          e.preventDefault()
                          void handleRename(cat.id)
                        }}
                      >
                        <input
                          type="text"
                          autoFocus
                          maxLength={20}
                          value={editingName}
                          onChange={(e) => setEditingName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.stopPropagation()
                              setEditingId(null)
                            }
                          }}
                          className="flex-1 min-w-0 h-6 px-1.5 rounded-sm border border-accent bg-window text-caption text-primary focus:outline-none select-text"
                        />
                        <IconButton size="xs" label="保存重命名" type="submit">
                          <Check className="w-3 h-3 text-success" strokeWidth={2} />
                        </IconButton>
                        <IconButton size="xs" label="取消重命名" onClick={() => setEditingId(null)}>
                          <X className="w-3 h-3" strokeWidth={2} />
                        </IconButton>
                      </form>
                    ) : (
                      <>
                        <button
                          type="button"
                          data-composite-row
                          onClick={() => setSelectedId(cat.id)}
                          className="mv-keyboard-focus rounded-sm flex-1 min-w-0 flex items-center justify-between gap-2 text-left"
                        >
                          <span className="truncate">{cat.name}</span>
                          <span className="text-caption text-tertiary tabular-nums shrink-0">{count}</span>
                        </button>
                        <div className="flex items-center gap-0.5 shrink-0 opacity-75 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-[var(--mv-dur-fast)]">
                          <IconButton
                            size="xs"
                            label={`重命名分类 ${cat.name}`}
                            onClick={() => {
                              setEditingId(cat.id)
                              setEditingName(cat.name)
                            }}
                          >
                            <Pencil className="w-3 h-3" strokeWidth={1.75} />
                          </IconButton>
                          <IconButton
                            size="xs"
                            danger
                            label={`删除分类 ${cat.name}`}
                            onClick={() => void handleDelete(cat)}
                          >
                            <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                          </IconButton>
                        </div>
                      </>
                    )}
                  </div>
                )
              })}
            </div>

            <div className="rounded-xl border border-separator bg-window flex flex-col min-h-0 overflow-hidden">
              {selectedCategory ? (
                <>
                  <div className="shrink-0 px-3 py-2 border-b border-separator/70 flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-footnote font-semibold text-primary truncate">
                        「{selectedCategory.name}」包含的工具
                      </span>
                      <span className="text-caption text-tertiary tabular-nums">
                        已选 {memberSet.size} 个
                      </span>
                    </div>
                    <div className="w-44 max-w-full">
                      <SearchField
                        controlSize="sm"
                        value={pluginSearch}
                        onValueChange={setPluginSearch}
                        placeholder="筛选工具…"
                      />
                    </div>
                  </div>
                  <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5 content-start">
                    {enabledPlugins.map((rec) => {
                      const checked = memberSet.has(rec.manifest.id)
                      return (
                        <button
                          key={rec.manifest.id}
                          type="button"
                          role="option"
                          aria-selected={checked}
                          data-composite-row
                          disabled={busy}
                          onClick={() => void handleToggleMember(rec.manifest.id)}
                          className={`mv-keyboard-focus flex items-center gap-2 px-2.5 py-2 rounded-md border text-left text-footnote transition-colors duration-[var(--mv-dur-fast)] ${
                            checked
                              ? 'border-accent/60 bg-accent-soft/50 text-primary font-medium'
                              : 'border-separator/70 bg-window hover:bg-subtle text-secondary'
                          }`}
                        >
                          <span
                            className={`w-4 h-4 rounded-sm border flex items-center justify-center shrink-0 ${
                              checked
                                ? 'border-accent bg-accent text-on-accent'
                                : 'border-separator-strong bg-window'
                            }`}
                          >
                            {checked && <Check className="w-3 h-3" strokeWidth={2} />}
                          </span>
                          <PluginIcon icon={rec.manifest.icon} className="w-3.5 h-3.5 shrink-0 text-secondary" />
                          <span className="truncate flex-1">
                            {rec.manifest.shortName || rec.manifest.name}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                  {onSelectCategory && (
                    <div className="shrink-0 px-3 py-2 border-t border-separator/70 flex items-center justify-end gap-2">
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={() => {
                          onSelectCategory(selectedCategory.id)
                          onClose()
                        }}
                      >
                        切换到「{selectedCategory.name}」查看
                      </Button>
                    </div>
                  )}
                </>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </Sheet>
  )
}
