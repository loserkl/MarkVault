/**
 * Structured Secret Document codec (`note_kind = 'secret'`).
 * Stored inside `notes.content_md` using a versioned JSON envelope so revisions,
 * conflict copies, undo, and Git sync reuse MarkVault's existing note pipeline.
 */

export const SECRET_DOC_MARKER = '<!-- markvault:secret-doc:v1 -->'
export const SECRET_DOC_VERSION = 1

export interface SecretCustomField {
  id: string
  label: string
  value: string
  secret: boolean
}

export interface SecretEntry {
  id: string
  title: string
  url: string
  username: string
  password: string
  totp: string
  notes: string
  customFields: SecretCustomField[]
  updatedAt: number
}

export interface SecretDocument {
  version: number
  encrypted: false
  entries: SecretEntry[]
}

export interface ParsedSecretDocument extends SecretDocument {
  /** True when the note body was migrated from ordinary Markdown plaintext. */
  migratedFromPlaintext?: boolean
}

function makeId(): string {
  const bytes = new Uint8Array(6)
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes)
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  }
  return Math.random().toString(36).slice(2, 12)
}

export function createSecretEntry(partial?: Partial<SecretEntry>): SecretEntry {
  return {
    id: partial?.id?.trim() || makeId(),
    title: partial?.title ?? '',
    url: partial?.url ?? '',
    username: partial?.username ?? '',
    password: partial?.password ?? '',
    totp: partial?.totp ?? '',
    notes: partial?.notes ?? '',
    customFields: Array.isArray(partial?.customFields)
      ? partial.customFields.map((f) => ({
          id: f.id?.trim() || makeId(),
          label: typeof f.label === 'string' ? f.label : '',
          value: typeof f.value === 'string' ? f.value : '',
          secret: f.secret !== false
        }))
      : [],
    updatedAt: typeof partial?.updatedAt === 'number' && Number.isFinite(partial.updatedAt) ? partial.updatedAt : Date.now()
  }
}

export function createEmptySecretDocument(initialTitle = ''): SecretDocument {
  return {
    version: SECRET_DOC_VERSION,
    encrypted: false,
    entries: [createSecretEntry({ title: initialTitle })]
  }
}

export function isSerializedSecretDocument(contentMd: string): boolean {
  return typeof contentMd === 'string' && contentMd.trimStart().startsWith(SECRET_DOC_MARKER)
}

function normalizeEntry(raw: unknown): SecretEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  return createSecretEntry({
    id: typeof r.id === 'string' ? r.id : undefined,
    title: typeof r.title === 'string' ? r.title : '',
    url: typeof r.url === 'string' ? r.url : '',
    username: typeof r.username === 'string' ? r.username : '',
    password: typeof r.password === 'string' ? r.password : '',
    totp: typeof r.totp === 'string' ? r.totp : '',
    notes: typeof r.notes === 'string' ? r.notes : '',
    customFields: Array.isArray(r.customFields)
      ? r.customFields
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map((f) => ({
            id: typeof f.id === 'string' ? f.id : makeId(),
            label: typeof f.label === 'string' ? f.label : '',
            value: typeof f.value === 'string' ? f.value : '',
            secret: f.secret !== false
          }))
      : [],
    updatedAt: typeof r.updatedAt === 'number' ? r.updatedAt : Date.now()
  })
}

/**
 * Parses a secret document envelope from `content_md`.
 * If converting an ordinary Markdown note to `secret`, preserves its entire original text
 * inside the first entry's `notes` field so zero characters are ever lost.
 */
