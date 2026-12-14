// 本地 HTML 插件的安全目录隔离协议（mv-local-web://）与路径解析服务。
// 每个本地 HTML 入口被限定在其所在目录子树内，支持同目录 CSS/JS/ES Module/fetch/图片/子页面，
// 同时阻止目录穿越（../）、符号链接逃逸及跨站点 Cookie 共享，且在严格离线模式下照常可用。
import { createHash } from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { Readable } from 'stream'
import { fileURLToPath, pathToFileURL } from 'url'
import {
  extractSuggestedNameFromPath,
  formatLocalHtmlDisplayPath,
  isLocalHtmlExtension,
  isLocalHtmlFileUrl
} from '../../shared/localHtmlUrl'
import type { LocalHtmlTargetResolution } from '../../shared/types'

export const LOCAL_WEB_SCHEME = 'mv-local-web'
export const LOCAL_WEB_PARTITION = 'persist:markvault-local-web-tools'

const MAX_TITLE_SNIFF_BYTES = 16 * 1024

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.xhtml': 'application/xhtml+xml; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  '.wasm': 'application/wasm',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.tsv': 'text/tab-separated-values; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm'
}

export function mimeTypeFromLocalWebExt(ext: string): string {
  return MIME_BY_EXT[ext.toLowerCase()] ?? 'application/octet-stream'
}

export function isPathInsideRoot(rootDir: string, candidatePath: string): boolean {
  const normRoot = process.platform === 'win32' ? rootDir.toLowerCase() : rootDir
  const normTarget = process.platform === 'win32' ? candidatePath.toLowerCase() : candidatePath
  const rel = path.relative(normRoot, normTarget)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
}

function decodeBasicHtmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number(dec)
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const code = parseInt(hex, 16)
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
}

export function extractHtmlTitleFromFile(filePath: string): string | null {
  let fd: number | null = null
  try {
    fd = fs.openSync(filePath, 'r')
    const buf = Buffer.alloc(MAX_TITLE_SNIFF_BYTES)
    const bytesRead = fs.readSync(fd, buf, 0, MAX_TITLE_SNIFF_BYTES, 0)
    if (bytesRead <= 0) return null
    const snippet = buf.subarray(0, bytesRead).toString('utf8')
    const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(snippet)
    if (!match) return null
    const cleaned = decodeBasicHtmlEntities(match[1]).replace(/\s+/g, ' ').trim()
    return cleaned ? cleaned.slice(0, 48) : null
  } catch {
    return null
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd)
      } catch {
        // ignore close failure
      }
    }
  }
}

export function fileUrlToLocalPathAndParts(rawFileUrl: string): {
  filePath: string
  search: string
  hash: string
} {
  if (!isLocalHtmlFileUrl(rawFileUrl)) {
    throw new Error('仅支持本地 .html 或 .htm 文件地址')
  }
  const parsed = new URL(rawFileUrl.trim())
  const search = parsed.search
  const hash = parsed.hash
  parsed.search = ''
  parsed.hash = ''
  const filePath = fileURLToPath(parsed)
  if (!isLocalHtmlExtension(filePath)) {
    throw new Error('仅支持 .html 或 .htm 格式的本地网页文件')
  }
  return { filePath, search, hash }
}

export function normalizeLocalHtmlFileUrl(rawFileUrl: string): string {
  const { filePath, search, hash } = fileUrlToLocalPathAndParts(rawFileUrl)
  const canonical = pathToFileURL(path.resolve(filePath))
  canonical.search = search
  canonical.hash = hash
  return canonical.href
}

