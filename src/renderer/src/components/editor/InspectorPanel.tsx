// 检查器按页签记住滚动位置，切回后恢复阅读位置。
import { CloseButton } from '../../ui'
import { Checkbox } from '../../ui'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Copy, FileText, Link2 } from 'lucide-react'
import type { Folder, Note, NoteSummary, ReminderItem, Tag } from '@shared/types'
import { formatRelativeTime, formatDateTime } from '../../utils/format'
import { buildFolderHierarchy } from '../../utils/folders'
import { formatWikiLinkDisplay } from '@shared/wikiLinks'
import { extractWikiLinks } from '../../utils/wikiLinks'
import { fetchWikiPreview } from '../../utils/wikiPreviewCache'
import { readingMinutes } from '../../utils/reading'
import { usePref } from '../../utils/prefs'
import { Button, DropdownSelect, EmptyState, IconButton, SegmentedControl, Skeleton, Switch, TagPill, TextField, Tooltip, useDelayedLoading, useToast } from '../../ui'
import { OutlinePanel, type TocHeading } from './OutlinePanel'
import type { SectionMoveDirection } from '../../utils/sectionMove'
import type { HeadingNumberingMode } from '@shared/headingNumbering'

interface InspectorProps {
  open?: boolean
  note: Note | null
  folders: Folder[]
  tags: Tag[]
  headings: TocHeading[]
  activeHeadingIndex: number
  canMoveSections?: boolean
  backlinks: NoteSummary[]
  onJumpHeading: (heading: TocHeading, index: number) => void
  onMoveSection?: (headingIndex: number, direction: SectionMoveDirection) => void
  onCopySectionContent?: (headingIndex: number, heading: TocHeading) => void
  onCopySectionLink?: (heading: TocHeading) => void
  onExtractSectionToNote?: (headingIndex: number, heading: TocHeading) => void
  onNumberHeadings?: (mode: HeadingNumberingMode) => void
  onSelectNote: (id: string) => void
  onOpenWikiLink: (title: string) => Promise<void>
  onCopyWikiLink?: (title: string) => void
  onChangeFolder: (folderId: string | null) => void
  onAddTag: (id: string, name: string) => Promise<void>
  onRemoveTag: (id: string, tagId: string) => Promise<void>
  onTogglePin: (note: Note) => void
  onToggleFavorite: (note: Note) => void
  onOpenHistory: () => void
  onOpenReminder?: () => void
  onDuplicate: (id: string) => Promise<void>
  onSaveTemplate?: (id: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onClose: () => void
  ai?: ReactNode
  relatedNotes?: ReactNode
}

function LinkList({ open = true, note, backlinks, onSelectNote, onOpenWikiLink, onCopyWikiLink }: Pick<InspectorProps, 'open' | 'note' | 'backlinks' | 'onSelectNote' | 'onOpenWikiLink' | 'onCopyWikiLink'>) {
  const links = useMemo(() => extractWikiLinks(note?.contentMd ?? ''), [note?.contentMd])
  const linkKey = useMemo(() => links.map((l) => l.title).join('\0'), [links])
  const linksRef = useRef(links)
  linksRef.current = links
  const [targets, setTargets] = useState<Record<string, NoteSummary | null | 'error'>>({})
  const toast = useToast()
  useEffect(() => {
    if (!open) return
    let current = true
    const list = linksRef.current
    if (list.length === 0) {
      setTargets({})
      return
    }
    const timer = window.setTimeout(() => {
      void Promise.all(list.map(async (link) => {
        try {
          return [link.title, await fetchWikiPreview(link.title)] as const
        } catch {
          return [link.title, 'error'] as const
        }
      })).then((entries) => {
        if (current) setTargets(Object.fromEntries(entries))
      })
    }, 150)
    return () => {
      current = false
      window.clearTimeout(timer)
    }
  }, [open, linkKey, note?.id])

  const hasAny = links.length > 0 || backlinks.length > 0

  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto mv-thin-scroll p-3 text-body">
      {hasAny ? (
        <>
          <section>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="text-caption font-semibold text-secondary">反向链接 <span className="text-tertiary tabular-nums">{backlinks.length}</span></h3>
              {note && onCopyWikiLink && <IconButton size="xs" label="复制当前笔记双链" onClick={() => onCopyWikiLink(note.title)}><Copy size={14} strokeWidth={1.75} /></IconButton>}
            </div>
            {backlinks.length > 0 ? (
              <div className="space-y-1.5">
                {backlinks.map((item) => (
                  <button key={item.id} type="button" className="mv-card mv-keyboard-focus block w-full p-2.5 text-left transition-[border-color,box-shadow] duration-[var(--mv-dur-fast)] hover:border-accent hover:shadow-card-hover" onClick={() => onSelectNote(item.id)}>
                    <strong className="block truncate">{item.title}</strong>
                    <span className="block truncate text-caption text-tertiary">{item.summary || '打开笔记'}</span>
                    <span className="text-caption text-tertiary tabular-nums">{formatRelativeTime(item.updatedAt)}</span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-caption text-tertiary">暂无其他笔记引用此篇</p>
            )}
          </section>
          <section>
            <h3 className="mb-2 text-caption font-semibold text-secondary">出链 <span className="text-tertiary tabular-nums">{links.length}</span></h3>
            {links.length > 0 ? (
              <div className="space-y-1.5">
                {links.map((link) => {
                  const target = targets[link.title]
                  return <button data-composite-row key={link.title} type="button" className="mv-keyboard-focus flex w-full items-center gap-2 rounded-lg bg-subtle px-2.5 py-2 text-left hover:bg-subtle-hover" disabled={target === undefined || target === 'error'}
                    onClick={() => target && target !== 'error' && !link.heading ? onSelectNote(target.id) : void onOpenWikiLink(link.title).catch((error) => toast({ kind: 'error', message: `打开链接失败：${String(error)}，请重试` }))}>
                    <Link2 size={14} strokeWidth={1.75} className="shrink-0 text-accent" />
                    <span className={`min-w-0 flex-1 truncate ${target === null ? 'italic text-tertiary' : ''}`}>{link.alias || formatWikiLinkDisplay(link.title)}</span>
                    {target === null && <span className="text-caption text-tertiary">未创建</span>}
                    {target === undefined && <span className="text-caption text-tertiary">查询中</span>}
                    {target === 'error' && <span className="text-caption text-danger">查询失败</span>}
                  </button>
                })}
              </div>
            ) : (
              <p className="text-caption text-tertiary">当前笔记未引用其他笔记</p>
            )}
          </section>
        </>
      ) : (
        <EmptyState compact icon={<Link2 size={28} strokeWidth={1.75} />} title="暂无笔记链接" description="输入 [[ 可以链接到其他笔记" />
      )}
    </div>
  )
}

function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex min-h-8 items-start gap-2 py-1.5"><span className="w-[74px] shrink-0 whitespace-nowrap pt-0.5 text-caption leading-5 text-tertiary">{label}</span><div className="min-w-0 flex-1 text-body break-words">{children}</div></div>
}

function NoteInfo({ open = true, note, folders, tags, onChangeFolder, onAddTag, onRemoveTag, onTogglePin, onToggleFavorite, onOpenHistory, onOpenReminder, onDuplicate, onSaveTemplate, onDelete }: Omit<InspectorProps, 'headings' | 'activeHeadingIndex' | 'canMoveSections' | 'backlinks' | 'onJumpHeading' | 'onMoveSection' | 'onSelectNote' | 'onOpenWikiLink' | 'onCopyWikiLink' | 'onClose' | 'ai'> & { note: Note }) {
  const [reminders, setReminders] = useState<ReminderItem[]>([])
  const [loading, setLoading] = useState(true)
  const [tagName, setTagName] = useState('')
  const [goal, setGoal] = usePref(`goal:${note.id}`)
  const toast = useToast()
  const skeleton = useDelayedLoading(loading)
  const folderOptions = useMemo(() => [
    { value: '', label: '根目录' },
    ...buildFolderHierarchy(folders).map(({ folder, pathLabel }) => ({ value: folder.id, label: pathLabel }))
  ], [folders])
  useEffect(() => {
    if (!open) return
    let current = true
    const reload = async () => {
      try {
        const items = await window.api.listReminders({ includeDone: true })
        if (current) setReminders(items.filter((item) => item.noteId === note.id))
      } catch (error) {
        if (current) toast({ kind: 'error', message: `读取提醒失败：${String(error)}，请重试` })
      } finally {
        if (current) setLoading(false)
      }
    }
    setLoading(true)
    setReminders([])
    void reload()
    const stop = window.api.onRemindersChanged(reload)
    return () => { current = false; stop() }
  }, [open, note.id, toast])

  const attempt = async (operation: () => Promise<unknown>) => {
    try { await operation() } catch (error) {
      toast({ kind: 'error', message: `操作失败：${error instanceof Error ? error.message : String(error)}，请重试` })
    }
  }
  const percent = goal ? Math.min(100, Math.round(note.wordCount / goal * 100)) : 0

  return (
    <div className="mv-fade-in min-h-0 flex-1 overflow-y-auto mv-thin-scroll p-3">
      <InfoRow label="创建时间">{formatDateTime(note.createdAt)}</InfoRow>
      <InfoRow label="修改时间"><Tooltip label={formatDateTime(note.updatedAt)}><span>{formatRelativeTime(note.updatedAt)}</span></Tooltip></InfoRow>
      <InfoRow label="设备">{note.updatedBy || '—'}</InfoRow>
      <InfoRow label="字数 / 阅读"><span className="tabular-nums">{note.wordCount.toLocaleString()} 字 · 约 {readingMinutes(note.wordCount)} 分钟</span></InfoRow>
      <InfoRow label="版本">{note.revision} · <Button variant="link" size="xs" className="text-caption" onClick={onOpenHistory}>历史版本</Button></InfoRow>
      <div className="my-2 border-t border-separator" />
      <InfoRow label="文件夹">
        {note.isDeleted ? folderOptions.find((option) => option.value === note.folderId)?.label || '根目录' :
          <DropdownSelect options={folderOptions} value={note.folderId || ''} onChange={(value) => onChangeFolder(value || null)} searchable size="sm" />}
      </InfoRow>
      <InfoRow label="标签">
        <div className="flex flex-wrap gap-1">
          {note.tags.map((tag) => <TagPill key={tag.id} tag={tag} onRemove={note.isDeleted ? undefined : () => void attempt(() => onRemoveTag(note.id, tag.id))} />)}
        </div>
        {!note.isDeleted && (
          <form className="mt-2 flex items-center gap-1.5" onSubmit={(event) => {
            event.preventDefault()
            const name = tagName.trim()
            if (!name) return
            void attempt(async () => { await onAddTag(note.id, name); setTagName('') })
          }}>
            <div className="min-w-0 flex-1">
              <TextField controlSize="sm" aria-label="添加标签" value={tagName} placeholder="添加标签" list="mv-inspector-tags" onChange={(event) => setTagName(event.target.value)} />
            </div>
            <datalist id="mv-inspector-tags">{tags.filter((tag) => !note.tags.some((item) => item.id === tag.id)).map((tag) => <option key={tag.id} value={tag.name} />)}</datalist>
            <Button type="submit" size="sm" variant="secondary" disabled={!tagName.trim()}>添加</Button>
          </form>
        )}
      </InfoRow>
      <InfoRow label="提醒">
        {skeleton && <Skeleton className="h-7" />}
        {reminders.map((item) => <label key={item.id} className="mb-2 flex items-start gap-1.5">
          <Checkbox className="mt-0.5 shrink-0" aria-label={item.title} checked={item.isDone} onChange={(event) => {
            const done = event.target.checked
            setReminders((previous) => previous.map((reminder) => reminder.id === item.id ? { ...reminder, isDone: done } : reminder))
            void attempt(async () => {
              try { await window.api.toggleReminderDone(item.id, done) } catch (error) {
                setReminders((previous) => previous.map((reminder) => reminder.id === item.id ? item : reminder))
                throw error
              }
            })
          }} /><span className="min-w-0 flex-1"><span className={`block truncate ${item.isDone ? 'line-through text-tertiary' : ''}`}>{item.title}</span><span className="text-caption text-tertiary">{item.remindAt ? formatDateTime(item.remindAt) : '无具体时间'}</span></span>
        </label>)}
        {!note.isDeleted && onOpenReminder && <Button variant="link" size="xs" className="text-caption" onClick={onOpenReminder}>+ 为此笔记设提醒</Button>}
      </InfoRow>
      <InfoRow label="写作目标">
        <TextField type="number" controlSize="sm" min={1} step={1} aria-label="目标字数" placeholder="无目标" value={goal || ''} onChange={(event) => {
          const value = Number(event.target.value)
          if (Number.isSafeInteger(value) && value >= 0) setGoal(value)
        }} />
        {!!goal && <><div className="mt-2 h-1 overflow-hidden rounded-full bg-subtle"><div className="h-full w-full origin-left rounded-full bg-accent transition-transform duration-[var(--mv-dur-base)]" style={{ transform: `scaleX(${Math.max(0, Math.min(1, percent / 100))})` }} /></div><p className="mt-1 text-caption text-tertiary tabular-nums">{note.wordCount} / {goal} 字 · {percent}%</p></>}
        <p className="mt-1 text-caption text-tertiary">仅在本机保存</p>
      </InfoRow>
      <label className={`flex min-h-8 items-center gap-2 py-1.5 select-none ${note.isDeleted ? 'cursor-default' : 'cursor-pointer'}`}>
        <span className="w-[74px] shrink-0 whitespace-nowrap text-caption leading-5 text-tertiary">固定</span>
        <Switch ariaLabel="固定笔记" disabled={note.isDeleted} checked={note.isPinned} onChange={() => onTogglePin(note)} />
      </label>
      <label className={`flex min-h-8 items-center gap-2 py-1.5 select-none ${note.isDeleted ? 'cursor-default' : 'cursor-pointer'}`}>
        <span className="w-[74px] shrink-0 whitespace-nowrap text-caption leading-5 text-tertiary">收藏</span>
        <Switch ariaLabel="收藏笔记" disabled={note.isDeleted} checked={note.isFavorite} onChange={() => onToggleFavorite(note)} />
      </label>
      {!note.isDeleted && <div className="mt-3 flex flex-col items-start gap-1 border-t border-separator pt-3">
        <Button size="sm" variant="plain" onClick={() => void attempt(() => onDuplicate(note.id))}>创建副本</Button>
        {onSaveTemplate && <Button size="sm" variant="plain" onClick={() => void attempt(() => onSaveTemplate(note.id))}>存为模板</Button>}
        <Button variant="danger" size="sm" type="button" onClick={() => void attempt(async () => {
          await onDelete(note.id)
        })}>移到废纸篓</Button>
      </div>}
    </div>
  )
}

export const InspectorPanel = memo(function InspectorPanel(props: InspectorProps) {
  const [tab, setTab] = usePref('inspectorTab')
  const ref = useRef<HTMLElement>(null)
  const positions = useRef(new Map<string, number>())
  useEffect(() => {
    const frame = requestAnimationFrame(() => { const scroll = Array.from(ref.current?.querySelectorAll<HTMLElement>('.overflow-y-auto') ?? []).find((el) => el.getClientRects().length); if (scroll) scroll.scrollTop = positions.current.get(tab) ?? 0 })
    return () => cancelAnimationFrame(frame)
  }, [tab])
  return (
    <aside ref={ref} onScrollCapture={(event) => { if (event.target instanceof HTMLElement) positions.current.set(tab, event.target.scrollTop) }} className="flex h-full w-full flex-col overflow-hidden border-l border-separator bg-window">
      <div className="flex h-[var(--mv-tab-height)] shrink-0 items-center gap-2 border-b border-separator px-2.5 bg-chrome">
        <SegmentedControl size="sm" label="检查器" fullWidth value={tab} onChange={setTab} className="min-w-0 flex-1"
          options={[{ value: 'outline', label: '大纲' }, { value: 'links', label: '链接' }, { value: 'info', label: '信息' }, { value: 'ai', label: 'AI' }]} />
        <CloseButton size="xs" label="收起检查器" onClick={props.onClose} />
      </div>
      {tab === 'outline' && (
        <div className="mv-fade-in min-h-0 flex-1 flex flex-col overflow-hidden">
          <OutlinePanel embedded noteId={props.note?.id} wordCount={props.note?.wordCount || 0}
            headings={props.headings} activeHeadingIndex={props.activeHeadingIndex}
            canMoveSections={props.canMoveSections} onJumpHeading={props.onJumpHeading}
            onMoveSection={props.onMoveSection}
            onCopySectionContent={props.onCopySectionContent}
            onCopySectionLink={props.onCopySectionLink}
            onExtractSectionToNote={props.onExtractSectionToNote}
            onNumberHeadings={props.onNumberHeadings} />
        </div>
      )}
      {tab === 'links' && (
        <div className="mv-fade-in min-h-0 flex-1 overflow-y-auto mv-thin-scroll">
          <LinkList {...props} />
          {props.relatedNotes && <div className="px-3 pb-3">{props.relatedNotes}</div>}
        </div>
      )}
      {tab === 'info' && (props.note ? <NoteInfo {...props} note={props.note} key={props.note.id} /> : <div className="mv-fade-in flex-1 flex flex-col justify-center"><EmptyState compact icon={<FileText size={28} strokeWidth={1.75} />} title="打开笔记查看信息" /></div>)}
      {props.ai && <div className={`min-h-0 flex-1 ${tab === 'ai' ? 'flex flex-col' : 'hidden'}`}>{props.ai}</div>}
    </aside>
  )
}, (prev, next) => {
  // Skip parent-driven re-renders while the inspector drawer is closed (AI streaming still updates via internal state).
  if (!prev.open && !next.open) return true
  const keys = Object.keys(next) as Array<keyof InspectorProps>
  if (keys.length !== Object.keys(prev).length) return false
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i]
    if (!Object.is(prev[k], next[k])) return false
  }
  return true
})
