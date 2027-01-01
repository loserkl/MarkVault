// 请求发送与系统 OCR 由主进程负责，结果通过 IPC 返回插件窗口。
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { ApiWorkbenchRequest, ApiWorkbenchResponse, OcrRegion, OcrWorkbenchResponse } from '../../shared/workbenchTypes'
import { networkGuard, OfflineModeBlockedError } from '../core/networkGuard'
import { resolveWindowsPowerShellPath } from '../core/winPowerShell'

const execFileAsync = promisify(execFile)
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024
const MAX_REQUEST_BYTES = 2 * 1024 * 1024

export async function sendWorkbenchRequest(input: ApiWorkbenchRequest, signal: AbortSignal): Promise<ApiWorkbenchResponse> {
  if (!input || !['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(input.method)) throw new Error('请选择有效的 HTTP 请求方法')
  if (typeof input.url !== 'string' || input.url.length > 8192) throw new Error('请求地址过长')
  let url: URL
  try {
    url = new URL(input.url)
  } catch {
    throw new Error('请输入有效的 HTTP(S) 请求地址')
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('请输入有效的 HTTP(S) 地址，通过请求头设置认证信息')
  if (!Array.isArray(input.headers) || input.headers.length > 64 || typeof input.body !== 'string' || Buffer.byteLength(input.body, 'utf8') > MAX_REQUEST_BYTES) throw new Error('请求内容超过限制')
  const headers = new Headers()
  for (const pair of input.headers) {
    if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string' || typeof pair[1] !== 'string' || pair[0].length > 256 || pair[1].length > 16384) throw new Error('无效的请求头')
    try {
      headers.append(pair[0], pair[1])
    } catch {
      throw new Error(`请求头「${pair[0]}」名称或值无效（请使用标准 ASCII 字符）`)
    }
  }
  const start = performance.now()
  const guardedFetch = networkGuard.wrapFetch('api-tool', (input, init) => globalThis.fetch(input, init))
  let response: Response
  try {
    response = await guardedFetch(url, {
      method: input.method,
      headers,
      body: input.method === 'GET' || input.method === 'HEAD' || !input.body ? undefined : input.body,
      redirect: 'manual',
      signal
    })
  } catch (err) {
    if (signal.aborted || err instanceof OfflineModeBlockedError) throw err
    const cause = err && typeof err === 'object' && 'cause' in err ? (err as { cause?: { code?: string; message?: string } }).cause : undefined
    const detail = cause?.code ? `${cause.code}${cause.message ? ` (${cause.message})` : ''}` : cause?.message || (err instanceof Error ? err.message : String(err))
    throw new Error(`网络请求失败：${detail}`)
  }
  const reader = response.body?.getReader()
  const contentType = response.headers.get('content-type') || ''
  const charsetMatch = /charset\s*=\s*"?([a-zA-Z0-9._-]+)"?/i.exec(contentType)
  let decoder: TextDecoder
  try {
    decoder = new TextDecoder(charsetMatch?.[1] || 'utf-8')
  } catch {
    decoder = new TextDecoder('utf-8')
  }
  const chunks: string[] = []
  let bytes = 0
  let truncated = false
  try {
    if (reader) {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        const length = Math.min(value.byteLength, MAX_RESPONSE_BYTES - bytes)
        if (length > 0) chunks.push(decoder.decode(value.subarray(0, length), { stream: true }))
        bytes += length
        if (length < value.byteLength) {
          truncated = true
          break
        }
      }
    }
    chunks.push(decoder.decode())
  } finally {
    if (reader) {
      void reader.cancel().catch(() => undefined)
      try {
        reader.releaseLock()
      } catch {
        // ignore
      }
    }
  }
  return {
    status: response.status, statusText: response.statusText,
    headers: [...response.headers.entries()], body: chunks.join(''),
    bytes, truncated, elapsedMs: Math.round(performance.now() - start)
  }
}

export function formatOcrRegions(input: OcrRegion[]): OcrWorkbenchResponse {
  const regions = input.filter((region) => typeof region.text === 'string' && region.text.trim() &&
    [region.x, region.y, region.width, region.height].every(Number.isFinite) && region.width > 0 && region.height > 0)
    .sort((a, b) => a.y + a.height / 2 - (b.y + b.height / 2) || a.x - b.x)
  const rows: OcrRegion[][] = []
  for (const region of regions) {
    const row = rows.at(-1)
    if (row && row.length > 0) {
      const avgCenterY = row.reduce((sum, item) => sum + item.y + item.height / 2, 0) / row.length
      const avgHeight = row.reduce((sum, item) => sum + item.height, 0) / row.length
      if (Math.abs(region.y + region.height / 2 - avgCenterY) <= Math.max(region.height, avgHeight) * 0.55) {
        row.push(region)
        continue
      }
    }
    rows.push([region])
  }
  const plain: string[] = []
  const table: string[] = []
  const orderedRegions: OcrRegion[] = []
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x)
    orderedRegions.push(...row)
    const words: string[] = []
    let last: OcrRegion | undefined
    for (const region of row) {
      const curText = region.text.trim()
      const prevText = last?.text.trim() ?? ''
      const gap = last ? region.x - (last.x + last.width) : 0
      const cjkOrFullWidthEnd = /[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]$/
      const cjkOrFullWidthStart = /^[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]/
      const separator = last && gap > Math.max(last.height, region.height) * 1.5 ? '\t' :
        last && (cjkOrFullWidthEnd.test(prevText) || cjkOrFullWidthStart.test(curText)) &&
        (cjkOrFullWidthEnd.test(prevText) && cjkOrFullWidthStart.test(curText)) ? '' :
        last && (/[，。！？；：、）\]】]$/.test(prevText) || /^[，。！？；：、）\]】]/.test(curText)) ? '' : ' '
      if (last) words.push(separator)
      words.push(curText)
      last = region
    }
    const line = words.join('')
    table.push(line)
    plain.push(line.replace(/\t/g, ' '))
  }
  return { text: plain.join('\n'), table: table.join('\n'), regions: orderedRegions }
}

