import type { Folder, NoteSummary } from '../types'

export interface FilingSuggestion {
  id: string
  title: string
  folder: string | null
  related: Array<{ id: string; title: string; score: number }>
}
export interface OrganizationReport {
  total: number
  duplicates: Array<Array<{ id: string; title: string }>>
  suggestions: FilingSuggestion[]
}

function terms(note: NoteSummary) {
  const normalized = (note.title + ' ' + note.summary.slice(0, 120)).normalize('NFKC').toLowerCase()
  const words = normalized.match(/[a-z][a-z0-9_.-]+|[\p{Script=Han}]+/gu) ?? []
  const tokens = new Set<string>()
  for (const word of words) {
    if (/^[a-z]/.test(word)) tokens.add(word)
    else for (let i = 0; i + 1 < word.length; i++) tokens.add(word.slice(i, i + 2))
  }
  for (const tag of note.tags) tokens.add('#' + tag.name)
  return tokens
}

/** Group only identical content hashes. Use a bounded inverted index for suggestions, never mutate notes. */
export function organizeKnowledge(notes: NoteSummary[], folders: Folder[], hashes: Map<string, string>): OrganizationReport {
  const visible = notes.filter((n) => !n.isDeleted && !n.isLocked)
  const byHash = new Map<string, Array<{ id: string; title: string }>>()
  const folderNames = new Map(folders.filter((f) => !f.isDeleted).map((f) => [f.id, f.name]))
  const postings = new Map<string, number[]>()
  const words = visible.map(terms)
  visible.forEach((note, i) => {
    const hash = hashes.get(note.id)
    if (hash) {
      const group = byHash.get(hash) ?? []
      group.push({ id: note.id, title: note.title })
      byHash.set(hash, group)
    }
    for (const term of words[i]) {
      const list = postings.get(term) ?? []
      if (list.length <= 80) list.push(i)
      postings.set(term, list)
    }
  })
  const suggestions: FilingSuggestion[] = []
  for (let i = 0; i < visible.length && suggestions.length < 20; i++) {
    const note = visible[i]
    const counts = new Map<number, number>()
    for (const token of words[i]) {
      const candidates = postings.get(token)!
      if (candidates.length > 80) continue
      for (const j of candidates) {
        if (j === i || (hashes.has(note.id) && hashes.get(note.id) === hashes.get(visible[j].id))) continue
        counts.set(j, (counts.get(j) ?? 0) + 1)
      }
    }
    const matches = [...counts].filter(([, shared]) => shared >= 2)
      .map(([j, shared]) => ({ note: visible[j], score: shared / Math.sqrt(words[i].size * words[j].size) }))
      .filter((hit) => hit.score >= 0.22).sort((a, b) => b.score - a.score).slice(0, 3)
    if (!matches.length) continue
    const votes = new Map<string, number>()
    for (const hit of matches) {
      const folderId = hit.note.folderId
      if (folderId && folderNames.has(folderId)) votes.set(folderId, 1 + (votes.get(folderId) ?? 0))
    }
    const best = [...votes].find(([, n]) => n >= 2)?.[0]
    suggestions.push({
      id: note.id, title: note.title,
      folder: best && !note.folderId ? folderNames.get(best) ?? null : null,
      related: matches.map(({ note, score }) => ({ id: note.id, title: note.title, score }))
    })
  }
  return { total: visible.length, duplicates: [...byHash.values()].filter((g) => g.length > 1), suggestions }
}
