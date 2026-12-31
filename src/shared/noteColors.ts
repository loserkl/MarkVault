/**
 * Shared semantic text/background/table-cell color presets and strict color validators.
 * Used across Tiptap marks, Markdown codec, table metadata, HTML sanitizer, and PDF/DOCX exports.
 */

export type NoteColorPresetId =
  | 'gray'
  | 'red'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'cyan'
  | 'blue'
  | 'purple'

export interface NoteColorPreset {
  id: NoteColorPresetId
  label: string
  /** Light-mode legible foreground hex written to inline style for external MD/HTML/PDF/DOCX compatibility. */
  fgHex: string
  /** Light-mode soft background hex written to inline style for external MD/HTML/PDF/DOCX compatibility. */
  bgHex: string
  /** Light-mode soft table cell fill hex written to inline style / DOCX shading. */
  cellBgHex: string
  /** Theme-adaptive CSS custom property for foreground swatches & rendering inside MarkVault. */
  fgVar: string
  /** Theme-adaptive CSS custom property for background swatches & rendering inside MarkVault. */
  bgVar: string
}

export const NOTE_COLOR_PRESETS: readonly NoteColorPreset[] = [
  {
    id: 'gray',
    label: '灰色',
    fgHex: '#64748b',
    bgHex: '#f1f5f9',
    cellBgHex: '#f1f5f9',
    fgVar: 'var(--mv-note-fg-gray)',
    bgVar: 'var(--mv-note-bg-gray)'
  },
  {
    id: 'red',
    label: '红色',
    fgHex: '#dc2626',
    bgHex: '#fee2e2',
    cellBgHex: '#fee2e2',
    fgVar: 'var(--mv-note-fg-red)',
    bgVar: 'var(--mv-note-bg-red)'
  },
  {
    id: 'orange',
    label: '橙色',
    fgHex: '#ea580c',
    bgHex: '#ffedd5',
    cellBgHex: '#ffedd5',
    fgVar: 'var(--mv-note-fg-orange)',
    bgVar: 'var(--mv-note-bg-orange)'
  },
  {
    id: 'yellow',
    label: '黄色',
    fgHex: '#b45309',
    bgHex: '#fef08a',
    cellBgHex: '#fef9c3',
    fgVar: 'var(--mv-note-fg-yellow)',
    bgVar: 'var(--mv-note-bg-yellow)'
  },
  {
    id: 'green',
    label: '绿色',
    fgHex: '#15803d',
    bgHex: '#dcfce7',
    cellBgHex: '#dcfce7',
    fgVar: 'var(--mv-note-fg-green)',
    bgVar: 'var(--mv-note-bg-green)'
  },
  {
    id: 'cyan',
    label: '青色',
    fgHex: '#0e7490',
    bgHex: '#cffafe',
    cellBgHex: '#cffafe',
    fgVar: 'var(--mv-note-fg-cyan)',
    bgVar: 'var(--mv-note-bg-cyan)'
  },
  {
    id: 'blue',
    label: '蓝色',
    fgHex: '#2563eb',
    bgHex: '#dbeafe',
    cellBgHex: '#dbeafe',
    fgVar: 'var(--mv-note-fg-blue)',
    bgVar: 'var(--mv-note-bg-blue)'
  },
  {
    id: 'purple',
    label: '紫色',
    fgHex: '#7c3aed',
    bgHex: '#ede9fe',
    cellBgHex: '#ede9fe',
    fgVar: 'var(--mv-note-fg-purple)',
    bgVar: 'var(--mv-note-bg-purple)'
  }
] as const

const PRESET_MAP = new Map<NoteColorPresetId, NoteColorPreset>(
  NOTE_COLOR_PRESETS.map((p) => [p.id, p])
)
const FG_HEX_TO_PRESET = new Map<string, NoteColorPresetId>(
  NOTE_COLOR_PRESETS.map((p) => [p.fgHex.toLowerCase(), p.id])
)
const BG_HEX_TO_PRESET = new Map<string, NoteColorPresetId>(
  NOTE_COLOR_PRESETS.flatMap((p) => [
    [p.bgHex.toLowerCase(), p.id],
    [p.cellBgHex.toLowerCase(), p.id]
  ])
)