export function resolveLocalHtmlTargetInput(
  rawInput: string,
  options?: { homeDir?: string }
): LocalHtmlTargetResolution {
  let trimmed = String(rawInput ?? '').trim()
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    trimmed = trimmed.slice(1, -1).trim()
  }
  if (!trimmed) {
    return { ok: false, error: '请先选择或输入本地 HTML 文件路径' }
  }
  if (/[\0]|%00/i.test(trimmed)) {
    return { ok: false, error: '文件路径包含无效字符' }
  }

  let candidatePath = ''
  let search = ''
  let hash = ''

  if (/^file:/i.test(trimmed)) {
    const parsed = URL.parse(trimmed)
    if (!parsed || parsed.protocol !== 'file:') {
      return { ok: false, error: '无效的 file:// 本地文件地址' }
    }
    if (parsed.username || parsed.password) {
      return { ok: false, error: '本地文件地址不支持包含认证信息' }
    }
    const host = parsed.hostname.toLowerCase()
    if (host !== '' && host !== 'localhost') {
      return { ok: false, error: '仅支持访问本机磁盘上的 HTML 文件，不支持远程主机路径' }
    }
    search = parsed.search
    hash = parsed.hash
    parsed.search = ''
    parsed.hash = ''
    try {
      candidatePath = fileURLToPath(parsed)
    } catch {
      return { ok: false, error: '无法解析该 file:// 本地文件路径' }
    }
  } else {
    let expanded = trimmed
    if (expanded === '~' || expanded.startsWith('~/') || expanded.startsWith('~\\')) {
      const home = options?.homeDir ?? os.homedir()
      expanded = expanded === '~' ? home : path.join(home, expanded.slice(2))
    }
    if (!path.isAbsolute(expanded)) {
      return { ok: false, error: '请输入本地 HTML 文件的完整绝对路径，或点击「选择文件」' }
    }
    candidatePath = path.resolve(expanded)
  }

  let stat: fs.Stats
  try {
    stat = fs.statSync(candidatePath)
  } catch {
    return { ok: false, error: '找不到该本地文件，请检查路径是否正确' }
  }

  let resolvedFilePath = candidatePath
  if (stat.isDirectory()) {
    const indexHtml = path.join(candidatePath, 'index.html')
    const indexHtm = path.join(candidatePath, 'index.htm')
    if (fs.existsSync(indexHtml) && fs.statSync(indexHtml).isFile()) {
      resolvedFilePath = indexHtml
    } else if (fs.existsSync(indexHtm) && fs.statSync(indexHtm).isFile()) {
      resolvedFilePath = indexHtm
    } else {
      return { ok: false, error: '该文件夹下未找到 index.html，请选择具体的 .html 或 .htm 文件' }
    }
  } else if (!stat.isFile()) {
    return { ok: false, error: '目标路径不是有效的本地 HTML 文件' }
  }

  let realEntryPath: string
  try {
    realEntryPath = fs.realpathSync(resolvedFilePath)
  } catch {
    return { ok: false, error: '无法读取该本地文件，请检查文件权限' }
  }

  if (!isLocalHtmlExtension(resolvedFilePath) || !isLocalHtmlExtension(realEntryPath)) {
    return { ok: false, error: '仅支持 .html 或 .htm 格式的本地网页文件' }
  }

  const fileUrlObj = pathToFileURL(resolvedFilePath)
  fileUrlObj.search = search
  fileUrlObj.hash = hash
  const fileUrl = fileUrlObj.href
  const displayPath = formatLocalHtmlDisplayPath(fileUrl)
  const suggestedName =
    extractHtmlTitleFromFile(realEntryPath) || extractSuggestedNameFromPath(resolvedFilePath)

  return {
    ok: true,
    filePath: resolvedFilePath,
    fileUrl,
    displayPath,
    suggestedName
  }
}

export interface LocalHtmlScope {
  scopeId: string
  entryFilePath: string
  realEntryFilePath: string
  realRootDir: string
  entryFileName: string
  refCount: number
}

export type LocalHtmlPathResolution =
  | { ok: true; filePath: string; redirectUrl?: string }
  | { ok: false; status: number; reason: string }

export class LocalHtmlFileError extends Error {
  constructor(
    public readonly code: 'INVALID_URL' | 'NOT_FOUND' | 'NOT_FILE' | 'INVALID_EXT',
    message: string
  ) {
    super(message)
    this.name = 'LocalHtmlFileError'
  }
}

export class LocalHtmlScopeRegistry {
  private readonly scopes = new Map<string, LocalHtmlScope>()

  register(fileUrl: string): { scope: LocalHtmlScope; startUrl: string; displayUrl: string } {
    let filePath: string
    let search: string
    let hash: string
    try {
      const parts = fileUrlToLocalPathAndParts(fileUrl)
      filePath = parts.filePath
      search = parts.search
      hash = parts.hash
    } catch (err) {
      throw new LocalHtmlFileError(
        'INVALID_URL',
        err instanceof Error ? err.message : '无效的本地 HTML 文件地址'
      )
    }

    let stat: fs.Stats
    try {
      stat = fs.statSync(filePath)
    } catch {
      throw new LocalHtmlFileError('NOT_FOUND', `找不到本地 HTML 文件，可能已被移动或删除：${filePath}`)
    }
    if (!stat.isFile()) {
      throw new LocalHtmlFileError('NOT_FILE', `目标路径不是有效的本地 HTML 文件：${filePath}`)
    }

    let realEntryFilePath: string
    try {
      realEntryFilePath = fs.realpathSync(filePath)
    } catch {
      throw new LocalHtmlFileError('NOT_FOUND', `无法读取本地 HTML 文件：${filePath}`)
    }
    if (!isLocalHtmlExtension(realEntryFilePath)) {
      throw new LocalHtmlFileError('INVALID_EXT', '目标文件不是 .html 或 .htm 网页文件')
    }

    const realRootDir = path.dirname(realEntryFilePath)
    const entryFileName = path.basename(realEntryFilePath)
    const scopeId = createHash('sha256').update(realEntryFilePath, 'utf8').digest('hex').slice(0, 24)

    const existing = this.scopes.get(scopeId)
    let scope: LocalHtmlScope
    if (existing) {
      existing.refCount += 1
      scope = existing
    } else {
      scope = {
        scopeId,
        entryFilePath: path.resolve(filePath),
        realEntryFilePath,
        realRootDir,
        entryFileName,
        refCount: 1
      }
      this.scopes.set(scopeId, scope)
    }

    const startUrl = `${LOCAL_WEB_SCHEME}://${scopeId}/${encodeURIComponent(entryFileName)}${search}${hash}`
    const canonicalDisplay = pathToFileURL(scope.entryFilePath)
    canonicalDisplay.search = search
    canonicalDisplay.hash = hash
    return { scope, startUrl, displayUrl: canonicalDisplay.href }
  }

