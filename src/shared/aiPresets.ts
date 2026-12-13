import type { AiProviderPreset } from './types'

export interface AiProviderPresetMeta {
  id: AiProviderPreset
  label: string
  baseUrl: string
  defaultModel: string
  requiresKey: boolean
  hint: string
}

export const AI_PROVIDER_PRESETS: AiProviderPresetMeta[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    requiresKey: true,
    hint: '中文文采与推理极佳，支持 deepseek-chat / deepseek-reasoner 思考过程展示'
  },
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    requiresKey: true,
    hint: '兼容 Chat Completions 与 Responses API'
  },
  {
    id: 'anthropic',
    label: 'Claude',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-20250514',
    requiresKey: true,
    hint: 'Anthropic 原生接口，长文理解、编程与细腻写作表现优秀'
  },
  {
    id: 'gemini',
    label: 'Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash',
    requiresKey: true,
    hint: 'Google Gemini OpenAI 兼容接口，长上下文与推理速度快'
  },
  {
    id: 'qwen',
    label: '通义千问',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    requiresKey: true,
    hint: '阿里云百炼 OpenAI 兼容接口'
  },
  {
    id: 'zhipu',
    label: '智谱 GLM',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-flash',
    requiresKey: true,
    hint: 'GLM-4 系列，含免费高速模型'
  },
  {
    id: 'moonshot',
    label: 'Kimi',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'moonshot-v1-8k',
    requiresKey: true,
    hint: '长文阅读与总结表现出色'
  },
  {
    id: 'ollama',
    label: '本地 Ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5:7b',
    requiresKey: false,
    hint: '完全本地离线运行，无需 API Key，保护隐私'
  },
  {
    id: 'custom',
    label: '自定义兼容',
    baseUrl: '',
    defaultModel: '',
    requiresKey: false,
    hint: '任意 OpenAI / Claude 兼容中转或自建地址，粘贴地址可自动获取模型'
  }
]

export function getAiProviderPreset(id: AiProviderPreset): AiProviderPresetMeta {
  return AI_PROVIDER_PRESETS.find((p) => p.id === id) ?? AI_PROVIDER_PRESETS[0]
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
    /\b(?:sk-[a-zA-Z0-9_-]{8,}|AIza[0-9A-Za-z_-]{20,}|gsk_[a-zA-Z0-9_-]{12,}|xai-[a-zA-Z0-9_-]{12,}|csk-[a-zA-Z0-9_-]{12,}|sess-[a-zA-Z0-9_-]{12,})\b/
  )
  const apiKey = keyMatch ? keyMatch[0] : undefined
  return { url, apiKey }
}
