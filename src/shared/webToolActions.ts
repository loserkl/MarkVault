import { isSameAsHomepageUrl } from './pluginCandidateHelpers'

export interface WebToolActionDescriptor {
  id: string
  actionLabel: string
  drawerTitle: string
  localFallbackId?: string
  localFallbackLabel?: string
}

export const WEB_TOOL_ACTION_META: Record<string, WebToolActionDescriptor> = {
  'web.crontab-guru': {
    id: 'web.crontab-guru',
    actionLabel: '保存调度说明',
    drawerTitle: '保存 Cron 调度说明',
    localFallbackId: 'builtin.cron-tool',
    localFallbackLabel: '打开本地 Cron 工具'
  },
  'web.excalidraw': {
    id: 'web.excalidraw',
    actionLabel: '保存画板资料',
    drawerTitle: '保存 Excalidraw 画板资料'
  },
  'web.it-tools': {
    id: 'web.it-tools',
    actionLabel: '收藏这个工具',
    drawerTitle: '收藏 IT-Tools 子工具入口',
    localFallbackId: 'builtin.dev-toolbox',
    localFallbackLabel: '打开本地开发工具箱'
  },
  'web.youdao-translate': {
    id: 'web.youdao-translate',
    actionLabel: '保存双语摘录',
    drawerTitle: '保存双语翻译摘录'
  },
  'web.simplepdf': {
    id: 'web.simplepdf',
    actionLabel: '归档处理后的 PDF',
    drawerTitle: '归档已填写的 PDF 文档'
  },
  'web.squoosh': {
    id: 'web.squoosh',
    actionLabel: '比较并插图',
    drawerTitle: '比较压缩前后并插入成品图',
    localFallbackId: 'builtin.image-studio',
    localFallbackLabel: '打开本地图片压缩工坊'
  },
  'web.photopea': {
    id: 'web.photopea',
    actionLabel: '保存设计素材',
    drawerTitle: '保存预览图与可选 PSD 工程'
  },
  'web.world-time-buddy': {
    id: 'web.world-time-buddy',
    actionLabel: '记录会议时间',
    drawerTitle: '换算并记录跨时区会议时间',
    localFallbackId: 'builtin.calc-converter',
    localFallbackLabel: '打开本地计算与换算'
  },
  'web.desmos': {
    id: 'web.desmos',
    actionLabel: '记录函数图',
    drawerTitle: '记录函数表达式、参数与图像'
  },
  'web.quickref': {
    id: 'web.quickref',
    actionLabel: '保存速查条目',
    drawerTitle: '保存速查命令代码块'
  },
  'web.caniuse': {
    id: 'web.caniuse',
    actionLabel: '保存兼容性结论',
    drawerTitle: '记录浏览器兼容性核验结论'
  },
  'web.unicode-lookup': {
    id: 'web.unicode-lookup',
    actionLabel: '保存字符说明',
    drawerTitle: '解析并保存 Unicode 字符码位'
  },
  'web.lucide': {
    id: 'web.lucide',
    actionLabel: '添加图标规范',
    drawerTitle: '添加 Lucide 图标设计规范'
  },
  'web.cyberchef': {
    id: 'web.cyberchef',
    actionLabel: '记录转换步骤',
    drawerTitle: '记录 CyberChef 转换步骤与摘要'
  },
  'web.transform-tools': {
    id: 'web.transform-tools',
    actionLabel: '收下类型声明',
    drawerTitle: '保存类型声明与可选示例',
    localFallbackId: 'builtin.code-gen',
    localFallbackLabel: '打开本地 JSON 转代码'
  },
  'web.mermaid-live': {
    id: 'web.mermaid-live',
    actionLabel: '插入可编辑图',
    drawerTitle: '校验并插入可编辑 Mermaid 源码',
    localFallbackId: 'builtin.diagram-tool',
    localFallbackLabel: '打开本地流程图工具'
  },
  'web.json-crack': {
    id: 'web.json-crack',
    actionLabel: '记录数据结构',
    drawerTitle: '保存结构图与脱敏字段类型'
  },
  'web.svgomg': {
    id: 'web.svgomg',
    actionLabel: '核对优化结果',
    drawerTitle: '静态核对 SVG 优化前后 viewBox 与体积'
  },
  'web.sqlime': {
    id: 'web.sqlime',
    actionLabel: '保存查询示例',
    drawerTitle: '保存 SQLite 查询语句与结果表'
  },
  'web.table-convert': {
    id: 'web.table-convert',
    actionLabel: '带回转换结果',
    drawerTitle: '按格式带回表格转换结果',
    localFallbackId: 'builtin.table-paste',
    localFallbackLabel: '打开本地表格快贴'
  },
  'web.regex101': {
    id: 'web.regex101',
    actionLabel: '保存匹配样例',
    drawerTitle: '保存正则模式、标志、方言与样例',
    localFallbackId: 'builtin.regex-lab',
    localFallbackLabel: '在本机正则实验室复核'
  },
  'web.tailwind-play': {
    id: 'web.tailwind-play',
    actionLabel: '保存界面样例',
    drawerTitle: '保存界面预览图、HTML/CSS 与分享链接'
  }
}

