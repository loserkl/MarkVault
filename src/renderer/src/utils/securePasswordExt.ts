/**
 * Local CSPRNG credential generator dedicated exclusively to the official
 * `ext.password-gen` extension. Never falls back to Math.random; fails closed
 * whenever a cryptographic random source is unavailable or throws.
 */

export type CredentialKind = 'strong' | 'alnum' | 'token'

export interface OfficialPasswordRequest {
  length: number
  count: number
  kind: CredentialKind
  excludeAmbiguous?: boolean
}

export interface OfficialPasswordResult {
  items: string[]
  kind: CredentialKind
  length: number
  text: string
  headerLabel: string
}

export type CryptoUint32Source = (buffer: Uint32Array) => Uint32Array

const UPPER_ALL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const LOWER_ALL = 'abcdefghijklmnopqrstuvwxyz'
const DIGIT_ALL = '0123456789'
const UPPER_CLEAR = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
const LOWER_CLEAR = 'abcdefghijkmnopqrstuvwxyz'
const DIGIT_CLEAR = '23456789'
const SYMBOLS = '!@#$%^&*_-+='
const TOKEN_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'

function defaultCryptoSource(): CryptoUint32Source {
  const c = globalThis.crypto
  if (!c || typeof c.getRandomValues !== 'function') {
    throw new Error('本地密码学随机源不可用，已停止生成')
  }
  return (buf: Uint32Array) => c.getRandomValues(buf)
}

function nextUint32(source: CryptoUint32Source): number {
  const buf = new Uint32Array(1)
  try {
    source(buf)
  } catch (err) {
    const detail = err instanceof Error && err.message ? `（${err.message}）` : ''
    throw new Error(`本地密码学随机源调用失败，已停止生成${detail}`)
  }
  return buf[0] >>> 0
}

/** Unbiased rejection sampling in [0, maxExclusive) strictly using CSPRNG. */
function secureRandomInt(maxExclusive: number, source: CryptoUint32Source): number {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 1) return 0
  const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive
  let v = nextUint32(source)
  let guard = 0
  while (v >= limit) {
    if (++guard > 128) {
      throw new Error('本地密码学随机源输出异常，已停止生成')
    }
    v = nextUint32(source)
  }
  return v % maxExclusive
}

function buildOneFromSets(
  sets: string[],
  targetLength: number,
  source: CryptoUint32Source
): string {
  const all = sets.join('')
  const chars: string[] = []
  for (const set of sets) {
    if (chars.length < targetLength && set.length > 0) {
      chars.push(set[secureRandomInt(set.length, source)])
    }
  }
  while (chars.length < targetLength) {
    chars.push(all[secureRandomInt(all.length, source)])
  }
  // Fisher-Yates unbiased shuffle driven exclusively by CSPRNG
  for (let i = chars.length - 1; i > 0; i--) {
    const j = secureRandomInt(i + 1, source)
    const tmp = chars[i]
    chars[i] = chars[j]
    chars[j] = tmp
  }
  return chars.join('')
}

export function generateOfficialCredentials(
  req: OfficialPasswordRequest,
  customSource?: CryptoUint32Source
): OfficialPasswordResult {
  const source = customSource ?? defaultCryptoSource()
  const excludeAmbiguous = req.excludeAmbiguous !== false
  const count = Math.max(1, Math.min(30, Math.floor(Number(req.count) || 1)))
  const minLen = req.kind === 'token' ? 16 : 8
  const maxLen = req.kind === 'token' ? 128 : 64
  const length = Math.max(minLen, Math.min(maxLen, Math.floor(Number(req.length) || 16)))

  const upper = excludeAmbiguous ? UPPER_CLEAR : UPPER_ALL
  const lower = excludeAmbiguous ? LOWER_CLEAR : LOWER_ALL
  const digits = excludeAmbiguous ? DIGIT_CLEAR : DIGIT_ALL

  const items: string[] = []
  let headerLabel = ''

  if (req.kind === 'strong') {
    headerLabel = `高强度随机密码（${length} 位，含符号）`
    const sets = [upper, lower, digits, SYMBOLS]
    for (let i = 0; i < count; i++) {
      items.push(buildOneFromSets(sets, length, source))
    }
  } else if (req.kind === 'alnum') {
    headerLabel = `纯字母数字密码（${length} 位${excludeAmbiguous ? '，无歧义字符' : ''}）`
    const sets = [upper, lower, digits]
    for (let i = 0; i < count; i++) {
      items.push(buildOneFromSets(sets, length, source))
    }
  } else {
    const tokenLen = Math.max(32, length)
    headerLabel = `API Secret Token（${tokenLen} 位随机段）`
    for (let i = 0; i < count; i++) {
      items.push(`mv_${buildOneFromSets([TOKEN_CHARS], tokenLen, source)}`)
    }
  }

  return {
    items,
    kind: req.kind,
    length: req.kind === 'token' ? Math.max(32, length) : length,
    headerLabel,
    text: items.join('\n')
  }
}

export function maskSecretPreview(secret: string): string {
  if (secret.length <= 6) return '•'.repeat(Math.max(6, secret.length))
  return `${secret.slice(0, 2)}${'•'.repeat(Math.min(14, Math.max(6, secret.length - 4)))}${secret.slice(-2)}`
}
