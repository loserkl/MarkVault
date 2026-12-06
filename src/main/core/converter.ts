import fs from 'fs'
import path from 'path'
import os from 'os'
import { execFile } from 'child_process'
import { promisify } from 'util'
import mammoth from 'mammoth'
import TurndownService from 'turndown'
// @ts-ignore turndown-plugin-gfm lacks bundled TS definitions
import { gfm } from 'turndown-plugin-gfm'
import JSZip from 'jszip'
import * as XLSX from 'xlsx'
import MarkdownIt from 'markdown-it'
// @ts-ignore markdown-it-task-lists lacks TS definitions
import taskLists from 'markdown-it-task-lists'
import hljs from '../../shared/hljsCore'
import { sanitizeNoteHtml } from '../../shared/noteHtml'
import {
  BorderStyle,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType
} from 'docx'
import type { ImportResult, Note } from '../../shared/types'
import { VaultDatabase } from './database'
import {
  extFromMimeType,
  extractAssetRefsFromMarkdown,
  findMarkdownImages,
  mimeTypeFromExt,
  resolveInsideVault,
  resolveVaultAssetPath,
  sanitizeFileName
} from './pathUtils'

const execFileAsync = promisify(execFile)

function createTurndown(): TurndownService {
  const td = new TurndownService({
    headingStyle: 'atx',
    hr: '---',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '*'
  })
  td.use(gfm)
  // Keep line breaks clean
  td.addRule('imgWithAlt', {
    filter: 'img',
    replacement: (_content, node) => {
      const el = node as unknown as { getAttribute(name: string): string | null }
      const alt = (el.getAttribute('alt') || '').replace(/[\r\n]+/g, ' ')
      const src = el.getAttribute('src') || ''
      return src ? `![${alt}](${src})` : ''
    }
  })
  return td
}

function createMarkdownRenderer(): MarkdownIt {
  const md: MarkdownIt = new MarkdownIt({
    html: true,
    linkify: true,
    typographer: false,
    highlight(str: string, lang: string): string {
      if (lang && hljs.getLanguage(lang)) {
        try {
          return `<pre class="hljs"><code>${hljs.highlight(str, { language: lang, ignoreIllegals: true }).value}</code></pre>`
        } catch {
          // ignore
        }
      }
      return `<pre class="hljs"><code>${md.utils.escapeHtml(str)}</code></pre>`
    }
  })
  md.use(taskLists, { enabled: false, label: true })
  return md
}

/**
 * Convert legacy .doc binary file to temporary .docx using OS-native or installed tools.
 * - macOS: built-in /usr/bin/textutil (zero extra setup!)
 * - Windows: tries LibreOffice soffice, then Word COM via PowerShell
 */
async function convertLegacyDocToDocx(docFilePath: string): Promise<{ tmpDocx: string; cleanup: () => void }> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'markvault-doc-'))
  const baseName = path.basename(docFilePath, path.extname(docFilePath))
  const tmpDocx = path.join(tmpDir, `${baseName}.docx`)
  const cleanup = () => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }

  try {
    if (process.platform === 'darwin') {
      await execFileAsync('/usr/bin/textutil', ['-convert', 'docx', docFilePath, '-output', tmpDocx], {
        timeout: 30000
      })
      if (fs.existsSync(tmpDocx)) {
        return { tmpDocx, cleanup }
      }
      throw new Error('textutil 转换 .doc 失败，未生成输出文件')
    }

    if (process.platform === 'win32') {
      // 1. Try LibreOffice soffice
      try {
        await execFileAsync(
          'soffice',
          ['--headless', '--convert-to', 'docx', '--outdir', tmpDir, docFilePath],
          { timeout: 45000 }
        )
        if (fs.existsSync(tmpDocx)) {
          return { tmpDocx, cleanup }
        }
      } catch {
        // Fallback to Word COM via PowerShell
      }

      try {
        const psScript = [
          `$word = New-Object -ComObject Word.Application`,
          `$word.Visible = $false`,
          `$word.AutomationSecurity = 3`,
          `$word.DisplayAlerts = 0`,
          `try { $doc = $word.Documents.Open('${docFilePath.replace(/'/g, "''")}', $false, $true, $false); ` +
            `try { $doc.SaveAs([ref]'${tmpDocx.replace(/'/g, "''")}', [ref]16) } finally { $doc.Close(0) } ` +
            `} finally { $word.Quit(0) }`
        ].join('; ')
        await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
          timeout: 45000
        })
        if (fs.existsSync(tmpDocx)) {
          return { tmpDocx, cleanup }
        }
      } catch {
        // fall through
      }

      throw new Error(
        'Windows 下直接导入旧版 .doc 需要本机安装 Microsoft Word 或 LibreOffice，建议在 Word 中另存为 .docx 后再导入。'
      )
    }

    // Linux fallback: LibreOffice
    await execFileAsync(
      'soffice',
      ['--headless', '--convert-to', 'docx', '--outdir', tmpDir, docFilePath],
      { timeout: 45000 }
    )
    if (fs.existsSync(tmpDocx)) {
      return { tmpDocx, cleanup }
    }
    throw new Error('请安装 LibreOffice 或将 .doc 另存为 .docx 后导入。')
  } catch (err) {
    cleanup()
    throw err
  }
}

/**
 * Import one or more Word documents (.docx / .doc) into the Vault as Markdown notes,
 * extracting all embedded images into Vault/assets/ with POSIX relative paths.
 */
export async function importWordFiles(
  db: VaultDatabase,
  filePaths: string[],
  targetFolderId: string | null = null
): Promise<ImportResult> {
  const importedNotes: ImportResult['importedNotes'] = []
  const warnings: string[] = []
  let extractedImages = 0

  const turndown = createTurndown()

  for (const filePath of filePaths) {
    const ext = path.extname(filePath).toLowerCase()
    const rawTitle = path.basename(filePath, ext)
    let docxPath = filePath
    let cleanup: (() => void) | null = null

    try {
      if (ext === '.doc') {
        const converted = await convertLegacyDocToDocx(filePath)
        docxPath = converted.tmpDocx
        cleanup = converted.cleanup
      } else if (ext !== '.docx') {
        warnings.push(`跳过不支持的文件格式: ${path.basename(filePath)}`)
        continue
      }

      const fileBuffer = fs.readFileSync(docxPath)
      let imageIndex = 0
      const result = await mammoth.convertToHtml(
        { buffer: fileBuffer },
        {
          convertImage: mammoth.images.imgElement(async (image) => {
            imageIndex++
            const imgBuf = await image.readAsBuffer()
            const mime = image.contentType || 'image/png'
            const imgExt = extFromMimeType(mime)
            const att = db.saveAttachmentBuffer(
              imgBuf,
              `${sanitizeFileName(rawTitle)}-img-${imageIndex}.${imgExt}`,
              mime
            )
            extractedImages++
            return { src: att.relPath }
          })
        }
      )

      for (const msg of result.messages) {
        if (msg.type === 'warning') {
          warnings.push(`[${path.basename(filePath)}] ${msg.message}`)
        }
      }

      let markdown = turndown.turndown(result.value || '')
      markdown = markdown.replace(/\n{3,}/g, '\n\n').trim()

      const note = db.createNote({
        folderId: targetFolderId,
        title: rawTitle || '导入的 Word 文档',
        contentMd: markdown
      })
      importedNotes.push(note)
    } catch (err) {
      warnings.push(
        `导入 ${path.basename(filePath)} 失败: ${err instanceof Error ? err.message : String(err)}`
      )
    } finally {
      cleanup?.()
    }
  }

  return {
    importedNotes,
    importedFolders: 0,
    extractedImages,
    warnings
  }
}

interface ParsedFrontmatter {
  title?: string
  tags: string[]
  pinned?: boolean
  favorite?: boolean
  createdAt?: number
  body: string
}

