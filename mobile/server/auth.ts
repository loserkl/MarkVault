import crypto from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { MobileConfigStore, verifyPinHash } from './config'

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000 // 30 days
const LOCK_UNLOCK_TTL_MS = 30 * 60 * 1000 // 30 minutes
const COOKIE_NAME = 'mv_mobile_session'

interface LoginAttemptState {
  failures: number
  lockedUntil: number
}

export interface AuthSession {
  sid: string
  kind: 'session' | 'api_token'
  exp: number
}

export class MobileAuthService {
  private readonly configStore: MobileConfigStore
  private readonly attempts = new Map<string, LoginAttemptState>()
  private readonly unlockedSessions = new Map<string, number>()

  constructor(configStore: MobileConfigStore) {
    this.configStore = configStore
  }

  public getClientKey(req: IncomingMessage): string {
    const fwd = req.headers['x-forwarded-for']
    const ip =
      typeof fwd === 'string'
        ? fwd.split(',')[0].trim()
        : req.socket.remoteAddress || 'unknown'
    return ip
  }

  public loginWithPin(
    pin: string,
    clientKey: string
  ): { ok: true; token: string; cookieHeader: string; expiresAt: number } | { ok: false; error: string; retryAfterSec?: number } {
    const now = Date.now()
    const state = this.attempts.get(clientKey)
    if (state && state.lockedUntil > now) {
      const retryAfterSec = Math.ceil((state.lockedUntil - now) / 1000)
      return {
        ok: false,
        error: `尝试次数过多，请 ${retryAfterSec} 秒后再试`,
        retryAfterSec
      }
    }

    const cfg = this.configStore.get()
    const isPinValid = verifyPinHash(pin.trim(), cfg.authPinSalt, cfg.authPinHash)
    const isApiTokenValid = this.safeStringEqual(pin.trim(), cfg.apiToken)

    if (!isPinValid && !isApiTokenValid) {
      const failures = (state?.failures ?? 0) + 1
      const lockedUntil = failures >= 5 ? now + Math.min(15 * 60_000, failures * 30_000) : 0
      this.attempts.set(clientKey, { failures, lockedUntil })
      return { ok: false, error: '访问口令错误' }
    }

    this.attempts.delete(clientKey)
    const sid = crypto.randomBytes(12).toString('hex')
    const expiresAt = now + SESSION_TTL_MS
    const token = this.signSessionToken(sid, expiresAt)
    const maxAge = Math.floor(SESSION_TTL_MS / 1000)
    const cookieHeader = `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`
    return { ok: true, token, cookieHeader, expiresAt }
  }

  public getLogoutCookieHeader(): string {
    return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
  }

  public authenticateRequest(req: IncomingMessage, queryToken?: string | null): AuthSession | null {
    const cfg = this.configStore.get()
    const authHeader = req.headers.authorization || ''
    const bearer = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : ''
    const headerApiKey =
      typeof req.headers['x-markvault-token'] === 'string'
        ? req.headers['x-markvault-token'].trim()
        : ''

    const candidates = [bearer, headerApiKey, (queryToken || '').trim()].filter(Boolean)
    for (const candidate of candidates) {
      if (this.safeStringEqual(candidate, cfg.apiToken)) {
        return { sid: 'api-token', kind: 'api_token', exp: Date.now() + SESSION_TTL_MS }
      }
      const parsed = this.verifySessionToken(candidate)
      if (parsed) return parsed
    }

    const cookieHeader = req.headers.cookie || ''
    const cookieToken = this.readCookie(cookieHeader, COOKIE_NAME)
    if (cookieToken) {
      const parsed = this.verifySessionToken(cookieToken)
      if (parsed) return parsed
    }
    return null
  }

  public isNoteLockUnlocked(sid: string): boolean {
    const exp = this.unlockedSessions.get(sid)
    if (!exp) return false
    if (exp < Date.now()) {
      this.unlockedSessions.delete(sid)
      return false
    }
    // Slide expiry on active use
    this.unlockedSessions.set(sid, Date.now() + LOCK_UNLOCK_TTL_MS)
    return true
  }

  public markNoteLockUnlocked(sid: string): void {
    this.unlockedSessions.set(sid, Date.now() + LOCK_UNLOCK_TTL_MS)
  }

  public lockNotesForSession(sid: string): void {
    this.unlockedSessions.delete(sid)
  }

  private signSessionToken(sid: string, exp: number): string {
    const payload = Buffer.from(JSON.stringify({ sid, exp }), 'utf8').toString('base64url')
    const sig = crypto
      .createHmac('sha256', this.configStore.get().sessionSecret)
      .update(payload)
      .digest('base64url')
    return `${payload}.${sig}`
  }

  private verifySessionToken(token: string): AuthSession | null {
    const dot = token.indexOf('.')
    if (dot <= 0) return null
    const payload = token.slice(0, dot)
    const sig = token.slice(dot + 1)
    const expected = crypto
      .createHmac('sha256', this.configStore.get().sessionSecret)
      .update(payload)
      .digest('base64url')
    if (!this.safeStringEqual(sig, expected)) return null
    try {
      const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
        sid?: string
        exp?: number
      }
      if (!decoded.sid || !decoded.exp || decoded.exp < Date.now()) return null
      return { sid: decoded.sid, kind: 'session', exp: decoded.exp }
    } catch {
      return null
    }
  }

  private readCookie(header: string, name: string): string {
    for (const part of header.split(';')) {
      const eq = part.indexOf('=')
      if (eq <= 0) continue
      const k = part.slice(0, eq).trim()
      if (k === name) return part.slice(eq + 1).trim()
    }
    return ''
  }

  private safeStringEqual(a: string, b: string): boolean {
    if (!a || !b) return false
    const ba = Buffer.from(a, 'utf8')
    const bb = Buffer.from(b, 'utf8')
    if (ba.length !== bb.length) return false
    return crypto.timingSafeEqual(ba, bb)
  }
}
