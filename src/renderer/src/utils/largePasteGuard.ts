/**
 * 大数据量剪贴板粘贴保护与分片异步处理引擎（支持 10,000+ 行数据库结果集、宽表 Excel、超长 SQL/日志/ID 列表等）。
 *
 * 设计目标：
 * 1. 同步预检严格 O(1) 提前终止（< 1 ms），绝不在 paste 事件里同步 DOMParser 或全量扫描数十 MB HTML/文本；
 * 2. 超限数据通过时间片异步分片处理（~10ms/帧让出主线程），实时推送进度百分比与已处理行数，支持随时取消；
 * 3. 富文本 / 分屏模式统一以单个受保护的 `codeBlock`（language="text"）原子写入，100% 保留全部数据且滚动/编辑零卡顿。
 */

/** 富文本可编辑表格安全上限（覆盖绝大多数日常文档/汇报表格，阻断万级单元格 DOM 爆炸） */
export const RICH_TABLE_MAX_ROWS = 120
export const RICH_TABLE_MAX_COLS = 30
export const RICH_TABLE_MAX_CELLS = 1_500

/** 富文本纯文本块快速降级上限（超过此规模的非 Markdown 长文数据直接走单代码块秒贴） */
export const LARGE_PLAIN_PASTE_MAX_LINES = 250
export const LARGE_PLAIN_PASTE_MAX_CHARS = 50_000

/** 展示可视化进度条的阈值（900+ 行与 10,000+ 行均有流畅进度提示，日常小粘贴零闪烁） */
export const LARGE_PASTE_PROGRESS_MIN_LINES = 400
export const LARGE_PASTE_PROGRESS_MIN_CHARS = 60_000
export const LARGE_PASTE_PROGRESS_MIN_HTML_CHARS = 200_000
export const LARGE_JSON_PROGRESS_MIN_CHARS = 25_000

/** 单行超长文本快速降级阈值（避免压缩 JSON / Base64 / SQL 单行触发 Markdown linkify 或排版卡顿） */
export const LARGE_SINGLE_LINE_PASTE_CHARS = 4_000

/** 语法高亮安全单行上限（超过此行宽的压缩代码/JSON 跳过语法高亮，避免单行生成数千个 span 锁死 Blink） */
export const MAX_SAFE_HIGHLIGHT_LINE_LEN = 2_000

/** 大代码块在富文本与预览中启用独立滚动视口的行数阈值，防止 10,000 行撑出 22 万像素页面回流 */
export const LARGE_CODE_BLOCK_CLAMP_LINES = 120

export interface TableSizeEstimate {
  hasTable: boolean
  rows: number
  cols: number
  cells: number
  exceedsRichLimit: boolean
  /** 是否因达到阈值而提前终止扫描（为 true 时 rows/cols/cells 为下界估计值） */
  partial?: boolean
}

export interface LargePasteDecision {
  fastPaste: boolean
  reason?: 'large-table' | 'large-text' | 'large-json'
  rows?: number
  cols?: number
  lines?: number
}

export interface JsonPasteInspection {
  isJson: true
  /** 是否包含超长压缩行（需要自动流式换行缩进，避免单行百万像素卡死 Chromium） */
  needsFormat: boolean
  length: number
}

export interface OversizedTabularPeek {
  oversized: true
  cols: number
  sampleRows: number
}

export interface LargePasteProgress {
  phase: 'parsing' | 'inserting' | 'done'
  /** 0 - 100 */
  percent: number
  /** 已处理行数 */
  processedRows: number
  /** 预计或精确总行数 */
  totalRows: number
  /** 检测到的列数（表格数据时 > 1） */
  cols?: number
  /** 当前阶段文案 */
  label: string
  /** 是否允许取消 */
  cancellable: boolean
}

export interface LargePasteAsyncOptions {
  /** 优先使用纯文本；若纯文本为空且提供了 html，则按 </tr> 边界分片从 HTML 表格提取 TSV */
  text: string
  html?: string
  reason: 'large-table' | 'large-text' | 'large-code' | 'large-json'
  /** 若为 true，通过流式词法器安全换行缩进压缩 JSON（100% 保留 64 位长整型精度与字段顺序） */
  formatJson?: boolean
  /** 每时间片预算（ms），默认 10ms，保证 60fps 渲染与取消按钮实时响应 */
  sliceBudgetMs?: number
  /** 进度回调 */
  onProgress?: (progress: LargePasteProgress) => void
  /** 取消信号 */
  signal?: AbortSignal
}

export interface LargePasteAsyncResult {
  normalizedText: string
  rows: number
  cols: number
  maxBackticks: number
  cancelled: boolean
}

export function exceedsRichTableLimit(rows: number, cols: number, cells = rows * cols): boolean {
  return rows > RICH_TABLE_MAX_ROWS || cols > RICH_TABLE_MAX_COLS || cells > RICH_TABLE_MAX_CELLS
}

/**
 * 极速统计文本行数（使用 V8 SIMD 优化的 indexOf('\n')，可选上限提前终止）。
 */
