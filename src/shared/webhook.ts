export type WebhookProvider = 'feishu' | 'dingtalk' | 'wecom'

export interface WebhookProviderMeta {
  id: WebhookProvider
  label: string
  shortLabel: string
  allowedHosts: readonly string[]
  requiredPathPrefix: string
  supportsSecret: boolean
  secretLabel: string
  secretHint: string
  urlPlaceholder: string
  urlHint: string
  maxBytes: number
}

export const WEBHOOK_PROVIDERS: Record<WebhookProvider, WebhookProviderMeta> = {
  feishu: {
    id: 'feishu',
    label: '飞书 / Lark 群机器人',
    shortLabel: '飞书',
    allowedHosts: ['open.feishu.cn', 'open.larksuite.com'],
    requiredPathPrefix: '/open-apis/bot/v2/hook/',
    supportsSecret: true,
    secretLabel: '签名校验密钥（可选）',
    secretHint: '若飞书机器人开启了「签名校验」，请填入 Secret；未开启可留空。',
    urlPlaceholder: 'https://open.feishu.cn/open-apis/bot/v2/hook/xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
    urlHint: '在飞书群 → 设置 → 群机器人 → 添加自定义机器人 中获取 Webhook 地址。',
    maxBytes: 16_000
  },
  dingtalk: {
    id: 'dingtalk',
    label: '钉钉群机器人',
    shortLabel: '钉钉',
    allowedHosts: ['oapi.dingtalk.com'],
    requiredPathPrefix: '/robot/send',
    supportsSecret: true,
    secretLabel: '加签密钥（推荐）',
    secretHint: '若钉钉机器人开启了「加签」，请填入 SEC 开头的密钥；仅用关键词模式可留空。',
    urlPlaceholder: 'https://oapi.dingtalk.com/robot/send?access_token=xxxxxxxx',
    urlHint: '在钉钉群 → 设置 → 机器人 → 添加自定义机器人 中获取 Webhook 地址。',
    maxBytes: 16_000
  },
  wecom: {
    id: 'wecom',
    label: '企业微信群机器人',
    shortLabel: '企业微信',
    allowedHosts: ['qyapi.weixin.qq.com'],
    requiredPathPrefix: '/cgi-bin/webhook/send',
    supportsSecret: false,
    secretLabel: '',
    secretHint: '企业微信群机器人无需额外密钥，个人微信关注企业微信「微信插件」后也可接收消息。',
    urlPlaceholder: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
    urlHint: '在企业微信群 → 右上角 → 群机器人 → 添加机器人 中获取 Webhook 地址。',
    maxBytes: 3_900
  }
}

export const WEBHOOK_PROVIDER_LIST: readonly WebhookProviderMeta[] = [
  WEBHOOK_PROVIDERS.feishu,
  WEBHOOK_PROVIDERS.dingtalk,
  WEBHOOK_PROVIDERS.wecom
]

export const MAX_WEBHOOK_CHANNELS = 20

export interface WebhookChannel {
  id: string
  provider: WebhookProvider
  name: string
  enabled: boolean
  forwardReminders: boolean
  urlPreview: string
  hasWebhookUrl: boolean
  hasSecret: boolean
  updatedAt: number
}

export interface WebhookChannelUpsertInput {
  id?: string
  provider: WebhookProvider
  name: string
  enabled?: boolean
  forwardReminders?: boolean
  /** Leave undefined when editing to preserve the previously saved encrypted URL. */
  webhookUrl?: string
  /** Leave undefined to preserve; pass empty string to clear. */
  secret?: string
}

export interface WebhookPushMessage {
  kind: 'test' | 'reminder' | 'note'
  title: string
  markdown: string
  timeLabel?: string
}

export interface WebhookSendResult {
  channelId: string
  channelName: string
  provider: WebhookProvider
  ok: boolean
  error?: string
  truncated?: boolean
}

export function isWebhookProvider(value: unknown): value is WebhookProvider {
  return value === 'feishu' || value === 'dingtalk' || value === 'wecom'
}

export function validateWebhookUrl(provider: WebhookProvider, rawUrl: string): string {
  const meta = WEBHOOK_PROVIDERS[provider]
  const trimmed = String(rawUrl ?? '').trim()
  if (!trimmed) {
    throw new Error(`请填写${meta.shortLabel}机器人 Webhook 地址`)
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('Webhook 地址格式无效，请粘贴完整的 https:// 地址')
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Webhook 地址必须使用 HTTPS 协议')
  }
  if (parsed.username || parsed.password) {
    throw new Error('Webhook 地址不能包含账号或密码信息')
  }
  const host = parsed.hostname.toLowerCase()
  if (!meta.allowedHosts.includes(host)) {
    throw new Error(`${meta.shortLabel} Webhook 地址域名仅支持：${meta.allowedHosts.join('、')}`)
  }
  if (!parsed.pathname.startsWith(meta.requiredPathPrefix)) {
    throw new Error(`${meta.shortLabel} Webhook 路径格式不正确（应以 ${meta.requiredPathPrefix} 开头）`)
  }
  if (provider === 'feishu') {
    const tokenPart = parsed.pathname.slice(meta.requiredPathPrefix.length).replace(/\/+$/, '')
    if (!tokenPart || tokenPart.includes('/')) {
      throw new Error('飞书机器人 Webhook 地址缺少有效的 hook ID')
    }
  } else if (provider === 'dingtalk') {
    if (!parsed.searchParams.get('access_token')?.trim()) {
      throw new Error('钉钉机器人 Webhook 地址缺少 access_token 参数')
    }
  } else if (provider === 'wecom') {
    if (!parsed.searchParams.get('key')?.trim()) {
      throw new Error('企业微信机器人 Webhook 地址缺少 key 参数')
    }
  }
  return parsed.toString()
}

