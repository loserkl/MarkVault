// Pure offline engines for the 4 everyday built-in plugins:
// 1) Chinese Typography & Simplified/Traditional Converter (builtin.chinese-typography)
// 2) JWT Inspector & Local HS256 Verifier/Signer Helpers (builtin.jwt-inspector)
// 3) UUID / Business Code / Mock Dataset Generator (builtin.uuid-mock)
// 4) Pomodoro Focus Clock & Daily Review Formatter (builtin.pomodoro-focus)

// ============================================================================
// Safety Bounds (Memory & Main-Thread Protection)
// ============================================================================

export const MAX_TYPOGRAPHY_INPUT_CHARS = 500_000
export const MAX_JWT_INPUT_CHARS = 65_536
export const MIN_MOCK_COUNT = 1
export const MAX_MOCK_COUNT = 200
const MAX_PREFIX_LENGTH = 32
const MAX_TABLE_NAME_LENGTH = 64

// ============================================================================
// 1. Chinese Typography & Simplified/Traditional Conversion (Strategy Pipeline)
// ============================================================================

export type ChineseConvertMode = 'none' | 's2t' | 't2s'

export interface ChineseTypographyOptions {
  panguSpacing: boolean
  normalizePunctuation: boolean
  trimWhitespace: boolean
  convertMode: ChineseConvertMode
}

export interface ChineseTypographyResult {
  output: string
  truncated?: boolean
  stats: {
    spacingFixes: number
    punctuationFixes: number
    whitespaceFixes: number
    convertedChars: number
    totalChanges: number
  }
}

type TypographySegmentStrategy = (
  segment: string,
  options: ChineseTypographyOptions,
  stats: ChineseTypographyResult['stats']
) => string

