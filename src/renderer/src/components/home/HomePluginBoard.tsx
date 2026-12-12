// 在保存顺序上做筛选与分页，跨页移动后聚焦目标卡片。
import { memo, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  ArrowUpRight, BookOpen, Braces, Calculator, Camera, CalendarClock, ChevronDown, ChevronLeft, ChevronRight, ClipboardList,
  Code2, Database, FileCheck2, FileCode2, FileDiff, FileSearch, FileText, GitCompare, Globe2, Hash,
  Image as ImageIcon, Keyboard, Layers, Network, Palette, Pin, Puzzle, QrCode,
  ScanText, ShieldAlert, ShieldCheck, Sparkles, StickyNote, Table2, Terminal, Wand2, Workflow, type LucideIcon
} from 'lucide-react'
import type { InstalledPluginRecord, PluginCategory, PluginMove } from '@shared/types'
import { Button, Kbd, SearchField, Skeleton, useDelayedLoading } from '../../ui'
import { handleSpotlightPointerMove } from '../../utils/spotlight'
import { usePluginCardInteractions, usePluginPrewarm, type PluginCardActions } from '../PluginCardInteractions'
import { PluginIcon } from '../PluginIcon'
import './HomePluginBoard.css'

type Category = 'all' | 'pinned' | PluginCategory

const categories: { value: Category; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'pinned', label: '已固定' },
  { value: 'developer', label: '开发' },
  { value: 'data', label: '数据' },
  { value: 'text', label: '文本' },
  { value: 'format', label: '效率' }
]

const icons: Record<string, LucideIcon> = {
  'builtin.json-workbench': Braces,
  'builtin.sql-escape': Database,
  'builtin.dev-toolbox': Terminal,
  'builtin.screenshot-pin': Camera,
  'builtin.api-client': Globe2,
  'builtin.sql-workbench': Database,
  'builtin.log-analyzer': FileSearch,
  'builtin.clipboard-history': ClipboardList,
  'builtin.data-converter': Table2,
  'builtin.data-compare': FileDiff,
  'builtin.cron-tool': CalendarClock,
  'builtin.ocr-tool': ScanText,
  'builtin.qr-tool': QrCode,
  'builtin.diagram-tool': Workflow,
  'builtin.command-library': Terminal,
  'builtin.document-diff': FileText,
  'builtin.password-crypto': ShieldCheck,
  'builtin.color-studio': Palette,
  'builtin.text-studio': Wand2,
  'builtin.calc-converter': Calculator,
  'builtin.code-gen': Code2,
  'builtin.image-studio': ImageIcon,
  'builtin.regex-lab': Sparkles,
  'builtin.net-url-studio': Network,
  'builtin.json-extract': Braces,
  'builtin.table-paste': Table2,
  'builtin.image-stitch': Layers,
  'builtin.rich-paste': FileCode2,
  'builtin.text-redact': ShieldAlert,
  'builtin.scratch-note': StickyNote,
  'builtin.text-count': Hash,
  'builtin.list-reconcile': GitCompare,
  'builtin.amount-tax': Calculator,
  'builtin.file-hash': FileCheck2
}

const PAGE_SIZE = 36

interface HomePluginBoardProps {
  plugins: InstalledPluginRecord[]
  loading?: boolean
  active?: boolean
  compactDock?: boolean
  pluginActions: PluginCardActions
  onOpenPlugin: (pluginId: string) => void
  onOpenPluginCenter: () => void
  onOpenGuide: () => void
  onOpenShortcuts: () => void
}

