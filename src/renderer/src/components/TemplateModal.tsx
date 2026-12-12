import { PAGE_GUIDES } from '../data/pageGuides'
import { IconButton } from '../ui'
import React, { useEffect, useMemo, useState } from 'react'
import { Sparkles, Bookmark, Search, FilePlus2, CornerDownLeft, X } from 'lucide-react'
import type { Note } from '@shared/types'
import { getNoteTemplates, type NoteTemplate } from '../data/templates'
import { Button, Sheet } from '../ui'

interface TemplateModalProps {
  open: boolean
  onClose: () => void
  onSelectTemplate: (tpl: NoteTemplate) => void
  canInsertToCurrent?: boolean
  onInsertTemplate?: (tpl: NoteTemplate) => void
}

/**
 * Miniature Satin architectural macOS window preview tailored to each template recipe.
 * Pure semantic tokens, zero external assets, crisp in both Obsidian Dark and Alabaster Light.
 */
const TemplatePreviewCanvas: React.FC<{ templateId: string; isCustom: boolean; category: string }> =
  React.memo(({ templateId, isCustom, category }) => {
    const renderSilhouette = () => {
      if (isCustom) {
        return (
          <div className="p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <div className="h-2 w-16 rounded-full bg-primary/70" />
              <div className="h-3 px-1.5 rounded-full bg-accent-soft text-accent flex items-center">
                <Bookmark className="w-2 h-2" strokeWidth={2} />
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="h-1.5 w-full rounded-full bg-subtle-hover" />
              <div className="h-1.5 w-5/6 rounded-full bg-subtle" />
              <div className="h-1.5 w-2/3 rounded-full bg-subtle" />
            </div>
            <div className="grid grid-cols-2 gap-1.5 pt-0.5">
              <div className="h-6 rounded-md bg-sidebar border border-separator/80" />
              <div className="h-6 rounded-md bg-sidebar border border-separator/80" />
            </div>
          </div>
        )
      }

      switch (templateId) {
        case 'meeting':
          return (
            <div className="p-2.5 space-y-2">
              <div className="pl-2 py-1 border-l-2 border-accent/70 bg-subtle/60 rounded-r-md space-y-1">
                <div className="h-1.5 w-16 rounded-full bg-primary/70" />
                <div className="h-1 w-24 rounded-full bg-tertiary/40" />
              </div>
              <div className="rounded-md border border-separator/80 overflow-hidden">
                <div className="grid grid-cols-3 gap-1 px-1.5 py-1 bg-sidebar border-b border-separator/70">
                  <div className="h-1 rounded-full bg-tertiary/50" />
                  <div className="h-1 rounded-full bg-tertiary/50" />
                  <div className="h-1 rounded-full bg-tertiary/50" />
                </div>
                <div className="grid grid-cols-3 gap-1 px-1.5 py-1">
                  <div className="h-1 rounded-full bg-subtle-hover" />
                  <div className="h-1 rounded-full bg-subtle-hover" />
                  <div className="h-1 w-4 rounded-full bg-success/60" />
                </div>
                <div className="grid grid-cols-3 gap-1 px-1.5 py-1 border-t border-separator/50">
                  <div className="h-1 rounded-full bg-subtle-hover" />
                  <div className="h-1 rounded-full bg-subtle-hover" />
                  <div className="h-1 w-4 rounded-full bg-accent/60" />
                </div>
              </div>
            </div>
          )

        case 'weekly':
          return (
            <div className="p-2.5 space-y-2">
              <div className="grid grid-cols-3 gap-1.5">
                <div className="p-1.5 rounded-md bg-sidebar border border-separator/80 space-y-1">
                  <div className="h-1 w-5 rounded-full bg-tertiary/50" />
                  <div className="h-2 w-8 rounded-full bg-primary/75" />
                </div>
                <div className="p-1.5 rounded-md bg-sidebar border border-separator/80 space-y-1">
                  <div className="h-1 w-6 rounded-full bg-tertiary/50" />
                  <div className="h-2 w-7 rounded-full bg-success/75" />
                </div>
                <div className="p-1.5 rounded-md bg-sidebar border border-separator/80 space-y-1">
                  <div className="h-1 w-5 rounded-full bg-tertiary/50" />
                  <div className="h-2 w-6 rounded-full bg-accent/75" />
                </div>
              </div>
              <div className="space-y-1.5 pt-0.5">
                <div className="flex items-center gap-1.5">
                  <div className="w-2 h-2 rounded-xs bg-ink/80 shrink-0" />
                  <div className="h-1.5 flex-1 rounded-full bg-subtle-hover" />
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="w-2 h-2 rounded-xs border border-separator-strong shrink-0" />
                  <div className="h-1.5 w-3/4 rounded-full bg-subtle" />
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="w-2 h-2 rounded-xs border border-separator-strong shrink-0" />
                  <div className="h-1.5 w-2/3 rounded-full bg-subtle" />
                </div>
              </div>
            </div>
          )

        case 'tech-design':
          return (
            <div className="p-2.5 space-y-2">
              <div className="h-1.5 w-20 rounded-full bg-primary/70" />
              <div className="p-2 rounded-lg bg-sidebar border border-separator/80 flex items-center justify-between gap-1">
                <div className="h-5 flex-1 rounded-md bg-window border border-separator flex items-center justify-center">
                  <div className="h-1 w-5 rounded-full bg-primary/60" />
                </div>
                <div className="w-3 h-px bg-separator-strong shrink-0" />
                <div className="h-5 flex-1 rounded-md bg-accent-soft border border-accent/40 flex items-center justify-center">
                  <div className="h-1 w-5 rounded-full bg-accent" />
                </div>
                <div className="w-3 h-px bg-separator-strong shrink-0" />
                <div className="h-5 flex-1 rounded-md bg-window border border-separator flex items-center justify-center">
                  <div className="h-1 w-5 rounded-full bg-primary/60" />
                </div>
              </div>
              <div className="space-y-1">
                <div className="h-1.5 w-5/6 rounded-full bg-subtle-hover" />
                <div className="h-1.5 w-2/3 rounded-full bg-subtle" />
              </div>
            </div>
          )

        case 'reading':
          return (
            <div className="p-2.5 space-y-2">
              <div className="flex items-center gap-2">
                <div className="w-5 h-7 rounded-sm bg-subtle-hover border border-separator shrink-0" />
                <div className="flex-1 space-y-1">
                  <div className="h-1.5 w-20 rounded-full bg-primary/75" />
                  <div className="h-1 w-14 rounded-full bg-tertiary/50" />
                </div>
              </div>
              <div className="pl-2 py-1 border-l-2 border-separator-strong space-y-1">
                <div className="h-1 w-full rounded-full bg-subtle-hover" />
                <div className="h-1 w-4/5 rounded-full bg-accent/50" />
              </div>
              <div className="h-1.5 w-3/4 rounded-full bg-subtle" />
            </div>
          )

        case 'daily':
          return (
            <div className="p-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <div className="h-1.5 w-16 rounded-full bg-primary/75" />
                <div className="h-1.5 w-10 rounded-full bg-accent/60" />
              </div>
              <div className="space-y-1.5">
                {[true, true, false].map((done, idx) => (
                  <div
                    key={idx}
                    className="px-2 py-1 rounded-md bg-sidebar border border-separator/75 flex items-center gap-2"
                  >
                    <span
                      className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                        done ? 'bg-ink' : 'border border-separator-strong'
                      }`}
                    />
                    <div
                      className={`h-1.5 rounded-full ${
                        done ? 'w-2/3 bg-tertiary/40' : 'w-4/5 bg-primary/60'
                      }`}
                    />
                  </div>
                ))}
              </div>
            </div>
          )

        case 'troubleshoot':
          return (
            <div className="p-2.5 space-y-2">
              <div className="px-2 py-1 rounded-md bg-danger-soft/75 border border-danger/25 flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-danger shrink-0" />
                <div className="h-1 w-20 rounded-full bg-danger/60" />
              </div>
              <div className="p-2 rounded-md bg-sidebar border border-separator/90 space-y-1 font-mono">
                <div className="h-1 w-3/4 rounded-full bg-primary/50" />
                <div className="h-1 w-1/2 rounded-full bg-accent/60" />
                <div className="h-1 w-2/3 rounded-full bg-success/60" />
              </div>
              <div className="h-1.5 w-1/2 rounded-full bg-subtle-hover" />
            </div>
          )

        case 'prd':
          return (
            <div className="p-2.5 space-y-1.5">
              <div className="flex items-center gap-1.5">
                <span className="h-3 px-1.5 rounded-xs bg-ink text-on-ink inline-flex items-center">
                  <span className="w-2.5 h-1 rounded-full bg-on-ink/80" />
                </span>
                <div className="h-1.5 w-20 rounded-full bg-primary/70" />
              </div>
              <div className="space-y-1 pt-0.5">
                <div className="flex items-center gap-1.5 p-1 rounded-sm bg-sidebar border border-separator/75">
                  <span className="w-3 h-1.5 rounded-xs bg-danger/60 shrink-0" />
                  <div className="h-1 flex-1 rounded-full bg-subtle-hover" />
                </div>
                <div className="flex items-center gap-1.5 p-1 rounded-sm bg-sidebar border border-separator/75">
                  <span className="w-3 h-1.5 rounded-xs bg-warning/70 shrink-0" />
                  <div className="h-1 w-3/4 rounded-full bg-subtle-hover" />
                </div>
                <div className="flex items-center gap-1.5 p-1 rounded-sm bg-sidebar border border-separator/75">
                  <span className="w-3 h-1.5 rounded-xs bg-accent/70 shrink-0" />
                  <div className="h-1 w-2/3 rounded-full bg-subtle" />
                </div>
              </div>
            </div>
          )

        case 'okr':
          return (
            <div className="p-2.5 space-y-2">
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <div className="h-1.5 w-16 rounded-full bg-primary/75" />
                  <div className="h-1 w-5 rounded-full bg-tertiary/60" />
                </div>
                <div className="h-1.5 w-full rounded-full bg-subtle overflow-hidden">
                  <div className="h-full w-4/5 rounded-full bg-ink/90" />
                </div>
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <div className="h-1.5 w-20 rounded-full bg-primary/70" />
                  <div className="h-1 w-5 rounded-full bg-tertiary/60" />
                </div>
                <div className="h-1.5 w-full rounded-full bg-subtle overflow-hidden">
                  <div className="h-full w-3/5 rounded-full bg-accent/80" />
                </div>
              </div>
              <div className="space-y-1">
                <div className="h-1.5 w-full rounded-full bg-subtle overflow-hidden">
                  <div className="h-full w-2/5 rounded-full bg-success/75" />
                </div>
              </div>
            </div>
          )

        case 'retrospective':
          return (
            <div className="p-2.5 space-y-2">
              <div className="grid grid-cols-2 gap-1.5">
                <div className="p-1.5 rounded-md bg-sidebar border border-separator/80 space-y-1">
                  <div className="h-1 w-8 rounded-full bg-success/70" />
                  <div className="h-1 w-full rounded-full bg-subtle-hover" />
                  <div className="h-1 w-3/4 rounded-full bg-subtle" />
                </div>
                <div className="p-1.5 rounded-md bg-sidebar border border-separator/80 space-y-1">
                  <div className="h-1 w-8 rounded-full bg-warning/75" />
                  <div className="h-1 w-full rounded-full bg-subtle-hover" />
                  <div className="h-1 w-2/3 rounded-full bg-subtle" />
                </div>
              </div>
              <div className="space-y-1">
                <div className="h-1.5 w-5/6 rounded-full bg-subtle-hover" />
                <div className="h-1.5 w-1/2 rounded-full bg-subtle" />
              </div>
            </div>
          )

        default:
          return (
            <div className="p-2.5 space-y-2">
              <div className="flex items-center gap-2">
                <div className="w-5 h-5 rounded-full bg-subtle-hover border border-separator shrink-0" />
                <div className="flex-1 space-y-1">
                  <div className="h-1.5 w-16 rounded-full bg-primary/70" />
                  <div className="h-1 w-10 rounded-full bg-tertiary/50" />
                </div>
              </div>
              <div className="space-y-1.5 pt-0.5">
                {[85, 70, 92].map((pct, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <div className="h-1 w-8 rounded-full bg-tertiary/50 shrink-0" />
                    <div className="flex-1 h-1.5 rounded-full bg-subtle overflow-hidden">
                      <div
                        style={{ width: `${pct}%` }}
                        className="h-full rounded-full bg-primary/60"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )
      }
    }

    return (
      <div className="h-[116px] w-full rounded-xl bg-window border border-separator/90 overflow-hidden flex flex-col transition-colors duration-[var(--mv-dur-base)] group-hover:border-separator-strong">
        {/* Miniature Satin macOS Window Chrome */}
        <div className="h-[18px] px-2.5 py-1 border-b border-separator/70 bg-sidebar/90 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-danger/70" />
            <span className="w-1.5 h-1.5 rounded-full bg-warning/70" />
            <span className="w-1.5 h-1.5 rounded-full bg-success/70" />
          </div>
          <span
            className={`text-caption leading-none scale-90 origin-right ${
              isCustom ? 'text-accent font-medium' : 'text-tertiary'
            }`}
          >
            {category}
          </span>
        </div>

        {/* Miniature Architectural Document Preview */}
        <div className="flex-1 min-h-0 overflow-hidden bg-window">{renderSilhouette()}</div>
      </div>
    )
  })
TemplatePreviewCanvas.displayName = 'TemplatePreviewCanvas'

export const TemplateModal: React.FC<TemplateModalProps> = ({
  open,
  onClose,
  onSelectTemplate,
  canInsertToCurrent = false,
  onInsertTemplate
}) => {
  const builtinTemplates = useMemo(() => getNoteTemplates(), [])
  const [customNotes, setCustomNotes] = useState<Note[]>([])
  const [activeCategory, setActiveCategory] = useState<string>('全部')
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setActiveCategory('全部')
    setSearchQuery('')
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
        description: n.summary || '可在「我的模板」中编辑',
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
    const q = searchQuery.trim().toLowerCase()
    return allTemplates.filter((t) => {
      if (activeCategory !== '全部' && t.category !== activeCategory) return false
      if (!q) return true
      return (
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        t.tags.some((tag) => tag.toLowerCase().includes(q))
      )
    })
  }, [allTemplates, activeCategory, searchQuery])

  const selectedTemplate = useMemo(() => {
    if (visibleTemplates.length === 0) return null
    return visibleTemplates.find((t) => t.id === selectedId) || visibleTemplates[0]
  }, [visibleTemplates, selectedId])

  const handleUseNew = (tpl: NoteTemplate) => {
    onSelectTemplate(tpl)
    onClose()
  }

  const handleInsert = (tpl: NoteTemplate) => {
    if (!onInsertTemplate) return
    onInsertTemplate(tpl)
    onClose()
  }

  return (
    <Sheet
      open={open}
      title="模板配方库"
      pageGuide={PAGE_GUIDES.templates}
      icon={<Sparkles className="w-4 h-4" strokeWidth={1.75} />}
      size="xl"
      heightClass="h-[min(660px,84vh)]"
      onClose={onClose}
    >
      {/* Editorial Underline Category Tabs + Quick Search */}
      <div className="px-5 border-b border-separator bg-window flex items-center justify-between gap-4 shrink-0">
        <div data-guide-target="template-manage" className="flex items-center gap-5 overflow-x-auto mv-thin-scroll min-w-0">
          {categories.map((cat) => {
            const active = activeCategory === cat
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setActiveCategory(cat)}
                className={`relative py-2.5 text-footnote transition-colors duration-[var(--mv-dur-fast)] shrink-0 select-none ${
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
                  className={`pointer-events-none absolute left-0 right-0 bottom-0 h-[2px] rounded-t-sm bg-ink transition-[color,background-color,border-color,box-shadow,transform,opacity] duration-[var(--mv-dur-base)] ${
                    active ? 'opacity-100 scale-x-100' : 'opacity-0 scale-x-50'
                  }`}
                />
              </button>
            )
          })}
        </div>

        <div className="relative w-44 sm:w-52 shrink-0 my-1.5">
          <Search
            className="w-3.5 h-3.5 text-tertiary absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            strokeWidth={1.75}
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="筛选模板…"
            className="w-full h-7 pl-8 pr-7 rounded-lg bg-subtle/80 border border-separator focus:border-accent text-caption text-primary placeholder:text-tertiary focus:outline-none select-text"
          />
          {searchQuery && (
            <IconButton size="xs"
              type="button"
              label="清空模板搜索"
              onClick={() => setSearchQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2"
            >
              <X className="w-3 h-3" strokeWidth={2} />
            </IconButton>
          )}
        </div>
      </div>

      {/* 2-Pane Showcase: Template Cards Grid + Live Markdown Preview */}
      <div className="flex flex-1 min-h-0 flex-col lg:flex-row min-h-[420px] bg-list overflow-hidden">
        <div
          key={`${activeCategory}:${searchQuery}`}
          className="flex-1 min-w-0 p-4 overflow-y-auto mv-thin-scroll"
        >
          {visibleTemplates.length === 0 ? (
            <div className="h-full min-h-[240px] flex flex-col items-center justify-center text-center text-footnote text-tertiary gap-1.5">
              <span>未找到匹配「{searchQuery}」的模板</span>
              <Button variant="link" size="xs"
                type="button"
                onClick={() => {
                  setSearchQuery('')
                  setActiveCategory('全部')
                }}
              >
                查看全部模板
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mv-stagger">
              {visibleTemplates.map((tpl) => {
                const isCustom = tpl.category === '我的模板'
                const isSelected = selectedTemplate?.id === tpl.id
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => setSelectedId(tpl.id)}
                    onDoubleClick={() => handleUseNew(tpl)}
                    className={`group text-left p-3 rounded-xl mv-satin-card flex flex-col gap-2.5 ${
                      isSelected ? 'ring-2 ring-accent/50 border-accent/70 bg-window' : ''
                    }`}
                  >
                    <TemplatePreviewCanvas
                      templateId={tpl.id}
                      isCustom={isCustom}
                      category={tpl.category}
                    />

                    <div className="px-1 pb-0.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-body font-semibold text-primary tracking-tight truncate">
                          {tpl.name}
                        </span>
                        {isSelected && (
                          <span className="text-caption text-accent font-medium shrink-0">
                            双击创建
                          </span>
                        )}
                      </div>
                      <p className="text-caption text-secondary leading-relaxed line-clamp-2">
                        {tpl.description}
                      </p>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Right Preview & Action Pane */}
        {selectedTemplate && (
          <aside className="w-full lg:w-[320px] shrink-0 border-t lg:border-t-0 lg:border-l border-separator bg-window flex flex-col">
            <div className="px-4 py-3 border-b border-separator/80 space-y-1.5 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-body font-semibold text-primary truncate">
                  {selectedTemplate.name}
                </h4>
                <span className="px-1.5 py-0.5 rounded-sm bg-subtle text-caption text-tertiary shrink-0">
                  {selectedTemplate.category}
                </span>
              </div>
              <p className="text-caption text-secondary leading-relaxed">
                {selectedTemplate.description}
              </p>
              {selectedTemplate.tags.length > 0 && (
                <div className="flex items-center flex-wrap gap-1 pt-0.5">
                  {selectedTemplate.tags.map((tag) => (
                    <span
                      key={tag}
                      className="px-1.5 py-0.5 rounded-sm bg-subtle border border-separator/70 text-caption text-secondary"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="flex-1 min-h-[160px] overflow-y-auto mv-thin-scroll p-4 bg-sidebar/40">
              <div className="text-caption font-medium text-tertiary uppercase tracking-wider mb-2">
                Markdown 结构预览
              </div>
              <pre className="font-mono text-caption text-secondary whitespace-pre-wrap break-words leading-relaxed select-text">
                {selectedTemplate.contentMd.trim()}
              </pre>
            </div>

            <div className="p-3.5 border-t border-separator bg-window flex items-center gap-2 shrink-0">
              <Button
                variant="primary"
                size="md"
                data-guide-target="template-actions"
                className="flex-1 justify-center"
                icon={<FilePlus2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => handleUseNew(selectedTemplate)}
              >
                新建笔记
              </Button>
              {canInsertToCurrent && onInsertTemplate && (
                <Button
                  variant="secondary"
                  size="md"
                  title="将完整模板追加到当前笔记末尾，并附加模板标签"
                  icon={<CornerDownLeft className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  onClick={() => handleInsert(selectedTemplate)}
                >
                  追加到文末
                </Button>
              )}
            </div>
          </aside>
        )}
      </div>
    </Sheet>
  )
}