export function parseYamlFrontmatter(rawMd: string): ParsedFrontmatter {
  const normalized = rawMd.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(normalized)
  if (!match) {
    return { tags: [], body: normalized }
  }

  const yamlBlock = match[1]
  const body = normalized.slice(match[0].length)
  const result: ParsedFrontmatter = { tags: [], body }

  const lines = yamlBlock.split('\n')
  let inTagsList = false
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue

    if (inTagsList && trimmed.startsWith('- ')) {
      const val = trimmed.slice(2).trim().replace(/^["']|["']$/g, '')
      if (val) result.tags.push(val)
      continue
    } else if (!trimmed.startsWith('- ')) {
      inTagsList = false
    }

    const kv = /^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/.exec(trimmed)
    if (!kv) continue
    const key = kv[1].toLowerCase()
    const rawVal = kv[2].trim()

    if (key === 'title') {
      result.title = rawVal.replace(/^["']|["']$/g, '')
    } else if (key === 'pinned') {
      result.pinned = rawVal.toLowerCase() === 'true'
    } else if (key === 'favorite') {
      result.favorite = rawVal.toLowerCase() === 'true'
    } else if (key === 'created_at' || key === 'date' || key === 'created') {
      const parsed = Date.parse(rawVal.replace(/^["']|["']$/g, ''))
      if (!Number.isNaN(parsed)) result.createdAt = parsed
    } else if (key === 'tags') {
      if (!rawVal) {
        inTagsList = true
      } else if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
        const inner = rawVal.slice(1, -1)
        const parts = inner
          .split(',')
          .map((s) => s.trim().replace(/^["']|["']$/g, ''))
          .filter(Boolean)
        result.tags.push(...parts)
      } else {
        result.tags.push(rawVal.replace(/^["']|["']$/g, ''))
      }
    }
  }
  return result
}

function decodeUriComponentSafe(str: string): string {
  try {
    return decodeURIComponent(str)
  } catch {
    return str
  }
}

function readTextFileSmart(filePath: string): string {
  const buf = fs.readFileSync(filePath)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch {
    try {
      return new TextDecoder('gb18030').decode(buf)
    } catch {
      return buf.toString('utf8')
    }
  }
}

async function importSingleMarkdownFile(
  db: VaultDatabase,
  filePath: string,
  targetFolderId: string | null,
  options: { localizeRemoteImages?: boolean },
  warnings: string[],
  sourceRoot = path.dirname(filePath)
): Promise<{ note: Note; extractedImages: number }> {
  const raw = readTextFileSmart(filePath)
  const parsed = parseYamlFrontmatter(raw)
  const fileBaseName = path.basename(filePath, path.extname(filePath))
  const title = parsed.title || fileBaseName || '无标题笔记'
  const sourceDir = path.dirname(filePath)

  let content = parsed.body
  let extractedImages = 0
  const images = findMarkdownImages(content)

  for (const img of images) {
    const rawSrc = img.src.trim()
    if (!rawSrc || rawSrc.startsWith('data:')) continue

    // Remote image localization (optional)
    if (/^https?:\/\//i.test(rawSrc)) {
      if (!options.localizeRemoteImages) continue
      try {
        const att = await downloadImportedImage(db, rawSrc)
        extractedImages++
        const replacement = img.isHtml
          ? img.fullMatch.replace(img.src, att.relPath)
          : `![${img.alt}](${att.relPath})`
        content = content.split(img.fullMatch).join(replacement)
      } catch {
        warnings.push(`下载网络图片失败，已保留原链接: ${rawSrc}`)
      }
      continue
    }

    try {
      const att = importLocalImage(db, rawSrc, sourceDir, sourceRoot)
      extractedImages++
      const replacement = img.isHtml
        ? img.fullMatch.replace(img.src, att.relPath)
        : `![${img.alt}](${att.relPath})`
      content = content.split(img.fullMatch).join(replacement)
    } catch {
      warnings.push(`跳过无法安全读取的本地图片: ${rawSrc}`)
    }
  }

  const note = db.createNote({
    folderId: targetFolderId,
    title,
    contentMd: content.trim(),
    isPinned: parsed.pinned,
    isFavorite: parsed.favorite,
    createdAt: parsed.createdAt
  })

  for (const tagName of parsed.tags) {
    try {
      const tag = db.createOrGetTag(tagName)
      db.addTagToNote(note.id, tag.id)
    } catch {
      // ignore empty tags
    }
  }

  return { note: db.getNote(note.id)!, extractedImages }
}

const MAX_IMPORTED_IMAGE_BYTES = 25 * 1024 * 1024

function importLocalImage(db: VaultDatabase, src: string, sourceDir: string, sourceRoot = sourceDir) {
  const relativeSrc = decodeUriComponentSafe(src).replace(/\\/g, '/')
  if (path.posix.isAbsolute(relativeSrc) || /^[a-z][a-z\d+.-]*:/i.test(relativeSrc)) {
    throw new Error('导入图片必须使用相对路径')
  }
  const relative = path.relative(sourceRoot, path.resolve(sourceDir, relativeSrc))
  const fullPath = resolveInsideVault(sourceRoot, relative)
  const mime = mimeTypeFromExt(path.extname(fullPath))
  const entry = fs.lstatSync(fullPath)
  if (!mime.startsWith('image/') || !entry.isFile() || entry.nlink > 1 || entry.size > MAX_IMPORTED_IMAGE_BYTES) {
    throw new Error('导入的本地图片格式、路径或大小不受支持')
  }
  return db.saveAttachmentBuffer(fs.readFileSync(fullPath), path.basename(fullPath), mime)
}

async function downloadImportedImage(db: VaultDatabase, url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) })
  const mime = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() ?? ''
  const ext = extFromMimeType(mime)
  if (!response.ok || !response.body || ext === 'bin' ||
      Number(response.headers.get('content-length')) > MAX_IMPORTED_IMAGE_BYTES) {
    await response.body?.cancel()
    throw new Error('远程图片的格式或大小不受支持')
  }

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_IMPORTED_IMAGE_BYTES) throw new Error('远程图片超过大小限制')
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }

  const pathname = new URL(response.url || url).pathname
  const name = path.basename(pathname, path.extname(pathname))
  return db.saveAttachmentBuffer(Buffer.concat(chunks, size), `${name || 'remote'}.${ext}`, mime)
}

/**
 * Import one or more Markdown files into the Vault.
 */
export async function importMarkdownFiles(
  db: VaultDatabase,
  filePaths: string[],
  targetFolderId: string | null = null,
  options: { localizeRemoteImages?: boolean } = {}
): Promise<ImportResult> {
  const importedNotes: ImportResult['importedNotes'] = []
  const warnings: string[] = []
  let extractedImages = 0

  for (const filePath of filePaths) {
    try {
      const res = await importSingleMarkdownFile(db, filePath, targetFolderId, options, warnings)
      importedNotes.push(res.note)
      extractedImages += res.extractedImages
    } catch (err) {
      warnings.push(
        `导入 ${path.basename(filePath)} 失败: ${err instanceof Error ? err.message : String(err)}`
      )
    }
  }

  return { importedNotes, importedFolders: 0, extractedImages, warnings }
}

/**
 * Recursively import a directory of Markdown files, mirroring folder hierarchy and copying local images.
 */
export async function importMarkdownFolder(
  db: VaultDatabase,
  dirPath: string,
  targetFolderId: string | null = null,
  options: { localizeRemoteImages?: boolean } = {}
): Promise<ImportResult> {
  const importedNotes: ImportResult['importedNotes'] = []
  const warnings: string[] = []
  let extractedImages = 0
  const createdFolderIds = new Set<string>()

  const rootName = path.basename(dirPath)
  const rootFolderId = db.findOrCreateFolderPath([rootName], targetFolderId)
  if (rootFolderId) createdFolderIds.add(rootFolderId)

  const walk = async (currentDir: string, parentFolderId: string | null): Promise<void> => {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
      const fullPath = path.join(currentDir, entry.name)
      if (entry.isDirectory()) {
        // Only create subfolder if it contains markdown files somewhere inside
        if (containsMarkdownFiles(fullPath)) {
          const subId = db.findOrCreateFolderPath([entry.name], parentFolderId)
          if (subId) createdFolderIds.add(subId)
          await walk(fullPath, subId)
        }
      } else if (entry.isFile() && /\.(md|markdown|txt)$/i.test(entry.name)) {
        try {
          const res = await importSingleMarkdownFile(db, fullPath, parentFolderId, options, warnings, dirPath)
          importedNotes.push(res.note)
          extractedImages += res.extractedImages
        } catch (err) {
          warnings.push(
            `导入 ${fullPath} 失败: ${err instanceof Error ? err.message : String(err)}`
          )
        }
      }
    }
  }

  await walk(dirPath, rootFolderId)

  return {
    importedNotes,
    importedFolders: createdFolderIds.size,
    extractedImages,
    warnings
  }
}

function containsMarkdownFiles(dir: string): boolean {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return false
  }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue
    if (e.isFile() && /\.(md|markdown|txt)$/i.test(e.name)) return true
    if (e.isDirectory() && containsMarkdownFiles(path.join(dir, e.name))) return true
  }
  return false
}

// ==================== Export Engine ====================

function buildNoteMarkdownWithFrontmatter(note: Note): string {
  const fm = [
    '---',
    `title: "${note.title.replace(/"/g, '\\"')}"`,
    `tags: [${note.tags.map((t) => `"${t.name.replace(/"/g, '\\"')}"`).join(', ')}]`,
    `created_at: "${new Date(note.createdAt).toISOString()}"`,
    `updated_at: "${new Date(note.updatedAt).toISOString()}"`,
    '---',
    ''
  ].join('\n')
  return `${fm}\n${note.contentMd}\n`
}

/**
 * Export a single note to a .md file (optionally copying referenced assets beside it).
 */
export function exportNoteToMarkdownFile(
  db: VaultDatabase,
  noteId: string,
  outputFilePath: string,
  includeAssets = true
): void {
  const note = db.getNote(noteId)
  if (!note) throw new Error('笔记不存在')

  fs.mkdirSync(path.dirname(outputFilePath), { recursive: true })
  fs.writeFileSync(outputFilePath, buildNoteMarkdownWithFrontmatter(note), 'utf8')

  if (includeAssets) {
    const outDir = path.dirname(outputFilePath)
    const refs = extractAssetRefsFromMarkdown(note.contentMd)
    for (const rel of refs) {
      try {
        const src = resolveVaultAssetPath(db.paths.root, rel)
        if (fs.lstatSync(src, { throwIfNoEntry: false })?.isFile()) {
          const dest = resolveVaultAssetPath(outDir, rel)
          if (src === dest) continue
          fs.mkdirSync(path.dirname(dest), { recursive: true })
          const tmpDir = fs.mkdtempSync(path.join(path.dirname(dest), '.markvault-'))
          try {
            const temp = path.join(tmpDir, 'asset')
            fs.copyFileSync(src, temp)
            fs.renameSync(temp, dest)
          } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true })
          }
        }
      } catch {
        // skip broken asset ref
      }
    }
  }
}

