import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { Worker } from 'node:worker_threads'
import type { NativeImage } from 'electron'
import type { PluginInsertWithAttachmentsPayload } from '../../shared/workbenchTypes'
import {
  checkShelfZip, SHELF_STAGE_TTL, SHELF_UNDO_MS, uniqueShelfPaths, type ShelfItem, type ShelfState
} from '../../shared/fileShelf'
import { mimeTypeFromExt, extFromMimeType } from '../core/pathUtils'
import { parseImageDimensions } from '../core/imageDimensions'
import { PluginJsonStore } from './pluginJsonStore'

const MAX_ICONS = 64
const MAX_TRANSFER = 20 * 1024 * 1024
const windows = process.platform === 'win32'
const key = (file: string) => windows ? file.toLowerCase() : file
const sameDir = (a: string, b: string) => key(path.normalize(a)) === key(path.normalize(b))
const local = (file: string) => typeof file === 'string' && path.isAbsolute(file) && !/^[\\/]{2}|\0/.test(file)
const stageDir = (root: string) => path.join(root, 'plugin-data', 'file-shelf-staging')
const stagePattern = /^shelf-(\d+)-[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\.(?:txt|jpg|png|webp|gif|zip)(?:\.tmp)?$/
interface Options {
  getIcon: (file: string) => Promise<NativeImage>
  fallback: () => NativeImage
  changed?: (state: ShelfState) => void
  workerPath?: string
}

function stat(file: string) {
  try {
    const info = fs.lstatSync(file)
    return info.isFile() || info.isDirectory() ? info : undefined
  } catch { return undefined }
}

// Check both directory components and restrict cleanup to our own generated names.
// Never use persisted item paths or their 'temporary' flag as deletion authority.
function safeStage(dir: string) {
  return fs.lstatSync(path.dirname(dir), { throwIfNoEntry: false })?.isDirectory() &&
    fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()
}
function clean(dir: string, before: number, only?: Set<string>) {
  let next = Infinity
  const onlyKeys = only ? new Set([...only].map(key)) : undefined
  if (safeStage(dir)) {
    for (const name of fs.readdirSync(dir)) {
      const match = stagePattern.exec(name)
      if (!match) continue
      const file = path.join(dir, name)
      const created = Number(match[1])
      if (created > before || (onlyKeys && !onlyKeys.has(key(file)))) {
        next = Math.min(next, created + SHELF_STAGE_TTL)
      } else {
        try { if (stat(file)?.isFile()) fs.unlinkSync(file) } catch { /* locked by a drop target */ }
      }
    }
  }
  return next
}

export class FileShelfService {
  private readonly store: PluginJsonStore<{ items: ShelfItem[] }>
  private readonly dir: string
  private icons = new Map<string, { image: NativeImage; url: string }>()
  private generation = 0
  private loaded = false
  private expiry?: NodeJS.Timeout
  private cleared?: { purge: boolean; items: ShelfItem[]; until: number; timer: NodeJS.Timeout }
  private worker?: Worker

  constructor(root: string, private readonly options: Options) {
    this.store = new PluginJsonStore(root, 'file-shelf', () => ({ items: [] }))
    this.dir = stageDir(root)
  }

  static cleanStaging(root: string) { clean(stageDir(root), Infinity) }

  private stagePath(extension: string) {
    fs.mkdirSync(path.dirname(this.dir), { recursive: true, mode: 0o700 })
    if (!fs.lstatSync(path.dirname(this.dir)).isDirectory()) throw new Error('插件目录无效')
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    if (!safeStage(this.dir)) throw new Error('临时目录无效')
    return path.join(this.dir, 'shelf-' + Date.now() + '-' + randomUUID() + '.' + extension)
  }

  private scheduleExpiry() {
    clearTimeout(this.expiry)
    const next = clean(this.dir, Date.now() - SHELF_STAGE_TTL)
    if (Number.isFinite(next)) {
      this.expiry = setTimeout(() => {
        this.loaded = false
        this.options.changed?.(this.state())
        if (!this.loaded) this.scheduleExpiry()
      }, Math.min(SHELF_STAGE_TTL, Math.max(1, next - Date.now()))).unref()
    }
  }

  private items() {
    const data = this.store.load()
    if (this.loaded) return data.items
    this.scheduleExpiry()
    const items: ShelfItem[] = []
    for (const item of data.items) {
      if (!local(item.path)) continue
      const temporary = sameDir(path.dirname(item.path), this.dir) && stagePattern.test(path.basename(item.path))
      const info = stat(item.path)
      if (temporary && !info) continue
      items.push({
        ...item, temporary, exists: !!info, isDirectory: info?.isDirectory() ?? item.isDirectory,
        size: info?.isFile() ? info.size : item.size
      })
    }
    if (items.length !== data.items.length) this.store.save({ items })
    else data.items = items
    this.loaded = true
    this.prefetch(items)
    return items
  }

  private prefetch(items: ShelfItem[]) {
    const id = ++this.generation
    const files = items.filter(item => item.exists).slice(0, MAX_ICONS).map(item => item.path)
    const wanted = new Set(files)
    for (const file of this.icons.keys()) if (!wanted.has(file)) this.icons.delete(file)
    const pending = files.filter(file => !this.icons.has(file))
    if (!pending.length) return
    const fetch = async () => {
      while (id === this.generation && pending.length) {
        const file = pending.shift()!
        const image = await this.options.getIcon(file).catch(() => undefined)
        if (id !== this.generation) break
        const icon = image && !image.isEmpty() ? image : this.options.fallback()
        this.icons.set(file, { image: icon, url: icon.toDataURL() })
      }
    }
    void Promise.allSettled(Array.from({ length: Math.min(4, pending.length) }, fetch)).then(() => {
      if (id === this.generation) this.options.changed?.(this.state())
    })
  }

  icon(file: string) { return this.icons.get(file)?.image ?? this.options.fallback() }

  state(): ShelfState {
    return {
      items: this.items().map(item => ({ ...item, icon: this.icons.get(item.path)?.url })),
      undoUntil: this.cleared?.until ?? null
    }
  }

  private save(items: ShelfItem[]) {
    this.store.save({ items })
    this.prefetch(items)
    return this.state()
  }

  addPaths(paths: string[]) {
    if (!Array.isArray(paths) || paths.some(file => !local(file))) throw new Error('请拖入本机文件')
    const incoming = uniqueShelfPaths(paths.map(file => path.normalize(file)), windows)
    const items = this.items()
    const known = new Map(items.map(item => [key(item.path), item]))
    const group = randomUUID()
    const added: ShelfItem[] = []
    for (const file of incoming) {
      const info = stat(file)
      if (!info) continue
      const previous = known.get(key(file))
      const temporary = sameDir(path.dirname(file), this.dir) && stagePattern.test(path.basename(file))
      added.push({
        id: previous?.id ?? randomUUID(), path: file, name: path.basename(file), parentDir: path.dirname(file),
        group, isDirectory: info.isDirectory(), size: info.isFile() ? info.size : 0, exists: true, temporary,
        createdAt: Date.now()
      })
    }
    if (!added.length) throw new Error('没有可加入的文件或目录')
    const keys = new Set(added.map(item => key(item.path)))
    return this.save([...added, ...items.filter(item => !keys.has(key(item.path)))])
  }

  private admitStaged(file: string) {
    try {
      this.scheduleExpiry()
      return this.addPaths([file])
    } catch (error) {
      clean(this.dir, Infinity, new Set([file]))
      throw error
    }
  }

  stage(value: string, kind: 'text' | 'image') {
    if (typeof value !== 'string' || !value || value.length > MAX_TRANSFER * 1.4) throw new Error('暂存内容无效或过大')
    let extension = 'txt'
    let data: Buffer
    if (kind === 'image') {
      const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,/.exec(value)
      if (!match) throw new Error('图片格式无效')
      data = Buffer.from(value.slice(match[0].length), 'base64')
      if (!parseImageDimensions(data, match[1])) throw new Error('图片数据无效')
      extension = extFromMimeType(match[1])
    } else if (kind === 'text') data = Buffer.from(value)
    else throw new Error('暂存类型无效')
    if (data.length > MAX_TRANSFER) throw new Error('单次暂存上限为 20 MiB')
    const file = this.stagePath(extension)
    fs.writeFileSync(file, data, { flag: 'wx', mode: 0o600 })
    return this.admitStaged(file)
  }

  paths(ids: string[]) {
    if (!Array.isArray(ids)) throw new Error('中转条目无效')
    const selected = new Set(ids)
    let changed = false
    const files: string[] = []
    for (const item of this.items()) {
      if (!selected.has(item.id)) continue
      const info = fs.existsSync(item.path) ? stat(item.path) : undefined
      if (item.exists !== !!info) changed = true
      item.exists = !!info
      if (info) {
        item.isDirectory = info.isDirectory()
        item.size = info.isFile() ? info.size : 0
        files.push(item.path)
      }
    }
    if (changed) this.options.changed?.(this.state())
    return files
  }

  remove(ids: string[]) {
    const selected = new Set(ids)
    // Drag receivers may still need to open staged files after startDrag returns.
    return this.save(this.items().filter(item => !selected.has(item.id)))
  }

  private endUndo(discard: boolean) {
    if (!this.cleared) return
    clearTimeout(this.cleared.timer)
    const { items: previous, purge } = this.cleared
    this.cleared = undefined
    if (discard && purge) {
      const active = new Set(this.items().map(item => key(item.path)))
      clean(this.dir, Infinity, new Set(previous.filter(item => item.temporary && !active.has(key(item.path))).map(item => item.path)))
    }
  }

  clear() {
    return this.removeWithUndo(this.items(), true)
  }

  // Electron startDrag does not report cancellation. Keep references recoverable
  // and never expire staged files during a drop to a slow receiver.
  removeDragged(files: string[]) {
    const valid = new Set(files.map(key))
    return this.removeWithUndo(this.items().filter(i => valid.has(key(i.path))), false)
  }

  private removeWithUndo(items: ShelfItem[], purge: boolean) {
    if (!items.length) return this.state()
    this.endUndo(true)
    this.remove(items.map(item => item.id))
    const timer = setTimeout(() => {
      this.endUndo(true)
      this.options.changed?.(this.state())
    }, SHELF_UNDO_MS).unref()
    this.cleared = { items, purge, until: Date.now() + SHELF_UNDO_MS, timer }
    return this.state()
  }

  undo() {
    if (this.cleared && this.cleared.until > Date.now()) {
      const items = this.items()
      const active = new Set(items.map(item => key(item.path)))
      this.save([...items, ...this.cleared.items.filter(item => !active.has(key(item.path)) && (!item.temporary || stat(item.path)))])
      this.endUndo(false)
    } else this.endUndo(true)
    return this.state()
  }

  attachments(ids: string[]): PluginInsertWithAttachmentsPayload {
    const files = this.paths(ids)
    if (!files.length) throw new Error('请选择有效文件')
    const attachments: PluginInsertWithAttachmentsPayload['attachments'] = []
    let total = 0
    const chunks = files.map(file => {
      const info = stat(file)
      if (!info?.isFile()) throw new Error('请选择普通文件，文件夹请先打包')
      total += info.size
      if (total > MAX_TRANSFER) throw new Error('单次插入总量上限为 20 MiB')
      const ext = path.extname(file).toLowerCase()
      const data = fs.readFileSync(file)
      if (['.md', '.markdown', '.txt'].includes(ext)) {
        try {
          return new TextDecoder('utf-8', { fatal: true }).decode(data)
        } catch {
          // Windows Notepad/legacy tools may save plain text in GBK/CP936.
          return new TextDecoder('gb18030').decode(data)
        }
      }
      if (attachments.length >= 4) throw new Error('单次最多插入 4 个附件')
      const fileName = path.basename(file)
      const placeholder = '__MV_SHELF_' + randomUUID() + '__'
      const mimeType = mimeTypeFromExt(ext)
      attachments.push({ fileName, placeholder, mimeType, dataBase64: data.toString('base64') })
      const label = fileName.replace(/[\[\]\\\r\n]/g, '_')
      return (mimeType.startsWith('image/') ? '!' : '') + '[' + label + '](' + placeholder + ')'
    })
    return { markdownTemplate: chunks.join('\n\n'), attachments }
  }

  async zip(ids: string[], destination?: string): Promise<ShelfState> {
    if (this.worker) throw new Error('正在打包，请稍候')
    const paths = this.paths(ids)
    if (!paths.length) throw new Error('请选择有效文件')
    checkShelfZip(paths.length, paths.reduce((n, file) => {
      const info = stat(file)
      return n + (info?.isFile() ? info.size : 0)
    }, 0))
    const output = destination ?? this.stagePath('zip')
    if (!local(output)) throw new Error('另存路径无效')
    const tmp = destination ? path.join(path.dirname(output), '.shelf-' + randomUUID() + '.tmp') : output + '.tmp'
    const script = this.options.workerPath ?? [path.join(__dirname, 'fileShelfZipWorker.js'),
      path.join(__dirname, '../fileShelfZipWorker.js')].find(file => fs.existsSync(file))
    if (!script) throw new Error('未找到打包组件')
    const worker = this.worker = new Worker(script, { workerData: { kind: 'file-shelf-zip', paths, tmp, destination } })
    try {
      await new Promise<void>((resolve, reject) => {
        worker.once('message', msg => msg.ok ? resolve() : reject(new Error(msg.error)))
        worker.once('error', reject)
        worker.once('exit', () => reject(new Error('打包已中止')))
      })
      if (worker !== this.worker) throw new Error('打包已中止')
      fs.renameSync(tmp, output)
      return destination ? this.state() : this.admitStaged(output)
    } finally {
      if (worker === this.worker) this.worker = undefined
      await worker.terminate()
      fs.rmSync(tmp, { force: true })
    }
  }

  bytes() {
    return this.store.getApproxBytes() + (this.cleared ? Buffer.byteLength(JSON.stringify(this.cleared.items)) : 0) +
      [...this.icons.values()].reduce((n, icon) => n + icon.url.length + 4096, 0)
  }

  trim() {
    const before = this.bytes()
    this.generation++
    this.icons.clear()
    this.store.unload()
    this.loaded = false
    return before - this.bytes()
  }

  close() {
    try {
      const temporary = this.items().filter(item => item.temporary).map(item => item.id)
      if (temporary.length) this.remove(temporary)
      clean(this.dir, Infinity)
    } finally { this.unload() }
  }

  unload() {
    if (this.worker) void this.worker.terminate()
    this.worker = undefined
    clearTimeout(this.expiry)
    this.endUndo(false)
    this.trim()
    clean(this.dir, Date.now() - SHELF_STAGE_TTL)
  }
}
