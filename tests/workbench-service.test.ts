// 验证手动重定向、响应大小上限，以及本地图像处理。
import { afterEach, describe, expect, it, vi } from 'vitest'
import { formatOcrRegions, sendWorkbenchRequest } from '../src/main/plugins/workbenchService'
import QRCode from 'qrcode'
import jsQR from 'jsqr'

afterEach(() => vi.unstubAllGlobals())

describe('API workbench HTTP lifecycle', () => {
  it('sends one explicit HTTP request, returns editable response metadata, and keeps redirects manual', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)
    const signal = new AbortController().signal
    const result = await sendWorkbenchRequest({ method: 'POST', url: 'https://example.test/api', headers: [['Content-Type', 'application/json']], body: '{"sample":1}' }, signal)
    expect(result).toMatchObject({ status: 200, body: '{"ok":true}', bytes: 11, truncated: false })
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST', body: '{"sample":1}', redirect: 'manual', signal })
  })

  it('truncates large responses and cancels the remaining stream', async () => {
    const cancel = vi.fn()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(3 * 1024 * 1024).fill(65)) },
      cancel
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream)))
    const result = await sendWorkbenchRequest({ method: 'GET', url: 'http://127.0.0.1:3000/example', headers: [], body: '' }, new AbortController().signal)
    expect(result.truncated).toBe(true)
    expect(result.body.length).toBe(2 * 1024 * 1024)
    expect(cancel).toHaveBeenCalledOnce()
  })

  it('rejects invalid protocols before making any request', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(sendWorkbenchRequest({ method: 'GET', url: 'file:///tmp/local.txt', headers: [], body: '' }, new AbortController().signal)).rejects.toThrow('HTTP(S)')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('OCR and QR local processing', () => {
  it('reconstructs OCR rows into text and tabular text from out-of-order locations', () => {
    const region = (text: string, x: number, y: number) => ({ text, x, y, width: 0.1, height: 0.05 })
    const result = formatOcrRegions([region('123', 0.6, 0.3), region('Name', 0.1, 0.1), region('Amount', 0.6, 0.1), region('Sample', 0.1, 0.3)])
    expect(result).toMatchObject({ text: 'Name Amount\nSample 123', table: 'Name\tAmount\nSample\t123' })
    expect(result.regions).toHaveLength(4)
  })

  it('round-trips UTF-8 QR content locally', () => {
    const text = 'MarkVault 二维码'
    const qr = QRCode.create(text, { errorCorrectionLevel: 'M' })
    const scale = 6
    const quiet = 4
    const size = (qr.modules.size + quiet * 2) * scale
    const pixels = new Uint8ClampedArray(size * size * 4).fill(255)
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const row = Math.floor(y / scale) - quiet, col = Math.floor(x / scale) - quiet
        if (row < 0 || col < 0 || row >= qr.modules.size || col >= qr.modules.size || !qr.modules.get(row, col)) continue
        const offset = (y * size + x) * 4
        pixels.fill(0, offset, offset + 3)
      }
    }
    expect(jsQR(pixels, size, size)?.data).toBe(text)
  })
})
