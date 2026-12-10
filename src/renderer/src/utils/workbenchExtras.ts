/**
 * Pure offline engines for MarkVault's 4 everyday utility plugins:
 *   1. Password & Crypto (WebCrypto AES-256-GCM, SHA/HMAC/MD5, CSPRNG passwords, UUID/NanoID/ULID)
 *   2. Color Studio (HEX/RGB/HSL/HSB, WCAG contrast, 50-950 shade ramp, color harmonies)
 *   3. Text Studio (batch dedupe/sort/extract/case/CJK polish/word stats)
 *   4. Calc & Converter (safe recursive-descent Soulver scratchpad, BigInt bases, storage/bandwidth, date & timezone)
 */

// ---------------------------------------------------------------------------
// 1. Password & Crypto
// ---------------------------------------------------------------------------

export interface PasswordOptions {
  length: number
  upper: boolean
  lower: boolean
  digits: boolean
  symbols: boolean
  excludeAmbiguous: boolean
}

const UPPER_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const LOWER_CHARS = 'abcdefghijklmnopqrstuvwxyz'
const DIGIT_CHARS = '0123456789'
const SYMBOL_CHARS = '!@#$%^&*()-_=+[]{};:,.?/'
const AMBIGUOUS_SET = new Set(['0', 'O', 'o', '1', 'l', 'I', '|'])

function randomUint32(): number {
  const buf = new Uint32Array(1)
  crypto.getRandomValues(buf)
  return buf[0]
}

function randomInt(maxExclusive: number): number {
  if (maxExclusive <= 1) return 0
  const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive
  let v = randomUint32()
  while (v >= limit) v = randomUint32()
  return v % maxExclusive
}

function filterAmbiguous(chars: string, exclude: boolean): string {
  if (!exclude) return chars
  return Array.from(chars)
    .filter((ch) => !AMBIGUOUS_SET.has(ch))
    .join('')
}

export function generateSecurePassword(opts: PasswordOptions): {
  value: string
  entropyBits: number
  strength: '弱' | '中' | '强' | '极强'
} {
  const len = Math.max(4, Math.min(128, Math.round(opts.length)))
  const groups: string[] = []
  if (opts.upper) groups.push(filterAmbiguous(UPPER_CHARS, opts.excludeAmbiguous))
  if (opts.lower) groups.push(filterAmbiguous(LOWER_CHARS, opts.excludeAmbiguous))
  if (opts.digits) groups.push(filterAmbiguous(DIGIT_CHARS, opts.excludeAmbiguous))
  if (opts.symbols) groups.push(filterAmbiguous(SYMBOL_CHARS, opts.excludeAmbiguous))
  if (groups.length === 0) groups.push(LOWER_CHARS, DIGIT_CHARS)

  const pool = groups.join('')
  const chars: string[] = []
  for (const g of groups) {
    if (chars.length < len && g.length > 0) {
      chars.push(g[randomInt(g.length)])
    }
  }
  while (chars.length < len) {
    chars.push(pool[randomInt(pool.length)])
  }
  // Fisher-Yates unbiased shuffle
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    const tmp = chars[i]
    chars[i] = chars[j]
    chars[j] = tmp
  }

  const entropyBits = Math.round(len * Math.log2(Math.max(2, pool.length)))
  const strength: '弱' | '中' | '强' | '极强' =
    entropyBits >= 96 ? '极强' : entropyBits >= 64 ? '强' : entropyBits >= 44 ? '中' : '弱'

  return { value: chars.join(''), entropyBits, strength }
}

const NANOID_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz-'
const CROCKFORD_BASE32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

export function generateBatchIds(kind: 'uuid' | 'nanoid' | 'ulid', count: number): string[] {
  const n = Math.max(1, Math.min(50, Math.round(count)))
  const out: string[] = []
  let lastUlidTime = -1
  let lastUlidRand: number[] | null = null
  for (let i = 0; i < n; i++) {
    if (kind === 'uuid') {
      if (typeof crypto.randomUUID === 'function') {
        out.push(crypto.randomUUID())
      } else {
        const b = new Uint8Array(16)
        crypto.getRandomValues(b)
        b[6] = (b[6] & 0x0f) | 0x40
        b[8] = (b[8] & 0x3f) | 0x80
        const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
        out.push(`${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`)
      }
    } else if (kind === 'nanoid') {
      let id = ''
      for (let k = 0; k < 21; k++) id += NANOID_ALPHABET[randomInt(NANOID_ALPHABET.length)]
      out.push(id)
    } else {
      // Monotonic ULID within the same millisecond: increment random payload when timestamp repeats
      const now = Date.now()
      let time = now
      let timePart = ''
      for (let k = 0; k < 10; k++) {
        timePart = CROCKFORD_BASE32[time % 32] + timePart
        time = Math.floor(time / 32)
      }
      if (lastUlidTime === now && lastUlidRand) {
        for (let k = 15; k >= 0; k--) {
          if (lastUlidRand[k] < 31) {
            lastUlidRand[k]++
            break
          }
          lastUlidRand[k] = 0
        }
      } else {
        lastUlidTime = now
        lastUlidRand = Array.from({ length: 16 }, () => randomInt(32))
      }
      const randPart = lastUlidRand.map((v) => CROCKFORD_BASE32[v]).join('')
      out.push(timePart + randPart)
    }
  }
  return out
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin)
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.trim())
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