export function getWebToolActionMeta(pluginId: string): WebToolActionDescriptor | null {
  return WEB_TOOL_ACTION_META[pluginId] ?? null
}

// 1. Crontab Guru (5-field vs 6-field guard)
export function analyzeWebCronExpression(expr: string): {
  ok: boolean
  fieldCount: number
  isSixField: boolean
  error?: string
  normalized: string
} {
  const normalized = expr.trim().replace(/\s+/g, ' ')
  if (!normalized) {
    return { ok: false, fieldCount: 0, isSixField: false, error: '请先粘贴 5 字段 Cron 表达式（分 时 日 月 周）', normalized }
  }
  const parts = normalized.split(' ')
  if (parts.length === 6) {
    return {
      ok: false,
      fieldCount: 6,
      isSixField: true,
      error: '检测到 6 字段表达式（含秒位），Crontab.guru 仅按 5 字段解释。请改用支持秒位的本地 Cron 工具以免写出错误说明。',
      normalized
    }
  }
  if (parts.length !== 5) {
    return {
      ok: false,
      fieldCount: parts.length,
      isSixField: false,
      error: `当前共 ${parts.length} 个字段，标准 Crontab 需 5 个字段（分 时 日 月 周）`,
      normalized
    }
  }
  return { ok: true, fieldCount: 5, isSixField: false, normalized }
}

// 2. World Time Buddy local timezone conversion (exact wall-clock + UTC offset)
export interface TimezoneMeetingRow {
  timezone: string
  label: string
  dateStr: string
  timeStr: string
  utcOffset: string
  formattedLine: string
}

function getTimeZoneOffsetMinutes(date: Date, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  })
  const parts = dtf.formatToParts(date)
  const map: Record<string, number> = {}
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = Number(p.value)
  }
  const hour = map.hour === 24 ? 0 : map.hour
  const asUtc = Date.UTC(map.year, map.month - 1, map.day, hour, map.minute, map.second)
  return Math.round((asUtc - date.getTime()) / 60_000)
}

function formatUtcOffset(offsetMinutes: number): string {
  const sign = offsetMinutes >= 0 ? '+' : '-'
  const abs = Math.abs(offsetMinutes)
  const h = String(Math.floor(abs / 60)).padStart(2, '0')
  const m = String(abs % 60).padStart(2, '0')
  return `UTC${sign}${h}:${m}`
}

