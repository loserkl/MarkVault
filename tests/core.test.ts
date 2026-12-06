import fs from 'fs'
import path from 'path'
import os from 'os'
import { execFileSync } from 'child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'
import {
  exportNoteToDocxFile,
  exportNoteToHtmlFile,
  exportNoteToMarkdownFile,
  exportToMarkdownZip,
  importMarkdownFiles,
  importMarkdownFolder,
  importWordFiles
} from '../src/main/core/converter'
import { GitSyncService, cloneVaultFromGit } from '../src/main/core/gitSync'
import { defaultGitConfig } from '../src/main/core/configStore'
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

      // 2. Import that .docx back -> Markdown + extracted image!
      const wordRes = await importWordFiles(db, [docxPath], null)
      expect(wordRes.importedNotes.length).toBe(1)
      expect(wordRes.extractedImages).toBeGreaterThanOrEqual(1)
      const importedDoc = db.getNote(wordRes.importedNotes[0].id)!
      expect(importedDoc.contentMd).toContain('核心目标')
      expect(importedDoc.contentMd).toContain('Word导入')
      expect(importedDoc.contentMd).toMatch(/!\[.*\]\(assets\//)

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
      expect(zipStats.noteCount).toBeGreaterThanOrEqual(2)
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

      // 5. Single Markdown file import
      const singleMdImport = await importMarkdownFiles(db, [path.join(subDir, 'React总结.md')], null)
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
