export const MAX_NOTE_CONTEXT_CHARS = 6000

export type AiTaskKind =
  | 'chat'
  | 'polish'
  | 'summary'
  | 'outline'
  | 'continue'
  | 'translate'
  | 'tasks'
  | 'proofread'
  | 'structure'
  | 'mermaid'
  | 'title-tags'
  | 'review'
  | 'meeting'
  | 'custom'
  | 'selection'

export type AiScopeChoice = 'auto' | 'full' | 'section' | 'cursor-before' | 'segment'

export interface MarkdownSectionSlice {
  index: number
  title: string
  level: number
  start: number
  end: number
  text: string
}

export interface EditorCursorContextSnapshot {
  offset: number
  textBeforeCursor: string
  sectionTitle: string | null
  sectionText: string | null
}

export interface ResolvedAiMaterial {
  status: 'ready'
  sourceLabel: string
  scopeLabel: string
  text: string
  charCount: number
  totalSourceChars: number
  truncated: boolean
  truncatedNote?: string
}

export interface OverLimitAiMaterial {
  status: 'over-limit'
  sourceLabel: string
  totalSourceChars: number
  maxChars: number
  currentSection: MarkdownSectionSlice | null
  segments: Array<{ index: number; start: number; end: number; label: string }>
}

export interface NoMaterialResult {
  status: 'no-material'
  reason: string
}

export type AiMaterialResolution = ResolvedAiMaterial | OverLimitAiMaterial | NoMaterialResult

export function isLocalAiEndpoint(rawUrl: string | undefined): boolean {
  if (!rawUrl?.trim()) return false
  try {
    const parsed = new URL(rawUrl.trim())
    const host = parsed.hostname.toLowerCase()
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.local')) {
      return true
    }
    if (/^10\./.test(host) || /^192\.168\./.test(host)) return true
    if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(host)) return true
    return false
  } catch {
    return false
  }
}

export function formatAiEndpointBadge(rawUrl: string | undefined): {
  isLocal: boolean
  label: string
  host: string
} {
  if (!rawUrl?.trim()) return { isLocal: false, label: '未配置模型', host: '' }
  const isLocal = isLocalAiEndpoint(rawUrl)
  try {
    const host = new URL(rawUrl.trim()).host
    return {
      isLocal,
      host,
      label: isLocal ? `本地模型 (${host})` : `远程模型 (${host})`
    }
  } catch {
    return { isLocal, host: '', label: isLocal ? '本地模型' : '远程模型' }
  }
}