export function parseSecretDocument(contentMd: string): ParsedSecretDocument {
  const raw = typeof contentMd === 'string' ? contentMd : ''
  const trimmed = raw.trim()
  if (!trimmed) {
    return createEmptySecretDocument()
  }
  if (trimmed.startsWith(SECRET_DOC_MARKER)) {
    // Support variable-length backtick fences (e.g. ````json ... ````) and greedy closing-fence match
    // so triple backticks inside any field (e.g. code snippets in notes) never truncate JSON parsing.
    const greedyMatch =
      raw.match(/<!--\s*markvault:secret-doc:v1\s*-->\s*(`{3,})json\s*([\s\S]*)\r?\n\1\s*$/i) ??
      raw.match(/<!--\s*markvault:secret-doc:v1\s*-->\s*```json\s*([\s\S]*?)```/i)
    const jsonPayload = greedyMatch?.[2] ?? greedyMatch?.[1]
    if (jsonPayload) {
      try {
        const parsed = JSON.parse(jsonPayload) as { version?: unknown; entries?: unknown }
        const entries = Array.isArray(parsed.entries)
          ? parsed.entries.map(normalizeEntry).filter((item): item is SecretEntry => item !== null)
          : []
        return {
          version: SECRET_DOC_VERSION,
          encrypted: false,
          entries: entries.length > 0 ? entries : [createSecretEntry()]
        }
      } catch {
        // Fall through to preserve raw content safely without data loss
      }
    }
  }
  return {
    version: SECRET_DOC_VERSION,
    encrypted: false,
    entries: [
      createSecretEntry({
        title: '迁移的原始内容',
        notes: raw
      })
    ],
    migratedFromPlaintext: true
  }
}

export function serializeSecretDocument(doc: SecretDocument): string {
  const safeDoc: SecretDocument = {
    version: SECRET_DOC_VERSION,
    encrypted: false,
    entries: doc.entries.map((e) => createSecretEntry(e))
  }
  const json = JSON.stringify(safeDoc, null, 2)
  const backtickRuns = json.match(/`{3,}/g)
  const maxRun = backtickRuns ? Math.max(...backtickRuns.map((s) => s.length)) : 0
  const fence = '`'.repeat(Math.max(3, maxRun + 1))
  return `${SECRET_DOC_MARKER}\n${fence}json\n${json}\n${fence}\n`
}

/** Safe note-list summary that NEVER leaks usernames, passwords, URLs, or notes. */
export function summarizeSecretDocument(contentMd: string): string {
  if (!isSerializedSecretDocument(contentMd)) {
    return '专用密码文档 · 不会被 AI 识别'
  }
  const parsed = parseSecretDocument(contentMd)
  const filledCount = parsed.entries.filter(
    (e) => e.title.trim() || e.username.trim() || e.password || e.url.trim() || e.notes.trim() || e.customFields.length > 0
  ).length
  if (filledCount === 0) return '专用密码文档 · 不会被 AI 识别'
  return `密码文档 · ${filledCount} 条记录 · 不会被 AI 识别`
}

/** Generates a masked Markdown copy safe for sharing/export (zero real secret values). */
export function buildMaskedSecretMarkdown(title: string, doc: SecretDocument): string {
  const lines: string[] = [`# ${title || '密码文档'}（已脱敏副本）`, '', '> 所有密码、动态口令、私密字段与备注均已脱敏。', '']
  doc.entries.forEach((entry, index) => {
    lines.push(`## ${index + 1}. ${entry.title.trim() || '未命名条目'}`)
    if (entry.url.trim()) lines.push(`- 地址：${entry.url.trim()}`)
    if (entry.username.trim()) lines.push(`- 账号：${entry.username.trim()}`)
    if (entry.password) lines.push('- 密码：••••••••')
    if (entry.totp.trim()) lines.push('- 2FA / 恢复码：••••••••')
    for (const field of entry.customFields) {
      if (!field.label.trim() && !field.value) continue
      lines.push(`- ${field.label.trim() || '自定义字段'}：${field.secret ? '••••••••' : field.value}`)
    }
    if (entry.notes.trim()) lines.push('- 备注：[已脱敏]')
    lines.push('')
  })
  return lines.join('\n')
}

export interface PasswordGeneratorOptions {
  length?: number
  uppercase?: boolean
  lowercase?: boolean
  digits?: boolean
  symbols?: boolean
}

const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
const LOWER = 'abcdefghijkmnopqrstuvwxyz'
const DIGITS = '23456789'
const SYMBOLS = '!@#$%^&*-_=+?'

function secureRandomIndex(max: number): number {
  const buf = new Uint32Array(1)
  globalThis.crypto.getRandomValues(buf)
  return buf[0] % max
}

export function generateStrongPassword(options: PasswordGeneratorOptions = {}): string {
  const length = Math.max(8, Math.min(64, Math.round(options.length ?? 20)))
  const pools: string[] = []
  if (options.uppercase !== false) pools.push(UPPER)
  if (options.lowercase !== false) pools.push(LOWER)
  if (options.digits !== false) pools.push(DIGITS)
  if (options.symbols !== false) pools.push(SYMBOLS)
  if (pools.length === 0) pools.push(UPPER, LOWER, DIGITS)

  const combined = pools.join('')
  const chars: string[] = []
  for (const pool of pools) {
    if (chars.length < length) {
      chars.push(pool[secureRandomIndex(pool.length)])
    }
  }
  while (chars.length < length) {
    chars.push(combined[secureRandomIndex(combined.length)])
  }
  // Fisher-Yates shuffle with CSPRNG
  for (let i = chars.length - 1; i > 0; i--) {
    const j = secureRandomIndex(i + 1)
    const tmp = chars[i]
    chars[i] = chars[j]
    chars[j] = tmp
  }
  return chars.join('')
}

export function evaluatePasswordStrength(password: string): {
  score: 0 | 1 | 2 | 3 | 4
  label: string
} {
  if (!password) return { score: 0, label: '未填写' }
  let classes = 0
  if (/[a-z]/.test(password)) classes++
  if (/[A-Z]/.test(password)) classes++
  if (/\d/.test(password)) classes++
  if (/[^a-zA-Z0-9]/.test(password)) classes++
  if (password.length < 8) return { score: 1, label: '偏弱' }
  if (password.length >= 16 && classes >= 3) return { score: 4, label: '很强' }
  if (password.length >= 12 && classes >= 3) return { score: 3, label: '较强' }
  if (classes >= 2 && password.length >= 10) return { score: 2, label: '一般' }
  return { score: 1, label: '偏弱' }
}