/**
 * Export a single note, folder, or the whole vault as a portable .zip bundle containing .md files + assets/.
 */
export async function exportToMarkdownZip(
  db: VaultDatabase,
  outputZipPath: string,
  scope: { noteId?: string; folderId?: string | null }
): Promise<{ noteCount: number; assetCount: number }> {
  const notes: Note[] = []
  if (scope.noteId) {
    const n = db.getNote(scope.noteId)
    if (n) notes.push(n)
  } else {
    const summaries = db.listNotes({ folderId: scope.folderId ?? undefined })
    for (const s of summaries) {
      const full = db.getNote(s.id)
      if (full) notes.push(full)
    }
  }

  const folders = db.listFolders()
  const folderMap = new Map(folders.map((f) => [f.id, f]))
  const getFolderSegs = (folderId: string | null): string[] => {
    const segs: string[] = []
    const visited = new Set<string>()
    let cur = folderId
    while (cur && !visited.has(cur)) {
      visited.add(cur)
      const f = folderMap.get(cur)
      if (!f) break
      segs.unshift(sanitizeFileName(f.name, 'folder'))
      cur = f.parentId
    }
    return segs
  }

  fs.mkdirSync(path.dirname(outputZipPath), { recursive: true })
  const zip = new JSZip()

  const usedNames = new Set<string>()
  const addedAssets = new Set<string>()

  for (const note of notes) {
    const segs = scope.noteId ? [] : getFolderSegs(note.folderId)
    const base = sanitizeFileName(note.title || '无标题笔记', 'note')
    let relMd = [...segs, `${base}.md`].join('/')
    let idx = 2
    while (usedNames.has(relMd.toLowerCase())) {
      relMd = [...segs, `${base}-${idx++}.md`].join('/')
    }
    usedNames.add(relMd.toLowerCase())

    const relPrefix = '../'.repeat(segs.length)
    const rewrittenNote: Note = {
      ...note,
      contentMd: note.contentMd.replace(
        /(!\[[^\]]*\]\()(assets\/[^)\s]+)(\))/g,
        `$1${relPrefix}$2$3`
      )
    }

    zip.file(relMd, buildNoteMarkdownWithFrontmatter(rewrittenNote))

    for (const assetRel of extractAssetRefsFromMarkdown(note.contentMd)) {
      if (addedAssets.has(assetRel)) continue
      try {
        const fullAsset = resolveVaultAssetPath(db.paths.root, assetRel)
        if (fs.lstatSync(fullAsset, { throwIfNoEntry: false })?.isFile()) {
          zip.file(assetRel, fs.readFileSync(fullAsset))
          addedAssets.add(assetRel)
        }
      } catch {
        // ignore
      }
    }
  }

  const zipBuf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  fs.writeFileSync(outputZipPath, zipBuf)
  return { noteCount: notes.length, assetCount: addedAssets.size }
}

/**
 * Render a note to a self-contained styled HTML string (with local images inlined as Base64).
 * Used both for Export HTML and for Electron printToPDF!
 */
