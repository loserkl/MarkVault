import React, { useEffect, useMemo, useState } from 'react'
import { Sparkles, ArrowRight, Bookmark } from 'lucide-react'
import type { Note } from '@shared/types'
import { getNoteTemplates, type NoteTemplate } from '../data/templates'
import { Sheet } from '../ui'

interface TemplateModalProps {
  open: boolean
  onClose: () => void
  onSelectTemplate: (tpl: NoteTemplate) => void
}

export const TemplateModal: React.FC<TemplateModalProps> = ({
  open,
  onClose,
  onSelectTemplate
}) => {
  const builtinTemplates = useMemo(() => getNoteTemplates(), [])
  const [customNotes, setCustomNotes] = useState<Note[]>([])
  const [activeCategory, setActiveCategory] = useState<string>('全部')

  useEffect(() => {
    if (!open) return
    setActiveCategory('全部')
    void window.api
      .listCustomTemplates()
      .then(setCustomNotes)
      .catch(() => setCustomNotes([]))
  }, [open])

  const customTemplates = useMemo<NoteTemplate[]>(
    () =>
      customNotes.map((n) => ({
        id: `custom-${n.id}`,
        name: n.title,
        category: '我的模板',
        emoji: '📌',
        description: n.summary || '自定义同步模板（可在「我的模板」文件夹随时编辑）',
        defaultTitle: n.title,
        tags: n.tags.map((t) => t.name).filter((name) => name !== '模板'),
        contentMd: n.contentMd
      })),
    [customNotes]
  )

  const allTemplates = useMemo(
    () => [...customTemplates, ...builtinTemplates],
    [customTemplates, builtinTemplates]
  )

  const categories = useMemo(() => {
    const set = new Set<string>(['全部'])
    if (customTemplates.length > 0) set.add('我的模板')
    for (const t of builtinTemplates) set.add(t.category)
    return Array.from(set)
  }, [customTemplates.length, builtinTemplates])

  const visibleTemplates = useMemo(() => {
    if (activeCategory === '全部') return allTemplates
    return allTemplates.filter((t) => t.category === activeCategory)
  }, [allTemplates, activeCategory])

  return (
    <Sheet
      open={open}
      title="从模板新建"
      subtitle="内置专业模板 + 你的个人同步模板（在任意笔记「更多操作」中可存为模板）"
      icon={<Sparkles className="w-4 h-4" strokeWidth={1.75} />}
      widthClass="max-w-3xl"
      onClose={onClose}
    >
      {/* Editorial Underline Category Tabs (zero pill clutter) */}
      <div className="px-5 border-b border-separator bg-window flex items-center gap-5 overflow-x-auto mv-thin-scroll shrink-0">
        {categories.map((cat) => {
          const active = activeCategory === cat
          return (
            <button
              key={cat}
              type="button"
              onClick={() => setActiveCategory(cat)}
              className={`relative py-2.5 text-footnote transition-colors duration-150 shrink-0 select-none ${
                active ? 'text-primary font-semibold' : 'text-secondary hover:text-primary'
              }`}
            >
              <span>{cat}</span>
              {cat === '我的模板' && customTemplates.length > 0 && (
                <span className="ml-1 text-caption text-tertiary tabular-nums">
                  {customTemplates.length}
                </span>
              )}
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute left-0 right-0 bottom-0 h-[2px] rounded-t-sm bg-accent transition-all duration-200 ${
                  active ? 'opacity-100 scale-x-100' : 'opacity-0 scale-x-50'
                }`}
              />
            </button>
          )
        })}
      </div>

      <div
        key={activeCategory}
        className="p-5 overflow-y-auto mv-thin-scroll max-h-[65vh] bg-list/50 grid grid-cols-1 sm:grid-cols-2 gap-3 mv-stagger"
      >
        {visibleTemplates.map((tpl) => {
          const isCustom = tpl.category === '我的模板'
          return (
            <button
              key={tpl.id}
              type="button"
              onClick={() => {
                onSelectTemplate(tpl)
                onClose()
              }}
              className="group text-left p-4 rounded-xl mv-surface-card mv-card-interactive hover:border-accent/50 flex flex-col justify-between gap-2.5"
            >
              <div className="flex items-start justify-between gap-2.5">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-9 h-9 rounded-lg bg-subtle border border-separator/80 group-hover:bg-accent-soft/70 group-hover:border-accent/25 flex items-center justify-center text-headline leading-none shrink-0 transition-colors duration-200">
                    {tpl.emoji}
                  </span>
                  <div className="min-w-0">
                    <div className="text-callout font-semibold text-primary truncate">
                      {tpl.name}
                    </div>
                    <div
                      className={`inline-flex items-center gap-1 mt-0.5 text-caption ${
                        isCustom ? 'text-accent font-medium' : 'text-tertiary'
                      }`}
                    >
                      {isCustom && <Bookmark className="w-2.5 h-2.5" strokeWidth={2} />}
                      <span>{tpl.category}</span>
                    </div>
                  </div>
                </div>
                <ArrowRight
                  className="w-4 h-4 text-tertiary group-hover:text-accent group-hover:translate-x-0.5 transition-all duration-200 shrink-0 mt-1"
                  strokeWidth={1.85}
                />
              </div>
              <p className="text-footnote text-secondary leading-relaxed line-clamp-2">
                {tpl.description}
              </p>
            </button>
          )
        })}
      </div>
    </Sheet>
  )
}
