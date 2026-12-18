import fs from 'fs'
import path from 'path'
import os from 'os'
import JSZip from 'jszip'
import { afterEach, describe, expect, it } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'
import { areImportedNotesDuplicate } from '../src/main/core/pathUtils'
import {
  exportNoteTablesToCsvFile,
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

  it('deduplicates companion .md + .docx pairs across folder, ZIP, and multi-file imports while upgrading imageless .md to embedded .docx images', async () => {
    const seedVault = makeTempDir('companion-seed-vault')
    const frontendDir = path.join(makeTempDir('companion-src'), '前端')
    fs.mkdirSync(path.join(frontendDir, 'images'), { recursive: true })

    // Alternate 1x1 PNG (different bytes/SHA-256 to simulate Word re-encoding)
    const PNG_ALT = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF9sAAAAASUVORK5CYII=',
      'base64'
    )

    const seedDb = new VaultDatabase(seedVault, 'Seed')
    try {
      const seedPng1 = seedDb.saveAttachmentBuffer(PNG_1X1, 'node-arch.png', 'image/png')
      const seedPng2 = seedDb.saveAttachmentBuffer(PNG_ALT, 'layui-reencoded.png', 'image/png')

      // 1. Vue3: text-only with Vue <template>/<span> code block, smart quotes, autolink
      const vueMd = [
        '## 组合式 API',
        '',
        '使用**Vue3**开发“现代化”界面，访问 <https://vuejs.org/>。',
        '',
        '```vue',
        '<template>',
        '  <div class="app"><span>{{ msg }}</span></div>',
        '</template>',
        '```'
      ].join('\n')
      fs.writeFileSync(path.join(frontendDir, 'Vue3.md'), vueMd, 'utf8')
      const vueSeed = seedDb.createNote({
        title: 'Vue3',
        contentMd: `# Vue3\n\n## 组合式 API\n\n使用 **Vue3** 开发"现代化"界面，访问 [https://vuejs.org](https://vuejs.org)。\n\n\`\`\`vue\n<template>\n  <div class="app"><span>{{ msg }}</span></div>\n</template>\n\`\`\``
      })
      await exportNoteToDocxFile(seedDb, vueSeed.id, path.join(frontendDir, 'Vue3.docx'))

      // 2. JavaScript: fenced JS with `||`, `/* comment */`, multiplication, reference link, callout, task list
      const jsMd = [
        '# JavaScript 核心',
        '',
        '> [!TIP]',
        '> 参考 [MDN文档][mdn] 学习闭包与原型链。',
        '',
        '- [x] 掌握 Promise',
        '- [ ] 深入 EventLoop',
        '',
        '```js',
        'const fallback = a || b',
        'const product = m * n * p',
        '/* 块级注释 */',
        'const tpl = `hello ${name}`',
        '```',
        '',
        '[mdn]: https://developer.mozilla.org/'
      ].join('\n')
      fs.writeFileSync(path.join(frontendDir, 'JavaScript.md'), jsMd, 'utf8')
      const jsSeed = seedDb.createNote({ title: 'JavaScript', contentMd: jsMd })
      await exportNoteToDocxFile(seedDb, jsSeed.id, path.join(frontendDir, 'JavaScript.docx'))

      // 3. Node.js: .md only has a remote CDN image (0 local vault assets), while .docx embeds the real PNG!
      const nodeMdBody = [
        '## 事件循环与模块系统',
        '',
        'Node.js 基于 V8 引擎实现非阻塞 I/O，下面是架构示意图：',
        '',
        '![架构图](https://cdn.example.com/node-arch.png)'
      ].join('\n')
      fs.writeFileSync(path.join(frontendDir, 'Node.js.md'), nodeMdBody, 'utf8')
      const nodeSeed = seedDb.createNote({
        title: 'Node.js',
        contentMd: [
          '## 事件循环与模块系统',
          '',
          'Node.js 基于 V8 引擎实现非阻塞 I/O，下面是架构示意图：',
          '',
          `![架构图](${seedPng1.relPath})`
        ].join('\n')
      })
      await exportNoteToDocxFile(seedDb, nodeSeed.id, path.join(frontendDir, 'Node.js.docx'))

      // 4. Layui: .md already has local lossless PNG + `<i class="layui-icon"></i>` + GFM table,
      // while .docx embeds a Word-reencoded copy (different PNG bytes, same image count)
      fs.writeFileSync(path.join(frontendDir, 'images', 'layui.png'), PNG_1X1)
      const layuiMd = [
        '## Layui 表单组件',
        '',
        '| 组件 | 说明 |',
        '| :--- | :--- |',
        '| table | 数据表格 |',
        '| form | 表单校验 |',
        '',
        '```html',
        '<i class="layui-icon layui-icon-ok"></i>',
        '```',
        '',
        '![效果](images/layui.png)'
      ].join('\n')
      fs.writeFileSync(path.join(frontendDir, 'Layui.md'), layuiMd, 'utf8')
      const layuiSeed = seedDb.createNote({
        title: 'Layui',
        contentMd: layuiMd.replace('images/layui.png', seedPng2.relPath)
      })
      await exportNoteToDocxFile(seedDb, layuiSeed.id, path.join(frontendDir, 'Layui.docx'))

      // 5. CSS: .docx includes extra leading title & minor formatting variation
      const cssMd = '## Flex 布局\n\n使用 `display: flex` 实现居中对齐，配合 `gap: 12px` 控制间距。'
      fs.writeFileSync(path.join(frontendDir, 'CSS.md'), cssMd, 'utf8')
      const cssSeed = seedDb.createNote({
        title: 'CSS',
        contentMd: `# CSS\n\n## Flex 布局\n\n使用 display: flex 实现居中对齐，配合 gap: 12px 控制间距。`
      })
      await exportNoteToDocxFile(seedDb, cssSeed.id, path.join(frontendDir, 'CSS.docx'))

      // 6. 微信笔记: short Chinese note with curly vs straight quotes
      fs.writeFileSync(path.join(frontendDir, '微信笔记.md'), '记录“小程序”登录流程与 session_key 校验。', 'utf8')
      const wxSeed = seedDb.createNote({
        title: '微信笔记',
        contentMd: '记录"小程序"登录流程与 session_key 校验。'
      })
      await exportNoteToDocxFile(seedDb, wxSeed.id, path.join(frontendDir, '微信笔记.docx'))
    } finally {
      seedDb.close()
    }

    // --- Route A: importMarkdownFolder ---
    const folderDb = new VaultDatabase(makeTempDir('companion-folder-vault'), 'Mac')
    try {
      const first = await importMarkdownFolder(folderDb, frontendDir, null)
      expect(first.importedNotes).toHaveLength(6)
      expect(first.skippedDuplicates).toBe(6)

      const folder = folderDb.listFolders().find((f) => f.name === '前端')!
      expect(folder).toBeTruthy()
      const notes = folderDb.listNotes({ folderId: folder.id })
      expect(notes).toHaveLength(6)
      expect(notes.map((n) => n.title).sort()).toEqual(
        ['CSS', 'JavaScript', 'Layui', 'Node.js', 'Vue3', '微信笔记'].sort()
      )

      // Vue3 & JavaScript preserved clean native Markdown fences from .md
      const vueNote = folderDb.getNote(notes.find((n) => n.title === 'Vue3')!.id)!
      expect(vueNote.contentMd).toContain('```vue')
      const jsNote = folderDb.getNote(notes.find((n) => n.title === 'JavaScript')!.id)!
      expect(jsNote.contentMd).toContain('```js')
      expect(jsNote.contentMd).toContain('const fallback = a || b')

      // Node.js was upgraded in-place to .docx's embedded local PNG (single note, working offline image!)
      const nodeNote = folderDb.getNote(notes.find((n) => n.title === 'Node.js')!.id)!
      expect(nodeNote.contentMd).toMatch(/!\[.*?\]\(assets\//)
      expect(first.importedNotes.find((n) => n.title === 'Node.js')?.id).toBe(nodeNote.id)

      // Layui kept native .md with its original lossless PNG
      const layuiNote = folderDb.getNote(notes.find((n) => n.title === 'Layui')!.id)!
      expect(layuiNote.contentMd).toContain('```html')
      expect(layuiNote.contentMd).toMatch(/!\[效果\]\(assets\//)

      // Second folder import skips all 12 files cleanly with 0 new notes & 0 new folders
      const second = await importMarkdownFolder(folderDb, frontendDir, null)
      expect(second.importedNotes).toHaveLength(0)
      expect(second.importedFolders).toBe(0)
      expect(second.skippedDuplicates).toBe(12)
    } finally {
      folderDb.close()
    }

    // --- Route B: importZipFolder ---
    const zipPath = path.join(makeTempDir('companion-zip-out'), '前端.zip')
    const zip = new JSZip()
    for (const entry of fs.readdirSync(frontendDir, { withFileTypes: true })) {
      const full = path.join(frontendDir, entry.name)
      if (entry.isFile()) {
        zip.file(`前端/${entry.name}`, fs.readFileSync(full))
      } else if (entry.isDirectory()) {
        for (const sub of fs.readdirSync(full)) {
          zip.file(`前端/${entry.name}/${sub}`, fs.readFileSync(path.join(full, sub)))
        }
      }
    }
    fs.writeFileSync(zipPath, await zip.generateAsync({ type: 'nodebuffer' }))

    const zipDb = new VaultDatabase(makeTempDir('companion-zip-vault'), 'Mac')
    try {
      const firstZip = await importZipFolder(zipDb, zipPath, null)
      expect(firstZip.importedNotes).toHaveLength(6)
      expect(firstZip.skippedDuplicates).toBe(6)

      const secondZip = await importZipFolder(zipDb, zipPath, null)
      expect(secondZip.importedNotes).toHaveLength(0)
      expect(secondZip.importedFolders).toBe(0)
      expect(secondZip.skippedDuplicates).toBe(12)
    } finally {
      zipDb.close()
    }

    // --- Route C: importAnySupportedPaths (explicitly passing .docx BEFORE .md!) ---
    const multiDb = new VaultDatabase(makeTempDir('companion-multi-vault'), 'Mac')
    try {
      const picked = [
        path.join(frontendDir, 'Vue3.docx'),
        path.join(frontendDir, 'Node.js.docx'),
        path.join(frontendDir, 'Vue3.md'),
        path.join(frontendDir, 'Node.js.md')
      ]
      const res = await importAnySupportedPaths(multiDb, picked, null)
      expect(res.importedNotes).toHaveLength(2)
      expect(res.skippedDuplicates).toBe(2)

      const vue = multiDb.getNote(res.importedNotes.find((n) => n.title === 'Vue3')!.id)!
      expect(vue.contentMd).toContain('```vue')
      const node = multiDb.getNote(res.importedNotes.find((n) => n.title === 'Node.js')!.id)!
      expect(node.contentMd).toMatch(/!\[.*?\]\(assets\//)
    } finally {
      multiDb.close()
    }
  })

  it('never mutates pre-existing notes and never drops genuine edits, distinct companion contents, or replaced docx images', async () => {
    const srcDir = makeTempDir('companion-guard-src')
    const seedVault = makeTempDir('companion-guard-seed')
    const vault = makeTempDir('companion-guard-vault')

    const PNG_BLUE = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64'
    )

    const seedDb = new VaultDatabase(seedVault, 'Seed')
    const db = new VaultDatabase(vault, 'Mac')
    try {
      // 1. Pre-existing pinned note without images is NOT mutated when .docx with image arrives
      const existing = db.createNote({
        title: '历史笔记',
        contentMd: '这是一段已经存在于笔记库里的正文内容。',
        isPinned: true
      })
      const att1 = seedDb.saveAttachmentBuffer(PNG_1X1, 'img1.png', 'image/png')
      const histSeed = seedDb.createNote({
        title: '历史笔记',
        contentMd: `这是一段已经存在于笔记库里的正文内容。\n\n![图](${att1.relPath})`
      })
      const histDocx = path.join(srcDir, '历史笔记.docx')
      await exportNoteToDocxFile(seedDb, histSeed.id, histDocx)

      const histRes = await importWordFiles(db, [histDocx], null)
      expect(histRes.importedNotes).toHaveLength(0)
      expect(histRes.skippedDuplicates).toBe(1)
      expect(db.getNote(existing.id)).toMatchObject({
        revision: existing.revision,
        isPinned: true,
        contentMd: '这是一段已经存在于笔记库里的正文内容。'
      })

      // 2. Same-basename .md + .docx with genuinely DIFFERENT content are BOTH imported
      const diffDir = path.join(srcDir, '不同内容同名')
      fs.mkdirSync(diffDir, { recursive: true })
      fs.writeFileSync(
        path.join(diffDir, '记录.md'),
        '这是一份关于前端 Vue3 响应式原理与编译优化的技术笔记，包含 ref 和 reactive 的实现细节。',
        'utf8'
      )
      const diffSeed = seedDb.createNote({
        title: '记录',
        contentMd: '本周财务预算复盘报告：服务器采购费用、云存储成本以及季度人力支出明细汇总。'
      })
      await exportNoteToDocxFile(seedDb, diffSeed.id, path.join(diffDir, '记录.docx'))

      const diffRes = await importMarkdownFolder(db, diffDir, null)
      expect(diffRes.importedNotes).toHaveLength(2)
      expect(diffRes.skippedDuplicates).toBe(0)

      // 3. Re-importing a .docx whose embedded image bytes were replaced imports the new version
      const imgDocSeed1 = seedDb.createNote({
        title: '截图变更',
        contentMd: `配图说明正文\n\n![图](${att1.relPath})`
      })
      const imgDocxPath = path.join(srcDir, '截图变更.docx')
      await exportNoteToDocxFile(seedDb, imgDocSeed1.id, imgDocxPath)

      const firstDocx = await importWordFiles(db, [imgDocxPath], null)
      expect(firstDocx.importedNotes).toHaveLength(1)

      const att2 = seedDb.saveAttachmentBuffer(PNG_BLUE, 'img2.png', 'image/png')
      const imgDocSeed2 = seedDb.createNote({
        title: '截图变更',
        contentMd: `配图说明正文\n\n![图](${att2.relPath})`
      })
      await exportNoteToDocxFile(seedDb, imgDocSeed2.id, imgDocxPath)

      const updatedDocx = await importWordFiles(db, [imgDocxPath], null)
      expect(updatedDocx.importedNotes).toHaveLength(1)
      expect(updatedDocx.skippedDuplicates).toBe(0)

      // 4. Genuine 1-task toggle in standalone .md is STILL imported (strict mode, no fuzzy drop)
      const taskMdPath = path.join(srcDir, '清单.md')
      fs.writeFileSync(taskMdPath, '# 待办\n\n- [ ] 买咖啡\n- [ ] 写单测\n- [ ] 发版本\n', 'utf8')
      const t1 = await importMarkdownFiles(db, [taskMdPath], null)
      expect(t1.importedNotes).toHaveLength(1)

      fs.writeFileSync(taskMdPath, '# 待办\n\n- [x] 买咖啡\n- [ ] 写单测\n- [ ] 发版本\n', 'utf8')
      const t2 = await importMarkdownFiles(db, [taskMdPath], null)
      expect(t2.importedNotes).toHaveLength(1)
      expect(t2.skippedDuplicates).toBe(0)

      // 5. 1x1 Word code-block table with `<br>` and escaped `\|\|` matches fenced JS code block strictly
      const tableCodeMatch = areImportedNotesDuplicate(
        {
          title: 'Snippet',
          contentMd: '```js\nconst a = 1\nconst b = a || 2\n```'
        },
        {
          title: 'Snippet',
          contentMd: '| `const a = 1`<br>`const b = a \\|\\| 2` |\n| --- |'
        }
      )
      expect(tableCodeMatch).toEqual({ isDuplicate: true, incomingHasRicherImages: false })
    } finally {
      seedDb.close()
      db.close()
    }
  })

  it('directly parses md/markdown fenced blocks when exporting to HTML, DOCX, and CSV', async () => {
    const vault = makeTempDir('md-unwrap-export-vault')
    const outDir = makeTempDir('md-unwrap-export-out')
    const db = new VaultDatabase(vault, 'Mac')
    try {
      const note = db.createNote({
        title: 'MD围栏直出导出测试',
        contentMd: [
          '```markdown',
          '## 导出标题',
          '',
          '正文包含 **加粗**。',
          '',
          '| 名称 | 数量 |',
          '| --- | --- |',
          '| 苹果 | 3 |',
          '```'
        ].join('\n')
      })

      const { html: standaloneHtml } = renderNoteToStandaloneHtml(db, note.id)
      expect(standaloneHtml).toContain('<h2>导出标题</h2>')
      expect(standaloneHtml).toContain('<strong>加粗</strong>')
      expect(standaloneHtml).toContain('<table>')
      expect(standaloneHtml).not.toContain('<pre class="hljs">')

      const docxPath = path.join(outDir, 'unwrap.docx')
      await exportNoteToDocxFile(db, note.id, docxPath)
      const docxZip = await JSZip.loadAsync(fs.readFileSync(docxPath))
      const docXml = await docxZip.file('word/document.xml')!.async('string')
      expect(docXml).toContain('导出标题')
      expect(docXml).toContain('Heading2')
      expect(docXml).toContain('<w:tbl>')

      const csvPath = path.join(outDir, 'tables.csv')
      const csvStats = exportNoteTablesToCsvFile(db, note.id, csvPath)
      expect(csvStats).toEqual({ tableCount: 1, rowCount: 2 })
      expect(fs.readFileSync(csvPath, 'utf8')).toContain('名称,数量')
    } finally {
      db.close()
    }
  })
})
