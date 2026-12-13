import fs from 'fs'
import path from 'path'
import os from 'os'
import JSZip from 'jszip'
import { afterEach, describe, expect, it } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'
import {
  exportNoteToDocxFile,
  exportNoteToHtmlFile,
  exportNoteToMarkdownFile,
  exportToMarkdownZip,
  importAnySupportedPaths,
  importHtmlFiles,
  importMarkdownFiles,
  importMarkdownFolder,
  importWordFiles,
  importZipFolder,
  renderNoteToStandaloneHtml
} from '../src/main/core/converter'

// 1x1 red PNG
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

// 200x100 PNG (2:1 aspect ratio) for verifying non-distorted Word image dimensions
function makePngWithSize(width: number, height: number): Buffer {
  const buf = Buffer.from(PNG_1X1)
  buf.writeUInt32BE(width, 16)
  buf.writeUInt32BE(height, 20)
  return buf
}

const PNG_200X100 = makePngWithSize(200, 100)
const SVG_SAMPLE = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60" width="120" height="60"><rect width="120" height="60" fill="#2563eb"/></svg>',
  'utf8'
)
// Minimal RIFF WEBP header (VP8X 80x40) for rasterizer hook testing
const WEBP_SAMPLE = (() => {
  const b = Buffer.alloc(30)
  b.write('RIFF', 0, 'ascii')
  b.writeUInt32LE(22, 4)
  b.write('WEBP', 8, 'ascii')
  b.write('VP8X', 12, 'ascii')
  b.writeUInt32LE(10, 16)
  b.writeUIntLE(79, 24, 3) // width - 1 = 79 -> 80px
  b.writeUIntLE(39, 27, 3) // height - 1 = 39 -> 40px
  return b
})()

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `mv-fidelity-${prefix}-`))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('Export 1:1 Image & Content Fidelity', () => {
  it('exports Markdown with all image syntaxes (standard, titled, HTML img, ref-def, escaped alt) and supports self-contained inline Base64 copy', async () => {
    const srcVault = makeTempDir('md-src')
    const dstVault = makeTempDir('md-dst')
    const outDir = makeTempDir('md-out')
    const db = new VaultDatabase(srcVault, 'Mac')
    const dstDb = new VaultDatabase(dstVault, 'Win')

    try {
      const a1 = db.saveAttachmentBuffer(PNG_1X1, 'plain.png', 'image/png')
      const a2 = db.saveAttachmentBuffer(PNG_200X100, 'banner.png', 'image/png')
      const a3 = db.saveAttachmentBuffer(SVG_SAMPLE, 'diagram.svg', 'image/svg+xml')

      const note = db.createNote({
        title: '关于 "架构" \\ 设计',
        isPinned: true,
        isFavorite: true,
        contentMd: [
          '# 架构文档',
          '',
          `![标准图](${a1.relPath})`,
          '',
          `![带标题图](${a2.relPath} "宽幅头图")`,
          '',
          `<img src="${a2.relPath}" alt="居中图" width="500px" data-align="center" />`,
          '',
          `![数组\\[0\\]](vault-asset://vault/${a3.relPath})`,
          '',
          '![引用图][logo]',
          '',
          '```markdown',
          `![代码块示例](${a1.relPath})`,
          '```',
          '',
          `[logo]: ${a3.relPath} "徽标"`
        ].join('\n')
      })

      // 1. Standard .md export copies ALL referenced assets beside the file and normalizes vault-asset://
      const mdPath = path.join(outDir, 'arch.md')
      const mdStats = exportNoteToMarkdownFile(db, note.id, mdPath, true)
      expect(mdStats.assetCount).toBe(3)
      expect(mdStats.missingAssets).toEqual([])
      for (const rel of [a1.relPath, a2.relPath, a3.relPath]) {
        expect(fs.existsSync(path.join(outDir, ...rel.split('/')))).toBe(true)
      }
      const exportedMd = fs.readFileSync(mdPath, 'utf8')
      expect(exportedMd).not.toContain('vault-asset://vault/')
      expect(exportedMd).toContain(`![带标题图](${a2.relPath} "宽幅头图")`)
      expect(exportedMd).toContain(`<img src="${a2.relPath}" alt="居中图" width="500px" data-align="center" />`)
      expect(exportedMd).toContain('pinned: true')
      expect(exportedMd).toContain('favorite: true')
      expect(exportedMd).toContain(`\`\`\`markdown\n![代码块示例](${a1.relPath})\n\`\`\``)

      // 2. Self-contained inlineAssets export (used by Copy File) embeds all images as Base64 data URIs
      const copyOutDir = makeTempDir('md-copy')
      const copyPath = path.join(copyOutDir, 'arch-copy.md')
      const copyStats = exportNoteToMarkdownFile(db, note.id, copyPath, {
        includeAssets: false,
        inlineAssets: true
      })
      expect(copyStats.assetCount).toBe(3)
      expect(copyStats.missingAssets).toEqual([])
      expect(fs.existsSync(path.join(copyOutDir, 'assets'))).toBe(false)
      const copiedMd = fs.readFileSync(copyPath, 'utf8')
      expect(copiedMd).toContain('data:image/png;base64,')
      expect(copiedMd).toContain('data:image/svg+xml;base64,')
      expect(copiedMd).toContain('width="500px" data-align="center"')
      // Fenced code block remains untouched
      expect(copiedMd).toContain(`\`\`\`markdown\n![代码块示例](${a1.relPath})\n\`\`\``)

      // 3. Importing the self-contained copied .md into a fresh vault restores title, flags, and all images 1:1
      const freshImport = await importMarkdownFiles(dstDb, [copyPath], null)
      expect(freshImport.warnings).toEqual([])
      expect(freshImport.importedNotes).toHaveLength(1)
      expect(freshImport.extractedImages).toBe(3)
      const restored = dstDb.getNote(freshImport.importedNotes[0].id)!
      expect(restored.title).toBe('关于 "架构" \\ 设计')
      expect(restored.isPinned).toBe(true)
      expect(restored.isFavorite).toBe(true)
      expect(restored.contentMd).toContain(`![带标题图](assets/`)
      expect(restored.contentMd).toContain('"宽幅头图"')
      expect(restored.contentMd).toContain('width="500px" data-align="center"')
      expect(restored.contentMd).not.toContain('data:image/')

      // 4. Re-importing the self-contained .md back into the original vault (where vault-asset:// was normalized)
      // matches the normalized note once updated, or re-importing into dstDb is 100% deduplicated!
      const dupInDst = await importMarkdownFiles(dstDb, [copyPath], null)
      expect(dupInDst).toMatchObject({ importedNotes: [], skippedDuplicates: 1, warnings: [] })
    } finally {
      db.close()
      dstDb.close()
    }
  })

  it('rewrites ALL image syntaxes (including HTML <img> and titled images) in nested ZIP and Git mirror exports', async () => {
    const srcVault = makeTempDir('zip-fid-src')
    const dstVault = makeTempDir('zip-fid-dst')
    const outDir = makeTempDir('zip-fid-out')
    const srcDb = new VaultDatabase(srcVault, 'Mac')
    const dstDb = new VaultDatabase(dstVault, 'Win')

    try {
      const f1 = srcDb.createFolder('产品', null)
      const f2 = srcDb.createFolder('设计', f1.id)
      const img = srcDb.saveAttachmentBuffer(PNG_200X100, 'ui.png', 'image/png')

      srcDb.createNote({
        folderId: f2.id,
        title: '视觉规范',
        contentMd: [
          '# 视觉规范',
          '',
          `![主图](${img.relPath} "首页头图")`,
          '',
          `<img src="${img.relPath}" alt="对齐图" width="420px" data-align="right" />`,
          '',
          '![引用][ref]',
          '',
          `[ref]: ${img.relPath}`
        ].join('\n')
      })

      // Verify ZIP export (scope to folder f1 so only our nested note is exported)
      const zipPath = path.join(outDir, 'vault.zip')
      const exported = await exportToMarkdownZip(srcDb, zipPath, { folderId: f1.id })
      expect(exported).toEqual({ noteCount: 1, assetCount: 1 })

      const zip = await JSZip.loadAsync(fs.readFileSync(zipPath))
      const mdEntry = await zip.file('产品/设计/视觉规范.md')!.async('string')
      expect(mdEntry).toContain(`![主图](../../${img.relPath} "首页头图")`)
      expect(mdEntry).toContain(`<img src="../../${img.relPath}" alt="对齐图" width="420px" data-align="right" />`)
      expect(mdEntry).toContain(`[ref]: ../../${img.relPath}`)
      expect(zip.file(img.relPath)).not.toBeNull()

      // Verify Git mirror export also rewrites HTML <img> and titled images
      srcDb.exportMirrorMarkdown()
      const mirroredMd = fs.readFileSync(
        path.join(srcVault, 'exports', '产品', '设计', '视觉规范.md'),
        'utf8'
      )
      expect(mirroredMd).toContain(`<img src="../../../${img.relPath}" alt="对齐图" width="420px" data-align="right" />`)
      expect(mirroredMd).toContain(`![主图](../../../${img.relPath} "首页头图")`)

      // Round-trip into a brand-new vault preserves 1:1 HTML <img> & titled images
      const imported = await importZipFolder(dstDb, zipPath, null)
      expect(imported.importedNotes).toHaveLength(1)
      expect(imported.warnings).toEqual([])
      const restored = dstDb.getNote(imported.importedNotes[0].id)!
      expect(restored.contentMd).toContain(`![主图](assets/`)
      expect(restored.contentMd).toContain('"首页头图"')
      expect(restored.contentMd).toContain('width="420px" data-align="right"')

      // Re-importing the exact same ZIP back into srcDb (even into another target folder!) deduplicates & creates ZERO folders
      const foldersBefore = srcDb.listFolders().length
      const otherRoot = srcDb.createFolder('迁入目录', null)
      const dupZipRes = await importZipFolder(srcDb, zipPath, otherRoot.id)
      expect(dupZipRes).toMatchObject({
        importedNotes: [],
        importedFolders: 0,
        extractedImages: 0,
        skippedDuplicates: 1,
        warnings: []
      })
      expect(srcDb.listFolders().length).toBe(foldersBefore + 1)
    } finally {
      srcDb.close()
      dstDb.close()
    }
  })

  it('exports Word (.docx) with HTML <img>, SVG, WebP, Base64 images, true aspect ratio, callouts, ordered/task lists, and zero leaked table comments', async () => {
    const vault = makeTempDir('docx-fid-vault')
    const outDir = makeTempDir('docx-fid-out')
    const db = new VaultDatabase(vault, 'Mac')

    try {
      const pngAtt = db.saveAttachmentBuffer(PNG_200X100, 'wide.png', 'image/png')
      const svgAtt = db.saveAttachmentBuffer(SVG_SAMPLE, 'vector.svg', 'image/svg+xml')
      const webpAtt = db.saveAttachmentBuffer(WEBP_SAMPLE, 'shot.webp', 'image/webp')

      const note = db.createNote({
        title: '全要素文档',
        contentMd: [
          '# 标题一',
          '',
          '包含 **“中文粗体”**、==高亮文字==、<u>下划线</u>、H~2~O 和 E=mc^2^。',
          '',
          '> [!TIP]',
          '> 这是一条提示卡片内容',
          '',
          '1. 第一步',
          '2. 第二步',
          '',
          '- [x] 已完成任务',
          '- [ ] 待处理任务',
          '',
          '<!-- mv-table: {"position":"center","widths":[180,260]} -->',
          '| 名称 | 说明 |',
          '| :--- | ---: |',
          '| 导出 | 1比1保真 |',
          '',
          `<img src="${pngAtt.relPath}" alt="居中宽图" width="300px" data-align="center" />`,
          '',
          `![矢量图](${svgAtt.relPath})`,
          '',
          `![WebP图](${webpAtt.relPath})`,
          '',
          `![内联图](data:image/png;base64,${PNG_1X1.toString('base64')})`
        ].join('\n')
      })

      const docxPath = path.join(outDir, '全要素文档.docx')
      const pngForWebp = makePngWithSize(80, 40)
      const pngForSvgFallback = makePngWithSize(120, 60)
      const stats = await exportNoteToDocxFile(db, note.id, docxPath, {
        rasterizeImageToPng: (_buf, mime) => (mime === 'image/webp' ? pngForWebp : pngForSvgFallback)
      })
      expect(stats.assetCount).toBe(4)

      const docxZip = await JSZip.loadAsync(fs.readFileSync(docxPath))
      const mediaEntries = Object.keys(docxZip.files).filter((name) => name.startsWith('word/media/'))
      expect(mediaEntries.length).toBeGreaterThanOrEqual(4)

      const docXml = await docxZip.file('word/document.xml')!.async('string')
      expect((docXml.match(/<w:drawing>/g) || []).length).toBe(4)
      // Raw HTML <img> and internal table comments must NEVER leak as literal text
      expect(docXml).not.toContain('<img ')
      expect(docXml).not.toContain('mv-table:')
      expect(docXml).not.toContain('[!TIP]')
      expect(docXml).not.toContain('[图片:')
      // Rich elements preserved 1:1
      expect(docXml).toContain('中文粗体')
      expect(docXml).toContain('高亮文字')
      expect(docXml).toContain('下划线')
      expect(docXml).toContain('提示')
      expect(docXml).toContain('☑ ')
      expect(docXml).toContain('☐ ')
      // Centered alignment for data-align="center" image & proportional 300x150 (2:1) EMU extent (300*9525=2857500, 150*9525=1428750)
      expect(docXml).toContain('w:val="center"')
      expect(docXml).toContain('cx="2857500"')
      expect(docXml).toContain('cy="1428750"')
      // Ordered list uses real numbering instead of bullets
      expect(docXml).toContain('w:numPr')

      // Mammoth re-import into a fresh vault recovers content & embedded images
      const dstDb = new VaultDatabase(makeTempDir('docx-fid-dst'), 'Win')
      try {
        const res = await importWordFiles(dstDb, [docxPath], null)
        expect(res.importedNotes).toHaveLength(1)
        expect(res.extractedImages).toBeGreaterThanOrEqual(3)
      } finally {
        dstDb.close()
      }
    } finally {
      db.close()
    }
  })

  it('exports standalone HTML/PDF with all image forms, hljs colors, callouts, highlights, MathML, image alignment, and clean HTML re-import dedup', async () => {
    const vault = makeTempDir('html-fid-vault')
    const outDir = makeTempDir('html-fid-out')
    const db = new VaultDatabase(vault, 'Mac')

    try {
      const att = db.saveAttachmentBuffer(PNG_1X1, 'shot.png', 'image/png')
      const note = db.createNote({
        title: 'A & B 报告',
        contentMd: [
          '# 概览',
          '',
          '公式 $E = mc^2$ 与 ==重点高亮== 以及 [[关联笔记]]。',
          '',
          '> [!WARNING]',
          '> 请注意检查图片导出',
          '',
          '```ts',
          'const answer = 42',
          '```',
          '',
          `![协议路径](vault-asset://vault/${att.relPath}?v=1)`,
          '',
          `<img src="${att.relPath}" alt="居中图" width="420px" data-align="center" loading="lazy" />`,
          '',
          `![JPG内联](data:image/jpg;base64,${PNG_1X1.toString('base64')})`
        ].join('\n')
      })

      const rendered = renderNoteToStandaloneHtml(db, note.id)
      expect(rendered.assetCount).toBe(1)
      expect(rendered.html).toContain('data:image/png;base64,')
      expect(rendered.html).toContain('data:image/jpg;base64,')
      expect(rendered.html).not.toContain('loading="lazy"')
      expect(rendered.html).toContain('class="md-highlight"')
      expect(rendered.html).toContain('class="md-callout md-callout-warning"')
      expect(rendered.html).toContain('<math ')
      expect(rendered.html).toContain('.hljs-keyword')
      expect(rendered.html).toContain('img[data-align="center"]')
      expect(rendered.html).toContain('data-mv-export-meta="true"')

      const htmlPath = path.join(outDir, 'report.html')
      exportNoteToHtmlFile(db, note.id, htmlPath)

      const dstDb = new VaultDatabase(makeTempDir('html-fid-dst'), 'Win')
      try {
        const first = await importHtmlFiles(dstDb, [htmlPath], null)
        expect(first.importedNotes).toHaveLength(1)
        const imported = dstDb.getNote(first.importedNotes[0].id)!
        // HTML entity unescaped cleanly & export metadata header stripped
        expect(imported.title).toBe('A & B 报告')
        expect(imported.contentMd).not.toContain('更新于')
        expect(imported.contentMd).toMatch(/!\[.*\]\(assets\//)

        // Second import is deduplicated & ignored
        const second = await importHtmlFiles(dstDb, [htmlPath], null)
        expect(second).toMatchObject({ importedNotes: [], skippedDuplicates: 1, warnings: [] })
      } finally {
        dstDb.close()
      }
    } finally {
      db.close()
    }
  })
})

describe('Import Deduplication Optimization', () => {
  it('deduplicates across folders, case/CRLF/trailing-whitespace/NFD-NFC variants, and never creates empty ghost folders', async () => {
    const vault = makeTempDir('dedup-opt-vault')
    const srcDir = makeTempDir('dedup-opt-src')
    const db = new VaultDatabase(vault, 'Mac')

    try {
      const workFolder = db.createFolder('工作', null)
      // Existing note with trailing newline & CRLF
      db.createNote({
        folderId: workFolder.id,
        title: 'API_Spec',
        contentMd: '# 接口文档\r\n\r\n正文内容\r\n'
      })
      db.createNote({
        folderId: workFolder.id,
        title: 'café记录',
        contentMd: '内容一致'
      })

      // Create nested folder containing ONLY duplicates (different case, LF without trailing newline, NFD filename)
      const dupRoot = path.join(srcDir, '全部重复目录')
      const dupSub = path.join(dupRoot, '子目录A')
      fs.mkdirSync(dupSub, { recursive: true })
      fs.writeFileSync(path.join(dupSub, 'api_spec.md'), '# 接口文档\n\n正文内容', 'utf8')
      fs.writeFileSync(path.join(dupSub, `${'café记录'.normalize('NFD')}.md`), '内容一致', 'utf8')

      const foldersBefore = db.listFolders().length
      const dupFolderRes = await importMarkdownFolder(db, dupRoot, null)
      expect(dupFolderRes).toEqual({
        importedNotes: [],
        importedFolders: 0,
        extractedImages: 0,
        skippedDuplicates: 2,
        warnings: []
      })
      // Zero empty ghost folders created
      expect(db.listFolders().length).toBe(foldersBefore)

      // Partial duplicate folder: 子目录A has only duplicate, 子目录B has 1 new note
      const partialRoot = path.join(srcDir, '部分重复目录')
      fs.mkdirSync(path.join(partialRoot, '纯重复子目录'), { recursive: true })
      fs.mkdirSync(path.join(partialRoot, '新内容子目录'), { recursive: true })
      fs.writeFileSync(path.join(partialRoot, '纯重复子目录', 'API_Spec.md'), '# 接口文档\n\n正文内容', 'utf8')
      fs.writeFileSync(path.join(partialRoot, '新内容子目录', '新笔记.md'), '# 全新内容', 'utf8')

      const partialRes = await importMarkdownFolder(db, partialRoot, null)
      expect(partialRes.importedNotes).toHaveLength(1)
      expect(partialRes.skippedDuplicates).toBe(1)
      expect(partialRes.importedFolders).toBe(2) // 部分重复目录 + 新内容子目录 (NOT 纯重复子目录)
      const names = db.listFolders().map((f) => f.name)
      expect(names).toContain('部分重复目录')
      expect(names).toContain('新内容子目录')
      expect(names).not.toContain('纯重复子目录')

      // Duplicate relative vs resolved paths in importAnySupportedPaths
      const relDupPath = path.join(dupSub, '.', 'api_spec.md')
      const exactPath = path.join(dupSub, 'api_spec.md')
      const pathDupRes = await importAnySupportedPaths(db, [exactPath, relDupPath], null)
      expect(pathDupRes).toMatchObject({ importedNotes: [], skippedDuplicates: 2, warnings: [] })
    } finally {
      db.close()
    }
  })
})