// High-frequency everyday Simplified <-> Traditional character pairs (1-to-1 safe mappings)
const S2T_PAIRS: readonly [string, string][] = [
  ['爱', '愛'], ['备', '備'], ['编', '編'], ['标', '標'], ['表', '錶'],
  ['补', '補'], ['财', '財'], ['参', '參'], ['测', '測'], ['层', '層'],
  ['产', '產'], ['长', '長'], ['车', '車'], ['陈', '陳'], ['称', '稱'],
  ['处', '處'], ['传', '傳'], ['创', '創'], ['词', '詞'], ['从', '從'],
  ['错', '錯'], ['达', '達'], ['带', '帶'], ['单', '單'], ['当', '當'],
  ['导', '導'], ['点', '點'], ['电', '電'], ['东', '東'], ['动', '動'],
  ['读', '讀'], ['独', '獨'], ['断', '斷'], ['对', '對'], ['队', '隊'],
  ['吨', '噸'], ['发', '發'], ['范', '範'], ['飞', '飛'], ['费', '費'],
  ['风', '風'], ['复', '複'], ['该', '該'], ['概', '概'], ['个', '個'],
  ['给', '給'], ['构', '構'], ['购', '購'], ['关', '關'], ['观', '觀'],
  ['广', '廣'], ['规', '規'], ['国', '國'], ['过', '過'], ['还', '還'],
  ['汉', '漢'], ['号', '號'], ['合', '合'], ['后', '後'], ['护', '護'],
  ['华', '華'], ['画', '畫'], ['话', '話'], ['环', '環'], ['换', '換'],
  ['汇', '匯'], ['会', '會'], ['机', '機'], ['积', '積'], ['极', '極'],
  ['级', '級'], ['记', '記'], ['际', '際'], ['继', '繼'], ['价', '價'],
  ['间', '間'], ['简', '簡'], ['检', '檢'], ['见', '見'], ['建', '建'],
  ['将', '將'], ['讲', '講'], ['奖', '獎'], ['节', '節'], ['结', '結'],
  ['进', '進'], ['经', '經'], ['竞', '競'], ['旧', '舊'], ['举', '舉'],
  ['据', '據'], ['觉', '覺'], ['开', '開'], ['课', '課'], ['库', '庫'],
  ['块', '塊'], ['快', '快'], ['宽', '寬'], ['来', '來'], ['类', '類'],
  ['离', '離'], ['历', '歷'], ['联', '聯'], ['练', '練'], ['两', '兩'],
  ['临', '臨'], ['领', '領'], ['龙', '龍'], ['录', '錄'], ['逻', '邏'],
  ['马', '馬'], ['买', '買'], ['卖', '賣'], ['满', '滿'], ['门', '門'],
  ['们', '們'], ['梦', '夢'], ['难', '難'], ['内', '內'], ['拟', '擬'],
  ['农', '農'], ['盘', '盤'], ['评', '評'], ['凭', '憑'], ['启', '啟'],
  ['气', '氣'], ['签', '簽'], ['钱', '錢'], ['强', '強'], ['桥', '橋'],
  ['亲', '親'], ['轻', '輕'], ['请', '請'], ['区', '區'], ['权', '權'],
  ['确', '確'], ['让', '讓'], ['热', '熱'], ['认', '認'], ['软', '軟'],
  ['赛', '賽'], ['扫', '掃'], ['杀', '殺'], ['删', '刪'], ['商', '商'],
  ['设', '設'], ['审', '審'], ['升', '升'], ['声', '聲'], ['胜', '勝'],
  ['师', '師'], ['时', '時'], ['实', '實'], ['识', '識'], ['试', '試'],
  ['视', '視'], ['书', '書'], ['术', '術'], ['树', '樹'], ['数', '數'],
  ['双', '雙'], ['税', '稅'], ['说', '說'], ['硕', '碩'], ['丝', '絲'],
  ['苏', '蘇'], ['诉', '訴'], ['算', '算'], ['虽', '雖'], ['随', '隨'],
  ['损', '損'], ['缩', '縮'], ['锁', '鎖'], ['台', '臺'], ['态', '態'],
  ['谈', '談'], ['讨', '討'], ['体', '體'], ['条', '條'], ['听', '聽'],
  ['统', '統'], ['头', '頭'], ['图', '圖'], ['团', '團'], ['万', '萬'],
  ['网', '網'], ['为', '為'], ['维', '維'], ['伟', '偉'], ['卫', '衛'],
  ['温', '溫'], ['稳', '穩'], ['问', '問'], ['无', '無'], ['务', '務'],
  ['误', '誤'], ['习', '習'], ['系', '係'], ['细', '細'], ['侠', '俠'],
  ['鲜', '鮮'], ['显', '顯'], ['险', '險'], ['现', '現'], ['线', '線'],
  ['县', '縣'], ['限', '限'], ['乡', '鄉'], ['详', '詳'], ['响', '響'],
  ['项', '項'], ['销', '銷'], ['效', '效'], ['协', '協'], ['写', '寫'],
  ['谢', '謝'], ['兴', '興'], ['选', '選'], ['学', '學'], ['寻', '尋'],
  ['训', '訓'], ['讯', '訊'], ['压', '壓'], ['亚', '亞'], ['严', '嚴'],
  ['研', '研'], ['验', '驗'], ['样', '樣'], ['药', '藥'], ['业', '業'],
  ['叶', '葉'], ['页', '頁'], ['医', '醫'], ['仪', '儀'], ['亿', '億'],
  ['义', '義'], ['艺', '藝'], ['议', '議'], ['译', '譯'], ['异', '異'],
  ['阴', '陰'], ['银', '銀'], ['应', '應'], ['营', '營'], ['拥', '擁'],
  ['优', '優'], ['邮', '郵'], ['犹', '猶'], ['游', '遊'], ['与', '與'],
  ['语', '語'], ['预', '預'], ['员', '員'], ['园', '園'], ['远', '遠'],
  ['愿', '願'], ['约', '約'], ['跃', '躍'], ['云', '雲'], ['运', '運'],
  ['杂', '雜'], ['灾', '災'], ['载', '載'], ['暂', '暫'], ['赞', '讚'],
  ['责', '責'], ['择', '擇'], ['增', '增'], ['赠', '贈'], ['战', '戰'],
  ['张', '張'], ['账', '賬'], ['帐', '帳'], ['这', '這'], ['针', '針'],
  ['侦', '偵'], ['诊', '診'], ['镇', '鎮'], ['争', '爭'], ['证', '證'],
  ['郑', '鄭'], ['执', '執'], ['职', '職'], ['纸', '紙'], ['制', '製'],
  ['质', '質'], ['治', '治'], ['钟', '鐘'], ['终', '終'], ['种', '種'],
  ['众', '眾'], ['周', '週'], ['洲', '洲'], ['猪', '豬'], ['诸', '諸'],
  ['筑', '築'], ['专', '專'], ['转', '轉'], ['装', '裝'], ['状', '狀'],
  ['准', '準'], ['资', '資'], ['总', '總'], ['纵', '縱'], ['组', '組'],
  ['钻', '鑽'], ['仅', '僅'], ['欢', '歡'], ['迎', '迎'], ['键', '鍵']
]

