import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import initSqlJs from 'sql.js'
import { scrypt } from '@noble/hashes/scrypt.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { afterEach, describe, expect, it } from 'vitest'
import { VaultDatabase, verifySqliteFile } from '@core/database'
import {
  base64ToBytes,
  bytesToBase64,
  parseGitRemoteUrl
} from '../web/src/lib/directGit/gitProvider'
import { mergeBrowserSqlite } from '../web/src/lib/directGit/browserSqliteMerge'

const cleanupDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  cleanupDirs.push(dir)
  return dir
}

afterEach(() => {
  while (cleanupDirs.length > 0) {
    fs.rmSync(cleanupDirs.pop()!, { recursive: true, force: true })
  }
})

describe('Serverless Direct-Git Engine (Mode 4)', () => {
  it('parses Gitee and GitHub HTTPS & SSH repository URLs cleanly', () => {
    expect(parseGitRemoteUrl('https://gitee.com/demo-user/my-notes.git')).toEqual({
      provider: 'gitee',
      owner: 'demo-user',
      repo: 'my-notes',
      canonicalUrl: 'https://gitee.com/demo-user/my-notes.git'
    })
    expect(parseGitRemoteUrl('git@github.com:demo-user/my-notes.git')).toEqual({
      provider: 'github',
      owner: 'demo-user',
      repo: 'my-notes',
      canonicalUrl: 'https://github.com/demo-user/my-notes.git'
    })
    expect(() => parseGitRemoteUrl('https://invalid.example.com/a/b.git')).toThrow()
  })

  it('roundtrips a 3 MB binary payload via chunked Base64 without stack overflow', () => {
    const size = 3 * 1024 * 1024
    const buf = new Uint8Array(size)
    for (let i = 0; i < size; i += 4096) {
      buf[i] = i % 251
    }
    const b64 = bytesToBase64(buf)
    const decoded = base64ToBytes(b64)
    expect(decoded.byteLength).toBe(size)
    expect(decoded[0]).toBe(buf[0])
    expect(decoded[4096]).toBe(buf[4096])
    expect(decoded[size - 4096]).toBe(buf[size - 4096])
  })

  it('performs true 3-way SQLite merge in WASM and outputs 100% desktop-compatible notes.sqlite', async () => {
    const SQL = await initSqlJs()

    // 1. Seed a real Desktop MarkVault base snapshot
    const baseDir = makeTempDir('mv-direct-base-')
    const baseDb = new VaultDatabase(baseDir, 'MacBook')
    const sharedNote = baseDb.createNote({
      title: '共享方案',
      contentMd: '初始版本正文'
    })
    baseDb.setLockPassword('my-desktop-lock-123')
    const storedHash = baseDb.getMeta('note_lock_hash')!
    baseDb.createSnapshot(true)
    const baseBytes = new Uint8Array(fs.readFileSync(baseDb.paths.snapshotDb))

    // Verify browser @noble/hashes scrypt matches Desktop Node scryptSync byte-for-byte!
    const [, salt, expectedHex] = storedHash.split('$')
    const browserHex = bytesToHex(scrypt('my-desktop-lock-123', salt, { N: 16384, r: 8, p: 1, dkLen: 64 }))
    expect(browserHex).toBe(expectedHex)

    // 2. Simulate Desktop editing sharedNote + creating a desktop reminder
    baseDb.updateNote(sharedNote.id, { contentMd: '桌面端修改后的版本' })
    baseDb.createNote({ title: '桌面新增笔记', contentMd: 'Desktop only' })
    baseDb.createReminder({ title: '桌面新建提醒', mode: 'todo' })
    baseDb.createSnapshot(true)
    const remoteBytes = new Uint8Array(fs.readFileSync(baseDb.paths.snapshotDb))
    baseDb.close()

    // 3. Simulate iPhone concurrently editing the SAME sharedNote + creating an iPhone note
    const localSql = new SQL.Database(baseBytes)
    const now = Date.now() + 5000
    localSql.run(
      `UPDATE notes SET content_md = 'iPhone 地铁离线修改版', content_hash = 'iphone-hash-1', updated_at = ?, updated_by = 'MarkVault-iPhone' WHERE id = ?`,
      [now, sharedNote.id]
    )
    localSql.run(
      `INSERT INTO notes (id, folder_id, title, content_md, summary, content_hash, revision, word_count, is_pinned, is_favorite, is_locked, is_conflict_copy, conflict_source_id, is_deleted, deleted_at, created_at, updated_at, updated_by)
       VALUES ('01IPHONE000000000000000001', NULL, 'iPhone 离线速记', '手机离线写下的灵感', '手机离线写下的灵感', 'hash-ip', 1, 9, 0, 0, 0, 0, NULL, 0, NULL, ?, ?, 'MarkVault-iPhone')`,
      [now, now]
    )
    const localBytes = localSql.export()
    localSql.close()

    // 4. Run 3-Way Browser WASM Merge
    const { mergedBytes, report } = mergeBrowserSqlite(SQL, {
      localBytes,
      remoteBytes,
      baseBytes,
      deviceName: 'MarkVault-iPhone'
    })

    expect(report.conflictCopiesCreated).toBe(1)
    expect(report.insertedNotes).toBeGreaterThanOrEqual(1)

    // 5. Load merged binary BACK into Desktop MarkVault's real better-sqlite3 engine to prove 100% compatibility!
    const verifyDir = makeTempDir('mv-direct-verify-')
    fs.mkdirSync(path.join(verifyDir, 'data'), { recursive: true })
    const mergedPath = path.join(verifyDir, 'data', 'notes.sqlite')
    fs.writeFileSync(mergedPath, mergedBytes)

    const integrity = verifySqliteFile(mergedPath, true, true)
    expect(integrity.ok).toBe(true)

    const desktopCheck = new VaultDatabase(verifyDir, 'MacBook-Verify')
    const allNotes = desktopCheck.listNotes({ limit: 50 })
    const titles = allNotes.map((n) => n.title)
    expect(titles).toContain('桌面新增笔记')
    expect(titles).toContain('iPhone 离线速记')
    expect(allNotes.some((n) => n.isConflictCopy && n.conflictSourceId === sharedNote.id)).toBe(true)

    const mainNote = desktopCheck.getNote(sharedNote.id)!
    expect(mainNote.contentMd).toBe('iPhone 地铁离线修改版')
    const conflictNote = allNotes.find((n) => n.isConflictCopy)!
    expect(desktopCheck.getNote(conflictNote.id)!.contentMd).toBe('桌面端修改后的版本')

    const reminders = desktopCheck.listReminders({ includeDone: true })
    expect(reminders.some((r) => r.title === '桌面新建提醒')).toBe(true)
    desktopCheck.close()
  })
})