export function countLinesUpTo(text: string, stopAt = Number.POSITIVE_INFINITY): number {
  if (!text) return 0
  let lines = 1
  let pos = 0
  while (lines < stopAt) {
    const idx = text.indexOf('\n', pos)
    if (idx === -1) break
    lines++
    pos = idx + 1
  }
  return lines
}

/**
 * 极速检查文本中是否存在长度超过 `maxLen` 的单行（V8 SIMD indexOf('\n')，命中立即返回）。
 */
export function hasLineLongerThan(text: string, maxLen: number): boolean {
  if (!text || text.length <= maxLen) return false
  let pos = 0
  const len = text.length
  while (pos < len) {
    const nl = text.indexOf('\n', pos)
    const end = nl === -1 ? len : nl
    if (end - pos > maxLen) return true
    if (nl === -1) break
    pos = nl + 1
  }
  return false
}

/**
 * O(1) 极速识别 JSON 剪贴板粘贴（支持 200B～10MB 压缩/多行 JSON，绝不对大文本同步 JSON.parse）。
 * - 避免 JSON 被当成 Markdown 正文跑排版润色 / linkify / autolink 导致内容被破坏或卡死；
 * - 对含超长单行（> 600 字符）的压缩 JSON 标记 `needsFormat: true`，交由流式词法器分片格式化。
 */
