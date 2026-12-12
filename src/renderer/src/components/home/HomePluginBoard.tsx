// 在保存顺序上做筛选与分页，跨页移动后聚焦目标卡片。
import { memo, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  ArrowUpRight, BookOpen, Braces, Calculator, Camera, CalendarClock, ChevronLeft, ChevronRight, ClipboardList,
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
  pluginActions: PluginCardActions
  onOpenPlugin: (pluginId: string) => void
  onOpenPluginCenter: () => void
  onOpenGuide: () => void
  onOpenShortcuts: () => void
}

export const HomePluginBoard = memo(function HomePluginBoard({
  plugins, loading = false, active = true, pluginActions, onOpenPlugin, onOpenPluginCenter, onOpenGuide, onOpenShortcuts
}: HomePluginBoardProps) {
  const [category, setCategory] = useState<Category>('all')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const [focusPluginId, setFocusPluginId] = useState<string | null>(null)
  const searchId = useId()
  const resultsId = useId()
  const gridRef = useRef<HTMLDivElement>(null)
  const catTrackRef = useRef<HTMLDivElement>(null)
  const catBtnRefs = useRef<Array<HTMLButtonElement | null>>([])
  const prevCatIdxRef = useRef<number>(-1)
  const [catThumb, setCatThumb] = useState<{ left: number; width: number; height: number; top: number; animate: boolean } | null>(null)
  const showSkeleton = useDelayedLoading(loading)
  const { schedulePrewarm, cancelPrewarm } = usePluginPrewarm(active)

  const activeCategoryIdx = categories.findIndex((item) => item.value === category)
  useLayoutEffect(() => {
    const el = activeCategoryIdx >= 0 ? catBtnRefs.current[activeCategoryIdx] : null
    if (!el) {
      setCatThumb(null)
      prevCatIdxRef.current = activeCategoryIdx
      return
    }
    const switched = prevCatIdxRef.current >= 0 && prevCatIdxRef.current !== activeCategoryIdx
    prevCatIdxRef.current = activeCategoryIdx
    const measure = (animate: boolean): void => {
      const width = el.offsetWidth
      const height = el.offsetHeight
      const left = el.offsetLeft
      const top = el.offsetTop
      if (width <= 0 || height <= 0) {
        return
      }
      setCatThumb((prev) => {
        const allowAnim = animate && Boolean(prev && prev.width > 0)
        if (
          prev &&
          prev.left === left &&
          prev.top === top &&
          prev.width === width &&
          prev.height === height &&
          prev.animate === allowAnim
        ) {
          return prev
        }
        return { left, top, width, height, animate: allowAnim }
      })
    }
    measure(switched)
    let resizeRaf: number | null = null
    const scheduleMeasure = () => {
      if (resizeRaf !== null) {
        return
      }
      resizeRaf = window.requestAnimationFrame(() => {
        resizeRaf = null
        measure(false)
      })
    }
    const observer = new ResizeObserver(scheduleMeasure)
    observer.observe(el)
    if (catTrackRef.current) {
      observer.observe(catTrackRef.current)
    }
    return () => {
      if (resizeRaf !== null) {
        window.cancelAnimationFrame(resizeRaf)
      }
      observer.disconnect()
    }
  }, [activeCategoryIdx, plugins.length])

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

  return <section className="mv-home-plugins" aria-label="插件工作台">
    <div className="mv-home-plugins-top">
      <div className="mv-home-plugins-brand">
        <span className="mv-home-plugins-badge" aria-hidden="true">
          <Puzzle size={16} strokeWidth={1.75} />
        </span>
        <div className="min-w-0">
          <h2 className="mv-home-plugins-title">插件工作台</h2>
          <p className="mt-0.5 text-caption text-secondary">点击打开，拖动排序，右键查看更多操作。</p>
        </div>
      </div>
      <div className="mv-home-plugin-search" data-key-hint={hasResults ? (canOpenFromSearch ? 'open' : 'browse') : undefined} data-has-query={Boolean(query)}>
        <SearchField id={searchId} value={query} aria-label="搜索插件"
          aria-controls={hasResults ? resultsId : undefined} aria-describedby={`${searchId}-hint`}
          placeholder="搜索插件…" autoComplete="off" spellCheck={false} maxLength={100}
          onValueChange={value => { setQuery(value); setPage(0) }} onKeyDown={searchKeys} />
        <p id={`${searchId}-hint`} className="sr-only">按向下键浏览，搜索后按回车打开第一项。</p>
        {hasResults && <span className="mv-home-plugin-search-keys" aria-hidden="true">
          <Kbd keys={canOpenFromSearch ? 'Enter' : '↓'} />
        </span>}
      </div>
      <div className="mv-home-plugin-actions">
        <Button variant="plain" size="sm" title="插件指南" aria-label="插件指南" className="mv-home-plugin-help"
          icon={<BookOpen size={14} strokeWidth={1.75} />} onClick={onOpenGuide}>
          <span>插件指南</span>
        </Button>
        <Button variant="plain" size="sm" title="快捷键" aria-label="快捷键" className="mv-home-plugin-help"
          icon={<Keyboard size={14} strokeWidth={1.75} />} data-guide-target="home-shortcuts" onClick={onOpenShortcuts}>
          <span>快捷键</span>
        </Button>
        <Button variant="secondary" size="sm" className="mv-home-plugin-center" onClick={onOpenPluginCenter}
          onPointerEnter={(event) => { if (event.pointerType === 'mouse') schedulePrewarm('__plugin-center__') }}
          onPointerLeave={cancelPrewarm}>
          插件中心 <ArrowUpRight size={13} strokeWidth={1.75} aria-hidden="true" />
        </Button>
      </div>
    </div>
    <div className="mv-home-plugins-controls">
      <div ref={catTrackRef} className="mv-home-plugins-categories" role="group" aria-label="插件分类">
        {catThumb && (
          <span
            aria-hidden="true"
            data-animate={catThumb.animate ? 'true' : 'false'}
            style={{
              width: `${catThumb.width}px`,
              height: `${catThumb.height}px`,
              transform: `translate3d(${catThumb.left}px, ${catThumb.top}px, 0)`
            }}
            className="mv-seg-thumb mv-home-plugin-filter-thumb"
          />
        )}
        {categories.map((item, idx) => (
          <button
            type="button"
            key={item.value}
            ref={(el) => {
              catBtnRefs.current[idx] = el
            }}
            data-composite-row
            data-thumb-ready={catThumb ? 'true' : undefined}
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