async function deriveAesKey(passphrase: string, salt: Uint8Array, usage: KeyUsage[]): Promise<CryptoKey> {
  const enc = new TextEncoder()
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: toExactArrayBuffer(salt), iterations: 120_000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    usage
  )
}

export async function encryptAesGcm(plaintext: string, passphrase: string): Promise<string> {
  if (!passphrase) throw new Error('请输入加密口令')
  const salt = new Uint8Array(16)
  const iv = new Uint8Array(12)
  crypto.getRandomValues(salt)
  crypto.getRandomValues(iv)
  const key = await deriveAesKey(passphrase, salt, ['encrypt'])
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toExactArrayBuffer(iv) },
      key,
      new TextEncoder().encode(plaintext)
    )
  )
  const packed = new Uint8Array(salt.length + iv.length + cipher.length)
  packed.set(salt, 0)
  packed.set(iv, salt.length)
  packed.set(cipher, salt.length + iv.length)
  return `MV1:${bytesToBase64(packed)}`
}

export async function decryptAesGcm(payload: string, passphrase: string): Promise<string> {
  if (!passphrase) throw new Error('请输入解密口令')
  const trimmed = payload.trim()
  const body = trimmed.startsWith('MV1:') ? trimmed.slice(4) : trimmed
  let packed: Uint8Array
  try {
    packed = base64ToBytes(body)
  } catch {
    throw new Error('密文不是有效的 Base64 / MV1 格式')
  }
  if (packed.length < 16 + 12 + 16) {
    throw new Error('密文长度不足或已损坏')
  }
  const salt = packed.slice(0, 16)
  const iv = packed.slice(16, 28)
  const cipher = packed.slice(28)
  const key = await deriveAesKey(passphrase, salt, ['decrypt'])
  try {
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toExactArrayBuffer(iv) },
      key,
      toExactArrayBuffer(cipher)
    )
    return new TextDecoder().decode(plainBuf)
  } catch {
    throw new Error('解密失败：口令不正确或密文已被篡改')
  }
}

// Pure-TS RFC 1321 MD5 for offline legacy checksums
const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
]
const MD5_K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0)

export function md5Hex(input: Uint8Array): string {
  const len = input.length
  const bitLen = len * 8
  const paddedLen = (((len + 8) >> 6) + 1) << 6
  const buf = new Uint8Array(paddedLen)
  buf.set(input)
  buf[len] = 0x80
  const view = new DataView(buf.buffer)
  view.setUint32(paddedLen - 8, bitLen >>> 0, true)
  view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true)

  let a0 = 0x67452301
  let b0 = 0xefcdab89
  let c0 = 0x98badcfe
  let d0 = 0x10325476

  for (let offset = 0; offset < paddedLen; offset += 64) {
    const m = new Uint32Array(16)
    for (let j = 0; j < 16; j++) m[j] = view.getUint32(offset + j * 4, true)
    let a = a0
    let b = b0
    let c = c0
    let d = d0
    for (let i = 0; i < 64; i++) {
      let f = 0
      let g = 0
      if (i < 16) {
        f = (b & c) | (~b & d)
        g = i
      } else if (i < 32) {
        f = (d & b) | (~d & c)
        g = (5 * i + 1) % 16
      } else if (i < 48) {
        f = b ^ c ^ d
        g = (3 * i + 5) % 16
      } else {
        f = c ^ (b | ~d)
        g = (7 * i) % 16
      }
      const tmp = d
      d = c
      c = b
      const sum = (a + f + MD5_K[i] + m[g]) >>> 0
      const rot = ((sum << MD5_S[i]) | (sum >>> (32 - MD5_S[i]))) >>> 0
      b = (b + rot) >>> 0
      a = tmp
    }
    a0 = (a0 + a) >>> 0
    b0 = (b0 + b) >>> 0
    c0 = (c0 + c) >>> 0
    d0 = (d0 + d) >>> 0
  }

  const out = new Uint8Array(16)
  const outView = new DataView(out.buffer)
  outView.setUint32(0, a0, true)
  outView.setUint32(4, b0, true)
  outView.setUint32(8, c0, true)
  outView.setUint32(12, d0, true)
  return bytesToHex(out)
}

