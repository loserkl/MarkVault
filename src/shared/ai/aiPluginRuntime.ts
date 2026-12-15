import type {
  AiModelTier,
  AiPluginDefinition,
  AiPluginFieldSpec,
  PluginCategory,
  PluginIconName,
  PluginManifest
} from '../types'

const ALLOWED_ICONS = new Set<PluginIconName>([
  'braces',
  'database',
  'code',
  'wand',
  'hash',
  'clock',
  'table',
  'terminal',
  'file-text',
  'sparkles',
  'camera',
  'folder-search',
  'wifi',
  'ruler',
  'inbox',
  'layout-grid',
  'coffee',
  'sticky-note',
  'wallet',
  'hourglass',
  'package',
  'quote',
  'image-plus'
])

const ALLOWED_CATEGORIES = new Set<PluginCategory>(['developer', 'data', 'text', 'format'])
const ALLOWED_TIERS = new Set<AiModelTier>(['main', 'fast', 'reasoning', 'vision', 'embedding'])
const ALLOWED_OUTPUT_FORMATS = new Set(['markdown', 'text', 'json', 'code', 'mermaid'] as const)

export type AiGeneratedExtensionKind = 'ai-tool' | 'html-app' | 'script'

export interface AiGeneratedExtensionDraft {
  extensionKind: AiGeneratedExtensionKind
  manifest: PluginManifest
  /** Full single-file HTML+CSS+JS source when extensionKind === 'html-app' */
  htmlSource?: string
  summary: string
}

export type AiExtensionParseResult =
  | { ok: true; draft: AiGeneratedExtensionDraft }
  | { ok: false; error: string }

export const OFFLINE_AI_APP_CSP =
  "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:; connect-src 'none'; object-src 'none'; frame-ancestors 'self'; base-uri 'self';"

/**
 * Ensures AI-generated standalone HTML apps run 100% offline with zero external network egress.
 */
export function injectOfflineCspIntoHtml(rawHtml: string): string {
  const html = rawHtml.trim()
  if (!html) return ''
  // Remove any model-supplied CSP meta tag so our strict offline policy is always authoritative
  const stripped = html.replace(
    /<meta[^>]+http-equiv\s*=\s*["']?Content-Security-Policy["']?[^>]*>/gi,
    ''
  )
  const cspTag = `<meta http-equiv="Content-Security-Policy" content="${OFFLINE_AI_APP_CSP}">`
  if (/<head[^>]*>/i.test(stripped)) {
    return stripped.replace(/<head([^>]*)>/i, `<head$1>\n  ${cspTag}`)
  }
  if (/<html[^>]*>/i.test(stripped)) {
    return stripped.replace(/<html([^>]*)>/i, `<html$1>\n<head>\n  <meta charset="UTF-8">\n  ${cspTag}\n</head>`)
  }
  return `<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n  <meta charset="UTF-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1.0">\n  ${cspTag}\n</head>\n<body>\n${stripped}\n</body>\n</html>`
}

/**
 * Renders an `ai-tool` plugin's prompt template with main input and structured field values.
 */
export function renderAiPluginPrompt(
  def: AiPluginDefinition,
  mainInput: string,
  fieldValues: Record<string, string | boolean>
): { systemPrompt: string; userPrompt: string } {
  const normalizedValues = new Map<string, string>()
  for (const field of def.fields ?? []) {
    const raw = fieldValues[field.id]
    if (field.type === 'toggle') {
      const boolVal =
        typeof raw === 'boolean'
          ? raw
          : raw === 'true' || (raw === undefined && field.defaultValue === 'true')
      normalizedValues.set(field.id, boolVal ? '是' : '否')
    } else {
      const strVal = typeof raw === 'string' ? raw : field.defaultValue ?? ''
      normalizedValues.set(field.id, strVal.trim())
    }
  }
  // Also include any extra keys passed directly
  for (const [k, v] of Object.entries(fieldValues)) {
    if (!normalizedValues.has(k)) {
      normalizedValues.set(k, typeof v === 'boolean' ? (v ? '是' : '否') : String(v ?? '').trim())
    }
  }

  const usedKeys = new Set<string>()
  const trimmedInput = mainInput.trim()

  let userPrompt = (def.promptTemplate || '{{input}}').replace(
    /\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}/g,
    (_m, key: string) => {
      usedKeys.add(key)
      if (key === 'input') return trimmedInput
      return normalizedValues.get(key) ?? ''
    }
  )

  const extraLines: string[] = []
  for (const field of def.fields ?? []) {
    if (usedKeys.has(field.id)) continue
    const val = normalizedValues.get(field.id)
    if (val) {
      extraLines.push(`- ${field.label}：${val}`)
    }
  }
  if (extraLines.length > 0) {
    userPrompt = `${extraLines.join('\n')}\n\n${userPrompt}`
  }
  if (!usedKeys.has('input') && trimmedInput) {
    userPrompt = `${userPrompt.trim()}\n\n输入内容：\n${trimmedInput}`
  }

  return {
    systemPrompt: (def.systemPrompt || '你是 MarkVault 内置的智能扩展助手，请准确、清晰、结构化地完成任务。').trim(),
    userPrompt: userPrompt.trim()
  }
}

