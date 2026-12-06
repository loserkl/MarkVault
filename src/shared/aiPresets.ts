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
    hint: '中文文采与推理极佳，性价比高'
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
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    requiresKey: true,
    hint: 'GPT-4o / GPT-4o-mini'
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
    hint: '完全本地离线运行，无需 API Key'
  },
  {
    id: 'custom',
    label: '自定义兼容',
    baseUrl: '',
    defaultModel: '',
    requiresKey: true,
    hint: '任意 OpenAI 兼容中转（SiliconFlow / OpenRouter 等）'
  }
]

export function getAiProviderPreset(id: AiProviderPreset): AiProviderPresetMeta {
  return AI_PROVIDER_PRESETS.find((p) => p.id === id) ?? AI_PROVIDER_PRESETS[0]
}
