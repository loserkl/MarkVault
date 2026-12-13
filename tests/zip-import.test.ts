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

function buildTextPdf(): Buffer {
  const stream = 'BT /F1 18 Tf 40 100 Td (PDF document content) Tj ET\n'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 240 160] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`
  ]
  let pdf = '%PDF-1.4\n'
  const offsets: number[] = []
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf))
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
  }
  const xrefOffset = Buffer.byteLength(pdf)
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  pdf += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  return Buffer.from(pdf)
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
  it.each(['file', 'folder', 'ZIP'] as const)('imports a Windows-encoded SQL script as a code block via %s', async (route) => {
    const db = new VaultDatabase(makeTempDir('sql-vault'), 'Test device')
    const source = makeTempDir('sql-source')
    const scripts = path.join(source, '脚本')
    const nested = path.join(scripts, '迁移')
    fs.mkdirSync(nested, { recursive: true })
    const sql = "  -- 中文注释\n-- ``` ![保留原文](missing.png)\nSELECT '订单';"
    const contents = Buffer.concat([
      Buffer.from([0xff, 0xfe]), Buffer.from(sql.replace(/\n/g, '\r\n') + '\r\n', 'utf16le')
    ])
    const file = path.join(nested, '查询.SQL')
    fs.writeFileSync(file, contents)
    const archive = path.join(source, '脚本.zip')
    if (route === 'ZIP') {
      const zip = new JSZip()
      zip.file('脚本/迁移/查询.SQL', contents)
      fs.writeFileSync(archive, await zip.generateAsync({ type: 'nodebuffer' }))
    }

    try {
      const target = db.createFolder('项目')
      const candidates = [route === 'file' ? file : route === 'folder' ? scripts : archive]
      const first = await importAnySupportedPaths(db, candidates, target.id)
      expect(first).toMatchObject({ warnings: [], extractedImages: 0, skippedDuplicates: 0 })
      expect(first.importedNotes).toHaveLength(1)
      const [note] = first.importedNotes
      expect(note.title).toBe('查询')
      expect(db.getNote(note.id)?.contentMd).toBe('````sql\n' + sql + '\n````')
      if (route === 'file') {
        expect(note.folderId).toBe(target.id)
      } else {
        const folders = db.listFolders()
        const root = folders.find((folder) => folder.name === '脚本' && folder.parentId === target.id)
        const leaf = folders.find((folder) => folder.id === note.folderId)
        expect(root).toBeDefined()
        expect(leaf).toMatchObject({ name: '迁移', parentId: root!.id })
      }
      expect(await importAnySupportedPaths(db, candidates, target.id)).toEqual({
        importedNotes: [], importedFolders: 0, extractedImages: 0, skippedDuplicates: 1, warnings: []
      })
    } finally {
      db.close()
    }
  })

  it.each(['folder chooser', 'drag and drop'] as const)('imports all supported nested documents and skips unsupported entries via %s', async (route) => {
    const vaultDir = makeTempDir('folder-formats-vault')
    const sourceDir = path.join(makeTempDir('folder-formats-source'), '资料 汇总')
    const db = new VaultDatabase(vaultDir, 'Test device')
    const writeFixture = (name: string, content: string | Buffer) => {
      const file = path.join(sourceDir, name)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, content)
    }

    try {
      const seed = db.createNote({ title: '原始 Word 笔记', contentMd: 'Word document content' })
      const wordPath = path.join(sourceDir, '文档', 'Word', '会议纪要.DOCX')
      fs.mkdirSync(path.dirname(wordPath), { recursive: true })
      await exportNoteToDocxFile(db, seed.id, wordPath)
      const workbook = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['项目', '状态'], ['导入', '完成']]), '清单')

      writeFixture('文档/说明.MD', '# 说明\n\n![流程图](../图片/banner.png)')
      writeFixture('文档/PDF/技术报告.PDF', buildTextPdf())
      writeFixture('交换数据/接口.JSON', '{\n  "status": "ready"\n}')
      writeFixture('交换数据/排期.XLSX', XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer)
      writeFixture('网页/摘要.HTML', '<html><head><title>网页摘要</title></head><body><h1>网页内容</h1><img src="../图片/banner.png" alt="头图"/></body></html>')
      writeFixture('备忘.TXT', '纯文本内容')
      writeFixture('图片/banner.png', TINY_PNG_BUFFER)
      writeFixture('文档/无效目录/内层/movie.mp4', 'unsupported video data')
      writeFixture('文档/临时文档/~$会议纪要.DOCX', 'Office temporary file')
      writeFixture('未支持文件.bin', 'unsupported binary data')
      writeFixture('Desktop.ini', '[.ShellClassInfo]')
      writeFixture('.private/hidden.MD', '# 忽略隐藏文件')
      writeFixture('__MACOSX/文档/._说明.MD', 'AppleDouble metadata')
      writeFixture('node_modules/dependency/README.MD', '# 忽略依赖')
      fs.mkdirSync(path.join(sourceDir, '空目录'), { recursive: true })
      const externalDir = makeTempDir('folder-external')
      fs.writeFileSync(path.join(externalDir, 'external.MD'), '# 不应导入链接目标')
      fs.symlinkSync(externalDir, path.join(sourceDir, '链接目录'), process.platform === 'win32' ? 'junction' : 'dir')
      if (process.platform !== 'win32') {
        fs.symlinkSync(path.join(externalDir, 'external.MD'), path.join(sourceDir, 'linked.MD'), 'file')
      }

      const target = db.createFolder('项目空间', null)
      const events: ImportProgressEvent[] = []
      const onProgress = (event: ImportProgressEvent) => events.push(event)
      const result = route === 'folder chooser'
        ? await importMarkdownFolder(db, sourceDir, target.id, { onProgress })
        : await importAnySupportedPaths(db, [sourceDir], target.id, onProgress)

      expect(result.warnings).toEqual([])
      expect(result.extractedImages).toBe(2)
      expect(result.importedFolders).toBe(6)
      expect(result.importedNotes.map((note) => note.title).sort()).toEqual([
        '说明', '会议纪要', '技术报告', '接口', '排期', '网页摘要', '备忘'
      ].sort())

      const folders = db.listFolders()
      const root = folders.find((folder) => folder.name === '资料 汇总' && folder.parentId === target.id)
      expect(root).toBeDefined()
      const docs = folders.find((folder) => folder.name === '文档' && folder.parentId === root!.id)
      const word = folders.find((folder) => folder.name === 'Word' && folder.parentId === docs!.id)
      const pdf = folders.find((folder) => folder.name === 'PDF' && folder.parentId === docs!.id)
      const exchange = folders.find((folder) => folder.name === '交换数据' && folder.parentId === root!.id)
      const html = folders.find((folder) => folder.name === '网页' && folder.parentId === root!.id)
      expect([docs, word, pdf, exchange, html].every(Boolean)).toBe(true)
      expect(folders.some((folder) => ['图片', '空目录', '无效目录', '内层', '临时文档', '.private', '__MACOSX', 'node_modules', '链接目录'].includes(folder.name))).toBe(false)

      const notes = new Map(result.importedNotes.map((summary) => [summary.title, db.getNote(summary.id)!]))
      expect(notes.get('会议纪要')).toMatchObject({ folderId: word!.id, contentMd: expect.stringContaining('Word document content') })
      expect(notes.get('技术报告')).toMatchObject({ folderId: pdf!.id, contentMd: expect.stringContaining('PDF document content') })
      expect(notes.get('接口')).toMatchObject({ folderId: exchange!.id, contentMd: '{\n  "status": "ready"\n}' })
      expect(notes.get('排期')).toMatchObject({ folderId: exchange!.id, contentMd: expect.stringContaining('| 导入 | 完成 |') })
      expect(notes.get('备忘')).toMatchObject({ folderId: root!.id, contentMd: '纯文本内容' })

      const mdImage = notes.get('说明')!.contentMd.match(/!\[流程图\]\((assets\/[^)]+)\)/)?.[1]
      const htmlImage = notes.get('网页摘要')!.contentMd.match(/!\[头图\]\((assets\/[^)]+)\)/)?.[1]
      expect(notes.get('说明')!.folderId).toBe(docs!.id)
      expect(notes.get('网页摘要')!.folderId).toBe(html!.id)
      expect(mdImage).toBeDefined()
      expect(htmlImage).toBe(mdImage)
      expect(fs.readFileSync(path.join(vaultDir, mdImage!))).toEqual(TINY_PNG_BUFFER)

      const progress = events.filter((event) => event.percent !== null).map((event) => event.percent!)
      expect(progress.at(-1)).toBe(100)
      expect(progress).toEqual([...progress].sort((a, b) => a - b))
      expect(events.at(-1)?.importedNotes).toBe(7)
      expect(events.at(-1)?.warningsCount).toBe(0)
    } finally {
      db.close()
    }
  })

  it.each(['folder chooser', 'drag and drop'] as const)('returns silently without creating folders when no supported files exist via %s', async (route) => {
    const db = new VaultDatabase(makeTempDir('empty-folder-vault'), 'Test device')
    const source = makeTempDir('empty-folder-source')
    const empty = path.join(source, '空文件夹')
    const unsupported = path.join(source, '仅非文档')
    fs.mkdirSync(empty)
    fs.mkdirSync(path.join(unsupported, '内层'), { recursive: true })
    fs.writeFileSync(path.join(unsupported, '内层', 'movie.mp4'), 'video')
    fs.writeFileSync(path.join(unsupported, '内层', '~$temp.DOCX'), 'Office temporary document')
    fs.writeFileSync(path.join(unsupported, 'photo.png'), TINY_PNG_BUFFER)

    try {
      const before = db.listFolders().length
      for (const dir of [empty, unsupported]) {
        const result = route === 'folder chooser'
          ? await importMarkdownFolder(db, dir)
          : await importAnySupportedPaths(db, [dir])
        expect(result).toEqual({ importedNotes: [], importedFolders: 0, extractedImages: 0, skippedDuplicates: 0, warnings: [] })
      }
      expect(db.listFolders()).toHaveLength(before)
    } finally {
      db.close()
    }
  })

  it('skips identical existing notes across folders and repeated paths while preserving updated content or distinct titles', async () => {
    const vault = makeTempDir('duplicate-notes-vault')
    const source = makeTempDir('duplicate-notes-source')
    const report = path.join(source, '报告.md')
    const copy = path.join(source, '报告副本.md')
    const original = '---\ntitle: 报告\n---\n初稿内容'
    fs.writeFileSync(report, original)
    fs.writeFileSync(copy, original)

    const db = new VaultDatabase(vault, 'Test device')
    try {
      const existing = db.createNote({ title: '报告', contentMd: '初稿内容', isPinned: true })
      const repeated = await importAnySupportedPaths(db, [report, copy, report])
      expect(repeated).toMatchObject({ importedNotes: [], skippedDuplicates: 3, warnings: [] })
      expect(db.getNote(existing.id)).toMatchObject({ revision: existing.revision, isPinned: true })

      fs.writeFileSync(report, '---\ntitle: 报告\n---\n修订内容')
      const revised = await importAnySupportedPaths(db, [report])
      expect(revised.importedNotes).toHaveLength(1)
      expect(db.getNote(revised.importedNotes[0].id)?.contentMd).toBe('修订内容')
      expect(db.getNote(existing.id)?.contentMd).toBe('初稿内容')

      // Identical title + content targeting another folder is still deduplicated & skipped
      const otherFolder = db.createFolder('归档')
      const archivedDup = await importAnySupportedPaths(db, [copy], otherFolder.id)
      expect(archivedDup).toMatchObject({ importedNotes: [], skippedDuplicates: 1, warnings: [] })

      // Different title with same content is imported into the target folder
      const renamedCopy = path.join(source, '归档报告.md')
      fs.writeFileSync(renamedCopy, '初稿内容')
      const archived = await importAnySupportedPaths(db, [renamedCopy], otherFolder.id)
      expect(archived.importedNotes).toHaveLength(1)
      expect(archived.importedNotes[0].folderId).toBe(otherFolder.id)
    } finally {
      db.close()
    }
  })

  it('skips a repeated folder import without recounting reused folders, and keeps different image contents', async () => {
    const db = new VaultDatabase(makeTempDir('duplicate-folder-vault'), 'Test device')
    const source = makeTempDir('duplicate-folder-source')
    const doc = path.join(source, '说明.md')
    const image = path.join(source, 'picture.png')
    fs.writeFileSync(doc, '正文\n\n![图片](picture.png)')
    fs.writeFileSync(image, TINY_PNG_BUFFER)

    try {
      const first = await importMarkdownFolder(db, source)
      expect(first).toMatchObject({ importedFolders: 1, extractedImages: 1, skippedDuplicates: 0 })
      expect(first.importedNotes).toHaveLength(1)

      const repeated = await importMarkdownFolder(db, source)
      expect(repeated).toEqual({ importedNotes: [], importedFolders: 0, extractedImages: 0, skippedDuplicates: 1, warnings: [] })

      const replacement = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF9sAAAAASUVORK5CYII=', 'base64')
      fs.writeFileSync(image, replacement)
      const changed = await importMarkdownFolder(db, source)
      expect(changed.importedNotes).toHaveLength(1)
      expect(changed.skippedDuplicates).toBe(0)
      expect(changed.importedFolders).toBe(0)
      expect(db.getNote(changed.importedNotes[0].id)?.contentMd).not.toBe(db.getNote(first.importedNotes[0].id)?.contentMd)
    } finally {
      db.close()
    }
  })

  it('counts duplicate ZIP selections and skips existing notes across document formats', async () => {
    const db = new VaultDatabase(makeTempDir('duplicate-zip-vault'), 'Test device')
    const source = makeTempDir('duplicate-zip-source')
    const archive = path.join(source, '资料.zip')
    const zip = new JSZip()
    zip.file('清单.csv', '项目,数量\n书,1\n')
    zip.file('报告.pdf', buildTextPdf())
    zip.file('说明.html', '<html><head><title>说明</title></head><body><p>资料内容</p></body></html>')
    fs.writeFileSync(archive, await zip.generateAsync({ type: 'nodebuffer' }))

    try {
      const first = await importZipFolders(db, [archive, archive])
      expect(first.importedNotes).toHaveLength(3)
      expect(first).toMatchObject({ importedFolders: 1, skippedDuplicates: 1, warnings: [] })

      const repeated = await importAnySupportedPaths(db, [archive])
      expect(repeated).toMatchObject({ importedNotes: [], importedFolders: 0, skippedDuplicates: 3, warnings: [] })
    } finally {
      db.close()
    }
  })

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

  it('imports a multi-format zipped folder (MD/TXT/JSON/DOCX/XLSX/HTML + images) and ignores macOS/Windows junk files', async () => {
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
      zip.file('项目资料/配置.JSON', '{\n  "project": "MarkVault"\n}')
      // Junk and unsupported entries that must be cleanly skipped
      zip.file('__MACOSX/项目资料/文档/._说明.md', Buffer.from([0x00, 0x05, 0x16, 0x07]))
      zip.file('项目资料/.DS_Store', Buffer.from([0x00, 0x01]))
      zip.file('项目资料/Thumbs.db', Buffer.from([0x00, 0x02]))
      zip.file('项目资料/临时/~$方案.docx', Buffer.from('Office temporary file'))
      zip.file('项目资料/空目录/', null, { dir: true })
      zip.file('项目资料/video.mp4', Buffer.from('fake-video-bytes'))

      const zipPath = path.join(workDir, '项目资料.zip')
      fs.writeFileSync(zipPath, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))

      const res = await importZipFolder(db, zipPath, null)
      expect(res.importedNotes.length).toBe(6)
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
      expect(folders.some((f) => ['img', 'shared', '空目录', '__MACOSX', '临时'].includes(f.name))).toBe(false)

      const noteTitles = res.importedNotes.map((n) => n.title)
      expect(noteTitles).toContain('说明')
      expect(noteTitles).toContain('方案')
      expect(noteTitles).toContain('排期')
      expect(noteTitles).toContain('网页摘要')
      expect(noteTitles).toContain('备忘')
      expect(noteTitles).toContain('配置')
      expect(db.getNote(res.importedNotes.find((n) => n.title === '配置')!.id)!.contentMd).toBe('{\n  "project": "MarkVault"\n}')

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
      expect(mixedRes.importedNotes).toHaveLength(1)
      expect(mixedRes.skippedDuplicates).toBe(2)
      const mixedPercents = mixedEvents.map((e) => e.percent).filter((p): p is number => p !== null)
      for (let i = 1; i < mixedPercents.length; i++) {
        expect(mixedPercents[i]).toBeGreaterThanOrEqual(mixedPercents[i - 1])
      }
      expect(mixedPercents[mixedPercents.length - 1]).toBe(100)
      expect(mixedEvents[mixedEvents.length - 1].importedNotes).toBe(1)
    } finally {
      db.close()
    }
  })
})