export async function computeHashHex(
  input: string | Uint8Array,
  algo: 'MD5' | 'SHA-1' | 'SHA-256' | 'SHA-384' | 'SHA-512'
): Promise<string> {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input
  if (algo === 'MD5') return md5Hex(bytes)
  const digest = await crypto.subtle.digest(algo, toExactArrayBuffer(bytes))
  return bytesToHex(new Uint8Array(digest))
}

export async function computeHmacSha256Hex(message: string, secret: string): Promise<string> {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message))
  return bytesToHex(new Uint8Array(sig))
}

// ---------------------------------------------------------------------------
// 2. Color Studio
// ---------------------------------------------------------------------------

export interface RgbColor {
  r: number
  g: number
  b: number
}

export interface ColorFormats {
  hex: string
  rgb: string
  hsl: string
  hsb: string
  cssVar: string
  h: number
  s: number
  l: number
}

export const CURATED_COLOR_SWATCHES: ReadonlyArray<{ name: string; hex: string }> = [
  { name: '钴蓝', hex: '#2563EB' },
  { name: '靛紫', hex: '#4F46E5' },
  { name: '青翠', hex: '#059669' },
  { name: '天青', hex: '#0891B2' },
  { name: '琥珀', hex: '#D97706' },
  { name: '珊瑚红', hex: '#E11D48' },
  { name: '石墨灰', hex: '#334155' },
  { name: '象牙白', hex: '#F8FAFC' },
  { name: '深墨黑', hex: '#0F172A' }
]

export const DEFAULT_COLOR_HEX = '#2563EB'
export const DEFAULT_BG_HEX = '#FFFFFF'
export const DEFAULT_GRADIENT_END_HEX = '#7C3AED'

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)))
}

export function rgbToHexColor({ r, g, b }: RgbColor): string {
  return (
    '#' +
    [clampByte(r), clampByte(g), clampByte(b)]
      .map((x) => x.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  )
}

export function rgbToHsl({ r, g, b }: RgbColor): { h: number; s: number; l: number } {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const d = max - min
  const l = (max + min) / 2
  let h = 0
  let s = 0
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1))
    if (max === rn) h = ((gn - bn) / d) % 6
    else if (max === gn) h = (bn - rn) / d + 2
    else h = (rn - gn) / d + 4
    h = Math.round(h * 60)
    if (h < 0) h += 360
  }
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) }
}

export function hslToRgb(h: number, sPct: number, lPct: number): RgbColor {
  const hh = ((h % 360) + 360) % 360
  const s = Math.max(0, Math.min(100, sPct)) / 100
  const l = Math.max(0, Math.min(100, lPct)) / 100
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1))
  const m = l - c / 2
  let r1 = 0
  let g1 = 0
  let b1 = 0
  if (hh < 60) [r1, g1, b1] = [c, x, 0]
  else if (hh < 120) [r1, g1, b1] = [x, c, 0]
  else if (hh < 180) [r1, g1, b1] = [0, c, x]
  else if (hh < 240) [r1, g1, b1] = [0, x, c]
  else if (hh < 300) [r1, g1, b1] = [x, 0, c]
  else [r1, g1, b1] = [c, 0, x]
  return {
    r: clampByte((r1 + m) * 255),
    g: clampByte((g1 + m) * 255),
    b: clampByte((b1 + m) * 255)
  }
}

export function parseColorInput(raw: string): RgbColor | null {
  const s = raw.trim()
  const hexShort = /^#?([0-9a-f]{3})$/i.exec(s)
  if (hexShort) {
    const [r, g, b] = hexShort[1].split('').map((c) => parseInt(c + c, 16))
    return { r, g, b }
  }
  const hexFull = /^#?([0-9a-f]{6})$/i.exec(s)
  if (hexFull) {
    const v = hexFull[1]
    return {
      r: parseInt(v.slice(0, 2), 16),
      g: parseInt(v.slice(2, 4), 16),
      b: parseInt(v.slice(4, 6), 16)
    }
  }
  const rgbMatch = /^rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})/i.exec(s)
  if (rgbMatch) {
    return {
      r: clampByte(Number(rgbMatch[1])),
      g: clampByte(Number(rgbMatch[2])),
      b: clampByte(Number(rgbMatch[3]))
    }
  }
  const hslMatch = /^hsla?\(\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(\d+(?:\.\d+)?)%\s*[,\s]\s*(\d+(?:\.\d+)?)%/i.exec(s)
  if (hslMatch) {
    return hslToRgb(Number(hslMatch[1]), Number(hslMatch[2]), Number(hslMatch[3]))
  }
  return null
}

export function formatColorAll(rgb: RgbColor): ColorFormats {
  const hex = rgbToHexColor(rgb)
  const { h, s, l } = rgbToHsl(rgb)
  const max = Math.max(rgb.r, rgb.g, rgb.b) / 255
  const min = Math.min(rgb.r, rgb.g, rgb.b) / 255
  const bPct = Math.round(max * 100)
  const satB = max === 0 ? 0 : Math.round(((max - min) / max) * 100)
  return {
    hex,
    rgb: `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`,
    hsl: `hsl(${h}, ${s}%, ${l}%)`,
    hsb: `hsb(${h}, ${satB}%, ${bPct}%)`,
    cssVar: `--brand-color: ${hex};`,
    h,
    s,
    l
  }
}