const S2T_MAP = new Map<string, string>()
const T2S_MAP = new Map<string, string>()
for (const [s, t] of S2T_PAIRS) {
  if (s !== t) {
    if (!S2T_MAP.has(s)) {
      S2T_MAP.set(s, t)
    }
    if (!T2S_MAP.has(t)) {
      T2S_MAP.set(t, s)
    }
  }
}

const CONVERT_MAPS: Record<Exclude<ChineseConvertMode, 'none'>, Map<string, string>> = {
  s2t: S2T_MAP,
  t2s: T2S_MAP
}

const PUNCTUATION_RULES: readonly [RegExp, string][] = [
  [/([\u4e00-\u9fff]),\s*/g, '$1，'],
  [/([\u4e00-\u9fff]);\s*/g, '$1；'],
  [/([\u4e00-\u9fff]):\s*(?!\/\/)/g, '$1：'],
  [/([\u4e00-\u9fff])!\s*/g, '$1！'],
  [/([\u4e00-\u9fff])\?\s*/g, '$1？'],
  [/([\u4e00-\u9fff])\(([^()\n]*[\u4e00-\u9fff][^()\n]*)\)/g, '$1（$2）']
]

const convertChineseStep: TypographySegmentStrategy = (segment, options, stats) => {
  if (options.convertMode === 'none') {
    return segment
  }
  const map = CONVERT_MAPS[options.convertMode]
  let count = 0
  let out = ''
  for (const ch of segment) {
    const mapped = map.get(ch)
    if (mapped && mapped !== ch) {
      out += mapped
      count += 1
    } else {
      out += ch
    }
  }
  stats.convertedChars += count
  return out
}

const normalizePunctuationStep: TypographySegmentStrategy = (segment, options, stats) => {
  if (!options.normalizePunctuation) {
    return segment
  }
  let out = segment
  for (const [re, rep] of PUNCTUATION_RULES) {
    out = out.replace(re, (...args) => {
      stats.punctuationFixes += 1
      const match = args[0] as string
      return match.replace(re, rep)
    })
  }
  return out
}