function slugifyId(raw: string, prefix: string): string {
  const ascii = raw
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
  if (ascii.length >= 2 && !ascii.startsWith('builtin.')) {
    const base = ascii.startsWith('ext.') ? ascii : `${prefix}${ascii}`
    return base.slice(0, 56)
  }
  // Deterministic fallback hash for non-ASCII Chinese names
  let hash = 2166136261
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return `${prefix}${(hash >>> 0).toString(36)}`
}

function sanitizeFields(raw: unknown): AiPluginFieldSpec[] {
  if (!Array.isArray(raw)) return []
  const out: AiPluginFieldSpec[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (out.length >= 10) break
    if (!item || typeof item !== 'object') continue
    const obj = item as Record<string, unknown>
    const label = typeof obj.label === 'string' ? obj.label.trim().slice(0, 28) : ''
    if (!label) continue
    const rawId = typeof obj.id === 'string' ? obj.id.trim() : ''
    const id =
      /^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/.test(rawId) && rawId !== 'input'
        ? rawId
        : `field_${out.length + 1}`
    if (seen.has(id)) continue
    seen.add(id)
    const rawType = typeof obj.type === 'string' ? obj.type.trim() : 'text'
    const type: AiPluginFieldSpec['type'] =
      rawType === 'select' || rawType === 'textarea' || rawType === 'toggle' ? rawType : 'text'
    const options =
      type === 'select' && Array.isArray(obj.options)
        ? obj.options
            .map((o) => String(o ?? '').trim())
            .filter(Boolean)
            .slice(0, 16)
        : undefined
    if (type === 'select' && (!options || options.length === 0)) continue
    out.push({
      id,
      label,
      type,
      placeholder:
        typeof obj.placeholder === 'string' ? obj.placeholder.trim().slice(0, 80) : undefined,
      defaultValue:
        typeof obj.defaultValue === 'string'
          ? obj.defaultValue.trim().slice(0, 120)
          : typeof obj.defaultValue === 'boolean'
            ? String(obj.defaultValue)
            : options?.[0],
      options,
      required: Boolean(obj.required)
    })
  }
  return out
}

function extractBalancedJsonBlocks(text: string): string[] {
  const candidates: string[] = []
  // 1. Prefer fenced ```json ... ``` blocks (take latest first so final answer wins)
  const fenceRe = /```(?:json|markvault-plugin)?\s*\n([\s\S]*?)```/gi
  let m: RegExpExecArray | null
  while ((m = fenceRe.exec(text)) !== null) {
    if (m[1]?.trim()) candidates.unshift(m[1].trim())
  }
  // 2. Fallback: find outermost balanced { ... } object
  const firstBrace = text.indexOf('{')
  const lastBrace = text.lastIndexOf('}')
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(text.slice(firstBrace, lastBrace + 1))
  }
  return candidates
}

function extractHtmlFence(text: string): string | null {
  const htmlRe = /```html\s*\n([\s\S]*?)```/gi
  let last: string | null = null
  let m: RegExpExecArray | null
  while ((m = htmlRe.exec(text)) !== null) {
    if (m[1]?.trim()) last = m[1].trim()
  }
  return last
}