function relativeLuminance({ r, g, b }: RgbColor): number {
  const lin = [r, g, b].map((c) => {
    const v = c / 255
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
}

export function wcagContrastRatio(fg: RgbColor, bg: RgbColor): number {
  const l1 = relativeLuminance(fg)
  const l2 = relativeLuminance(bg)
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100
}

export function generateShadeScale(rgb: RgbColor): Array<{ step: number; hex: string; isDark: boolean }> {
  const { h, s } = rgbToHsl(rgb)
  const isNeutral = s <= 3
  const sat = (floor: number, factor: number, cap = 100) =>
    isNeutral ? s : Math.min(cap, Math.max(floor, Math.round(s * factor)))
  const stops: Array<[number, number, number]> = [
    [50, sat(12, 0.75), 97],
    [100, sat(16, 0.85), 93],
    [200, sat(20, 0.9), 85],
    [300, sat(24, 0.95), 74],
    [400, s, 62],
    [500, s, 50],
    [600, sat(0, 1.04), 42],
    [700, sat(0, 1.06), 34],
    [800, sat(0, 1.04), 25],
    [900, sat(0, 0.95), 18],
    [950, sat(0, 0.9), 11]
  ]
  return stops.map(([step, nextSat, light]) => {
    const c = hslToRgb(h, nextSat, light)
    return { step, hex: rgbToHexColor(c), isDark: light < 55 }
  })
}

export function generateColorHarmonies(rgb: RgbColor): Array<{ label: string; colors: string[] }> {
  const { h, s, l } = rgbToHsl(rgb)
  const mk = (deg: number) => rgbToHexColor(hslToRgb(h + deg, s, l))
  return [
    { label: '互补色', colors: [mk(0), mk(180)] },
    { label: '邻近色', colors: [mk(-30), mk(0), mk(30)] },
    { label: '三等分', colors: [mk(0), mk(120), mk(240)] },
    { label: '分裂互补', colors: [mk(0), mk(150), mk(210)] }
  ]
}

// ---------------------------------------------------------------------------
// 3. Text Batch Studio
// ---------------------------------------------------------------------------

export type TextBatchOp =
  | 'dedupe'
  | 'dedupe-ci'
  | 'duplicates-only'
  | 'remove-empty'
  | 'trim-lines'
  | 'collapse-blank'
  | 'sort-asc'
  | 'sort-desc'
  | 'sort-natural'
  | 'sort-length'
  | 'reverse-lines'
  | 'number-lines'
  | 'md-bullets'
  | 'md-tasks'
  | 'md-quotes'
  | 'comma-to-lines'
  | 'lines-to-comma'
  | 'case-camel'
  | 'case-pascal'
  | 'case-snake'
  | 'case-upper-snake'
  | 'case-kebab'
  | 'case-upper'
  | 'case-lower'
  | 'cjk-spacing'
  | 'full-to-half'
  | 'extract-emails'
  | 'extract-urls'
  | 'extract-ips'
  | 'extract-phones'
  | 'extract-numbers'

function splitIdentifierWords(token: string): string[] {
  return token
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
}

function convertCasePerLine(text: string, mode: 'camel' | 'pascal' | 'snake' | 'upper-snake' | 'kebab'): string {
  return text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim()
      if (!trimmed) return line
      const words = splitIdentifierWords(trimmed)
      if (words.length === 0) return line
      const lower = words.map((w) => w.toLowerCase())
      if (mode === 'camel') {
        return lower[0] + lower.slice(1).map((w) => w[0].toUpperCase() + w.slice(1)).join('')
      }
      if (mode === 'pascal') {
        return lower.map((w) => w[0].toUpperCase() + w.slice(1)).join('')
      }
      if (mode === 'snake') return lower.join('_')
      if (mode === 'upper-snake') return lower.join('_').toUpperCase()
      return lower.join('-')
    })
    .join('\n')
}

