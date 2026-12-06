import { diffLines } from 'diff'

export type VersionDiffRowKind = 'same' | 'added' | 'removed'

export interface VersionDiffRow {
  kind: VersionDiffRowKind
  oldLineNo: number | null
  newLineNo: number | null
  text: string
}

export interface VersionDiffResult {
  rows: VersionDiffRow[]
  addedLines: number
  removedLines: number
  unchangedLines: number
  hasChanges: boolean
}

function splitChangeLines(value: string): string[] {
  if (!value) return []
  const normalized = value.replace(/\r\n/g, '\n')
  const parts = normalized.split('\n')
  // `diffLines` appends a trailing '\n' on full-line chunks; drop the trailing empty sentinel
  if (parts.length > 1 && parts[parts.length - 1] === '') {
    parts.pop()
  }
  return parts
}

/**
 * Compute a unified line-by-line diff between a historical snapshot (`oldText`)
 * and the current live document (`newText`).
 */
export function computeVersionDiff(oldText: string, newText: string): VersionDiffResult {
  const normOld = (oldText || '').replace(/\r\n/g, '\n')
  const normNew = (newText || '').replace(/\r\n/g, '\n')

  if (normOld === normNew) {
    const lines = normOld ? normOld.split('\n') : []
    const rows: VersionDiffRow[] = lines.map((text, idx) => ({
      kind: 'same',
      oldLineNo: idx + 1,
      newLineNo: idx + 1,
      text
    }))
    return {
      rows,
      addedLines: 0,
      removedLines: 0,
      unchangedLines: rows.length,
      hasChanges: false
    }
  }

  const changes = diffLines(normOld, normNew)
  const rows: VersionDiffRow[] = []
  let oldLine = 1
  let newLine = 1
  let addedLines = 0
  let removedLines = 0
  let unchangedLines = 0

  for (const part of changes) {
    const lines = splitChangeLines(part.value)
    if (part.added) {
      for (const text of lines) {
        rows.push({ kind: 'added', oldLineNo: null, newLineNo: newLine++, text })
        addedLines++
      }
    } else if (part.removed) {
      for (const text of lines) {
        rows.push({ kind: 'removed', oldLineNo: oldLine++, newLineNo: null, text })
        removedLines++
      }
    } else {
      for (const text of lines) {
        rows.push({ kind: 'same', oldLineNo: oldLine++, newLineNo: newLine++, text })
        unchangedLines++
      }
    }
  }

  return {
    rows,
    addedLines,
    removedLines,
    unchangedLines,
    hasChanges: addedLines > 0 || removedLines > 0
  }
}
