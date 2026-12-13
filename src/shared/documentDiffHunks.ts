import type { PluginToAiHandoffPayload } from './workbenchTypes'

export interface PairedDiffRow {
  id: number
  kind: 'same' | 'added' | 'removed' | 'modified'
  leftNo?: number
  rightNo?: number
  leftText: string
  rightText: string
}

export interface DiffHunk {
  id: number
  startRowIndex: number
  endRowIndex: number
  leftStartLine?: number
  leftEndLine?: number
  rightStartLine?: number
  rightEndLine?: number
  addedCount: number
  removedCount: number
  title: string
  previewText: string
  diffSnippet: string
}

function formatRange(prefix: string, start?: number, end?: number): string | null {
  if (start === undefined) return null
  if (end === undefined || end === start) return `${prefix} L${start}`
  return `${prefix} L${start}-L${end}`
}

export function extractDiffHunks(rows: PairedDiffRow[], contextLines = 1): DiffHunk[] {
  const hunks: DiffHunk[] = []
  let i = 0
  while (i < rows.length) {
    if (rows[i].kind === 'same') {
      i++
      continue
    }
    const startRowIndex = i
    let addedCount = 0
    let removedCount = 0
    let leftStartLine: number | undefined
    let leftEndLine: number | undefined
    let rightStartLine: number | undefined
    let rightEndLine: number | undefined
    let firstChangedText = ''

    while (i < rows.length && rows[i].kind !== 'same') {
      const row = rows[i]
      if (row.kind === 'added') {
        addedCount++
        if (!firstChangedText && row.rightText.trim()) firstChangedText = row.rightText.trim()
      } else if (row.kind === 'removed') {
        removedCount++
        if (!firstChangedText && row.leftText.trim()) firstChangedText = row.leftText.trim()
      } else if (row.kind === 'modified') {
        addedCount++
        removedCount++
        if (!firstChangedText) {
          firstChangedText = row.rightText.trim() || row.leftText.trim()
        }
      }
      if (row.leftNo !== undefined) {
        if (leftStartLine === undefined) leftStartLine = row.leftNo
        leftEndLine = row.leftNo
      }
      if (row.rightNo !== undefined) {
        if (rightStartLine === undefined) rightStartLine = row.rightNo
        rightEndLine = row.rightNo
      }
      i++
    }
    const endRowIndex = i - 1

    const ctxStart = Math.max(0, startRowIndex - contextLines)
    const ctxEnd = Math.min(rows.length - 1, endRowIndex + contextLines)
    const snippetLines: string[] = []
    const leftRange = formatRange('旧', leftStartLine, leftEndLine)
    const rightRange = formatRange('新', rightStartLine, rightEndLine)
    const locParts = [leftRange, rightRange].filter(Boolean).join(' / ')
    const hunkId = hunks.length
    snippetLines.push(`@@ 第 ${hunkId + 1} 处差异${locParts ? ` (${locParts})` : ''} @@`)

    for (let idx = ctxStart; idx <= ctxEnd; idx++) {
      const r = rows[idx]
      if (r.kind === 'same') {
        snippetLines.push(` ${r.leftText}`)
      } else if (r.kind === 'removed') {
        snippetLines.push(`-${r.leftText}`)
      } else if (r.kind === 'added') {
        snippetLines.push(`+${r.rightText}`)
      } else {
        snippetLines.push(`-${r.leftText}`)
        snippetLines.push(`+${r.rightText}`)
      }
    }

    const previewBase = firstChangedText || '空行变更'
    const previewText = previewBase.length > 48 ? `${previewBase.slice(0, 48)}…` : previewBase
    const statLabel = `+${addedCount}/-${removedCount}`
    const title = `差异 #${hunkId + 1}${locParts ? ` · ${locParts}` : ''} (${statLabel})`

    hunks.push({
      id: hunkId,
      startRowIndex,
      endRowIndex,
      leftStartLine,
      leftEndLine,
      rightStartLine,
      rightEndLine,
      addedCount,
      removedCount,
      title,
      previewText,
      diffSnippet: snippetLines.join('\n')
    })
  }
  return hunks
}

export function formatSelectedDiffHunksMarkdown(params: {
  oldName: string
  newName: string
  hunks: DiffHunk[]
}): string {
  const { oldName, newName, hunks } = params
  if (hunks.length === 0) return ''
  const header =
    hunks.length === 1
      ? `### 文档差异摘录：${hunks[0].title}（${oldName} → ${newName}）`
      : `## 文档差异摘录（${oldName} → ${newName} · 共 ${hunks.length} 处）`

  const blocks = hunks.map((h) => {
    const sub = hunks.length > 1 ? `#### ${h.title}\n\n` : ''
    return `${sub}\`\`\`diff\n${h.diffSnippet}\n\`\`\``
  })
  return `${header}\n\n${blocks.join('\n\n')}`
}

export function buildDiffHunksAiPayload(params: {
  id: string
  sourcePluginId: string
  oldName: string
  newName: string
  hunks: DiffHunk[]
}): PluginToAiHandoffPayload {
  const { id, sourcePluginId, oldName, newName, hunks } = params
  return {
    id,
    sourcePluginId,
    sourceLabel: `文档对比差异（${oldName} → ${newName}）`,
    taskPreset: 'diff-summary',
    instruction:
      '请基于以下选中的文档对比差异块，用简洁清晰的中文要点总结实质修订内容、影响点及需要注意的核对事项。不要臆测未提供段落的内容。',
    items: hunks.map((h) => ({
      id: `hunk-${h.id}`,
      label: h.title,
      text: h.diffSnippet
    })),
    createdAt: Date.now()
  }
}