export function renderNoteToStandaloneHtml(db: VaultDatabase, noteId: string): { html: string; title: string } {
  const note = db.getNote(noteId)
  if (!note) throw new Error('笔记不存在')

  const md = createMarkdownRenderer()
  const renderedBody = sanitizeNoteHtml(md.render(note.contentMd), {
    resolveImageSrc(src) {
      if (/^(https?:\/\/|data:)/i.test(src)) return src
      try {
        const relPath = decodeURIComponent(src).replace(/^\.\//, '')
        const fullPath = resolveVaultAssetPath(db.paths.root, relPath)
        const mime = mimeTypeFromExt(path.extname(fullPath))
        if (mime.startsWith('image/') && fs.lstatSync(fullPath, { throwIfNoEntry: false })?.isFile()) {
          return `data:${mime};base64,${fs.readFileSync(fullPath).toString('base64')}`
        }
      } catch {
        // Keep the image description when the source cannot be embedded.
      }
      return null
    }
  })

  const escapedTitle = note.title
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: http: https:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'" />
  <title>${escapedTitle}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif;
      color: #1f2937;
      background: #ffffff;
      line-height: 1.75;
      max-width: 820px;
      margin: 0 auto;
      padding: 36px 28px 64px;
      font-size: 15px;
    }
    h1, h2, h3, h4, h5, h6 {
      color: #111827;
      font-weight: 600;
      margin-top: 1.5em;
      margin-bottom: 0.6em;
      line-height: 1.35;
    }
    h1 { font-size: 1.9em; border-bottom: 1px solid #e5e7eb; padding-bottom: 0.3em; }
    h2 { font-size: 1.45em; border-bottom: 1px solid #f3f4f6; padding-bottom: 0.25em; }
    h3 { font-size: 1.2em; }
    p { margin: 0.8em 0; }
    a { color: #2563eb; text-decoration: none; }
    a:hover { text-decoration: underline; }
    code {
      font-family: "SF Mono", Menlo, Consolas, monospace;
      font-size: 0.9em;
      background: #f3f4f6;
      padding: 0.15em 0.4em;
      border-radius: 4px;
      color: #be185d;
    }
    pre.hljs {
      background: #0f172a;
      color: #e2e8f0;
      padding: 14px 16px;
      border-radius: 8px;
      overflow-x: auto;
      line-height: 1.55;
      margin: 1em 0;
    }
    pre.hljs code {
      background: transparent;
      color: inherit;
      padding: 0;
      font-size: 13px;
    }
    blockquote {
      border-left: 4px solid #3b82f6;
      background: #f8fafc;
      margin: 1em 0;
      padding: 0.6em 1em;
      color: #475569;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 1.2em 0;
      font-size: 14px;
    }
    th, td {
      border: 1px solid #d1d5db;
      padding: 8px 12px;
      text-align: left;
    }
    th { background: #f9fafb; font-weight: 600; }
    img {
      max-width: 100%;
      height: auto;
      border-radius: 6px;
      margin: 0.8em 0;
      display: block;
    }
    ul.contains-task-list { list-style: none; padding-left: 0.2em; }
    hr { border: none; border-top: 1px solid #e5e7eb; margin: 1.5em 0; }
    .doc-meta {
      font-size: 12px;
      color: #6b7280;
      margin-bottom: 24px;
      padding-bottom: 12px;
      border-bottom: 1px dashed #e5e7eb;
    }
    @media print {
      body { padding: 0; max-width: none; }
      pre.hljs { white-space: pre-wrap; word-break: break-word; }
    }
  </style>
</head>
<body>
  <div class="doc-meta">
    <strong>${escapedTitle}</strong> · 更新于 ${new Date(note.updatedAt).toLocaleString('zh-CN')}
  </div>
  ${renderedBody}
</body>
</html>`

  return { html, title: note.title }
}

export function exportNoteToHtmlFile(db: VaultDatabase, noteId: string, outputPath: string): void {
  const { html } = renderNoteToStandaloneHtml(db, noteId)
  fs.mkdirSync(path.dirname(outputPath), { recursive: true })
  fs.writeFileSync(outputPath, html, 'utf8')
}

/**
 * Export a Markdown note to a native Word (.docx) document with headings, formatting,
 * lists, code blocks, GFM tables, and embedded local images.
 */
export async function exportNoteToDocxFile(
  db: VaultDatabase,
  noteId: string,
  outputPath: string
): Promise<void> {
  const note = db.getNote(noteId)
  if (!note) throw new Error('笔记不存在')

  const md = new MarkdownIt({ html: false, linkify: true })
  const tokens = md.parse(note.contentMd, {})

  const children: Array<Paragraph | Table> = []

  // Helper to convert inline Markdown tokens to docx TextRun / ExternalHyperlink / ImageRun
  const buildInlineRuns = (inlineToken: { children?: ReturnType<typeof md.parse> | null }) => {
    const runs: Array<TextRun | ExternalHyperlink | ImageRun> = []
    const inlineChildren = inlineToken.children || []
    let bold = false
    let italics = false
    let strike = false
    let linkHref: string | null = null

    for (const t of inlineChildren) {
      if (t.type === 'strong_open') bold = true
      else if (t.type === 'strong_close') bold = false
      else if (t.type === 'em_open') italics = true
      else if (t.type === 'em_close') italics = false
      else if (t.type === 's_open') strike = true
      else if (t.type === 's_close') strike = false
      else if (t.type === 'link_open') linkHref = t.attrGet('href')
      else if (t.type === 'link_close') linkHref = null
      else if (t.type === 'softbreak' || t.type === 'hardbreak') {
        runs.push(new TextRun({ break: 1 }))
      } else if (t.type === 'code_inline') {
        runs.push(
          new TextRun({
            text: t.content,
            font: 'Consolas',
            shading: { type: ShadingType.CLEAR, fill: 'F3F4F6' }
          })
        )
      } else if (t.type === 'image') {
        const src = t.attrGet('src') || ''
        if (src.startsWith('assets/')) {
          try {
            const fullPath = resolveVaultAssetPath(db.paths.root, decodeURIComponent(src))
            if (fs.lstatSync(fullPath, { throwIfNoEntry: false })?.isFile()) {
              const ext = path.extname(fullPath).toLowerCase().replace('.', '')
              const imgType =
                ext === 'png'
                  ? 'png'
                  : ext === 'jpg' || ext === 'jpeg'
                    ? 'jpg'
                    : ext === 'gif'
                      ? 'gif'
                      : ext === 'bmp'
                        ? 'bmp'
                        : null
              if (imgType) {
                const imgBuf = fs.readFileSync(fullPath)
                runs.push(
                  new ImageRun({
                    data: imgBuf,
                    type: imgType,
                    transformation: { width: 480, height: 320 }
                  })
                )
                continue
              }
            }
          } catch {
            // fallback to text placeholder
          }
        }
        runs.push(new TextRun({ text: `[图片: ${t.content || src}]`, italics: true }))
      } else if (t.type === 'text') {
        if (linkHref) {
          runs.push(
            new ExternalHyperlink({
              link: linkHref,
              children: [
                new TextRun({
                  text: t.content,
                  color: '2563EB',
                  underline: {},
                  bold,
                  italics,
                  strike
                })
              ]
            })
          )
        } else {
          runs.push(new TextRun({ text: t.content, bold, italics, strike }))
        }
      }
    }
    return runs
  }

  const headingLevels: Record<string, (typeof HeadingLevel)[keyof typeof HeadingLevel]> = {
    h1: HeadingLevel.HEADING_1,
    h2: HeadingLevel.HEADING_2,
    h3: HeadingLevel.HEADING_3,
    h4: HeadingLevel.HEADING_4,
    h5: HeadingLevel.HEADING_5,
    h6: HeadingLevel.HEADING_6
  }

  let listLevel = -1
  let inBlockquote = false

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]

    if (tok.type === 'heading_open') {
      const level = headingLevels[tok.tag] || HeadingLevel.HEADING_2
      const inline = tokens[i + 1]
      children.push(
        new Paragraph({
          heading: level,
          spacing: { before: 220, after: 120 },
          children: inline ? buildInlineRuns(inline) : []
        })
      )
      i += 2
    } else if (tok.type === 'bullet_list_open' || tok.type === 'ordered_list_open') {
      listLevel++
    } else if (tok.type === 'bullet_list_close' || tok.type === 'ordered_list_close') {
      listLevel = Math.max(-1, listLevel - 1)
    } else if (tok.type === 'blockquote_open') {
      inBlockquote = true
    } else if (tok.type === 'blockquote_close') {
      inBlockquote = false
    } else if (tok.type === 'paragraph_open') {
      const inline = tokens[i + 1]
      const runs = inline ? buildInlineRuns(inline) : []
      if (listLevel >= 0) {
        children.push(
          new Paragraph({
            bullet: { level: Math.min(listLevel, 4) },
            spacing: { after: 80 },
            children: runs
          })
        )
      } else if (inBlockquote) {
        children.push(
          new Paragraph({
            indent: { left: 420 },
            border: { left: { style: BorderStyle.SINGLE, size: 18, color: '3B82F6', space: 8 } },
            shading: { type: ShadingType.CLEAR, fill: 'F8FAFC' },
            spacing: { before: 80, after: 80 },
            children: runs
          })
        )
      } else {
        children.push(new Paragraph({ spacing: { after: 120 }, children: runs }))
      }
      i += 2
    } else if (tok.type === 'fence' || tok.type === 'code_block') {
      const lines = tok.content.replace(/\n$/, '').split('\n')
      children.push(
        new Paragraph({
          shading: { type: ShadingType.CLEAR, fill: 'F1F5F9' },
          spacing: { before: 120, after: 120 },
          children: lines.flatMap((line, idx) => [
            new TextRun({ text: line, font: 'Consolas', size: 20 }),
            ...(idx < lines.length - 1 ? [new TextRun({ break: 1 })] : [])
          ])
        })
      )
    } else if (tok.type === 'table_open') {
      const tableRows: TableRow[] = []
      let currentCells: TableCell[] = []
      let isHeader = false
      i++
      while (i < tokens.length && tokens[i].type !== 'table_close') {
        const cur = tokens[i]
        if (cur.type === 'thead_open') isHeader = true
        else if (cur.type === 'thead_close') isHeader = false
        else if (cur.type === 'tr_open') currentCells = []
        else if (cur.type === 'tr_close') {
          if (currentCells.length > 0) {
            tableRows.push(new TableRow({ children: currentCells, tableHeader: isHeader }))
          }
        } else if (cur.type === 'th_open' || cur.type === 'td_open') {
          const inline = tokens[i + 1]
          currentCells.push(
            new TableCell({
              shading: isHeader ? { type: ShadingType.CLEAR, fill: 'F3F4F6' } : undefined,
              children: [new Paragraph({ children: inline ? buildInlineRuns(inline) : [] })]
            })
          )
          i += 2
        }
        i++
      }
      if (tableRows.length > 0) {
        children.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: tableRows
          })
        )
      }
    } else if (tok.type === 'hr') {
      children.push(
        new Paragraph({
          border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'D1D5DB', space: 4 } },
          spacing: { before: 120, after: 120 }
        })
      )
    }
  }

  // Ensure document always has at least one paragraph
  if (children.length === 0) {
    children.push(new Paragraph({ children: [new TextRun(note.title)] }))
  }

  const doc = new Document({
    title: note.title,
    sections: [{ children }]
  })

  const buffer = await Packer.toBuffer(doc)
  fs.mkdirSync(path.dirname(outputPath), { recursive: true })
  fs.writeFileSync(outputPath, buffer)
}

// ==================== Extended Multi-Format Importers (Excel/CSV, PDF, HTML, RTF) ====================

function escapeMdTableCell(val: unknown): string {
  if (val === null || val === undefined) return ''
  return String(val)
    .replace(/\r?\n/g, '<br>')
    .replace(/\|/g, '\\|')
    .trim()
}

/**
 * Import Excel (.xlsx / .xls) or CSV / TSV spreadsheets as clean GFM Markdown tables.
 */
export async function importExcelOrCsvFiles(
  db: VaultDatabase,
  filePaths: string[],
  targetFolderId: string | null = null
): Promise<ImportResult> {
  const importedNotes: ImportResult['importedNotes'] = []
  const warnings: string[] = []
  const MAX_ROWS_PER_SHEET = 2000

  for (const filePath of filePaths) {
    try {
      const ext = path.extname(filePath).toLowerCase()
      const title = path.basename(filePath, ext) || '导入表格'
      const buf = fs.readFileSync(filePath)
      const workbook = XLSX.read(buf, { type: 'buffer' })

      const sections: string[] = [`# ${title}`, '']
      let nonEmptySheets = 0

      for (const sheetName of workbook.SheetNames) {
        const sheet = workbook.Sheets[sheetName]
        if (!sheet) continue
        const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
          header: 1,
          defval: '',
          blankrows: false
        })
        if (rawRows.length === 0) continue

        nonEmptySheets++
        if (workbook.SheetNames.length > 1) {
          sections.push(`## ${sheetName}`, '')
        }

        const truncated = rawRows.length > MAX_ROWS_PER_SHEET
        const rows = rawRows.slice(0, MAX_ROWS_PER_SHEET)
        const colCount = Math.max(
          1,
          ...rows.map((r) => (Array.isArray(r) ? r.length : 0))
        )

        const formatRow = (row: unknown[]) => {
          const cells: string[] = []
          for (let c = 0; c < colCount; c++) {
            cells.push(escapeMdTableCell(row[c]))
          }
          return `| ${cells.join(' | ')} |`
        }

        sections.push(formatRow(rows[0] || []))
        sections.push(`| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`)
        for (let r = 1; r < rows.length; r++) {
          sections.push(formatRow(rows[r] || []))
        }
        if (truncated) {
          sections.push(
            '',
            `> [!NOTE]`,
            `> 原工作表共 ${rawRows.length} 行，为保障轻量流畅体验已截取前 ${MAX_ROWS_PER_SHEET} 行。`
          )
          warnings.push(`${path.basename(filePath)} (${sheetName}) 超过 ${MAX_ROWS_PER_SHEET} 行已自动截取`)
        }
        sections.push('')
      }

      if (nonEmptySheets === 0) {
        warnings.push(`${path.basename(filePath)} 为空表格，已跳过`)
        continue
      }

      const note = db.createNote({
        folderId: targetFolderId,
        title,
        contentMd: sections.join('\n').trim()
      })
      importedNotes.push(note)
    } catch (err) {
      warnings.push(
        `导入表格 ${path.basename(filePath)} 失败: ${err instanceof Error ? err.message : String(err)}`
      )
    }
  }

  return { importedNotes, importedFolders: 0, extractedImages: 0, warnings }
}

/**
 * Import PDF (.pdf) documents by extracting structured page text into Markdown.
 */
export async function importPdfFiles(
  db: VaultDatabase,
  filePaths: string[],
  targetFolderId: string | null = null
): Promise<ImportResult> {
  const importedNotes: ImportResult['importedNotes'] = []
  const warnings: string[] = []

  const { extractText, getDocumentProxy } = await import('unpdf')

  for (const filePath of filePaths) {
    try {
      const title = path.basename(filePath, path.extname(filePath)) || 'PDF 笔记'
      const buf = fs.readFileSync(filePath)
      const pdf = await getDocumentProxy(new Uint8Array(buf))
      const { text: pages } = await extractText(pdf, { mergePages: false })

      const pageArray = Array.isArray(pages) ? pages : [String(pages || '')]
      const cleanedPages = pageArray
        .map((p) =>
          p
            .replace(/\r\n/g, '\n')
            .replace(/[ \t]+\n/g, '\n')
            .replace(/\n{3,}/g, '\n\n')
            .trim()
        )
        .filter(Boolean)

      if (cleanedPages.length === 0) {
        warnings.push(
          `${path.basename(filePath)} 未检测到可提取文本（可能是纯图片扫描件 PDF）`
        )
        continue
      }

      const mdParts: string[] = [`# ${title}`, '']
      if (cleanedPages.length === 1) {
        mdParts.push(cleanedPages[0])
      } else {
        cleanedPages.forEach((pageText, idx) => {
          mdParts.push(`## 第 ${idx + 1} 页`, '', pageText, '')
        })
      }

      const note = db.createNote({
        folderId: targetFolderId,
        title,
        contentMd: mdParts.join('\n').trim()
      })
      importedNotes.push(note)
    } catch (err) {
      warnings.push(
        `导入 PDF ${path.basename(filePath)} 失败: ${err instanceof Error ? err.message : String(err)}`
      )
    }
  }

  return { importedNotes, importedFolders: 0, extractedImages: 0, warnings }
}

/**
 * Import HTML (.html / .htm) files cleanly to GFM Markdown while migrating local images into Vault/assets/.
 */
export async function importHtmlFiles(
  db: VaultDatabase,
  filePaths: string[],
  targetFolderId: string | null = null,
  sourceRoot?: string
): Promise<ImportResult> {
  const importedNotes: ImportResult['importedNotes'] = []
  const warnings: string[] = []
  let extractedImages = 0
  const turndown = createTurndown()

  for (const filePath of filePaths) {
    try {
      const rawHtml = readTextFileSmart(filePath)
      const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(rawHtml)
      const fileBase = path.basename(filePath, path.extname(filePath))
      const title = (titleMatch ? titleMatch[1].trim() : '') || fileBase || '导入网页'

      const bodyMatch = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(rawHtml)
      const cleanHtml = sanitizeNoteHtml(bodyMatch ? bodyMatch[1] : rawHtml)

      let markdown = turndown.turndown(cleanHtml).replace(/\n{3,}/g, '\n\n').trim()

      // Migrate local relative images referenced inside the HTML
      const sourceDir = path.dirname(filePath)
      const imgs = findMarkdownImages(markdown)
      for (const img of imgs) {
        const src = img.src.trim()
        if (!src || /^https?:\/\//i.test(src) || src.startsWith('data:')) continue
        try {
          const att = importLocalImage(db, src, sourceDir, sourceRoot ?? sourceDir)
          extractedImages++
          markdown = markdown.split(img.fullMatch).join(`![${img.alt}](${att.relPath})`)
        } catch {
          warnings.push(`跳过无法安全读取的本地图片: ${src}`)
        }
      }

      const note = db.createNote({
        folderId: targetFolderId,
        title,
        contentMd: markdown
      })
      importedNotes.push(note)
    } catch (err) {
      warnings.push(
        `导入 HTML ${path.basename(filePath)} 失败: ${err instanceof Error ? err.message : String(err)}`
      )
    }
  }

  return { importedNotes, importedFolders: 0, extractedImages, warnings }
}

/**
 * Import RTF (.rtf) rich text documents.
 * macOS uses native textutil -> HTML -> Markdown; Windows/Linux falls back to clean RTF text extraction.
 */
export async function importRtfFiles(
  db: VaultDatabase,
  filePaths: string[],
  targetFolderId: string | null = null
): Promise<ImportResult> {
  const importedNotes: ImportResult['importedNotes'] = []
  const warnings: string[] = []
  const turndown = createTurndown()

  for (const filePath of filePaths) {
    try {
      const title = path.basename(filePath, path.extname(filePath)) || 'RTF 笔记'
      let markdown = ''

      if (process.platform === 'darwin') {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'markvault-rtf-'))
        const tmpHtml = path.join(tmpDir, 'out.html')
        try {
          await execFileAsync('/usr/bin/textutil', ['-convert', 'html', filePath, '-output', tmpHtml], {
            timeout: 30000
          })
          const html = fs.readFileSync(tmpHtml, 'utf8')
          const bodyMatch = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(html)
          markdown = turndown.turndown(bodyMatch ? bodyMatch[1] : html).trim()
        } finally {
          try {
            fs.rmSync(tmpDir, { recursive: true, force: true })
          } catch {
            // ignore
          }
        }
      } else {
        const raw = fs.readFileSync(filePath, 'utf8')
        markdown = raw
          .replace(/\\par[d]?/g, '\n')
          .replace(/\\tab/g, '\t')
          .replace(/\\'([0-9a-fA-F]{2})/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
          .replace(/\\[a-z]+-?\d* ?/gi, '')
          .replace(/[{}]/g, '')
          .replace(/\n{3,}/g, '\n\n')
          .trim()
      }

      const note = db.createNote({
        folderId: targetFolderId,
        title,
        contentMd: markdown
      })
      importedNotes.push(note)
    } catch (err) {
      warnings.push(
        `导入 RTF ${path.basename(filePath)} 失败: ${err instanceof Error ? err.message : String(err)}`
      )
    }
  }

  return { importedNotes, importedFolders: 0, extractedImages: 0, warnings }
}

const MAX_ZIP_FILE_BYTES = 200 * 1024 * 1024 // 200 MB compressed archive cap
const MAX_ZIP_ENTRY_BYTES = 50 * 1024 * 1024 // 50 MB per extracted file
const MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES = 300 * 1024 * 1024 // 300 MB total extracted cap
const MAX_ZIP_ENTRIES = 10_000
const WINDOWS_RESERVED_NAME_RE = /^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i

const IMPORTABLE_FOLDER_DOC_EXTS = new Set([
  '.md',
  '.markdown',
  '.txt',
  '.docx',
  '.doc',
  '.xlsx',
  '.xls',
  '.csv',
  '.tsv',
  '.pdf',
  '.html',
  '.htm',
  '.rtf'
])

export interface ZipImportOptions {
  localizeRemoteImages?: boolean
  maxEntryBytes?: number
  maxTotalUncompressedBytes?: number
  maxEntries?: number
}

function isImportableFolderDocExt(ext: string): boolean {
  return IMPORTABLE_FOLDER_DOC_EXTS.has(ext.toLowerCase())
}

function isIgnoredImportSegment(segment: string): boolean {
  return segment === '__MACOSX' || segment === 'node_modules' || segment.startsWith('.')
}

function isIgnoredImportFileName(name: string): boolean {
  return isIgnoredImportSegment(name) || /^(thumbs\.db|desktop\.ini)$/i.test(name)
}

function decodeZipFileName(bytes: string[] | Uint8Array | Buffer): string {
  let raw: Uint8Array
  if (bytes instanceof Uint8Array) {
    raw = bytes
  } else if (Array.isArray(bytes)) {
    const nums = bytes.map((b) => (typeof b === 'number' ? b : String(b).charCodeAt(0)))
    raw = Uint8Array.from(nums)
  } else {
    raw = new Uint8Array(0)
  }

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw).normalize('NFC')
  } catch {
    try {
      return new TextDecoder('gb18030').decode(raw).normalize('NFC')
    } catch {
      return new TextDecoder('utf-8').decode(raw).normalize('NFC')
    }
  }
}