export function resolveWallClockToUtcDate(dateStr: string, timeStr: string, timeZone: string): Date | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim())
  const tm = /^(\d{1,2}):(\d{2})$/.exec(timeStr.trim())
  if (!dm || !tm) return null
  const year = Number(dm[1])
  const month = Number(dm[2])
  const day = Number(dm[3])
  const hour = Number(tm[1])
  const minute = Number(tm[2])
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null
  }
  const naiveUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0)
  try {
    // 2-pass fixed-point iteration handles DST boundaries cleanly
    let offset = getTimeZoneOffsetMinutes(new Date(naiveUtcMs), timeZone)
    let utcDate = new Date(naiveUtcMs - offset * 60_000)
    const offset2 = getTimeZoneOffsetMinutes(utcDate, timeZone)
    if (offset2 !== offset) {
      utcDate = new Date(naiveUtcMs - offset2 * 60_000)
    }
    return utcDate
  } catch {
    return null
  }
}

export function convertMeetingTimezones(params: {
  baseDate: string
  baseTime: string
  baseTimezone: string
  zones: Array<{ timezone: string; label: string }>
}): { ok: true; rows: TimezoneMeetingRow[] } | { ok: false; error: string } {
  const instant = resolveWallClockToUtcDate(params.baseDate, params.baseTime, params.baseTimezone)
  if (!instant) {
    return { ok: false, error: '请输入有效的基准日期（YYYY-MM-DD）、时间（HH:mm）与时区' }
  }
  const rows: TimezoneMeetingRow[] = []
  for (const z of params.zones) {
    try {
      const dtf = new Intl.DateTimeFormat('en-CA', {
        timeZone: z.timezone,
        hour12: false,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
      })
      const parts = dtf.formatToParts(instant)
      const map: Record<string, string> = {}
      for (const p of parts) {
        if (p.type !== 'literal') map[p.type] = p.value
      }
      const hh = map.hour === '24' ? '00' : map.hour
      const dateStr = `${map.year}-${map.month}-${map.day}`
      const timeStr = `${hh}:${map.minute}`
      const utcOffset = formatUtcOffset(getTimeZoneOffsetMinutes(instant, z.timezone))
      rows.push({
        timezone: z.timezone,
        label: z.label,
        dateStr,
        timeStr,
        utcOffset,
        formattedLine: `- **${z.label}**（\`${z.timezone}\`）：${dateStr} ${timeStr}（${utcOffset}）`
      })
    } catch {
      return { ok: false, error: `无法识别时区：${z.timezone}` }
    }
  }
  return { ok: true, rows }
}

// 3. Unicode character code point decomposer
export interface UnicodeCharEntry {
  index: number
  char: string
  codePointHex: string
  jsEscape: string
  cssEscape: string
  note: string
}

const KNOWN_SPECIAL_UNICODE: Record<number, string> = {
  0x0009: '水平制表符 (TAB)',
  0x000a: '换行符 (LF)',
  0x000d: '回车符 (CR)',
  0x0020: '普通空格 (SPACE)',
  0x00a0: '不换行空格 (NO-BREAK SPACE)',
  0x0301: '组合尖音符 (COMBINING ACUTE ACCENT)',
  0x200b: '零宽空格 (ZERO WIDTH SPACE)',
  0x200c: '零宽非连接符 (ZWNJ)',
  0x200d: '零宽连接符 (ZWJ)',
  0x2028: '行分隔符 (LINE SEPARATOR)',
  0x3000: '全角空格 (IDEOGRAPHIC SPACE)',
  0xfeff: '字节顺序标记 / BOM (ZWNBSP)'
}

export function decomposeUnicodeString(input: string): UnicodeCharEntry[] {
  const chars = Array.from(input)
  return chars.map((ch, idx) => {
    const cp = ch.codePointAt(0) ?? 0
    const hex = cp.toString(16).toUpperCase().padStart(4, '0')
    const codePointHex = `U+${hex}`
    const jsEscape = cp <= 0xffff ? `\\u${hex}` : `\\u{${cp.toString(16).toUpperCase()}}`
    const cssEscape = `\\${cp.toString(16).toUpperCase()}`
    let note = KNOWN_SPECIAL_UNICODE[cp] ?? ''
    if (!note && cp >= 0x0300 && cp <= 0x036f) note = '组合变音符号 (Combining Mark)'
    if (!note && (cp < 0x20 || (cp >= 0x7f && cp <= 0x9f))) note = '控制字符'
    return {
      index: idx + 1,
      char: ch,
      codePointHex,
      jsEscape,
      cssEscape,
      note
    }
  })
}