const HEX3_RE = /^#([0-9a-f]{3})$/i
const HEX6_RE = /^#([0-9a-f]{6})$/i
const RGB_RE = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/i
const CELL_KEY_RE = /^\d{1,4},\d{1,3}$/

export function isNoteColorPresetId(value: unknown): value is NoteColorPresetId {
  return typeof value === 'string' && PRESET_MAP.has(value as NoteColorPresetId)
}

export function getNoteColorPreset(id: NoteColorPresetId): NoteColorPreset {
  return PRESET_MAP.get(id)!
}

/**
 * Parses `#rgb`, `#rrggbb`, or `rgb(r,g,b)` into canonical lowercase `#rrggbb`.
 * Returns null for invalid, transparent, or unsafe CSS strings.
 */
export function parseCssColorToHex6(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const m6 = HEX6_RE.exec(trimmed)
  if (m6) return `#${m6[1].toLowerCase()}`
  const m3 = HEX3_RE.exec(trimmed)
  if (m3) {
    const [r, g, b] = m3[1].toLowerCase()
    return `#${r}${r}${g}${g}${b}${b}`
  }
  const mRgb = RGB_RE.exec(trimmed)
  if (mRgb) {
    const parts = [Number(mRgb[1]), Number(mRgb[2]), Number(mRgb[3])]
    if (parts.some((n) => n < 0 || n > 255)) return null
    return `#${parts.map((n) => n.toString(16).padStart(2, '0')).join('')}`
  }
  return null
}

/**
 * Normalizes a persisted note color value: keeps valid semantic preset IDs,
 * maps exact preset hexes back to their semantic ID (when kind is specified),
 * and validates arbitrary custom CSS colors into `#rrggbb`.
 */
export function normalizeNoteColorValue(
  raw: unknown,
  kind?: 'fg' | 'bg'
): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const lower = trimmed.toLowerCase()
  if (isNoteColorPresetId(lower)) return lower
  const hex = parseCssColorToHex6(trimmed)
  if (!hex) return null
  if (kind === 'fg') return FG_HEX_TO_PRESET.get(hex) ?? hex
  if (kind === 'bg') return BG_HEX_TO_PRESET.get(hex) ?? hex
  return hex
}

export function resolveNoteFgColor(value: string | null | undefined): {
  preset: NoteColorPresetId | null
  hex: string
} | null {
  const norm = normalizeNoteColorValue(value, 'fg')
  if (!norm) return null
  if (isNoteColorPresetId(norm)) {
    return { preset: norm, hex: PRESET_MAP.get(norm)!.fgHex }
  }
  return { preset: null, hex: norm }
}

export function resolveNoteBgColor(
  value: string | null | undefined,
  mode: 'text' | 'cell' = 'text'
): {
  preset: NoteColorPresetId | null
  hex: string
} | null {
  const norm = normalizeNoteColorValue(value, 'bg')
  if (!norm) return null
  if (isNoteColorPresetId(norm)) {
    const preset = PRESET_MAP.get(norm)!
    return { preset: norm, hex: mode === 'cell' ? preset.cellBgHex : preset.bgHex }
  }
  return { preset: null, hex: norm }
}

/** Converts a preset ID or CSS color string to 6-char uppercase hex without `#` for docx runs/shading. */
export function resolveDocxHexColor(
  value: string | null | undefined,
  kind: 'fg' | 'bg' | 'cell'
): string | null {
  const resolved =
    kind === 'fg'
      ? resolveNoteFgColor(value)
      : resolveNoteBgColor(value, kind === 'cell' ? 'cell' : 'text')
  return resolved ? resolved.hex.slice(1).toUpperCase() : null
}

