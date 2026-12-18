import { describe, expect, it } from 'vitest'
// @ts-expect-error domino ships untyped CJS bundled with turndown
import domino from '@mixmark-io/domino'
import {
  extractIdeClipboardLanguage,
  hasRichClipboardStructure,
  isIdeCodeClipboard,
  isInternalProseMirrorClipboard,
  isRawMarkdownSourceClipboard,
  parseOfficeHtmlToMarkdown,
  resolveOfficePasteImages,
  shouldPreferImagePaste
} from '../src/renderer/src/utils/officeRichPaste'
import { looksLikeMarkdown } from '../src/renderer/src/components/editor/markdownBridge'

const parseHtml = (html: string) => domino.createDocument(html) as unknown as Document

describe('Office / Word / Excel / Google Docs rich paste parser', () => {
  it('never hijacks Excel/Word clipboard payloads as PNG screenshots when real HTML/text exists', () => {
    // Excel puts BOTH image/png AND HTML <table> + TSV plain text into clipboard
    expect(
      shouldPreferImagePaste({
        hasImageFiles: true,
        html: '<html xmlns:x="urn:schemas-microsoft-com:office:excel"><body><table><tr><td>产品</td><td>金额</td></tr><tr><td>A</td><td>100</td></tr></table></body></html>',
        plain: '产品\t金额\nA\t100'
      })
    ).toBe(false)

    // Pure screenshot (no HTML, no text) -> MUST upload image
    expect(shouldPreferImagePaste({ hasImageFiles: true, html: '', plain: '' })).toBe(true)

    // Browser "Copy Image" (HTML only contains <img>, zero prose) -> MUST upload image
    expect(
      shouldPreferImagePaste({
        hasImageFiles: true,
        html: '<img src="https://example.com/chart.png" alt="chart">',
        plain: 'https://example.com/chart.png'
      })
    ).toBe(true)

    // Finder image file copy (filename in text/plain) -> MUST upload image
    expect(
      shouldPreferImagePaste({
        hasImageFiles: true,
        html: '',
        plain: '截屏2026-12-14.png'
      })
    ).toBe(true)
  })

  it('parses Microsoft Word HTML with conditional comments, MsoHeading, inline styles, and nested MsoListParagraph lists', () => {
    const wordHtml = `
      <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">
      <head>
        <!--[if gte mso 9]><xml><w:WordDocument><w:View>Normal</w:View></w:WordDocument></xml><![endif]-->
        <style>.MsoNormal { font-family: Calibri; }</style>
      </head>
      <body>
        <!--StartFragment-->
        <p class="MsoTitle">项目验收方案</p>
        <p class="MsoHeading2">核心要点</p>
        <p class="MsoNormal">支持 <span style="font-weight:700">加粗重点</span>、<span style="font-style:italic">斜体说明</span>、<span style="text-decoration:line-through">已废弃</span>、<span style="background-color:yellow">高亮提示</span> 与 <span style="font-family:Consolas,monospace">order_id</span>。<o:p>&nbsp;</o:p></p>
        <p class="MsoNormal"><o:p>&nbsp;</o:p></p>
        <p class="MsoListParagraph" style="mso-list:l0 level1 lfo1"><!--[if !supportLists]--><span>·<span>&nbsp;&nbsp;</span></span><!--[endif]-->一级无序条目</p>
        <p class="MsoListParagraph" style="mso-list:l0 level2 lfo1"><!--[if !supportLists]--><span>o<span>&nbsp;&nbsp;</span></span><!--[endif]-->二级嵌套条目</p>
        <p class="MsoListParagraph" style="mso-list:l1 level1 lfo2"><!--[if !supportLists]--><span>1.<span>&nbsp;&nbsp;</span></span><!--[endif]-->第一步核对</p>
        <p class="MsoListParagraph" style="mso-list:l1 level1 lfo2"><!--[if !supportLists]--><span>2.<span>&nbsp;&nbsp;</span></span><!--[endif]-->第二步发布</p>
        <p class="MsoNormal"><img src="file:///C:/Users/demo/AppData/Local/Temp/msohtmlclip1/image001.png" alt="broken"></p>
        <!--EndFragment-->
      </body>
      </html>
    `

    expect(hasRichClipboardStructure(wordHtml)).toBe(true)
    const res = parseOfficeHtmlToMarkdown(wordHtml, { parseHtml })
    expect(res).not.toBeNull()
    expect(res!.markdown).toContain('# 项目验收方案')
    expect(res!.markdown).toContain('## 核心要点')
    expect(res!.markdown).toContain('**加粗重点**')
    expect(res!.markdown).toContain('*斜体说明*')
    expect(res!.markdown).toContain('~~已废弃~~')
    expect(res!.markdown).toContain('==高亮提示==')
    expect(res!.markdown).toContain('`order_id`')
    expect(res!.markdown).toContain('- 一级无序条目')
    expect(res!.markdown).toContain('  - 二级嵌套条目')
    expect(res!.markdown).toContain('1. 第一步核对')
    expect(res!.markdown).toContain('2. 第二步发布')
    // Conditional XML metadata & broken local file:// images must be stripped cleanly
    expect(res!.markdown).not.toContain('WordDocument')
    expect(res!.markdown).not.toContain('file:///')
  })

  it('parses Excel/WPS spreadsheet HTML with merged banner header, colspan/rowspan, alignment, multiline cells, and empty trailing cols', () => {
    const excelHtml = `
      <html xmlns:x="urn:schemas-microsoft-com:office:excel">
      <head><meta name="ProgId" content="Excel.Sheet"><style>td { mso-number-format:General; }</style></head>
      <body>
        <!--StartFragment-->
        <table>
          <tr><td colspan="3" align="center"><b>2026年Q4销售汇总</b></td><td></td></tr>
          <tr><td>区域</td><td>负责人</td><td align="right">金额</td><td></td></tr>
          <tr><td rowspan="2">华东</td><td>张三<br>备选：李四</td><td align="right">12,800</td><td></td></tr>
          <tr><td>王五 | 代理</td><td align="right">9,500</td><td></td></tr>
          <tr><td></td><td></td><td></td><td></td></tr>
        </table>
        <!--EndFragment-->
      </body>
      </html>
    `

    const res = parseOfficeHtmlToMarkdown(excelHtml, { parseHtml })
    expect(res).not.toBeNull()
    expect(res!.kind).toBe('spreadsheet')
    expect(res!.tableRows).toBe(3)
    expect(res!.tableCols).toBe(3)
    expect(res!.markdown).toContain('### 2026年Q4销售汇总')
    expect(res!.markdown).toContain('| 区域 | 负责人 | 金额 |')
    expect(res!.markdown).toContain('| --- | --- | ---: |')
    expect(res!.markdown).toContain('| 华东 | 张三<br>备选：李四 | 12,800 |')
    // Rowspan cell keeps column 0 empty so column 1 ("王五 \| 代理") and column 2 ("9,500") stay aligned!
    expect(res!.markdown).toContain('|  | 王五 \\| 代理 | 9,500 |')
  })

  it('unwraps 1x1 single-cell Excel copies to plain inline text instead of an ugly 1x1 table', () => {
    const singleCellExcel = `
      <html xmlns:x="urn:schemas-microsoft-com:office:excel">
      <body><table><tr><td><b>¥12,345.67</b></td></tr></table></body>
      </html>
    `
    const res = parseOfficeHtmlToMarkdown(singleCellExcel, { parseHtml })
    expect(res?.kind).toBe('single-cell')
    expect(res?.markdown).toBe('**¥12,345.67**')
  })

  it('unwraps Google Docs fake bold wrapper without bolding the whole document', () => {
    const gdocsHtml = `
      <b style="font-weight:normal;" id="docs-internal-guid-1234">
        <p>普通正文包含 <span style="font-weight:700">真正加粗</span> 与 <a href="https://example.com">参考链接</a></p>
      </b>
    `
    const res = parseOfficeHtmlToMarkdown(gdocsHtml, { parseHtml })
    expect(res?.markdown).toBe('普通正文包含 **真正加粗** 与 [参考链接](https://example.com)')
  })

  it('extracts inline base64 images cleanly and replaces placeholders upon vault attachment upload', async () => {
    const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
    const htmlWithImg = `
      <h2>接口截图</h2>
      <p>说明文字</p>
      <p><img src="data:image/png;base64,${tinyPng}" alt="接口示意"></p>
    `
    const parsed = parseOfficeHtmlToMarkdown(htmlWithImg, { parseHtml })
    expect(parsed).not.toBeNull()
    expect(parsed!.images).toHaveLength(1)
    expect(parsed!.markdown).toContain('![接口示意](mv-paste-img://0)')

    const resolved = await resolveOfficePasteImages(parsed!.markdown, parsed!.images, async () => ({
      relPath: 'assets/paste-office-demo.png'
    }))
    expect(resolved.savedCount).toBe(1)
    expect(resolved.markdown).toContain('![接口示意](assets/paste-office-demo.png)')
    expect(resolved.markdown).not.toContain('mv-paste-img://')
  })

  it('recognizes IDE code editor HTML and internal ProseMirror slices cleanly', () => {
    expect(
      isIdeCodeClipboard({
        html: '<meta charset="utf-8"><div style="font-family: Menlo, monospace; white-space: pre;"><span>const x = 1;</span></div>',
        types: ['text/plain', 'text/html']
      })
    ).toBe(true)
    expect(
      isIdeCodeClipboard({
        html: '<p>普通段落</p>',
        types: ['vscode-editor-data', 'text/plain', 'text/html']
      })
    ).toBe(true)
    expect(
      isInternalProseMirrorClipboard('<div data-pm-slice="1 1 []"><div data-type="callout">note</div></div>')
    ).toBe(true)
  })

  it('recognizes raw Markdown copied from VS Code / Antigravity / IntelliJ / raw <pre> so README.md parses instead of becoming a code block', () => {
    const sampleMd = '# MarkVault\n\n## 系统架构\n\n| 目录 | 职责 |\n| --- | --- |\n| `src/main` | 主进程 |'

    // 1. VS Code / Antigravity IDE copying README.md
    expect(
      isRawMarkdownSourceClipboard({
        html: '<meta charset="utf-8"><div style="font-family: Menlo, monospace; white-space: pre;"><span># MarkVault</span></div>',
        plain: sampleMd,
        types: ['text/plain', 'text/html', 'vscode-editor-data'],
        ideLanguage: 'markdown',
        looksLikeMarkdown
      })
    ).toBe(true)

    // 2. IntelliJ IDEA / JetBrains copying README.md (wraps highlighted text in <pre style="font-family:'JetBrains Mono'">)
    const intellijHtml =
      '<html><body><pre style="background-color:#fff;font-family:\'JetBrains Mono\',monospace;"><b># MarkVault</b>\n\n## 系统架构</pre></body></html>'
    expect(isIdeCodeClipboard({ html: intellijHtml, types: ['text/plain', 'text/html'] })).toBe(true)
    expect(
      isRawMarkdownSourceClipboard({
        html: intellijHtml,
        plain: sampleMd,
        types: ['text/plain', 'text/html'],
        looksLikeMarkdown
      })
    ).toBe(true)

    // 3. Raw Markdown copied from chat / browser with auto-linkified <a> inside plain <div>
    expect(
      isRawMarkdownSourceClipboard({
        html: '<div># MarkVault<br>## 链接 <a href="https://github.com/loserkl/MarkVault">https://github.com/loserkl/MarkVault</a></div>',
        plain: sampleMd,
        types: ['text/plain', 'text/html'],
        looksLikeMarkdown
      })
    ).toBe(true)

    // 4. Non-Markdown SQL code copied from IntelliJ/VS Code MUST stay code (not raw Markdown)
    const sqlPlain = 'SELECT id, name FROM orders WHERE status = 1;'
    expect(
      isRawMarkdownSourceClipboard({
        html: '<pre style="font-family:\'JetBrains Mono\',monospace"><span>SELECT id, name FROM orders WHERE status = 1;</span></pre>',
        plain: sqlPlain,
        types: ['text/plain', 'text/html', 'vscode-editor-data'],
        ideLanguage: 'sql',
        looksLikeMarkdown
      })
    ).toBe(false)

    // 5. Real rendered Word/Web document with <h1>/<table>/MsoNormal MUST NOT be treated as raw Markdown
    expect(
      isRawMarkdownSourceClipboard({
        html: '<p class="MsoNormal"><strong>标题</strong></p><table><tr><td>A</td><td>B</td></tr></table>',
        plain: '# 标题\n\n- 条目',
        types: ['text/plain', 'text/html'],
        looksLikeMarkdown
      })
    ).toBe(false)

    // 6. extractIdeClipboardLanguage parses vscode-editor-data cleanly
    expect(
      extractIdeClipboardLanguage({
        types: ['text/plain', 'vscode-editor-data'],
        getData: (t) => (t === 'vscode-editor-data' ? JSON.stringify({ mode: 'markdown' }) : '')
      })
    ).toBe('markdown')
  })

  it('does not double-wrap nested Word bold/italic/strike tags such as <b><span style="font-weight:bold">', () => {
    const nestedWord =
      '<p class="MsoNormal"><b><span style="font-weight:bold">不要双粗</span></b> 与 <i><span style="font-style:italic">不要双斜</span></i> 与 <s><span style="text-decoration:line-through">不要双删</span></s></p>'
    const res = parseOfficeHtmlToMarkdown(nestedWord, { parseHtml })
    expect(res?.markdown).toBe('**不要双粗** 与 *不要双斜* 与 ~~不要双删~~')
  })

  it('unwraps <pre><code class="language-markdown|md"> directly into Markdown while keeping real code fences', () => {
    const html =
      '<div><pre><code class="language-markdown"># 直接解析标题\n\n- **要点一**\n- 要点二</code></pre><pre><code class="language-md">## 简写标题</code></pre><pre><code class="language-ts">const n = 1</code></pre></div>'
    const res = parseOfficeHtmlToMarkdown(html, { parseHtml })
    expect(res?.markdown).toContain('# 直接解析标题')
    expect(res?.markdown).toContain('- **要点一**')
    expect(res?.markdown).toContain('## 简写标题')
    expect(res?.markdown).not.toContain('```markdown')
    expect(res?.markdown).not.toContain('```md')
    expect(res?.markdown).toContain('```ts\nconst n = 1\n```')
  })
})
