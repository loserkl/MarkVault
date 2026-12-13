import fs from 'fs'
import path from 'path'
import os from 'os'
import { execFileSync } from 'child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Database from 'better-sqlite3'
import * as XLSX from 'xlsx'
import { VaultDatabase } from '../src/main/core/database'
import {
  exportNoteTablesToCsvFile,
  exportNoteToDocxFile,
  exportNoteToHtmlFile,
  exportNoteToMarkdownFile,
  exportNoteToTxtFile,
  exportToMarkdownZip,
  importAnySupportedPaths,
  importExcelOrCsvFiles,
  importHtmlFiles,
  importMarkdownFiles,
  importMarkdownFolder,
  importWordFiles
} from '../src/main/core/converter'
import { GitSyncService, cloneVaultFromGit } from '../src/main/core/gitSync'
import { defaultGitConfig } from '../src/main/core/configStore'
import { mergeSqliteDatabases } from '../src/main/core/sqliteMerger'
import type { GitConfig } from '../src/shared/types'

// Minimal valid 1x1 red PNG image buffer for image embedding / deduplication tests
const TINY_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `markvault-test-${prefix}-`))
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

describe('VaultDatabase: SQLite Vault, FTS5 Chinese Search, Snapshot & Orphan Cleanup', () => {
  it('publishes one successful periodic backup, preserves retention, and cleans up worker failures', async () => {
    const db = new VaultDatabase(makeTempDir("rolling backup's vault"), 'Test device', { deferStartupBackup: true })
    const snapshot = vi.fn(async (_source: string, target: string) => {
      await Promise.resolve()
      db.vacuumWorkingInto(target)
    })
    const sync = new GitSyncService({
      db,
      getConfig: defaultGitConfig,
      getToken: () => '',
      useWorker: false,
      offloadSnapshot: snapshot
    })

    try {
      const note = db.createNote({ title: '备份恢复', contentMd: '异步备份中的内容' })
      const fixture = db.createLocalBackup()
      for (let index = 0; index < 12; index++) {
        const olderPath = path.join(db.paths.backupsDir, `old-${index}.sqlite`)
        fs.copyFileSync(fixture.fullPath, olderPath)
        const old = new Date(Date.now() - (index + 2) * 60 * 60 * 1000)
        fs.utimesSync(olderPath, old, old)
      }
      const old = new Date(Date.now() - 2 * 60 * 60 * 1000)
      fs.utimesSync(fixture.fullPath, old, old)

      snapshot.mockImplementationOnce(async (_source, target) => {
        fs.writeFileSync(target, 'partial worker output')
        throw new Error('snapshot failed')
      })
      await expect(sync.ensurePeriodicLocalBackup()).rejects.toThrow('snapshot failed')
      expect(fs.readdirSync(db.paths.backupsDir)).toHaveLength(13)
      expect(db.listLocalBackups()).toHaveLength(13)

      await Promise.all([sync.ensurePeriodicLocalBackup(), sync.ensurePeriodicLocalBackup()])
      await sync.ensurePeriodicLocalBackup()
      expect(snapshot).toHaveBeenCalledTimes(2)
      const backups = db.listLocalBackups()
      expect(backups).toHaveLength(12)
      expect(backups[0].fileName).toMatch(/-auto\.sqlite$/)
      const saved = new Database(backups[0].fullPath, { readonly: true, fileMustExist: true })
      try {
        expect(saved.prepare('SELECT content_md FROM notes WHERE id = ?').get(note.id)).toEqual({
          content_md: note.contentMd
        })
      } finally {
        saved.close()
      }
    } finally {
      sync.stopScheduler()
      db.close()
    }
  })

  it('returns bounded recent and pinned note lists independently without changing standard list ordering', () => {
    const db = new VaultDatabase(makeTempDir('home-note-list'), 'MacBook-Pro')
    try {
      const first = db.createNote({ title: 'A note', contentMd: '' })
      const pinned = db.createNote({ title: 'Z note', contentMd: '' })
      db.updateNote(pinned.id, { isPinned: true })
      expect(db.listNotes({ sortBy: 'title', sortDir: 'asc' })[0].id).toBe(pinned.id)
      expect(db.listNotes({ sortBy: 'title', sortDir: 'asc', prioritizePinned: false, limit: 1 }).map((note) => note.id)).toEqual([first.id])
      expect(db.listNotes({ pinnedOnly: true, limit: 8 }).map((note) => note.id)).toEqual([pinned.id])
    } finally {
      db.close()
    }
  })

  it('keeps table layout metadata in Markdown while omitting it from note and search previews', () => {
    const db = new VaultDatabase(makeTempDir('table-preview'), 'MacBook-Pro')
    const table = '| 项目 | 状态 |\n| --- | --- |\n| 客户端开发 | 完成 |'
    const metadata = '<!-- markvault:table {"position":"center","widths":[160,120]} -->'
    try {
      const plain = db.createNote({ title: '默认布局', contentMd: table })
      const formatted = db.createNote({ title: '自定义布局', contentMd: `${metadata}\n${table}` })
      expect(formatted.contentMd).toContain(metadata)
      expect(formatted.summary).toBe(plain.summary)
      expect(formatted.wordCount).toBe(plain.wordCount)
      const match = db.searchNotes('客户端开发').find((result) => result.note.id === formatted.id)
      expect(match?.snippet).toContain('客户端开发')
      expect(match?.snippet).not.toContain('markvault:table')

      const legacyDb = new Database(db.paths.workingDb)
      try {
        legacyDb.prepare('UPDATE notes SET summary = ? WHERE id = ?')
          .run('项目 <! markvault:table {"position":"center","widths":[160,120]} 完成', formatted.id)
      } finally {
        legacyDb.close()
      }
      expect(db.listNotes().find((note) => note.id === formatted.id)?.summary).toBe('项目 完成')
    } finally {
      db.close()
    }
  })

  it('clears trash permanently while preserving active notes and hiding old tombstones', () => {
    const db = new VaultDatabase(makeTempDir('empty-trash'), 'MacBook-Pro')
    try {
      const first = db.createNote({ title: '废纸篓测试甲', contentMd: '检索内容甲' })
      const second = db.createNote({ title: '废纸篓测试乙', contentMd: '检索内容乙' })
      const active = db.createNote({ title: '保留', contentMd: '这条正文保留' })
      db.softDeleteNote(first.id)
      db.softDeleteNote(second.id)
      expect(db.listNotes({ trashOnly: true, search: '检索内容甲' }).map((note) => note.id)).toEqual([first.id])
      expect(db.getLightStats().trashCount).toBe(2)
      expect(db.restoreNote(second.id)?.contentMd).toBe(second.contentMd)
      db.softDeleteNote(second.id)

      expect(db.emptyTrash()).toBe(2)
      expect(db.listNotes({ trashOnly: true })).toEqual([])
      expect(db.getLightStats().trashCount).toBe(0)
      expect(db.getNote(first.id)).toBeNull()
      expect(db.restoreNote(second.id)).toBeNull()
      expect(db.listNoteVersions(first.id)).toEqual([])
      expect(db.getNote(active.id)?.contentMd).toBe(active.contentMd)

      const version = db.getDataVersion()
      db.softDeleteNote(first.id)
      expect(db.emptyTrash()).toBe(0)
      expect(db.getDataVersion()).toBe(version)
    } finally {
      db.close()
    }
  })

  it('keeps a cleared note out of the trash when syncing a newer trash record', () => {
    const root = makeTempDir('merge-empty-trash')
    const db = new VaultDatabase(path.join(root, 'vault'), 'MacBook-Pro')
    try {
      const note = db.createNote({ title: '同步废纸篓', contentMd: '不应重新出现在废纸篓' })
      db.softDeleteNote(note.id)
      const base = path.join(root, 'base.sqlite')
      const local = path.join(root, 'local.sqlite')
      const remote = path.join(root, 'remote.sqlite')
      const merged = path.join(root, 'merged.sqlite')

      db.vacuumWorkingInto(base)
      fs.copyFileSync(base, remote)
      db.emptyTrash()
      db.vacuumWorkingInto(local)

      const remoteDb = new Database(remote)
      try {
        remoteDb.prepare('UPDATE notes SET updated_at = ? WHERE id = ?').run(Date.now() + 60_000, note.id)
      } finally {
        remoteDb.close()
      }

      mergeSqliteDatabases({ localDbPath: local, remoteDbPath: remote, baseDbPath: base, outputDbPath: merged })
      db.swapWorkingDatabaseFromFile(merged)
      expect(db.listNotes({ trashOnly: true })).toEqual([])
      expect(db.restoreNote(note.id)).toBeNull()
    } finally {
      db.close()
    }
  })

  it('initializes single-folder vault layout, runs Chinese FTS5 search, deduplicates attachments, and cleans orphans', () => {
    const vaultDir = makeTempDir('vault')
    const db = new VaultDatabase(vaultDir, 'MacBook-Pro')

    try {
      expect(fs.existsSync(path.join(vaultDir, '.gitignore'))).toBe(true)
      expect(fs.existsSync(path.join(vaultDir, 'data', 'notes.sqlite'))).toBe(true)
      expect(fs.existsSync(path.join(vaultDir, '.local', 'working.sqlite'))).toBe(true)
      expect(fs.existsSync(path.join(vaultDir, '.local', 'search_fts.sqlite'))).toBe(true)

      const folder = db.createFolder('技术文档', null)
      const att1 = db.saveAttachmentBuffer(TINY_PNG_BUFFER, 'arch.png', 'image/png')
      const att2 = db.saveAttachmentBuffer(TINY_PNG_BUFFER, 'duplicate.png', 'image/png')
      // SHA-256 deduplication + POSIX path format
      expect(att1.id).toBe(att2.id)
      expect(att1.relPath.startsWith('assets/')).toBe(true)
      expect(att1.relPath.includes('\\')).toBe(false)

      const note = db.createNote({
        folderId: folder.id,
        title: '分布式同步设计',
        contentMd: `# 架构要点\n\n使用 SQLite VACUUM INTO 生成事务一致性快照。\n\n![架构图](${att1.relPath})`
      })

      // FTS5 Chinese trigram search (3+ chars) and short query fallback (2 chars)
      const hitsLong = db.searchNotes('事务一致性')
      expect(hitsLong.some((h) => h.note.id === note.id)).toBe(true)

      const hitsShort = db.searchNotes('快照')
      expect(hitsShort.some((h) => h.note.id === note.id)).toBe(true)

      // Snapshot creation + skip when unchanged
      const snap1 = db.createSnapshot(false)
      expect(snap1.created).toBe(true)
      expect(snap1.sizeBytes).toBeGreaterThan(0)

      const snap2 = db.createSnapshot(false)
      expect(snap2.created).toBe(false)

      // Orphan attachment detection after removing image reference from note
      expect(db.findOrphanAttachments().length).toBe(0)
      db.updateNote(note.id, { contentMd: '# 已移除图片' })
      expect(db.findOrphanAttachments().length).toBe(1)

      const cleaned = db.cleanupOrphanAttachments()
      expect(cleaned.removedFiles).toBe(1)
      expect(cleaned.freedBytes).toBeGreaterThan(0)
      expect(db.findOrphanAttachments().length).toBe(0)

      // Optional exports/ readable Markdown mirror
      const mirrored = db.exportMirrorMarkdown()
      expect(mirrored).toBeGreaterThanOrEqual(2)
      expect(fs.existsSync(path.join(vaultDir, 'exports', '技术文档', '分布式同步设计.md'))).toBe(true)

      // WikiLink backlinks & note duplication
      const linkingNote = db.createNote({
        folderId: folder.id,
        title: '索引总览',
        contentMd: '参考 [[分布式同步设计]] 获取更多细节。'
      })
      const backlinks = db.getBacklinks(note.id)
      expect(backlinks.some((b) => b.id === linkingNote.id)).toBe(true)
      expect(db.findNoteByTitle('分布式同步设计')?.id).toBe(note.id)

      const duplicated = db.duplicateNote(note.id)
      expect(duplicated.title).toContain('分布式同步设计')
      expect(duplicated.id).not.toBe(note.id)
    } finally {
      db.close()
    }
  })
})

