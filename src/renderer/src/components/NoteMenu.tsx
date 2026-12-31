// 侧栏、标签页和首页共用笔记菜单，各入口按可用操作传入回调。
import { ArrowDown, ArrowUp, BellPlus, BookmarkPlus, ClipboardCopy, ClipboardPaste, Columns2, Copy, Crosshair, FilePlus2, FileText, Folder, Link2, Lock, LockOpen, Pencil, Pin, ShieldCheck, ShieldOff, Star, Trash2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { NoteSummary } from '@shared/types'
import { shortcut } from '../data/shortcuts'
import { Icon, MenuItem, MenuSeparator } from '../ui'

export interface NoteMenuContext {
  open?: () => void
  openInTab?: () => void
  openBeside?: () => void
  createNote?: () => void
  locateInTree?: () => void
  rename?: () => void
  pin: () => void
  favorite: () => void
  toggleLock?: () => void
  toggleSecret?: () => void
  relock?: () => void
  copyLink?: () => void
  copyFile?: () => void
  copyFileShortcut?: string
  pasteImport?: () => void
  duplicate: () => void
  saveTemplate?: () => void
  moveUp?: () => void
  moveUpDisabled?: boolean
  moveDown?: () => void
  moveDownDisabled?: boolean
  move?: () => void
  remind?: () => void
  remove: () => void
}

export function buildNoteMenu(
  note: Pick<NoteSummary, 'isPinned' | 'isFavorite'> & { isLocked?: boolean; noteKind?: 'standard' | 'secret' },
  context: NoteMenuContext
) {
  const groups: Array<Array<{ label: string; glyph: LucideIcon; run?: () => void; shortcut?: string; danger?: boolean; disabled?: boolean }>> = [
    [
      { label: '打开', glyph: FileText, run: context.open },
      { label: '在新标签页打开', glyph: FileText, shortcut: shortcut('openInTab'), run: context.openInTab },
      { label: '在右侧对照查看', glyph: Columns2, run: context.openBeside },
      { label: '新建笔记', glyph: FilePlus2, run: context.createNote },
      { label: '在目录中定位', glyph: Crosshair, run: context.locateInTree }
    ],
    [
      { label: '重命名', glyph: Pencil, shortcut: 'F2', run: context.rename },
      { label: note.isPinned ? '取消固定' : '固定笔记', glyph: Pin, shortcut: shortcut('listPin'), run: context.pin },
      { label: note.isFavorite ? '取消收藏' : '收藏笔记', glyph: Star, shortcut: shortcut('listFavorite'), run: context.favorite },
      { label: '重新上锁', glyph: Lock, run: context.relock },
      { label: note.isLocked ? '取消加锁' : '锁定笔记', glyph: note.isLocked ? LockOpen : Lock, run: context.toggleLock },
      { label: note.noteKind === 'secret' ? '转为普通笔记' : '转为密码文档（AI 不可见）', glyph: note.noteKind === 'secret' ? ShieldOff : ShieldCheck, run: context.toggleSecret }
    ],
    [
      { label: '复制双链', glyph: Link2, run: context.copyLink },
      { label: '复制 MD 文件', glyph: ClipboardCopy, shortcut: context.copyFileShortcut, run: context.copyFile },
      { label: '粘贴导入文件', glyph: ClipboardPaste, run: context.pasteImport },
      { label: '创建副本', glyph: Copy, run: context.duplicate },
      { label: '存为模板', glyph: BookmarkPlus, run: context.saveTemplate }
    ],
    [
      { label: '上移', glyph: ArrowUp, run: context.moveUp, disabled: context.moveUpDisabled },
      { label: '下移', glyph: ArrowDown, run: context.moveDown, disabled: context.moveDownDisabled },
      { label: '移动到…', glyph: Folder, run: context.move },
      { label: '设提醒…', glyph: BellPlus, run: context.remind }
    ],
    [{ label: '移到废纸篓', glyph: Trash2, shortcut: shortcut('listDelete'), run: context.remove, danger: true }]
  ]
  return groups.map((group) => group.filter((item) => item.run)).filter((group) => group.length > 0)
}

export function NoteMenuItems({
  note,
  context
}: {
  note: Pick<NoteSummary, 'isPinned' | 'isFavorite'> & { isLocked?: boolean; noteKind?: 'standard' | 'secret' }
  context: NoteMenuContext
}) {
  return buildNoteMenu(note, context).map((group, index) => (
    <div key={group[0].label} role="group">
      {index > 0 && <MenuSeparator />}
      {group.map(({ label, glyph, shortcut: keys, run, danger, disabled }) => (
        <MenuItem key={label} label={label} icon={<Icon as={glyph} size="sm" />} shortcut={keys} danger={danger} disabled={disabled} onSelect={run!} />
      ))}
    </div>
  ))
}
