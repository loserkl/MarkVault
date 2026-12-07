import { BellPlus, BookmarkPlus, Copy, FileText, Folder, Link2, Pin, Star, Trash2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { NoteSummary } from '@shared/types'
import { shortcut } from '../data/shortcuts'
import { Icon, MenuItem, MenuSeparator } from '../ui'

export interface NoteMenuContext {
  open?: () => void
  openInTab?: () => void
  pin: () => void
  favorite: () => void
  copyLink?: () => void
  duplicate: () => void
  saveTemplate?: () => void
  move?: () => void
  remind?: () => void
  remove: () => void
}

export function buildNoteMenu(note: Pick<NoteSummary, 'isPinned' | 'isFavorite'>, context: NoteMenuContext) {
  const groups: Array<Array<{ label: string; glyph: LucideIcon; run?: () => void; shortcut?: string; danger?: boolean }>> = [
    [
      { label: '打开', glyph: FileText, run: context.open },
      { label: '在新标签页打开', glyph: FileText, shortcut: shortcut('openInTab'), run: context.openInTab }
    ],
    [
      { label: note.isPinned ? '取消固定' : '固定笔记', glyph: Pin, shortcut: shortcut('listPin'), run: context.pin },
      { label: note.isFavorite ? '取消收藏' : '收藏笔记', glyph: Star, shortcut: shortcut('listFavorite'), run: context.favorite }
    ],
    [
      { label: '复制双链', glyph: Link2, run: context.copyLink },
      { label: '创建副本', glyph: Copy, run: context.duplicate },
      { label: '存为模板', glyph: BookmarkPlus, run: context.saveTemplate }
    ],
    [
      { label: '移动到…', glyph: Folder, run: context.move },
      { label: '设提醒…', glyph: BellPlus, run: context.remind }
    ],
    [{ label: '移到废纸篓', glyph: Trash2, shortcut: shortcut('listDelete'), run: context.remove, danger: true }]
  ]
  return groups.map((group) => group.filter((item) => item.run)).filter((group) => group.length > 0)
}

export function NoteMenuItems({ note, context }: { note: Pick<NoteSummary, 'isPinned' | 'isFavorite'>; context: NoteMenuContext }) {
  return buildNoteMenu(note, context).map((group, index) => (
    <div key={group[0].label} role="group">
      {index > 0 && <MenuSeparator />}
      {group.map(({ label, glyph, shortcut: keys, run, danger }) => (
        <MenuItem key={label} label={label} icon={<Icon as={glyph} size="sm" />} shortcut={keys} danger={danger} onSelect={run!} />
      ))}
    </div>
  ))
}
