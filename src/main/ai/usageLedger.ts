import fs from 'node:fs'
import path from 'node:path'
import type { AiModelPricing, AiUsageEntry, AiUsageSummary } from '../../shared/types'
import { estimateCostWithDefaults } from '../../shared/ai/tokens'

const LEDGER_PREFIX = 'ai-usage-'
const LEDGER_EXT = '.jsonl'
const MAX_MONTHS_RETAINED = 12

function monthKeyFromTs(ts: number): string {
  const d = new Date(ts)
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  return `${y}-${m}`
}

function listLedgerFiles(storeDir: string): string[] {
  if (!storeDir || !fs.existsSync(storeDir)) return []
  try {
    return fs
      .readdirSync(storeDir)
      .filter((f) => f.startsWith(LEDGER_PREFIX) && f.endsWith(LEDGER_EXT))
      .sort()
  } catch {
    return []
  }
}

function pruneOldLedgerFiles(storeDir: string): void {
  const files = listLedgerFiles(storeDir)
  if (files.length <= MAX_MONTHS_RETAINED) return
  const toDelete = files.slice(0, files.length - MAX_MONTHS_RETAINED)
  for (const name of toDelete) {
    try {
      fs.unlinkSync(path.join(storeDir, name))
    } catch {
      // ignore cleanup errors
    }
  }
}

/**
 * Appends a single AI usage entry into `.local/ai-usage-YYYY-MM.jsonl` (rotated monthly, 12m retention).
 * Zero timers, zero background workers.
 */
export function recordAiUsage(storeDir: string, entry: AiUsageEntry): void {
  if (!storeDir) return
  try {
    fs.mkdirSync(storeDir, { recursive: true })
    const fileName = `${LEDGER_PREFIX}${monthKeyFromTs(entry.ts)}${LEDGER_EXT}`
    const filePath = path.join(storeDir, fileName)
    const isNewFile = !fs.existsSync(filePath)
    fs.appendFileSync(filePath, `${JSON.stringify(entry)}\n`, 'utf8')
    if (isNewFile) {
      pruneOldLedgerFiles(storeDir)
    }
  } catch {
    // Non-critical telemetry must never interrupt AI responses
  }
}

export function readAiUsageEntries(storeDir: string, days = 30): AiUsageEntry[] {
  const files = listLedgerFiles(storeDir)
  if (files.length === 0) return []
  const cutoff = Date.now() - Math.max(1, days) * 24 * 60 * 60 * 1000
  const cutoffMonth = monthKeyFromTs(cutoff)
  const entries: AiUsageEntry[] = []

  for (const name of files) {
    const monthPart = name.slice(LEDGER_PREFIX.length, -LEDGER_EXT.length)
    if (monthPart < cutoffMonth) continue
    try {
      const raw = fs.readFileSync(path.join(storeDir, name), 'utf8')
      for (const line of raw.split('\n')) {
        const trimmed = line.trim()
        if (!trimmed) continue
        try {
          const parsed = JSON.parse(trimmed) as AiUsageEntry
          if (typeof parsed.ts === 'number' && parsed.ts >= cutoff) {
            entries.push(parsed)
          }
        } catch {
          // skip corrupt line
        }
      }
    } catch {
      // skip unreadable file
    }
  }
  return entries
}

function localDateKeyFromTs(ts: number): string {
  const d = new Date(ts)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function clearAiUsageLedger(storeDir: string): number {
  const files = listLedgerFiles(storeDir)
  let removed = 0
  for (const name of files) {
    try {
      fs.unlinkSync(path.join(storeDir, name))
      removed++
    } catch {
      // ignore cleanup errors
    }
  }
  return removed
}

export function summarizeAiUsage(
  storeDir: string,
  days = 30,
  pricingTable?: Record<string, AiModelPricing>
): AiUsageSummary {
  const entries = readAiUsageEntries(storeDir, days)
  let totalRequests = 0
  let failedRequests = 0
  let totalPromptTokens = 0
  let totalCompletionTokens = 0
  let totalTokens = 0
  let estimatedCostUsd = 0
  let elapsedSum = 0
  let elapsedCount = 0

  const modelMap = new Map<
    string,
    {
      model: string
      requests: number
      promptTokens: number
      completionTokens: number
      totalTokens: number
      estimatedCostUsd: number
    }
  >()
  const capMap = new Map<string, { capability: string; requests: number; totalTokens: number }>()
  const dayMap = new Map<
    string,
    {
      date: string
      requests: number
      promptTokens: number
      completionTokens: number
      totalTokens: number
      estimatedCostUsd: number
    }
  >()
  const surfaceMap = new Map<
    string,
    { surface: string; requests: number; totalTokens: number; estimatedCostUsd: number }
  >()

  for (const e of entries) {
    totalRequests++
    if (!e.ok) failedRequests++
    if (typeof e.elapsedMs === 'number' && e.elapsedMs > 0) {
      elapsedSum += e.elapsedMs
      elapsedCount++
    }
    const pTok = Math.max(0, Number(e.promptTokens) || 0)
    const cTok = Math.max(0, Number(e.completionTokens) || 0)
    const tTok = Math.max(0, Number(e.totalTokens) || pTok + cTok)
    const cost = estimateCostWithDefaults(e.model || '', pTok, cTok, pricingTable).costUsd
    totalPromptTokens += pTok
    totalCompletionTokens += cTok
    totalTokens += tTok
    estimatedCostUsd += cost

    const modelKey = e.model || 'unknown'
    const mAgg = modelMap.get(modelKey) ?? {
      model: modelKey,
      requests: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: 0
    }
    mAgg.requests++
    mAgg.promptTokens += pTok
    mAgg.completionTokens += cTok
    mAgg.totalTokens += tTok
    mAgg.estimatedCostUsd += cost
    modelMap.set(modelKey, mAgg)

    const capKey = e.capability || 'chat'
    const cAgg = capMap.get(capKey) ?? { capability: capKey, requests: 0, totalTokens: 0 }
    cAgg.requests++
    cAgg.totalTokens += tTok
    capMap.set(capKey, cAgg)

    const dateKey = localDateKeyFromTs(e.ts)
    const dAgg = dayMap.get(dateKey) ?? {
      date: dateKey,
      requests: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: 0
    }
    dAgg.requests++
    dAgg.promptTokens += pTok
    dAgg.completionTokens += cTok
    dAgg.totalTokens += tTok
    dAgg.estimatedCostUsd += cost
    dayMap.set(dateKey, dAgg)

    const surfaceKey = e.surface || 'panel'
    const sAgg = surfaceMap.get(surfaceKey) ?? {
      surface: surfaceKey,
      requests: 0,
      totalTokens: 0,
      estimatedCostUsd: 0
    }
    sAgg.requests++
    sAgg.totalTokens += tTok
    sAgg.estimatedCostUsd += cost
    surfaceMap.set(surfaceKey, sAgg)
  }

  const recentEntries = [...entries].sort((a, b) => b.ts - a.ts).slice(0, 30)

  return {
    days,
    totalRequests,
    failedRequests,
    totalPromptTokens,
    totalCompletionTokens,
    totalTokens,
    estimatedCostUsd,
    byModel: Array.from(modelMap.values()).sort((a, b) => b.totalTokens - a.totalTokens),
    byCapability: Array.from(capMap.values()).sort((a, b) => b.requests - a.requests),
    byDay: Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
    bySurface: Array.from(surfaceMap.values()).sort((a, b) => b.totalTokens - a.totalTokens),
    avgElapsedMs: elapsedCount > 0 ? Math.round(elapsedSum / elapsedCount) : 0,
    recentEntries
  }
}