export const HomePluginBoard = memo(function HomePluginBoard({
  plugins, loading = false, active = true, compactDock = false, pluginActions, onOpenPlugin, onOpenPluginCenter, onOpenGuide, onOpenShortcuts
}: HomePluginBoardProps) {
  const [expanded, setExpanded] = useState(!compactDock)
  const [category, setCategory] = useState<Category>('all')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const [focusPluginId, setFocusPluginId] = useState<string | null>(null)
  const searchId = useId()
  const resultsId = useId()
  const gridRef = useRef<HTMLDivElement>(null)
  const showSkeleton = useDelayedLoading(loading)
  const { schedulePrewarm, cancelPrewarm } = usePluginPrewarm(active)

  const enabled = useMemo(() => plugins
    .filter((plugin) => plugin.enabled), [plugins])
  const categoryCounts = useMemo(() => {
    const counts: Record<Category, number> = {
      all: enabled.length,
      pinned: 0,
      developer: 0,
      data: 0,
      text: 0,
      format: 0
    }
    for (const p of enabled) {
      if (p.pinned) counts.pinned++
      if (p.manifest.category in counts) counts[p.manifest.category]++
    }
    return counts
  }, [enabled])
  const filtered = useMemo(() => {
    const search = query.trim().toLowerCase()
    return enabled.filter(({ manifest, pinned }) => {
      if (category === 'pinned' && !pinned) return false
      if (category !== 'all' && category !== 'pinned' && manifest.category !== category) return false
      return !search || [manifest.name, manifest.shortName, manifest.description, manifest.id]
        .some(value => value?.toLowerCase().includes(search))
    })
  }, [enabled, category, query])

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const visiblePage = Math.min(page, pages - 1)
  const visiblePlugins = filtered.slice(visiblePage * PAGE_SIZE, (visiblePage + 1) * PAGE_SIZE)
  const hasResults = !loading && visiblePlugins.length > 0
  const canOpenFromSearch = hasResults && (Boolean(query.trim()) || visiblePlugins.length === 1)
  const movePlugin = async (move: PluginMove) => {
    const moved = await pluginActions.onMovePlugin(move)
    if (moved) setFocusPluginId(move.id)
    return moved
  }
  const { cardProps, closeMenu, menu } = usePluginCardInteractions<HTMLButtonElement>({
    ...pluginActions, plugins: filtered, active: active && hasResults,
    canDrag: visiblePlugins.length > 1, onOpenPlugin, onMovePlugin: movePlugin
  })

  useLayoutEffect(() => {
    if (!focusPluginId) return
    const index = filtered.findIndex(({ manifest }) => manifest.id === focusPluginId)
    const targetPage = Math.floor(index / PAGE_SIZE)
    if (active && index >= 0 && targetPage !== visiblePage) {
      setPage(targetPage)
      return
    }
    if (active && index >= 0) {
      gridRef.current?.querySelector<HTMLButtonElement>(`[data-plugin-id="${CSS.escape(focusPluginId)}"]`)?.focus()
    }
    setFocusPluginId(null)
  }, [active, filtered, focusPluginId, visiblePage])

  const searchKeys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || !hasResults) return
    if (event.key === 'Enter' && canOpenFromSearch) {
      event.preventDefault()
      onOpenPlugin(visiblePlugins[0].manifest.id)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const buttons = gridRef.current?.querySelectorAll('button')
      if (buttons) buttons[event.key === 'ArrowDown' ? 0 : buttons.length - 1]?.focus()
    }
  }

  const gridKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    const grid = event.currentTarget
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      document.getElementById(searchId)?.focus()
      return
    }
    if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    const buttons = Array.from(grid.querySelectorAll('button'))
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (current < 0) return
    event.preventDefault()
    const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length
    const offsets: Record<string, number> = {
      ArrowUp: -columns, ArrowDown: columns, ArrowLeft: -1, ArrowRight: 1,
      Home: -current, End: buttons.length - 1 - current
    }
    const next = current + offsets[event.key]
    if (next >= 0 && next < buttons.length) buttons[next].focus()
    else if (event.key === 'ArrowUp') document.getElementById(searchId)?.focus()
  }

  const dockPlugins = useMemo(() => {
    const pinnedFirst = [...enabled].sort((a, b) => Number(b.pinned) - Number(a.pinned))
    return pinnedFirst.slice(0, 6)
  }, [enabled])

  if (compactDock && !expanded) {
    return (
      <section className="mv-home-plugins mv-home-plugins-dock" aria-label="快捷工具">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <Puzzle size={15} strokeWidth={1.75} className="text-secondary shrink-0" aria-hidden="true" />
            <h2 className="text-callout font-semibold text-primary">快捷工具</h2>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              variant="plain"
              size="xs"
              title="快捷键"
              aria-label="快捷键"
              icon={<Keyboard size={13} strokeWidth={1.75} />}
              data-guide-target="home-shortcuts"
              onClick={onOpenShortcuts}
            >
              快捷键
            </Button>
            {enabled.length > dockPlugins.length && (
              <Button
                variant="plain"
                size="xs"
                onClick={() => setExpanded(true)}
              >
                展开全部 ({enabled.length})
                <ChevronDown size={12} strokeWidth={1.75} aria-hidden="true" />
              </Button>
            )}
            <Button
              variant="secondary"
              size="xs"
              onClick={onOpenPluginCenter}
              onPointerEnter={(event) => {
                if (event.pointerType === 'mouse') {
                  schedulePrewarm('__plugin-center__')
                }
              }}
              onPointerLeave={cancelPrewarm}
            >
              插件中心 <ArrowUpRight size={12} strokeWidth={1.75} aria-hidden="true" />
            </Button>
          </div>
        </div>
        {dockPlugins.length > 0 ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {dockPlugins.map(({ manifest }) => {
              const Icon = icons[manifest.id]
              return (
                <button
                  type="button"
                  key={manifest.id}
                  data-composite-row
                  className="mv-keyboard-focus group flex items-center gap-2.5 h-10 px-3 rounded-lg border border-separator bg-window hover:bg-subtle hover:border-separator-strong text-left transition-colors duration-[var(--mv-dur-fast)]"
                  {...cardProps(manifest.id)}
                  title={manifest.description ? `${manifest.name} · ${manifest.description}` : manifest.name}
                  aria-label={`打开插件 ${manifest.name}`}
                  onClick={() => {
                    closeMenu()
                    onOpenPlugin(manifest.id)
                  }}
                >
                  <span className="inline-flex w-6 h-6 shrink-0 items-center justify-center rounded-md bg-subtle text-primary">
                    {Icon ? (
                      <Icon size={15} strokeWidth={1.75} />
                    ) : (
                      <PluginIcon icon={manifest.icon} className="w-[15px] h-[15px]" colored={false} />
                    )}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-footnote font-medium text-primary">
                    {manifest.shortName || manifest.name}
                  </span>
                </button>
              )
            })}
          </div>
        ) : (
          <div className="text-caption text-tertiary py-1">暂无已启用工具</div>
        )}
        {menu}
      </section>
    )
  }

  return <section className="mv-home-plugins" aria-label="插件工作台">
    <div className="mv-home-plugins-top">
      <div className="mv-home-plugins-brand">
        <span className="mv-home-plugins-badge" aria-hidden="true">
          <Puzzle size={16} strokeWidth={1.75} />
        </span>
        <div className="min-w-0">
          <h2 className="mv-home-plugins-title">快捷工具</h2>
        </div>
      </div>
      <div className="mv-home-plugin-search" data-key-hint={hasResults ? (canOpenFromSearch ? 'open' : 'browse') : undefined} data-has-query={Boolean(query)}>
        <SearchField id={searchId} value={query} aria-label="搜索插件"
          aria-controls={hasResults ? resultsId : undefined} aria-describedby={`${searchId}-hint`}
          placeholder="搜索工具…" autoComplete="off" spellCheck={false} maxLength={100}
          onValueChange={value => { setQuery(value); setPage(0) }} onKeyDown={searchKeys} />
        <p id={`${searchId}-hint`} className="sr-only">按向下键浏览，搜索后按回车打开第一项。</p>
        {hasResults && <span className="mv-home-plugin-search-keys" aria-hidden="true">
          <Kbd keys={canOpenFromSearch ? 'Enter' : '↓'} />
        </span>}
      </div>
      <div className="mv-home-plugin-actions">
        {compactDock && (
          <Button variant="plain" size="sm" onClick={() => setExpanded(false)}>
            收起
          </Button>
        )}
        <Button variant="plain" size="sm" title="插件指南" aria-label="插件指南" className="mv-home-plugin-help"
          icon={<BookOpen size={14} strokeWidth={1.75} />} onClick={onOpenGuide}>
          <span>指南</span>
        </Button>
        <Button variant="plain" size="sm" title="快捷键" aria-label="快捷键" className="mv-home-plugin-help"
          icon={<Keyboard size={14} strokeWidth={1.75} />} data-guide-target="home-shortcuts" onClick={onOpenShortcuts}>
          <span>快捷键</span>
        </Button>
        <Button variant="secondary" size="sm" className="mv-home-plugin-center" onClick={onOpenPluginCenter}
          onPointerEnter={(event) => { if (event.pointerType === 'mouse') { schedulePrewarm('__plugin-center__') } }}
          onPointerLeave={cancelPrewarm}>
          插件中心 <ArrowUpRight size={13} strokeWidth={1.75} aria-hidden="true" />
        </Button>
      </div>
    </div>
    <div className="mv-home-plugins-controls">
      <div className="mv-home-plugins-categories" role="group" aria-label="插件分类">
        {categories.map((item) => (
          <button
            type="button"
            key={item.value}
            data-composite-row
            className="mv-home-plugin-filter mv-keyboard-focus"
            aria-pressed={category === item.value}
            onClick={() => {
              setCategory(item.value)
              setPage(0)
            }}
          >
            <span>{item.label}</span>
            <span className="mv-home-plugin-filter-count">{categoryCounts[item.value]}</span>
          </button>
        ))}
      </div>
      {!loading && <output className="mv-home-plugin-count" aria-live="polite">{filtered.length} 个可用工具</output>}
    </div>
    {loading ? (
      showSkeleton ? (
        <div className="mv-home-plugin-grid" aria-busy="true">
          {Array.from({ length: 8 }, (_, index) => <div key={index} className="mv-home-plugin-card"><Skeleton className="h-10 w-10 shrink-0" /><div className="space-y-2 flex-1"><Skeleton className="h-4 w-3/4" /><Skeleton className="h-3 w-full" /></div></div>)}
        </div>
      ) : (
        <div className="mv-home-plugin-grid min-h-[168px]" aria-busy="true" />
      )
    ) : visiblePlugins.length ? (
      <div
        id={resultsId}
        ref={gridRef}
        className="mv-home-plugin-grid"
        data-compact-row={visiblePlugins.length > 0 && visiblePlugins.length <= 5 ? 'true' : undefined}
        onPointerMove={handleSpotlightPointerMove}
        onKeyDown={gridKeys}
      >
        {visiblePlugins.map(({ manifest, pinned }) => {
          const Icon = icons[manifest.id]
          return <button type="button" key={manifest.id} data-composite-row
            className="mv-home-plugin-card mv-spotlight-card mv-keyboard-focus group"
            {...cardProps(manifest.id)} data-plugin-category={manifest.category}
            title={manifest.name + '\n' + manifest.description}
            aria-label={`打开插件 ${manifest.name}`}
            onClick={() => {
              closeMenu()
              onOpenPlugin(manifest.id)
            }}>
            <span className="mv-home-plugin-icon" aria-hidden="true">
              {Icon ? <Icon size={21} strokeWidth={1.75} /> : <PluginIcon icon={manifest.icon} className="w-[21px] h-[21px]" colored={false} />}
            </span>
            <span className="mv-home-plugin-copy">
              <span className="mv-home-plugin-name">{manifest.name}</span>
              <span className="mv-home-plugin-description">{manifest.description}</span>
            </span>
            <ArrowUpRight size={13} strokeWidth={1.75} className="mv-home-plugin-launch" aria-hidden="true" />
            {pinned && <Pin size={11} className="mv-home-plugin-pin" aria-hidden="true" />}
          </button>
        })}
      </div>
    ) : <div className="mv-home-plugins-empty">
      <Puzzle size={24} strokeWidth={1.75} aria-hidden="true" />
      <p>{enabled.length ? category === 'pinned' && !query.trim() ? '暂无固定的插件' : '没有匹配的插件' : '暂无启用的插件'}</p>
      <Button variant="plain" onClick={enabled.length ? () => { setQuery(''); setCategory('all'); setPage(0) } : onOpenPluginCenter}>
        {enabled.length ? '显示全部' : '管理插件'}
      </Button>
    </div>}
    {pages > 1 && <div className="flex items-center justify-end gap-2 text-caption text-secondary mt-2">
      <span>{visiblePage + 1}/{pages}</span>
      <Button size="xs" icon={<ChevronLeft size={14} />} aria-label="上一页插件" disabled={visiblePage === 0} onClick={() => setPage(visiblePage - 1)} />
      <Button size="xs" icon={<ChevronRight size={14} />} aria-label="下一页插件" disabled={visiblePage === pages - 1} onClick={() => setPage(visiblePage + 1)} />
    </div>}
    {menu}
  </section>
})
