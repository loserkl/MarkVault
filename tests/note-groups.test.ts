// 验证本地日期分组、置顶优先和未来时间处理。
import { describe, expect, it } from 'vitest'
import { groupNotesByDate } from '../src/renderer/src/utils/noteGroups'

const now = new Date(2026, 11, 7, 12).getTime()
const day = (offset: number, hour = 0) => new Date(2026, 11, 7 + offset, hour).getTime()
const note = (id: string, updatedAt: number, isPinned = false, createdAt = updatedAt) =>
  ({ id, updatedAt, createdAt, isPinned })

describe('groupNotesByDate', () => {
  it('groups by local calendar dates, placing pinned notes first', () => {
    const notes = [
      note('older', day(-8)),
      note('today', day(0)),
      note('week-boundary', day(-7)),
      note('yesterday', day(-1, 23)),
      note('pinned-old', day(-20), true),
      note('today-later', day(0, 15)),
      note('week', day(-2)),
      note('pinned-new', day(0), true)
    ]
    expect(groupNotesByDate(notes, now).map(g => [g.id, g.notes.map(n => n.id)])).toEqual([
      ['pinned', ['pinned-old', 'pinned-new']],
      ['today', ['today', 'today-later']],
      ['yesterday', ['yesterday']],
      ['week', ['week-boundary', 'week']],
      ['older', ['older']]
    ])
  })

  it('uses creation dates when sorting by creation and omits empty groups', () => {
    const notes = [note('created-yesterday', day(0), false, day(-1))]
    expect(groupNotesByDate(notes, now, 'created_at').map(g => g.id)).toEqual(['yesterday'])
    expect(groupNotesByDate(notes, now).map(g => g.id)).toEqual(['today'])
    expect(groupNotesByDate([], now)).toEqual([])
  })

  it('does not mutate input or group future dates as today', () => {
    const notes = Object.freeze([note('future', day(1)), note('today', day(0))])
    expect(groupNotesByDate(notes, now).map(g => g.notes.map(n => n.id))).toEqual([['today'], ['future']])
    expect(notes.map(n => n.id)).toEqual(['future', 'today'])
  })
})
