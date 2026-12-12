import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import type { RecoveryDraftEntry } from '../../shared/types'

const RECOVERY_DRAFTS_FILE = 'recovery-drafts.json'
const MAX_DISK_DRAFTS = 24

function getDraftsFilePath(localDir: string): string {
  return path.join(localDir, RECOVERY_DRAFTS_FILE)
}

function isValidDraftEntry(item: unknown): item is RecoveryDraftEntry {
  if (!item || typeof item !== 'object') return false
  const rec = item as Record<string, unknown>
  return (
    typeof rec.noteId === 'string' &&
    rec.noteId.length > 0 &&
    typeof rec.title === 'string' &&
    typeof rec.contentMd === 'string' &&
    typeof rec.baseRevision === 'number' &&
    Number.isFinite(rec.baseRevision) &&
    typeof rec.editSeq === 'number' &&
    Number.isFinite(rec.editSeq) &&
    typeof rec.savedAt === 'number' &&
    Number.isFinite(rec.savedAt)
  )
}

function writeDraftsAtomic(localDir: string, drafts: RecoveryDraftEntry[]): void {
  fs.mkdirSync(localDir, { recursive: true })
  const targetPath = getDraftsFilePath(localDir)
  if (drafts.length === 0) {
    try {
      if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath)
    } catch {
      // best effort cleanup
    }
    return
  }

  const trimmed = [...drafts]
    .sort((a, b) => b.savedAt - a.savedAt)
    .slice(0, MAX_DISK_DRAFTS)

  const tmpPath = `${targetPath}.${crypto.randomUUID()}.tmp`
  try {
    fs.writeFileSync(tmpPath, JSON.stringify({ version: 1, drafts: trimmed }), 'utf8')
    fs.renameSync(tmpPath, targetPath)
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath)
    } catch {
      // ignore
    }
  }
}

export function listVaultRecoveryDrafts(localDir: string): RecoveryDraftEntry[] {
  const filePath = getDraftsFilePath(localDir)
  if (!fs.existsSync(filePath)) return []
  try {
    const raw = fs.readFileSync(filePath, 'utf8')
    const parsed = JSON.parse(raw) as { drafts?: unknown }
    if (!Array.isArray(parsed?.drafts)) return []
    return parsed.drafts.filter(isValidDraftEntry)
  } catch {
    return []
  }
}

export function saveVaultRecoveryDraft(localDir: string, entry: RecoveryDraftEntry): void {
  if (!isValidDraftEntry(entry)) return
  const existing = listVaultRecoveryDrafts(localDir)
  const map = new Map(existing.map((d) => [d.noteId, d]))
  const prev = map.get(entry.noteId)
  if (prev && prev.savedAt > entry.savedAt && prev.editSeq > entry.editSeq) {
    return
  }
  map.set(entry.noteId, entry)
  writeDraftsAtomic(localDir, Array.from(map.values()))
}

export function removeVaultRecoveryDraft(localDir: string, noteId?: string): void {
  if (!noteId) {
    writeDraftsAtomic(localDir, [])
    return
  }
  const existing = listVaultRecoveryDrafts(localDir)
  const next = existing.filter((d) => d.noteId !== noteId)
  if (next.length !== existing.length) {
    writeDraftsAtomic(localDir, next)
  }
}