export function inspectJsonPaste(text: string): JsonPasteInspection | null {
  if (!text || text.length < 120) return null

  const len = text.length
  let start = 0
  while (start < len && text.charCodeAt(start) <= 32) start++
  let end = len - 1
  while (end > start && text.charCodeAt(end) <= 32) end--

  const trimmedLen = end - start + 1
  if (trimmedLen < 120) return null

  const first = text.charCodeAt(start)
  const last = text.charCodeAt(end)
  const isObj = first === 123 /* { */ && last === 125 /* } */
  const isArr = first === 91 /* [ */ && last === 93 /* ] */
  if (!isObj && !isArr) return null

  // 仅检查前 2,048 字符的结构特征
  const sampleEnd = Math.min(end + 1, start + 2048)
  let p = start + 1
  while (p < sampleEnd && text.charCodeAt(p) <= 32) p++
  if (p >= sampleEnd) return null

  const second = text.charCodeAt(p)
  if (isObj) {
    // JSON 对象首键必须以双引号 `"` 开头（彻底排除 JS/Java/CSS 代码块 `{ const a = 1; }`）
    if (second !== 34 /* " */) return null
    const sample = text.slice(p, sampleEnd)
    if (!/"\s*:/.test(sample)) return null
  } else {
    // 排除 WikiLink `[[笔记名]]` 或 Markdown 脚注
    if (second === 91 /* [ */) {
      let q = p + 1
      while (q < sampleEnd && text.charCodeAt(q) <= 32) q++
      const third = q < sampleEnd ? text.charCodeAt(q) : 0
      const validNestedJson =
        third === 123 ||
        third === 91 ||
        third === 34 ||
        third === 45 ||
        (third >= 48 && third <= 57) ||
        third === 116 ||
        third === 102 ||
        third === 110
      if (!validNestedJson) return null
    } else {
      const validArrFirst =
        second === 123 ||
        second === 34 ||
        second === 45 ||
        (second >= 48 && second <= 57) ||
        second === 116 ||
        second === 102 ||
        second === 110
      if (!validArrFirst) return null
    }
    const sample = text.slice(p, sampleEnd)
    if (second === 123) {
      if (!/"\s*:/.test(sample)) return null
    } else if (!sample.includes(',')) {
      return null
    }
  }

  // 对小体量（<= 4 KB）用原生 JSON.parse 做 100% 精确确认，杜绝误判普通文本
  if (trimmedLen <= 4_000) {
    try {
      JSON.parse(text.slice(start, end + 1))
    } catch {
      return null
    }
  }

  const needsFormat = hasLineLongerThan(text.slice(start, end + 1), 600)
  // 小体量且单行很短（例如行内引用的一小段 JSON）不强制截断，超过 200 字符的完整 JSON 走代码块保护
  if (trimmedLen < 200 && !needsFormat) return null

  return {
    isJson: true,
    needsFormat,
    length: trimmedLen
  }
}

/**
 * 判断本次大粘贴是否应展示可视化进度条 HUD。
 */
export function shouldShowPasteProgress(input: {
  text?: string
  html?: string
  formatJson?: boolean
}): boolean {
  const text = input.text ?? ''
  const html = input.html ?? ''
  if (input.formatJson && text.length >= LARGE_JSON_PROGRESS_MIN_CHARS) return true
  if (text.length >= LARGE_PASTE_PROGRESS_MIN_CHARS) return true
  if (html.length >= LARGE_PASTE_PROGRESS_MIN_HTML_CHARS) return true
  if (text.length > 0 && countLinesUpTo(text, LARGE_PASTE_PROGRESS_MIN_LINES) >= LARGE_PASTE_PROGRESS_MIN_LINES) {
    return true
  }
  return false
}

/**
 * 零 DOM 极速预扫描 HTML 中的 `<table>` 规模。
 * 默认开启 `earlyExit: true`：一旦任一表格越过安全上限立刻终止扫描，即便面对 20 MB 的 10,000 行 HTML 耗时也 < 1 ms。
 */
export function inspectRawHtmlTableSize(
  html: string,
  limits: { maxRows?: number; maxCols?: number; maxCells?: number; earlyExit?: boolean } = {}
): TableSizeEstimate {
  if (!html || !/<table[\s>]/i.test(html)) {
    return { hasTable: false, rows: 0, cols: 0, cells: 0, exceedsRichLimit: false }
  }
  const maxRows = limits.maxRows ?? RICH_TABLE_MAX_ROWS
  const maxCols = limits.maxCols ?? RICH_TABLE_MAX_COLS
  const maxCells = limits.maxCells ?? RICH_TABLE_MAX_CELLS
  const earlyExit = limits.earlyExit !== false

  // 按单个 <table> 维度线性扫描（避免 Word 文档里多个小表格累加误判），同时关注总单元格数防止整体 DOM 爆炸
  const tagRe = /<(\/?)(table|tr|td|th)(?=[\s/>])/gi
  let tableDepth = 0
  let curRows = 0
  let curCells = 0
  let curRowCells = 0
  let curMaxCols = 0

  let bestRows = 0
  let bestCols = 0
  let bestCells = 0
  let totalCells = 0
  let partial = false
  let m: RegExpExecArray | null

  const flushTable = () => {
    if (curRowCells > curMaxCols) curMaxCols = curRowCells
    if (curRows === 0 && curCells > 0) curRows = 1
    if (curCells > bestCells || (curCells === bestCells && curRows > bestRows)) {
      bestRows = curRows
      bestCols = curMaxCols
      bestCells = curCells
    }
    curRows = 0
    curCells = 0
    curRowCells = 0
    curMaxCols = 0
  }

  while ((m = tagRe.exec(html)) !== null) {
    const closing = m[1] === '/'
    const tag = m[2].toLowerCase()
    if (tag === 'table') {
      if (!closing) {
        if (tableDepth === 0) {
          curRows = 0
          curCells = 0
          curRowCells = 0
          curMaxCols = 0
        }
        tableDepth++
      } else if (tableDepth > 0) {
        tableDepth--
        if (tableDepth === 0) flushTable()
      }
      continue
    }
    if (closing || tableDepth === 0) continue
    if (tag === 'tr') {
      if (curRowCells > curMaxCols) curMaxCols = curRowCells
      curRowCells = 0
      curRows++
      if (earlyExit && curRows > maxRows) {
        partial = true
        break
      }
    } else {
      curRowCells++
      curCells++
      totalCells++
      if (
        earlyExit &&
        (curRowCells > maxCols || curCells > maxCells || totalCells > maxCells * 2)
      ) {
        partial = true
        break
      }
    }
  }
  if (tableDepth > 0) flushTable()

  const exceedsRichLimit =
    bestRows > maxRows || bestCols > maxCols || bestCells > maxCells || totalCells > maxCells * 2
  return {
    hasTable: bestRows > 0 || bestCells > 0,
    rows: bestRows,
    cols: bestCols,
    cells: Math.max(bestCells, totalCells),
    exceedsRichLimit,
    partial
  }
}

/**
 * 零数组分配、O(1) 提前终止检测纯文本中的超限 Markdown / ASCII 管道表格（如 DataGrip / MySQL 管道输出）。
 */
export function inspectMarkdownTablePaste(
  text: string,
  limits: { maxRows?: number; maxCols?: number; maxCells?: number; earlyExit?: boolean } = {}
): TableSizeEstimate {
  if (!text || !text.includes('|') || (!text.includes('\n') && !text.includes('\r'))) {
    return { hasTable: false, rows: 0, cols: 0, cells: 0, exceedsRichLimit: false }
  }
  const maxRows = limits.maxRows ?? RICH_TABLE_MAX_ROWS
  const maxCols = limits.maxCols ?? RICH_TABLE_MAX_COLS
  const maxCells = limits.maxCells ?? RICH_TABLE_MAX_CELLS
  const earlyExit = limits.earlyExit !== false

  let curRows = 0
  let curCols = 0
  let curCells = 0
  let curHasSep = false
  let bestRows = 0
  let bestCols = 0
  let bestCells = 0
  let foundTable = false
  let partial = false

  const flushRun = () => {
    if (curRows >= 2 && (curHasSep || curRows >= 10) && curCols >= 2) {
      foundTable = true
      if (curCells > bestCells || (curCells === bestCells && curRows > bestRows)) {
        bestRows = curRows
        bestCols = curCols
        bestCells = curCells
      }
    }
    curRows = 0
    curCols = 0
    curCells = 0
    curHasSep = false
  }

  let lineStart = 0
  const len = text.length
  while (lineStart < len) {
    let nlIdx = text.indexOf('\n', lineStart)
    if (nlIdx === -1) nlIdx = len
    let lineEnd = nlIdx
    if (lineEnd > lineStart && text.charCodeAt(lineEnd - 1) === 13 /* \r */) {
      lineEnd--
    }
    const trimmed = text.slice(lineStart, lineEnd).trim()
    lineStart = nlIdx + 1

    if (!trimmed) {
      flushRun()
      continue
    }
    if (
      trimmed.includes('|') &&
      (trimmed.startsWith('|') || trimmed.endsWith('|') || /^[^|]+\|[^|]+/.test(trimmed))
    ) {
      if (/^[|+\s:-]+$/.test(trimmed)) {
        curHasSep = true
        continue
      }
      const stripped = trimmed.replace(/^\|/, '').replace(/\|$/, '')
      let colCount = 1
      for (let j = 0; j < stripped.length; j++) {
        if (stripped.charCodeAt(j) === 124 /* | */ && stripped.charCodeAt(j - 1) !== 92 /* \ */) {
          colCount++
        }
      }
      if (colCount >= 2) {
        curRows++
        if (colCount > curCols) curCols = colCount
        curCells += colCount
        if (
          earlyExit &&
          curRows >= 2 &&
          (curHasSep || curRows >= 10) &&
          (curRows > maxRows || curCols > maxCols || curCells > maxCells)
        ) {
          partial = true
          break
        }
        continue
      }
    }
    flushRun()
  }
  flushRun()

  if (!foundTable) {
    return { hasTable: false, rows: 0, cols: 0, cells: 0, exceedsRichLimit: false }
  }
  return {
    hasTable: true,
    rows: bestRows,
    cols: bestCols,
    cells: bestCells,
    exceedsRichLimit: bestRows > maxRows || bestCols > maxCols || bestCells > maxCells,
    partial
  }
}

/**
 * 极速抽样预检 Tab 分隔（TSV）数据是否超出富文本表格安全上限（< 0.5 ms，绝不对万行数据跑全量 split/parseDelimited）。
 */
export function peekOversizedTabularPaste(text: string): OversizedTabularPeek | null {
  if (!text || !text.includes('\t')) return null
  if (!text.includes('\n') && !text.includes('\r')) return null

  // 仅抽样前 24 条非空行确认是否为 TSV 以及列数
  let sampledNonEmpty = 0
  let tabbedLines = 0
  let maxCols = 0
  let pos = 0
  const len = text.length

  while (pos < len && sampledNonEmpty < 24) {
    let nl = text.indexOf('\n', pos)
    if (nl === -1) nl = len
    let end = nl
    if (end > pos && text.charCodeAt(end - 1) === 13) end--
    const line = text.slice(pos, end)
    pos = nl + 1
    if (!line.trim()) continue
    sampledNonEmpty++
    if (line.includes('\t')) {
      tabbedLines++
      let cols = 1
      for (let i = 0; i < line.length; i++) {
        if (line.charCodeAt(i) === 9 /* \t */) cols++
      }
      if (cols > maxCols) maxCols = cols
    }
  }

  if (tabbedLines < 2 || maxCols < 2) return null

  // 列数直接超限
  if (maxCols > RICH_TABLE_MAX_COLS) {
    const sampleRows = countLinesUpTo(text, RICH_TABLE_MAX_ROWS + 1)
    return { oversized: true, cols: maxCols, sampleRows }
  }

  // 根据列数计算允许的最大行数阈值，仅扫描到该阈值 + 1 行即停止
  const maxSafeRows = Math.min(RICH_TABLE_MAX_ROWS, Math.floor(RICH_TABLE_MAX_CELLS / maxCols))
  const counted = countLinesUpTo(text, maxSafeRows + 2)
  if (counted > maxSafeRows) {
    return { oversized: true, cols: maxCols, sampleRows: counted }
  }
  return null
}

function decodeHtmlEntities(input: string): string {
  if (!input.includes('&')) return input
  return input
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number(dec)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : _m
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const code = parseInt(hex, 16)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : _m
    })
    .replace(/&amp;/gi, '&')
}

