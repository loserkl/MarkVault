import { diffArrays, diffLines } from 'diff'

export interface AiInlineDiffSegment {
  kind: 'same' | 'added' | 'removed'
  text: string
}

export interface AiInlineDiffResult {
  segments: AiInlineDiffSegment[]
  addedChars: number
  removedChars: number
  unchangedChars: number
  hasChanges: boolean
}

export interface AiSideBySideDiffRow {
  leftKind: 'same' | 'removed' | 'empty'
  rightKind: 'same' | 'added' | 'empty'
  leftText: string
  rightText: string
  leftLineNo: number | null
  rightLineNo: number | null
}

/**
 * Tokenizes mixed CJK + Latin + punctuation text so Chinese diffs highlight exact
 * changed characters while English/code diffs highlight whole words cleanly.
 */
export function tokenizeForAiDiff(text: string): string[] {
  const normalized = (text || '').replace(/\r\n?/g, '\n')
  if (!normalized) return []
  const matches = normalized.match(/[A-Za-z0-9_]+|[ \t]+|\n|./gu)
  return matches ?? []
}

function mergeAdjacentSegments(segments: AiInlineDiffSegment[]): AiInlineDiffSegment[] {
  const out: AiInlineDiffSegment[] = []
  for (const seg of segments) {
    if (!seg.text) continue
    const prev = out[out.length - 1]
    if (prev && prev.kind === seg.kind) {
      prev.text += seg.text
    } else {
      out.push({ kind: seg.kind, text: seg.text })
    }
  }
  return out
}

const MAX_CHAR_INLINE_DIFF_LEN = 12_000
const MAX_LINE_DIFF_EDIT_LENGTH = 1_200
const MAX_LINE_DIFF_TIMEOUT_MS = 60

function splitLinesKeepingNewline(str: string): string[] {
  if (!str) return []
  const out: string[] = []
  let start = 0
  while (start < str.length) {
    const nl = str.indexOf('\n', start)
    if (nl === -1) {
      out.push(str.slice(start))
      break
    }
    out.push(str.slice(start, nl + 1))
    start = nl + 1
  }
  return out
}

function computePrefixSuffixLineChanges(
  normOrig: string,
  normNext: string
): Array<{ added?: boolean; removed?: boolean; value: string }> {
  const oldLines = splitLinesKeepingNewline(normOrig)
  const newLines = splitLinesKeepingNewline(normNext)
  const minLen = Math.min(oldLines.length, newLines.length)
  let prefix = 0
  while (prefix < minLen && oldLines[prefix] === newLines[prefix]) prefix++
  let suffix = 0
  while (
    suffix < minLen - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix++
  }
  const out: Array<{ added?: boolean; removed?: boolean; value: string }> = []
  if (prefix > 0) out.push({ value: oldLines.slice(0, prefix).join('') })
  const oldMid = oldLines.slice(prefix, oldLines.length - suffix)
  const newMid = newLines.slice(prefix, newLines.length - suffix)
  if (oldMid.length > 0) out.push({ removed: true, value: oldMid.join('') })
  if (newMid.length > 0) out.push({ added: true, value: newMid.join('') })
  if (suffix > 0) out.push({ value: oldLines.slice(oldLines.length - suffix).join('') })
  return out
}

/**
 * Computes a CJK-aware inline diff between original selected text and AI suggestion.
 * Automatically switches to bounded line-level diff on huge inputs (> 12,000 chars)
 * so 100k-char documents never freeze inside O(N*D) token-array Myers diff.
 */
export function computeAiInlineDiff(original: string, suggested: string): AiInlineDiffResult {
  const normOrig = (original || '').replace(/\r\n?/g, '\n')
  const normNext = (suggested || '').replace(/\r\n?/g, '\n')

  if (normOrig === normNext) {
    return {
      segments: normOrig ? [{ kind: 'same', text: normOrig }] : [],
      addedChars: 0,
      removedChars: 0,
      unchangedChars: normOrig.length,
      hasChanges: false
    }
  }

  if (normOrig.length + normNext.length > MAX_CHAR_INLINE_DIFF_LEN) {
    const lineChanges =
      diffLines(normOrig, normNext, {
        maxEditLength: MAX_LINE_DIFF_EDIT_LENGTH,
        timeout: MAX_LINE_DIFF_TIMEOUT_MS
      }) ??
      computePrefixSuffixLineChanges(normOrig, normNext)
    const segments: AiInlineDiffSegment[] = []
    let addedChars = 0
    let removedChars = 0
    let unchangedChars = 0
    for (const part of lineChanges) {
      if (!part.value) continue
      if (part.added) {
        segments.push({ kind: 'added', text: part.value })
        addedChars += part.value.length
      } else if (part.removed) {
        segments.push({ kind: 'removed', text: part.value })
        removedChars += part.value.length
      } else {
        segments.push({ kind: 'same', text: part.value })
        unchangedChars += part.value.length
      }
    }
    return {
      segments: mergeAdjacentSegments(segments),
      addedChars,
      removedChars,
      unchangedChars,
      hasChanges: addedChars > 0 || removedChars > 0
    }
  }

  const origTokens = tokenizeForAiDiff(normOrig)
  const nextTokens = tokenizeForAiDiff(normNext)
  const rawChanges = diffArrays(origTokens, nextTokens, {
    maxEditLength: MAX_LINE_DIFF_EDIT_LENGTH,
    timeout: MAX_LINE_DIFF_TIMEOUT_MS
  })
  if (!rawChanges) {
    return {
      segments: mergeAdjacentSegments([
        { kind: 'removed', text: normOrig },
        { kind: 'added', text: normNext }
      ]),
      addedChars: normNext.length,
      removedChars: normOrig.length,
      unchangedChars: 0,
      hasChanges: true
    }
  }

  const segments: AiInlineDiffSegment[] = []
  let addedChars = 0
  let removedChars = 0
  let unchangedChars = 0

  for (const part of rawChanges) {
    const joined = part.value.join('')
    if (!joined) continue
    if (part.added) {
      segments.push({ kind: 'added', text: joined })
      addedChars += joined.length
    } else if (part.removed) {
      segments.push({ kind: 'removed', text: joined })
      removedChars += joined.length
    } else {
      segments.push({ kind: 'same', text: joined })
      unchangedChars += joined.length
    }
  }

  return {
    segments: mergeAdjacentSegments(segments),
    addedChars,
    removedChars,
    unchangedChars,
    hasChanges: addedChars > 0 || removedChars > 0
  }
}

