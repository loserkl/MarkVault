import { useMemo, useState } from 'react'
import { Button, TextField } from '../../ui'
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
  const categories = useMemo(() => [...new Set(commands.map(command => command.category).filter(Boolean))].sort(), [commands])
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    return commands.filter(command => (!category || command.category === category) && (!onlyFavorites || command.favorite) &&
      [command.title, command.category, command.content].some(text => text.toLowerCase().includes(term)))
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.title.localeCompare(b.title, 'zh-CN'))
  }, [commands, category, search, onlyFavorites])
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
    if (persist(next)) { setDraft(item); tool.onToast('命令已保存', 'success') }
  }
  const select = (item: CommandEntry) => { setDraft({ ...item }); setError(''); setDeleteConfirm(false) }
  const reset = () => { setDraft(EMPTY); setDeleteConfirm(false); setError('') }
  const remove = () => {
    if (!deleteConfirm) { setDeleteConfirm(true); return }
    if (persist(commands.filter(item => item.id !== draft.id))) reset()
  }

  return <WorkbenchLayout {...tool} title="命令收藏夹" actions={<>
    <Button disabled={!draft.id} variant={deleteConfirm ? 'danger' : 'secondary'} onClick={remove}>{deleteConfirm ? '确认删除' : '删除命令'}</Button>
    <Button disabled={!draft.title.trim() || !draft.content.trim()} onClick={save}>保存命令</Button>
    <TextResultActions text={draft.content} title={draft.title || '常用命令'} tool={tool} />
  </>}>
    <div className="flex items-center flex-wrap gap-2">
      <TextField aria-label="搜索命令" className="flex-1 min-w-36" value={search} onChange={e => setSearch(e.target.value)} placeholder="搜索命令、名称、分类…" />
      <Button variant={onlyFavorites ? 'secondary' : 'plain'} onClick={() => setOnlyFavorites(value => !value)}>{onlyFavorites ? '仅收藏 ✓' : '查看收藏'}</Button>
      <Button variant="primary" onClick={reset}>新建命令</Button>
    </div>
    {error && <p role="alert" className="text-danger text-footnote">{error}</p>}
    <div className="flex flex-wrap gap-1 items-center">
      <Button variant={!category ? 'secondary' : 'plain'} size="sm" onClick={() => setCategory('')}>全部</Button>
      {categories.map(value => <Button size="sm" key={value} variant={value === category ? 'secondary' : 'plain'} onClick={() => setCategory(value)}>{value}</Button>)}
      <span className="ml-auto text-caption text-secondary">{commands.length}/{MAX_COMMANDS}</span>
    </div>
    <div className="grid grid-cols-[minmax(180px,0.8fr)_minmax(0,1.2fr)] gap-3 flex-1 min-h-0">
      <section className="overflow-y-auto max-h-[55vh] space-y-1 mv-thin-scroll">
        {filtered.map(item => <button type="button" data-composite-row key={item.id} onClick={() => select(item)} className={'rounded-md border px-3 py-2 w-full text-left ' + (draft.id === item.id ? 'border-accent bg-accent-soft' : 'border-separator hover:bg-subtle')}>
          <span className="block text-body font-medium truncate">{item.favorite ? '★ ' : ''}{item.title}</span>
          <span className="block text-caption text-secondary truncate font-mono">{item.category && '[' + item.category + '] '}{item.content}</span>
        </button>)}
        {!filtered.length && <p className="text-caption text-tertiary text-center py-10">暂无匹配命令</p>}
      </section>
      <section className="min-w-0 flex flex-col gap-2">
        <TextField label="命令名称" value={draft.title} onChange={e => setDraft(item => ({ ...item, title: e.target.value }))} maxLength={100} placeholder="输入命令说明" />
        <TextField label="分类" value={draft.category} onChange={e => setDraft(item => ({ ...item, category: e.target.value }))} maxLength={60} placeholder="Git / Docker / 终端…" />
        <textarea rows={10} aria-label="命令内容" className={workbenchEditorClass} value={draft.content} onChange={e => setDraft(item => ({ ...item, content: e.target.value }))} maxLength={20_000} spellCheck={false} placeholder="输入一条或多行命令，仅收藏与复制" />
        <Button variant={draft.favorite ? 'secondary' : 'plain'} onClick={() => setDraft(item => ({ ...item, favorite: !item.favorite }))}>{draft.favorite ? '★ 已标记收藏' : '☆ 标记收藏'}</Button>
      </section>
    </div>
  </WorkbenchLayout>
}
