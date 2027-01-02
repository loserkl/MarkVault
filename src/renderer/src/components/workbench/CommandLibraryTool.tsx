import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { copyTextToClipboard } from '../../utils/clipboardWrite'

const IS_MAC = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent)
const MOD_LABEL = IS_MAC ? '⌘' : 'Ctrl+'
const MOD_ENTER_LABEL = IS_MAC ? '⌘↵' : 'Ctrl+Enter'
import {
  ChevronDown,
  Copy,
  CopyPlus,
  Download,
  FileInput,
  FileUp,
  Pencil,
  Plus,
  Sparkles,
  Star,
  Terminal,
  Trash2
} from 'lucide-react'
import { formatCommandTemplateForNote } from '@shared/waveDBuiltinHelpers'
import {
  Button,
  FilterChip,
  hasOpenPortalMenu,
  IconButton,
  MenuItem,
  MenuSeparator,
  PortalMenu,
  SatinCollapse,
  SearchField,
  SegmentedControl,
  TextField,
  useConfirm
} from '../../ui'
import { isConfirmDialogOpen } from '../../hooks/useHotkeys'
import { isPageGuideTourOpen } from '../../ui/PageGuide'
import { SplitPane } from './SplitPane'
import {
  CodeBlockViewer,
  downloadLocalFile,
  PaneHeader,
  TextResultActions,
  WorkbenchErrorBanner,
  WorkbenchLayout,
  type WorkbenchToolProps
} from './WorkbenchLayout'

interface CommandEntry {
  id: string
  title: string
  category: string
  content: string
  favorite: boolean
  description?: string
  tags?: string[]
  usageCount?: number
  lastUsedAt?: number
}

const KEY = 'mv:workbench:command-library'
const MAX_COMMANDS = 200
const MAX_TOTAL_LENGTH = 300_000
const EMPTY: CommandEntry = { id: '', title: '', category: '', content: '', favorite: false, description: '', tags: [] }

const EXAMPLES: CommandEntry[] = [
  {
    id: 'example-git-log',
    title: '查看最近 N 条 Git 提交图谱',
    category: 'Git',
    description: '以单行图形展示分支合并与提交历史',
    content: 'git log --oneline --graph --decorate -n {{count:20}}',
    favorite: true,
    tags: ['git', 'log']
  },
  {
    id: 'example-docker-logs',
    title: '实时跟踪 Docker 容器日志',
    category: 'Docker',
    description: '查看指定容器最近日志并持续输出',
    content: 'docker logs -f --tail {{lines:200}} {{container:app}}',
    favorite: true,
    tags: ['docker', 'debug']
  },
  {
    id: 'example-lsof-port',
    title: '排查端口占用进程 (macOS/Linux)',
    category: '网络排查',
    description: '查找正在监听目标端口的 PID 与进程名',
    content: 'lsof -nP -iTCP:{{port:8080}} -sTCP:LISTEN',
    favorite: false,
    tags: ['port', 'net']
  },
  {
    id: 'example-git-reset',
    title: '撤销最近一次本地提交（保留改动）',
    category: 'Git',
    description: '软回退到上一个提交，工作区和暂存区代码不丢失',
    content: 'git reset --soft HEAD~{{steps:1}}',
    favorite: false,
    tags: ['git']
  },
  {
    id: 'example-curl-health',
    title: '测试接口响应耗时详情',
    category: '网络排查',
    description: '输出 DNS、建连、首字节与总耗时',
    content: 'curl -o /dev/null -s -w "DNS: %{time_namelookup}s | Connect: %{time_connect}s | TTFB: %{time_starttransfer}s | Total: %{time_total}s\\n" "{{url:https://example.com}}"',
    favorite: false,
    tags: ['curl', 'http']
  }
]

const STARTER_PACK: CommandEntry[] = [
  {
    id: 'pack-ssh-tunnel',
    title: '建立 SSH 本地端口转发隧道',
    category: '运维',
    description: '将远端内网服务映射到本地端口',
    content: 'ssh -N -L {{localPort:13306}}:{{remoteHost:127.0.0.1}}:{{remotePort:3306}} {{user:root}}@{{bastion}}',
    favorite: false
  },
  {
    id: 'pack-tar-gz',
    title: '打包并压缩目录 (排除 node_modules)',
    category: '终端',
    description: '快速归档项目源码目录',
    content: 'tar --exclude="node_modules" --exclude=".git" -czvf {{archive:backup.tar.gz}} {{dir:.}}',
    favorite: false
  },
  {
    id: 'pack-docker-exec',
    title: '进入运行中的容器交互终端',
    category: 'Docker',
    description: '优先使用 sh 进入目标容器',
    content: 'docker exec -it {{container:app}} {{shell:/bin/sh}}',
    favorite: false
  },
  {
    id: 'pack-git-clean-branches',
    title: '清理已合并到主分支的本地分支',
    category: 'Git',
    description: '安全删除除 main/master 外已合并的旧分支',
    content: 'git branch --merged {{base:main}} | grep -vE "^\\*|main|master" | xargs -n 1 git branch -d',
    favorite: false
  }
]

