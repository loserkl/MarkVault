export interface HashManifestEntry {
  index: number
  lineNo: number
  fileName: string
  hash: string
}

export type FileHashVerdict =
  | { status: 'matched'; algorithm: string; expectedHash: string }
  | { status: 'mismatch'; expectedHash: string }
  | { status: 'unprovided' }
  | { status: 'ambiguous'; candidates: HashManifestEntry[] }

export function parseHashManifest(manifestText: string): HashManifestEntry[] {
  const entries: HashManifestEntry[] = []
  const lines = manifestText.replace(/\r\n?/g, '\n').split('\n')
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim()
    if (!raw || raw.startsWith('#')) continue
    // Format 1: BSD style "SHA256 (filename) = <hex>"
    const bsd = /^(?:SHA-?256|SHA-?512|SHA-?1|MD5)\s*\((.+?)\)\s*=\s*([0-9a-fA-F]{32,128})$/i.exec(raw)
    if (bsd) {
      entries.push({
        index: entries.length,
        lineNo: i + 1,
        fileName: bsd[1].trim().split(/[\\/]/).pop() || bsd[1].trim(),
        hash: bsd[2].toLowerCase()
      })
      continue
    }
    // Format 2: GNU style "<hex>  *filename" or "<hex> filename"
    const gnu = /^([0-9a-fA-F]{32,128})\s+\*?(.+)$/.exec(raw)
    if (gnu) {
      entries.push({
        index: entries.length,
        lineNo: i + 1,
        fileName: gnu[2].trim().split(/[\\/]/).pop() || gnu[2].trim(),
        hash: gnu[1].toLowerCase()
      })
      continue
    }
    // Format 3: "filename: <hex>" or "filename  <hex>"
    const rev = /^(.+?)\s*[:=\t ]\s*([0-9a-fA-F]{32,128})$/.exec(raw)
    if (rev) {
      entries.push({
        index: entries.length,
        lineNo: i + 1,
        fileName: rev[1].trim().split(/[\\/]/).pop() || rev[1].trim(),
        hash: rev[2].toLowerCase()
      })
    }
  }
  return entries
}

export function evaluateFileHashEntry(
  file: { name: string; md5: string; sha1: string; sha256: string; sha512: string },
  opts: {
    manifestEntries: HashManifestEntry[]
    singleExpectedHash?: string
    selectedManifestIndex?: number
  }
): FileHashVerdict {
  const matchDigest = (expected: string): string | null => {
    const norm = expected.toLowerCase().trim()
    if (!norm) return null
    if (file.sha256.toLowerCase() === norm) return 'SHA-256'
    if (file.sha512.toLowerCase() === norm) return 'SHA-512'
    if (file.sha1.toLowerCase() === norm) return 'SHA-1'
    if (file.md5.toLowerCase() === norm) return 'MD5'
    return null
  }

  if (opts.manifestEntries.length > 0) {
    const key = file.name.trim().toLowerCase()
    const matches = opts.manifestEntries.filter((e) => e.fileName.toLowerCase() === key)
    if (matches.length === 0) return { status: 'unprovided' }
    if (matches.length > 1) {
      const distinctHashes = new Set(matches.map((m) => m.hash))
      if (distinctHashes.size > 1) {
        const picked = matches.find((m) => m.index === opts.selectedManifestIndex)
        if (!picked) return { status: 'ambiguous', candidates: matches }
        const alg = matchDigest(picked.hash)
        return alg
          ? { status: 'matched', algorithm: alg, expectedHash: picked.hash }
          : { status: 'mismatch', expectedHash: picked.hash }
      }
    }
    const targetHash = matches[0].hash
    const alg = matchDigest(targetHash)
    return alg
      ? { status: 'matched', algorithm: alg, expectedHash: targetHash }
      : { status: 'mismatch', expectedHash: targetHash }
  }

  const single = opts.singleExpectedHash?.trim().toLowerCase() || ''
  if (!single) return { status: 'unprovided' }
  const alg = matchDigest(single)
  return alg
    ? { status: 'matched', algorithm: alg, expectedHash: single }
    : { status: 'mismatch', expectedHash: single }
}

// Rich Paste structure summary
export function summarizeRichMarkdown(md: string): {
  headings: number
  listItems: number
  links: number
  images: number
  tables: number
} {
  const lines = md.replace(/\r\n?/g, '\n').split('\n')
  let headings = 0
  let listItems = 0
  let tables = 0
  for (const line of lines) {
    if (/^\s*#{1,6}\s+/.test(line)) headings++
    else if (/^\s*(?:[-*+]|\d+\.)\s+/.test(line)) listItems++
    else if (/^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/.test(line)) tables++
  }
  const images = (md.match(/!\[[^\]]*\]\([^)]+\)/g) ?? []).length
  const allLinks = (md.match(/(?<!!)\[[^\]]+\]\([^)]+\)/g) ?? []).length
  return { headings, listItems, links: allLinks, images, tables }
}

