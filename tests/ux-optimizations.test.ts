import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'
import { buildFolderHierarchy, getFolderAncestorIds } from '../src/renderer/src/utils/folders'
import {
  buildOutlineTree,
  getVisibleOutlineNodes,
  resolveVisibleActiveIndex
} from '../src/renderer/src/utils/outline'
import type { Folder } from '../src/shared/types'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `markvault-ux-${prefix}-`))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!
    try {
      fs.rmSync(d, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
})

describe('UX Optimizations: Search, Sorting & Folder Hierarchy', () => {
  it('matches short 1-2 char queries against attached tag names as well as title/body', () => {
    const dir = makeTempDir('short-tag-search')
    const db = new VaultDatabase(path.join(dir, 'notes.sqlite'))
    try {
      const note = db.createNote({
        title: 'Sprint 12 复盘',
        contentMd: '本周主要推进了渲染性能优化。'
      })
      const t1 = db.createOrGetTag('周报')
      const t2 = db.createOrGetTag('AI')
      db.addTagToNote(note.id, t1.id)
      db.addTagToNote(note.id, t2.id)

      const zhTagRes = db.searchNotes('周报')
      expect(zhTagRes.map((r) => r.note.id)).toContain(note.id)

      const enTagRes = db.searchNotes('ai')
      expect(enTagRes.map((r) => r.note.id)).toContain(note.id)

      const listFiltered = db.listNotes({ search: '周报' })
      expect(listFiltered.map((n) => n.id)).toContain(note.id)
    } finally {
      db.close()
    }
  })

  it('supports multi-word whitespace-separated AND search across non-adjacent tokens', () => {
    const dir = makeTempDir('multi-word-search')
    const db = new VaultDatabase(path.join(dir, 'notes.sqlite'))
    try {
      const matchNote = db.createNote({
        title: '季度架构会议记录',
        contentMd: '参会人员讨论了存储引擎方案。\n\n最终结论：采用本地 SQLite + Git 同步。'
      })
      const partialNote = db.createNote({
        title: '季度架构会议议程',
        contentMd: '待讨论议题列表，暂无最终决定。'
      })

      const res = db.searchNotes('会议 结论')
      expect(res.map((r) => r.note.id)).toContain(matchNote.id)
      expect(res.map((r) => r.note.id)).not.toContain(partialNote.id)

      const mixedShort = db.searchNotes('SQLite 结论')
      expect(mixedShort.map((r) => r.note.id)).toContain(matchNote.id)
    } finally {
      db.close()
    }
  })

  it('sorts notes by title ascending and descending consistently via sortDir', () => {
    const dir = makeTempDir('sort-title-dir')
    const db = new VaultDatabase(path.join(dir, 'notes.sqlite'))
    try {
      db.createNote({ title: 'Charlie', contentMd: '' })
      db.createNote({ title: 'Alpha', contentMd: '' })
      db.createNote({ title: 'Bravo', contentMd: '' })

      const asc = db
        .listNotes({ sortBy: 'title', sortDir: 'asc' })
        .map((n) => n.title)
        .filter((t) => ['Alpha', 'Bravo', 'Charlie'].includes(t))
      const desc = db
        .listNotes({ sortBy: 'title', sortDir: 'desc' })
        .map((n) => n.title)
        .filter((t) => ['Alpha', 'Bravo', 'Charlie'].includes(t))

      expect(asc).toEqual(['Alpha', 'Bravo', 'Charlie'])
      expect(desc).toEqual(['Charlie', 'Bravo', 'Alpha'])
    } finally {
      db.close()
    }
  })

  it('builds hierarchical folder labels and resolves ancestor chains safely', () => {
    const folders: Folder[] = [
      { id: 'f-root-b', name: '项目', parentId: null, sortOrder: 0, createdAt: 1, updatedAt: 1, updatedBy: 'test', isDeleted: false },
      { id: 'f-root-a', name: '工作', parentId: null, sortOrder: 0, createdAt: 1, updatedAt: 1, updatedBy: 'test', isDeleted: false },
      { id: 'f-child', name: '前端', parentId: 'f-root-a', sortOrder: 0, createdAt: 1, updatedAt: 1, updatedBy: 'test', isDeleted: false },
      { id: 'f-leaf', name: '性能优化', parentId: 'f-child', sortOrder: 0, createdAt: 1, updatedAt: 1, updatedBy: 'test', isDeleted: false }
    ]

    const items = buildFolderHierarchy(folders)
    const leaf = items.find((i) => i.folder.id === 'f-leaf')
    expect(leaf).toBeDefined()
    expect(leaf?.depth).toBe(2)
    expect(leaf?.pathLabel).toBe('工作 / 前端 / 性能优化')

    expect(new Set(getFolderAncestorIds(folders, 'f-leaf'))).toEqual(
      new Set(['f-root-a', 'f-child', 'f-leaf'])
    )
    expect(getFolderAncestorIds(folders, null)).toEqual([])

    // Cycle safety check
    const cyclic: Folder[] = [
      { id: 'a', name: 'A', parentId: 'b', sortOrder: 0, createdAt: 1, updatedAt: 1, updatedBy: 'test', isDeleted: false },
      { id: 'b', name: 'B', parentId: 'a', sortOrder: 0, createdAt: 1, updatedAt: 1, updatedBy: 'test', isDeleted: false }
    ]
    expect(getFolderAncestorIds(cyclic, 'a').length).toBeLessThanOrEqual(2)
  })

  it('builds collapsible outline tree with normalized depths, task badges, filter, and active fallback', () => {
    const headings = [
      { id: 'h0', level: 1, text: '部署手册', line: 0 },
      { id: 'h1', level: 2, text: '第4步：逐模块刷历史数据', line: 10 },
      { id: 'h2', level: 3, text: '4.1 模块一：金蝶云星空', line: 20 },
      { id: 'h3', level: 4, text: '[ ] 4.1.1 采购单 (k3cloud)', line: 30 },
      { id: 'h4', level: 4, text: '[x] 4.1.2 采购退单', line: 40 },
      { id: 'h5', level: 2, text: '第5步：收尾验证', line: 50 }
    ]

    const nodes = buildOutlineTree(headings)
    expect(nodes.map((n) => n.depth)).toEqual([0, 1, 2, 3, 3, 1])
    expect(nodes[1].hasChildren).toBe(true)
    expect(nodes[1].descendantCount).toBe(3)
    expect(nodes[2].descendantCount).toBe(2)
    expect(nodes[3].taskState).toBe('unchecked')
    expect(nodes[3].displayText).toBe('4.1.1 采购单 (k3cloud)')
    expect(nodes[4].taskState).toBe('checked')
    expect(nodes[4].displayText).toBe('4.1.2 采购退单')

    // Folding "4.1 模块一" hides its two children but keeps siblings visible
    const folded = new Set<number>([2])
    const visibleFolded = getVisibleOutlineNodes(nodes, folded, '')
    expect(visibleFolded.map((n) => n.index)).toEqual([0, 1, 2, 5])

    // Active index inside folded branch maps cleanly to the collapsed ancestor
    expect(resolveVisibleActiveIndex(nodes, 3, folded)).toBe(2)
    expect(resolveVisibleActiveIndex(nodes, 5, folded)).toBe(5)

    // Filtering searches through collapsed sections using multi-token AND matching
    const filtered = getVisibleOutlineNodes(nodes, folded, '采购 k3cloud')
    expect(filtered.map((n) => n.index)).toEqual([3])
  })
})
