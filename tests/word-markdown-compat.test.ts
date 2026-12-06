import fs from 'fs'
import path from 'path'
import os from 'os'
import JSZip from 'jszip'
import { afterEach, describe, expect, it } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'
import {
  createTurndown,
  importHtmlFiles,
  importMarkdownFiles,
  importMarkdownFolder,
  importWordFiles,
  parseYamlFrontmatter
} from '../src/main/core/converter'
import { markdownToTiptapHtml } from '../src/renderer/src/components/editor/markdownBridge'

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const TINY_PNG_BUFFER = Buffer.from(TINY_PNG_BASE64, 'base64')

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `markvault-compat-${prefix}-`))
  tempDirs.push(dir)
  return dir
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

/**
 * Build a minimal valid OOXML .docx buffer with custom Word styles (Chinese 标题 1, 引用, 代码),
 * highlight, underline, strikethrough, and a headerless table (the default in Word/WPS).
 */
async function buildCustomStyledDocx(): Promise<Buffer> {
  const zip = new JSZip()

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`
  )

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  )

  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`
  )

  zip.file(
    'word/styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="ZhH1"><w:name w:val="标题 1"/></w:style>
  <w:style w:type="paragraph" w:styleId="ZhQuote"><w:name w:val="引用"/></w:style>
  <w:style w:type="paragraph" w:styleId="ZhCode"><w:name w:val="代码块"/></w:style>
</w:styles>`
  )

  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:pPr><w:pStyle w:val="ZhH1"/></w:pPr>
      <w:r><w:t>速查总结</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:rPr><w:b/></w:rPr><w:t>重点：</w:t></w:r>
      <w:r><w:t>拿 open_id 的做法，</w:t></w:r>
      <w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t>高亮提示</w:t></w:r>
      <w:r><w:t>、</w:t></w:r>
      <w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>下划线</w:t></w:r>
      <w:r><w:t>和</w:t></w:r>
      <w:r><w:rPr><w:strike/></w:rPr><w:t>已废弃</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:pStyle w:val="ZhQuote"/></w:pPr>
      <w:r><w:t>这是一段中文引用内容</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:pStyle w:val="ZhCode"/></w:pPr>
      <w:r><w:t>const open_id = getOpenId()</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:pStyle w:val="ZhCode"/></w:pPr>
      <w:r><w:t>console.log(open_id)</w:t></w:r>
    </w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>授权方式</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>用户感知</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>能获取的数据</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>主动授权</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>需要用户确认</w:t></w:r></w:p></w:tc>
        <w:tc>
          <w:p><w:r><w:t>open_id</w:t></w:r></w:p>
          <w:p><w:r><w:t>头像 | 昵称</w:t></w:r></w:p>
        </w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:document>`
  )

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