export function maskWebhookUrl(provider: WebhookProvider, rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl)
    const meta = WEBHOOK_PROVIDERS[provider]
    if (provider === 'feishu') {
      const tokenPart = parsed.pathname.slice(meta.requiredPathPrefix.length).replace(/\/+$/, '')
      const tail = tokenPart.length >= 4 ? tokenPart.slice(-4) : '****'
      return `https://${parsed.hostname}${meta.requiredPathPrefix}****${tail}`
    }
    const paramName = provider === 'dingtalk' ? 'access_token' : 'key'
    const token = parsed.searchParams.get(paramName) || ''
    const tail = token.length >= 4 ? token.slice(-4) : '****'
    return `https://${parsed.hostname}${parsed.pathname}?${paramName}=****${tail}`
  } catch {
    return `${WEBHOOK_PROVIDERS[provider].shortLabel} Webhook`
  }
}

export function truncateUtf8ByBytes(
  text: string,
  maxBytes: number,
  suffix = '\n\n…（内容过长，已自动截断）'
): { text: string; truncated: boolean } {
  const encoder = new TextEncoder()
  const rawBytes = encoder.encode(text)
  if (rawBytes.length <= maxBytes) {
    return { text, truncated: false }
  }
  const suffixBytes = encoder.encode(suffix)
  const budget = Math.max(0, maxBytes - suffixBytes.length)
  // Step by code points so surrogate pairs and CJK characters are never split mid-sequence.
  let used = 0
  let out = ''
  for (const ch of text) {
    const size = encoder.encode(ch).length
    if (used + size > budget) break
    out += ch
    used += size
  }
  return { text: out.trimEnd() + suffix, truncated: true }
}

function normalizeTitle(rawTitle: string, fallback: string): string {
  const singleLine = String(rawTitle ?? '').replace(/\s+/g, ' ').trim()
  return (singleLine || fallback).slice(0, 120)
}

export function buildWebhookRequestBody(
  provider: WebhookProvider,
  message: WebhookPushMessage,
  options?: { feishuSign?: { timestamp: string; sign: string } }
): { body: Record<string, unknown>; truncated: boolean } {
  const meta = WEBHOOK_PROVIDERS[provider]
  const title = normalizeTitle(message.title, 'MarkVault 消息')
  const rawBody = String(message.markdown ?? '').trim() || '（无正文内容）'
  const headerSuffix = message.timeLabel ? ` · ${message.timeLabel}` : ''
  const footer =
    message.kind === 'reminder'
      ? `\n\n> 来自 MarkVault 提醒${headerSuffix}`
      : message.kind === 'test'
        ? `\n\n> 来自 MarkVault 测试推送${headerSuffix}`
        : `\n\n> 来自 MarkVault 笔记${headerSuffix}`

  if (provider === 'feishu') {
    const { text, truncated } = truncateUtf8ByBytes(rawBody, meta.maxBytes)
    const template =
      message.kind === 'reminder' ? 'orange' : message.kind === 'test' ? 'green' : 'blue'
    const card: Record<string, unknown> = {
      config: { wide_screen_mode: true },
      header: {
        template,
        title: { tag: 'plain_text', content: title }
      },
      elements: [
        { tag: 'markdown', content: text },
        {
          tag: 'note',
          elements: [{ tag: 'plain_text', content: `MarkVault${headerSuffix}` }]
        }
      ]
    }
    const payload: Record<string, unknown> = {
      msg_type: 'interactive',
      card
    }
    if (options?.feishuSign) {
      payload.timestamp = options.feishuSign.timestamp
      payload.sign = options.feishuSign.sign
    }
    return { body: payload, truncated }
  }

  if (provider === 'dingtalk') {
    const fullText = `### ${title}\n\n${rawBody}${footer}`
    const { text, truncated } = truncateUtf8ByBytes(fullText, meta.maxBytes)
    return {
      body: {
        msgtype: 'markdown',
        markdown: {
          title,
          text
        }
      },
      truncated
    }
  }

  // WeCom markdown limit is 4096 UTF-8 bytes
  const wecomText = `### ${title}\n${rawBody}${footer}`
  const { text, truncated } = truncateUtf8ByBytes(wecomText, meta.maxBytes)
  return {
    body: {
      msgtype: 'markdown',
      markdown: {
        content: text
      }
    },
    truncated
  }
}

export function buildWebhookApiError(
  provider: WebhookProvider,
  httpStatus: number,
  data: unknown
): string | null {
  if (httpStatus < 200 || httpStatus >= 300) {
    return `请求失败（HTTP ${httpStatus}）`
  }
  if (!data || typeof data !== 'object') return null
  const record = data as Record<string, unknown>
  if (provider === 'feishu') {
    const code = record.code ?? record.StatusCode
    if (typeof code === 'number' && code !== 0) {
      const msg = String(record.msg ?? record.StatusMessage ?? '未知错误')
      return `飞书返回错误 (${code})：${msg}`
    }
    return null
  }
  if (typeof record.errcode === 'number' && record.errcode !== 0) {
    const label = provider === 'dingtalk' ? '钉钉' : '企业微信'
    const msg = String(record.errmsg ?? '未知错误')
    return `${label}返回错误 (${record.errcode})：${msg}`
  }
  return null
}
