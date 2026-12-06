import fs from 'fs'
import path from 'path'
import { parentPort } from 'worker_threads'
import Database from 'better-sqlite3'
import { mergeSqliteDatabases } from '../core/sqliteMerger'
import type { MergeReport } from '../../shared/types'

export type SyncWorkerRequest =
  | {
      id: number
      op: 'snapshot'
      workingDbPath: string
      targetPath: string
    }
  | {
      id: number
      op: 'merge'
      localDbPath: string
      remoteDbPath: string
      baseDbPath: string | null
      outputDbPath: string
    }

export type SyncWorkerResponse =
  | { id: number; ok: true; report?: MergeReport }
  | { id: number; ok: false; error: string; integrityError?: boolean }

function verifySqliteInWorker(dbPath: string): { ok: boolean; detail: string } {
  if (!fs.existsSync(dbPath)) {
    return { ok: false, detail: '文件不存在' }
  }
  let conn: Database.Database | null = null
  try {
    conn = new Database(dbPath, { readonly: true, fileMustExist: true })
    const rows = conn.pragma('integrity_check') as Array<Record<string, string>>
    const values = rows.map((r) => Object.values(r)[0])
    if (values.length === 0 || values.some((v) => v !== 'ok')) {
      return { ok: false, detail: values.join('; ') || '完整性校验失败' }
    }
    const tables = conn
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`)
      .all() as Array<{ name: string }>
    const names = new Set(tables.map((t) => t.name))
    if (!names.has('notes') || !names.has('folders')) {
      return { ok: false, detail: '缺少核心表 (notes/folders)' }
    }
    return { ok: true, detail: 'ok' }
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err) }
  } finally {
    try {
      conn?.close()
    } catch {
      // ignore
    }
  }
}

function handleSnapshot(workingDbPath: string, targetPath: string): SyncWorkerResponse {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true })
  if (fs.existsSync(targetPath)) {
    fs.unlinkSync(targetPath)
  }

  let conn: Database.Database | null = null
  try {
    // Open WAL working DB on a separate read-only connection so main thread writes stay non-blocking
    conn = new Database(workingDbPath, { readonly: true, fileMustExist: true })
    conn.pragma('busy_timeout = 5000')
    const escaped = targetPath.replace(/'/g, "''")
    conn.exec(`VACUUM INTO '${escaped}'`)
  } finally {
    try {
      conn?.close()
    } catch {
      // ignore
    }
  }

  const check = verifySqliteInWorker(targetPath)
  if (!check.ok) {
    try {
      if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath)
    } catch {
      // ignore
    }
    return {
      id: 0,
      ok: false,
      integrityError: true,
      error: `快照完整性校验失败: ${check.detail}`
    }
  }

  return { id: 0, ok: true }
}

function handleMerge(params: {
  localDbPath: string
  remoteDbPath: string
  baseDbPath: string | null
  outputDbPath: string
}): SyncWorkerResponse {
  const report = mergeSqliteDatabases(params)
  const check = verifySqliteInWorker(params.outputDbPath)
  if (!check.ok) {
    try {
      if (fs.existsSync(params.outputDbPath)) fs.unlinkSync(params.outputDbPath)
    } catch {
      // ignore
    }
    return {
      id: 0,
      ok: false,
      integrityError: true,
      error: `合并结果完整性校验失败: ${check.detail}`
    }
  }
  return { id: 0, ok: true, report }
}

if (parentPort) {
  parentPort.on('message', (msg: SyncWorkerRequest) => {
    try {
      if (msg.op === 'snapshot') {
        const res = handleSnapshot(msg.workingDbPath, msg.targetPath)
        parentPort!.postMessage({ ...res, id: msg.id })
      } else if (msg.op === 'merge') {
        const res = handleMerge({
          localDbPath: msg.localDbPath,
          remoteDbPath: msg.remoteDbPath,
          baseDbPath: msg.baseDbPath,
          outputDbPath: msg.outputDbPath
        })
        parentPort!.postMessage({ ...res, id: msg.id })
      } else {
        parentPort!.postMessage({ id: (msg as { id: number }).id, ok: false, error: 'Unknown op' })
      }
    } catch (err) {
      parentPort!.postMessage({
        id: msg.id,
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      })
    }
  })
}