describe('Word & HTML -> Markdown Conversion Compatibility', () => {
  it('converts pretty HTML & Mammoth <p>-wrapped tables (with or without <thead>, colspan/rowspan) into clean GFM tables', () => {
    const td = createTurndown()

    // Exact regression case from user screenshot: pretty-printed <thead> with <p> inside <th>/<td>
    const prettyTableHtml = `
      <h2>速查总结</h2>
      <table>
        <thead>
          <tr>
            <th align="left"><p>授权方式</p></th>
            <th align="center"><p>用户感知</p></th>
            <th align="right"><p>能获取的数据</p></th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><p>主动授权</p></td>
            <td><p>需要用户确认</p></td>
            <td><p>open_id</p><p>头像 | 昵称</p></td>
          </tr>
        </tbody>
      </table>
    `
    const md1 = td.turndown(prettyTableHtml)
    expect(md1).not.toContain('| | ---')
    expect(md1).toContain('| 授权方式 | 用户感知 | 能获取的数据 |')
    expect(md1).toContain('| :--- | :---: | ---: |')
    expect(md1).toContain('| 主动授权 | 需要用户确认 | open_id<br>头像 \\| 昵称 |')

    // Verify rendered HTML in editor bridge is a genuine <table> with preserved column alignment!
    const editorHtml = markdownToTiptapHtml(md1)
    expect(editorHtml).toContain('<table>')
    expect(editorHtml).toContain('<th style="text-align:left">授权方式</th>')
    expect(editorHtml).toContain('<th style="text-align:center">用户感知</th>')
    expect(editorHtml).toContain('<th style="text-align:right">能获取的数据</th>')
    expect(editorHtml).toContain('<td style="text-align:left">主动授权</td>')
    expect(editorHtml).toContain('open_id<br />头像 | 昵称')

    // Headerless Word table with rowspan + colspan
    const mergedTableHtml = `
      <table>
        <tr>
          <td><p>分组</p></td>
          <td colspan="2"><p>详情</p></td>
        </tr>
        <tr>
          <td rowspan="2"><p>微信</p></td>
          <td><p>静默授权</p></td>
          <td><p>仅 open_id</p></td>
        </tr>
        <tr>
          <td><p>主动授权</p></td>
          <td><p>用户信息</p></td>
        </tr>
      </table>
    `
    const md2 = td.turndown(mergedTableHtml)
    expect(md2).not.toContain('<table>')
    expect(md2).toContain('| 分组 | 详情 |  |')
    expect(md2).toContain('| 微信 | 静默授权 | 仅 open_id |')
    expect(md2).toContain('|  | 主动授权 | 用户信息 |')
  })

  it('converts GFM strikethrough (~~), mark (==), underline (<u>), nested task lists, code blocks, tight lists, and preserves identifiers', () => {
    const td = createTurndown()

    const html = `
      <p>拿 open_id 的做法：配置好 wx_login.html，放在 /web/static_files/[test]</p>
      <p><strong> 重点：</strong><mark>高亮</mark>、<u>下划线</u>、<del>删除线</del></p>
      <ul>
        <li><p><input type="checkbox" checked> 已完成</p></li>
        <li><p><input type="checkbox"> 未完成</p></li>
      </ul>
      <pre><code class="lang-ts">const wx_url = "/web/wxLogin.html"</code></pre>
    `
    const md = td.turndown(html)
    expect(md).toContain('open_id')
    expect(md).toContain('wx_login.html')
    expect(md).toContain('[test]')
    expect(md).not.toContain('open\\_id')
    expect(md).toContain('**重点：**')
    expect(md).toContain('==高亮==')
    expect(md).toContain('<u>下划线</u>')
    expect(md).toContain('~~删除线~~')
    expect(md).not.toMatch(/(?<!~)~删除线~(?!~)/)
    expect(md).toContain('- [x] 已完成\n- [ ] 未完成')
    expect(md).toContain('```ts\nconst wx_url = "/web/wxLogin.html"\n```')
  })

  it('imports Chinese-styled Word .docx (标题 1, 引用, 代码块, 高亮, 下划线, 删除线, 无表头表格) cleanly with zero style noise', async () => {
    const vaultDir = makeTempDir('docx-vault')
    const srcDir = makeTempDir('docx-src')
    const db = new VaultDatabase(vaultDir, 'MacBook')

    try {
      const docxPath = path.join(srcDir, '微信授权指南.docx')
      fs.writeFileSync(docxPath, await buildCustomStyledDocx())

      const res = await importWordFiles(db, [docxPath], null)
      expect(res.importedNotes.length).toBe(1)
      expect(res.warnings).toEqual([])

      const note = db.getNote(res.importedNotes[0].id)!
      expect(note.contentMd).toContain('# 速查总结')
      expect(note.contentMd).toContain('**重点：**')
      expect(note.contentMd).toContain('open_id')
      expect(note.contentMd).toContain('==高亮提示==')
      expect(note.contentMd).toContain('<u>下划线</u>')
      expect(note.contentMd).toContain('~~已废弃~~')
      expect(note.contentMd).toContain('> 这是一段中文引用内容')
      expect(note.contentMd).toContain('```\nconst open_id = getOpenId()\nconsole.log(open_id)\n```')
      expect(note.contentMd).toContain('| 授权方式 | 用户感知 | 能获取的数据 |')
      expect(note.contentMd).toContain('| 主动授权 | 需要用户确认 | open_id<br>头像 \\| 昵称 |')
    } finally {
      db.close()
    }
  })
})