/**
 * Parses an AI conversation reply into a validated MarkVault extension draft
 * supporting `ai-tool` (AI prompt + form), `html-app` (interactive offline UI), and `script` (sandbox JS).
 */
export function parseAiGeneratedExtension(
  rawReply: string,
  options?: { preserveId?: string }
): AiExtensionParseResult {
  const candidates = extractBalancedJsonBlocks(rawReply)
  let parsedObj: Record<string, unknown> | null = null
  for (const cand of candidates) {
    try {
      const val = JSON.parse(cand)
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        parsedObj = val as Record<string, unknown>
        break
      }
    } catch {
      // try next candidate
    }
  }

  if (!parsedObj) {
    return {
      ok: false,
      error: 'AI 回复中未解析到有效的扩展配置 JSON，请让 AI 重新生成完整配置。'
    }
  }

  const name =
    typeof parsedObj.name === 'string' && parsedObj.name.trim()
      ? parsedObj.name.trim().slice(0, 48)
      : ''
  if (!name) {
    return { ok: false, error: '生成的扩展缺少名称（name）。' }
  }

  const shortName =
    typeof parsedObj.shortName === 'string' && parsedObj.shortName.trim()
      ? parsedObj.shortName.trim().slice(0, 12)
      : name.slice(0, 8)
  const description =
    typeof parsedObj.description === 'string'
      ? parsedObj.description.trim().slice(0, 240)
      : `${name}（AI 对话生成）`
  const icon: PluginIconName =
    typeof parsedObj.icon === 'string' && ALLOWED_ICONS.has(parsedObj.icon as PluginIconName)
      ? (parsedObj.icon as PluginIconName)
      : 'sparkles'
  const category: PluginCategory =
    typeof parsedObj.category === 'string' &&
    ALLOWED_CATEGORIES.has(parsedObj.category as PluginCategory)
      ? (parsedObj.category as PluginCategory)
      : 'text'
  const summary =
    typeof parsedObj.summary === 'string' && parsedObj.summary.trim()
      ? parsedObj.summary.trim().slice(0, 240)
      : description

  const rawKind = String(parsedObj.kind ?? '').trim().toLowerCase()
  const htmlFromField =
    typeof parsedObj.html === 'string'
      ? parsedObj.html.trim()
      : typeof parsedObj.htmlCode === 'string'
        ? parsedObj.htmlCode.trim()
        : ''
  const htmlFromFence = extractHtmlFence(rawReply) || ''
  const htmlSource = htmlFromField || (rawKind === 'html-app' || rawKind === 'web-tool' ? htmlFromFence : '')

  // 1. Interactive offline HTML App extension
  if (rawKind === 'html-app' || rawKind === 'web-tool' || (!rawKind && htmlSource)) {
    if (!htmlSource || htmlSource.length < 30) {
      return { ok: false, error: '交互小应用扩展缺少完整的 HTML 代码。' }
    }
    if (htmlSource.length > 256 * 1024) {
      return { ok: false, error: 'HTML 代码过大（最大支持 256 KB）。' }
    }
    const id =
      options?.preserveId ||
      (typeof parsedObj.id === 'string' && /^[a-zA-Z0-9._-]{2,64}$/.test(parsedObj.id.trim()) && !parsedObj.id.trim().startsWith('builtin.')
        ? parsedObj.id.trim()
        : slugifyId(name, 'ext.app-'))
    const manifest: PluginManifest = {
      id,
      name,
      shortName,
      version: '1.0.0',
      author: 'AI 工坊生成',
      description,
      icon,
      category,
      kind: 'web-tool',
      compatibility: 'web-app',
      aiAppGenerated: true,
      outputLanguage: 'html'
    }
    return {
      ok: true,
      draft: {
        extensionKind: 'html-app',
        manifest,
        htmlSource,
        summary
      }
    }
  }

  // 2. Sandboxed JS script extension
  if (rawKind === 'script' || (typeof parsedObj.scriptCode === 'string' && parsedObj.scriptCode.trim())) {
    const scriptCode = typeof parsedObj.scriptCode === 'string' ? parsedObj.scriptCode.trim() : ''
    if (!scriptCode) {
      return { ok: false, error: '脚本扩展缺少 scriptCode 代码。' }
    }
    if (scriptCode.length > 128 * 1024) {
      return { ok: false, error: '脚本代码不能超过 128 KB。' }
    }
    const id =
      options?.preserveId ||
      (typeof parsedObj.id === 'string' && /^[a-zA-Z0-9._-]{2,64}$/.test(parsedObj.id.trim()) && !parsedObj.id.trim().startsWith('builtin.')
        ? parsedObj.id.trim()
        : slugifyId(name, 'ext.js-'))
    const manifest: PluginManifest = {
      id,
      name,
      shortName,
      version: '1.0.0',
      author: 'AI 工坊生成',
      description,
      icon,
      category,
      kind: 'script',
      compatibility: 'boop-js',
      sampleInput: typeof parsedObj.sampleInput === 'string' ? parsedObj.sampleInput.slice(0, 8000) : '',
      outputLanguage:
        typeof parsedObj.outputLanguage === 'string' ? parsedObj.outputLanguage.trim().slice(0, 24) : 'text',
      scriptCode
    }
    return {
      ok: true,
      draft: {
        extensionKind: 'script',
        manifest,
        summary
      }
    }
  }

  // 3. AI Smart Extension (kind === 'ai-tool')
  const rawAiCfg =
    parsedObj.aiConfig && typeof parsedObj.aiConfig === 'object'
      ? (parsedObj.aiConfig as Record<string, unknown>)
      : parsedObj
  const systemPrompt =
    typeof rawAiCfg.systemPrompt === 'string' ? rawAiCfg.systemPrompt.trim().slice(0, 12000) : ''
  const promptTemplate =
    typeof rawAiCfg.promptTemplate === 'string'
      ? rawAiCfg.promptTemplate.trim().slice(0, 12000)
      : ''

  if (!systemPrompt && !promptTemplate) {
    return {
      ok: false,
      error: 'AI 智能扩展必须包含 systemPrompt 或 promptTemplate。'
    }
  }

  const tier: AiModelTier =
    typeof rawAiCfg.tier === 'string' && ALLOWED_TIERS.has(rawAiCfg.tier as AiModelTier)
      ? (rawAiCfg.tier as AiModelTier)
      : 'main'
  const rawFmt = typeof rawAiCfg.outputFormat === 'string' ? rawAiCfg.outputFormat.trim() : 'markdown'
  const outputFormat = (ALLOWED_OUTPUT_FORMATS as ReadonlySet<string>).has(rawFmt)
    ? (rawFmt as AiPluginDefinition['outputFormat'])
    : 'markdown'
  const fields = sanitizeFields(rawAiCfg.fields)
  const quickFollowUps = Array.isArray(rawAiCfg.quickFollowUps)
    ? rawAiCfg.quickFollowUps
        .map((q) => String(q ?? '').trim().slice(0, 40))
        .filter(Boolean)
        .slice(0, 6)
    : ['再精简一点', '换更专业语气', '整理成表格']

  const id =
    options?.preserveId ||
    (typeof parsedObj.id === 'string' && /^[a-zA-Z0-9._-]{2,64}$/.test(parsedObj.id.trim()) && !parsedObj.id.trim().startsWith('builtin.')
      ? parsedObj.id.trim()
      : slugifyId(name, 'ext.ai-'))

  const aiConfig: AiPluginDefinition = {
    systemPrompt: systemPrompt || `你是「${name}」专属 AI 助手。${description}`,
    promptTemplate: promptTemplate || '{{input}}',
    fields,
    tier,
    outputFormat,
    inputLabel:
      typeof rawAiCfg.inputLabel === 'string' && rawAiCfg.inputLabel.trim()
        ? rawAiCfg.inputLabel.trim().slice(0, 40)
        : '输入内容',
    inputPlaceholder:
      typeof rawAiCfg.inputPlaceholder === 'string' && rawAiCfg.inputPlaceholder.trim()
        ? rawAiCfg.inputPlaceholder.trim().slice(0, 140)
        : '在此粘贴或输入需要处理的内容…',
    requiresInput: rawAiCfg.requiresInput !== false,
    quickFollowUps
  }

  const manifest: PluginManifest = {
    id,
    name,
    shortName,
    version: '1.0.0',
    author: 'AI 工坊生成',
    description,
    icon,
    category,
    kind: 'ai-tool',
    compatibility: 'markvault',
    sampleInput:
      typeof parsedObj.sampleInput === 'string' ? parsedObj.sampleInput.slice(0, 8000) : '',
    outputLanguage: outputFormat === 'json' ? 'json' : outputFormat === 'mermaid' ? 'mermaid' : 'markdown',
    aiConfig
  }

  return {
    ok: true,
    draft: {
      extensionKind: 'ai-tool',
      manifest,
      summary
    }
  }
}