  unregister(scopeId: string): void {
    const existing = this.scopes.get(scopeId)
    if (!existing) return
    existing.refCount -= 1
    if (existing.refCount <= 0) {
      this.scopes.delete(scopeId)
    }
  }

  getScope(scopeId: string): LocalHtmlScope | undefined {
    return this.scopes.get(scopeId)
  }

  isScopeUrl(rawUrl: string, expectedScopeId: string): boolean {
    if (!rawUrl || !expectedScopeId) return false
    const parsed = URL.parse(rawUrl)
    return Boolean(
      parsed &&
        parsed.protocol === `${LOCAL_WEB_SCHEME}:` &&
        parsed.hostname === expectedScopeId &&
        !parsed.username &&
        !parsed.password
    )
  }

  resolveRequestToLocalPath(rawUrl: string): LocalHtmlPathResolution {
    const parsed = URL.parse(rawUrl)
    if (!parsed || parsed.protocol !== `${LOCAL_WEB_SCHEME}:` || parsed.username || parsed.password) {
      return { ok: false, status: 403, reason: 'Forbidden' }
    }
    const scope = this.scopes.get(parsed.hostname)
    if (!scope) {
      return { ok: false, status: 404, reason: 'Local HTML scope not found' }
    }

    const rawSegments = parsed.pathname.split('/').filter((seg) => seg.length > 0)
    const decodedSegments: string[] = []
    for (const seg of rawSegments) {
      let decoded: string
      try {
        decoded = decodeURIComponent(seg)
      } catch {
        return { ok: false, status: 400, reason: 'Malformed URL encoding' }
      }
      if (
        !decoded ||
        decoded === '.' ||
        decoded === '..' ||
        decoded.includes('\0') ||
        decoded.includes('/') ||
        decoded.includes('\\')
      ) {
        return { ok: false, status: 403, reason: 'Path traversal blocked' }
      }
      decodedSegments.push(decoded)
    }

    let targetPath: string
    if (decodedSegments.length === 0) {
      targetPath = scope.realEntryFilePath
    } else {
      const candidate = path.resolve(scope.realRootDir, ...decodedSegments)
      if (!isPathInsideRoot(scope.realRootDir, candidate)) {
        return { ok: false, status: 403, reason: 'Path outside local HTML root' }
      }
      let stat: fs.Stats
      try {
        stat = fs.statSync(candidate)
      } catch {
        return { ok: false, status: 404, reason: 'File not found' }
      }
      if (stat.isDirectory()) {
        if (!parsed.pathname.endsWith('/')) {
          const redirectUrl = `${LOCAL_WEB_SCHEME}://${scope.scopeId}${parsed.pathname}/${parsed.search}${parsed.hash}`
          return { ok: true, filePath: candidate, redirectUrl }
        }
        const indexHtml = path.join(candidate, 'index.html')
        const indexHtm = path.join(candidate, 'index.htm')
        if (fs.existsSync(indexHtml) && fs.statSync(indexHtml).isFile()) {
          targetPath = indexHtml
        } else if (fs.existsSync(indexHtm) && fs.statSync(indexHtm).isFile()) {
          targetPath = indexHtm
        } else {
          return { ok: false, status: 404, reason: 'Directory index not found' }
        }
      } else {
        targetPath = candidate
      }
    }

    let realTarget: string
    try {
      realTarget = fs.realpathSync(targetPath)
    } catch {
      return { ok: false, status: 404, reason: 'File not found' }
    }
    if (!isPathInsideRoot(scope.realRootDir, realTarget)) {
      return { ok: false, status: 403, reason: 'Symlink escape blocked' }
    }
    let realStat: fs.Stats
    try {
      realStat = fs.statSync(realTarget)
    } catch {
      return { ok: false, status: 404, reason: 'File not found' }
    }
    if (!realStat.isFile()) {
      return { ok: false, status: 404, reason: 'Not a file' }
    }
    return { ok: true, filePath: realTarget }
  }

