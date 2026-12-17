import type { AiProviderPreset } from './types'
import { getModelContextWindow } from './ai/tokens'

export type AiModelCapability = 'reasoning' | 'vision' | 'image' | 'fast' | 'long' | 'code' | 'local'

export interface AiRecommendedModel {
  id: string
  note: string
  capabilities: AiModelCapability[]
  contextLabel?: string
}

export interface AiProviderPresetMeta {
  id: AiProviderPreset
  label: string
  baseUrl: string
  defaultModel: string
  requiresKey: boolean
  hint: string
  recommendedModels: AiRecommendedModel[]
}

export const AI_MODEL_CAPABILITY_LABELS: Record<AiModelCapability, string> = {
  reasoning: '推理',
  vision: '视觉',
  image: '生图',
  fast: '高速',
  long: '长文',
  code: '代码',
  local: '本地'
}

export const AI_PROVIDER_PRESETS: AiProviderPresetMeta[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    requiresKey: true,
    hint: '中文文采、代码与深度推理均表现极佳，deepseek-reasoner 原生展示思考链路',
    recommendedModels: [
      { id: 'deepseek-chat', note: 'V3 旗舰 · 写作/通用均衡', capabilities: ['code'], contextLabel: '64K' },
      { id: 'deepseek-reasoner', note: 'R1 推理 · 深度思考与复杂分析', capabilities: ['reasoning', 'code'], contextLabel: '64K' }
    ]
  },
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4.1-mini',
    requiresKey: true,
    hint: '兼容 Chat Completions 与 Responses API，覆盖 GPT-4.1、GPT-4o 与 o 系列推理',
    recommendedModels: [
      { id: 'gpt-4.1', note: '旗舰主力 · 编程与长文精准指令', capabilities: ['vision', 'code', 'long'], contextLabel: '1M' },
      { id: 'gpt-4.1-mini', note: '高性价比 · 日常写作与快速响应', capabilities: ['vision', 'fast'], contextLabel: '1M' },
      { id: 'gpt-4o', note: '多模态均衡 · 识图与自然对话', capabilities: ['vision'], contextLabel: '128K' },
      { id: 'o4-mini', note: '轻量推理 · 数学与代码排查', capabilities: ['reasoning', 'vision', 'code'], contextLabel: '200K' },
      { id: 'o3', note: '深度推理 · 复杂架构与逻辑推演', capabilities: ['reasoning', 'vision'], contextLabel: '200K' },
      { id: 'gpt-image-1', note: 'GPT Image 1 · 高清文字排版与写实生图', capabilities: ['image'] },
      { id: 'dall-e-3', note: 'DALL·E 3 · 创意插画与海报生成', capabilities: ['image'] }
    ]
  },
  {
    id: 'anthropic',
    label: 'Claude',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-20250514',
    requiresKey: true,
    hint: 'Anthropic 原生接口，长文理解、细腻中文写作与工程代码口碑出众',
    recommendedModels: [
      { id: 'claude-sonnet-4-20250514', note: 'Sonnet 4 · 写作与开发主力', capabilities: ['vision', 'code', 'long'], contextLabel: '200K' },
      { id: 'claude-opus-4-20250514', note: 'Opus 4 · 深度洞察与长篇创作', capabilities: ['reasoning', 'vision', 'code', 'long'], contextLabel: '200K' },
      { id: 'claude-3-7-sonnet-20250219', note: '3.7 Sonnet · 混合推理旗舰', capabilities: ['reasoning', 'vision', 'code'], contextLabel: '200K' },
      { id: 'claude-3-5-haiku-20241022', note: 'Haiku · 秒级响应与润色翻译', capabilities: ['fast'], contextLabel: '200K' }
    ]
  },
  {
    id: 'gemini',
    label: 'Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash',
    requiresKey: true,
    hint: 'Google Gemini OpenAI 兼容接口，百万级上下文、原生识图与高性价比推理',
    recommendedModels: [
      { id: 'gemini-2.5-pro', note: '2.5 Pro · 顶级推理与百万长文', capabilities: ['reasoning', 'vision', 'long', 'code'], contextLabel: '1M' },
      { id: 'gemini-2.5-flash', note: '2.5 Flash · 极速全能多模态', capabilities: ['reasoning', 'vision', 'fast', 'long'], contextLabel: '1M' },
      { id: 'gemini-2.5-flash-image', note: 'Nano Banana · 原生对话生图与局部编辑', capabilities: ['image', 'vision', 'fast'] },
      { id: 'gemini-2.5-flash-lite', note: 'Flash-Lite · 轻量秒回与摘要', capabilities: ['fast', 'long'], contextLabel: '1M' }
    ]
  },
  {
    id: 'qwen',
    label: '通义千问',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    requiresKey: true,
    hint: '阿里云百炼 OpenAI 兼容接口，覆盖 Qwen3、QwQ 推理与 Qwen-VL 多模态',
    recommendedModels: [
      { id: 'qwen-plus', note: '均衡主力 · 中文总结与改写', capabilities: ['long'], contextLabel: '128K' },
      { id: 'qwen-max', note: '旗舰大模型 · 深度创作与分析', capabilities: ['code'], contextLabel: '32K' },
      { id: 'qwq-plus', note: 'QwQ 深度推理 · 思考链拆解', capabilities: ['reasoning'], contextLabel: '128K' },
      { id: 'qwen-turbo', note: '极速低价 · 翻译与日常问答', capabilities: ['fast', 'long'], contextLabel: '1M' },
      { id: 'qwen-vl-max', note: '视觉旗舰 · 截图与表格识别', capabilities: ['vision'], contextLabel: '32K' }
    ]
  },
  {
    id: 'zhipu',
    label: '智谱 GLM',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-flash',
    requiresKey: true,
    hint: 'GLM-4.5 / GLM-Z1 推理与免费高速模型 glm-4-flash',
    recommendedModels: [
      { id: 'glm-4.5', note: 'GLM-4.5 · 综合写作与工具调用', capabilities: ['reasoning', 'code'], contextLabel: '128K' },
      { id: 'glm-4-plus', note: 'GLM-4-Plus · 中文精炼高质感', capabilities: ['long'], contextLabel: '128K' },
      { id: 'glm-4-flash', note: 'GLM-4-Flash · 免费极速日常主力', capabilities: ['fast', 'long'], contextLabel: '128K' },
      { id: 'glm-z1-air', note: 'GLM-Z1 · 高性价比深度推理', capabilities: ['reasoning'], contextLabel: '128K' },
      { id: 'glm-4v-plus', note: 'GLM-4V · 截图理解与 OCR 提取', capabilities: ['vision'], contextLabel: '16K' },
      { id: 'cogview-4', note: 'CogView-4 · 中文语义高精度绘图', capabilities: ['image'] }
    ]
  },
  {
    id: 'moonshot',
    label: 'Kimi',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'kimi-k2-0711-preview',
    requiresKey: true,
    hint: 'Kimi K2 与超长上下文阅读整理，中文逻辑流畅自然',
    recommendedModels: [
      { id: 'kimi-k2-0711-preview', note: 'Kimi K2 · 代码与 Agent 旗舰', capabilities: ['code', 'long'], contextLabel: '128K' },
      { id: 'moonshot-v1-auto', note: '智能窗口 · 自动适配长短文', capabilities: ['long'], contextLabel: '128K' },
      { id: 'moonshot-v1-128k', note: '128K 长文 · 整本资料研读', capabilities: ['long'], contextLabel: '128K' },
      { id: 'moonshot-v1-32k', note: '32K 均衡 · 常用文档问答', capabilities: ['fast'], contextLabel: '32K' }
    ]
  },
  {
    id: 'siliconflow',
    label: '硅基流动',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'deepseek-ai/DeepSeek-V3',
    requiresKey: true,
    hint: '国内一站式高速托管 DeepSeek-R1/V3、Qwen3、GLM 与多模态开源旗舰',
    recommendedModels: [
      { id: 'deepseek-ai/DeepSeek-V3', note: 'DeepSeek V3 · 稳定高并发主力', capabilities: ['code'], contextLabel: '64K' },
      { id: 'deepseek-ai/DeepSeek-R1', note: 'DeepSeek R1 · 满血推理思考链', capabilities: ['reasoning', 'code'], contextLabel: '64K' },
      { id: 'Qwen/Qwen3-235B-A22B', note: 'Qwen3-235B · 开源旗舰混合推理', capabilities: ['reasoning', 'code', 'long'], contextLabel: '128K' },
      { id: 'Qwen/Qwen3-32B', note: 'Qwen3-32B · 高性价比高速响应', capabilities: ['reasoning', 'fast'], contextLabel: '128K' },
      { id: 'Qwen/Qwen2.5-VL-72B-Instruct', note: 'Qwen2.5-VL · 高精度视觉识图', capabilities: ['vision'], contextLabel: '32K' },
      { id: 'black-forest-labs/FLUX.1-schnell', note: 'FLUX.1 Schnell · 免费极速 AI 绘画', capabilities: ['image', 'fast'] },
      { id: 'Kwai-Kolors/Kolors', note: '可图 Kolors · 中文创意插画生图', capabilities: ['image'] }
    ]
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'anthropic/claude-sonnet-4',
    requiresKey: true,
    hint: '单个 Key 聚合 Claude、GPT-4.1、Gemini 2.5、DeepSeek 等全球顶级模型',
    recommendedModels: [
      { id: 'anthropic/claude-sonnet-4', note: 'Claude Sonnet 4 · 写作与代码首选', capabilities: ['vision', 'code', 'long'], contextLabel: '200K' },
      { id: 'google/gemini-2.5-pro', note: 'Gemini 2.5 Pro · 百万长文推理', capabilities: ['reasoning', 'vision', 'long'], contextLabel: '1M' },
      { id: 'openai/gpt-4.1', note: 'GPT-4.1 · 全面精准指令遵循', capabilities: ['vision', 'code', 'long'], contextLabel: '1M' },
      { id: 'deepseek/deepseek-r1', note: 'DeepSeek R1 · 复杂深度推演', capabilities: ['reasoning', 'code'], contextLabel: '64K' },
      { id: 'deepseek/deepseek-chat-v3-0324', note: 'DeepSeek V3 · 极高性价比主力', capabilities: ['code'], contextLabel: '64K' },
      { id: 'google/gemini-2.5-flash-image-preview', note: 'Gemini Image · 对话原生生成配图', capabilities: ['image', 'vision'] }
    ]
  },
  {
    id: 'doubao',
    label: '豆包 / 火山方舟',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultModel: 'doubao-1-5-pro-32k-250115',
    requiresKey: true,
    hint: '字节火山方舟接口，支持豆包 1.5 Pro / 深度思考模型及托管 DeepSeek（也可填接入点 ep-xxx）',
    recommendedModels: [
      { id: 'doubao-1-5-pro-32k-250115', note: '豆包 1.5 Pro · 中文流畅自然', capabilities: ['fast'], contextLabel: '32K' },
      { id: 'doubao-1-5-thinking-pro-250415', note: '豆包深度思考 · 强推理分析', capabilities: ['reasoning'], contextLabel: '128K' },
      { id: 'doubao-1-5-vision-pro-32k-250115', note: '豆包视觉 · 截图与文档理解', capabilities: ['vision'], contextLabel: '32K' },
      { id: 'deepseek-r1-250120', note: '火山托管 DeepSeek R1 · 低延迟', capabilities: ['reasoning'], contextLabel: '64K' }
    ]
  },
  {
    id: 'xai',
    label: 'xAI Grok',
    baseUrl: 'https://api.x.ai/v1',
    defaultModel: 'grok-3',
    requiresKey: true,
    hint: 'xAI 官方 OpenAI 兼容接口，支持 Grok 3 / Grok 3 Mini 推理与视觉',
    recommendedModels: [
      { id: 'grok-3', note: 'Grok 3 · 旗舰逻辑与犀利洞察', capabilities: ['code', 'long'], contextLabel: '128K' },
      { id: 'grok-3-mini', note: 'Grok 3 Mini · 高速推理思考', capabilities: ['reasoning', 'fast'], contextLabel: '128K' },
      { id: 'grok-2-vision-1212', note: 'Grok 2 Vision · 图像理解', capabilities: ['vision'], contextLabel: '32K' },
      { id: 'grok-2-image', note: 'Grok 2 Image · 高质感创意绘图', capabilities: ['image'] }
    ]
  },
  {
    id: 'groq',
    label: 'Groq 极速',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    requiresKey: true,
    hint: 'LPU 硬件级超低延迟推理，适合秒级润色、翻译、幽灵补全与实时问答',
    recommendedModels: [
      { id: 'llama-3.3-70b-versatile', note: 'Llama 3.3 70B · 秒级多语言主力', capabilities: ['fast', 'long'], contextLabel: '128K' },
      { id: 'qwen-qwq-32b', note: 'QwQ 32B · 超高速思考链推理', capabilities: ['reasoning', 'fast'], contextLabel: '128K' },
      { id: 'deepseek-r1-distill-llama-70b', note: 'R1-Distill 70B · 极速推理分析', capabilities: ['reasoning', 'fast'], contextLabel: '128K' }
    ]
  },
  {
    id: 'ollama',
    label: '本地 Ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen3:8b',
    requiresKey: false,
    hint: '完全本地离线运行，无需 API Key，零外网数据流出，保护敏感笔记隐私',
    recommendedModels: [
      { id: 'qwen3:8b', note: 'Qwen3 8B · 本地中文与思考模式首选', capabilities: ['local', 'reasoning'], contextLabel: '32K' },
      { id: 'deepseek-r1:8b', note: 'DeepSeek-R1 8B · 本地轻量推理', capabilities: ['local', 'reasoning'], contextLabel: '32K' },
      { id: 'qwen2.5:14b', note: 'Qwen2.5 14B · 本地长文与代码', capabilities: ['local', 'code'], contextLabel: '32K' },
      { id: 'gemma3:12b', note: 'Gemma 3 12B · 本地多模态识图', capabilities: ['local', 'vision'], contextLabel: '128K' },
      { id: 'llama3.3', note: 'Llama 3.3 · 英文与综合写作', capabilities: ['local'], contextLabel: '128K' }
    ]
  },
  {
    id: 'lmstudio',
    label: 'LM Studio',
    baseUrl: 'http://127.0.0.1:1234/v1',
    defaultModel: 'qwen3-8b',
    requiresKey: false,
    hint: '本机 LM Studio 图形化本地服务（默认端口 1234），点「获取模型」自动读取已加载模型',
    recommendedModels: [
      { id: 'qwen3-8b', note: 'Qwen3 8B · 本机中文与推理', capabilities: ['local', 'reasoning'], contextLabel: '32K' },
      { id: 'deepseek-r1-distill-qwen-7b', note: 'R1 Distill 7B · 轻量思考链', capabilities: ['local', 'reasoning'], contextLabel: '32K' },
      { id: 'gemma-3-12b-it', note: 'Gemma 3 12B · 本机识图问答', capabilities: ['local', 'vision'], contextLabel: '128K' }
    ]
  },
  {
    id: 'custom',
    label: '自定义兼容',
    baseUrl: '',
    defaultModel: '',
    requiresKey: false,
    hint: '任意 OpenAI / Claude 兼容中转或企业内网地址，粘贴地址可自动获取模型',
    recommendedModels: []
  }
]

