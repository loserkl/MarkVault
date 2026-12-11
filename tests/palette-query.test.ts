// 查询中的标签使用交集匹配，也支持按父目录筛选。
import { describe, expect, it } from 'vitest'
import type { Folder, NoteSummary } from '../src/shared/types'
import { matchNoteFilters, parsePaletteQuery } from '../src/renderer/src/utils/paletteQuery'

describe('palette query', () => {
  it('separates full-text query, tags, folder and supported flags', () => {
    expect(parsePaletteQuery(' 上线 #SQL /"日常 工作" #周报 is:pinned is:task is:unknown ')).toEqual({
      text: '上线 is:unknown', tags: ['SQL', '周报'], folder: '日常 工作', flags: new Set(['pinned', 'task']), commandOnly: false
    })
    expect(parsePaletteQuery('> 导出 #原文').text).toBe('导出 #原文')
  })

  it('matches tags with AND semantics, flags and ancestor folders', () => {
    const note = { id: 'note', folderId: 'child', tags: [{ name: 'SQL' }, { name: '周报' }], isPinned: true, isFavorite: false, isDeleted: false } as NoteSummary
    const folders = [{ id: 'child', name: '系统', parentId: 'parent' }, { id: 'parent', name: '日常记录', parentId: null }] as Folder[]
    expect(matchNoteFilters(note, parsePaletteQuery('#sql #周报 /日常 is:pinned is:task'), folders, new Set(['note']))).toBe(true)
    expect(matchNoteFilters(note, parsePaletteQuery('#sql #不存在'), folders)).toBe(false)
    expect(matchNoteFilters(note, parsePaletteQuery('is:fav'), folders)).toBe(false)
    expect(matchNoteFilters(note, parsePaletteQuery('/其他'), folders)).toBe(false)
    expect(matchNoteFilters(note, parsePaletteQuery('is:task'), folders)).toBe(false)
  })
})