  toLocalFilePath(rawScopeUrl: string, expectedScopeId: string): string | null {
    if (!this.isScopeUrl(rawScopeUrl, expectedScopeId)) return null
    const resolved = this.resolveRequestToLocalPath(rawScopeUrl)
    if (!resolved.ok || resolved.redirectUrl) return null
    return resolved.filePath
  }

  toFileUrl(rawScopeUrl: string, expectedScopeId: string): string | null {
    if (!this.isScopeUrl(rawScopeUrl, expectedScopeId)) return null
    const parsed = URL.parse(rawScopeUrl)
    if (!parsed) return null
    const scope = this.scopes.get(expectedScopeId)
    if (!scope) return null
    const resolved = this.resolveRequestToLocalPath(rawScopeUrl)
    if (!resolved.ok || resolved.redirectUrl) return null
    const mappedPath =
      resolved.filePath === scope.realEntryFilePath ? scope.entryFilePath : resolved.filePath
    const fileUrl = pathToFileURL(mappedPath)
    fileUrl.search = parsed.search
    fileUrl.hash = parsed.hash
    return fileUrl.href
  }

  async handleProtocolRequest(request: Request): Promise<Response> {
    const method = (request.method || 'GET').toUpperCase()
    if (method !== 'GET' && method !== 'HEAD') {
      return new Response('Method Not Allowed', {
        status: 405,
        headers: { 'Cache-Control': 'no-store' }
      })
    }

    const resolved = this.resolveRequestToLocalPath(request.url)
    if (!resolved.ok) {
      return new Response(resolved.reason, {
        status: resolved.status,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff'
        }
      })
    }

    if (resolved.redirectUrl) {
      return new Response(null, {
        status: 302,
        headers: {
          Location: resolved.redirectUrl,
          'Cache-Control': 'no-store'
        }
      })
    }

    let stat: fs.Stats
    try {
      stat = await fs.promises.stat(resolved.filePath)
    } catch {
      return new Response('File not found', {
        status: 404,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
      })
    }

    const mime = mimeTypeFromLocalWebExt(path.extname(resolved.filePath))
    const totalSize = stat.size
    const baseHeaders: Record<string, string> = {
      'Content-Type': mime,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }

    if (method === 'HEAD') {
      return new Response(null, {
        status: 200,
        headers: {
          ...baseHeaders,
          'Content-Length': String(totalSize)
        }
      })
    }

    const rangeHeader = request.headers.get('range')
    if (rangeHeader && totalSize > 0) {
      const rangeMatch = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim())
      if (rangeMatch) {
        const startRaw = rangeMatch[1]
        const endRaw = rangeMatch[2]
        let start = startRaw ? Number(startRaw) : NaN
        let end = endRaw ? Number(endRaw) : totalSize - 1

        if (Number.isNaN(start) && endRaw) {
          // Suffix byte range: bytes=-500
          const suffixLen = Number(endRaw)
          if (suffixLen > 0) {
            start = Math.max(0, totalSize - suffixLen)
            end = totalSize - 1
          }
        }
        if (
          !Number.isInteger(start) ||
          !Number.isInteger(end) ||
          start < 0 ||
          start >= totalSize ||
          end < start
        ) {
          return new Response('Range Not Satisfiable', {
            status: 416,
            headers: {
              'Content-Range': `bytes */${totalSize}`,
              'Cache-Control': 'no-store'
            }
          })
        }
        end = Math.min(end, totalSize - 1)
        const chunkLen = end - start + 1
        const stream = fs.createReadStream(resolved.filePath, { start, end })
        const webStream = Readable.toWeb(stream) as ReadableStream<Uint8Array>
        return new Response(webStream, {
          status: 206,
          headers: {
            ...baseHeaders,
            'Content-Range': `bytes ${start}-${end}/${totalSize}`,
            'Content-Length': String(chunkLen)
          }
        })
      }
    }

    if (totalSize === 0) {
      return new Response(new Uint8Array(0), {
        status: 200,
        headers: {
          ...baseHeaders,
          'Content-Length': '0'
        }
      })
    }

    const stream = fs.createReadStream(resolved.filePath)
    const webStream = Readable.toWeb(stream) as ReadableStream<Uint8Array>
    return new Response(webStream, {
      status: 200,
      headers: {
        ...baseHeaders,
        'Content-Length': String(totalSize)
      }
    })
  }
}

export const localHtmlScopeRegistry = new LocalHtmlScopeRegistry()
