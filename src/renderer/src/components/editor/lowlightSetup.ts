import { createLowlight } from 'lowlight'
import javascript from 'highlight.js/lib/languages/javascript'
import typescript from 'highlight.js/lib/languages/typescript'
import python from 'highlight.js/lib/languages/python'
import java from 'highlight.js/lib/languages/java'
import go from 'highlight.js/lib/languages/go'
import rust from 'highlight.js/lib/languages/rust'
import c from 'highlight.js/lib/languages/c'
import cpp from 'highlight.js/lib/languages/cpp'
import csharp from 'highlight.js/lib/languages/csharp'
import sql from 'highlight.js/lib/languages/sql'
import bash from 'highlight.js/lib/languages/bash'
import shell from 'highlight.js/lib/languages/shell'
import json from 'highlight.js/lib/languages/json'
import yaml from 'highlight.js/lib/languages/yaml'
import xml from 'highlight.js/lib/languages/xml'
import css from 'highlight.js/lib/languages/css'
import scss from 'highlight.js/lib/languages/scss'
import markdown from 'highlight.js/lib/languages/markdown'
import diff from 'highlight.js/lib/languages/diff'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import nginx from 'highlight.js/lib/languages/nginx'
import kotlin from 'highlight.js/lib/languages/kotlin'
import swift from 'highlight.js/lib/languages/swift'
import php from 'highlight.js/lib/languages/php'
import ruby from 'highlight.js/lib/languages/ruby'
import ini from 'highlight.js/lib/languages/ini'
import http from 'highlight.js/lib/languages/http'
import graphql from 'highlight.js/lib/languages/graphql'
import plaintext from 'highlight.js/lib/languages/plaintext'

export interface CodeLanguageMeta {
  value: string
  label: string
  hint?: string
  dotClass: string
}

export const CODE_LANGUAGES: CodeLanguageMeta[] = [
  { value: 'auto', label: '自动识别', hint: 'Auto', dotClass: 'bg-accent' },
  { value: 'sql', label: 'SQL', hint: 'MySQL / PG', dotClass: 'bg-amber-500' },
  { value: 'ts', label: 'TypeScript', hint: 'ts / tsx', dotClass: 'bg-blue-500' },
  { value: 'js', label: 'JavaScript', hint: 'js / jsx', dotClass: 'bg-yellow-400' },
  { value: 'java', label: 'Java', dotClass: 'bg-orange-500' },
  { value: 'json', label: 'JSON', dotClass: 'bg-emerald-500' },
  { value: 'python', label: 'Python', hint: 'py', dotClass: 'bg-sky-500' },
  { value: 'go', label: 'Go', dotClass: 'bg-cyan-500' },
  { value: 'rust', label: 'Rust', hint: 'rs', dotClass: 'bg-orange-600' },
  { value: 'bash', label: 'Bash / Shell', hint: 'sh / zsh', dotClass: 'bg-green-500' },
  { value: 'yaml', label: 'YAML', hint: 'yml', dotClass: 'bg-pink-500' },
  { value: 'html', label: 'HTML / XML', dotClass: 'bg-rose-500' },
  { value: 'css', label: 'CSS / SCSS', dotClass: 'bg-indigo-500' },
  { value: 'cpp', label: 'C / C++', dotClass: 'bg-purple-500' },
  { value: 'csharp', label: 'C#', dotClass: 'bg-violet-500' },
  { value: 'swift', label: 'Swift', dotClass: 'bg-orange-400' },
  { value: 'kotlin', label: 'Kotlin', dotClass: 'bg-fuchsia-500' },
  { value: 'php', label: 'PHP', dotClass: 'bg-indigo-400' },
  { value: 'ruby', label: 'Ruby', dotClass: 'bg-red-500' },
  { value: 'dockerfile', label: 'Dockerfile', dotClass: 'bg-sky-400' },
  { value: 'nginx', label: 'Nginx', dotClass: 'bg-emerald-600' },
  { value: 'graphql', label: 'GraphQL', dotClass: 'bg-pink-400' },
  { value: 'http', label: 'HTTP', dotClass: 'bg-teal-500' },
  { value: 'diff', label: 'Diff', dotClass: 'bg-slate-400' },
  { value: 'markdown', label: 'Markdown', hint: 'md', dotClass: 'bg-slate-500' },
  { value: 'text', label: '纯文本', hint: 'Plain', dotClass: 'bg-tertiary' }
]

export const lowlight = createLowlight({
  javascript,
  typescript,
  python,
  java,
  go,
  rust,
  c,
  cpp,
  csharp,
  sql,
  bash,
  shell,
  json,
  yaml,
  xml,
  css,
  scss,
  markdown,
  diff,
  dockerfile,
  nginx,
  kotlin,
  swift,
  php,
  ruby,
  ini,
  http,
  graphql,
  plaintext
})

