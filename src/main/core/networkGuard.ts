import type {
  NetworkAuditEntry,
  NetworkAuditSnapshot,
  NetworkRequestOutcome,
  NetworkRequestSource
} from '../../shared/networkAuditTypes'

const MAX_AUDIT_ENTRIES = 250

export class OfflineModeBlockedError extends Error {
  public readonly code = 'MARKVAULT_STRICT_OFFLINE_BLOCKED'
  public readonly source: NetworkRequestSource
  public readonly host: string

  constructor(source: NetworkRequestSource, host: string) {
    super(`当前已开启「严格离线模式」，已拦截访问 ${host}（可在 设置 → 关于与隐私 中关闭）`)
    this.name = 'OfflineModeBlockedError'
    this.source = source
    this.host = host
  }
}

export function isRemoteGitUrl(raw: string): boolean {
  const value = raw.trim()
  if (!value) return false
  if (/^(?:https?|ssh|git):\/\//i.test(value)) return true
  // SCP-like SSH remote, e.g. git@gitee.com:owner/repo.git (excludes Windows drive paths like C:\foo)
  return /^[^/\\\s@:]+@[^/\\\s:]+:.+/.test(value)
}

export function isLoopbackHost(host: string): boolean {
  const clean = host.trim().toLowerCase().replace(/^\[|\]$/g, '')
  const bare = clean.includes(':') && !clean.includes('::') ? clean.split(':')[0] : clean
  return bare === 'localhost' || bare === '127.0.0.1' || bare === '::1'
}

/**
 * Extracts host and query-free path from HTTP(S)/WS(S)/SSH/Git URLs so API keys,
 * access tokens, or basic-auth credentials in URLs are NEVER persisted in audit logs.
 */
export function sanitizeUrlForAudit(rawUrl: string): { host: string; path: string; protocol: string } {
  const trimmed = String(rawUrl || '').trim()
  if (!trimmed) return { host: '(unknown)', path: '/', protocol: '' }

  // SCP-style git@host:owner/repo.git
  const scpMatch = /^[^/\\\s@:]+@([^/\\\s:]+):(.+)$/.exec(trimmed)
  if (scpMatch && !/^[a-zA-Z]+:\/\//.test(trimmed)) {
    const repoPath = scpMatch[2].split(/[?#]/, 1)[0]
    return {
      host: scpMatch[1].toLowerCase(),
      path: repoPath.startsWith('/') ? repoPath : `/${repoPath}`,
      protocol: 'ssh:'
    }
  }

  try {
    const parsed = new URL(trimmed)
    const cleanPath = (parsed.pathname || '/').replace(
      /^(\/open-apis\/bot\/v2\/hook\/)[^/]+/i,
      '$1***'
    )
    return {
      host: (parsed.host || parsed.hostname || '(unknown)').toLowerCase(),
      path: cleanPath,
      protocol: parsed.protocol.toLowerCase()
    }
  } catch {
    return { host: '(invalid-url)', path: '/', protocol: '' }
  }
}

export interface MinimalWebRequestSession {
  webRequest: {
    onBeforeRequest(
      filter: { urls: string[] },
      listener:
        | ((
            details: { url: string; method?: string },
            callback: (response: { cancel?: boolean }) => void
          ) => void)
        | null
    ): void
    onCompleted?(
      filter: { urls: string[] },
      listener: ((details: { url: string; method?: string; statusCode?: number }) => void) | null
    ): void
    onErrorOccurred?(
      filter: { urls: string[] },
      listener: ((details: { url: string; method?: string; error?: string }) => void) | null
    ): void
  }
}

type AuditListener = (snapshot: NetworkAuditSnapshot) => void

/**
 * Central outbound network guard & transparent audit logger.
 * - Enforces Strict Offline Mode across Electron Chromium sessions and all Node.js services.
 * - Keeps a bounded, secret-free audit log of every outbound host & path touched since launch.
 */
export class NetworkGuard {
  private strictOfflineMode = false
  private allowLocalAiOffline = false
  private readonly sessionStartedAt = Date.now()
  private nextId = 1
  private totalAllowed = 0
  private totalBlocked = 0
  private totalErrors = 0
  private entries: NetworkAuditEntry[] = []
  private uniqueHostSet = new Set<string>()
  private addUniqueHost(host: string): void {
    if (this.uniqueHostSet.has(host)) return
    if (this.uniqueHostSet.size >= 500) {
      const oldest = this.uniqueHostSet.values().next().value
      if (oldest !== undefined) this.uniqueHostSet.delete(oldest)
    }
    this.uniqueHostSet.add(host)
  }
  private listeners = new Set<AuditListener>()
  // Reference-counted URLs currently handled by wrapFetch() on net.fetch so defaultSession doesn't double-log
  private managedInFlight = new Map<string, number>()
  private managedOfflineLoopbackInFlight = new Map<string, number>()

  public isStrictOfflineMode(): boolean {
    return this.strictOfflineMode
  }

  public setStrictOfflineMode(enabled: boolean): boolean {
    const next = Boolean(enabled)
    if (this.strictOfflineMode === next) return next
    this.strictOfflineMode = next
    this.emitChange()
    return next
  }

  public onChanged(listener: AuditListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emitChange(): void {
    if (this.listeners.size === 0) return
    const snap = this.getSnapshot()
    for (const listener of this.listeners) {
      try {
        listener(snap)
      } catch {
        // isolate subscriber errors
      }
    }
  }

  public getSnapshot(): NetworkAuditSnapshot {
    return {
      strictOfflineMode: this.strictOfflineMode,
      sessionStartedAt: this.sessionStartedAt,
      totalAllowed: this.totalAllowed,
      totalBlocked: this.totalBlocked,
      totalErrors: this.totalErrors,
      uniqueHosts: Array.from(this.uniqueHostSet),
      entries: [...this.entries]
    }
  }

  public clearLog(): NetworkAuditSnapshot {
    this.entries = []
    this.totalAllowed = 0
    this.totalBlocked = 0
    this.totalErrors = 0
    this.uniqueHostSet.clear()
    const snap = this.getSnapshot()
    this.emitChange()
    return snap
  }

  public record(params: {
    source: NetworkRequestSource
    method: string
    url: string
    outcome: NetworkRequestOutcome
    statusCode?: number
    detail?: string
  }): NetworkAuditEntry {
    const { host, path } = sanitizeUrlForAudit(params.url)
    const entry: NetworkAuditEntry = {
      id: this.nextId++,
      timestamp: Date.now(),
      source: params.source,
      method: (params.method || 'GET').toUpperCase().slice(0, 16),
      host,
      path: path.slice(0, 200),
      outcome: params.outcome,
      statusCode: params.statusCode,
      detail: params.detail ? params.detail.slice(0, 200) : undefined
    }

    if (params.outcome === 'allowed') {
      this.totalAllowed++
      if (host && host !== '(unknown)' && host !== '(invalid-url)') {
        this.addUniqueHost(host)
      }
    } else if (params.outcome === 'blocked-offline') {
      this.totalBlocked++
    } else {
      this.totalErrors++
      if (host && host !== '(unknown)' && host !== '(invalid-url)') {
        this.addUniqueHost(host)
      }
    }

    this.entries.unshift(entry)
    if (this.entries.length > MAX_AUDIT_ENTRIES) {
      this.entries.length = MAX_AUDIT_ENTRIES
    }
    this.emitChange()
    return entry
  }

  public setAllowLocalAiOffline(enabled: boolean): void {
    this.allowLocalAiOffline = Boolean(enabled)
  }

  public isLocalAiOfflineAllowed(): boolean {
    return this.allowLocalAiOffline
  }

  /**
   * Throws OfflineModeBlockedError (and logs a blocked entry) if Strict Offline Mode is active.
   * When `allowLocalAiOffline` is explicitly enabled, ONLY loopback AI requests (127.0.0.1 / localhost / ::1)
   * are exempted so local Ollama works offline without opening LAN or remote egress.
   */
  public assertAllowed(params: {
    source: NetworkRequestSource
    method: string
    url: string
    detail?: string
  }): void {
    if (!this.strictOfflineMode) return
    const { host } = sanitizeUrlForAudit(params.url)
    if (params.source === 'ai' && this.allowLocalAiOffline && isLoopbackHost(host)) {
      return
    }
    this.record({
      source: params.source,
      method: params.method,
      url: params.url,
      outcome: 'blocked-offline',
      detail: params.detail ?? '严格离线模式已拦截'
    })
    throw new OfflineModeBlockedError(params.source, host)
  }

  private trackManagedUrl(url: string, delta: 1 | -1, allowedOfflineLoopback = false): void {
    const prev = this.managedInFlight.get(url) ?? 0
    const next = prev + delta
    if (next <= 0) this.managedInFlight.delete(url)
    else this.managedInFlight.set(url, next)
    if (allowedOfflineLoopback) {
      const prevAllow = this.managedOfflineLoopbackInFlight.get(url) ?? 0
      const nextAllow = prevAllow + delta
      if (nextAllow <= 0) this.managedOfflineLoopbackInFlight.delete(url)
      else this.managedOfflineLoopbackInFlight.set(url, nextAllow)
    }
  }

  public isManagedUrlInFlight(url: string): boolean {
    return (this.managedInFlight.get(url) ?? 0) > 0
  }

  public isManagedAllowedLoopbackInFlight(url: string): boolean {
    return (this.managedOfflineLoopbackInFlight.get(url) ?? 0) > 0
  }

  /**
   * Wraps any fetch-compatible function (`globalThis.fetch` or Electron `net.fetch`)
   * with strict offline enforcement and transparent audit logging.
   */
  public wrapFetch(
    source: NetworkRequestSource,
    fetchImpl: (input: string | URL, init?: RequestInit) => Promise<Response>
  ): (input: string | URL, init?: RequestInit) => Promise<Response> {
    return async (input: string | URL, init?: RequestInit): Promise<Response> => {
      const urlStr = typeof input === 'string' ? input : input.toString()
      const method = (init?.method || 'GET').toUpperCase()
      this.assertAllowed({ source, method, url: urlStr })
      const { host } = sanitizeUrlForAudit(urlStr)
      const allowedOfflineLoopback =
        source === 'ai' && this.allowLocalAiOffline && isLoopbackHost(host)
      this.trackManagedUrl(urlStr, 1, allowedOfflineLoopback)
      try {
        const response = await fetchImpl(input, init)
        this.record({
          source,
          method,
          url: urlStr,
          outcome: 'allowed',
          statusCode: response.status
        })
        return response
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err)
        this.record({
          source,
          method,
          url: urlStr,
          outcome: 'error',
          detail
        })
        throw err
      } finally {
        this.trackManagedUrl(urlStr, -1, allowedOfflineLoopback)
      }
    }
  }

  /**
   * Hooks an Electron Session's webRequest pipeline so EVERY HTTP(S)/WS(S) request
   * made by Chromium renderers or embedded WebToolViews is audited and blocked in offline mode.
   */
  public installSessionGuard(
    targetSession: MinimalWebRequestSession,
    source: NetworkRequestSource,
    options?: { skipLoopback?: boolean }
  ): void {
    const filter = { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }
    const skipLoopback = options?.skipLoopback ?? false

    targetSession.webRequest.onBeforeRequest(filter, (details, callback) => {
      const { host } = sanitizeUrlForAudit(details.url)
      if (skipLoopback && isLoopbackHost(host)) {
        callback({ cancel: false })
        return
      }
      if (this.strictOfflineMode) {
        if (this.allowLocalAiOffline && isLoopbackHost(host) && this.isManagedAllowedLoopbackInFlight(details.url)) {
          callback({ cancel: false })
          return
        }
        if (!this.isManagedUrlInFlight(details.url)) {
          this.record({
            source,
            method: details.method || 'GET',
            url: details.url,
            outcome: 'blocked-offline',
            detail: '严格离线模式已拦截'
          })
        }
        callback({ cancel: true })
        return
      }
      callback({ cancel: false })
    })

    targetSession.webRequest.onCompleted?.(filter, (details) => {
      const { host } = sanitizeUrlForAudit(details.url)
      if (skipLoopback && isLoopbackHost(host)) return
      if (this.isManagedUrlInFlight(details.url)) return
      this.record({
        source,
        method: details.method || 'GET',
        url: details.url,
        outcome: 'allowed',
        statusCode: details.statusCode
      })
    })

    targetSession.webRequest.onErrorOccurred?.(filter, (details) => {
      if (details.error === 'net::ERR_BLOCKED_BY_CLIENT' || details.error === 'net::ERR_ABORTED') {
        return
      }
      const { host } = sanitizeUrlForAudit(details.url)
      if (skipLoopback && isLoopbackHost(host)) return
      if (this.isManagedUrlInFlight(details.url)) return
      this.record({
        source,
        method: details.method || 'GET',
        url: details.url,
        outcome: 'error',
        detail: details.error || '网络请求失败'
      })
    })
  }
}

export const networkGuard = new NetworkGuard()
