import fs from 'node:fs'
import path from 'node:path'
import { PluginJsonStore } from './pluginJsonStore'
import { directions, initLedger, type LedgerPatch, type Transaction } from '../../shared/smartLedgerTypes'
import { dayNumber } from '../../shared/lifeProgress'

export class SmartLedgerService {
  private meta
  private year?: PluginJsonStore<Transaction[]>
  constructor(private root: string) {
    this.meta = new PluginJsonStore(root, 'smart-ledger/meta', initLedger)
  }
  private shard(y: number) {
    if (!Number.isInteger(y) || y < 1000 || y > 9999) throw new Error('年份无效')
    const name = 'smart-ledger/year-' + y
    if (!this.year?.filePath.endsWith('year-' + y + '.json')) {
      this.year?.unload()
      this.year = new PluginJsonStore<Transaction[]>(this.root, name, () => [], 32 * 1024 * 1024)
    }
    return this.year
  }
  read(start: number, end = start) {
    if (end < start || end - start > 100 || !Number.isInteger(end)) throw new Error('年份范围无效')
    const entries: Transaction[] = []
    for (let y = start; y <= end; y++) for (const tx of this.shard(y).load()) entries.push(tx)
    return { meta: this.meta.load(), entries }
  }
  backup() {
    const dir = path.dirname(this.meta.filePath)
    const years = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^year-\d{4}\.json$/.test(f)) : []
    return { meta: this.meta.load(), entries: years.flatMap((f) => this.shard(+f.slice(5, 9)).load()) }
  }
  apply({ upsert = [], remove = [], meta }: LedgerPatch) {
    const years = new Set<number>()
    for (const row of [...upsert, ...remove]) {
      dayNumber(row.date)
      if (!row.id || typeof row.id !== 'string' || !/^[1-9]\d{3}-/.test(row.date)) throw new Error('无效记录')
      years.add(+row.date.slice(0, 4))
    }
    for (const r of upsert)
      if (
        !Number.isSafeInteger(r.amountCents) ||
        r.amountCents <= 0 ||
        !directions.includes(r.direction) ||
        !Array.isArray(r.tags) ||
        !r.tags.every((t) => typeof t === 'string') ||
        ![r.memo, r.account, r.category].every((v) => typeof v === 'string')
      )
        throw new Error('账单信息无效')
    if (
      meta &&
      (!Number.isSafeInteger(meta.budget) ||
        meta.budget < 0 ||
        !meta.accounts?.length ||
        !meta.categories?.length ||
        !meta.learnedCategoryMap ||
        !meta.budgets)
    )
      throw new Error('账本配置无效')
    const changes = [...years].map((y) => {
      const old = this.shard(y).load()
      const index = new Map(old.map((r) => [r.id, r]))
      for (const row of remove) if (row.date.startsWith(String(y))) index.delete(row.id)
      const fingerprints = new Set([...index.values()].map((r) => r.fingerprint))
      for (const row of upsert)
        if (row.date.startsWith(String(y))) {
          if (row.fingerprint && fingerprints.has(row.fingerprint) && !index.has(row.id)) continue
          index.set(row.id, row)
          fingerprints.add(row.fingerprint)
        }
      return { y, old, next: [...index.values()] }
    })
    const written: typeof changes = []
    try {
      for (const change of changes) {
        this.shard(change.y).save(change.next)
        written.push(change)
      }
      if (meta) this.meta.save(meta)
    } catch (e) {
      for (const { y, old } of written) this.shard(y).save(old)
      throw e
    }
  }
  unload() {
    this.meta.unload()
    this.year?.unload()
    this.year = undefined
  }
  bytes() {
    return this.meta.getApproxBytes() + (this.year?.getApproxBytes() ?? 0)
  }
}
