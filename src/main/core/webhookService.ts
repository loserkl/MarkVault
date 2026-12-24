import crypto from 'node:crypto'
import {
  buildWebhookApiError,
  buildWebhookRequestBody,
  validateWebhookUrl,
  type WebhookChannel,
  type WebhookProvider,
  type WebhookPushMessage,
  type WebhookSendResult
} from '../../shared/webhook'

export interface ResolvedWebhookTarget {
  channel: WebhookChannel
  webhookUrl: string
  secret: string
}

export type WebhookFetchImpl = (input: string | URL, init?: RequestInit) => Promise<Response>

/**
 * Feishu / Lark custom bot HMAC-SHA256 signature:
 * key = `${timestampSec}\n${secret}`, message = empty string, encoded as base64.
 */
export function computeFeishuSignature(timestampSec: string, secret: string): string {
  const stringToSign = `${timestampSec}\n${secret}`
  return crypto.createHmac('sha256', stringToSign).digest('base64')
}

/**
 * DingTalk custom bot HMAC-SHA256 signature:
 * key = secret, message = `${timestampMs}\n${secret}`, encoded as base64.
 */
export function computeDingTalkSignature(timestampMs: string, secret: string): string {
  const stringToSign = `${timestampMs}\n${secret}`
  return crypto.createHmac('sha256', secret).update(stringToSign, 'utf8').digest('base64')
}

export function buildSignedWebhookRequest(
  provider: WebhookProvider,
  rawWebhookUrl: string,
  secret: string,
  message: WebhookPushMessage,
  nowMs: number = Date.now()
): { url: string; body: Record<string, unknown>; truncated: boolean } {
  const validatedUrl = validateWebhookUrl(provider, rawWebhookUrl)
  const trimmedSecret = secret.trim()

  if (provider === 'feishu') {
    const feishuSign = trimmedSecret
      ? (() => {
          const timestamp = String(Math.floor(nowMs / 1000))
          return { timestamp, sign: computeFeishuSignature(timestamp, trimmedSecret) }
        })()
      : undefined
    const { body, truncated } = buildWebhookRequestBody(provider, message, { feishuSign })
    return { url: validatedUrl, body, truncated }
  }

  if (provider === 'dingtalk') {
    const parsed = new URL(validatedUrl)
    if (trimmedSecret) {
      const timestamp = String(nowMs)
      parsed.searchParams.set('timestamp', timestamp)
      parsed.searchParams.set('sign', computeDingTalkSignature(timestamp, trimmedSecret))
    }
    const { body, truncated } = buildWebhookRequestBody(provider, message)
    return { url: parsed.toString(), body, truncated }
  }

  const { body, truncated } = buildWebhookRequestBody(provider, message)
  return { url: validatedUrl, body, truncated }
}

function sanitizeErrorMessage(err: unknown, secretTokens: string[]): string {
  let msg = err instanceof Error ? err.message : String(err)
  for (const token of secretTokens) {
    if (token && token.length >= 4) {
      msg = msg.split(token).join('***')
    }
  }
  return msg.slice(0, 240)
}

export async function sendWebhookToTarget(
  target: ResolvedWebhookTarget,
  message: WebhookPushMessage,
  options?: {
    fetchImpl?: WebhookFetchImpl
    timeoutMs?: number
    nowMs?: number
  }
): Promise<WebhookSendResult> {
  const fetchImpl = options?.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
  const timeoutMs = options?.timeoutMs ?? 10_000
  const { channel, webhookUrl, secret } = target

  if (!webhookUrl) {
    return {
      channelId: channel.id,
      channelName: channel.name,
      provider: channel.provider,
      ok: false,
      error: 'Webhook 地址无法解密或已损坏，请重新编辑保存'
    }
  }

  let prepared: { url: string; body: Record<string, unknown>; truncated: boolean }
  try {
    prepared = buildSignedWebhookRequest(
      channel.provider,
      webhookUrl,
      secret,
      message,
      options?.nowMs
    )
  } catch (err) {
    return {
      channelId: channel.id,
      channelName: channel.name,
      provider: channel.provider,
      ok: false,
      error: sanitizeErrorMessage(err, [webhookUrl, secret])
    }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetchImpl(prepared.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(prepared.body),
      signal: controller.signal
    })
    let json: unknown = null
    try {
      const text = await res.text()
      if (text) json = JSON.parse(text)
    } catch {
      // Non-JSON response will still be checked by HTTP status.
    }
    const apiError = buildWebhookApiError(channel.provider, res.status, json)
    if (apiError) {
      return {
        channelId: channel.id,
        channelName: channel.name,
        provider: channel.provider,
        ok: false,
        error: apiError
      }
    }
    return {
      channelId: channel.id,
      channelName: channel.name,
      provider: channel.provider,
      ok: true,
      truncated: prepared.truncated || undefined
    }
  } catch (err) {
    const isAbort =
      err instanceof Error && (err.name === 'AbortError' || /abort/i.test(err.message))
    return {
      channelId: channel.id,
      channelName: channel.name,
      provider: channel.provider,
      ok: false,
      error: isAbort
        ? `推送超时（>${Math.round(timeoutMs / 1000)} 秒）`
        : sanitizeErrorMessage(err, [webhookUrl, secret])
    }
  } finally {
    clearTimeout(timer)
  }
}

export async function dispatchWebhookBroadcast(
  targets: ResolvedWebhookTarget[],
  message: WebhookPushMessage,
  options?: {
    fetchImpl?: WebhookFetchImpl
    timeoutMs?: number
  }
): Promise<WebhookSendResult[]> {
  if (targets.length === 0) return []
  return Promise.all(targets.map((target) => sendWebhookToTarget(target, message, options)))
}