function sanitizeZipSegment(seg: string, isFile: boolean): string {
  if (
    seg &&
    !/[<>:"|?*\x00-\x1f]|[. ]$/.test(seg) &&
    !WINDOWS_RESERVED_NAME_RE.test(seg) &&
    seg.length <= 200 &&
    Buffer.byteLength(seg, 'utf8') <= 240
  ) {
    return seg
  }
  if (isFile) {
    const rawExt = path.extname(seg)
    const cleanExt = rawExt
      ? '.' + rawExt.slice(1).replace(/[<>:"/\\|?*\x00-\x1f. ]/g, '').slice(0, 20)
      : ''
    const base = rawExt ? seg.slice(0, -rawExt.length) : seg
    const safeBase = sanitizeFileName(base, 'file')
    return `${safeBase}${cleanExt}`
  }
  return sanitizeFileName(seg, 'folder')
}

type ParsedZipPath =
  | { status: 'ok'; segments: string[] }
  | { status: 'ignore' }
  | { status: 'unsafe'; reason: string }

function parseSafeZipEntryPath(entry: JSZip.JSZipObject): ParsedZipPath {
  const rawName = (entry.unsafeOriginalName ?? entry.name).normalize('NFC')

  // Never extract Unix symbolic links stored in ZIP archives
  if (typeof entry.unixPermissions === 'number' && (entry.unixPermissions & 0o170000) === 0o120000) {
    return { status: 'unsafe', reason: `跳过压缩包内符号链接: ${rawName}` }
  }

  if (rawName.includes('\x00')) {
    return { status: 'unsafe', reason: `跳过不安全的压缩包路径: ${rawName}` }
  }

  const normalized = rawName.replace(/\\/g, '/')
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    return { status: 'unsafe', reason: `跳过不安全的压缩包绝对路径: ${rawName}` }
  }

  const parts = normalized.split('/')
  while (parts.length > 0 && parts[parts.length - 1] === '') {
    parts.pop()
  }
  while (parts.length > 0 && parts[0] === '.') {
    parts.shift()
  }

  const nonEmptyParts = parts.filter((p) => p !== '')
  if (nonEmptyParts.length === 0) {
    return { status: 'ignore' }
  }

  if (nonEmptyParts.some((p) => p === '..' || p === '.')) {
    return { status: 'unsafe', reason: `跳过包含越权路径的压缩包条目: ${rawName}` }
  }

  for (let i = 0; i < nonEmptyParts.length; i++) {
    const seg = nonEmptyParts[i]
    if (isIgnoredImportSegment(seg)) {
      return { status: 'ignore' }
    }
    if (i === nonEmptyParts.length - 1 && isIgnoredImportFileName(seg)) {
      return { status: 'ignore' }
    }
  }

  const safeSegments = nonEmptyParts.map((seg, i) =>
    sanitizeZipSegment(seg, !entry.dir && i === nonEmptyParts.length - 1)
  )
  return { status: 'ok', segments: safeSegments }
}

class ZipSizeLimitError extends Error {
  public readonly isTotalLimit: boolean
  constructor(message: string, isTotalLimit: boolean) {
    super(message)
    this.isTotalLimit = isTotalLimit
  }
}

async function streamZipEntryToFile(
  entry: JSZip.JSZipObject,
  destPath: string,
  maxEntryBytes: number,
  remainingTotalBytes: number
): Promise<number> {
  const limit = Math.min(maxEntryBytes, remainingTotalBytes)
  fs.mkdirSync(path.dirname(destPath), { recursive: true })

  return new Promise<number>((resolve, reject) => {
    const readStream = entry.nodeStream('nodebuffer') as NodeJS.ReadableStream & {
      destroy?: (err?: Error) => void
      pause?: () => void
    }
    const writeStream = fs.createWriteStream(destPath, { flags: 'wx' })
    let written = 0
    let settled = false

    const fail = (err: Error) => {
      if (settled) return
      settled = true
      try {
        readStream.pause?.()
        readStream.destroy?.()
      } catch {
        // ignore
      }
      const cleanupAndReject = () => {
        try {
          if (fs.existsSync(destPath)) fs.unlinkSync(destPath)
        } catch {
          // ignore
        }
        reject(err)
      }
      if (writeStream.closed || writeStream.destroyed) {
        cleanupAndReject()
      } else {
        writeStream.once('close', cleanupAndReject)
        writeStream.destroy()
      }
    }

    readStream.on('data', (chunk: Buffer) => {
      if (settled) return
      written += chunk.byteLength
      if (written > limit) {
        const isTotal = written > remainingTotalBytes && written <= maxEntryBytes
        fail(
          new ZipSizeLimitError(
            isTotal
              ? '压缩包解压总大小超过安全上限，已停止继续解压'
              : `压缩包内单个文件超过大小限制 (${Math.max(1, Math.round(maxEntryBytes / 1024 / 1024))} MB)`,
            isTotal
          )
        )
        return
      }
      if (!writeStream.write(chunk)) {
        readStream.pause?.()
        writeStream.once('drain', () => {
          if (!settled) readStream.resume()
        })
      }
    })

    readStream.on('error', (err: Error) => fail(err))
    writeStream.on('error', (err: Error) => fail(err))

    readStream.on('end', () => {
      if (settled) return
      writeStream.end()
    })

    writeStream.on('finish', () => {
      if (settled) return
      settled = true
      resolve(written)
    })
  })
}

function containsImportableDocs(dir: string): boolean {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return false
  }
  for (const e of entries) {
    if (isIgnoredImportFileName(e.name)) continue
    if (e.isFile() && isImportableFolderDocExt(path.extname(e.name))) return true
    if (e.isDirectory() && containsImportableDocs(path.join(dir, e.name))) return true
  }
  return false
}

/**
 * Import an entire folder packaged as a .zip archive, preserving folder hierarchy,
 * supporting all MarkVault document formats (Markdown, Word, Excel/CSV, PDF, HTML, RTF)
 * and migrating referenced local images (including MarkVault's own ZIP exports).
 */
export async function importZipFolder(
  db: VaultDatabase,
  zipPath: string,
  targetFolderId: string | null = null,
  options: ZipImportOptions = {}
): Promise<ImportResult> {
  const importedNotes: ImportResult['importedNotes'] = []
  const warnings: string[] = []
  let extractedImages = 0
  const createdFolderIds = new Set<string>()

  const zipFileName = path.basename(zipPath)
  const maxEntryBytes = options.maxEntryBytes ?? MAX_ZIP_ENTRY_BYTES
  const maxTotalBytes = options.maxTotalUncompressedBytes ?? MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES
  const maxEntries = options.maxEntries ?? MAX_ZIP_ENTRIES

  let extractRoot: string | null = null

  try {
    const stat = fs.statSync(zipPath)
    if (!stat.isFile()) {
      warnings.push(`跳过无效压缩包: ${zipFileName}`)
      return { importedNotes, importedFolders: 0, extractedImages, warnings }
    }
    if (stat.size > MAX_ZIP_FILE_BYTES) {
      warnings.push(
        `压缩包 "${zipFileName}" 超过大小限制 (${Math.round(MAX_ZIP_FILE_BYTES / 1024 / 1024)} MB)`
      )
      return { importedNotes, importedFolders: 0, extractedImages, warnings }
    }

    const zipBuffer = fs.readFileSync(zipPath)
    let zip: JSZip
    try {
      zip = await JSZip.loadAsync(zipBuffer, { decodeFileName: decodeZipFileName })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (/encrypt/i.test(msg)) {
        warnings.push(`压缩包 "${zipFileName}" 已加密，暂不支持导入加密 ZIP 文件`)
      } else {
        warnings.push(`无法解析压缩包 "${zipFileName}"（文件可能已损坏或不是有效的 ZIP 格式）`)
      }
      return { importedNotes, importedFolders: 0, extractedImages, warnings }
    }

    const entries = Object.values(zip.files)
    if (entries.length > maxEntries) {
      warnings.push(`压缩包 "${zipFileName}" 包含条目过多（超过 ${maxEntries} 个），已中止导入`)
      return { importedNotes, importedFolders: 0, extractedImages, warnings }
    }

    extractRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'markvault-zip-'))
    const usedRelPaths = new Set<string>()
    let totalExtractedBytes = 0

    for (const entry of entries) {
      if (entry.dir) continue

      const parsedPath = parseSafeZipEntryPath(entry)
      if (parsedPath.status === 'ignore') continue
      if (parsedPath.status === 'unsafe') {
        warnings.push(parsedPath.reason)
        continue
      }

      const segments = [...parsedPath.segments]
      const fileName = segments[segments.length - 1]
      const ext = path.extname(fileName).toLowerCase()
      const isDoc = isImportableFolderDocExt(ext)
      const isImg = mimeTypeFromExt(ext).startsWith('image/')
      if (!isDoc && !isImg) continue

      // Avoid case-insensitive or post-sanitization collisions on disk
      let relPosix = segments.join('/')
      if (usedRelPaths.has(relPosix.toLowerCase())) {
        if (!isDoc) continue
        const base = ext ? fileName.slice(0, -ext.length) : fileName
        let suffix = 2
        while (usedRelPaths.has(relPosix.toLowerCase())) {
          segments[segments.length - 1] = `${base}-${suffix++}${ext}`
          relPosix = segments.join('/')
        }
      }

      let destPath: string
      try {
        destPath = resolveInsideVault(extractRoot, relPosix)
      } catch {
        warnings.push(`跳过不安全的压缩包路径: ${entry.unsafeOriginalName ?? entry.name}`)
        continue
      }

      const remaining = maxTotalBytes - totalExtractedBytes
      if (remaining <= 0) {
        warnings.push(`压缩包 "${zipFileName}" 解压总大小已达安全上限，已停止继续解压`)
        break
      }

      try {
        const entryLimit = isImg ? Math.min(MAX_IMPORTED_IMAGE_BYTES, maxEntryBytes) : maxEntryBytes
        const written = await streamZipEntryToFile(entry, destPath, entryLimit, remaining)
        totalExtractedBytes += written
        usedRelPaths.add(relPosix.toLowerCase())
      } catch (err) {
        if (err instanceof ZipSizeLimitError) {
          warnings.push(`[${zipFileName}] ${err.message}: ${relPosix}`)
          if (err.isTotalLimit) break
        } else {
          warnings.push(
            `解压 ${relPosix} 失败: ${err instanceof Error ? err.message : String(err)}`
          )
        }
      }
    }

    if (!containsImportableDocs(extractRoot)) {
      warnings.push(`压缩包 "${zipFileName}" 中未找到可导入的文档文件`)
      return { importedNotes, importedFolders: 0, extractedImages, warnings }
    }

    // Decide root folder cleanly:
    // If there are no root-level docs and exactly one top-level directory containing docs
    // (e.g. a zipped folder or MarkVault's own single-folder ZIP export alongside assets/),
    // unwrap that single directory to avoid redundant "Folder/Folder" double nesting.
    const topEntries = fs.readdirSync(extractRoot, { withFileTypes: true })
    const rootDocFiles = topEntries.filter(
      (e) => e.isFile() && !isIgnoredImportFileName(e.name) && isImportableFolderDocExt(path.extname(e.name))
    )
    const topDocDirs = topEntries.filter(
      (e) =>
        e.isDirectory() &&
        !isIgnoredImportSegment(e.name) &&
        containsImportableDocs(path.join(extractRoot!, e.name))
    )

    let walkStartDir = extractRoot
    let rootFolderName = path.basename(zipPath, path.extname(zipPath)) || '导入的压缩包'
    if (rootDocFiles.length === 0 && topDocDirs.length === 1) {
      rootFolderName = topDocDirs[0].name
      walkStartDir = path.join(extractRoot, topDocDirs[0].name)
    }

    const rootFolderId = db.findOrCreateFolderPath([rootFolderName], targetFolderId)
    if (rootFolderId) createdFolderIds.add(rootFolderId)

    const absorbSubResult = (r: ImportResult) => {
      importedNotes.push(...r.importedNotes)
      extractedImages += r.extractedImages
      warnings.push(...r.warnings)
    }

    const walkExtracted = async (currentDir: string, parentFolderId: string | null): Promise<void> => {
      const dirEntries = fs
        .readdirSync(currentDir, { withFileTypes: true })
        .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))

      for (const entry of dirEntries) {
        if (isIgnoredImportFileName(entry.name)) continue
        const fullPath = path.join(currentDir, entry.name)

        if (entry.isDirectory()) {
          if (containsImportableDocs(fullPath)) {
            const subId = db.findOrCreateFolderPath([entry.name], parentFolderId)
            if (subId) createdFolderIds.add(subId)
            await walkExtracted(fullPath, subId)
          }
          continue
        }

        if (!entry.isFile()) continue
        const ext = path.extname(entry.name).toLowerCase()
        if (!isImportableFolderDocExt(ext)) continue

        if (ext === '.md' || ext === '.markdown' || ext === '.txt') {
          try {
            const res = await importSingleMarkdownFile(
              db,
              fullPath,
              parentFolderId,
              options,
              warnings,
              extractRoot!
            )
            importedNotes.push(res.note)
            extractedImages += res.extractedImages
          } catch (err) {
            warnings.push(
              `导入 ${entry.name} 失败: ${err instanceof Error ? err.message : String(err)}`
            )
          }
        } else if (ext === '.docx' || ext === '.doc') {
          absorbSubResult(await importWordFiles(db, [fullPath], parentFolderId))
        } else if (ext === '.xlsx' || ext === '.xls' || ext === '.csv' || ext === '.tsv') {
          absorbSubResult(await importExcelOrCsvFiles(db, [fullPath], parentFolderId))
        } else if (ext === '.pdf') {
          absorbSubResult(await importPdfFiles(db, [fullPath], parentFolderId))
        } else if (ext === '.html' || ext === '.htm') {
          absorbSubResult(await importHtmlFiles(db, [fullPath], parentFolderId, extractRoot!))
        } else if (ext === '.rtf') {
          absorbSubResult(await importRtfFiles(db, [fullPath], parentFolderId))
        }
      }
    }

    await walkExtracted(walkStartDir, rootFolderId)
  } catch (err) {
    warnings.push(
      `导入压缩包 "${zipFileName}" 失败: ${err instanceof Error ? err.message : String(err)}`
    )
  } finally {
    if (extractRoot) {
      try {
        fs.rmSync(extractRoot, { recursive: true, force: true })
      } catch {
        // ignore temp cleanup errors
      }
    }
  }

  return {
    importedNotes,
    importedFolders: createdFolderIds.size,
    extractedImages,
    warnings
  }
}