/** Resolves a theme-aware CSS color expression for UI swatch/indicator rendering. */
export function resolveUiColorPreview(
  value: string | null | undefined,
  kind: 'fg' | 'bg'
): string | null {
  const norm = normalizeNoteColorValue(value, kind)
  if (!norm) return null
  if (isNoteColorPresetId(norm)) {
    const preset = PRESET_MAP.get(norm)!
    return kind === 'fg' ? preset.fgVar : preset.bgVar
  }
  return norm
}

/** Builds a single merged `<span ...>` open tag carrying both semantic attributes and standard inline styles. */
export function buildColoredSpanOpenTag(
  fg: string | null | undefined,
  bg: string | null | undefined
): string | null {
  const resolvedFg = resolveNoteFgColor(fg)
  const resolvedBg = resolveNoteBgColor(bg, 'text')
  if (!resolvedFg && !resolvedBg) return null

  const attrs: string[] = []
  const styles: string[] = []
  if (resolvedFg) {
    if (resolvedFg.preset) attrs.push(`data-mv-color="${resolvedFg.preset}"`)
    styles.push(`color:${resolvedFg.hex}`)
  }
  if (resolvedBg) {
    if (resolvedBg.preset) attrs.push(`data-mv-bg="${resolvedBg.preset}"`)
    styles.push(`background-color:${resolvedBg.hex}`)
  }
  attrs.push(`style="${styles.join(';')}"`)
  return `<span ${attrs.join(' ')}>`
}

/** Parses an inline `<span ...>` tag string for MarkVault or generic CSS foreground/background colors. */
export function parseColoredSpanOpenTag(tag: string): {
  fg: string | null
  bg: string | null
} {
  const dataFg = /\bdata-mv-color\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]
  const dataBg = /\bdata-mv-bg\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]
  const styleRaw = /\bstyle\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1] ?? ''
  const styleFg = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(styleRaw)?.[1]
  const styleBg = /(?:^|;)\s*background(?:-color)?\s*:\s*([^;]+)/i.exec(styleRaw)?.[1]
  return {
    fg: normalizeNoteColorValue(dataFg ?? styleFg, 'fg'),
    bg: normalizeNoteColorValue(dataBg ?? styleBg, 'bg')
  }
}

/** Updates or wraps raw Markdown text with color/background `<span>` (used by Source/CodeMirror mode). */
export function applyColorToMarkdownSnippet(
  rawText: string,
  patch: { fg?: string | null; bg?: string | null }
): string {
  const outer = /^(\s*)(<span\b[^>]*>)([\s\S]*?)(<\/span>)(\s*)$/i.exec(rawText)
  if (outer && !outer[3].includes('<span')) {
    const existing = parseColoredSpanOpenTag(outer[2])
    const nextFg = patch.fg !== undefined ? patch.fg : existing.fg
    const nextBg = patch.bg !== undefined ? patch.bg : existing.bg
    const open = buildColoredSpanOpenTag(nextFg, nextBg)
    return open ? `${outer[1]}${open}${outer[3]}</span>${outer[5]}` : `${outer[1]}${outer[3]}${outer[5]}`
  }
  const open = buildColoredSpanOpenTag(patch.fg ?? null, patch.bg ?? null)
  if (!open) return rawText
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(rawText)
  if (!m || !m[2]) return rawText
  return `${m[1]}${open}${m[2]}</span>${m[3]}`
}

export function parseCellBgMap(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const out: Record<string, string> = {}
  let count = 0
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!CELL_KEY_RE.test(key)) continue
    const norm = normalizeNoteColorValue(val, 'bg')
    if (!norm) continue
    out[key] = norm
    count++
  }
  return count > 0 ? out : undefined
}

/**
 * Strips inline Markdown & HTML formatting wrappers from a raw Markdown snippet
 * (used by "清除格式" in Source/Split CodeMirror mode) while preserving plain text,
 * Markdown images `![alt](url)`, `[[WikiLinks]]`, and line breaks.
 */
