import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'

const day = '2026-12-14'
const vaults: VaultDatabase[] = []
function openVault(): VaultDatabase {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-memo-reorder-'))
  const db = new VaultDatabase(root, 'memo-test', { deferStartupBackup: true })
  vaults.push(db)
  return db
}

afterEach(() => {
  for (const db of vaults.splice(0)) {
    db.close()
    fs.rmSync(db.paths.root, { recursive: true, force: true })
  }
})

describe('Daily memo reorder preserves exact source blocks', () => {
  it.each(['```', '~~~'])('keeps %s code, headings and later lines with the originating memo', (fence) => {
    const db = openVault()
    const text = ['A title', fence + 'js', 'const belongsToA = 1', '', '## 示例', '- **12:00** 示例', fence, 'A tail'].join('\n')
    const a = db.appendDailyMemo(text, day)
    const b = db.appendDailyMemo('B title', day)
    const aBlock = `- **${a.memo.time}** ${text.replace(/\n/g, '\n  ')}`
    const bBlock = `- **${b.memo.time}** B title`
    const expected = b.note.contentMd.replace(aBlock + '\n' + bBlock, bBlock + '\n' + aBlock)
    expect(expected).not.toBe(b.note.contentMd)
    const after = db.reorderDailyMemos([1, 0], day)
    expect(after?.note.contentMd).toBe(expected)
    expect(db.getDailySummary(day).memos).toEqual([a.memo, b.memo])
    expect(db.reorderDailyMemos([1, 0], day)?.note.contentMd).toBe(b.note.contentMd)
  })

  it('leaves standalone fences and mixed line endings unchanged, even for identical memo text and time', () => {
    const db = openVault()
    const { note } = db.openOrCreateDailyNote(day)
    const prefix = '## 闪念记录\r\n'
    const first = '- **09:10** 内容\r\n  第二行'
    const second = '* **09:10** 内容\n  第二行'
    const middle = '\n```text\n- **09:11** 内容\r\n```\r\n\n'
    db.updateNote(note.id, { contentMd: prefix + first + middle + second })
    const summary = db.getDailySummary(day)
    expect(summary.memos).toHaveLength(2)
    expect(summary.memos[0]).toEqual(summary.memos[1])
    const result = db.reorderDailyMemos([1, 0], day, summary.memoSource)
    expect(result?.note.contentMd).toBe(prefix + second + middle + first)
  })

  it('ignores a sample heading and time inside a standalone fence in an older diary', () => {
    const db = openVault()
    const { note } = db.openOrCreateDailyNote(day)
    const first = '- **09:10** A'
    const second = '- **09:10** B'
    const example = '\n~~~md\n## 闪念记录\n- **09:11** 示例\n~~~\n'
    db.updateNote(note.id, { contentMd: first + example + second })
    expect(db.getDailySummary(day).memos.map((m) => m.text)).toEqual(['B', 'A'])
    expect(db.reorderDailyMemos([1, 0], day)?.note.contentMd).toBe(second + example + first)
  })

  it('rejects an incomplete indented fence without rewriting any text', () => {
    const db = openVault()
    db.appendDailyMemo('first', day)
    const { note } = db.appendDailyMemo('second\n```ts\nconst example = 1', day)
    expect(() => db.reorderDailyMemos([1, 0], day)).toThrow(/代码块/)
    expect(db.getNote(note.id)).toEqual(note)
  })

  it('refuses stale indices after an edit or a switch to a different diary with the same entries', () => {
    const db = openVault()
    db.appendDailyMemo('one', day)
    const { note } = db.appendDailyMemo('two', day)
    const source = db.getDailySummary(day).memoSource
    const edited = db.updateNote(note.id, { contentMd: note.contentMd.replace('one', 'changed') })
    expect(() => db.reorderDailyMemos([1, 0], day, source)).toThrow(/已变化/)
    expect(db.getNote(note.id)).toEqual(edited)
    const other = openVault()
    const otherId = other.openOrCreateDailyNote(day).note.id
    const copy = other.updateNote(otherId, { contentMd: note.contentMd })
    expect(() => other.reorderDailyMemos([1, 0], day, source)).toThrow(/已变化/)
    expect(other.getNote(otherId)).toEqual(copy)
    const fresh = db.getDailySummary(day)
    expect(db.reorderDailyMemos([1, 0], day, fresh.memoSource)?.changed).toBe(true)
  })

  it('checks the raw diary even if a stale stored hash masks a same-length edit', () => {
    const db = openVault()
    db.appendDailyMemo('one', day)
    const { note } = db.appendDailyMemo('two', day)
    const source = db.getDailySummary(day).memoSource
    const raw = new Database(db.paths.workingDb)
    const edited = note.contentMd.replace('one', 'new')
    try {
      raw.prepare('UPDATE notes SET content_md = ? WHERE id = ?').run(edited, note.id)
      expect(() => db.reorderDailyMemos([1, 0], day, source)).toThrow(/已变化/)
      expect(db.getNote(note.id)?.contentMd).toBe(edited)
    } finally {
      raw.close()
    }
  })
})