// Text Count reading prose mode (strips Markdown markup, keeps link labels, optional code exclusion)
export function toReadingProseText(markdown: string, includeCode: boolean): string {
  let text = markdown.replace(/\r\n?/g, '\n')
  if (!includeCode) {
    text = text.replace(/```[\s\S]*?```/g, '')
    text = text.replace(/`[^`\n]+`/g, '')
  } else {
    text = text.replace(/^```[^\n]*\n?/gm, '').replace(/^```\s*$/gm, '').replace(/`([^`\n]+)`/g, '$1')
  }
  // Images -> alt text; links -> label text
  text = text.replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
  text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
  // Headings, blockquotes, list markers
  text = text.replace(/^\s*#{1,6}\s+/gm, '')
  text = text.replace(/^\s*>\s?/gm, '')
  text = text.replace(/^\s*(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?/gm, '')
  // Emphasis / strikethrough markers
  text = text.replace(/(\*\*|__|~~)([\s\S]*?)\1/g, '$2')
  text = text.replace(/(?<!\\)(\*|_)([^\s*_](?:[^*_]*?[^\s*_])?)\1/g, '$2')
  return text
}

// Chinese Typography safe section splitting + untouched-tail stitching + changed-line diff
export interface TypographySection {
  index: number
  title: string
  start: number
  end: number
  length: number
}

export function splitDocumentSections(text: string, maxChunkSize = 100_000): TypographySection[] {
  if (!text) return []
  const headingMatches: Array<{ index: number; title: string }> = []
  const re = /^(#{1,6}\s+.+)$/gm
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    headingMatches.push({ index: m.index, title: m[1].trim().slice(0, 40) })
  }
  if (headingMatches.length >= 2) {
    const sections: TypographySection[] = []
    if (headingMatches[0].index > 0) {
      sections.push({ index: 0, title: '前言 / 开头', start: 0, end: headingMatches[0].index, length: headingMatches[0].index })
    }
    for (let i = 0; i < headingMatches.length; i++) {
      const start = headingMatches[i].index
      const end = i + 1 < headingMatches.length ? headingMatches[i + 1].index : text.length
      sections.push({ index: sections.length, title: headingMatches[i].title, start, end, length: end - start })
    }
    return sections
  }
  // Fallback fixed-size chunks on newline boundary
  const sections: TypographySection[] = []
  let pos = 0
  while (pos < text.length) {
    let end = Math.min(text.length, pos + maxChunkSize)
    if (end < text.length) {
      const nl = text.lastIndexOf('\n', end)
      if (nl > pos) end = nl + 1
    }
    sections.push({
      index: sections.length,
      title: `第 ${sections.length + 1} 段（${pos + 1}–${end} 字）`,
      start: pos,
      end,
      length: end - pos
    })
    pos = end
  }
  return sections
}

export function stitchSectionIntoDocument(fullText: string, section: TypographySection, formattedSegment: string): string {
  return `${fullText.slice(0, section.start)}${formattedSegment}${fullText.slice(section.end)}`
}

export function computeTypographyLineDiff(original: string, formatted: string, limit = 80): Array<{ lineNo: number; before: string; after: string }> {
  const a = original.replace(/\r\n?/g, '\n').split('\n')
  const b = formatted.replace(/\r\n?/g, '\n').split('\n')
  const max = Math.max(a.length, b.length)
  const diffs: Array<{ lineNo: number; before: string; after: string }> = []
  for (let i = 0; i < max && diffs.length < limit; i++) {
    const left = a[i] ?? ''
    const right = b[i] ?? ''
    if (left !== right) {
      diffs.push({ lineNo: i + 1, before: left, after: right })
    }
  }
  return diffs
}

// Link Extract grouped by URL with exact provenance (title, nearest heading, 1-based lineNo)
export interface LinkOccurrence {
  title: string
  heading: string
  lineNo: number
}

export interface GroupedMarkdownLink {
  url: string
  primaryTitle: string
  occurrences: LinkOccurrence[]
}

export function groupMarkdownLinksWithProvenance(markdown: string): GroupedMarkdownLink[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  let currentHeading = '（文首）'
  let inCodeFence = false
  const map = new Map<string, GroupedMarkdownLink>()

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^\s*```/.test(line)) {
      inCodeFence = !inCodeFence
      continue
    }
    if (inCodeFence) continue
    const hMatch = /^\s*#{1,6}\s+(.+)$/.exec(line)
    if (hMatch) {
      currentHeading = hMatch[1].trim()
      continue
    }

    const foundOnLine: Array<{ url: string; title: string }> = []
    let scrubbed = line
    const mdRe = /(?<!!)\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g
    let m: RegExpExecArray | null
    while ((m = mdRe.exec(line)) !== null) {
      foundOnLine.push({ title: m[1].trim(), url: m[2].trim() })
    }
    scrubbed = line.replace(mdRe, ' ')
    const bareRe = /https?:\/\/[^\s<>"'`\u3002\uff0c\u3001\uff1b\uff1a\uff01\uff1f\uff09\u300b\u3009\u3011]+/g
    while ((m = bareRe.exec(scrubbed)) !== null) {
      const cleanUrl = m[0].replace(/[.,;:!?)\]}]+$/, '')
      foundOnLine.push({ title: cleanUrl, url: cleanUrl })
    }

    for (const item of foundOnLine) {
      const existing = map.get(item.url)
      const occ: LinkOccurrence = { title: item.title, heading: currentHeading, lineNo: i + 1 }
      if (existing) {
        existing.occurrences.push(occ)
        if (existing.primaryTitle === existing.url && item.title !== item.url) {
          existing.primaryTitle = item.title
        }
      } else {
        map.set(item.url, { url: item.url, primaryTitle: item.title, occurrences: [occ] })
      }
    }
  }
  return Array.from(map.values())
}