export function stripInlineFormattingFromMarkdown(rawText: string): string {
  if (!rawText) return rawText
  let out = rawText
  for (let pass = 0; pass < 4; pass++) {
    const prev = out
    out = out
      .replace(/<span\b[^>]*>([\s\S]*?)<\/span>/gi, '$1')
      .replace(
        /<(u|ins|mark|b|strong|i|em|s|del)\b[^>]*>([\s\S]*?)<\/\1>/gi,
        '$2'
      )
      .replace(/(^|[^!])\[([^\]\n]+)\]\((?:[^()\s]+|\([^()\s]*\))+(?:\s+["'][^"']*["'])?\)/g, '$1$2')
      .replace(/\*\*([^\n*][\s\S]*?[^\n*]|[^\s*])\*\*/g, '$1')
      .replace(/__([^\n_][\s\S]*?[^\n_]|[^\s_])__/g, '$1')
      .replace(/~~([^\n~][\s\S]*?[^\n~]|[^\s~])~~/g, '$1')
      .replace(/==([^\n=][\s\S]*?[^\n=]|[^\s=])==/g, '$1')
      .replace(/(^|[^*])\*([^\s*](?:[^\n*]*?[^\s*])?)\*(?!\*)/g, '$1$2')
      .replace(/`([^`\n]+)`/g, '$1')
    if (out === prev) break
  }
  return out
}

export interface MarkdownFormatBrushSpec {
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  highlight?: boolean
  code?: boolean
  textColor?: string | null
  textBg?: string | null
}

/**
 * Extracts inline Markdown / HTML style flags from a selected Markdown snippet
 * so Source/Split CodeMirror mode can capture a Format Brush payload.
 */
export function extractFormatBrushFromMarkdown(rawText: string): MarkdownFormatBrushSpec {
  const trimmed = rawText.trim()
  if (!trimmed) return {}
  if (/^`[^`\n]+`$/.test(trimmed)) {
    return { code: true }
  }
  const spanMatch = /<span\b[^>]*>/i.exec(trimmed)
  const parsedColor = spanMatch ? parseColoredSpanOpenTag(spanMatch[0]) : { fg: null, bg: null }
  const withoutBold = trimmed
    .replace(/\*\*([^\n*][\s\S]*?[^\n*]|[^\s*])\*\*/g, '$1')
    .replace(/__([^\n_][\s\S]*?[^\n_]|[^\s_])__/g, '$1')
  return {
    bold: /\*\*([^\n*][\s\S]*?[^\n*]|[^\s*])\*\*|__([^\n_][\s\S]*?[^\n_]|[^\s_])__|<(?:strong|b)\b/i.test(
      trimmed
    ),
    italic: /(?:^|[^*])\*([^\s*](?:[^\n*]*?[^\s*])?)\*(?!\*)|<(?:em|i)\b/i.test(withoutBold),
    underline: /<(?:u|ins)\b/i.test(trimmed),
    strike: /~~([^\n~][\s\S]*?[^\n~]|[^\s~])~~|<(?:s|del)\b/i.test(trimmed),
    highlight: /==([^\n=][\s\S]*?[^\n=]|[^\s=])==|<mark\b/i.test(trimmed),
    textColor: parsedColor.fg,
    textBg: parsedColor.bg
  }
}

/**
 * Applies a captured Format Brush style onto a raw Markdown text selection
 * using standard GFM / inline HTML syntax.
 */
export function applyFormatBrushToMarkdown(
  rawText: string,
  brush: MarkdownFormatBrushSpec
): string {
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(rawText)
  if (!match || !match[2]) return rawText
  let core = stripInlineFormattingFromMarkdown(match[2])
  if (!core) return rawText
  if (brush.code) {
    core = `\`${core.replace(/`/g, '')}\``
  } else {
    if (brush.textColor || brush.textBg) {
      core = applyColorToMarkdownSnippet(core, {
        fg: brush.textColor ?? null,
        bg: brush.textBg ?? null
      })
    }
    if (brush.underline) core = `<u>${core}</u>`
    if (brush.highlight) core = `==${core}==`
    if (brush.strike) core = `~~${core}~~`
    if (brush.italic) core = `*${core}*`
    if (brush.bold) core = `**${core}**`
  }
  return `${match[1]}${core}${match[3]}`
}