/**
 * Import one or more .zip folder archives into the Vault.
 */
export async function importZipFolders(
  db: VaultDatabase,
  zipPaths: string[],
  targetFolderId: string | null = null,
  options: ZipImportOptions = {}
): Promise<ImportResult> {
  const importedNotes: ImportResult['importedNotes'] = []
  let importedFolders = 0
  let extractedImages = 0
  const warnings: string[] = []

  for (const zipPath of zipPaths) {
    const res = await importZipFolder(db, zipPath, targetFolderId, options)
    importedNotes.push(...res.importedNotes)
    importedFolders += res.importedFolders
    extractedImages += res.extractedImages
    warnings.push(...res.warnings)
  }

  return { importedNotes, importedFolders, extractedImages, warnings }
}

/**
 * Unified smart importer supporting Word, Excel/CSV, PDF, HTML, RTF, Markdown/TXT, ZIP archives and folders.
 */
export async function importAnySupportedPaths(
  db: VaultDatabase,
  filePaths: string[],
  targetFolderId: string | null = null
): Promise<ImportResult> {
  const wordFiles: string[] = []
  const excelFiles: string[] = []
  const pdfFiles: string[] = []
  const htmlFiles: string[] = []
  const rtfFiles: string[] = []
  const mdFiles: string[] = []
  const zipFiles: string[] = []
  const dirs: string[] = []
  const warnings: string[] = []

  for (const fp of filePaths) {
    if (!fs.existsSync(fp)) continue
    const stat = fs.statSync(fp)
    if (stat.isDirectory()) {
      dirs.push(fp)
      continue
    }
    const ext = path.extname(fp).toLowerCase()
    if (ext === '.docx' || ext === '.doc') wordFiles.push(fp)
    else if (ext === '.xlsx' || ext === '.xls' || ext === '.csv' || ext === '.tsv')
      excelFiles.push(fp)
    else if (ext === '.pdf') pdfFiles.push(fp)
    else if (ext === '.html' || ext === '.htm') htmlFiles.push(fp)
    else if (ext === '.rtf') rtfFiles.push(fp)
    else if (ext === '.md' || ext === '.markdown' || ext === '.txt' || ext === '.json')
      mdFiles.push(fp)
    else if (ext === '.zip') zipFiles.push(fp)
    else warnings.push(`暂不支持该文件格式: ${path.basename(fp)}`)
  }

  const importedNotes: ImportResult['importedNotes'] = []
  let importedFolders = 0
  let extractedImages = 0

  const absorb = (r: ImportResult) => {
    importedNotes.push(...r.importedNotes)
    importedFolders += r.importedFolders
    extractedImages += r.extractedImages
    warnings.push(...r.warnings)
  }

  if (wordFiles.length > 0) absorb(await importWordFiles(db, wordFiles, targetFolderId))
  if (excelFiles.length > 0) absorb(await importExcelOrCsvFiles(db, excelFiles, targetFolderId))
  if (pdfFiles.length > 0) absorb(await importPdfFiles(db, pdfFiles, targetFolderId))
  if (htmlFiles.length > 0) absorb(await importHtmlFiles(db, htmlFiles, targetFolderId))
  if (rtfFiles.length > 0) absorb(await importRtfFiles(db, rtfFiles, targetFolderId))
  if (mdFiles.length > 0) absorb(await importMarkdownFiles(db, mdFiles, targetFolderId))
  if (zipFiles.length > 0) absorb(await importZipFolders(db, zipFiles, targetFolderId))
  for (const d of dirs) absorb(await importMarkdownFolder(db, d, targetFolderId))

  return { importedNotes, importedFolders, extractedImages, warnings }
}