// Task Filter with heading + 1-based lineNo + strict line verification before toggling
export interface LocatedMarkdownTask {
  lineNo: number
  heading: string
  checked: boolean
  text: string
  rawLine: string
}

export function extractLocatedMarkdownTasks(markdown: string): LocatedMarkdownTask[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  let currentHeading = '（文首）'
  let inCodeFence = false
  const tasks: LocatedMarkdownTask[] = []

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    if (/^\s*```/.test(raw)) {
      inCodeFence = !inCodeFence
      continue
    }
    if (inCodeFence) continue
    const hMatch = /^\s*#{1,6}\s+(.+)$/.exec(raw)
    if (hMatch) {
      currentHeading = hMatch[1].trim()
      continue
    }
    const tMatch = /^(\s*[-*+]\s+)\[([ xX])\]\s+(.*)$/.exec(raw)
    if (tMatch) {
      tasks.push({
        lineNo: i + 1,
        heading: currentHeading,
        checked: tMatch[2].toLowerCase() === 'x',
        text: tMatch[3].trim(),
        rawLine: raw
      })
    }
  }
  return tasks
}

export function toggleLocatedMarkdownTask(
  currentMarkdown: string,
  lineNo: number,
  expectedRawLine: string,
  expectedHeading?: string
): { ok: true; nextMarkdown: string; nextChecked: boolean } | { ok: false; error: string } {
  const eol = currentMarkdown.includes('\r\n') ? '\r\n' : '\n'
  const lines = currentMarkdown.replace(/\r\n?/g, '\n').split('\n')
  const idx = lineNo - 1
  if (idx < 0 || idx >= lines.length) {
    return { ok: false, error: `原笔记行数已变化，第 ${lineNo} 行已不存在，请回到原文重新选择` }
  }
  if (lines[idx] !== expectedRawLine) {
    return { ok: false, error: `第 ${lineNo} 行内容已在原文中发生变更，已阻止误勾其他行，请刷新后重试` }
  }
  if (expectedHeading !== undefined) {
    let heading = '（文首）'
    let inFence = false
    for (let i = 0; i < idx; i++) {
      if (/^\s*```/.test(lines[i])) {
        inFence = !inFence
        continue
      }
      if (inFence) continue
      const hm = /^\s*#{1,6}\s+(.+)$/.exec(lines[i])
      if (hm) heading = hm[1].trim()
    }
    if (heading !== expectedHeading) {
      return {
        ok: false,
        error: `第 ${lineNo} 行所属章节已从「${expectedHeading}」变为「${heading}」，可能发生了插行移位，已阻止误勾`
      }
    }
  }
  const m = /^(\s*[-*+]\s+)\[([ xX])\](\s+.*)$/.exec(lines[idx])
  if (!m) {
    return { ok: false, error: `第 ${lineNo} 行不再是待办项` }
  }
  const nextChecked = m[2].toLowerCase() !== 'x'
  lines[idx] = `${m[1]}[${nextChecked ? 'x' : ' '}]${m[3]}`
  return { ok: true, nextMarkdown: lines.join(eol), nextChecked }
}

// Pomodoro Focus note-scoped filtering
export interface ScopedFocusSession {
  id: string
  task: string
  minutes: number
  finishedAt: string
  linkedNoteId?: string | null
  linkedNoteTitle?: string | null
}

export function filterFocusSessionsByNote(
  sessions: ScopedFocusSession[],
  noteFilterId: string | 'all'
): ScopedFocusSession[] {
  if (noteFilterId === 'all') return sessions
  return sessions.filter((s) => s.linkedNoteId === noteFilterId)
}

export function buildScopedFocusReview(sessions: ScopedFocusSession[], dateStr: string, projectName?: string | null): string {
  const totalMinutes = sessions.reduce((acc, s) => acc + s.minutes, 0)
  const title = projectName ? `### 专注复盘：${projectName}（${dateStr}）` : `### 今日专注复盘（${dateStr}）`
  const lines = [
    title,
    '',
    `- 完成专注：**${sessions.length} 次** · 合计 **${totalMinutes} 分钟**`,
    '',
    ...sessions.map(
      (s) =>
        `- [${s.finishedAt}] ${s.task}（${s.minutes} 分钟）${s.linkedNoteTitle && !projectName ? ` · 《${s.linkedNoteTitle}》` : ''}`
    )
  ]
  return lines.join('\n')
}