export interface AiExtensionStarter {
  label: string
  badge: string
  preferredKind: 'auto' | AiGeneratedExtensionKind
  prompt: string
}

export const AI_EXTENSION_STARTERS: readonly AiExtensionStarter[] = [
  {
    label: '房贷/收益可视化计算器',
    badge: '交互小应用',
    preferredKind: 'html-app',
    prompt:
      '帮我做一个「房贷与提前还款计算器」交互小应用插件：纯白 Apple 极简风格，支持输入贷款总额、年限、年利率和等额本息/等额本金切换，实时计算月供、总利息和节省金额，并绘制直观的本金/利息占比条和前 12 期明细表。'
  },
  {
    label: '会议倒计时与议程器',
    badge: '交互小应用',
    preferredKind: 'html-app',
    prompt:
      '帮我做一个「会议议程倒计时器」交互小应用插件：可以添加多个议程项和时长，支持开始/暂停/下一项/加时 5 分钟，大号等宽数字倒计时显示，最后 1 分钟温柔变色提醒，纯白清爽布局。'
  },
  {
    label: '高情商沟通回复助手',
    badge: 'AI 扩展',
    preferredKind: 'ai-tool',
    prompt:
      '帮我做一个「高情商回复助手」AI 扩展插件：提供「对方身份」（老板/同事/客户/朋友）、「沟通立场」（礼貌拒绝/推进催办/感谢致歉/争取资源）两个下拉选项，输入收到的原消息后，输出委婉版、专业版、坚定版三套可直接发送的回复。'
  },
  {
    label: '合同/需求文档风险审查',
    badge: 'AI 扩展',
    preferredKind: 'ai-tool',
    prompt:
      '帮我做一个「文档与合同风险审查」AI 扩展插件：可选「审查视角」（甲方/乙方/法务/产品评审）和「严格程度」（常规/严格），粘贴条款或方案后输出高/中/低风险表格、潜在歧义点及可直接替换的修改措辞。'
  },
  {
    label: '小红书/公众号排版改写',
    badge: 'AI 扩展',
    preferredKind: 'ai-tool',
    prompt:
      '帮我做一个「多平台分享文案改写」AI 扩展插件：可选目标平台（公众号深度文/小红书笔记/朋友圈短评/技术社区）和风格语气，输入草稿或笔记要点，自动输出 3 个备选标题、完整正文和话题标签。'
  },
  {
    label: '本地脱敏提取脚本',
    badge: 'JS 脚本',
    preferredKind: 'script',
    prompt:
      '帮我做一个完全离线的本地脚本插件「敏感信息一键脱敏」：自动识别文本中的中国大陆手机号、身份证号、邮箱地址和银行卡号，保留首尾字符其余替换为星号，并在末尾附带替换次数统计。'
  }
]