// 4. SVGOMG static SVG inspector (viewBox / width / height / bytes)
export interface SvgStaticMetrics {
  fileName: string
  bytes: number
  width: string | null
  height: string | null
  viewBox: string | null
  validSvg: boolean
}

export function analyzeSvgStatic(svgText: string, fileName = 'icon.svg'): SvgStaticMetrics {
  const bytes = new TextEncoder().encode(svgText).length
  const svgTagMatch = /<svg\b([^>]*)>/i.exec(svgText)
  if (!svgTagMatch) {
    return { fileName, bytes, width: null, height: null, viewBox: null, validSvg: false }
  }
  const attrs = svgTagMatch[1]
  const pick = (name: string): string | null => {
    const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i')
    const m = re.exec(attrs)
    return m ? (m[1] ?? m[2] ?? '').trim() : null
  }
  return {
    fileName,
    bytes,
    width: pick('width'),
    height: pick('height'),
    viewBox: pick('viewBox'),
    validSvg: true
  }
}

export function compareSvgOptimization(
  optimized: SvgStaticMetrics,
  original?: SvgStaticMetrics | null
): {
  viewBoxChanged: boolean
  viewBoxMissing: boolean
  savingsPercent: number | null
  deltaBytes: number | null
  summaryLines: string[]
} {
  const viewBoxMissing = !optimized.viewBox
  const viewBoxChanged = Boolean(original && (original.viewBox ?? '') !== (optimized.viewBox ?? ''))
  let savingsPercent: number | null = null
  let deltaBytes: number | null = null
  if (original && original.bytes > 0) {
    deltaBytes = original.bytes - optimized.bytes
    savingsPercent = Math.round((deltaBytes / original.bytes) * 1000) / 10
  }
  const summaryLines: string[] = []
  if (original) {
    summaryLines.push(
      `- 原始文件（\`${original.fileName}\`）：${original.bytes} B · viewBox: \`${original.viewBox ?? '缺失'}\` · 尺寸: ${original.width ?? '—'} × ${original.height ?? '—'}`
    )
  }
  summaryLines.push(
    `- 优化文件（\`${optimized.fileName}\`）：${optimized.bytes} B · viewBox: \`${optimized.viewBox ?? '缺失'}\` · 尺寸: ${optimized.width ?? '—'} × ${optimized.height ?? '—'}`
  )
  if (savingsPercent !== null && deltaBytes !== null) {
    summaryLines.push(
      deltaBytes >= 0
        ? `- 体积变化：减少 **${deltaBytes} B（${savingsPercent}%）**`
        : `- 体积变化：增加 **${Math.abs(deltaBytes)} B（+${Math.abs(savingsPercent)}%）**（优化后体积更大）`
    )
  }
  if (viewBoxMissing) {
    summaryLines.push('- ⚠️ 注意：优化后的 SVG 缺少 `viewBox` 属性，在笔记中缩放时可能发生裁切。')
  } else if (viewBoxChanged && original) {
    summaryLines.push(
      `- ⚠️ 注意：\`viewBox\` 发生变化（原 \`${original.viewBox ?? '缺失'}\` → 现 \`${optimized.viewBox}\`），请确认视觉边界。`
    )
  }
  return { viewBoxChanged, viewBoxMissing, savingsPercent, deltaBytes, summaryLines }
}

// 5. JSON Crack schema-only extractor (strips all sample values!)
export interface JsonSchemaFieldRow {
  path: string
  types: string[]
}

