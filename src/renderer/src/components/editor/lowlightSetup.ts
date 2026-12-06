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
  js: javascript,
  jsx: javascript,
  typescript,
  ts: typescript,
  tsx: typescript,
  python,
  py: python,
  java,
  go,
  golang: go,
  rust,
  rs: rust,
  c,
  cpp,
  'c++': cpp,
  csharp,
  cs: csharp,
  sql,
  mysql: sql,
  postgresql: sql,
  postgres: sql,
  bash,
  sh: bash,
  zsh: bash,
  shell,
  json,
  yaml,
  yml: yaml,
  xml,
  html: xml,
  vue: xml,
  css,
  scss,
  markdown,
  md: markdown,
  diff,
  dockerfile,
  docker: dockerfile,
  nginx,
  kotlin,
  swift,
  php,
  ruby,
  ini,
  toml: ini,
  http,
  graphql,
  plaintext,
  text: plaintext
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

/**
 * Lightweight heuristic to auto-tag obvious pasted languages (JSON / SQL / HTML / YAML / Bash)
 * when a code block is in 'auto' mode so both highlighting and formatting pick the best engine.
 */
export function detectCodeLanguage(code: string): string {
  const s = code.trim()
  if (!s) return 'auto'
  if ((s.startsWith('{') && s.endsWith('}')) || (s.startsWith('[') && s.endsWith(']'))) {
    try {
      JSON.parse(s)
      return 'json'
    } catch {
      // fall through
    }
  }
  if (/^\s*(SELECT|INSERT\s+INTO|UPDATE\s+\S+\s+SET|DELETE\s+FROM|CREATE\s+TABLE|ALTER\s+TABLE|DROP\s+TABLE|WITH\s+\S+\s+AS)\b/i.test(s)) {
    return 'sql'
  }
  if (/^\s*<!DOCTYPE\s+html|<html\b|<div\b|<section\b|<\?xml/i.test(s)) {
    return 'html'
  }
  if (/^\s*#!\/bin\/(ba)?sh|^\s*(export|chmod|curl|docker|kubectl|git|npm|brew)\s+/m.test(s)) {
    return 'bash'
  }
  if (/\b(public\s+class|private\s+final|@Override|System\.out\.println|package\s+[a-z0-9_.]+;)\b/.test(s)) {
    return 'java'
  }
  if (/\b(interface\s+\w+|type\s+\w+\s*=|:\s*(string|number|boolean|void|Promise<))\b/.test(s)) {
    return 'ts'
  }
  if (/\b(def\s+\w+\s*\(|import\s+\w+|from\s+\w+\s+import|elif\s+)/.test(s)) {
    return 'python'
  }
  try {
    const auto = lowlight.highlightAuto(s)
    const detected = (auto.data as { language?: string } | undefined)?.language
    if (detected) return normalizeCodeLanguage(detected)
  } catch {
    // ignore
  }
  return 'auto'
}