interface TemplateParam {
  name: string
  defaultValue: string
}

function extractCommandParams(content: string): TemplateParam[] {
  const seen = new Map<string, string>()
  const re = /\{\{\s*([A-Za-z0-9_.\-\u4e00-\u9fa5]+)(?::([^}]*))?\s*\}\}/g
  let m: RegExpExecArray | null
  while ((m = re.exec(content)) !== null) {
    if (!seen.has(m[1])) seen.set(m[1], m[2] ?? '')
  }
  return [...seen.entries()].map(([name, defaultValue]) => ({ name, defaultValue }))
}

function renderCommandWithParams(content: string, values: Record<string, string>): string {
  return content.replace(/\{\{\s*([A-Za-z0-9_.\-\u4e00-\u9fa5]+)(?::([^}]*))?\s*\}\}/g, (_, name: string, def = '') => {
    const val = values[name]
    return val !== undefined && val !== '' ? val : def || `{{${name}}}`
  })
}

function readCommands(): CommandEntry[] {
  try {
    const stored = localStorage.getItem(KEY)
    if (stored === null) return EXAMPLES
    const data: unknown = JSON.parse(stored)
    if (!Array.isArray(data)) return []
    return data
      .filter(
        (item): item is CommandEntry =>
          item &&
          typeof item.id === 'string' &&
          typeof item.title === 'string' &&
          typeof item.category === 'string' &&
          typeof item.content === 'string' &&
          typeof item.favorite === 'boolean'
      )
      .slice(0, MAX_COMMANDS)
  } catch {
    return []
  }
}

