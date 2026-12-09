import { useId, useMemo, useRef, useState } from 'react'
import { Copy } from 'lucide-react'
import { Button, IconButton, SearchField, Select, TextField } from '../../ui'
import { TextResultActions, WorkbenchLayout, workbenchEditorClass, type WorkbenchToolProps } from './WorkbenchLayout'

interface CommandEntry { id: string; title: string; category: string; content: string; favorite: boolean }
const KEY = 'mv:workbench:command-library'
const MAX_COMMANDS = 200
const MAX_TOTAL_LENGTH = 250_000
const EMPTY: CommandEntry = { id: '', title: '', category: '', content: '', favorite: false }

const EXAMPLES: CommandEntry[] = [
  { id: 'example-git-status', title: '查看 Git 工作区状态', category: 'Git', content: 'git status', favorite: true },
  { id: 'example-git-branch', title: '查看本地与远程分支', category: 'Git', content: 'git branch -a', favorite: false },
  { id: 'example-docker-status', title: '查看 Docker 容器', category: 'Docker', content: 'docker ps -a', favorite: false },
  { id: 'example-node-version', title: '查看 Node.js 版本', category: '开发环境', content: 'node --version', favorite: false },
  { id: 'example-directory', title: '查看当前目录', category: '终端', content: 'pwd', favorite: false }
]
function readCommands(): CommandEntry[] {
  try {
    const stored = localStorage.getItem(KEY)
    if (stored === null) return EXAMPLES
    const data: unknown = JSON.parse(stored)
    if (!Array.isArray(data)) return []
    return data.filter((item): item is CommandEntry => item && ['id', 'title', 'category', 'content'].every(key => typeof item[key] === 'string') && typeof item.favorite === 'boolean').slice(0, MAX_COMMANDS)
  } catch { return [] }
}
export default function CommandLibraryTool(tool: WorkbenchToolProps) {
  const [commands, setCommands] = useState(readCommands)
  const [draft, setDraft] = useState<CommandEntry>(EMPTY)
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [onlyFavorites, setOnlyFavorites] = useState(false)
  const [error, setError] = useState('')
  const [deleteConfirm, setDeleteConfirm] = useState(false)
  const titleInput = useRef<HTMLInputElement>(null)
  const categoriesId = useId()
  const categories = useMemo(() => [...new Set(commands.map(command => command.category).filter(Boolean))].sort(), [commands])
  const activeCategory = categories.includes(category) ? category : ''
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    return commands.filter(command => (!activeCategory || command.category === activeCategory) && (!onlyFavorites || command.favorite) &&
      [command.title, command.category, command.content].some(text => text.toLowerCase().includes(term)))
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.title.localeCompare(b.title, 'zh-CN'))
  }, [commands, activeCategory, search, onlyFavorites])
  const persist = (next: CommandEntry[]) => {
    try {
      const serialized = JSON.stringify(next)
      if (next.length > MAX_COMMANDS || serialized.length > MAX_TOTAL_LENGTH) throw new Error('收藏夹已达到存储上限，请清理不常用命令')
      localStorage.setItem(KEY, serialized)
      setCommands(next)
      setError('')
      return true
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); return false }
  }
  const save = () => {
    if (!draft.title.trim() || !draft.content.trim()) return
    const item = { ...draft, title: draft.title.trim(), category: draft.category.trim(), id: draft.id || crypto.randomUUID() }
    const next = [item, ...commands.filter(command => command.id !== item.id)]
    if (persist(next)) {
      setDraft(item)
      setDeleteConfirm(false)
      if (activeCategory && item.category !== activeCategory) setCategory(item.category)
      if (onlyFavorites && !item.favorite) setOnlyFavorites(false)
      tool.onToast('命令已保存', 'success')
    }
  }
  const select = (item: CommandEntry) => { setDraft(item); setError(''); setDeleteConfirm(false) }
  const reset = () => {
    select({ ...EMPTY, category: activeCategory })
    titleInput.current?.focus()
  }
  const edit = (patch: Partial<CommandEntry>) => {
    setDraft(item => ({ ...item, ...patch }))
    setDeleteConfirm(false)
  }
  const duplicate = () => {
    select({ ...draft, id: '', title: `${draft.title.slice(0, 95)} 副本`, favorite: false })
    titleInput.current?.focus()
    titleInput.current?.select()
  }
  const copy = async (item: CommandEntry) => {
    try {
      await navigator.clipboard.writeText(item.content)
      tool.onToast('命令已复制', 'success')
    } catch {
      tool.onToast('暂时无法写入剪贴板', 'error')
    }
  }
  const remove = () => {
    if (!deleteConfirm) { setDeleteConfirm(true); return }
    if (persist(commands.filter(item => item.id !== draft.id))) reset()
  }

  return <WorkbenchLayout {...tool} title="命令收藏夹" actions={<>
    {deleteConfirm && <Button variant="plain" onClick={() => setDeleteConfirm(false)}>取消删除</Button>}
    <Button disabled={!draft.id} variant={deleteConfirm ? 'danger' : 'secondary'} onClick={remove}>{deleteConfirm ? '确认删除' : '删除命令'}</Button>
    <Button disabled={!draft.id} onClick={duplicate}>以此新建</Button>
    <Button disabled={!draft.title.trim() || !draft.content.trim()} onClick={save}>保存命令</Button>
    <TextResultActions text={draft.content} title={draft.title || '常用命令'} tool={tool} />
  </>}>
    <div className="flex items-center flex-wrap gap-2">
      <div className="flex-1 min-w-36"><SearchField aria-label="搜索命令" value={search} onValueChange={setSearch} placeholder="搜索命令、名称、分类…" /></div>
      <Select ariaLabel="命令分类" value={activeCategory} onChange={e => setCategory(e.target.value)}>
        <option value="">全部分类</option>
        {categories.map(value => <option key={value} value={value}>{value}</option>)}
      </Select>
      <Button variant={onlyFavorites ? 'secondary' : 'plain'} aria-pressed={onlyFavorites} onClick={() => setOnlyFavorites(value => !value)}>仅看收藏</Button>
      <Button variant="primary" onClick={reset}>新建命令</Button>
    </div>
    {error && <p role="alert" className="text-danger text-footnote">{error}</p>}
    <div className="grid grid-cols-1 min-[680px]:grid-cols-[minmax(180px,0.8fr)_minmax(0,1.2fr)] gap-3 flex-1 min-h-0">
      <section className="overflow-y-auto max-h-[55vh] space-y-1 mv-thin-scroll">
        <p aria-live="polite" className="px-1 pb-1 text-caption text-secondary">{filtered.length} 条命令</p>
        {filtered.map(item => <div key={item.id} className={'flex items-center rounded-md border pr-1 ' + (draft.id === item.id ? 'border-accent bg-accent-soft' : 'border-separator hover:bg-subtle')}>
          <button type="button" data-composite-row aria-pressed={draft.id === item.id} onClick={() => select(item)} className="min-w-0 flex-1 rounded-md px-3 py-2 text-left">
            <span className="block text-body font-medium truncate">{item.favorite ? '★ ' : ''}{item.title}</span>
            <span className="block text-caption text-secondary truncate font-mono">{item.category && '[' + item.category + '] '}{item.content}</span>
          </button>
          <IconButton label={`复制命令：${item.title}`} nativeTooltip onClick={() => void copy(item)}><Copy size={14} /></IconButton>
        </div>)}
        {!filtered.length && <p className="text-caption text-tertiary text-center py-10">{commands.length ? '暂无匹配命令' : '点击「新建命令」添加第一条记录'}</p>}
      </section>
      <section className="min-w-0 flex flex-col gap-2" onKeyDown={event => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's' && !event.nativeEvent.isComposing) {
          event.preventDefault()
          event.stopPropagation()
          save()
        }
      }}>
        <TextField ref={titleInput} label="命令名称" value={draft.title} onChange={e => edit({ title: e.target.value })} maxLength={100} placeholder="输入命令说明" />
        <TextField label="分类" list={categoriesId} value={draft.category} onChange={e => edit({ category: e.target.value })} maxLength={60} placeholder="选择已有分类或输入新分类" />
        <datalist id={categoriesId}>{categories.map(value => <option key={value} value={value} />)}</datalist>
        <textarea rows={10} aria-label="命令内容" className={workbenchEditorClass} value={draft.content} onChange={e => edit({ content: e.target.value })} maxLength={20_000} spellCheck={false} placeholder="输入一条或多行命令，仅收藏与复制" />
        <Button variant={draft.favorite ? 'secondary' : 'plain'} aria-pressed={draft.favorite} onClick={() => edit({ favorite: !draft.favorite })}>{draft.favorite ? '★ 已标记收藏' : '☆ 标记收藏'}</Button>
      </section>
    </div>
  </WorkbenchLayout>
}
