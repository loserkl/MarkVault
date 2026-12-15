import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

/** Plugin-private files only. Constructing a store performs no I/O. */
export class PluginJsonStore<T> {
  readonly filePath: string
  private cached?: { data: T; bytes: number }

  constructor(
    userDataDir: string,
    name: string,
    private readonly defaultValue: () => T,
    private readonly maxBytes = 8 * 1024 * 1024
  ) {
    const stem = name.replace(/\.json$/, '')
    if (!/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(stem)) {
      throw new Error('插件数据文件名无效')
    }
    this.filePath = path.join(userDataDir, 'plugin-data', stem + '.json')
  }

  private checkSize(bytes: number): void {
    if (bytes > this.maxBytes) throw new Error('插件数据超过单文件大小限制')
  }

  load(): T {
    if (this.cached) return this.cached.data
    let raw: string | undefined
    try {
      const stat = fs.lstatSync(this.filePath)
      if (!stat.isFile()) throw new Error('插件数据文件类型无效')
      this.checkSize(stat.size)
      raw = fs.readFileSync(this.filePath, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    if (raw !== undefined) {
      try {
        const data = JSON.parse(raw) as T
        this.cached = { data, bytes: Buffer.byteLength(raw) }
        return data
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error
        const prefix = this.filePath.slice(0, -5) + '.corrupt.'
        let stamp = Date.now()
        while (fs.existsSync(prefix + stamp + '.json')) stamp++
        // A failed backup must surface to the caller before any default is written.
        fs.renameSync(this.filePath, prefix + stamp + '.json')
      }
    }
    const data = this.defaultValue()
    this.cached = { data, bytes: Buffer.byteLength(JSON.stringify(data)) }
    return data
  }

  save(data: T): void {
    const raw = JSON.stringify(data)
    const bytes = Buffer.byteLength(raw)
    this.checkSize(bytes)
    // Even a write-first consumer must quarantine invalid prior data.
    if (!this.cached && fs.existsSync(this.filePath)) this.load()
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true, mode: 0o700 })
    const tmp = this.filePath + '.tmp.' + process.pid + '.' + randomUUID()
    try {
      fs.writeFileSync(tmp, raw, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
      fs.renameSync(tmp, this.filePath)
    } catch (error) {
      fs.rmSync(tmp, { force: true })
      throw error
    }
    this.cached = { data, bytes }
  }

  unload(): void {
    this.cached = undefined
  }

  getApproxBytes(): number {
    return this.cached?.bytes ?? 0
  }
}