export function applyTextBatchOp(input: string, op: TextBatchOp): string {
  const lines = input.split(/\r?\n/)
  switch (op) {
    case 'dedupe':
      return Array.from(new Set(lines)).join('\n')
    case 'dedupe-ci': {
      const seen = new Set<string>()
      return lines
        .filter((l) => {
          const k = l.toLowerCase()
          if (seen.has(k)) return false
          seen.add(k)
          return true
        })
        .join('\n')
    }
    case 'duplicates-only': {
      const counts = new Map<string, number>()
      for (const l of lines) counts.set(l, (counts.get(l) ?? 0) + 1)
      return Array.from(counts.entries())
        .filter(([, c]) => c > 1)
        .map(([l]) => l)
        .join('\n')
    }
    case 'remove-empty':
      return lines.filter((l) => l.trim().length > 0).join('\n')
    case 'trim-lines':
      return lines.map((l) => l.trim()).join('\n')
    case 'collapse-blank':
      return input.replace(/\r?\n(?:[ \t]*\r?\n){2,}/g, '\n\n')
    case 'sort-asc':
      return [...lines].sort((a, b) => a.localeCompare(b, 'zh-CN')).join('\n')
    case 'sort-desc':
      return [...lines].sort((a, b) => b.localeCompare(a, 'zh-CN')).join('\n')
    case 'sort-natural':
      return [...lines].sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true })).join('\n')
    case 'sort-length':
      return [...lines].sort((a, b) => a.length - b.length || a.localeCompare(b, 'zh-CN')).join('\n')
    case 'reverse-lines':
      return [...lines].reverse().join('\n')
    case 'number-lines':
      return lines.map((l, idx) => `${idx + 1}. ${l}`).join('\n')
    case 'md-bullets':
      return lines.map((l) => (l.trim() ? `- ${l.replace(/^\s*[-*+]\s+/, '')}` : l)).join('\n')
    case 'md-tasks':
      return lines.map((l) => (l.trim() ? `- [ ] ${l.replace(/^\s*[-*+]\s+(?:\[[ xX]\]\s+)?/, '')}` : l)).join('\n')
    case 'md-quotes':
      return lines.map((l) => `> ${l}`).join('\n')
    case 'comma-to-lines':
      return input
        .split(/[,，;；\t]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .join('\n')
    case 'lines-to-comma':
      return lines
        .map((l) => l.trim())
        .filter(Boolean)
        .join(', ')
    case 'case-camel':
      return convertCasePerLine(input, 'camel')
    case 'case-pascal':
      return convertCasePerLine(input, 'pascal')
    case 'case-snake':
      return convertCasePerLine(input, 'snake')
    case 'case-upper-snake':
      return convertCasePerLine(input, 'upper-snake')
    case 'case-kebab':
      return convertCasePerLine(input, 'kebab')
    case 'case-upper':
      return input.toUpperCase()
    case 'case-lower':
      return input.toLowerCase()
    case 'cjk-spacing':
      return input
        .replace(/([\u4e00-\u9fa5])([A-Za-z0-9])/g, '$1 $2')
        .replace(/([A-Za-z0-9])([\u4e00-\u9fa5])/g, '$1 $2')
    case 'full-to-half':
      return input.replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0)).replace(/\u3000/g, ' ')
    case 'extract-emails':
      return Array.from(new Set(input.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) ?? [])).join('\n')
    case 'extract-urls':
      return Array.from(new Set(input.match(/https?:\/\/[^\s"'<>)\]]+/g) ?? [])).join('\n')
    case 'extract-ips':
      return Array.from(
        new Set(
          (input.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g) ?? []).filter((ip) =>
            ip.split('.').every((seg) => Number(seg) <= 255)
          )
        )
      ).join('\n')
    case 'extract-phones':
      return Array.from(new Set(input.match(/(?<!\d)1[3-9]\d{9}(?!\d)/g) ?? [])).join('\n')
    case 'extract-numbers':
      return (input.match(/-?\d+(?:\.\d+)?/g) ?? []).join('\n')
  }
}

export function wrapEachTextLine(input: string, prefix: string, suffix: string, skipEmpty = true): string {
  return input
    .split(/\r?\n/)
    .map((line) => (skipEmpty && !line.trim() ? line : `${prefix}${line}${suffix}`))
    .join('\n')
}

export function analyzeTextStats(input: string): {
  chars: number
  bytes: number
  lines: number
  nonEmptyLines: number
  cjkChars: number
  words: number
  topLines: Array<{ line: string; count: number }>
} {
  const lines = input ? input.split(/\r?\n/) : []
  const nonEmpty = lines.filter((l) => l.trim().length > 0)
  const cjkChars = (input.match(/[\u4e00-\u9fa5]/g) ?? []).length
  const latinWords = (input.match(/[A-Za-z0-9_]+/g) ?? []).length
  const freq = new Map<string, number>()
  for (const l of nonEmpty) {
    const key = l.trim()
    freq.set(key, (freq.get(key) ?? 0) + 1)
  }
  const topLines = Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([line, count]) => ({ line, count }))
  return {
    chars: input.length,
    bytes: new TextEncoder().encode(input).length,
    lines: lines.length,
    nonEmptyLines: nonEmpty.length,
    cjkChars,
    words: cjkChars + latinWords,
    topLines
  }
}

// ---------------------------------------------------------------------------
// 4. Calc & Converter (Safe Recursive-Descent Scratchpad + Bases + Storage + Date/TZ)
// ---------------------------------------------------------------------------

