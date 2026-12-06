import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'

const tmpDirs: string[] = []

function createTempVault(): VaultDatabase {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-insights-'))
  tmpDirs.push(dir)
  return new VaultDatabase(dir, 'TestDevice', { deferStartupBackup: true })
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop()!
    fs.rmSync(d, { recursive: true, force: true })
  }
})

describe('Vault Insights, Cross-Note Task Aggregator & Custom Templates', () => {
  it('computes 16-week writing heatmap, streak, word totals, and top tags accurately', () => {
    const db = createTempVault()
    try {
      const n1 = db.createNote({
        title: '架构设计文档',
        contentMd: '# 架构\n\n本地优先 Markdown 知识库设计文档正文内容。'
      })
      const tag = db.createOrGetTag('架构')
      db.addTagToNote(n1.id, tag.id)

      const insights = db.getWritingInsights(112)
      expect(insights.heatmap.length).toBe(112)
      expect(insights.totalNotes).toBeGreaterThanOrEqual(1)
      expect(insights.totalWords).toBeGreaterThan(0)
      expect(insights.currentStreak).toBeGreaterThanOrEqual(1)
      expect(insights.activeDays).toBeGreaterThanOrEqual(1)
      expect(insights.topTags.some((t) => t.name === '架构' && t.count === 1)).toBe(true)

      const todayCell = insights.heatmap[insights.heatmap.length - 1]
      expect(todayCell.count).toBeGreaterThanOrEqual(1)
      expect(todayCell.notes.some((n) => n.id === n1.id)).toBe(true)
    } finally {
      db.close()
    }
  })

  it('aggregates Markdown checkboxes across notes, skips code fences, and toggles lines in place', () => {
    const db = createTempVault()
    try {
      const note = db.createNote({
        title: '迭代排期',
        contentMd: [
          '# 迭代任务',
          '- [ ] 完成接口联调',
          '- [x] 准备测试用例',
          '```md',
          '- [ ] 代码块里的假任务不应被扫描',
          '```',
          '* [ ] 发布版本公告'
        ].join('\n')
      })

      const openTasks = db.listNoteTasks({ includeDone: false }).filter((t) => t.noteId === note.id)
      expect(openTasks.map((t) => t.text)).toEqual(['完成接口联调', '发布版本公告'])

      const allTasks = db.listNoteTasks({ includeDone: true }).filter((t) => t.noteId === note.id)
      expect(allTasks.length).toBe(3)

      // Toggle first open task line back into SQLite
      const first = openTasks[0]
      const updated = db.toggleNoteTaskLine(note.id, first.lineIndex)
      expect(updated).not.toBeNull()
      expect(updated!.contentMd).toContain('- [x] 完成接口联调')

      const remainingOpen = db
        .listNoteTasks({ includeDone: false })
        .filter((t) => t.noteId === note.id)
      expect(remainingOpen.map((t) => t.text)).toEqual(['发布版本公告'])
    } finally {
      db.close()
    }
  })

  it('saves any note as a reusable custom template synced in vault with #模板 tag', () => {
    const db = createTempVault()
    try {
      const src = db.createNote({
        title: '双周研发复盘',
        contentMd: '# 双周复盘\n\n- 亮点\n- 改进项\n'
      })
      const saved = db.saveNoteAsTemplate(src.id)
      expect(saved.id).not.toBe(src.id)
      expect(saved.tags.some((t) => t.name === '模板')).toBe(true)

      const templates = db.listCustomTemplates()
      expect(templates.some((t) => t.id === saved.id && t.title === '双周研发复盘')).toBe(true)
    } finally {
      db.close()
    }
  })
})