describe('Converter: Word (.docx) & Markdown Import/Export Round-Trip', () => {
  it('exports Markdown with embedded image to .docx, re-imports .docx back to Markdown, and exports MD/ZIP/HTML', async () => {
    const vaultDir = makeTempDir('conv-vault')
    const outDir = makeTempDir('conv-out')
    const db = new VaultDatabase(vaultDir, 'MacBook')

    try {
      const att = db.saveAttachmentBuffer(TINY_PNG_BUFFER, 'demo.png', 'image/png')
      const srcNote = db.createNote({
        title: '产品方案',
        contentMd: [
          '# 核心目标',
          '',
          '这是一段包含 **加粗文字** 和 *斜体文字* 的测试段落。',
          '',
          '| 模块 | 状态 |',
          '| --- | --- |',
          '| Word导入 | 完成 |',
          '| Git同步 | 完成 |',
          '',
          `![示意图](${att.relPath})`
        ].join('\n')
      })

      // 1. Export note -> native Word .docx
      const docxPath = path.join(outDir, '产品方案.docx')
      await exportNoteToDocxFile(db, srcNote.id, docxPath)
      expect(fs.existsSync(docxPath)).toBe(true)
      expect(fs.statSync(docxPath).size).toBeGreaterThan(1000)

      // 2. Re-importing the exact 1:1 exported .docx into the same vault is deduplicated,
      // while importing it into a fresh vault restores headings, table, and embedded image 1:1!
      const dupWordRes = await importWordFiles(db, [docxPath], null)
      expect(dupWordRes.importedNotes.length).toBe(0)
      expect(dupWordRes.skippedDuplicates).toBe(1)

      const freshVaultDir = makeTempDir('conv-fresh-vault')
      const freshDb = new VaultDatabase(freshVaultDir, 'MacBook-Fresh')
      try {
        const wordRes = await importWordFiles(freshDb, [docxPath], null)
        expect(wordRes.importedNotes.length).toBe(1)
        expect(wordRes.extractedImages).toBeGreaterThanOrEqual(1)
        const importedDoc = freshDb.getNote(wordRes.importedNotes[0].id)!
        expect(importedDoc.contentMd).toContain('核心目标')
        expect(importedDoc.contentMd).toContain('Word导入')
        expect(importedDoc.contentMd).toMatch(/!\[示意图\]\(assets\//)
      } finally {
        freshDb.close()
      }

      // 2b. On macOS, also test legacy .doc conversion via system textutil!
      if (process.platform === 'darwin') {
        const legacyDocPath = path.join(outDir, '旧版文档.doc')
        execFileSync('/usr/bin/textutil', ['-convert', 'doc', docxPath, '-output', legacyDocPath])
        const legacyRes = await importWordFiles(db, [legacyDocPath], null)
        expect(legacyRes.importedNotes.length).toBe(1)
        const importedLegacy = db.getNote(legacyRes.importedNotes[0].id)!
        expect(importedLegacy.contentMd).toContain('核心目标')
      }

      // 3. Export note -> standalone HTML (with base64 inlined image) & .md & .zip
      const htmlPath = path.join(outDir, '产品方案.html')
      exportNoteToHtmlFile(db, srcNote.id, htmlPath)
      const htmlContent = fs.readFileSync(htmlPath, 'utf8')
      expect(htmlContent).toContain('data:image/png;base64,')

      const mdOutPath = path.join(outDir, 'exported.md')
      exportNoteToMarkdownFile(db, srcNote.id, mdOutPath, true)
      expect(fs.existsSync(mdOutPath)).toBe(true)
      expect(fs.existsSync(path.join(outDir, ...att.relPath.split('/')))).toBe(true)

      const zipPath = path.join(outDir, 'vault-export.zip')
      const zipStats = await exportToMarkdownZip(db, zipPath, { folderId: null })
      expect(zipStats.noteCount).toBeGreaterThanOrEqual(1)
      expect(fs.existsSync(zipPath)).toBe(true)

      // 4. Import Markdown folder recursively with frontmatter & relative local image
      const mdSrcRoot = makeTempDir('md-import-src')
      const subDir = path.join(mdSrcRoot, '学习笔记')
      fs.mkdirSync(subDir, { recursive: true })
      fs.writeFileSync(path.join(subDir, 'pic.png'), TINY_PNG_BUFFER)
      fs.writeFileSync(
        path.join(subDir, 'React总结.md'),
        `---\ntitle: "React 深度笔记"\ntags: ["前端", "React"]\n---\n\n# Hooks\n\n![图示](./pic.png)\n`,
        'utf8'
      )

      const folderImport = await importMarkdownFolder(db, mdSrcRoot, null)
      expect(folderImport.importedNotes.length).toBe(1)
      expect(folderImport.extractedImages).toBe(1)
      const reactNote = db.getNote(folderImport.importedNotes[0].id)!
      expect(reactNote.title).toBe('React 深度笔记')
      expect(reactNote.tags.map((t) => t.name)).toContain('React')
      expect(reactNote.contentMd).toMatch(/!\[图示\]\(assets\//)

      // 5. Re-importing the exact same Markdown file into root is deduplicated; a distinct file imports normally
      const dupSingleImport = await importMarkdownFiles(db, [path.join(subDir, 'React总结.md')], null)
      expect(dupSingleImport.importedNotes.length).toBe(0)
      expect(dupSingleImport.skippedDuplicates).toBe(1)

      const uniqueMdPath = path.join(subDir, 'Vue总结.md')
      fs.writeFileSync(uniqueMdPath, '# Vue 3\n\n组合式 API', 'utf8')
      const singleMdImport = await importMarkdownFiles(db, [uniqueMdPath], null)
      expect(singleMdImport.importedNotes.length).toBe(1)
    } finally {
      db.close()
    }
  })
})

describe('GitSyncService: Real Git Sync, New-Machine Clone & Row-Level SQLite Auto-Merge', () => {
  it('syncs SQLite to Git remote, restores cleanly on a second computer, and auto-merges diverged concurrent edits without data loss', async () => {
    // 1. Create a real bare Git repository simulating Gitee / GitHub remote
    const remoteBareDir = makeTempDir('remote-bare')
    execFileSync('git', ['init', '--bare', '-b', 'main', remoteBareDir])

    const makeGitCfg = (): GitConfig => ({
      ...defaultGitConfig(),
      remoteUrl: remoteBareDir,
      branch: 'main',
      authType: 'none',
      autoSyncEnabled: false,
      mirrorExportsMd: true
    })

    // 2. Computer A (macOS) creates Vault, adds shared note + image, syncs to Git
    const macVaultDir = makeTempDir('mac-vault')
    const macDb = new VaultDatabase(macVaultDir, 'MacBook-Pro')
    const macSync = new GitSyncService({
      db: macDb,
      getConfig: makeGitCfg,
      getToken: () => ''
    })

    const sharedFolder = macDb.createFolder('工作项目', null)
    const img = macDb.saveAttachmentBuffer(TINY_PNG_BUFFER, 'whiteboard.png', 'image/png')
    const sharedNote = macDb.createNote({
      folderId: sharedFolder.id,
      title: '2026 架构规划',
      contentMd: `初始版本内容\n\n![白板](${img.relPath})`
    })

    const firstPush = await macSync.syncNow('manual')
    expect(firstPush.ok).toBe(true)

    // 3. Computer B (Windows) simulates "换电脑": clones from remote Git repo!
    const winVaultDir = path.join(makeTempDir('win-parent'), 'RestoredVault')
    await cloneVaultFromGit({
      remoteUrl: remoteBareDir,
      branch: 'main',
      authType: 'none',
      targetDir: winVaultDir
    })

    const winDb = new VaultDatabase(winVaultDir, 'Windows-PC')
    const winSync = new GitSyncService({
      db: winDb,
      getConfig: makeGitCfg,
      getToken: () => ''
    })

    try {
      // Verify Windows computer restored 100% of notes, image & search index immediately!
      const restoredShared = winDb.getNote(sharedNote.id)
      expect(restoredShared).not.toBeNull()
      expect(restoredShared?.title).toBe('2026 架构规划')
      expect(fs.existsSync(path.join(winVaultDir, ...img.relPath.split('/')))).toBe(true)
      expect(winDb.searchNotes('架构规划').length).toBeGreaterThanOrEqual(1)

      // 4. Simulate OFFLINE CONCURRENT DIVERGENCE on both computers!
      // Windows PC edits sharedNote AND creates a brand-new note, then pushes first
      winDb.createNote({
        folderId: sharedFolder.id,
        title: 'Windows 离线新建笔记',
        contentMd: '这条笔记是在 Windows 电脑离线写的'
      })
      winDb.updateNote(sharedNote.id, {
        contentMd: 'Windows 修改后的架构规划 v2'
      })
      const winPush = await winSync.syncNow('manual')
      expect(winPush.ok).toBe(true)

      // Wait briefly so Mac's updated_at is strictly newer
      await new Promise((r) => setTimeout(r, 20))

      // MacBook (still offline, unaware of Windows push) ALSO edits sharedNote AND creates its own note!
      macDb.createNote({
        folderId: sharedFolder.id,
        title: 'MacBook 离线新建笔记',
        contentMd: '这条笔记是在 MacBook 离线写的'
      })
      macDb.updateNote(sharedNote.id, {
        contentMd: 'MacBook 修改后的架构规划 v2'
      })

      // 5. MacBook syncs -> triggers real Git binary conflict on data/notes.sqlite -> Row-Level Auto-Merger resolves it!
      const mergePush = await macSync.syncNow('manual')
      expect(mergePush.ok).toBe(true)
      expect(mergePush.status).toBe('conflict_copies')
      expect(mergePush.mergeReport?.insertedNotes).toBe(1) // Windows offline note merged!
      expect(mergePush.mergeReport?.conflictCopiesCreated).toBe(1) // Shared note conflict copy preserved!

      const macAllNotes = macDb.listNotes({})
      const macTitles = macAllNotes.map((n) => n.title)
      expect(macTitles).toContain('MacBook 离线新建笔记')
      expect(macTitles).toContain('Windows 离线新建笔记')
      expect(macTitles).toContain('2026 架构规划')
      const conflictCopies = macAllNotes.filter((n) => n.isConflictCopy)
      expect(conflictCopies.length).toBe(1)
      expect(conflictCopies[0].title).toContain('[冲突副本')
      expect(macDb.getNote(sharedNote.id)?.contentMd).toBe('MacBook 修改后的架构规划 v2')
      expect(macDb.getNote(conflictCopies[0].id)?.contentMd).toBe('Windows 修改后的架构规划 v2')

      // 6. Windows PC pulls -> fast-forwards and receives the complete merged state!
      const winPull = await winSync.syncNow('manual')
      expect(winPull.ok).toBe(true)
      const winTitles = winDb.listNotes({}).map((n) => n.title)
      expect(winTitles).toContain('MacBook 离线新建笔记')
      expect(winTitles).toContain('Windows 离线新建笔记')
      expect(winDb.listNotes({ conflictsOnly: true }).length).toBe(1)

      // 7. History compression keeps all notes intact
      const compactRes = await macSync.compressGitHistory()
      expect(compactRes.ok).toBe(true)
      expect(macDb.listNotes({}).length).toBe(macAllNotes.length)
    } finally {
      macDb.close()
      winDb.close()
    }
  })
})

describe('Multi-Format Import/Export & Zero-Corruption Disaster Recovery', () => {
  it('imports Excel (.xlsx), HTML with local image, exports TXT/CSV, and isolates corrupted import files safely', async () => {
    const vaultDir = makeTempDir('multi-fmt-vault')
    const srcDir = makeTempDir('multi-fmt-src')
    const outDir = makeTempDir('multi-fmt-out')
    const db = new VaultDatabase(vaultDir, 'MacBook')

    try {
      // 1. Create a real multi-sheet .xlsx file and import it
      const wb = XLSX.utils.book_new()
      const ws = XLSX.utils.aoa_to_sheet([
        ['任务', '负责人', '进度'],
        ['需求梳理', '张三', '100%'],
        ['上线发布', '李四', '进行中']
      ])
      XLSX.utils.book_append_sheet(wb, ws, '排期表')
      const xlsxPath = path.join(srcDir, '项目排期.xlsx')
      fs.writeFileSync(xlsxPath, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer)

      const excelRes = await importExcelOrCsvFiles(db, [xlsxPath], null)
      expect(excelRes.importedNotes.length).toBe(1)
      const excelNote = db.getNote(excelRes.importedNotes[0].id)!
      expect(excelNote.contentMd).toContain('| 任务 | 负责人 | 进度 |')
      expect(excelNote.contentMd).toContain('| 需求梳理 | 张三 | 100% |')

      // 2. Export tables from that note back to CSV (Excel UTF-8 BOM) & plain TXT
      const csvPath = path.join(outDir, 'tables.csv')
      const csvStats = exportNoteTablesToCsvFile(db, excelNote.id, csvPath)
      expect(csvStats.tableCount).toBe(1)
      expect(csvStats.rowCount).toBe(3)
      const csvText = fs.readFileSync(csvPath, 'utf8')
      expect(csvText.charCodeAt(0)).toBe(0xfeff) // UTF-8 BOM for Chinese Excel
      expect(csvText).toContain('需求梳理,张三,100%')

      const txtPath = path.join(outDir, 'plain.txt')
      exportNoteToTxtFile(db, excelNote.id, txtPath)
      expect(fs.readFileSync(txtPath, 'utf8')).toContain('项目排期')

      // 3. Import HTML with local relative image
      fs.writeFileSync(path.join(srcDir, 'banner.png'), TINY_PNG_BUFFER)
      const htmlPath = path.join(srcDir, 'article.html')
      fs.writeFileSync(
        htmlPath,
        `<html><head><title>网页摘录</title></head><body><h1>重点内容</h1><p>正文段落</p><img src="./banner.png" alt="配图"/></body></html>`,
        'utf8'
      )
      const htmlRes = await importHtmlFiles(db, [htmlPath], null)
      expect(htmlRes.importedNotes.length).toBe(1)
      expect(htmlRes.extractedImages).toBe(1)
      const htmlNote = db.getNote(htmlRes.importedNotes[0].id)!
      expect(htmlNote.title).toBe('网页摘录')
      expect(htmlNote.contentMd).toMatch(/!\[配图\]\(assets\//)

      // 4. Corrupted input files must NEVER crash or corrupt database
      const badDocx = path.join(srcDir, 'broken.docx')
      const badPdf = path.join(srcDir, 'broken.pdf')
      fs.writeFileSync(badDocx, 'not-a-valid-zip-docx')
      fs.writeFileSync(badPdf, 'not-a-valid-pdf')
      const badRes = await importAnySupportedPaths(db, [badDocx, badPdf], null)
      expect(badRes.importedNotes.length).toBe(0)
      expect(badRes.warnings.length).toBeGreaterThanOrEqual(2)
      expect(db.runHealthCheck().ok).toBe(true)
    } finally {
      db.close()
    }
  })

  it('auto-recovers cleanly when working.sqlite is corrupted, supports note version rollback, and blocks bad backups', () => {
    const vaultDir = makeTempDir('disaster-vault')
    const backupOutDir = makeTempDir('disaster-backup')

    let db = new VaultDatabase(vaultDir, 'MacBook')
    const note = db.createNote({
      title: '核心机密文档',
      contentMd: '第一版重要内容'
    })
    const v1 = db.saveManualNoteVersion(note.id, '初始定稿')
    db.updateNote(note.id, { contentMd: '第二版被误改的内容' })

    // Verify note revision history rollback (and automatic pre-restore snapshot protection)
    const restoredNote = db.restoreNoteVersion(note.id, v1.id)
    expect(restoredNote.contentMd).toBe('第一版重要内容')
    const versions = db.listNoteVersions(note.id)
    expect(versions.some((v) => v.reason === '恢复前自动保护')).toBe(true)

    // Verify health check & manual backup export
    const health = db.runHealthCheck()
    expect(health.ok).toBe(true)
    expect(health.backupCount).toBeGreaterThanOrEqual(1)

    const exportedBackup = path.join(backupOutDir, 'safe-backup.sqlite')
    db.exportDatabaseBackup(exportedBackup)
    expect(fs.existsSync(exportedBackup)).toBe(true)

    // Verify restoring a corrupted external backup file is safely rejected!
    const fakeBadBackup = path.join(backupOutDir, 'corrupted.sqlite')
    fs.writeFileSync(fakeBadBackup, 'CORRUPTED GARBAGE BYTES')
    expect(() => db.restoreFromSqliteBackup(fakeBadBackup)).toThrow(/拒绝恢复/)

    // Generate verified snapshot and close DB
    db.createSnapshot(true)
    db.close()

    // Simulate catastrophic disk corruption on .local/working.sqlite!
    fs.writeFileSync(path.join(vaultDir, '.local', 'working.sqlite'), 'BROKEN_POWER_LOSS_DATA')

    // Re-opening VaultDatabase MUST auto-quarantine and auto-recover 100% intact!
    db = new VaultDatabase(vaultDir, 'MacBook')
    try {
      const recovered = db.getNote(note.id)
      expect(recovered).not.toBeNull()
      expect(recovered?.title).toBe('核心机密文档')
      expect(recovered?.contentMd).toBe('第一版重要内容')
      expect(db.runHealthCheck().ok).toBe(true)

      // Confirm corrupted file was safely quarantined (not silently wiped)
      const localFiles = fs.readdirSync(path.join(vaultDir, '.local'))
      expect(localFiles.some((f) => f.startsWith('working.corrupted-'))).toBe(true)
    } finally {
      db.close()
    }
  })
})