export default function CommandLibraryTool(tool: WorkbenchToolProps) {
  const confirm = useConfirm()
  const initialRef = useRef<CommandEntry[] | null>(null)
  if (initialRef.current === null) initialRef.current = readCommands()
  const initialCommands = initialRef.current
  const [commands, setCommands] = useState<CommandEntry[]>(initialCommands)
  const [selectedId, setSelectedId] = useState<string>(() => initialCommands[0]?.id ?? '')
  const [paneMode, setPaneMode] = useState<'run' | 'edit'>(() => (initialCommands.length ? 'run' : 'edit'))
  const [draft, setDraft] = useState<CommandEntry>(() => initialCommands[0] ?? EMPTY)
  const [paramValuesById, setParamValuesById] = useState<Record<string, Record<string, string>>>({})
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [onlyFavorites, setOnlyFavorites] = useState(false)
  const [sortBy, setSortBy] = useState<'favorite' | 'frequent' | 'recent'>('favorite')
  const [error, setError] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const [templatePreviewOpen, setTemplatePreviewOpen] = useState(false)

  const menuBtnRef = useRef<HTMLButtonElement | null>(null)
  const importFileRef = useRef<HTMLInputElement | null>(null)
  const titleInput = useRef<HTMLInputElement>(null)
  const contentInput = useRef<HTMLTextAreaElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const categoriesId = useId()

  const categories = useMemo(
    () => [...new Set(commands.map((c) => c.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN')),
    [commands]
  )
  const activeCategory = categories.includes(category) ? category : ''
  const selectedEntry = useMemo(
    () => commands.find((c) => c.id === selectedId) ?? null,
    [commands, selectedId]
  )

  const isDirty = useMemo(() => {
    if (paneMode !== 'edit') return false
    if (!draft.id) return Boolean(draft.title.trim() || draft.content.trim())
    const orig = commands.find((c) => c.id === draft.id)
    if (!orig) return true
    return (
      orig.title !== draft.title ||
      orig.category !== draft.category ||
      orig.content !== draft.content ||
      (orig.description ?? '') !== (draft.description ?? '') ||
      orig.favorite !== draft.favorite
    )
  }, [paneMode, draft, commands])

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    return commands
      .filter(
        (c) =>
          (!activeCategory || c.category === activeCategory) &&
          (!onlyFavorites || c.favorite) &&
          (!term ||
            [c.title, c.category, c.content, c.description ?? ''].some((t) =>
              t.toLowerCase().includes(term)
            ))
      )
      .sort((a, b) => {
        if (sortBy === 'frequent') return (b.usageCount ?? 0) - (a.usageCount ?? 0) || a.title.localeCompare(b.title, 'zh-CN')
        if (sortBy === 'recent') return (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0) || a.title.localeCompare(b.title, 'zh-CN')
        return Number(b.favorite) - Number(a.favorite) || a.title.localeCompare(b.title, 'zh-CN')
      })
  }, [commands, activeCategory, onlyFavorites, search, sortBy])

  const persist = useCallback((next: CommandEntry[]) => {
    try {
      const serialized = JSON.stringify(next)
      if (next.length > MAX_COMMANDS || serialized.length > MAX_TOTAL_LENGTH) {
        throw new Error('收藏夹已达上限，请清理部分旧命令')
      }
      localStorage.setItem(KEY, serialized)
      setCommands(next)
      setError('')
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      return false
    }
  }, [])

  const confirmDiscard = async () => {
    if (!isDirty) return true
    return confirm({
      title: '放弃未保存的修改？',
      message: '当前命令修改尚未保存，切换后会丢失未保存内容。',
      confirmText: '放弃修改',
      destructive: true
    })
  }

  const selectCommand = async (item: CommandEntry) => {
    if (item.id === selectedId && paneMode === 'run') return
    if (!(await confirmDiscard())) return
    setSelectedId(item.id)
    setDraft(item)
    setPaneMode('run')
    setError('')
  }

  const startNewCommand = async () => {
    if (!(await confirmDiscard())) return
    setSelectedId('')
    setDraft({ ...EMPTY, category: activeCategory })
    setPaneMode('edit')
    setError('')
    requestAnimationFrame(() => titleInput.current?.focus())
  }

  const saveDraft = () => {
    if (!draft.title.trim()) {
      setError('请填写命令名称')
      titleInput.current?.focus()
      return
    }
    if (!draft.content.trim()) {
      setError('请填写命令内容')
      contentInput.current?.focus()
      return
    }
    const item: CommandEntry = {
      ...draft,
      id: draft.id || crypto.randomUUID(),
      title: draft.title.trim(),
      category: draft.category.trim() || '常用',
      description: draft.description?.trim() ?? ''
    }
    const next = [item, ...commands.filter((c) => c.id !== item.id)]
    if (persist(next)) {
      setSelectedId(item.id)
      setDraft(item)
      setPaneMode('run')
      tool.onToast('命令已保存', 'success')
    }
  }

  const activeParams = useMemo(
    () => (selectedEntry ? extractCommandParams(selectedEntry.content) : []),
    [selectedEntry]
  )

  const activeParamValues = useMemo(
    () => (selectedEntry ? paramValuesById[selectedEntry.id] ?? {} : {}),
    [paramValuesById, selectedEntry]
  )

  const resolvedCommand = useMemo(() => {
    if (paneMode === 'edit') return draft.content
    if (!selectedEntry) return ''
    return renderCommandWithParams(selectedEntry.content, activeParamValues)
  }, [paneMode, draft.content, selectedEntry, activeParamValues])

  const copyCommand = useCallback(
    async (entry: CommandEntry, customText?: string) => {
      const entryParams = paramValuesById[entry.id] ?? {}
      const text = customText ?? renderCommandWithParams(entry.content, entryParams)
      try {
        const ok = await copyTextToClipboard(text)
        if (!ok) throw new Error('复制失败')
        const updated = commands.map((c) =>
          c.id === entry.id
            ? { ...c, usageCount: (c.usageCount ?? 0) + 1, lastUsedAt: Date.now() }
            : c
        )
        persist(updated)
        tool.onToast('命令已复制到剪贴板', 'success')
      } catch {
        tool.onToast('写入剪贴板失败', 'error')
      }
    },
    [commands, paramValuesById, persist, tool]
  )

  const deleteEntry = async (entry: CommandEntry) => {
    const ok = await confirm({
      title: `删除命令「${entry.title}」？`,
      message: '删除后无法恢复。',
      confirmText: '删除',
      destructive: true
    })
    if (!ok) return
    const next = commands.filter((c) => c.id !== entry.id)
    if (persist(next)) {
      const fallback = next[0] ?? null
      setSelectedId(fallback?.id ?? '')
      setDraft(fallback ?? EMPTY)
      setPaneMode(fallback ? 'run' : 'edit')
      tool.onToast('已删除命令', 'info')
    }
  }

  const toggleFav = (entry: CommandEntry) => {
    const next = commands.map((c) => (c.id === entry.id ? { ...c, favorite: !c.favorite } : c))
    if (persist(next)) {
      if (draft.id === entry.id) setDraft({ ...entry, favorite: !entry.favorite })
    }
  }

  const appendStarterPack = () => {
    const existingTitles = new Set(commands.map((c) => c.title))
    const fresh = STARTER_PACK.filter((p) => !existingTitles.has(p.title)).map((p) => ({
      ...p,
      id: crypto.randomUUID()
    }))
    if (!fresh.length) {
      tool.onToast('常用运维命令包均已在列表中', 'info')
      return
    }
    if (persist([...fresh, ...commands])) {
      tool.onToast(`已导入 ${fresh.length} 条参数化运维命令`, 'success')
    }
  }

  const exportMarkdownCheatsheet = () => {
    const groups = new Map<string, CommandEntry[]>()
    for (const c of commands) {
      const cat = c.category || '未分类'
      const list = groups.get(cat) ?? []
      list.push(c)
      groups.set(cat, list)
    }
    const lines = ['# 常用命令速查表', '']
    for (const [cat, list] of groups) {
      lines.push(`## ${cat}`, '')
      for (const item of list) {
        lines.push(`### ${item.title}`)
        if (item.description) lines.push(item.description)
        lines.push('```bash', item.content, '```', '')
      }
    }
    tool.onCreateNoteWithText('常用命令速查表', lines.join('\n'))
  }

  const importJsonFile = async (file: File) => {
    try {
      const parsed: unknown = JSON.parse(await file.text())
      if (!Array.isArray(parsed)) throw new Error('JSON 需为命令数组')
      const valid = parsed
        .filter((x): x is CommandEntry => x && typeof x.title === 'string' && x.title.trim().length > 0 && typeof x.content === 'string' && x.content.trim().length > 0)
        .map((x) => ({
          id: crypto.randomUUID(),
          title: x.title.trim(),
          category: (typeof x.category === 'string' && x.category.trim()) || '导入',
          content: x.content,
          description: typeof x.description === 'string' ? x.description : '',
          tags: Array.isArray(x.tags) ? x.tags.filter((t): t is string => typeof t === 'string') : undefined,
          favorite: Boolean(x.favorite)
        }))
      if (!valid.length) throw new Error('未在文件中找到有效命令条目')
      const remaining = Math.max(0, MAX_COMMANDS - commands.length)
      const toAdd = valid.slice(0, remaining)
      if (!toAdd.length) throw new Error(`已达到命令数量上限（${MAX_COMMANDS} 条），请先清理旧条目`)
      if (persist([...toAdd, ...commands])) {
        tool.onToast(
          toAdd.length < valid.length
            ? `已导入 ${toAdd.length} 条命令（达到 ${MAX_COMMANDS} 条上限）`
            : `已导入 ${toAdd.length} 条命令`,
          'success'
        )
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '导入 JSON 失败')
    }
  }

  // Keyboard ↑/↓ navigation, Enter to copy in search, ⌘E edit toggle, ⌘S fresh save (no stale closure!)
  const listScrollRef = useRef<HTMLDivElement | null>(null)
  const keyActionsRef = useRef({
    saveDraft,
    selectCommand,
    copyCommand,
    confirmDiscard,
    filtered,
    selectedId,
    selectedEntry,
    paneMode,
    templatePreviewOpen
  })
  keyActionsRef.current = {
    saveDraft,
    selectCommand,
    copyCommand,
    confirmDiscard,
    filtered,
    selectedId,
    selectedEntry,
    paneMode,
    templatePreviewOpen
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.keyCode === 229 ||
        isConfirmDialogOpen() ||
        hasOpenPortalMenu() ||
        isPageGuideTourOpen()
      ) {
        return
      }
      const cur = keyActionsRef.current
      const target = e.target as HTMLElement | null
      if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (cur.templatePreviewOpen) {
          e.preventDefault()
          e.stopPropagation()
          setTemplatePreviewOpen(false)
          return
        }
        if (cur.paneMode === 'edit') {
          e.preventDefault()
          e.stopPropagation()
          void cur.confirmDiscard().then((ok) => {
            if (!ok) return
            setDraft(cur.selectedEntry ?? EMPTY)
            setPaneMode('run')
          })
          return
        }
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'e' && cur.selectedEntry) {
        e.preventDefault()
        if (cur.paneMode === 'edit') {
          void cur.confirmDiscard().then((ok) => {
            if (ok && cur.selectedEntry) {
              setDraft(cur.selectedEntry)
              setPaneMode('run')
            }
          })
        } else {
          setDraft(cur.selectedEntry)
          setPaneMode('edit')
        }
        return
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && cur.paneMode === 'edit') {
        e.preventDefault()
        cur.saveDraft()
        return
      }
      if (target?.tagName === 'TEXTAREA' || (target?.tagName === 'INPUT' && target !== searchInput.current)) return
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!cur.filtered.length) return
        e.preventDefault()
        const idx = cur.filtered.findIndex((c) => c.id === cur.selectedId)
        const nextIdx =
          idx < 0 ? 0 : (idx + (e.key === 'ArrowDown' ? 1 : -1) + cur.filtered.length) % cur.filtered.length
        const nextCmd = cur.filtered[nextIdx]
        void cur.selectCommand(nextCmd)
        requestAnimationFrame(() => {
          listScrollRef.current
            ?.querySelector<HTMLElement>(`[data-cmd-id="${CSS.escape(nextCmd.id)}"]`)
            ?.scrollIntoView({ block: 'nearest' })
        })
      } else if (e.key === 'Enter' && target === searchInput.current && cur.selectedEntry && cur.paneMode === 'run') {
        e.preventDefault()
        cur.copyCommand(cur.selectedEntry)
      }
    }
    document.addEventListener('keydown', onKeyDown, false)
    return () => document.removeEventListener('keydown', onKeyDown, false)
  }, [])

  const leftList = (
    <div className="flex-1 min-h-0 flex flex-col bg-sidebar/50 overflow-hidden">
      <div className="shrink-0 p-2.5 border-b border-separator/70 space-y-2">
        <SearchField
          ref={searchInput}
          data-initial-focus=""
          aria-label="搜索命令"
          value={search}
          onValueChange={setSearch}
          placeholder="搜索命令、说明或分类…"
        />
        <div className="flex items-center gap-1 flex-wrap">
          <FilterChip active={!activeCategory && !onlyFavorites} count={commands.length} onClick={() => { setCategory(''); setOnlyFavorites(false) }}>
            全部
          </FilterChip>
          <FilterChip active={onlyFavorites} count={commands.filter((c) => c.favorite).length} onClick={() => setOnlyFavorites((v) => !v)}>
            收藏
          </FilterChip>
          {categories.map((cat) => (
            <FilterChip
              key={cat}
              active={activeCategory === cat}
              count={commands.filter((c) => c.category === cat).length}
              onClick={() => setCategory((cur) => (cur === cat ? '' : cat))}
            >
              {cat}
            </FilterChip>
          ))}
        </div>
      </div>

      <div ref={listScrollRef} className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-1.5 space-y-1">
        {filtered.length === 0 ? (
          <div className="py-12 text-center text-caption text-tertiary space-y-2">
            <Terminal className="w-6 h-6 mx-auto opacity-40" strokeWidth={1.75} />
            <p>{commands.length ? '暂无匹配命令' : '点击「新建命令」添加常用 CLI 工作流'}</p>
          </div>
        ) : (
          filtered.map((item) => {
            const active = selectedId === item.id && paneMode === 'run'
            const paramsCount = extractCommandParams(item.content).length
            return (
              <div
                key={item.id}
                data-cmd-id={item.id}
                data-composite-row
                title="双击直接复制命令"
                onClick={() => void selectCommand(item)}
                onDoubleClick={() => void copyCommand(item)}
                className={`group relative rounded-lg p-2 border cursor-pointer transition-colors duration-[var(--mv-dur-fast)] ${
                  active
                    ? 'border-accent bg-accent-soft/70'
                    : 'border-transparent hover:border-separator hover:bg-subtle-hover/60'
                }`}
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5">
                    {item.favorite && <Star className="w-3 h-3 text-warning fill-current shrink-0" strokeWidth={1.75} />}
                    <span className="text-footnote font-medium text-primary truncate">{item.title}</span>
                  </div>
                  <div className="text-caption font-mono text-secondary truncate">{item.content}</div>
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-caption text-tertiary">
                    <span className="shrink-0 whitespace-nowrap px-1 py-[1px] rounded-sm bg-subtle text-secondary">{item.category || '常用'}</span>
                    {paramsCount > 0 && <span className="shrink-0 whitespace-nowrap text-accent">{paramsCount} 个参数</span>}
                    {(item.usageCount ?? 0) > 0 && <span className="ml-auto shrink-0 whitespace-nowrap tabular-nums">已用 {item.usageCount} 次</span>}
                  </div>
                </div>
                <IconButton
                  size="xs"
                  label="快速复制"
                  data-custom-bg-solid="true"
                  className="pointer-events-none group-hover:pointer-events-auto group-focus-within:pointer-events-auto absolute top-1.5 right-1.5 bg-elevated border border-separator/70 shadow-xs opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
                  onClick={(e) => {
                    e.stopPropagation()
                    void copyCommand(item)
                  }}
                >
                  <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              </div>
            )
          })
        )}
      </div>
    </div>
  )

  const rightDetail =
    paneMode === 'edit' ? (
      <div key="edit" className="mv-fade-in flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
        <PaneHeader
          title={draft.id ? '编辑命令' : '新建命令'}
          badge={isDirty ? <span className="text-caption text-warning font-normal">未保存</span> : null}
          actions={
            <div className="flex items-center gap-1.5">
              {selectedEntry && (
                <Button
                  size="xs"
                  variant="plain"
                  onClick={() => {
                    void confirmDiscard().then((ok) => {
                      if (ok) {
                        setDraft(selectedEntry)
                        setPaneMode('run')
                      }
                    })
                  }}
                >
                  返回运行视图
                </Button>
              )}
              <Button size="xs" variant="primary" onClick={saveDraft}>
                保存命令 ({MOD_LABEL}S)
              </Button>
            </div>
          }
        />
        <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3.5 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_180px] gap-2.5">
            <TextField
              ref={titleInput}
              label="命令名称"
              value={draft.title}
              onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
              maxLength={100}
              placeholder="例如：实时查看 Docker 容器日志"
            />
            <TextField
              label="分类"
              list={categoriesId}
              value={draft.category}
              onChange={(e) => setDraft((d) => ({ ...d, category: e.target.value }))}
              maxLength={60}
              placeholder="Git / Docker / 运维"
            />
            <datalist id={categoriesId}>
              {categories.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>
          <TextField
            label="使用说明（可选）"
            value={draft.description ?? ''}
            onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
            maxLength={200}
            placeholder="补充命令用途或注意事项…"
          />
          <div className="flex-1 flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-caption font-medium text-secondary">
                命令内容（支持参数模板 <code>{'{{参数名:默认值}}'}</code>）
              </label>
              <Button
                size="xs"
                variant="plain"
                onClick={() =>
                  setDraft((d) => ({ ...d, content: `${d.content}${d.content ? ' ' : ''}{{param:default}}` }))
                }
              >
                + 插入参数占位符
              </Button>
            </div>
            <textarea
              ref={contentInput}
              rows={8}
              className="w-full min-h-[160px] resize-none rounded-lg border border-separator-strong bg-[var(--mv-code-card-bg)] p-3 font-mono text-footnote text-primary focus:outline-none focus:border-accent select-text"
              value={draft.content}
              onChange={(e) => setDraft((d) => ({ ...d, content: e.target.value }))}
              placeholder="docker logs -f --tail {{lines:200}} {{container:app}}"
              spellCheck={false}
            />
          </div>
          <Button
            size="sm"
            variant="secondary"
            icon={<Star className={`w-3.5 h-3.5 ${draft.favorite ? 'fill-current text-warning' : ''}`} strokeWidth={1.75} />}
            onClick={() => setDraft((d) => ({ ...d, favorite: !d.favorite }))}
          >
            {draft.favorite ? '已标记收藏' : '标记收藏'}
          </Button>
        </div>
      </div>
    ) : !selectedEntry ? (
      <div className="flex-1 flex flex-col items-center justify-center text-caption text-tertiary gap-2 bg-window">
        <Terminal className="w-7 h-7 opacity-35" strokeWidth={1.75} />
        <p>选择左侧命令以填充参数并一键复制</p>
      </div>
    ) : (
      <div key={selectedEntry.id} className="mv-fade-in flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
        <PaneHeader
          title={selectedEntry.title}
          badge={
            <span className="px-1.5 py-0.5 rounded-md bg-subtle text-secondary text-caption font-normal">
              {selectedEntry.category || '常用'}
            </span>
          }
          actions={
            <div className="flex items-center gap-1">
              <IconButton
                size="xs"
                active={selectedEntry.favorite}
                label={selectedEntry.favorite ? '取消收藏' : '收藏'}
                onClick={() => toggleFav(selectedEntry)}
              >
                <Star className={`w-3.5 h-3.5 ${selectedEntry.favorite ? 'fill-current' : ''}`} strokeWidth={1.75} />
              </IconButton>
              <IconButton
                size="xs"
                label="复制为新命令"
                onClick={() => {
                  setDraft({ ...selectedEntry, id: '', title: `${selectedEntry.title} 副本`, favorite: false })
                  setPaneMode('edit')
                }}
              >
                <CopyPlus className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
              <Button
                size="xs"
                variant="secondary"
                icon={<Pencil className="w-3 h-3" strokeWidth={1.75} />}
                onClick={() => {
                  setDraft(selectedEntry)
                  setPaneMode('edit')
                }}
              >
                编辑 ({MOD_LABEL}E)
              </Button>
              <IconButton size="xs" label="删除命令" onClick={() => void deleteEntry(selectedEntry)}>
                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
            </div>
          }
        />

        <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-4 space-y-4">
          {selectedEntry.description && (
            <p className="text-footnote text-secondary leading-relaxed">{selectedEntry.description}</p>
          )}

          {/* Rendered Command Card */}
          <div className="rounded-xl border border-separator overflow-hidden shadow-card flex flex-col">
            <div className="px-3 py-1.5 bg-list/60 border-b border-separator/70 flex flex-wrap items-center justify-between gap-2 min-w-0">
              <span className="min-w-0 truncate text-caption font-semibold text-secondary">最终执行命令（实时替换参数）</span>
              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  size="xs"
                  variant={templatePreviewOpen ? 'primary' : 'secondary'}
                  icon={<FileInput className="w-3 h-3" strokeWidth={1.75} />}
                  onClick={() => setTemplatePreviewOpen((v) => !v)}
                >
                  把此模板插入笔记
                </Button>
                <Button
                  size="xs"
                  variant="primary"
                  icon={<Copy className="w-3 h-3" strokeWidth={1.75} />}
                  onClick={() => {
                    const missing = activeParams.filter((p) => !p.defaultValue && !(activeParamValues[p.name] ?? '').trim())
                    if (missing.length > 0) {
                      tool.onToast(`请先填写必填参数：${missing.map((m) => m.name).join('、')}`, 'error')
                      return
                    }
                    void copyCommand(selectedEntry, resolvedCommand)
                  }}
                >
                  复制当前填充值
                </Button>
              </div>
            </div>
            <CodeBlockViewer code={resolvedCommand} language="bash" wrap showLineNumbers={false} className="max-h-56" />
          </div>

          <SatinCollapse open={templatePreviewOpen} unmountOnExit className="shrink-0">
            {(() => {
              const tplMarkdown = formatCommandTemplateForNote({
                title: selectedEntry.title,
                category: selectedEntry.category,
                description: selectedEntry.description,
                templateContent: selectedEntry.content,
                templateParams: activeParams
              })
              return (
                <div className="rounded-xl border border-accent/30 bg-accent-soft/40 p-3 space-y-2 text-caption">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-primary">
                      分享模板预览（保留参数槽位，不混入下方临时填值）
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button size="xs" variant="secondary" onClick={() => setTemplatePreviewOpen(false)}>
                        取消
                      </Button>
                      <Button
                        size="xs"
                        variant="primary"
                        disabled={!tool.hasActiveNote}
                        onClick={() => {
                          void tool.onInsertToNote(tplMarkdown)
                          setTemplatePreviewOpen(false)
                        }}
                      >
                        {tool.activeNoteTitle ? `插入《${tool.activeNoteTitle}》` : '插入笔记'}
                      </Button>
                    </div>
                  </div>
                  <pre className="max-h-36 overflow-auto mv-thin-scroll rounded-md border border-separator/70 bg-window p-2 font-mono text-caption text-primary whitespace-pre-wrap select-text">
                    {tplMarkdown}
                  </pre>
                </div>
              )
            })()}
          </SatinCollapse>

          {/* Warp-style Live Parameter Inputs */}
          {activeParams.length > 0 && (
            <div className="rounded-xl border border-separator bg-list/30 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-caption font-semibold text-primary">
                  动态参数填充（共 {activeParams.length} 项）
                </span>
                <Button
                  size="xs"
                  variant="plain"
                  onClick={() =>
                    selectedEntry &&
                    setParamValuesById((prev) => {
                      const next = { ...prev }
                      delete next[selectedEntry.id]
                      return next
                    })
                  }
                >
                  重置默认值
                </Button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {activeParams.map((p) => {
                  const isMissingRequired = !p.defaultValue && !(activeParamValues[p.name] ?? '').trim()
                  return (
                    <div key={p.name} className="space-y-1">
                      <label className="text-caption font-mono text-accent block">
                        {p.name}
                        {p.defaultValue ? (
                          <span className="text-tertiary font-sans ml-1">默认: {p.defaultValue}</span>
                        ) : (
                          <span className={`font-sans ml-1 ${isMissingRequired ? 'text-danger font-medium' : 'text-tertiary'}`}>
                            必填
                          </span>
                        )}
                      </label>
                      <input
                        type="text"
                        value={activeParamValues[p.name] ?? ''}
                        onChange={(e) => {
                          if (!selectedEntry) return
                          const val = e.target.value
                          setParamValuesById((prev) => ({
                            ...prev,
                            [selectedEntry.id]: { ...(prev[selectedEntry.id] ?? {}), [p.name]: val }
                          }))
                        }}
                        placeholder={p.defaultValue || `必填：输入 ${p.name}…`}
                        className={`w-full h-8 px-2.5 rounded-md border bg-window font-mono text-footnote text-primary focus:outline-none focus:border-accent ${
                          isMissingRequired ? 'border-danger/60' : 'border-separator'
                        }`}
                      />
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    )

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="命令收藏夹"
      subtitle="分类管理参数化命令模板，填充参数一键复制"
      icon={<Terminal className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      onPrimary={() => {
        if (paneMode === 'edit') saveDraft()
        else if (selectedEntry) void copyCommand(selectedEntry, resolvedCommand)
      }}
      onFind={() => searchInput.current?.focus()}
      toolbar={
        <div className="w-full flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <SegmentedControl<'favorite' | 'frequent' | 'recent'>
              value={sortBy}
              onChange={setSortBy}
              options={[
                { value: 'favorite', label: '收藏优先' },
                { value: 'frequent', label: '最常用' },
                { value: 'recent', label: '最近使用' }
              ]}
            />
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              ref={menuBtnRef}
              size="sm"
              variant="secondary"
              icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => setMenuOpen((v) => !v)}
            >
              <span>模板与备份</span>
              <ChevronDown className="w-3 h-3 opacity-70" strokeWidth={1.75} />
            </Button>
            <PortalMenu
              open={menuOpen}
              anchorEl={menuBtnRef.current}
              align="right"
              widthClass="w-52"
              onClose={() => setMenuOpen(false)}
            >
              <MenuItem icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />} label="导入常用运维命令包" onSelect={appendStarterPack} />
              <MenuSeparator />
              <MenuItem icon={<FileUp className="w-3.5 h-3.5" strokeWidth={1.75} />} label="从 JSON 文件导入…" onSelect={() => importFileRef.current?.click()} />
              <MenuItem
                icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="导出全部为 JSON"
                onSelect={() =>
                  downloadLocalFile(
                    new Blob([JSON.stringify(commands, null, 2)], { type: 'application/json' }),
                    'markvault-commands.json'
                  )
                }
              />
              {tool.hasActiveNote && (
                <MenuItem label="生成 Markdown 速查表笔记" onSelect={exportMarkdownCheatsheet} />
              )}
            </PortalMenu>
            <Button
              size="sm"
              variant="primary"
              icon={<Plus className="w-3.5 h-3.5" strokeWidth={2} />}
              onClick={() => void startNewCommand()}
            >
              新建命令
            </Button>
          </div>
        </div>
      }
      statusBar={
        <>
          <span>共 {commands.length} 条命令</span>
          <span className="opacity-40">·</span>
          <span>{MOD_ENTER_LABEL} {paneMode === 'edit' ? '保存命令' : '复制完整命令'} · {MOD_LABEL}E 切换编辑 · 支持 {'{{参数:默认}}'}</span>
        </>
      }
      actions={
        <TextResultActions
          compact
          copyLabel="复制命令"
          text={resolvedCommand}
          title={selectedEntry?.title || draft.title || '常用命令'}
          language="bash"
          tool={tool}
        />
      }
    >
      <input
        ref={importFileRef}
        type="file"
        accept=".json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void importJsonFile(f)
        }}
      />
      <WorkbenchErrorBanner error={error} onDismiss={() => setError('')} />
      <SplitPane storageKey="mv:split:commands" defaultRatio={40} minFirstPx={220} minSecondPx={260} first={leftList} second={rightDetail} />
    </WorkbenchLayout>
  )
}