export function getAiProviderPreset(id: AiProviderPreset): AiProviderPresetMeta {
  return AI_PROVIDER_PRESETS.find((p) => p.id === id) ?? AI_PROVIDER_PRESETS[0]
}

const RECOMMENDED_INDEX = new Map<string, AiRecommendedModel>()
for (const preset of AI_PROVIDER_PRESETS) {
  for (const m of preset.recommendedModels) {
    RECOMMENDED_INDEX.set(m.id.toLowerCase(), m)
  }
}

export interface InferredModelMeta {
  capabilities: AiModelCapability[]
  contextLabel?: string
  note?: string
}

const DEDICATED_IMAGE_GEN_RE =
  /(?:^|\/)(?:dall-e|gpt-image|imagen|flux(?:\.|[-_/])|kolors|cogview|sdxl|stable-diffusion|midjourney|ideogram|recraft|seedream|wanx|qwen-image|grok-2-image|aurora|playground-v|janus-pro|hunyuan-image|jimeng|kling-image)|(?:^|[-_/])(?:text-to-image|t2i)(?:$|[-_/])/i

const CHAT_IMAGE_GEN_RE =
  /(?:gemini-[^/\s]*image|image-generation|image-preview|nano-banana|gpt-4o-image|4o-image|sora[-_]?image|gpt-image-chat)/i

