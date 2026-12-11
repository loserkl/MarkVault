// 日期分组使用本地日界线，置顶笔记单独排列。
import type { NoteSummary } from '@shared/types'

export type NoteDateSort = 'updated_at' | 'created_at'

type DatedNote = Pick<NoteSummary, 'isPinned' | 'updatedAt' | 'createdAt'>

export interface NoteDateGroup<T> {
  id: 'pinned' | 'today' | 'yesterday' | 'week' | 'older'
  label: string
  notes: T[]
}

export function groupNotesByDate<T extends DatedNote>(
  notes: readonly T[],
  now = Date.now(),
  sortBy: NoteDateSort = 'updated_at'
): NoteDateGroup<T>[] {
  const midnight = new Date(now)
  midnight.setHours(0, 0, 0, 0)
  const boundary = (days: number) => {
    const date = new Date(midnight)
    date.setDate(date.getDate() + days)
    return date.getTime()
  }

  const today = midnight.getTime()
  const tomorrow = boundary(1)
  const yesterday = boundary(-1)
  const week = boundary(-7)
  const groups: NoteDateGroup<T>[] = [
    { id: 'pinned', label: '已固定', notes: [] },
    { id: 'today', label: '今天', notes: [] },
    { id: 'yesterday', label: '昨天', notes: [] },
    { id: 'week', label: '近 7 天', notes: [] },
    { id: 'older', label: '更早', notes: [] }
  ]

  for (const note of notes) {
    const time = sortBy === 'created_at' ? note.createdAt : note.updatedAt
    const index = note.isPinned
      ? 0
      : time >= today && time < tomorrow
        ? 1
        : time >= yesterday && time < today
          ? 2
          : time >= week && time < yesterday
            ? 3
            : 4
    groups[index].notes.push(note)
  }

  return groups.filter(group => group.notes.length > 0)
}
