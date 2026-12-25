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

export {
  hasInlineSecretMarkers,
  redactForcedSecrets,
  redactSensitiveForAi,
  redactSensitiveForAiDetailed,
  scanTextForSensitiveRisks
} from '../sensitiveRedaction'