// Register aliases without duplicating language entries so highlightAuto only scans 29 grammars instead of 50.
lowlight.registerAlias({
  javascript: ['js', 'jsx'],
  typescript: ['ts', 'tsx'],
  python: ['py'],
  go: ['golang'],
  rust: ['rs'],
  cpp: ['c++'],
  csharp: ['cs'],
  sql: ['mysql', 'postgresql', 'postgres'],
  bash: ['sh', 'zsh'],
  yaml: ['yml'],
  xml: ['html', 'vue'],
  markdown: ['md'],
  dockerfile: ['docker'],
  ini: ['toml'],
  plaintext: ['text']
})

export function normalizeCodeLanguage(raw: string | null | undefined): string {
  const s = (raw || '').trim().toLowerCase()
  if (!s) return 'auto'
  if (s === 'typescript' || s === 'tsx') return 'ts'
  if (s === 'javascript' || s === 'jsx') return 'js'
  if (s === 'py') return 'python'
  if (s === 'sh' || s === 'zsh' || s === 'shell') return 'bash'
  if (s === 'yml') return 'yaml'
  if (s === 'xml' || s === 'vue') return 'html'
  if (s === 'scss') return 'css'
  if (s === 'mysql' || s === 'postgresql' || s === 'postgres') return 'sql'
  if (s === 'c' || s === 'c++') return 'cpp'
  if (s === 'cs') return 'csharp'
  if (s === 'rs') return 'rust'
  if (s === 'golang') return 'go'
  if (s === 'md') return 'markdown'
  if (s === 'docker') return 'dockerfile'
  if (s === 'plaintext') return 'text'
  return s
}

const detectCache = new Map<string, string>()
const MAX_DETECT_CACHE = 180
const MAX_DETECT_SAMPLE_LEN = 1500
const MAX_JSON_PARSE_LEN = 20_000

export function clearCodeDetectCache(): void {
  detectCache.clear()
}

/**
 * Fast O(1) heuristic-only language detector (safe on synchronous typing hot paths — NEVER runs 29-grammar highlightAuto).
 */
export function detectCodeLanguageFast(code: string): string {
  const s = code.trim()
  if (!s) return 'auto'

  const sample = s.length > MAX_DETECT_SAMPLE_LEN ? s.slice(0, MAX_DETECT_SAMPLE_LEN) : s
  const cached = detectCache.get(sample)
  if (cached !== undefined) {
    detectCache.delete(sample)
    detectCache.set(sample, cached)
    return cached
  }

  if (
    s.length <= MAX_JSON_PARSE_LEN &&
    ((s.startsWith('{') && s.endsWith('}')) || (s.startsWith('[') && s.endsWith(']')))
  ) {
    try {
      JSON.parse(s)
      return 'json'
    } catch {
      // fall through
    }
  }

  if (/^\s*(SELECT|INSERT\s+INTO|UPDATE\s+\S+\s+SET|DELETE\s+FROM|CREATE\s+TABLE|ALTER\s+TABLE|DROP\s+TABLE|WITH\s+\S+\s+AS)\b/i.test(sample)) {
    return 'sql'
  }
  if (/^\s*<!DOCTYPE\s+html|<html\b|<div\b|<section\b|<\?xml/i.test(sample)) {
    return 'html'
  }
  if (/^\s*#!\/bin\/(ba)?sh|^\s*(export|chmod|curl|docker|kubectl|git|npm|brew)\s+/m.test(sample)) {
    return 'bash'
  }
  if (/\b(public\s+class|private\s+final|@Override|System\.out\.println|package\s+[a-z0-9_.]+;)\b/.test(sample)) {
    return 'java'
  }
  if (/\b(interface\s+\w+|type\s+\w+\s*=|:\s*(string|number|boolean|void|Promise<))\b/.test(sample)) {
    return 'ts'
  }
  if (/\b(def\s+\w+\s*\(|import\s+\w+|from\s+\w+\s+import|elif\s+)/.test(sample)) {
    return 'python'
  }
  return 'auto'
}

/**
 * Lightweight heuristic + capped cached fallback to auto-tag pasted languages
 * (JSON / SQL / HTML / YAML / Bash / Java / TS / Python) in 'auto' mode without
 * ever scanning megabytes of text across all grammars on every keystroke.
 */
export function detectCodeLanguage(code: string): string {
  const s = code.trim()
  if (!s) return 'auto'

  const sample = s.length > MAX_DETECT_SAMPLE_LEN ? s.slice(0, MAX_DETECT_SAMPLE_LEN) : s
  const cached = detectCache.get(sample)
  if (cached !== undefined) {
    detectCache.delete(sample)
    detectCache.set(sample, cached)
    return cached
  }

  let detected = detectCodeLanguageFast(s)
  if (detected === 'auto') {
    try {
      const auto = lowlight.highlightAuto(sample)
      const lang = (auto.data as { language?: string } | undefined)?.language
      if (lang) detected = normalizeCodeLanguage(lang)
    } catch {
      // ignore
    }
  }

  if (detectCache.size >= MAX_DETECT_CACHE) {
    const oldest = detectCache.keys().next().value
    if (oldest !== undefined) detectCache.delete(oldest)
  }
  detectCache.set(sample, detected)
  return detected
}
