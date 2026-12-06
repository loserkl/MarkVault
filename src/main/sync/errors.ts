import type { SyncErrorKind } from '../../shared/types'

export interface ClassifiedSyncError {
  kind: SyncErrorKind
  retryable: boolean
  userMessage: string
  rawMessage: string
}

export class SyncIntegrityError extends Error {
  public readonly kind: SyncErrorKind = 'integrity'
  constructor(message: string) {
    super(message)
    this.name = 'SyncIntegrityError'
  }
}

/**
 * Exponential backoff delays in milliseconds:
 * 30s -> 1m -> 2m -> 5m -> 10m -> 30m (cap)
 */
export const BACKOFF_DELAYS_MS = [
  30_000,
  60_000,
  120_000,
  300_000,
  600_000,
  1_800_000
] as const

export function computeBackoffDelayMs(attempt: number, withJitter = true): number {
  const idx = Math.max(0, Math.min(attempt - 1, BACKOFF_DELAYS_MS.length - 1))
  const base = BACKOFF_DELAYS_MS[idx]
  if (!withJitter) return base
  // +-20% jitter
  const factor = 0.8 + Math.random() * 0.4
  return Math.round(base * factor)
}

export function sanitizeSecretText(raw: string, token?: string): string {
  let safe = raw.replace(/Authorization:\s*Basic\s+[A-Za-z0-9+/=]+/gi, 'Authorization: Basic ***')
  safe = safe.replace(/(https?:\/\/[^:\s/]+:)([^@\s/]+)(@)/gi, '$1***$3')
  if (token && token.length > 0) {
    safe = safe.split(token).join('***')
  }
  return safe
}

export function classifySyncError(
  err: unknown,
  opts?: { isOnline?: boolean; token?: string }
): ClassifiedSyncError {
  const rawInput =
    err && typeof err === 'object' && 'stderr' in err && typeof (err as { stderr: unknown }).stderr === 'string'
      ? (err as { stderr: string }).stderr.trim() || (err instanceof Error ? err.message : String(err))
      : err instanceof Error
        ? err.message
        : String(err)

  const safeRaw = sanitizeSecretText(rawInput, opts?.token)
  const firstLine = safeRaw.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim() || safeRaw

  if (err instanceof SyncIntegrityError || /integrity_check|完整性校验|corrupt/i.test(safeRaw)) {
    return {
      kind: 'integrity',
      retryable: false,
      userMessage: '同步数据校验失败，本地笔记未受影响。请导出诊断信息',
      rawMessage: safeRaw
    }
  }

  if (
    opts?.isOnline === false ||
    /could not resolve host|network is unreachable|failed to connect|name or service not known|nodename nor servname|getaddrinfo|enotfound|enetunreach/i.test(
      safeRaw
    )
  ) {
    return {
      kind: 'offline',
      retryable: true,
      userMessage: '离线，联网后自动同步',
      rawMessage: safeRaw
    }
  }

  if (
    /authentication failed|could not read username|http (basic: )?access denied|returned error: 401|returned error: 403|permission denied \(publickey\)|invalid username or password|incorrect username or password|remote:.*401|remote:.*403/i.test(
      safeRaw
    )
  ) {
    return {
      kind: 'auth',
      retryable: false,
      userMessage: '令牌无效或已过期，请在设置中更新',
      rawMessage: safeRaw
    }
  }

  if (
    /repository not found|does not appear to be a git repository|not found.*404|returned error: 404/i.test(
      safeRaw
    )
  ) {
    return {
      kind: 'not_found',
      retryable: false,
      userMessage: '找不到远程仓库，请检查地址',
      rawMessage: safeRaw
    }
  }

  if (/non-fast-forward|fetch first|\[rejected\]|failed to push some refs/i.test(safeRaw)) {
    return {
      kind: 'rejected',
      retryable: true,
      userMessage: '远端有新提交，正在重新合并',
      rawMessage: safeRaw
    }
  }

  if (/index\.lock|unable to create .*\.lock|another git process seems to be running/i.test(safeRaw)) {
    return {
      kind: 'lock',
      retryable: true,
      userMessage: '检测到残留锁文件，正在自动清理重试',
      rawMessage: safeRaw
    }
  }

  if (/enospc|no space left on device|disk full/i.test(safeRaw)) {
    return {
      kind: 'disk',
      retryable: false,
      userMessage: '磁盘空间不足，请清理空间后重试',
      rawMessage: safeRaw
    }
  }

  if (
    /timed out|timeout|connection reset|early eof|rpc failed|http 5\d\d|returned error: 5\d\d|ssl|tls|gnutls|openssl|econnreset|etimedout|hangup/i.test(
      safeRaw
    )
  ) {
    return {
      kind: 'network',
      retryable: true,
      userMessage: '网络不稳定，稍后自动重试',
      rawMessage: safeRaw
    }
  }

  return {
    kind: 'unknown',
    retryable: true,
    userMessage: `同步失败：${firstLine.slice(0, 120)}`,
    rawMessage: safeRaw
  }
}