export function extractJsonSchemaOnly(jsonText: string): { ok: true; fields: JsonSchemaFieldRow[] } | { ok: false; error: string } {
  let parsed: unknown
  try {
    parsed = JSON.parse(jsonText)
  } catch (err) {
    return { ok: false, error: `JSON 语法无效：${err instanceof Error ? err.message : String(err)}` }
  }
  const byPath = new Map<string, Set<string>>()
  const record = (p: string, t: string) => {
    const set = byPath.get(p) ?? new Set<string>()
    set.add(t)
    byPath.set(p, set)
  }
  const walk = (node: unknown, prefix: string, depth: number) => {
    if (depth > 8) return
    if (node === null) {
      record(prefix || '$', 'null')
      return
    }
    if (Array.isArray(node)) {
      record(prefix || '$', 'array')
      const itemPath = prefix ? `${prefix}[]` : '$[]'
      for (const item of node.slice(0, 50)) {
        walk(item, itemPath, depth + 1)
      }
      return
    }
    if (typeof node === 'object') {
      if (prefix) record(prefix, 'object')
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        const nextPath = prefix ? `${prefix}.${k}` : k
        walk(v, nextPath, depth + 1)
      }
      return
    }
    record(prefix || '$', typeof node)
  }
  walk(parsed, '', 0)
  return {
    ok: true,
    fields: Array.from(byPath.entries()).map(([p, set]) => ({ path: p, types: Array.from(set) }))
  }
}

// 6. Mermaid Live syntax pre-check
const MERMAID_HEADER_RE =
  /^\s*(?:graph|flowchart|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|gantt|pie|gitGraph|journey|mindmap|timeline|quadrantChart|requirementDiagram|xychart-beta|C4Context|C4Container|C4Component|C4Dynamic|sankey-beta|block-beta)\b/i