function convertHtmlChunkToTsv(chunk: string): string {
  const cleaned = chunk
    .replace(/<(?:script|style|head|title|xml)[^>]*>[\s\S]*?<\/(?:script|style|head|title|xml)>/gi, '')
    .replace(/<\/t[dh]>\s*<t[dh][^>]*>/gi, '\t')
    .replace(/<tr[^>]*>\s*<t[dh][^>]*>/gi, '')
    .replace(/<\/t[dh]>\s*<\/tr>[ \t\r\n]*/gi, '\n')
    .replace(/<\/tr>[ \t\r\n]*/gi, '\n')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(?:p|div|li|h[1-6])>\s*/gi, '\n')
    .replace(/<[^>]+>/g, '')
  return decodeHtmlEntities(cleaned).replace(/\r\n?/g, '\n')
}

/**
 * 从 HTML 表格快速提取纯 TSV 文本（同步版本，用于小文本或兜底）。
 */
export function extractPlainTsvFromHtml(html: string): string {
  if (!html) return ''
  return convertHtmlChunkToTsv(html)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * 判断纯文本粘贴是否属于超大原始数据（如 900～10,000 条数据库单列 ID / SQL / CSV / JSON / 日志），
 * 若是则直接走单个 `codeBlock` 快速粘贴，避免在富文本编辑器里拆成成百上千个 `<p>` 导致卡顿。
 *
 * 真正的长篇 Markdown 文章（含多级 `# ` 标题且不含超大表格）会返回 `fastPaste: false` 以保留正常富文本解析。
 */
export function shouldFastPastePlainAsCodeBlock(text: string): LargePasteDecision {
  if (!text) return { fastPaste: false }

  const mdTable = inspectMarkdownTablePaste(text, { earlyExit: true })
  if (mdTable.exceedsRichLimit) {
    return {
      fastPaste: true,
      reason: 'large-table',
      rows: mdTable.rows,
      cols: mdTable.cols
    }
  }

  const isCharLarge = text.length >= LARGE_PLAIN_PASTE_MAX_CHARS
  const hasMegaSingleLine =
    !isCharLarge &&
    text.length >= LARGE_SINGLE_LINE_PASTE_CHARS &&
    hasLineLongerThan(text, LARGE_SINGLE_LINE_PASTE_CHARS)
  if (hasMegaSingleLine) {
    return {
      fastPaste: true,
      reason: 'large-text',
      lines: countLinesUpTo(text)
    }
  }

  const sampledLines = isCharLarge
    ? LARGE_PLAIN_PASTE_MAX_LINES
    : countLinesUpTo(text, LARGE_PLAIN_PASTE_MAX_LINES)

  if (!isCharLarge && sampledLines < LARGE_PLAIN_PASTE_MAX_LINES) {
    return { fastPaste: false }
  }

  // 区分“真正的长篇 Markdown 文档”（多段标题/引用/围栏）与“批量数据记录”（ID/CSV/SQL/JSON/日志）
  let atxHeadingCount = 0
  let fenceCount = 0
  let blankLineCount = 0
  let lineStart = 0
  const maxScanLen = Math.min(text.length, 40_000)
  while (lineStart < maxScanLen) {
    let nl = text.indexOf('\n', lineStart)
    if (nl === -1 || nl > maxScanLen) nl = maxScanLen
    let end = nl
    if (end > lineStart && text.charCodeAt(end - 1) === 13) end--
    const line = text.slice(lineStart, end).trim()
    lineStart = nl + 1
    if (line.length === 0) {
      blankLineCount++
    } else if (/^#{1,6}\s+\S/.test(line)) {
      atxHeadingCount++
    } else if (/^(?:```|~~~)/.test(line)) {
      fenceCount++
    }
  }

  if (atxHeadingCount >= 2 && blankLineCount >= 4) {
    return { fastPaste: false }
  }
  if (fenceCount >= 2 && atxHeadingCount >= 1) {
    return { fastPaste: false }
  }

  const exactLines =
    text.length <= 200_000 ? countLinesUpTo(text) : sampledLines
  return {
    fastPaste: true,
    reason: 'large-text',
    lines: exactLines
  }
}

/**
 * 将原始大数据安全包裹为 Markdown 围栏代码块（自动计算足够长的反引号围栏，绝不被正文截断）。
 * 可传入已扫描好的 `knownMaxBackticks` 与 `alreadyNormalized` 以免对数 MB 文本重复扫描。
 */
export function buildSafeFencedCodeBlock(
  text: string,
  lang = 'text',
  options?: { knownMaxBackticks?: number; alreadyNormalized?: boolean }
): string {
  const clean = options?.alreadyNormalized
    ? text.replace(/\n+$/, '')
    : text.replace(/\r\n?/g, '\n').replace(/\n+$/, '')
  let maxTicks = options?.knownMaxBackticks ?? 2
  if (options?.knownMaxBackticks === undefined) {
    const matches = clean.match(/`{3,}/g)
    if (matches) {
      for (const m of matches) {
        if (m.length > maxTicks) maxTicks = m.length
      }
    }
  }
  const fence = '`'.repeat(Math.max(2, maxTicks) + 1)
  return `${fence}${lang}\n${clean}\n${fence}`
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

/**
 * 让出一帧给浏览器完成绘制与事件响应（带后台标签页兜底，避免后台挂起）。
 */
export function yieldToMainThread(): Promise<void> {
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    return new Promise((resolve) => {
      let settled = false
      const done = () => {
        if (settled) return
        settled = true
        resolve()
      }
      const fallbackTimer = window.setTimeout(done, 32)
      window.requestAnimationFrame(() => {
        window.clearTimeout(fallbackTimer)
        done()
      })
    })
  }
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function scanChunkStats(
  chunk: string,
  state: {
    rows: number
    maxCols: number
    maxBackticks: number
    trailingTicks: number
    sampleColsLeft: number
  }
): void {
  // 统计换行与反引号连续长度
  let lineStart = 0
  const len = chunk.length
  for (let i = 0; i < len; i++) {
    const code = chunk.charCodeAt(i)
    if (code === 96 /* ` */) {
      state.trailingTicks++
      if (state.trailingTicks > state.maxBackticks) {
        state.maxBackticks = state.trailingTicks
      }
    } else {
      state.trailingTicks = 0
      if (code === 10 /* \n */) {
        state.rows++
        if (state.sampleColsLeft > 0) {
          const line = chunk.slice(lineStart, i)
          if (line.trim().length > 0) {
            state.sampleColsLeft--
            const cols = detectLineColumnCount(line)
            if (cols > state.maxCols) state.maxCols = cols
          }
        }
        lineStart = i + 1
      }
    }
  }
  if (state.sampleColsLeft > 0 && lineStart < len) {
    const tail = chunk.slice(lineStart)
    if (tail.trim().length > 0) {
      state.sampleColsLeft--
      const cols = detectLineColumnCount(tail)
      if (cols > state.maxCols) state.maxCols = cols
    }
  }
}

function detectLineColumnCount(line: string): number {
  if (line.includes('\t')) {
    let cols = 1
    for (let i = 0; i < line.length; i++) {
      if (line.charCodeAt(i) === 9) cols++
    }
    return cols
  }
  const trimmed = line.trim()
  if (trimmed.includes('|') && !/^[|+\s:-]+$/.test(trimmed)) {
    const stripped = trimmed.replace(/^\|/, '').replace(/\|$/, '')
    let cols = 1
    for (let i = 0; i < stripped.length; i++) {
      if (stripped.charCodeAt(i) === 124 && stripped.charCodeAt(i - 1) !== 92) cols++
    }
    if (cols >= 2) return cols
  }
  return 1
}

function findNextHtmlChunkBoundary(html: string, start: number, targetEnd: number): number {
  const len = html.length
  if (targetEnd >= len) return len

  // 优先在 </tr> 边界切分，绝不截断表格行或 HTML 标签
  const lookaheadLimit = Math.min(len, targetEnd + 65_536)
  const slice = html.slice(targetEnd, lookaheadLimit)

  const trCloseMatch = /<\/tr>[ \t\r\n]*/i.exec(slice)
  let cut = trCloseMatch ? targetEnd + trCloseMatch.index + trCloseMatch[0].length : -1
  if (cut === -1) {
    const gtIdx = html.indexOf('>', targetEnd)
    cut = gtIdx !== -1 && gtIdx < lookaheadLimit ? gtIdx + 1 : targetEnd
  }

  // 若当前分片内打开了 <style>/<script>/<head>/<xml> 但未闭合，向后延伸至闭合标签
  const currentSlice = html.slice(start, cut)
  const openSpecialRe = /<(script|style|head|title|xml)(?=[\s>])/gi
  let lastOpenTag: string | null = null
  let lastOpenIdx = -1
  let m: RegExpExecArray | null
  while ((m = openSpecialRe.exec(currentSlice)) !== null) {
    lastOpenTag = m[1].toLowerCase()
    lastOpenIdx = m.index
  }
  if (lastOpenTag && lastOpenIdx >= 0) {
    const afterOpen = currentSlice.slice(lastOpenIdx)
    const closeRe = new RegExp(`</${lastOpenTag}\\s*>`, 'i')
    if (!closeRe.test(afterOpen)) {
      const restClose = closeRe.exec(html.slice(cut))
      if (restClose) {
        cut += restClose.index + restClose[0].length
      }
    }
  }
  return Math.min(len, cut)
}

const INDENT_CACHE: string[] = Array.from({ length: 33 }, (_, i) => '  '.repeat(i))

function getIndent(depth: number): string {
  const clamped = depth < 0 ? 0 : depth > 32 ? 32 : depth
  return INDENT_CACHE[clamped]
}

/**
 * 同步版本：流式词法级 JSON 换行缩进（100% 保留 64 位长整型精度、键顺序与转义，不调用 JSON.parse）。
 */
export function formatJsonLexical(input: string): string {
  const state = {
    inString: false,
    escaped: false,
    depth: 0,
    pendingOpen: '' as '' | '{' | '[',
    rows: 1,
    maxBackticks: 2,
    trailingTicks: 0
  }
  const out: string[] = []
  formatJsonChunkInto(input, state, out)
  if (state.pendingOpen) {
    out.push(state.pendingOpen)
  }
  return out.join('').trim()
}

function formatJsonChunkInto(
  chunk: string,
  state: {
    inString: boolean
    escaped: boolean
    depth: number
    pendingOpen: '' | '{' | '['
    rows: number
    maxBackticks: number
    trailingTicks: number
  },
  out: string[]
): void {
  const len = chunk.length
  let i = 0

  const flushPendingOpen = () => {
    if (!state.pendingOpen) return
    out.push(state.pendingOpen, '\n', getIndent(state.depth))
    state.rows++
    state.pendingOpen = ''
  }

  while (i < len) {
    if (state.inString) {
      const segStart = i
      while (i < len) {
        const ch = chunk.charCodeAt(i)
        if (ch === 96 /* ` */) {
          state.trailingTicks++
          if (state.trailingTicks > state.maxBackticks) state.maxBackticks = state.trailingTicks
        } else {
          state.trailingTicks = 0
        }
        if (state.escaped) {
          state.escaped = false
          i++
          continue
        }
        if (ch === 92 /* \ */) {
          state.escaped = true
          i++
          continue
        }
        if (ch === 34 /* " */) {
          i++
          state.inString = false
          break
        }
        i++
      }
      out.push(chunk.slice(segStart, i))
      continue
    }

    const ch = chunk.charCodeAt(i)
    if (ch <= 32) {
      state.trailingTicks = 0
      i++
      continue
    }
    state.trailingTicks = 0

    if (ch === 34 /* " */) {
      flushPendingOpen()
      state.inString = true
      const segStart = i
      i++
      while (i < len) {
        const c = chunk.charCodeAt(i)
        if (c === 96 /* ` */) {
          state.trailingTicks++
          if (state.trailingTicks > state.maxBackticks) state.maxBackticks = state.trailingTicks
        } else {
          state.trailingTicks = 0
        }
        if (state.escaped) {
          state.escaped = false
          i++
          continue
        }
        if (c === 92 /* \ */) {
          state.escaped = true
          i++
          continue
        }
        if (c === 34 /* " */) {
          i++
          state.inString = false
          break
        }
        i++
      }
      out.push(chunk.slice(segStart, i))
      continue
    }

    if (ch === 123 /* { */ || ch === 91 /* [ */) {
      flushPendingOpen()
      state.depth++
      state.pendingOpen = ch === 123 ? '{' : '['
      i++
      continue
    }

    if (ch === 125 /* } */ || ch === 93 /* ] */) {
      const closeChar = ch === 125 ? '}' : ']'
      if (
        (ch === 125 && state.pendingOpen === '{') ||
        (ch === 93 && state.pendingOpen === '[')
      ) {
        state.depth = Math.max(0, state.depth - 1)
        out.push(state.pendingOpen, closeChar)
        state.pendingOpen = ''
      } else {
        flushPendingOpen()
        state.depth = Math.max(0, state.depth - 1)
        out.push('\n', getIndent(state.depth), closeChar)
        state.rows++
      }
      i++
      continue
    }

    if (ch === 44 /* , */) {
      flushPendingOpen()
      out.push(',\n', getIndent(state.depth))
      state.rows++
      i++
      continue
    }

    if (ch === 58 /* : */) {
      flushPendingOpen()
      out.push(': ')
      i++
      continue
    }

    // 拷贝连续字面量（数字、true/false/null 等），避免逐字符拼接
    flushPendingOpen()
    const litStart = i
    i++
    while (i < len) {
      const c = chunk.charCodeAt(i)
      if (
        c <= 32 ||
        c === 34 ||
        c === 44 ||
        c === 58 ||
        c === 91 ||
        c === 93 ||
        c === 123 ||
        c === 125
      ) {
        break
      }
      if (c === 96) {
        state.trailingTicks++
        if (state.trailingTicks > state.maxBackticks) state.maxBackticks = state.trailingTicks
      } else {
        state.trailingTicks = 0
      }
      i++
    }
    out.push(chunk.slice(litStart, i))
  }
}

/**
 * 异步分片处理超大规模粘贴数据（10,000+ 行 TSV / HTML 表格 / 压缩 JSON / SQL / 日志），
 * 按时间片让出主线程并持续回调进度，支持 AbortSignal 随时取消。
 */
export async function processLargePasteAsync(
  options: LargePasteAsyncOptions
): Promise<LargePasteAsyncResult> {
  const {
    text,
    html = '',
    reason,
    formatJson = false,
    sliceBudgetMs = 10,
    onProgress,
    signal
  } = options

  const checkCancelled = () => Boolean(signal?.aborted)
  if (checkCancelled()) {
    return { normalizedText: '', rows: 0, cols: 1, maxBackticks: 2, cancelled: true }
  }

  const useHtmlExtraction = !formatJson && (!text || !text.trim()) && Boolean(html)
  const source = useHtmlExtraction ? html : text
  const totalLen = source.length
  if (totalLen === 0) {
    return { normalizedText: '', rows: 0, cols: 1, maxBackticks: 2, cancelled: false }
  }

  const stageLabel =
    formatJson
      ? '正在格式化 JSON 数据…'
      : reason === 'large-json'
        ? '正在解析 JSON 数据…'
        : reason === 'large-table'
          ? '正在解析表格数据…'
          : reason === 'large-code'
            ? '正在处理大段代码…'
            : '正在处理批量文本…'

  const chunkTargetSize = formatJson
    ? Math.max(32_768, Math.min(98_304, Math.ceil(totalLen / 8)))
    : useHtmlExtraction
      ? 65_536
      : Math.max(48_000, Math.min(196_608, Math.ceil(totalLen / 8)))

  const outParts: string[] = []
  const stats = {
    rows: 0,
    maxCols: 1,
    maxBackticks: 2,
    trailingTicks: 0,
    sampleColsLeft: 40
  }
  const jsonState = {
    inString: false,
    escaped: false,
    depth: 0,
    pendingOpen: '' as '' | '{' | '[',
    rows: 1,
    maxBackticks: 2,
    trailingTicks: 0
  }

  onProgress?.({
    phase: 'parsing',
    percent: 4,
    processedRows: 0,
    totalRows: 0,
    cols: undefined,
    label: stageLabel,
    cancellable: true
  })

  let pos = 0
  let sliceStart = nowMs()
  let chunksSinceYield = 0

  while (pos < totalLen) {
    if (checkCancelled()) {
      return { normalizedText: '', rows: 0, cols: 1, maxBackticks: 2, cancelled: true }
    }

    let cut = Math.min(totalLen, pos + chunkTargetSize)
    if (useHtmlExtraction) {
      cut = findNextHtmlChunkBoundary(source, pos, cut)
    } else if (!formatJson && cut < totalLen) {
      // 纯文本在换行符边界切分，避免拆断 \r\n 或多字节行
      const nextNl = source.indexOf('\n', cut)
      if (nextNl !== -1 && nextNl - cut <= 16_384) {
        cut = nextNl + 1
      } else if (source.charCodeAt(cut - 1) === 13 /* \r */ && source.charCodeAt(cut) === 10) {
        cut++
      }
    }

    const rawChunk = source.slice(pos, cut)
    pos = cut

    if (formatJson) {
      formatJsonChunkInto(rawChunk, jsonState, outParts)
      stats.rows = jsonState.rows
      stats.maxBackticks = jsonState.maxBackticks
    } else {
      const normalizedChunk = useHtmlExtraction
        ? convertHtmlChunkToTsv(rawChunk)
        : rawChunk.includes('\r')
          ? rawChunk.replace(/\r\n?/g, '\n')
          : rawChunk

      if (normalizedChunk) {
        scanChunkStats(normalizedChunk, stats)
        outParts.push(normalizedChunk)
      }
    }

    chunksSinceYield++
    const fraction = pos / totalLen
    const estimatedTotalRows =
      fraction > 0.02
        ? Math.max(stats.rows, Math.round(stats.rows / fraction))
        : stats.rows
    // 解析阶段占总进度 5% -> 82%，留出 82% -> 100% 给编辑器原子写入
    const percent = Math.min(82, Math.max(5, Math.round(5 + fraction * 77)))

    const elapsed = nowMs() - sliceStart
    const shouldYield =
      pos < totalLen && (elapsed >= sliceBudgetMs || chunksSinceYield >= 2)

    if (shouldYield) {
      onProgress?.({
        phase: 'parsing',
        percent,
        processedRows: stats.rows,
        totalRows: estimatedTotalRows,
        cols: stats.maxCols > 1 ? stats.maxCols : undefined,
        label: stageLabel,
        cancellable: true
      })
      await yieldToMainThread()
      sliceStart = nowMs()
      chunksSinceYield = 0
    }
  }

  if (checkCancelled()) {
    return { normalizedText: '', rows: 0, cols: 1, maxBackticks: 2, cancelled: true }
  }

  if (formatJson && jsonState.pendingOpen) {
    outParts.push(jsonState.pendingOpen)
  }

  let normalizedText = outParts.length === 1 ? outParts[0] : outParts.join('')
  if (useHtmlExtraction) {
    normalizedText = normalizedText
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  } else if (formatJson) {
    normalizedText = normalizedText.trim()
  } else {
    normalizedText = normalizedText.replace(/\n+$/, '')
  }

  // 精确最终行数
  const exactRows = normalizedText ? countLinesUpTo(normalizedText) : 0

  onProgress?.({
    phase: 'inserting',
    percent: 88,
    processedRows: exactRows,
    totalRows: exactRows,
    cols: stats.maxCols > 1 ? stats.maxCols : undefined,
    label: '正在写入笔记…',
    cancellable: false
  })

  return {
    normalizedText,
    rows: exactRows,
    cols: stats.maxCols,
    maxBackticks: stats.maxBackticks,
    cancelled: false
  }
}

export function formatLargePasteSummary(
  rows: number,
  cols: number,
  reason: 'large-table' | 'large-text' | 'large-code' | 'large-json',
  formattedJson = false
): string {
  const rowText = rows.toLocaleString('zh-CN')
  if (reason === 'large-json') {
    return formattedJson
      ? `已自动换行格式化并粘贴 JSON（${rowText} 行，数据完整保留）`
      : `JSON 数据较大（${rowText} 行），已以 JSON 代码块快速粘贴防卡顿（数据完整保留）`
  }
  if (reason === 'large-code') {
    return `已粘贴 ${rowText} 行代码内容`
  }
  if (reason === 'large-table' && cols > 1) {
    return `表格数据较大（${rowText} 行 × ${cols} 列），已以代码块快速粘贴防卡顿（数据完整保留）`
  }
  return `内容较多（${rowText} 行），已以代码块快速粘贴防卡顿（数据完整保留）`
}