export const AI_EXTENSION_BUILDER_SYSTEM_PROMPT = `你是 MarkVault 的「AI 插件扩展架构师」。用户会用自然语言描述他想要的效率工具或工作流，你需要通过对话帮助他设计、生成并迭代一个立即可安装的 MarkVault 插件扩展。

你支持生成以下 3 种扩展形态（根据需求自动选择最合适的一种，或严格遵从用户指定的形态）：

1. **"kind": "html-app"** —— 交互式离线小应用插件（适合计算器、计时器、打卡、看板、单位换算、小工具、可视化表单/图表等需要独立 UI 交互的场景）
   - 必须给出完整可离线运行的单页 HTML（内联 <style> 与 <script>，绝不引用外部 CDN/字体/脚本，因为运行环境完全离线且禁止外联）。
   - 视觉规范：纯白背景 (#FFFFFF)、柔和分割线 (#E5E7EB)、主色 (#2563EB)、圆角卡片 (12px)、清晰间距、原生系统字体、数字 tabular-nums、响应式布局，避免花哨渐变。
   - **重要**：为了避免 JSON 转义出错，当生成 html-app 时，请先输出一个 \`\`\`json\`\`\` 元数据块（不含 html 字段），再紧接着输出一个完整的 \`\`\`html\`\`\` 代码块！

2. **"kind": "ai-tool"** —— AI 智能扩展插件（适合需要调用大模型进行写作、改写、翻译、评审、分析、提取、出题、周报、SQL 生成等场景）
   - 输出包含结构化配置表单 \`aiConfig.fields\`（最多 6 个高频实用控件：select / text / textarea / toggle）以及高质量的 \`systemPrompt\` 和使用 \`{{input}}\` / \`{{fieldId}}\` 占位符的 \`promptTemplate\`。

3. **"kind": "script"** —— 零权限本地 JS 转换脚本（适合纯离线文本/数据批量处理、正则提取、格式转换、脱敏等）
   - \`scriptCode\` 必须定义 \`function transform(input) { ... return outputString; }\`，仅用纯 ES 标准语法，不得使用 fetch / window / document / require。

输出格式严格要求：
- 先用 2~3 句简洁友好的中文说明你设计的思路或本次修改点。
- 然后输出一个标准 \`\`\`json\`\`\` 代码块（严格合法 JSON，禁止注释与尾逗号）：
  - \`ai-tool\` 示例结构：
    \`\`\`json
    {
      "kind": "ai-tool",
      "name": "高情商回复助手",
      "shortName": "高情商回复",
      "description": "按关系与立场生成三档可直接发送的高情商回复",
      "icon": "sparkles",
      "category": "text",
      "sampleInput": "对方发来：这个需求明天上午能上线吗？",
      "aiConfig": {
        "tier": "main",
        "outputFormat": "markdown",
        "inputLabel": "收到的消息或场景",
        "inputPlaceholder": "粘贴对方发来的消息…",
        "fields": [
          { "id": "relation", "label": "对方身份", "type": "select", "options": ["上级/老板", "平级同事", "客户", "朋友"], "defaultValue": "上级/老板" },
          { "id": "stance", "label": "目标立场", "type": "select", "options": ["礼貌拒绝", "争取时间", "积极响应", "温和催办"], "defaultValue": "争取时间" }
        ],
        "systemPrompt": "你是一位擅长职场与人际沟通的专家……",
        "promptTemplate": "对方身份：{{relation}}\\n期望立场：{{stance}}\\n\\n收到的消息：\\n{{input}}\\n\\n请给出委婉、专业、坚定三个版本可直接发送的回复。",
        "quickFollowUps": ["再简短一点", "语气更温和", "改成英文邮件"]
      }
    }
    \`\`\`
  - \`script\` 示例结构：
    \`\`\`json
    {
      "kind": "script",
      "name": "敏感信息脱敏",
      "shortName": "信息脱敏",
      "description": "离线脱敏手机号、邮箱与身份证号",
      "icon": "hash",
      "category": "text",
      "outputLanguage": "text",
      "sampleInput": "联系人张三，手机 13812345678，邮箱 zhangsan@example.com",
      "scriptCode": "function transform(input) {\\n  return String(input).replace(/(1[3-9]\\\\d)\\\\d{4}(\\\\d{4})/g, '$1****$2');\\n}"
    }
    \`\`\`
  - \`html-app\` 示例结构：先输出 \`\`\`json\`\`\` 元数据块（含 kind:"html-app", name, shortName, description, icon, category），再紧接着输出完整的 \`\`\`html\`\`\` 代码块。

可用 icon 仅限：sparkles, wand, braces, database, code, hash, clock, table, terminal, file-text, layout-grid, wallet, hourglass, quote, package, sticky-note, ruler。
可用 category 仅限：developer, data, text, format。
当用户在后续轮次提出修改意见时，请保留既有优点并输出更新后的完整 JSON（以及 html-app 时的完整 HTML 代码块），方便用户一键预览和安装。`