export function validateMermaidSource(source: string): { ok: true; cleaned: string } | { ok: false; error: string } {
  const cleaned = source.replace(/\r\n?/g, '\n').trim()
  if (!cleaned) return { ok: false, error: '请先粘贴 Mermaid 源码' }
  const nonCommentLines = cleaned
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('%%'))
  if (nonCommentLines.length === 0) return { ok: false, error: '源码仅包含注释，无有效图表语句' }
  if (!MERMAID_HEADER_RE.test(nonCommentLines[0])) {
    return {
      ok: false,
      error: `第 1 行「${nonCommentLines[0].slice(0, 32)}」不是已知的 Mermaid 图表类型声明（如 flowchart TD / sequenceDiagram）`
    }
  }
  if (nonCommentLines.length < 2) {
    return { ok: false, error: '图表仅有类型声明，缺少节点或关系定义（不完整语法不会写入空图）' }
  }
  // Check basic unclosed brackets/quotes per line
  for (let i = 0; i < nonCommentLines.length; i++) {
    const line = nonCommentLines[i]
    const quotes = (line.match(/"/g) || []).length
    if (quotes % 2 !== 0) {
      return { ok: false, error: `第 ${i + 1} 行存在未闭合的双引号：${line.slice(0, 40)}` }
    }
  }
  return { ok: true, cleaned }
}

// 7. Squoosh compression comparison
export function formatSquooshComparison(params: {
  originalBytes?: number
  compressedBytes: number
  originalDims?: string
  compressedDims?: string
  format: string
}): {
  largerThanOriginal: boolean
  savedPercent: number | null
  summary: string
} {
  const { originalBytes, compressedBytes, originalDims, compressedDims, format } = params
  if (!originalBytes || originalBytes <= 0) {
    return {
      largerThanOriginal: false,
      savedPercent: null,
      summary: `成品格式 ${format.toUpperCase()} · 大小 ${(compressedBytes / 1024).toFixed(1)} KiB${compressedDims ? ` · 尺寸 ${compressedDims}` : ''}`
    }
  }
  const diff = originalBytes - compressedBytes
  const savedPercent = Math.round((diff / originalBytes) * 1000) / 10
  const largerThanOriginal = compressedBytes > originalBytes
  const sizePart = largerThanOriginal
    ? `体积反而增大 ${Math.abs(savedPercent)}%（${(originalBytes / 1024).toFixed(1)} KiB → ${(compressedBytes / 1024).toFixed(1)} KiB）`
    : `减少 ${savedPercent}%（${(originalBytes / 1024).toFixed(1)} KiB → ${(compressedBytes / 1024).toFixed(1)} KiB）`
  const dimPart =
    originalDims && compressedDims && originalDims !== compressedDims
      ? ` · 尺寸 ${originalDims} → ${compressedDims}`
      : compressedDims
        ? ` · 尺寸 ${compressedDims}`
        : ''
  return {
    largerThanOriginal,
    savedPercent,
    summary: `成品格式 ${format.toUpperCase()} · ${sizePart}${dimPart}`
  }
}

// 8. CyberChef sensitive share link check
export function inspectCyberChefShareUrl(url: string): {
  hasEmbeddedData: boolean
  detail: string
} {
  try {
    const parsed = new URL(url.trim())
    const hash = parsed.hash || ''
    const search = parsed.search || ''
    const combined = `${search}${hash}`
    const hasInput = /(?:^|[#?&])input=/i.test(combined)
    const hasRecipe = /(?:^|[#?&])recipe=/i.test(combined)
    if (hasInput) {
      return { hasEmbeddedData: true, detail: '链接片段中包含 input= 原始输入数据，请确认不包含敏感内容后再保存' }
    }
    if (hasRecipe || search.length > 1 || hash.length > 1) {
      return { hasEmbeddedData: true, detail: '链接包含查询参数或配方片段，请确认内容可公开记录' }
    }
    return { hasEmbeddedData: false, detail: '' }
  } catch {
    return { hasEmbeddedData: false, detail: '' }
  }
}

// 9. Regex101 flavor compatibility with JS / local RegexLab
export function isJsCompatibleRegexFlavor(flavor: string): boolean {
  return /^(?:javascript|ecmascript|js)$/i.test(flavor.trim())
}

// 10. TableConvert format validation & packaging
export function formatTableConvertOutput(params: {
  raw: string
  format: 'markdown' | 'csv' | 'latex'
}): { ok: true; markdown: string; warning?: string } | { ok: false; error: string } {
  const trimmed = params.raw.replace(/\r\n?/g, '\n').trim()
  if (!trimmed) return { ok: false, error: '请先粘贴转换后的表格内容' }
  if (params.format === 'latex') {
    return { ok: true, markdown: `\`\`\`latex\n${trimmed}\n\`\`\`` }
  }
  if (params.format === 'csv') {
    return { ok: true, markdown: `\`\`\`csv\n${trimmed}\n\`\`\`` }
  }
  // Markdown table column consistency check
  const lines = trimmed.split('\n').filter((l) => l.trim().length > 0)
  const counts = lines.map((line) => {
    const stripped = line.trim().replace(/^\|/, '').replace(/\|$/, '')
    return stripped.split(/(?<!\\)\|/).length
  })
  const expected = counts[0]
  const mismatchIdx = counts.findIndex((c) => c !== expected)
  if (expected < 1 || lines.length < 2) {
    return { ok: false, error: '内容不像有效的 Markdown 表格（至少需要表头行与分隔行）' }
  }
  if (mismatchIdx >= 0) {
    return {
      ok: false,
      error: `第 ${mismatchIdx + 1}行列数为 ${counts[mismatchIdx]}，与表头 ${expected} 列不一致，请核对后再写入`
    }
  }
  return { ok: true, markdown: trimmed }
}

// 11. SQLime query + optional schema + optional result rows formatter
export function formatSqlimeExcerpt(params: {
  sql: string
  schema?: string
  resultText?: string
  includeResult: boolean
}): { ok: true; markdown: string; resultRowCount: number } | { ok: false; error: string } {
  const sql = params.sql.trim()
  if (!sql) return { ok: false, error: '请先粘贴 SQL 查询语句' }
  const blocks: string[] = ['### SQLite 查询示例']
  if (params.schema?.trim()) {
    blocks.push('', '#### 表结构', '', '```sql', params.schema.trim(), '```')
  }
  blocks.push('', '#### 查询语句', '', '```sql', sql, '```')

  let resultRowCount = 0
  if (params.includeResult && params.resultText?.trim()) {
    const lines = params.resultText
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
    if (lines.length > 0) {
      // Parse tab, comma, pipe, or key=value lines gracefully
      if (lines[0].includes('\t') || lines[0].includes('|') || lines[0].includes(',')) {
        const sep = lines[0].includes('\t') ? '\t' : lines[0].includes('|') ? '|' : ','
        const splitRow = (line: string) =>
          line
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split(sep)
            .map((c) => c.trim().replace(/\|/g, '\\|'))
        const headers = splitRow(lines[0])
        const dataLines = lines.slice(1).filter((l) => !/^[\s|:-]+$/.test(l))
        resultRowCount = dataLines.length
        const tableLines = [
          `| ${headers.join(' | ')} |`,
          `| ${headers.map(() => '---').join(' | ')} |`,
          ...dataLines.map((l) => {
            const cells = splitRow(l)
            while (cells.length < headers.length) cells.push('')
            return `| ${cells.slice(0, headers.length).join(' | ')} |`
          })
        ]
        blocks.push('', `#### 查询结果（共 ${resultRowCount} 行）`, '', ...tableLines)
      } else {
        resultRowCount = lines.length
        blocks.push('', `#### 查询结果（共 ${resultRowCount} 行）`, '', '```text', ...lines, '```')
      }
    }
  }
  return { ok: true, markdown: blocks.join('\n'), resultRowCount }
}

// 12. IT-Tools sub-tool local alternative matcher
export function matchItToolsLocalFallback(url: string, label: string): { pluginId: string; name: string } | null {
  const hay = `${url} ${label}`.toLowerCase()
  if (/cron/.test(hay)) return { pluginId: 'builtin.cron-tool', name: '本地 Cron 表达式工具' }
  if (/jwt/.test(hay)) return { pluginId: 'builtin.jwt-inspector', name: '本地 JWT 令牌解析' }
  if (/json/.test(hay)) return { pluginId: 'builtin.json-workbench', name: '本地 JSON 工具' }
  if (/regex|regexp/.test(hay)) return { pluginId: 'builtin.regex-lab', name: '本地正则实验室' }
  if (/hash|sha|md5|bcrypt|hmac|encrypt|aes|password|token/.test(hay))
    return { pluginId: 'builtin.password-crypto', name: '本地密码与加解密' }
  if (/url|cidr|ipv4|subnet|http/.test(hay)) return { pluginId: 'builtin.net-url-studio', name: '本地网络与链接' }
  if (/color|hex|rgb|hsl/.test(hay)) return { pluginId: 'builtin.color-studio', name: '本地配色与取色板' }
  if (/qr/.test(hay)) return { pluginId: 'builtin.qr-tool', name: '本地二维码工具' }
  if (/base64|timestamp|date|time|uuid|ulid|encode|decode/.test(hay))
    return { pluginId: 'builtin.dev-toolbox', name: '本地开发工具箱' }
  return null
}

// Helper for homepage vs deep-page source footer
export function formatWebSourceFooter(url: string, homepageUrl: string, label?: string): string {
  const trimmed = url.trim()
  if (!trimmed) return ''
  const isHome = isSameAsHomepageUrl(trimmed, homepageUrl)
  const display = label?.trim() || (isHome ? '站点首页来源' : '原始页面链接')
  return isHome ? `- 来源（站点主页）：[${display}](${trimmed})` : `- 来源：[${display}](${trimmed})`
}