type MathToken =
  | { kind: 'num'; value: number }
  | { kind: 'ident'; value: string }
  | { kind: 'op'; value: string }

function tokenizeMath(expr: string): MathToken[] {
  const tokens: MathToken[] = []
  let i = 0
  while (i < expr.length) {
    const ch = expr[i]
    if (/\s/.test(ch)) {
      i++
      continue
    }
    if (/[0-9.]/.test(ch)) {
      let j = i
      while (j < expr.length && (/[0-9._]/.test(expr[j]) || (expr[j] === ',' && /[0-9]/.test(expr[j + 1] ?? '')))) j++
      if (j < expr.length && (expr[j] === 'e' || expr[j] === 'E')) {
        let k = j + 1
        if (k < expr.length && (expr[k] === '+' || expr[k] === '-')) k++
        if (k < expr.length && /[0-9]/.test(expr[k])) {
          j = k
          while (j < expr.length && /[0-9]/.test(expr[j])) j++
        }
      }
      const num = Number(expr.slice(i, j).replace(/[,_]/g, ''))
      if (!Number.isFinite(num)) throw new Error(`无效数字：${expr.slice(i, j)}`)
      tokens.push({ kind: 'num', value: num })
      i = j
      continue
    }
    if (ch === ',') {
      tokens.push({ kind: 'op', value: ',' })
      i++
      continue
    }
    if (/[A-Za-z_\u4e00-\u9fa5]/.test(ch)) {
      let j = i
      while (j < expr.length && /[A-Za-z0-9_\u4e00-\u9fa5]/.test(expr[j])) j++
      tokens.push({ kind: 'ident', value: expr.slice(i, j) })
      i = j
      continue
    }
    if ('+-*/%^()'.includes(ch)) {
      if (ch === '*' && expr[i + 1] === '*') {
        tokens.push({ kind: 'op', value: '^' })
        i += 2
      } else {
        tokens.push({ kind: 'op', value: ch })
        i++
      }
      continue
    }
    if (ch === '×') {
      tokens.push({ kind: 'op', value: '*' })
      i++
      continue
    }
    if (ch === '÷') {
      tokens.push({ kind: 'op', value: '/' })
      i++
      continue
    }
    throw new Error(`不支持的字符：${ch}`)
  }
  return tokens
}

function evalMathTokens(tokens: MathToken[], vars: Map<string, number>, allValues: number[]): number {
  let pos = 0
  const peek = () => tokens[pos]
  const consume = () => tokens[pos++]

  const parseAddSub = (): number => {
    let left = parseMulDiv()
    while (peek()?.kind === 'op' && (peek()!.value === '+' || peek()!.value === '-')) {
      const op = consume()!.value
      const rightStart = pos
      const right = parseMulDiv()
      const rightSlice = tokens.slice(rightStart, pos)
      const isSimplePctTerm =
        rightSlice.length === 2 &&
        rightSlice[0].kind === 'num' &&
        rightSlice[1].kind === 'op' &&
        rightSlice[1].value === '%'
      if (isSimplePctTerm) {
        left = op === '+' ? left * (1 + right) : left * (1 - right)
      } else {
        left = op === '+' ? left + right : left - right
      }
    }
    return left
  }

  const parseMulDiv = (): number => {
    let left = parsePow()
    while (peek()?.kind === 'op' && (peek()!.value === '*' || peek()!.value === '/')) {
      const op = consume()!.value
      const right = parsePow()
      if (op === '/' && right === 0) throw new Error('除数不能为 0')
      left = op === '*' ? left * right : left / right
    }
    return left
  }

  const parsePow = (): number => {
    let base = parseUnary()
    if (peek()?.kind === 'op' && peek()!.value === '^') {
      consume()
      const exp = parsePow()
      base = Math.pow(base, exp)
    }
    return base
  }

  const parseUnary = (): number => {
    if (peek()?.kind === 'op' && (peek()!.value === '+' || peek()!.value === '-')) {
      const op = consume()!.value
      const v = parseUnary()
      return op === '-' ? -v : v
    }
    return parsePostfix()
  }

  const parsePostfix = (): number => {
    let v = parsePrimary()
    while (peek()?.kind === 'op' && peek()!.value === '%') {
      consume()
      v = v / 100
    }
    return v
  }

  const parsePrimary = (): number => {
    const tok = peek()
    if (!tok) throw new Error('表达式不完整')
    if (tok.kind === 'num') {
      consume()
      return tok.value
    }
    if (tok.kind === 'op' && tok.value === '(') {
      consume()
      const val = parseAddSub()
      if (peek()?.kind !== 'op' || peek()?.value !== ')') throw new Error('缺少右括号 )')
      consume()
      return val
    }
    if (tok.kind === 'ident') {
      consume()
      const name = tok.value.toLowerCase()
      if (name === 'pi') return Math.PI
      if (name === 'e') return Math.E
      if (name === 'sum') return allValues.reduce((a, b) => a + b, 0)
      if (name === 'avg') return allValues.length ? allValues.reduce((a, b) => a + b, 0) / allValues.length : 0
      if (peek()?.kind === 'op' && peek()!.value === '(') {
        consume()
        const args: number[] = []
        if (!(peek()?.kind === 'op' && peek()!.value === ')')) {
          args.push(parseAddSub())
          while (peek()?.kind === 'op' && peek()!.value === ',') {
            consume()
            args.push(parseAddSub())
          }
        }
        if (peek()?.kind !== 'op' || peek()?.value !== ')') throw new Error('函数调用缺少右括号 )')
        consume()
        const x = args[0] ?? 0
        if (name === 'round') {
          const digits = args.length > 1 ? Math.max(0, Math.min(8, Math.round(args[1]))) : 0
          const factor = 10 ** digits
          return Math.round(x * factor) / factor
        }
        if (name === 'floor') return Math.floor(x)
        if (name === 'ceil') return Math.ceil(x)
        if (name === 'abs') return Math.abs(x)
        if (name === 'sqrt') return Math.sqrt(x)
        if (name === 'min') return args.length ? Math.min(...args) : 0
        if (name === 'max') return args.length ? Math.max(...args) : 0
        throw new Error(`未知函数：${tok.value}`)
      }
      if (vars.has(tok.value)) return vars.get(tok.value)!
      if (vars.has(name)) return vars.get(name)!
      throw new Error(`未定义变量：${tok.value}`)
    }
    throw new Error(`无法解析：${String(tok.value)}`)
  }

  const result = parseAddSub()
  if (pos < tokens.length) throw new Error('表达式末尾有多余字符')
  if (!Number.isFinite(result)) throw new Error('计算结果溢出')
  return result
}

