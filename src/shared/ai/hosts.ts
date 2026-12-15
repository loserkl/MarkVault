import type { AiContentPart } from '../types'

/**
 * Checks whether a hostname is strictly loopback (127.0.0.1 / localhost / ::1).
 * Used for strict-offline local-model exemption (never allows LAN or remote hosts).
 */
export function isLoopbackHostname(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '')
  return h === 'localhost' || h === '127.0.0.1' || h === '::1'
}

/**
 * Unified local / LAN hostname check shared by main and renderer processes.
 * Covers loopback, .local, RFC1918 private ranges, and 169.254.0.0/16 link-local.
 */
export function isLocalOrLanHostname(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '')
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.local')) {
    return true
  }
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true
  if (/^169\.254\.\d{1,3}\.\d{1,3}$/.test(h)) return true
  const m172 = /^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h)
  if (m172) {
    const second = Number(m172[1])
    if (second >= 16 && second <= 31) return true
  }
  return false
}

export function isLocalAiEndpoint(rawUrl: string | undefined): boolean {
  if (!rawUrl?.trim()) return false
  const parsed = URL.parse(rawUrl.trim())
  if (!parsed) return false
  return isLocalOrLanHostname(parsed.hostname)
}

export function isLoopbackAiEndpoint(rawUrl: string | undefined): boolean {
  if (!rawUrl?.trim()) return false
  const parsed = URL.parse(rawUrl.trim())
  if (!parsed) return false
  return isLoopbackHostname(parsed.hostname)
}

export function formatAiEndpointBadge(rawUrl: string | undefined): {
  isLocal: boolean
  label: string
  host: string
} {
  if (!rawUrl?.trim()) return { isLocal: false, label: '未配置模型', host: '' }
  const isLocal = isLocalAiEndpoint(rawUrl)
  const parsed = URL.parse(rawUrl.trim())
  if (parsed) {
    return {
      isLocal,
      host: parsed.host,
      label: isLocal ? `本地模型 (${parsed.host})` : `远程模型 (${parsed.host})`
    }
  }
  return { isLocal, host: '', label: isLocal ? '本地模型' : '远程模型' }
}

export function getAiContentText(content: string | AiContentPart[] | undefined): string {
  if (!content) return ''
  if (typeof content === 'string') return content
  return content
    .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
    .map((p) => p.text)
    .join('\n')
}

interface RedactionRule {
  name: string
  pattern: RegExp
  replace: string
}

const SENSITIVE_REDACTION_RULES: readonly RedactionRule[] = [
  {
    name: 'private-key',
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replace: '[已脱敏:私钥]'
  },
  {
    name: 'api-key',
    pattern: /\b(?:sk-[a-zA-Z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|ghp_[0-9A-Za-z]{20,}|gho_[0-9A-Za-z]{20,}|glpat-[0-9A-Za-z_-]{16,}|xox[baprs]-[0-9A-Za-z-]{12,}|AKIA[0-9A-Z]{16}|LTAI[0-9A-Za-z]{16,})\b/g,
    replace: '[已脱敏:API密钥]'
  },
  {
    name: 'bearer-jwt',
    pattern: /\bBearer\s+[A-Za-z0-9._-]{20,}\b/gi,
    replace: 'Bearer [已脱敏:令牌]'
  },
  {
    name: 'password-kv',
    pattern: /((?:password|passwd|pwd|secret|token|access_key|api_key)\s*[:=]\s*["']?)([^\s"',;}\n]{6,})(["']?)/gi,
    replace: '$1[已脱敏:口令]$3'
  },
  {
    name: 'cn-id-card',
    pattern: /(?<![0-9A-Za-z])[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?![0-9A-Za-z])/g,
    replace: '[已脱敏:证件号]'
  }
]

/**
 * Redacts common secrets (private keys, API keys, bearer tokens, password fields, CN ID numbers)
 * before sending note/plugin text to a remote AI endpoint when redaction is enabled.
 */
export function redactSensitiveForAi(text: string): { text: string; redactedCount: number } {
  if (!text) return { text, redactedCount: 0 }
  let out = text
  let redactedCount = 0
  for (const rule of SENSITIVE_REDACTION_RULES) {
    out = out.replace(rule.pattern, (...args) => {
      redactedCount++
      if (rule.name === 'password-kv') {
        return `${args[1]}[已脱敏:口令]${args[3]}`
      }
      return rule.replace
    })
  }
  return { text: out, redactedCount }
}
