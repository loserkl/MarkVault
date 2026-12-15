import fs from 'node:fs'
import path from 'node:path'
import { isMarkedAsUntransferable, Worker } from 'node:worker_threads'

const pngHeader = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

function checkedPages(pages: Uint8Array[]) {
  if (!Array.isArray(pages) || !pages.length || pages.length > 500) throw new Error('卡片数量应在 1 至 500 页之间')
  let bytes = 0
  for (const page of pages) {
    if (!(page instanceof Uint8Array) || page.length < 45 || !pngHeader.every((n, i) => page[i] === n))
      throw new Error('卡片图片必须为 PNG')
    bytes += page.byteLength
    if (bytes > 128 * 1024 * 1024) throw new Error('卡片总量超过 128 MiB，请分段导出')
  }
  // IPC pages normally own their ArrayBuffer. Copy only pooled or shared slices
  // so the worker never receives unrelated bytes from a larger backing store.
  return pages.map(page => {
    const buffer = page.buffer
    return buffer instanceof ArrayBuffer && page.byteLength === buffer.byteLength && !isMarkedAsUntransferable(buffer)
      ? page
      : new Uint8Array(page)
  })
}

function snapshot(file: string) {
  const stat = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false })
  if (!stat) return null
  if (!stat.isFile()) throw new Error('另存位置必须是普通文件')
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':')
}

export class TextCardZip {
  private worker?: Worker

  constructor(private readonly workerPath?: string) {}

  get active(): boolean { return !!this.worker }

  disable(): void {
    const worker = this.worker
    this.worker = undefined
    if (worker) void worker.terminate().catch(() => {})
  }

  // filePath must come from the native save dialog, never from a renderer.
  async save(pages: Uint8Array[], filePath: string): Promise<void> {
    if (this.worker) throw new Error('正在打包，请稍候')
    if (typeof filePath !== 'string' || !path.isAbsolute(filePath) || /^[\\/]{2}|\0/.test(filePath))
      throw new Error('另存路径无效')
    const images = checkedPages(pages)
    const destination = path.join(fs.realpathSync(path.dirname(filePath)), path.basename(filePath))
    const confirmed = snapshot(destination)
    const script = this.workerPath ?? [
      path.join(__dirname, 'fileShelfZipWorker.js'),
      path.join(__dirname, '../fileShelfZipWorker.js')
    ].find(file => fs.existsSync(file))
    if (!script) throw new Error('未找到打包组件')
    const dir = fs.mkdtempSync(path.join(path.dirname(destination), '.text-card-'))
    const tmp = path.join(dir, 'cards.zip')
    let worker: Worker | undefined
    try {
      const job = new Worker(script, {
        workerData: { kind: 'text-card-zip', pages: images, tmp },
        transferList: [...new Set(images.map(page => page.buffer as ArrayBuffer))]
      })
      this.worker = worker = job
      await new Promise<void>((resolve, reject) => {
        let done = false
        job.once('message', msg => {
          if (msg?.ok === true) done = true
          else reject(new Error(msg?.error || '卡片打包失败'))
        })
        job.once('messageerror', reject)
        job.once('error', reject)
        job.once('exit', code => done && code === 0 ? resolve() : reject(new Error('卡片打包已中止')))
      })
      if (job !== this.worker) throw new Error('卡片打包已中止')
      if (snapshot(destination) !== confirmed) throw new Error('目标文件已变化，请重新选择另存位置')
      // Publish new files exclusively. Only replace an unchanged, confirmed target.
      if (confirmed === null) fs.linkSync(tmp, destination)
      else fs.renameSync(tmp, destination)
    } finally {
      if (worker === this.worker) this.worker = undefined
      if (worker) await worker.terminate().catch(() => {})
      fs.rmSync(tmp, { force: true })
      fs.rmdirSync(dir)
    }
  }
}