describe('Markdown Import & CJK Rendering Compatibility', () => {
  it('renders CJK punctuation-adjacent bold/strikethrough and Obsidian callout aliases cleanly', () => {
    const md = [
      '**重点：**请使用**“微信登录”**功能，支持**（高并发）**与~~（旧版本）~~迁移。',
      '',
      '价格 2 * 3 * 4 = 24，变量 snake_case_var 保持原样。',
      '',
      '> [!INFO]',
      '> 这是 Obsidian 信息提示框'
    ].join('\n')

    const html = markdownToTiptapHtml(md)
    expect(html).toContain('<strong>重点：</strong>')
    expect(html).toContain('<strong>“微信登录”</strong>')
    expect(html).toContain('<strong>（高并发）</strong>')
    expect(html).toContain('<s>（旧版本）</s>')
    expect(html).toContain('2 * 3 * 4 = 24')
    expect(html).toContain('snake_case_var')
    expect(html).toContain('data-type="callout"')
    expect(html).toContain('data-kind="note"')
  })

  it('never swallows Markdown starting with horizontal rule --- as YAML frontmatter and cleans #tags', () => {
    const hrDoc = '---\n\n# 第一章\n\n正文内容\n\n---\n\n# 第二章\n'
    const parsedHr = parseYamlFrontmatter(hrDoc)
    expect(parsedHr.body).toContain('# 第一章')
    expect(parsedHr.body).toContain('# 第二章')

    const fmDoc = '---\ntitle: "架构笔记"\ntags: ["#前端", "#工程化"]\n---\n\n正文'
    const parsedFm = parseYamlFrontmatter(fmDoc)
    expect(parsedFm.title).toBe('架构笔记')
    expect(parsedFm.tags).toEqual(['前端', '工程化'])
    expect(parsedFm.body.trim()).toBe('正文')
  })

  it('migrates space/paren filenames, query-param images, Obsidian ![[img]], reference defs, root-relative & Base64 images while ignoring fenced code', async () => {
    const vaultDir = makeTempDir('md-compat-vault')
    const folderDir = makeTempDir('md-compat-folder')
    const db = new VaultDatabase(vaultDir, 'MacBook')

    try {
      fs.mkdirSync(path.join(folderDir, 'attachments'), { recursive: true })
      fs.mkdirSync(path.join(folderDir, 'sub', 'images'), { recursive: true })
      fs.writeFileSync(path.join(folderDir, 'sub', 'images', '微信图片 2026 (1).png'), TINY_PNG_BUFFER)
      fs.writeFileSync(path.join(folderDir, 'attachments', 'obsidian-shot.png'), TINY_PNG_BUFFER)
      fs.writeFileSync(path.join(folderDir, 'attachments', 'ref-logo.png'), TINY_PNG_BUFFER)

      const mdContent = [
        '# 多来源 Markdown 兼容测试',
        '',
        '![空格括号图](./images/微信图片 2026 (1).png?v=1#center)',
        '',
        '![[obsidian-shot.png|600]]',
        '',
        '![[obsidian-shot.png|架构图]]',
        '',
        '![根相对图](/attachments/ref-logo.png)',
        '',
        `![Base64内联](data:image/png;base64,${TINY_PNG_BASE64})`,
        '',
        '![引用图][logo]',
        '',
        '```markdown',
        '![代码块示例图](./not-a-real-file.png)',
        '```',
        '',
        '[logo]: ../attachments/ref-logo.png'
      ].join('\n')

      fs.writeFileSync(path.join(folderDir, 'sub', 'demo.md'), mdContent, 'utf8')

      const res = await importMarkdownFolder(db, folderDir, null)
      expect(res.importedNotes.length).toBe(1)
      expect(res.warnings).toEqual([])
      expect(res.extractedImages).toBeGreaterThanOrEqual(4)

      const note = db.getNote(res.importedNotes[0].id)!
      expect(note.contentMd).toMatch(/!\[空格括号图\]\(assets\//)
      expect(note.contentMd).toMatch(/!\[\]\(assets\//) // |600 width hint stripped from alt
      expect(note.contentMd).toMatch(/!\[架构图\]\(assets\//)
      expect(note.contentMd).toMatch(/!\[根相对图\]\(assets\//)
      expect(note.contentMd).toMatch(/!\[Base64内联\]\(assets\//)
      expect(note.contentMd).not.toContain('data:image/png;base64,')
      expect(note.contentMd).toMatch(/\[logo\]: assets\//)
      // Fenced code block example must remain untouched
      expect(note.contentMd).toContain('![代码块示例图](./not-a-real-file.png)')

      // Also verify HTML import extracts Base64 data URI images into Vault/assets/
      const htmlPath = path.join(folderDir, 'inline.html')
      fs.writeFileSync(
        htmlPath,
        `<html><head><title>内联图网页</title></head><body><p>测试</p><img src="data:image/png;base64,${TINY_PNG_BASE64}" alt="内联"/></body></html>`,
        'utf8'
      )
      const htmlRes = await importHtmlFiles(db, [htmlPath], null)
      expect(htmlRes.importedNotes.length).toBe(1)
      expect(htmlRes.extractedImages).toBe(1)
      const htmlNote = db.getNote(htmlRes.importedNotes[0].id)!
      expect(htmlNote.contentMd).toMatch(/!\[内联\]\(assets\//)
      expect(htmlNote.contentMd).not.toContain('data:image/png;base64,')

      // Verify single-file import rejects absolute OS path safely
      const unsafeMd = path.join(folderDir, 'unsafe.md')
      fs.writeFileSync(unsafeMd, '![bad](/etc/passwd.png)', 'utf8')
      const singleRes = await importMarkdownFiles(db, [unsafeMd], null)
      expect(singleRes.importedNotes.length).toBe(1)
      expect(singleRes.warnings.length).toBe(1)
    } finally {
      db.close()
    }
  })
})