// ==================== Extended Exporters (Plain TXT & CSV Tables) ====================

export function exportNoteToTxtFile(db: VaultDatabase, noteId: string, outputPath: string): void {
  const note = db.getNote(noteId)
  if (!note) throw new Error('笔记不存在')

  const plain = note.contentMd
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '[图片: $1]')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/==([^=]+)==/g, '$1')
    .replace(/`([^`]+)`/g, '$1')

  fs.mkdirSync(path.dirname(outputPath), { recursive: true })
  fs.writeFileSync(outputPath, `${note.title}\n${'='.repeat(Math.min(40, note.title.length * 2))}\n\n${plain}\n`, 'utf8')
}

export function exportNoteTablesToCsvFile(
  db: VaultDatabase,
  noteId: string,
  outputPath: string
): { tableCount: number; rowCount: number } {
  const note = db.getNote(noteId)
  if (!note) throw new Error('笔记不存在')

  const md = new MarkdownIt({ html: false })
  const tokens = md.parse(note.contentMd, {})
  const csvLines: string[] = []
  let tableCount = 0
  let rowCount = 0

  const csvEscape = (cell: string) => {
    const cleaned = cell.replace(/<br\s*\/?>/gi, ' ').trim()
    if (/[",\n\r]/.test(cleaned)) {
      return `"${cleaned.replace(/"/g, '""')}"`
    }
    return cleaned
  }

  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type === 'table_open') {
      if (tableCount > 0) csvLines.push('')
      tableCount++
      let rowCells: string[] = []
      i++
      while (i < tokens.length && tokens[i].type !== 'table_close') {
        const cur = tokens[i]
        if (cur.type === 'tr_open') rowCells = []
        else if (cur.type === 'tr_close') {
          if (rowCells.length > 0) {
            csvLines.push(rowCells.map(csvEscape).join(','))
            rowCount++
          }
        } else if (cur.type === 'th_open' || cur.type === 'td_open') {
          const inline = tokens[i + 1]
          rowCells.push(inline ? inline.content : '')
          i += 2
        }
        i++
      }
    }
  }

  if (tableCount === 0) {
    throw new Error('当前笔记中没有检测到 Markdown 表格，无法导出 CSV')
  }

  fs.mkdirSync(path.dirname(outputPath), { recursive: true })
  // Prefix UTF-8 BOM so Microsoft Excel on Windows & macOS displays Chinese characters cleanly!
  fs.writeFileSync(outputPath, '\uFEFF' + csvLines.join('\r\n') + '\r\n', 'utf8')
  return { tableCount, rowCount }
}