export interface ScratchpadLineResult {
  lineNumber: number
  raw: string
  variable?: string
  value: number | null
  formatted: string
  error?: string
}

export function formatCalcNumber(n: number): string {
  if (Number.isInteger(n) && Math.abs(n) < 1e15) {
    return n.toLocaleString('en-US')
  }
  const rounded = Math.abs(n) < 1e7 ? Math.round(n * 1e8) / 1e8 : Number(n.toPrecision(12))
  return rounded.toLocaleString('en-US', { maximumFractionDigits: 6 })
}

export function evaluateScratchpad(input: string): {
  lines: ScratchpadLineResult[]
  total: number
  count: number
} {
  const vars = new Map<string, number>()
  const values: number[] = []
  let prev = 0
  const results: ScratchpadLineResult[] = []

  input.split(/\r?\n/).forEach((raw, idx) => {
    const noComment = raw.replace(/(?:\/\/|#).*$/, '').trim()
    if (!noComment) {
      results.push({ lineNumber: idx + 1, raw, value: null, formatted: '' })
      return
    }
    let varName: string | undefined
    let expr = noComment
    const assignMatch = /^([A-Za-z_\u4e00-\u9fa5][A-Za-z0-9_\u4e00-\u9fa5]*)\s*=\s*(.+)$/.exec(noComment)
    if (assignMatch) {
      varName = assignMatch[1]
      expr = assignMatch[2]
    }
    // Expand Chinese magnitude suffixes like 1.5万 / 2亿
    expr = expr.replace(/(\d+(?:\.\d+)?)\s*万/g, '($1*10000)').replace(/(\d+(?:\.\d+)?)\s*亿/g, '($1*100000000)')
    vars.set('prev', prev)
    vars.set('_', prev)
    try {
      const tokens = tokenizeMath(expr)
      if (tokens.length === 0) {
        results.push({ lineNumber: idx + 1, raw, value: null, formatted: '' })
        return
      }
      const value = evalMathTokens(tokens, vars, values)
      prev = value
      values.push(value)
      if (varName) {
        vars.set(varName, value)
        vars.set(varName.toLowerCase(), value)
      }
      results.push({
        lineNumber: idx + 1,
        raw,
        variable: varName,
        value,
        formatted: formatCalcNumber(value)
      })
    } catch (err) {
      results.push({
        lineNumber: idx + 1,
        raw,
        variable: varName,
        value: null,
        formatted: '',
        error: err instanceof Error ? err.message : '表达式错误'
      })
    }
  })

  return {
    lines: results,
    total: values.reduce((a, b) => a + b, 0),
    count: values.length
  }
}

export function convertNumberBases(
  raw: string,
  fromBase: 2 | 8 | 10 | 16
): { bin: string; oct: string; dec: string; hex: string } | null {
  const cleaned = raw.trim().replace(/[_\s,]/g, '')
  if (!cleaned || cleaned.length > 256) return null
  const neg = cleaned.startsWith('-')
  let body = neg ? cleaned.slice(1) : cleaned
  let effectiveBase: 2 | 8 | 10 | 16 = fromBase
  if (/^0x/i.test(body)) {
    effectiveBase = 16
    body = body.slice(2)
  } else if (/^0b/i.test(body)) {
    effectiveBase = 2
    body = body.slice(2)
  } else if (/^0o/i.test(body)) {
    effectiveBase = 8
    body = body.slice(2)
  }
  const validRe =
    effectiveBase === 2
      ? /^[01]+$/
      : effectiveBase === 8
        ? /^[0-7]+$/
        : effectiveBase === 10
          ? /^[0-9]+$/
          : /^[0-9a-f]+$/i
  if (!validRe.test(body)) return null
  const prefix = effectiveBase === 2 ? '0b' : effectiveBase === 8 ? '0o' : effectiveBase === 16 ? '0x' : ''
  const val = BigInt(prefix + body) * (neg ? -1n : 1n)
  const sign = val < 0n ? '-' : ''
  const abs = val < 0n ? -val : val
  return {
    bin: sign + abs.toString(2),
    oct: sign + abs.toString(8),
    dec: sign + abs.toString(10),
    hex: sign + abs.toString(16).toUpperCase()
  }
}

export type StorageUnit = 'B' | 'KB' | 'MB' | 'GB' | 'TB' | 'KiB' | 'MiB' | 'GiB'

const STORAGE_UNIT_BYTES: Record<StorageUnit, number> = {
  B: 1,
  KB: 1e3,
  MB: 1e6,
  GB: 1e9,
  TB: 1e12,
  KiB: 1024,
  MiB: 1024 ** 2,
  GiB: 1024 ** 3
}

export function convertStorageUnits(value: number, unit: StorageUnit, bandwidthMbps = 100): {
  bytes: number
  rows: Array<{ unit: StorageUnit; value: string }>
  transferSeconds: number
} {
  const bytes = Math.max(0, value) * STORAGE_UNIT_BYTES[unit]
  const rows = (Object.keys(STORAGE_UNIT_BYTES) as StorageUnit[]).map((u) => {
    const v = bytes / STORAGE_UNIT_BYTES[u]
    return {
      unit: u,
      value: v === 0 ? '0' : v >= 1000 ? formatCalcNumber(v) : Number(v.toPrecision(6)).toString()
    }
  })
  const bytesPerSec = Math.max(0.1, bandwidthMbps) * 125_000
  return { bytes, rows, transferSeconds: bytes / bytesPerSec }
}

export function computeDateDifference(startIso: string, endIso: string): {
  totalDays: number
  weeks: number
  remDays: number
  workdays: number
} | null {
  const sm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startIso.trim())
  const em = /^(\d{4})-(\d{2})-(\d{2})$/.exec(endIso.trim())
  if (!sm || !em) return null
  const sUtc = Date.UTC(Number(sm[1]), Number(sm[2]) - 1, Number(sm[3]))
  const eUtc = Date.UTC(Number(em[1]), Number(em[2]) - 1, Number(em[3]))
  if (Number.isNaN(sUtc) || Number.isNaN(eUtc)) return null
  const msPerDay = 86_400_000
  const totalDays = Math.round((eUtc - sUtc) / msPerDay)
  const absDays = Math.abs(totalDays)
  const fullWeeks = Math.floor(absDays / 7)
  const remDays = absDays % 7
  let workdays = fullWeeks * 5
  const startDow = new Date(sUtc).getUTCDay()
  const step = totalDays >= 0 ? 1 : -1
  for (let i = 0; i < remDays; i++) {
    const dow = (((startDow + step * i) % 7) + 7) % 7
    if (dow !== 0 && dow !== 6) workdays++
  }
  return {
    totalDays,
    weeks: fullWeeks,
    remDays,
    workdays
  }
}

export function addDaysToIsoDate(baseIso: string, deltaDays: number): string | null {
  if (!Number.isFinite(deltaDays)) {
    return null
  }
  const d = new Date(`${baseIso}T00:00:00`)
  if (Number.isNaN(d.getTime())) {
    return null
  }
  d.setDate(d.getDate() + Math.round(deltaDays))
  const yyyy = d.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

export const WORLD_TIMEZONES: ReadonlyArray<{ id: string; label: string; region: string }> = [
  { id: 'Asia/Shanghai', label: '北京 / 上海', region: 'UTC+8' },
  { id: 'Asia/Tokyo', label: '东京', region: 'UTC+9' },
  { id: 'Asia/Singapore', label: '新加坡', region: 'UTC+8' },
  { id: 'UTC', label: 'UTC 标准时间', region: 'UTC+0' },
  { id: 'Europe/London', label: '伦敦', region: 'Europe' },
  { id: 'Europe/Berlin', label: '法兰克福 / 柏林', region: 'Europe' },
  { id: 'America/New_York', label: '纽约 (美东)', region: 'US East' },
  { id: 'America/Los_Angeles', label: '旧金山 (美西)', region: 'US West' }
]