export function extractMarkdownSections(contentMd: string): MarkdownSectionSlice[] {
  const src = contentMd.replace(/\r\n?/g, '\n')
  if (!src.trim()) return []
  const lines = src.split('\n')
  const headings: Array<{ lineIdx: number; offset: number; level: number; title: string }> = []
  let offset = 0
  let inFence = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^\s*(?:```|~~~)/.test(line)) {
      inFence = !inFence
    } else if (!inFence) {
      const m = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line)
      if (m) {
        headings.push({ lineIdx: i, offset, level: m[1].length, title: m[2].trim() })
      }
    }
    offset += line.length + 1
  }
  if (headings.length === 0) {
    return [
      {
        index: 0,
        title: '全文',
        level: 0,
        start: 0,
        end: src.length,
        text: src.trim()
      }
    ]
  }
  const sections: MarkdownSectionSlice[] = []
  if (headings[0].offset > 0 && src.slice(0, headings[0].offset).trim()) {
    sections.push({
      index: 0,
      title: '导语',
      level: 0,
      start: 0,
      end: headings[0].offset,
      text: src.slice(0, headings[0].offset).trim()
    })
  }
  for (let h = 0; h < headings.length; h++) {
    const cur = headings[h]
    let end = src.length
    for (let next = h + 1; next < headings.length; next++) {
      if (headings[next].level <= cur.level) {
        end = headings[next].offset
        break
      }
    }
    sections.push({
      index: sections.length,
      title: cur.title,
      level: cur.level,
      start: cur.offset,
      end,
      text: src.slice(cur.offset, end).trim()
    })
  }
  return sections
}

export function findSectionAtOffset(contentMd: string, cursorOffset: number): MarkdownSectionSlice | null {
  const sections = extractMarkdownSections(contentMd)
  if (sections.length === 0) return null
  const clamped = Math.max(0, Math.min(cursorOffset, contentMd.length))
  // Prefer the deepest/most specific section containing cursorOffset
  let match: MarkdownSectionSlice | null = null
  for (const sec of sections) {
    if (clamped >= sec.start && clamped <= sec.end) {
      if (!match || sec.start >= match.start) {
        match = sec
      }
    }
  }
  return match ?? sections[sections.length - 1]
}

export function buildNoteSegments(
  totalChars: number,
  maxChars = MAX_NOTE_CONTEXT_CHARS
): Array<{ index: number; start: number; end: number; label: string }> {
  const out: Array<{ index: number; start: number; end: number; label: string }> = []
  let idx = 0
  for (let start = 0; start < totalChars; start += maxChars) {
    const end = Math.min(totalChars, start + maxChars)
    out.push({
      index: idx++,
      start,
      end,
      label: `第 ${start + 1}–${end} 字`
    })
  }
  return out
}

export function resolveAiMaterial(params: {
  taskKind: AiTaskKind
  noteTitle?: string
  noteContentMd?: string
  includeNoteContext: boolean
  selectionText?: string | null
  cursorContext?: EditorCursorContextSnapshot | null
  scopeChoice?: AiScopeChoice
  segmentIndex?: number
  maxChars?: number
}): AiMaterialResolution {
  const maxChars = params.maxChars ?? MAX_NOTE_CONTEXT_CHARS
  const titleLabel = `《${params.noteTitle?.trim() || '无标题笔记'}》`
  const selection = params.selectionText?.trim() ?? ''

  // 1. Explicit selection always takes precedence (appears once in prompt)
  if (selection) {
    const truncated = selection.length > maxChars
    const text = truncated ? selection.slice(0, maxChars) : selection
    return {
      status: 'ready',
      sourceLabel: `${titleLabel} · 选中文本`,
      scopeLabel: truncated ? `选区前 ${maxChars} 字 / 共 ${selection.length} 字` : '当前选区',
      text,
      charCount: text.length,
      totalSourceChars: selection.length,
      truncated,
      truncatedNote: truncated ? `已截取选区第 1–${maxChars} 字` : undefined
    }
  }

  const requiresNoteMaterial =
    params.taskKind === 'summary' ||
    params.taskKind === 'tasks' ||
    params.taskKind === 'outline' ||
    params.taskKind === 'continue' ||
    params.taskKind === 'polish' ||
    params.taskKind === 'proofread' ||
    params.taskKind === 'structure' ||
    params.taskKind === 'mermaid' ||
    params.taskKind === 'title-tags' ||
    params.taskKind === 'review' ||
    params.taskKind === 'meeting'

  const rawBody = (params.noteContentMd ?? '').replace(/\r\n?/g, '\n')
  const trimmedBody = rawBody.trim()

  if (!params.includeNoteContext) {
    if (requiresNoteMaterial) {
      return {
        status: 'no-material',
        reason: '当前未关联笔记且无选中文本，请先开启「关联笔记」或在编辑器中选中文字'
      }
    }
    return {
      status: 'ready',
      sourceLabel: '自由对话',
      scopeLabel: '无附加材料',
      text: '',
      charCount: 0,
      totalSourceChars: 0,
      truncated: false
    }
  }

  if (!trimmedBody) {
    if (requiresNoteMaterial) {
      return {
        status: 'no-material',
        reason: '当前笔记正文为空，请先输入内容或选中要处理的文字'
      }
    }
    return {
      status: 'ready',
      sourceLabel: titleLabel,
      scopeLabel: '正文为空',
      text: '',
      charCount: 0,
      totalSourceChars: 0,
      truncated: false
    }
  }

  const scope = params.scopeChoice ?? 'auto'

  // 2. Continue writing: ALWAYS take text BEFORE cursor (tail window ending at cursor),
  //    never blindly take head 0..6000 which would miss conclusions past 8,000 chars!
  if (params.taskKind === 'continue' || scope === 'cursor-before') {
    const beforeSource =
      params.cursorContext && params.cursorContext.textBeforeCursor.trim().length > 0
        ? params.cursorContext.textBeforeCursor
        : rawBody
    const totalBefore = beforeSource.length
    const truncated = totalBefore > maxChars
    const startOffset = truncated ? totalBefore - maxChars : 0
    const slice = beforeSource.slice(startOffset)
    const rangeLabel = truncated
      ? `光标前文（第 ${startOffset + 1}–${totalBefore} 字 / 共 ${totalBefore} 字）`
      : `光标前文（第 1–${totalBefore} 字）`
    return {
      status: 'ready',
      sourceLabel: titleLabel,
      scopeLabel: rangeLabel,
      text: slice,
      charCount: slice.length,
      totalSourceChars: totalBefore,
      truncated,
      truncatedNote: truncated ? `已略去前 ${startOffset} 字，保留光标前最近 ${slice.length} 字` : undefined
    }
  }

  // 3. Explicit current section scope
  if (scope === 'section') {
    const cursorOffset = params.cursorContext?.offset ?? rawBody.length
    const section =
      params.cursorContext?.sectionText && params.cursorContext.sectionText.trim()
        ? {
            index: 0,
            title: params.cursorContext.sectionTitle || '当前节',
            level: 1,
            start: 0,
            end: params.cursorContext.sectionText.length,
            text: params.cursorContext.sectionText.trim()
          }
        : findSectionAtOffset(rawBody, cursorOffset)
    if (!section || !section.text) {
      return {
        status: 'no-material',
        reason: '当前光标位置没有可读取的章节内容'
      }
    }
    const truncated = section.text.length > maxChars
    const text = truncated ? section.text.slice(0, maxChars) : section.text
    return {
      status: 'ready',
      sourceLabel: titleLabel,
      scopeLabel: truncated
        ? `当前节「${section.title}」（第 1–${maxChars} 字 / 共 ${section.text.length} 字）`
        : `当前节「${section.title}」`,
      text,
      charCount: text.length,
      totalSourceChars: section.text.length,
      truncated,
      truncatedNote: truncated ? `该节超长，仅发送第 1–${maxChars} 字` : undefined
    }
  }

  // 4. Explicit segment slice for long notes
  if (scope === 'segment') {
    const segments = buildNoteSegments(rawBody.length, maxChars)
    const seg = segments[params.segmentIndex ?? 0] ?? segments[0]
    const slice = rawBody.slice(seg.start, seg.end)
    return {
      status: 'ready',
      sourceLabel: titleLabel,
      scopeLabel: `分段 ${seg.index + 1}/${segments.length}（${seg.label} / 共 ${rawBody.length} 字）`,
      text: slice,
      charCount: slice.length,
      totalSourceChars: rawBody.length,
      truncated: segments.length > 1,
      truncatedNote: `当前发送全篇 ${seg.label}`
    }
  }

  // 5. Full note: for summary/tasks/outline/polish when exceeding maxChars, ask user to pick section or segment
  if (
    rawBody.length > maxChars &&
    (params.taskKind === 'summary' ||
      params.taskKind === 'tasks' ||
      params.taskKind === 'outline' ||
      params.taskKind === 'polish' ||
      params.taskKind === 'proofread' ||
      params.taskKind === 'structure')
  ) {
    const cursorOffset = params.cursorContext?.offset ?? rawBody.length
    const currentSection = findSectionAtOffset(rawBody, cursorOffset)
    return {
      status: 'over-limit',
      sourceLabel: titleLabel,
      totalSourceChars: rawBody.length,
      maxChars,
      currentSection,
      segments: buildNoteSegments(rawBody.length, maxChars)
    }
  }

  // 6. Regular chat or short note within limit
  const truncated = rawBody.length > maxChars
  const text = truncated ? rawBody.slice(0, maxChars) : rawBody
  return {
    status: 'ready',
    sourceLabel: titleLabel,
    scopeLabel: truncated ? `第 1–${maxChars} 字 / 共 ${rawBody.length} 字` : '全文',
    text,
    charCount: text.length,
    totalSourceChars: rawBody.length,
    truncated,
    truncatedNote: truncated ? `已截取正文第 1–${maxChars} 字` : undefined
  }
}

export function formatPreSendDisclosure(params: {
  sourceLabel: string
  scopeLabel: string
  charCount: number
  endpointLabel: string
}): string {
  return `${params.sourceLabel} · ${params.scopeLabel} · ${params.charCount.toLocaleString()} 字 · ${params.endpointLabel}`
}

export interface AiReplacementTarget {
  noteId: string
  noteRevision?: number
  source: 'rich' | 'split'
  from: number
  to: number
  originalText: string
  rawOriginalText?: string
}

export type AiReplaceOutcome =
  | { status: 'replaced' }
  | { status: 'already-applied'; message: string }
  | { status: 'locked'; message: string }
  | { status: 'note-changed'; message: string }
  | { status: 'mode-changed'; message: string }
  | { status: 'text-changed'; message: string }
  | { status: 'unavailable'; message: string }

/**
 * Pure preflight safety check before mutating any editor text for AI replacement.
 * Never falls back to silent insertion when target note, revision, mode, or exact
 * original text no longer matches.
 */
export function verifyAiReplacementPreflight(params: {
  messageId: string
  appliedMessageIds: ReadonlySet<string>
  activeNote: { id: string; revision?: number; isDeleted?: boolean; isLocked?: boolean } | null
  isLockedRedacted: boolean
  activeMode: 'rich' | 'split' | 'preview'
  target: AiReplacementTarget
  liveSliceAtRange: string | null
}): Exclude<AiReplaceOutcome, { status: 'replaced' }> | null {
  if (params.appliedMessageIds.has(params.messageId)) {
    return { status: 'already-applied', message: '该条建议已应用，无需重复替换' }
  }
  if (!params.activeNote || params.activeNote.isDeleted) {
    return { status: 'note-changed', message: '原笔记已关闭或已移入废纸篓，未修改任何内容' }
  }
  if (params.isLockedRedacted) {
    return { status: 'locked', message: '笔记已加锁，已阻止写入并保护原内容' }
  }
  if (params.activeNote.id !== params.target.noteId) {
    return { status: 'note-changed', message: '当前已切换到其他笔记，已阻止误替换' }
  }
  if (params.activeMode !== params.target.source) {
    return {
      status: 'mode-changed',
      message: '编辑视图已切换（富文本 / 源码），原选区坐标不再适用，未修改任何内容'
    }
  }
  const expected = params.target.rawOriginalText ?? params.target.originalText
  if (params.liveSliceAtRange === null || params.liveSliceAtRange !== expected) {
    return {
      status: 'text-changed',
      message: '等待期间原选区或前文已发生变更，原文以外零改动，请重新选择原文或复制建议'
    }
  }
  if (
    params.target.noteRevision !== undefined &&
    params.activeNote.revision !== undefined &&
    params.activeNote.revision !== params.target.noteRevision &&
    params.liveSliceAtRange !== expected
  ) {
    return {
      status: 'text-changed',
      message: '笔记版本已更新，原文位置已变化，请重新选择原文'
    }
  }
  return null
}
