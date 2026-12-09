import { memo, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  ArrowUpRight, BookOpen, Braces, Camera, CalendarClock, ChevronLeft, ChevronRight, ClipboardList,
  Database, FileDiff, FileSearch, FileText, Globe2, Pin, Puzzle, QrCode,
  ScanText, Table2, Terminal, Workflow, type LucideIcon
} from 'lucide-react'
import type { InstalledPluginRecord, PluginCategory } from '@shared/types'
import { Button, Kbd, SearchField, Skeleton } from '../../ui'
import { usePref } from '../../utils/prefs'
import { PluginIcon } from '../PluginIcon'
import './HomePluginBoard.css'

type Category = 'all' | 'frequent' | PluginCategory

const categories: { value: Category; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'frequent', label: '常用' },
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
  'builtin.document-diff': FileText
}

const PAGE_SIZE = 20

interface HomePluginBoardProps {
  plugins: InstalledPluginRecord[]
  loading?: boolean
  onOpenPlugin: (pluginId: string) => void
  onOpenPluginCenter: () => void
  onOpenGuide: () => void
}

const descriptions: Record<string, string> = {
  'builtin.json-workbench': '格式化 · 搜索 · 节点树',
  'builtin.sql-escape': '表格列转 SQL IN 语句',
  'builtin.dev-toolbox': '时间戳 · 编解码 · 正则 · Diff',
  'builtin.screenshot-pin': '自由选区截图、标注与贴屏',
  'builtin.api-client': 'HTTP 请求与接口联调',
  'builtin.sql-workbench': 'SQL 格式化与批量生成',
  'builtin.log-analyzer': '日志筛选、搜索与异常提取',
  'builtin.clipboard-history': '记录、搜索和收藏剪贴板',
  'builtin.data-converter': 'JSON / XML / YAML / Excel',
  'builtin.data-compare': '按主键对比数据与字段变化',
  'builtin.cron-tool': '表达式校验与执行时间',
  'builtin.ocr-tool': '图片转文字与表格',
  'builtin.qr-tool': '生成、识别与保存二维码',
  'builtin.diagram-tool': 'Mermaid 源码与图表预览',
  'builtin.command-library': '分类收藏、搜索常用命令',
  'builtin.document-diff': 'Word、Markdown 文档差异'
}

