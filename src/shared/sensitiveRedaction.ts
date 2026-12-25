/**
 * Shared sensitive-data redaction & local risk scanner for MarkVault.
 * Zero network calls, zero native dependencies — safe in main, preload, and renderer.
 */

export interface RedactionBreakdownItem {
  label: string
  count: number
}

export interface RedactionResult {
  text: string
  redactedCount: number
  breakdown: RedactionBreakdownItem[]
}

export interface SensitiveRiskFinding {
  totalCount: number
  labels: string[]
  /** Already-redacted preview snippet (never exposes raw secrets). */
  preview: string
}

/** Matches fenced ```secret ... ``` blocks inside regular Markdown notes. */
export const SECRET_FENCE_REGEX = /```secret[^\n]*\r?\n[\s\S]*?```/gi
/** Matches inline {{secret:...}} spans inside regular Markdown notes. */
export const INLINE_SECRET_REGEX = /\{\{secret:([\s\S]*?)\}\}/gi

export function hasInlineSecretMarkers(text: string): boolean {
  if (!text) return false
  SECRET_FENCE_REGEX.lastIndex = 0
  INLINE_SECRET_REGEX.lastIndex = 0
  return SECRET_FENCE_REGEX.test(text) || INLINE_SECRET_REGEX.test(text)
}

/**
 * Forces removal of user-marked secret blocks (`{{secret:...}}` and ```secret ... ```)
 * unconditionally — even when general auto-redaction is disabled or using a local model.
 */
export function redactForcedSecrets(text: string): { text: string; redactedCount: number } {
  if (!text) return { text, redactedCount: 0 }
  let redactedCount = 0
  const afterFence = text.replace(SECRET_FENCE_REGEX, () => {
    redactedCount++
    return '[已脱敏:私密块]'
  })
  const afterInline = afterFence.replace(INLINE_SECRET_REGEX, () => {
    redactedCount++
    return '[已脱敏:私密字段]'
  })
  return { text: afterInline, redactedCount }
}

/** Validates 16–19 digit payment card candidates with Luhn checksum to avoid false positives on order IDs. */
export function isValidLuhnCard(raw: string): boolean {
  const digits = raw.replace(/[\s-]+/g, '')
  if (!/^\d{16,19}$/.test(digits)) return false
  let sum = 0
  let doubleNext = false
  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = digits.charCodeAt(i) - 48
    if (doubleNext) {
      digit *= 2
      if (digit > 9) digit -= 9
    }
    sum += digit
    doubleNext = !doubleNext
  }
  return sum % 10 === 0
}

interface RedactionRule {
  label: string
  pattern: RegExp
  replace: (...args: string[]) => string | null
}

const ALREADY_MASKED_PREFIX = '[已脱敏:'

const SENSITIVE_REDACTION_RULES: readonly RedactionRule[] = [
  {
    label: '私密块',
    pattern: /```secret[^\n]*\r?\n[\s\S]*?```/gi,
    replace: () => '[已脱敏:私密块]'
  },
  {
    label: '私密字段',
    pattern: /\{\{secret:[\s\S]*?\}\}/gi,
    replace: () => '[已脱敏:私密字段]'
  },
  {
    label: '私钥',
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replace: () => '[已脱敏:私钥]'
  },
  {
    label: 'API密钥',
    pattern:
      /\b(?:sk-[a-zA-Z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|ghp_[0-9A-Za-z]{20,}|gho_[0-9A-Za-z]{20,}|glpat-[0-9A-Za-z_-]{16,}|xox[baprs]-[0-9A-Za-z-]{12,}|AKIA[0-9A-Z]{16}|LTAI[0-9A-Za-z]{16,})\b/g,
    replace: () => '[已脱敏:API密钥]'
  },
  {
    label: '令牌',
    pattern: /\bBearer\s+[A-Za-z0-9._-]{20,}\b/gi,
    replace: () => 'Bearer [已脱敏:令牌]'
  },
  {
    label: '连接口令',
    pattern:
      /\b((?:mysql|mariadb|postgres|postgresql|mongodb(?:\+srv)?|rediss?|amqps?|https?|ftps?):\/\/[^/\s:@]*:)([^@\s/]+)@/gi,
    replace: (_m, prefix, secret) =>
      secret.startsWith(ALREADY_MASKED_PREFIX) ? null : `${prefix}[已脱敏:口令]@`
  },
  {
    label: '口令',
    pattern:
      /((?:password|passwd|pwd|secret|token|access_?key|secret_?key|api_?key|登录密码|支付密码|管理员密码|连接密码|数据库密码|服务器密码|密码|口令|密钥|秘钥|私钥|令牌|鉴权码)\s*[:：=]\s*["']?)([^\s"',;}\n]{4,})(["']?)/gi,
    replace: (_m, prefix, value, suffix) => {
      if (value.startsWith(ALREADY_MASKED_PREFIX)) return null
      // Preserve existing 6-char threshold for bare English keys unless explicitly Chinese or >=4 chars
      if (value.length < 6 && /^[A-Za-z_]+$/.test(prefix.replace(/[\s:=："']+$/g, ''))) {
        return null
      }
      return `${prefix}[已脱敏:口令]${suffix}`
    }
  },
  {
    label: '证件号',
    pattern:
      /(?<![0-9A-Za-z])[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?![0-9A-Za-z])/g,
    replace: () => '[已脱敏:证件号]'
  },
  {
    label: '银行卡',
    pattern: /(?<![0-9A-Za-z])\d{4}(?:[\s-]?\d{4}){3}(?:[\s-]?\d{1,3})?(?![0-9A-Za-z])/g,
    replace: (match) => (isValidLuhnCard(match) ? '[已脱敏:银行卡]' : null)
  }
]

/**
 * Redacts common secrets (inline secret markers, private keys, API keys, bearer tokens,
 * connection URI passwords, English & Chinese password fields, CN IDs, Luhn-valid bank cards).
 */
export function redactSensitiveForAiDetailed(text: string): RedactionResult {
  if (!text) return { text, redactedCount: 0, breakdown: [] }
  let out = text
  let redactedCount = 0
  const counts = new Map<string, number>()

  for (const rule of SENSITIVE_REDACTION_RULES) {
    out = out.replace(rule.pattern, (...args) => {
      const replacement = rule.replace(...(args as string[]))
      if (replacement === null) return args[0] as string
      redactedCount++
      counts.set(rule.label, (counts.get(rule.label) ?? 0) + 1)
      return replacement
    })
  }

  const breakdown = Array.from(counts.entries()).map(([label, count]) => ({ label, count }))
  return { text: out, redactedCount, breakdown }
}

/** Backward-compatible helper used across AI gateway, indexing, plugins, and history checks. */
export function redactSensitiveForAi(text: string): { text: string; redactedCount: number } {
  const { text: redacted, redactedCount } = redactSensitiveForAiDetailed(text)
  return { text: redacted, redactedCount }
}

/**
 * Pure local risk check for ordinary notes that appear to store plaintext credentials.
 * Returns only already-redacted preview text so callers never leak secrets into logs or UI.
 */
export function scanTextForSensitiveRisks(text: string): SensitiveRiskFinding | null {
  if (!text || !text.trim()) return null
  const result = redactSensitiveForAiDetailed(text)
  if (result.redactedCount === 0) return null
  const snippetLine =
    result.text
      .split(/\r?\n/)
      .find((line) => line.includes(ALREADY_MASKED_PREFIX))
      ?.trim() ?? ''
  return {
    totalCount: result.redactedCount,
    labels: result.breakdown.map((item) => item.label),
    preview: snippetLine.slice(0, 120)
  }
}