const panguSpacingStep: TypographySegmentStrategy = (segment, options, stats) => {
  if (!options.panguSpacing) {
    return segment
  }
  let out = segment.replace(/([\u4e00-\u9fff])([A-Za-z0-9@#%$¥€£])/g, (_, a: string, b: string) => {
    stats.spacingFixes += 1
    return `${a} ${b}`
  })
  out = out.replace(/([A-Za-z0-9%])([\u4e00-\u9fff])/g, (_, a: string, b: string) => {
    stats.spacingFixes += 1
    return `${a} ${b}`
  })
  return out
}

const TYPOGRAPHY_SEGMENT_PIPELINE: readonly TypographySegmentStrategy[] = [
  convertChineseStep,
  normalizePunctuationStep,
  panguSpacingStep
]

const INLINE_PROTECT_RE = /(`[^`]+`|https?:\/\/[^\s)]+|\([^()\s]*https?:\/\/[^()\s]*\))/g

/**
 * Format Chinese Markdown/text safely: skips fenced code blocks, inline code, and URLs,
 * and caps oversized inputs to prevent renderer main-thread stalls.
 */
export function formatChineseTypography(
  input: string,
  options: ChineseTypographyOptions
): ChineseTypographyResult {
  const stats = {
    spacingFixes: 0,
    punctuationFixes: 0,
    whitespaceFixes: 0,
    convertedChars: 0,
    totalChanges: 0
  }
  if (!input) {
    return { output: '', stats }
  }

  const truncated = input.length > MAX_TYPOGRAPHY_INPUT_CHARS
  const boundedInput = truncated ? input.slice(0, MAX_TYPOGRAPHY_INPUT_CHARS) : input
  const lines = boundedInput.replace(/\r\n?/g, '\n').split('\n')
  const resultLines: string[] = []
  let inFence: { char: string; len: number } | null = null

  for (const rawLine of lines) {
    const trimmed = rawLine.trimStart()
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})(.*)$/)
    if (fenceMatch) {
      const char = fenceMatch[1][0]
      const len = fenceMatch[1].length
      const info = fenceMatch[2]
      if (!inFence) {
        if (char !== '`' || !info.includes('`')) {
          inFence = { char, len }
        }
      } else if (char === inFence.char && len >= inFence.len && info.trim() === '') {
        inFence = null
      }
      resultLines.push(rawLine)
      continue
    }

    if (inFence) {
      resultLines.push(rawLine)
      continue
    }

    const tokens = rawLine.split(INLINE_PROTECT_RE)
    let processed = tokens
      .map((part, idx) => {
        if (idx % 2 === 1) {
          return part
        }
        return TYPOGRAPHY_SEGMENT_PIPELINE.reduce((acc, step) => step(acc, options, stats), part)
      })
      .join('')

    if (options.trimWhitespace) {
      const trimmedEnd = processed.replace(/[ \t]+$/g, '')
      if (trimmedEnd !== processed) {
        stats.whitespaceFixes += 1
        processed = trimmedEnd
      }
    }
    resultLines.push(processed)
  }

  let output = resultLines.join('\n')
  if (options.trimWhitespace) {
    output = output.replace(/\n{3,}/g, () => {
      stats.whitespaceFixes += 1
      return '\n\n'
    })
  }

  stats.totalChanges =
    stats.spacingFixes + stats.punctuationFixes + stats.whitespaceFixes + stats.convertedChars

  return { output, truncated: truncated || undefined, stats }
}

// ============================================================================
// 2. JWT Inspector (Strategy-Based Status Evaluation & Strict Validation)
// ============================================================================

export interface JwtClaimNote {
  key: string
  label: string
  value: string
  humanTime?: string
}

export type JwtStatus = 'valid' | 'expiring-soon' | 'expired' | 'not-yet-valid' | 'no-exp'

export interface DecodedJwtResult {
  ok: boolean
  error?: string
  rawToken: string
  header: Record<string, unknown>
  payload: Record<string, unknown>
  signature: string
  alg: string
  typ: string
  status: JwtStatus
  statusLabel: string
  claims: JwtClaimNote[]
  signingInput: string
}

const BASE64URL_SEGMENT_RE = /^[A-Za-z0-9_-]+$/

const STANDARD_CLAIM_LABELS: Record<string, string> = {
  iss: '签发方 (iss)',
  sub: '主体用户 (sub)',
  aud: '接收方 (aud)',
  exp: '过期时间 (exp)',
  nbf: '生效时间 (nbf)',
  iat: '签发时间 (iat)',
  jti: '令牌唯一编号 (jti)',
  scope: '权限范围 (scope)',
  role: '角色 (role)',
  roles: '角色列表 (roles)',
  name: '姓名 (name)',
  username: '用户名 (username)',
  email: '邮箱 (email)',
  tenantId: '租户 ID (tenantId)',
  userId: '用户 ID (userId)'
}

interface JwtStatusContext {
  nowSec: number
  exp: number | null
  nbf: number | null
}

interface JwtStatusStrategy {
  matches: (ctx: JwtStatusContext) => boolean
  evaluate: (ctx: JwtStatusContext) => { status: JwtStatus; statusLabel: string }
}

const JWT_STATUS_STRATEGIES: readonly JwtStatusStrategy[] = [
  {
    matches: ({ nowSec, nbf }) => nbf !== null && nowSec < nbf,
    evaluate: ({ nowSec, nbf }) => ({
      status: 'not-yet-valid',
      statusLabel: `尚未生效（${formatRelativeDurationZh((nbf as number) - nowSec)}后生效）`
    })
  },
  {
    matches: ({ nowSec, exp }) => exp !== null && exp - nowSec <= 0,
    evaluate: ({ nowSec, exp }) => ({
      status: 'expired',
      statusLabel: `已过期 ${formatRelativeDurationZh(nowSec - (exp as number))}`
    })
  },
  {
    matches: ({ nowSec, exp }) => exp !== null && exp - nowSec <= 3600,
    evaluate: ({ nowSec, exp }) => ({
      status: 'expiring-soon',
      statusLabel: `即将过期（剩余 ${formatRelativeDurationZh((exp as number) - nowSec)}）`
    })
  },
  {
    matches: ({ exp }) => exp !== null,
    evaluate: ({ nowSec, exp }) => ({
      status: 'valid',
      statusLabel: `有效（剩余 ${formatRelativeDurationZh((exp as number) - nowSec)}）`
    })
  }
]

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function buildJwtError(rawToken: string, statusLabel: string, error: string): DecodedJwtResult {
  return {
    ok: false,
    error,
    rawToken,
    header: {},
    payload: {},
    signature: '',
    alg: '',
    typ: '',
    status: 'no-exp',
    statusLabel,
    claims: [],
    signingInput: ''
  }
}

export function base64UrlDecodeUtf8(segment: string): string {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=')
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
}

export function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

export function base64UrlEncodeUtf8(text: string): string {
  return base64UrlEncodeBytes(new TextEncoder().encode(text))
}

export function formatRelativeDurationZh(diffSeconds: number): string {
  if (!Number.isFinite(diffSeconds)) {
    return '0 秒'
  }
  const abs = Math.abs(Math.round(diffSeconds))
  if (abs < 60) {
    return `${abs} 秒`
  }
  const days = Math.floor(abs / 86400)
  const hours = Math.floor((abs % 86400) / 3600)
  const mins = Math.floor((abs % 3600) / 60)
  const parts: string[] = []
  if (days > 0) {
    parts.push(`${days} 天`)
  }
  if (hours > 0) {
    parts.push(`${hours} 小时`)
  }
  if (mins > 0 && days === 0) {
    parts.push(`${mins} 分钟`)
  }
  return parts.join(' ') || '不足 1 分钟'
}

function formatEpochSecLocal(sec: number): string {
  if (!Number.isFinite(sec)) {
    return String(sec)
  }
  const d = new Date(sec * 1000)
  if (Number.isNaN(d.getTime())) {
    return String(sec)
  }
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function decodeJwtToken(input: string, nowMs = Date.now()): DecodedJwtResult {
  if (!input || typeof input !== 'string') {
    return buildJwtError('', '等待输入', '请粘贴 JWT Token（支持自动去除 Bearer 前缀）')
  }
  if (input.length > MAX_JWT_INPUT_CHARS) {
    return buildJwtError('', '超出长度上限', `输入内容超过 ${MAX_JWT_INPUT_CHARS} 字符上限，请确认粘贴的是单个 JWT 令牌`)
  }
  const cleaned = input.trim().replace(/^Bearer\s+/i, '').replace(/^["']|["']$/g, '').trim()
  if (!cleaned) {
    return buildJwtError('', '等待输入', '请粘贴 JWT Token（支持自动去除 Bearer 前缀）')
  }
  const parts = cleaned.split('.')
  if (parts.length !== 3 || !parts[0] || !parts[1]) {
    return buildJwtError(
      cleaned,
      '格式无效',
      'JWT 格式不正确：标准 JWT 应包含用小数点分隔的 3 段（Header.Payload.Signature）'
    )
  }
  if (!BASE64URL_SEGMENT_RE.test(parts[0]) || !BASE64URL_SEGMENT_RE.test(parts[1])) {
    return buildJwtError(cleaned, '编码无效', 'Header 或 Payload 包含非法的 Base64URL 字符')
  }

  try {
    const parsedHeader: unknown = JSON.parse(base64UrlDecodeUtf8(parts[0]))
    const parsedPayload: unknown = JSON.parse(base64UrlDecodeUtf8(parts[1]))
    if (!isPlainRecord(parsedHeader) || !isPlainRecord(parsedPayload)) {
      return buildJwtError(cleaned, '结构无效', 'JWT 的 Header 与 Payload 必须为 JSON 对象')
    }

    const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now()
    const ctx: JwtStatusContext = {
      nowSec: Math.floor(safeNowMs / 1000),
      exp: typeof parsedPayload.exp === 'number' && Number.isFinite(parsedPayload.exp) ? parsedPayload.exp : null,
      nbf: typeof parsedPayload.nbf === 'number' && Number.isFinite(parsedPayload.nbf) ? parsedPayload.nbf : null
    }

    const matchedStrategy = JWT_STATUS_STRATEGIES.find((s) => s.matches(ctx))
    const { status, statusLabel } = matchedStrategy
      ? matchedStrategy.evaluate(ctx)
      : { status: 'no-exp' as const, statusLabel: '未设置过期时间 (exp)' }

    const claims: JwtClaimNote[] = Object.entries(parsedPayload).map(([key, val]) => {
      const isTimeClaim = (key === 'exp' || key === 'iat' || key === 'nbf') && typeof val === 'number' && Number.isFinite(val)
      return {
        key,
        label: STANDARD_CLAIM_LABELS[key] ?? key,
        value: typeof val === 'string' ? val : JSON.stringify(val),
        humanTime: isTimeClaim ? formatEpochSecLocal(val as number) : undefined
      }
    })

    return {
      ok: true,
      rawToken: cleaned,
      header: parsedHeader,
      payload: parsedPayload,
      signature: parts[2],
      alg: String(parsedHeader.alg ?? 'unknown'),
      typ: String(parsedHeader.typ ?? 'JWT'),
      status,
      statusLabel,
      claims,
      signingInput: `${parts[0]}.${parts[1]}`
    }
  } catch {
    return buildJwtError(
      cleaned,
      '解析失败',
      '无法解析 Header 或 Payload 的 Base64URL JSON 内容，请确认 Token 未被截断'
    )
  }
}

export function formatJwtMarkdownSummary(decoded: DecodedJwtResult): string {
  if (!decoded.ok) {
    return ''
  }
  const lines = [
    `## JWT 令牌解析摘要`,
    '',
    `- **算法**：\`${decoded.alg}\`（${decoded.typ}）`,
    `- **状态**：${decoded.statusLabel}`,
    '',
    '### Payload 字段明细',
    '',
    '| 字段 | 说明 | 值 |',
    '| --- | --- | --- |',
    ...decoded.claims.map((c) => {
      const displayVal = c.humanTime ? `${c.value} (${c.humanTime})` : c.value
      const safeVal = displayVal.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
      return `| \`${c.key}\` | ${c.label} | ${safeVal} |`
    }),
    '',
    '### 原始 Payload JSON',
    '',
    '```json',
    JSON.stringify(decoded.payload, null, 2),
    '```'
  ]
  return lines.join('\n')
}