function splitDiffChunkLines(value: string): string[] {
  if (!value) return []
  const parts = value.replace(/\r\n?/g, '\n').split('\n')
  if (parts.length > 1 && parts[parts.length - 1] === '') {
    parts.pop()
  }
  return parts
}

/**
 * Computes aligned side-by-side line diff rows for wide comparison views.
 */
export function computeAiSideBySideDiff(original: string, suggested: string): AiSideBySideDiffRow[] {
  const normOrig = (original || '').replace(/\r\n?/g, '\n')
  const normNext = (suggested || '').replace(/\r\n?/g, '\n')
  const changes =
    diffLines(normOrig, normNext, {
      maxEditLength: MAX_LINE_DIFF_EDIT_LENGTH,
      timeout: MAX_LINE_DIFF_TIMEOUT_MS
    }) ??
    computePrefixSuffixLineChanges(normOrig, normNext)

  const rows: AiSideBySideDiffRow[] = []
  let leftLine = 1
  let rightLine = 1
  let i = 0

  while (i < changes.length) {
    const cur = changes[i]
    if (!cur.added && !cur.removed) {
      for (const line of splitDiffChunkLines(cur.value)) {
        rows.push({
          leftKind: 'same',
          rightKind: 'same',
          leftText: line,
          rightText: line,
          leftLineNo: leftLine++,
          rightLineNo: rightLine++
        })
      }
      i += 1
      continue
    }

    const removedLines: string[] = []
    const addedLines: string[] = []
    while (i < changes.length && (changes[i].added || changes[i].removed)) {
      const lines = splitDiffChunkLines(changes[i].value)
      if (changes[i].removed) removedLines.push(...lines)
      else addedLines.push(...lines)
      i += 1
    }

    const maxLen = Math.max(removedLines.length, addedLines.length)
    for (let k = 0; k < maxLen; k++) {
      const hasLeft = k < removedLines.length
      const hasRight = k < addedLines.length
      rows.push({
        leftKind: hasLeft ? 'removed' : 'empty',
        rightKind: hasRight ? 'added' : 'empty',
        leftText: hasLeft ? removedLines[k] : '',
        rightText: hasRight ? addedLines[k] : '',
        leftLineNo: hasLeft ? leftLine++ : null,
        rightLineNo: hasRight ? rightLine++ : null
      })
    }
  }

  return rows
}

export interface ParsedAiReasoningContent {
  reasoning: string
  answer: string
  thinkingInProgress: boolean
}

/**
 * Separates reasoning content from answer text, supporting both:
 * 1) Out-of-band reasoning channels (e.g. DeepSeek-R1 `reasoning_content`, Anthropic `thinking_delta`)
 * 2) Inline `<think>...</think>` or `<thinking>...</thinking>` tags emitted by local/Ollama reasoning models
 *    (including unclosed opening tags during active streaming).
 */
export function splitReasoningAndAnswer(
  rawAnswer: string,
  externalReasoning = '',
  streaming = false
): ParsedAiReasoningContent {
  const ext = externalReasoning.trim()
  const source = rawAnswer || ''
  const reasoningParts: string[] = []
  if (ext) reasoningParts.push(ext)

  // Match closed <think>...</think> or <thinking>...</thinking> blocks anywhere in text
  let remainder = source
  let thinkingInProgress = false
  const closedRe = /<(think|thinking)>([\s\S]*?)<\/\1>/gi
  let match: RegExpExecArray | null
  let lastIndex = 0
  const answerParts: string[] = []

  while ((match = closedRe.exec(source)) !== null) {
    answerParts.push(source.slice(lastIndex, match.index))
    const inner = match[2].trim()
    if (inner) reasoningParts.push(inner)
    lastIndex = match.index + match[0].length
  }

  const tail = source.slice(lastIndex)
  const openTagMatch = /<(think|thinking)>([\s\S]*)$/i.exec(tail)
  if (openTagMatch) {
    answerParts.push(tail.slice(0, openTagMatch.index))
    const partialThinking = openTagMatch[2].trim()
    if (partialThinking) reasoningParts.push(partialThinking)
    if (streaming) thinkingInProgress = true
  } else {
    answerParts.push(tail)
  }

  remainder = answerParts.join('').replace(/^\s*\n/, '')
  if (streaming && ext && !remainder.trim()) {
    thinkingInProgress = true
  }

  return {
    reasoning: reasoningParts.join('\n\n').trim(),
    answer: remainder,
    thinkingInProgress
  }
}

/**
 * Generates a concise conversation title from the first user prompt.
 */
export function deriveConversationTitle(firstPrompt: string, fallback = '新对话'): string {
  const cleaned = (firstPrompt || '')
    .replace(/\[引用材料[\s\S]*$/m, '')
    .replace(/[#>*`~\[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return fallback
  return cleaned.length > 28 ? `${cleaned.slice(0, 28)}…` : cleaned
}