export const HomePluginBoard = memo(function HomePluginBoard({
  plugins, loading = false, onOpenPlugin, onOpenPluginCenter, onOpenGuide
}: HomePluginBoardProps) {
  const [recent] = usePref('recentPlugins')
  const [category, setCategory] = useState<Category>('all')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const searchId = useId()
  const resultsId = useId()
  const gridRef = useRef<HTMLDivElement>(null)

  const recentRank = useMemo(() => new Map(recent.map((id, index) => [id, index])), [recent])
  const enabled = useMemo(() => plugins
    .filter((plugin) => plugin.enabled)
    .sort((left, right) =>
      Number(right.pinned) - Number(left.pinned) ||
      (recentRank.get(left.manifest.id) ?? recentRank.size) -
      (recentRank.get(right.manifest.id) ?? recentRank.size)
    ), [plugins, recentRank])
  const filtered = useMemo(() => {
    const search = query.trim().toLowerCase()
    return enabled.filter(({ manifest, pinned }) => {
      if (category === 'frequent' && !pinned && !recentRank.has(manifest.id)) return false
      if (category !== 'all' && category !== 'frequent' && manifest.category !== category) return false
      return !search || [manifest.name, manifest.shortName, manifest.description, manifest.id, descriptions[manifest.id]]
        .some(value => value?.toLowerCase().includes(search))
    })
  }, [enabled, category, query, recentRank])

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const visiblePage = Math.min(page, pages - 1)
  const visiblePlugins = filtered.slice(visiblePage * PAGE_SIZE, (visiblePage + 1) * PAGE_SIZE)
  const hasResults = !loading && visiblePlugins.length > 0
  const canOpenFromSearch = hasResults && (Boolean(query.trim()) || visiblePlugins.length === 1)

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
    <div className="mv-home-plugins-heading">
      <h2 className="mv-home-plugins-title"><Puzzle size={20} strokeWidth={1.75} aria-hidden="true" /> 插件工作台</h2>
      <div className="mv-home-plugin-actions">
        <Button variant="plain" size="md" icon={<BookOpen size={15} strokeWidth={1.75} />} onClick={onOpenGuide}>
          操作指引
        </Button>
        <Button variant="secondary" size="md" onClick={onOpenPluginCenter}>
          插件中心 <ArrowUpRight size={14} strokeWidth={1.75} aria-hidden="true" />
        </Button>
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
    <div className="mv-home-plugins-controls">
      <div className="mv-home-plugins-categories" role="group" aria-label="插件分类">
        {categories.map(item => (
          <button type="button" key={item.value} className="mv-home-plugin-filter mv-keyboard-focus"
            aria-pressed={category === item.value} onClick={() => { setCategory(item.value); setPage(0) }}>
            {item.label}
          </button>
        ))}
      </div>
      {!loading && <output className="mv-home-plugin-count" aria-live="polite">{filtered.length} 个插件</output>}
    </div>
    {loading ? (
      <div className="mv-home-plugin-grid" aria-busy="true">
        {Array.from({ length: 8 }, (_, index) => <div key={index} className="mv-home-plugin-card"><Skeleton className="h-10 w-10 shrink-0" /><div className="space-y-2 flex-1"><Skeleton className="h-4 w-3/4" /><Skeleton className="h-3 w-full" /></div></div>)}
      </div>
    ) : visiblePlugins.length ? (
      <div id={resultsId} ref={gridRef} className="mv-home-plugin-grid" onKeyDown={gridKeys}>
        {visiblePlugins.map(({ manifest, pinned }) => {
          const Icon = icons[manifest.id]
          return <button type="button" key={manifest.id} className="mv-home-plugin-card mv-keyboard-focus group"
            data-plugin-category={manifest.category} data-plugin-id={manifest.id}
            title={manifest.name + '\n' + manifest.description}
            aria-label={`打开插件 ${manifest.name}`}
            onClick={() => onOpenPlugin(manifest.id)}>
            <span className="mv-home-plugin-icon" aria-hidden="true">
              {Icon ? <Icon size={21} strokeWidth={1.75} /> : <PluginIcon icon={manifest.icon} className="w-[21px] h-[21px]" colored={false} />}
            </span>
            <span className="mv-home-plugin-copy">
              <span className="mv-home-plugin-name">{manifest.name}</span>
              <span className="mv-home-plugin-description">{descriptions[manifest.id] || manifest.description}</span>
            </span>
            {pinned && <Pin size={11} className="mv-home-plugin-pin" aria-hidden="true" />}
          </button>
        })}
      </div>
    ) : <div className="mv-home-plugins-empty">
      <Puzzle size={24} strokeWidth={1.75} aria-hidden="true" />
      <p>{enabled.length ? '没有匹配的插件' : '暂无启用的插件'}</p>
      <Button variant="plain" onClick={enabled.length ? () => { setQuery(''); setCategory('all'); setPage(0) } : onOpenPluginCenter}>
        {enabled.length ? '显示全部' : '管理插件'}
      </Button>
    </div>}
    {pages > 1 && <div className="flex items-center justify-end gap-2 text-caption text-secondary mt-2">
      <span>{visiblePage + 1}/{pages}</span>
      <Button size="xs" icon={<ChevronLeft size={14} />} aria-label="上一页插件" disabled={visiblePage === 0} onClick={() => setPage(visiblePage - 1)} />
      <Button size="xs" icon={<ChevronRight size={14} />} aria-label="下一页插件" disabled={visiblePage === pages - 1} onClick={() => setPage(visiblePage + 1)} />
    </div>}
  </section>
})