/** True when model ID uses OpenAI-style `/images/generations` rather than `/chat/completions`. */
export function isDedicatedImageGenModel(modelId: string): boolean {
  const clean = (modelId || '').trim().toLowerCase()
  if (!clean) return false
  if (CHAT_IMAGE_GEN_RE.test(clean)) return false
  return DEDICATED_IMAGE_GEN_RE.test(clean)
}

/** True when model ID generates images natively inside `/chat/completions` (e.g. Gemini Image / Nano Banana / GPT-4o-image). */
export function isChatImageGenModel(modelId: string): boolean {
  const clean = (modelId || '').trim().toLowerCase()
  if (!clean) return false
  return CHAT_IMAGE_GEN_RE.test(clean)
}

/** True when model ID supports generating images (either via `/images/generations` or multimodal chat). */
export function isImageCapableModel(modelId: string): boolean {
  return isDedicatedImageGenModel(modelId) || isChatImageGenModel(modelId)
}

/**
 * Infers concise capability tags and context badge for any model ID (curated or fetched dynamically).
 */
export function inferModelMeta(modelId: string, isLocal = false): InferredModelMeta {
  const clean = (modelId || '').trim()
  const lower = clean.toLowerCase()
  const exact = RECOMMENDED_INDEX.get(lower)
  if (exact) {
    const caps = isLocal && !exact.capabilities.includes('local')
      ? (['local', ...exact.capabilities] as AiModelCapability[])
      : exact.capabilities
    return {
      capabilities: caps,
      contextLabel: exact.contextLabel,
      note: exact.note
    }
  }

  const caps: AiModelCapability[] = []
  if (isLocal) caps.push('local')
  if (isImageCapableModel(clean)) {
    caps.push('image')
  }
  if (/(?:reasoner|deepseek-r1|\br1\b|qwq|thinking|\bo1\b|\bo3\b|\bo4\b|glm-z1|grok-3-mini|qwen3|claude-3-7|claude-opus-4)/i.test(lower)) {
    caps.push('reasoning')
  }
  if (/(?:vision|-vl\b|4v|gpt-4o|gpt-4\.1|claude-(?:3|sonnet-4|opus-4)|gemini-|gemma3|gemma-3|llava|pixtral)/i.test(lower)) {
    caps.push('vision')
  }
  if (/(?:flash|mini|haiku|turbo|lite|instant|8b|7b|groq|schnell)/i.test(lower)) {
    caps.push('fast')
  }
  if (/(?:coder|codestral|sonnet-4|opus-4|deepseek-v3|deepseek-chat|gpt-4\.1|kimi-k2)/i.test(lower)) {
    caps.push('code')
  }

  const win = getModelContextWindow(clean)
  const contextLabel =
    win >= 1_000_000
      ? '1M'
      : win >= 200_000
        ? '200K'
        : win >= 128_000
          ? '128K'
          : win >= 64_000
            ? '64K'
            : undefined
  if (win >= 128_000 && !caps.includes('long') && caps.length < 3) {
    caps.push('long')
  }

  return {
    capabilities: caps.slice(0, 3),
    contextLabel
  }
}

/**
 * Extracts URL and optional API key when a user pastes them together in one string
 * (e.g. "https://relay.example.com/v1 sk-xxxxx" or multi-line "Base URL: ...\nKey: sk-...").
 */
export function parseAiPasteInput(raw: string): { url?: string; apiKey?: string } {
  const text = raw.trim()
  if (!text) return {}
  const urlMatch = text.match(/https?:\/\/[^\s"'<>，,;；]+/i)
  const url = urlMatch ? urlMatch[0].replace(/[.,;，；]+$/, '') : undefined

  const remainder = urlMatch ? text.replace(urlMatch[0], ' ') : text
  const keyMatch = remainder.match(
    /\b(?:sk-or-v1-[a-zA-Z0-9_-]{12,}|sk-[a-zA-Z0-9_-]{8,}|AIza[0-9A-Za-z_-]{20,}|gsk_[a-zA-Z0-9_-]{12,}|xai-[a-zA-Z0-9_-]{12,}|csk-[a-zA-Z0-9_-]{12,}|sess-[a-zA-Z0-9_-]{12,})\b/
  )
  const apiKey = keyMatch ? keyMatch[0] : undefined
  return { url, apiKey }
}