// ============================================================================
// 3. UUID / Business Code / Mock Dataset Generator (Strategy Registries)
// ============================================================================

export type MockKind =
  | 'uuid'
  | 'uuid-compact'
  | 'nanoid'
  | 'bill-no'
  | 'user-records'
  | 'order-records'

export type MockOutputFormat = 'lines' | 'json' | 'csv' | 'markdown' | 'sql'

export interface MockGenerateOptions {
  kind: MockKind
  count: number
  format: MockOutputFormat
  prefix?: string
  tableName?: string
  rng?: () => number
}

type MockRowRecord = Record<string, string | number>

interface MockRowContext {
  index: number
  prefix: string
  rng: () => number
}

type MockRowStrategy = (ctx: MockRowContext) => MockRowRecord
type MockFormatStrategy = (rows: MockRowRecord[], keys: string[], tableName: string) => string

const NANOID_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_-'
const SURNAMES = ['陈', '林', '张', '李', '王', '刘', '杨', '黄', '周', '吴', '徐', '孙', '胡', '朱', '高', '何']
const GIVEN_NAMES = ['明', '宇', '晨', '嘉', '浩', '思', '雨', '欣', '杰', '航', '悦', '泽', '然', '安', '宁', '远']
const CITIES = ['上海', '深圳', '杭州', '北京', '广州', '成都', '苏州', '南京', '武汉', '西安']
const STATUSES = ['已完成', '处理中', '待审核', '已发货']

