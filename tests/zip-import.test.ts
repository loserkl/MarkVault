import fs from 'fs'
import path from 'path'
import os from 'os'
import JSZip from 'jszip'
import * as XLSX from 'xlsx'
import { afterEach, describe, expect, it } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'
import {
  exportNoteToDocxFile,
  exportToMarkdownZip,
  importAnySupportedPaths,
  importMarkdownFolder,
  importZipFolder,
  importZipFolders,
  type ImportProgressEvent
} from '../src/main/core/converter'

const TINY_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `markvault-zip-test-${prefix}-`))
  tempDirs.push(dir)
  return dir
}

/**
 * Compute standard IEEE 802.3 CRC-32 for building raw low-level ZIP archives
 * (used to test Windows GBK non-UTF-8 filenames and raw Zip Slip entry names).
 */
function crc32(buf: Buffer): number {
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i]
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

/**
 * Build a valid minimal uncompressed (STORE) ZIP buffer with exact raw filename bytes and bit flags.
 */
function buildRawZip(
  entries: Array<{ nameBytes: Buffer; content: Buffer; utf8Flag?: boolean }>
): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0

  for (const e of entries) {
    const flags = e.utf8Flag ? 0x0800 : 0x0000
    const crc = crc32(e.content)

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0) // Local file header signature
    localHeader.writeUInt16LE(20, 4) // Version needed
    localHeader.writeUInt16LE(flags, 6) // General purpose bit flag
    localHeader.writeUInt16LE(0, 8) // Compression method: STORE
    localHeader.writeUInt16LE(0, 10) // Mod time
    localHeader.writeUInt16LE(0, 12) // Mod date
    localHeader.writeUInt32LE(crc, 14)
    localHeader.writeUInt32LE(e.content.length, 18) // Compressed size
    localHeader.writeUInt32LE(e.content.length, 22) // Uncompressed size
    localHeader.writeUInt16LE(e.nameBytes.length, 26)
    localHeader.writeUInt16LE(0, 28) // Extra field length

    localParts.push(localHeader, e.nameBytes, e.content)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0) // Central directory signature
    centralHeader.writeUInt16LE(20, 4) // Version made by (DOS)
    centralHeader.writeUInt16LE(20, 6) // Version needed
    centralHeader.writeUInt16LE(flags, 8)
    centralHeader.writeUInt16LE(0, 10) // STORE
    centralHeader.writeUInt16LE(0, 12)
    centralHeader.writeUInt16LE(0, 14)
    centralHeader.writeUInt32LE(crc, 16)
    centralHeader.writeUInt32LE(e.content.length, 20)
    centralHeader.writeUInt32LE(e.content.length, 24)
    centralHeader.writeUInt16LE(e.nameBytes.length, 28)
    centralHeader.writeUInt16LE(0, 30) // Extra length
    centralHeader.writeUInt16LE(0, 32) // Comment length
    centralHeader.writeUInt16LE(0, 34) // Disk number
    centralHeader.writeUInt16LE(0, 36) // Internal attrs
    centralHeader.writeUInt32LE(0, 38) // External attrs
    centralHeader.writeUInt32LE(offset, 42) // Relative offset of local header

    centralParts.push(centralHeader, e.nameBytes)
    offset += localHeader.length + e.nameBytes.length + e.content.length
  }

  const centralDir = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0) // End of central directory signature
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralDir.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, centralDir, eocd])
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
})