export function normalizeOcrJsonPayload(data: unknown): OcrRegion[] {
  if (Array.isArray(data)) {
    return data as OcrRegion[]
  }
  if (data && typeof data === 'object' && 'text' in data) {
    return [data as OcrRegion]
  }
  return []
}

export async function recognizeWorkbenchImage(
  dataUrl: string, language: 'auto' | 'zh' | 'en',
  appPath: string, resourcePath: string | null, signal: AbortSignal
): Promise<OcrWorkbenchResponse> {
  if (typeof dataUrl !== 'string' || dataUrl.length > 15 * 1024 * 1024) {
    throw new Error('图片过大，请使用 10 MB 以内的图片')
  }
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl)
  if (!match) {
    throw new Error('请选择 PNG、JPEG 或 WebP 图片')
  }
  if (!['auto', 'zh', 'en'].includes(language)) {
    throw new Error('请选择有效语言')
  }
  if (signal.aborted) {
    throw signal.reason
  }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'markvault-ocr-'))
  try {
    let ext = match[1] === 'png' ? 'png' : 'jpg'
    let outBuf: Buffer = Buffer.from(match[2], 'base64')
    if (match[1] === 'webp') {
      const { nativeImage } = await import('electron')
      const img = nativeImage.createFromBuffer(outBuf)
      if (img.isEmpty()) throw new Error('无法解码 WebP 图片')
      const png = img.toPNG()
      if (png.length > 0 && png.length <= 10 * 1024 * 1024) {
        ext = 'png'
        outBuf = png
      } else {
        ext = 'jpg'
        outBuf = img.toJPEG(92)
      }
    }
    const imagePath = path.join(dir, `source.${ext}`)
    await fs.writeFile(imagePath, outBuf)
    const options = { signal, timeout: 60_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true, encoding: 'utf8' as const }
    let stdout: string
    try {
      if (process.platform === 'darwin') {
        const helper = resourcePath ? path.join(resourcePath, 'bin/markvault-ocr') : path.join(appPath, 'build/mac/markvault-ocr')
        ;({ stdout } = await execFileAsync(helper, [imagePath, language], options))
      } else if (process.platform === 'win32') {
        const helper = resourcePath ? path.join(resourcePath, 'bin/markvault-ocr.ps1') : path.join(appPath, 'native/windows/markvault-ocr.ps1')
        ;({ stdout } = await execFileAsync(resolveWindowsPowerShellPath(), ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', helper, '-ImagePath', imagePath, '-Language', language], options))
      } else {
        throw new Error('系统 OCR 支持 macOS 与 Windows')
      }
    } catch (err) {
      if (signal.aborted) {
        throw err
      }
      const execErr = err as { code?: string; stderr?: string; killed?: boolean; message?: string }
      if (execErr.code === 'ENOENT') {
        throw new Error('系统 OCR 组件未就绪，请重新安装或构建应用')
      }
      if (execErr.killed) {
        throw new Error('OCR 识别超时，请裁小图片后重试')
      }
      const stderrText = typeof execErr.stderr === 'string' ? execErr.stderr.trim().split(/\r?\n/).find((line) => line.trim()) : ''
      throw new Error(stderrText || '系统 OCR 识别失败，请检查图片是否清晰')
    }
    let data: unknown
    try {
      data = JSON.parse(stdout.trim() || '[]')
    } catch {
      throw new Error('系统 OCR 返回结果解析失败，请重试')
    }
    return formatOcrRegions(normalizeOcrJsonPayload(data))
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => undefined)
  }
}