function nextUuidV4(rng: () => number): string {
  const bytes = new Uint8Array(16)
  for (let i = 0; i < 16; i++) {
    bytes[i] = Math.floor(rng() * 256)
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function nextNanoId(rng: () => number, length = 21): string {
  let out = ''
  for (let i = 0; i < length; i++) {
    out += NANOID_ALPHABET[Math.floor(rng() * NANOID_ALPHABET.length)]
  }
  return out
}

function pick<T>(arr: readonly T[], rng: () => number): T {
  return arr[Math.floor(rng() * arr.length)]
}

/** Strategy Registry 1: Mock data row generators keyed by MockKind */
const MOCK_ROW_STRATEGIES: Record<MockKind, MockRowStrategy> = {
  uuid: ({ rng }) => ({ uuid: nextUuidV4(rng) }),
  'uuid-compact': ({ rng }) => ({ id: nextUuidV4(rng).replace(/-/g, '') }),
  nanoid: ({ rng }) => ({ nanoid: nextNanoId(rng, 21) }),
  'bill-no': ({ index, prefix }) => ({ bill_no: `${prefix}${String(index + 1).padStart(4, '0')}` }),
  'user-records': ({ index, rng }) => {
    const name = `${pick(SURNAMES, rng)}${pick(GIVEN_NAMES, rng)}${rng() > 0.4 ? pick(GIVEN_NAMES, rng) : ''}`
    const tail = String(Math.floor(rng() * 10000)).padStart(4, '0')
    return {
      user_id: `U${String(10001 + index)}`,
      name,
      mobile: `1380000${tail}`,
      email: `user${10001 + index}@example.com`,
      city: pick(CITIES, rng)
    }
  },
  'order-records': ({ index, prefix, rng }) => {
    const billNo = `${prefix}${String(index + 1).padStart(4, '0')}`
    const qty = Math.floor(rng() * 20) + 1
    const amount = Number(((Math.floor(rng() * 98000) + 1500) / 100).toFixed(2))
    const day = String(Math.floor(rng() * 28) + 1).padStart(2, '0')
    return {
      bill_no: billNo,
      customer: `${pick(SURNAMES, rng)}${pick(GIVEN_NAMES, rng)}`,
      qty,
      amount,
      status: pick(STATUSES, rng),
      order_date: `2026-12-${day}`
    }
  }
}

/** Strategy Registry 2: Output formatters keyed by MockOutputFormat */
const MOCK_FORMAT_STRATEGIES: Record<MockOutputFormat, MockFormatStrategy> = {
  lines: (rows, keys) => {
    if (keys.length === 1) {
      return rows.map((r) => String(r[keys[0]])).join('\n')
    }
    return rows.map((r) => keys.map((k) => `${k}=${r[k]}`).join('  ')).join('\n')
  },
  json: (rows) => JSON.stringify(rows, null, 2),
  csv: (rows, keys) => {
    const esc = (v: string | number) => {
      const s = String(v)
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
    }
    return [keys.join(','), ...rows.map((r) => keys.map((k) => esc(r[k])).join(','))].join('\n')
  },
  markdown: (rows, keys) => {
    const esc = (v: string | number) => String(v).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
    const header = `| ${keys.join(' | ')} |`
    const sep = `| ${keys.map(() => '---').join(' | ')} |`
    const body = rows.map((r) => `| ${keys.map((k) => esc(r[k])).join(' | ')} |`)
    return [header, sep, ...body].join('\n')
  },
  sql: (rows, keys, tableName) => {
    const safeTable =
      (tableName || 'mock_data').replace(/[^a-zA-Z0-9_]/g, '').slice(0, MAX_TABLE_NAME_LENGTH) || 'mock_data'
    const cols = keys.map((k) => `\`${k}\``).join(', ')
    const vals = rows.map((r) => {
      const formatted = keys.map((k) => {
        const v = r[k]
        if (typeof v === 'number') {
          return Number.isFinite(v) ? String(v) : '0'
        }
        return `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`
      })
      return `  (${formatted.join(', ')})`
    })
    return `INSERT INTO \`${safeTable}\` (${cols}) VALUES\n${vals.join(',\n')};`
  }
}

export function generateMockDataset(options: MockGenerateOptions): {
  output: string
  rows: MockRowRecord[]
} {
  const rawCount = Number.isFinite(options.count) ? Math.round(options.count) : 10
  const count = Math.max(MIN_MOCK_COUNT, Math.min(MAX_MOCK_COUNT, rawCount))
  const rng = options.rng ?? Math.random
  const prefix = (options.prefix ?? 'SO2026').replace(/[\r\n\t]/g, '').trim().slice(0, MAX_PREFIX_LENGTH) || 'SO2026'
  const tableName = options.tableName?.trim() || (options.kind === 'order-records' ? 'biz_orders' : 'mock_records')

  const rowStrategy = MOCK_ROW_STRATEGIES[options.kind] ?? MOCK_ROW_STRATEGIES.uuid
  const rows: MockRowRecord[] = Array.from({ length: count }, (_, index) =>
    rowStrategy({ index, prefix, rng })
  )

  if (rows.length === 0) {
    return { rows, output: '' }
  }
  const keys = Object.keys(rows[0])
  const formatStrategy = MOCK_FORMAT_STRATEGIES[options.format] ?? MOCK_FORMAT_STRATEGIES.lines
  return {
    rows,
    output: formatStrategy(rows, keys, tableName)
  }
}

// ============================================================================
// 4. Pomodoro Focus Helpers
// ============================================================================

export interface FocusSessionRecord {
  id: string
  task: string
  minutes: number
  finishedAt: string
}

export function formatPomodoroClock(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0
  const hours = Math.floor(safe / 3600)
  const mins = Math.floor((safe % 3600) / 60)
  const secs = safe % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return hours > 0 ? `${pad(hours)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`
}

export function buildFocusReviewMarkdown(
  sessions: readonly FocusSessionRecord[],
  dateLabel: string
): string {
  const safeSessions = Array.isArray(sessions) ? sessions : []
  const totalMinutes = safeSessions.reduce((sum, s) => sum + (Number.isFinite(s.minutes) ? Math.max(0, s.minutes) : 0), 0)
  const lines = [
    `## 今日专注复盘（${dateLabel}）`,
    '',
    `- **完成番茄数**：${safeSessions.length} 次`,
    `- **累计专注时长**：${totalMinutes} 分钟`,
    ''
  ]
  if (safeSessions.length > 0) {
    lines.push('### 专注明细', '')
    for (const s of safeSessions) {
      const safeTask = (s.task || '自由专注').replace(/\r?\n/g, ' ').trim()
      const safeMins = Number.isFinite(s.minutes) ? Math.max(0, s.minutes) : 0
      lines.push(`- [x] ${s.finishedAt} · **${safeTask}**（${safeMins} 分钟）`)
    }
  }
  return lines.join('\n')
}