describe('ZIP Folder Import: Hierarchy, Multi-Format, Round-Trip, Encoding & Security', () => {
  it('round-trips MarkVault exportToMarkdownZip preserving nested folders, frontmatter tags, and relative assets/', async () => {
    const srcVaultDir = makeTempDir('src-vault')
    const dstVaultDir = makeTempDir('dst-vault')
    const outDir = makeTempDir('export-out')

    const srcDb = new VaultDatabase(srcVaultDir, 'MacBook-A')
    const dstDb = new VaultDatabase(dstVaultDir, 'MacBook-B')

    try {
      const rootFolder = srcDb.createFolder('技术文档', null)
      const subFolder = srcDb.createFolder('架构设计', rootFolder.id)
      const att = srcDb.saveAttachmentBuffer(TINY_PNG_BUFFER, 'arch.png', 'image/png')

      const n1 = srcDb.createNote({
        folderId: rootFolder.id,
        title: '总览说明',
        contentMd: `# 总览\n\n![总图](${att.relPath})`
      })
      const tag = srcDb.createOrGetTag('核心')
      srcDb.addTagToNote(n1.id, tag.id)

      srcDb.createNote({
        folderId: subFolder.id,
        title: '同步机制',
        contentMd: `## 三路合并\n\n![细节图](${att.relPath})`
      })

      const zipPath = path.join(outDir, 'markvault-export-2026-12-06.zip')
      const exported = await exportToMarkdownZip(srcDb, zipPath, { folderId: rootFolder.id })
      expect(exported.noteCount).toBe(2)
      expect(exported.assetCount).toBe(1)

      // Import exported ZIP into a target parent folder on a brand-new Vault
      const targetParent = dstDb.createFolder('外部迁入', null)
      const res = await importZipFolder(dstDb, zipPath, targetParent.id)

      expect(res.importedNotes.length).toBe(2)
      expect(res.extractedImages).toBe(2)
      expect(res.warnings).toEqual([])

      const folders = dstDb.listFolders()
      // Single content root ("技术文档") unwrapped cleanly under "外部迁入", without creating an empty "assets" folder
      const importedTech = folders.find(
        (f) => f.name === '技术文档' && f.parentId === targetParent.id
      )
      expect(importedTech).toBeDefined()
      const importedArch = folders.find(
        (f) => f.name === '架构设计' && f.parentId === importedTech!.id
      )
      expect(importedArch).toBeDefined()
      expect(folders.some((f) => f.name === 'assets')).toBe(false)
      expect(folders.some((f) => f.name === 'markvault-export-2026-12-06')).toBe(false)

      const importedOverview = dstDb
        .listNotes({ folderId: importedTech!.id })
        .find((n) => n.title === '总览说明')
      expect(importedOverview).toBeDefined()
      const fullOverview = dstDb.getNote(importedOverview!.id)!
      expect(fullOverview.tags.map((t) => t.name)).toContain('核心')
      expect(fullOverview.contentMd).toMatch(/!\[总图\]\(assets\//)

      const importedSync = dstDb
        .listNotes({ folderId: importedArch!.id })
        .find((n) => n.title === '同步机制')
      expect(importedSync).toBeDefined()
      const fullSync = dstDb.getNote(importedSync!.id)!
      expect(fullSync.contentMd).toMatch(/!\[细节图\]\(assets\//)
    } finally {
      srcDb.close()
      dstDb.close()
    }
  })

  it('imports a multi-format zipped folder (MD/TXT/DOCX/XLSX/HTML + images) and ignores macOS/Windows junk files', async () => {
    const vaultDir = makeTempDir('multi-vault')
    const workDir = makeTempDir('multi-work')
    const db = new VaultDatabase(vaultDir, 'MacBook')

    try {
      // Generate a real .docx buffer via exporter
      const seedNote = db.createNote({ title: '种子', contentMd: '# Word 方案\n\n正文内容' })
      const sampleDocxPath = path.join(workDir, 'sample.docx')
      await exportNoteToDocxFile(db, seedNote.id, sampleDocxPath)
      const docxBuf = fs.readFileSync(sampleDocxPath)

      // Generate a real .xlsx buffer
      const wb = XLSX.utils.book_new()
      const ws = XLSX.utils.aoa_to_sheet([
        ['模块', '负责人'],
        ['ZIP导入', 'MarkVault']
      ])
      XLSX.utils.book_append_sheet(wb, ws, '清单')
      const xlsxBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer

      const zip = new JSZip()
      zip.file('项目资料/文档/说明.md', '# 项目说明\n\n![局部](./img/pic.png)\n\n![共享](../shared/banner.png)')
      zip.file('项目资料/文档/img/pic.png', TINY_PNG_BUFFER)
      zip.file('项目资料/shared/banner.png', TINY_PNG_BUFFER)
      zip.file('项目资料/Word/方案.docx', docxBuf)
      zip.file('项目资料/表格/排期.xlsx', xlsxBuf)
      zip.file(
        '项目资料/网页/摘要.html',
        '<html><head><title>网页摘要</title></head><body><h1>标题</h1><img src="../shared/banner.png" alt="头图"/></body></html>'
      )
      zip.file('项目资料/备忘.txt', '纯文本备忘内容')
      // Junk and unsupported entries that must be cleanly skipped
      zip.file('__MACOSX/项目资料/文档/._说明.md', Buffer.from([0x00, 0x05, 0x16, 0x07]))
      zip.file('项目资料/.DS_Store', Buffer.from([0x00, 0x01]))
      zip.file('项目资料/Thumbs.db', Buffer.from([0x00, 0x02]))
      zip.file('项目资料/空目录/', null, { dir: true })
      zip.file('项目资料/video.mp4', Buffer.from('fake-video-bytes'))

      const zipPath = path.join(workDir, '项目资料.zip')
      fs.writeFileSync(zipPath, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))

      const res = await importZipFolder(db, zipPath, null)
      expect(res.importedNotes.length).toBe(5)
      expect(res.extractedImages).toBe(3) // 2 in MD + 1 in HTML
      expect(res.warnings).toEqual([])

      const folders = db.listFolders()
      const projectRoot = folders.find((f) => f.name === '项目资料' && f.parentId === null)
      expect(projectRoot).toBeDefined()
      // Only folders containing importable documents are created (no img/shared/空目录/__MACOSX)
      const childNames = folders
        .filter((f) => f.parentId === projectRoot!.id)
        .map((f) => f.name)
        .sort()
      expect(childNames).toEqual(['Word', '文档', '表格', '网页'].sort())
      expect(folders.some((f) => ['img', 'shared', '空目录', '__MACOSX'].includes(f.name))).toBe(false)

      const noteTitles = res.importedNotes.map((n) => n.title)
      expect(noteTitles).toContain('说明')
      expect(noteTitles).toContain('方案')
      expect(noteTitles).toContain('排期')
      expect(noteTitles).toContain('网页摘要')
      expect(noteTitles).toContain('备忘')

      const htmlSummary = db.getNote(res.importedNotes.find((n) => n.title === '网页摘要')!.id)!
      expect(htmlSummary.contentMd).toMatch(/!\[头图\]\(assets\//)

      const xlsxNote = db.getNote(res.importedNotes.find((n) => n.title === '排期')!.id)!
      expect(xlsxNote.contentMd).toContain('| ZIP导入 | MarkVault |')
    } finally {
      db.close()
    }
  })

  it('wraps multi-root / flat ZIPs under a folder named after the archive and routes .zip via importAnySupportedPaths', async () => {
    const vaultDir = makeTempDir('multiroot-vault')
    const workDir = makeTempDir('multiroot-work')
    const db = new VaultDatabase(vaultDir, 'MacBook')

    try {
      const zip = new JSZip()
      zip.file('总览.md', '# 根目录总览')
      zip.file('Q1/一月.md', '# 一月总结')
      zip.file('Q2/四月.md', '# 四月总结')

      const zipPath = path.join(workDir, '会议合集.zip')
      fs.writeFileSync(zipPath, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))

      const target = db.createFolder('工作区', null)
      const res = await importAnySupportedPaths(db, [zipPath], target.id)

      expect(res.importedNotes.length).toBe(3)
      expect(res.importedFolders).toBe(3) // 会议合集 + Q1 + Q2

      const folders = db.listFolders()
      const wrapper = folders.find((f) => f.name === '会议合集' && f.parentId === target.id)
      expect(wrapper).toBeDefined()
      expect(folders.some((f) => f.name === 'Q1' && f.parentId === wrapper!.id)).toBe(true)
      expect(folders.some((f) => f.name === 'Q2' && f.parentId === wrapper!.id)).toBe(true)
      expect(
        db.listNotes({ folderId: wrapper!.id }).some((n) => n.title === '总览')
      ).toBe(true)
    } finally {
      db.close()
    }
  })

  it('decodes Windows GBK Chinese filenames and backslash paths cleanly without mojibake', async () => {
    const vaultDir = makeTempDir('gbk-vault')
    const workDir = makeTempDir('gbk-work')
    const db = new VaultDatabase(vaultDir, 'MacBook')

    try {
      // GBK bytes for "中文目录\测试笔记.md":
      // 中(D6 D0) 文(CE C4) 目(C4 BF) 录(C2 BC) \(5C) 测(B2 E2) 试(CA D4) 笔(B1 CA) 记(BC C7) .md
      const gbkNameBytes = Buffer.from([
        0xd6, 0xd0, 0xce, 0xc4, 0xc4, 0xbf, 0xc2, 0xbc, 0x5c, 0xb2, 0xe2, 0xca, 0xd4, 0xb1, 0xca,
        0xbc, 0xc7, 0x2e, 0x6d, 0x64
      ])
      // GBK-encoded content "你好世界": 你(C4 E3) 好(BA C3) 世(CA C0) 界(BD E7)
      const gbkContent = Buffer.from([0xc4, 0xe3, 0xba, 0xc3, 0xca, 0xc0, 0xbd, 0xe7])

      const rawZip = buildRawZip([{ nameBytes: gbkNameBytes, content: gbkContent, utf8Flag: false }])
      const zipPath = path.join(workDir, 'windows-archive.zip')
      fs.writeFileSync(zipPath, rawZip)

      const res = await importZipFolder(db, zipPath, null)
      expect(res.importedNotes.length).toBe(1)
      expect(res.warnings).toEqual([])

      const folders = db.listFolders()
      const zhFolder = folders.find((f) => f.name === '中文目录' && f.parentId === null)
      expect(zhFolder).toBeDefined()

      const imported = db.getNote(res.importedNotes[0].id)!
      expect(imported.title).toBe('测试笔记')
      expect(imported.folderId).toBe(zhFolder!.id)
      expect(imported.contentMd).toBe('你好世界')
    } finally {
      db.close()
    }
  })

  it('blocks Zip Slip traversal, Unix symlinks, oversized entries, corrupted and empty archives safely', async () => {
    const vaultDir = makeTempDir('sec-vault')
    const workDir = makeTempDir('sec-work')
    const db = new VaultDatabase(vaultDir, 'MacBook')

    try {
      // 1. Zip Slip & absolute paths in raw ZIP
      const slipZip = buildRawZip([
        { nameBytes: Buffer.from('../../escape.md'), content: Buffer.from('evil'), utf8Flag: true },
        { nameBytes: Buffer.from('/etc/abs.md'), content: Buffer.from('evil2'), utf8Flag: true },
        { nameBytes: Buffer.from('C:\\win\\drive.md'), content: Buffer.from('evil3'), utf8Flag: true },
        { nameBytes: Buffer.from('安全目录/正常笔记.md'), content: Buffer.from('# 安全内容'), utf8Flag: true }
      ])
      const slipPath = path.join(workDir, 'slip.zip')
      fs.writeFileSync(slipPath, slipZip)

      const slipRes = await importZipFolder(db, slipPath, null)
      expect(slipRes.importedNotes.length).toBe(1)
      expect(slipRes.importedNotes[0].title).toBe('正常笔记')
      expect(slipRes.warnings.length).toBe(3)

      // 2. Unix symlink entry inside ZIP
      const symZip = new JSZip()
      symZip.file('bad-link.md', '/etc/passwd', { unixPermissions: 0o120777 })
      symZip.file('正常/可用.md', '# OK')
      const symPath = path.join(workDir, 'symlink.zip')
      fs.writeFileSync(
        symPath,
        await symZip.generateAsync({ type: 'nodebuffer', platform: 'UNIX', compression: 'DEFLATE' })
      )

      const symRes = await importZipFolder(db, symPath, null)
      expect(symRes.importedNotes.length).toBe(1)
      expect(symRes.importedNotes[0].title).toBe('可用')
      expect(symRes.warnings.some((w) => w.includes('符号链接'))).toBe(true)

      // 3. Zip bomb / single-entry size limit protection
      const bombZip = new JSZip()
      bombZip.file('pack/huge.md', 'A'.repeat(200_000))
      bombZip.file('pack/small.md', '# 小笔记')
      const bombPath = path.join(workDir, 'bomb.zip')
      fs.writeFileSync(bombPath, await bombZip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))

      const bombRes = await importZipFolder(db, bombPath, null, { maxEntryBytes: 32 * 1024 })
      expect(bombRes.importedNotes.length).toBe(1)
      expect(bombRes.importedNotes[0].title).toBe('small')
      expect(bombRes.warnings.some((w) => w.includes('超过大小限制'))).toBe(true)

      // 4. Corrupted ZIP & Empty/Images-only ZIP
      const badZipPath = path.join(workDir, 'broken.zip')
      fs.writeFileSync(badZipPath, 'NOT A VALID ZIP ARCHIVE')

      const imgOnlyZip = new JSZip()
      imgOnlyZip.file('photos/a.png', TINY_PNG_BUFFER)
      const imgOnlyPath = path.join(workDir, 'photos.zip')
      fs.writeFileSync(
        imgOnlyPath,
        await imgOnlyZip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
      )

      const folderCountBefore = db.listFolders().length
      const batchRes = await importZipFolders(db, [badZipPath, imgOnlyPath], null)
      expect(batchRes.importedNotes.length).toBe(0)
      expect(batchRes.importedFolders).toBe(0)
      expect(batchRes.warnings.length).toBe(2)
      // Must NOT create empty folders when nothing was imported
      expect(db.listFolders().length).toBe(folderCountBefore)
      expect(db.runHealthCheck().ok).toBe(true)
    } finally {
      db.close()
    }
  })

  it('emits monotonic real-time progress events across preparing, extracting, and importing stages', async () => {
    const vaultDir = makeTempDir('prog-vault')
    const workDir = makeTempDir('prog-work')
    const db = new VaultDatabase(vaultDir, 'MacBook')

    try {
      // 1. ZIP folder progress: preparing -> extracting -> importing (monotonic 0..100%)
      const zip = new JSZip()
      zip.file('知识库/第一章/笔记1.md', '# 笔记 1\n\n![图](../pic.png)')
      zip.file('知识库/第二章/笔记2.md', '# 笔记 2')
      zip.file('知识库/pic.png', TINY_PNG_BUFFER)
      const zipPath = path.join(workDir, '知识库.zip')
      fs.writeFileSync(zipPath, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))

      const zipEvents: ImportProgressEvent[] = []
      const zipRes = await importZipFolder(db, zipPath, null, {
        onProgress: (ev) => zipEvents.push(ev)
      })
      expect(zipRes.importedNotes.length).toBe(2)

      const phases = zipEvents.map((e) => e.phase)
      expect(phases).toContain('preparing')
      expect(phases).toContain('extracting')
      expect(phases).toContain('importing')

      const numericPercents = zipEvents.map((e) => e.percent).filter((p): p is number => p !== null)
      expect(numericPercents.length).toBeGreaterThanOrEqual(4)
      for (let i = 1; i < numericPercents.length; i++) {
        expect(numericPercents[i]).toBeGreaterThanOrEqual(numericPercents[i - 1])
      }
      expect(numericPercents[numericPercents.length - 1]).toBe(100)
      expect(zipEvents[zipEvents.length - 1].importedNotes).toBe(2)
      expect(zipEvents[zipEvents.length - 1].extractedImages).toBe(1)

      // 2. Markdown folder progress: preparing -> importing -> 100%
      const mdDir = path.join(workDir, '本地目录')
      fs.mkdirSync(path.join(mdDir, '子目录'), { recursive: true })
      fs.writeFileSync(path.join(mdDir, 'a.md'), '# A', 'utf8')
      fs.writeFileSync(path.join(mdDir, '子目录', 'b.md'), '# B', 'utf8')

      const folderEvents: ImportProgressEvent[] = []
      const folderRes = await importMarkdownFolder(db, mdDir, null, {
        onProgress: (ev) => folderEvents.push(ev)
      })
      expect(folderRes.importedNotes.length).toBe(2)
      expect(folderEvents[0].phase).toBe('preparing')
      expect(folderEvents.some((e) => e.phase === 'importing' && e.total === 2)).toBe(true)
      expect(folderEvents[folderEvents.length - 1].percent).toBe(100)

      // 3. Mixed drag-drop importAnySupportedPaths progress (file + zip)
      const standaloneMd = path.join(workDir, '独立笔记.md')
      fs.writeFileSync(standaloneMd, '# 独立笔记', 'utf8')

      const mixedEvents: ImportProgressEvent[] = []
      const mixedRes = await importAnySupportedPaths(db, [standaloneMd, zipPath], null, (ev) =>
        mixedEvents.push(ev)
      )
      expect(mixedRes.importedNotes.length).toBe(3)
      const mixedPercents = mixedEvents.map((e) => e.percent).filter((p): p is number => p !== null)
      for (let i = 1; i < mixedPercents.length; i++) {
        expect(mixedPercents[i]).toBeGreaterThanOrEqual(mixedPercents[i - 1])
      }
      expect(mixedPercents[mixedPercents.length - 1]).toBe(100)
      expect(mixedEvents[mixedEvents.length - 1].importedNotes).toBe(3)
    } finally {
      db.close()
    }
  })
})
