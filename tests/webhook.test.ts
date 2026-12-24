import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildWebhookApiError,
  maskWebhookUrl,
  truncateUtf8ByBytes,
  validateWebhookUrl
} from '../src/shared/webhook'
import {
  buildSignedWebhookRequest,
  computeDingTalkSignature,
  computeFeishuSignature,
  sendWebhookToTarget
} from '../src/main/core/webhookService'
import { NetworkGuard, OfflineModeBlockedError, sanitizeUrlForAudit } from '../src/main/core/networkGuard'
import { ConfigStore } from '../src/main/core/configStore'

const FEISHU_URL = 'https://open.feishu.cn/open-apis/bot/v2/hook/12345678-aaaa-bbbb-cccc-ddddeeee9999'
const LARK_URL = 'https://open.larksuite.com/open-apis/bot/v2/hook/abcdef12-3456-7890-abcd-ef1234567890'
const DINGTALK_URL = 'https://oapi.dingtalk.com/robot/send?access_token=dingsecret123456abcd'
const WECOM_URL = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=wecom-key-1234-5678-wxyz'

const tempDirs: string[] = []
function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-webhook-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('webhook URL validation & masking', () => {
  it('accepts official HTTPS URLs for Feishu, Lark, DingTalk, and WeCom', () => {
    expect(validateWebhookUrl('feishu', FEISHU_URL)).toBe(FEISHU_URL)
    expect(validateWebhookUrl('feishu', LARK_URL)).toBe(LARK_URL)
    expect(validateWebhookUrl('dingtalk', DINGTALK_URL)).toBe(DINGTALK_URL)
    expect(validateWebhookUrl('wecom', WECOM_URL)).toBe(WECOM_URL)
  })

  it('rejects HTTP, spoofed hosts, credentials, and missing tokens', () => {
    expect(() => validateWebhookUrl('feishu', FEISHU_URL.replace('https://', 'http://'))).toThrow(/HTTPS/)
    expect(() => validateWebhookUrl('feishu', 'https://open.feishu.cn.evil.com/open-apis/bot/v2/hook/abc')).toThrow(/域名/)
    expect(() => validateWebhookUrl('dingtalk', 'https://oapi.dingtalk.com/robot/send')).toThrow(/access_token/)
    expect(() => validateWebhookUrl('wecom', 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send')).toThrow(/key/)
    expect(() => validateWebhookUrl('feishu', 'https://user:pass@open.feishu.cn/open-apis/bot/v2/hook/abc')).toThrow(/账号/)
    expect(() => validateWebhookUrl('feishu', 'https://open.feishu.cn/open-apis/bot/v2/hook/')).toThrow(/hook ID/)
  })

  it('masks secret tokens in preview URLs and network audit logs', () => {
    expect(maskWebhookUrl('feishu', FEISHU_URL)).toBe('https://open.feishu.cn/open-apis/bot/v2/hook/****9999')
    expect(maskWebhookUrl('dingtalk', DINGTALK_URL)).toBe('https://oapi.dingtalk.com/robot/send?access_token=****abcd')
    expect(maskWebhookUrl('wecom', WECOM_URL)).toBe('https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=****wxyz')

    expect(sanitizeUrlForAudit(FEISHU_URL)).toEqual({
      host: 'open.feishu.cn',
      path: '/open-apis/bot/v2/hook/***',
      protocol: 'https:'
    })
    expect(sanitizeUrlForAudit(DINGTALK_URL)).toEqual({
      host: 'oapi.dingtalk.com',
      path: '/robot/send',
      protocol: 'https:'
    })
    expect(sanitizeUrlForAudit(WECOM_URL)).toEqual({
      host: 'qyapi.weixin.qq.com',
      path: '/cgi-bin/webhook/send',
      protocol: 'https:'
    })
  })
})

describe('UTF-8 byte truncation & request formatting', () => {
  it('truncates CJK and emoji cleanly without exceeding byte budget', () => {
    const sample = '你好世界🚀'.repeat(400)
    const result = truncateUtf8ByBytes(sample, 3900)
    expect(result.truncated).toBe(true)
    expect(Buffer.byteLength(result.text, 'utf8')).toBeLessThanOrEqual(3900)
    expect(result.text).toContain('已自动截断')
    expect(result.text).not.toContain('\uFFFD')
  })

  it('computes Feishu and DingTalk HMAC-SHA256 signatures accurately', () => {
    const tsSec = '1700000000'
    const secret = 'SECtest123456'
    const expectedFeishu = crypto.createHmac('sha256', `${tsSec}\n${secret}`).digest('base64')
    expect(computeFeishuSignature(tsSec, secret)).toBe(expectedFeishu)

    const tsMs = '1700000000123'
    const expectedDing = crypto
      .createHmac('sha256', secret)
      .update(`${tsMs}\n${secret}`, 'utf8')
      .digest('base64')
    expect(computeDingTalkSignature(tsMs, secret)).toBe(expectedDing)
  })

  it('builds signed payloads for all three providers', () => {
    const nowMs = 1_700_000_000_123
    const feishu = buildSignedWebhookRequest(
      'feishu',
      FEISHU_URL,
      'feishu-secret',
      { kind: 'note', title: '周报', markdown: '- 完成需求 A', timeLabel: '16:20' },
      nowMs
    )
    expect(feishu.url).toBe(FEISHU_URL)
    expect(feishu.body.msg_type).toBe('interactive')
    expect(feishu.body.timestamp).toBe('1700000000')
    expect(feishu.body.sign).toBe(computeFeishuSignature('1700000000', 'feishu-secret'))

    const ding = buildSignedWebhookRequest(
      'dingtalk',
      DINGTALK_URL,
      'SECding',
      { kind: 'reminder', title: '喝水提醒', markdown: '休息五分钟', timeLabel: '16:20' },
      nowMs
    )
    const parsedDing = new URL(ding.url)
    expect(parsedDing.searchParams.get('timestamp')).toBe(String(nowMs))
    expect(parsedDing.searchParams.get('sign')).toBe(computeDingTalkSignature(String(nowMs), 'SECding'))
    expect(ding.body.msgtype).toBe('markdown')

    const wecom = buildSignedWebhookRequest(
      'wecom',
      WECOM_URL,
      'ignored-secret',
      { kind: 'test', title: '测试', markdown: '内容' },
      nowMs
    )
    expect(wecom.url).toBe(WECOM_URL)
    expect(wecom.body.msgtype).toBe('markdown')
  })

  it('detects provider API errors cleanly', () => {
    expect(buildWebhookApiError('feishu', 200, { code: 0 })).toBeNull()
    expect(buildWebhookApiError('feishu', 200, { code: 19021, msg: 'sign match fail' })).toContain('19021')
    expect(buildWebhookApiError('feishu', 200, { StatusCode: 19024, StatusMessage: 'Key Words Not Found' })).toContain('19024')
    expect(buildWebhookApiError('dingtalk', 200, { errcode: 310000, errmsg: 'sign not match' })).toContain('310000')
    expect(buildWebhookApiError('wecom', 200, { errcode: 93000, errmsg: 'invalid webhook url' })).toContain('93000')
    expect(buildWebhookApiError('wecom', 502, null)).toContain('HTTP 502')
  })
})

describe('sendWebhookToTarget & NetworkGuard integration', () => {
  it('sends webhook POST and blocks when strict offline mode is active', async () => {
    const guard = new NetworkGuard()
    const mockFetch = vi.fn(async () => new Response(JSON.stringify({ errcode: 0, errmsg: 'ok' }), { status: 200 }))
    const wrapped = guard.wrapFetch('webhook', mockFetch)

    const target = {
      channel: {
        id: 'c1',
        provider: 'wecom' as const,
        name: '企微测试群',
        enabled: true,
        forwardReminders: true,
        urlPreview: maskWebhookUrl('wecom', WECOM_URL),
        hasWebhookUrl: true,
        hasSecret: false,
        updatedAt: Date.now()
      },
      webhookUrl: WECOM_URL,
      secret: ''
    }

    const okRes = await sendWebhookToTarget(
      target,
      { kind: 'note', title: '标题', markdown: '正文' },
      { fetchImpl: wrapped }
    )
    expect(okRes.ok).toBe(true)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(guard.getSnapshot().entries[0]).toMatchObject({
      source: 'webhook',
      host: 'qyapi.weixin.qq.com',
      path: '/cgi-bin/webhook/send',
      outcome: 'allowed',
      statusCode: 200
    })

    guard.setStrictOfflineMode(true)
    const blockedRes = await sendWebhookToTarget(
      target,
      { kind: 'reminder', title: '提醒', markdown: '离线测试' },
      { fetchImpl: wrapped }
    )
    expect(blockedRes.ok).toBe(false)
    expect(blockedRes.error).toContain('严格离线模式')
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(new OfflineModeBlockedError('webhook', 'qyapi.weixin.qq.com').source).toBe('webhook')
  })

  it('sanitizes webhook URL and secret from network error messages', async () => {
    const failingFetch = vi.fn(async () => {
      throw new Error(`connect failed for ${FEISHU_URL} with secret-value-999`)
    })
    const res = await sendWebhookToTarget(
      {
        channel: {
          id: 'c2',
          provider: 'feishu',
          name: '飞书测试',
          enabled: true,
          forwardReminders: true,
          urlPreview: maskWebhookUrl('feishu', FEISHU_URL),
          hasWebhookUrl: true,
          hasSecret: true,
          updatedAt: Date.now()
        },
        webhookUrl: FEISHU_URL,
        secret: 'secret-value-999'
      },
      { kind: 'test', title: 't', markdown: 'm' },
      { fetchImpl: failingFetch }
    )
    expect(res.ok).toBe(false)
    expect(res.error).not.toContain(FEISHU_URL)
    expect(res.error).not.toContain('secret-value-999')
  })
})

describe('ConfigStore encrypted webhook persistence', () => {
  const xorCrypto = {
    isAvailable: () => true,
    encrypt: (plain: string) => Buffer.from(`enc:${plain}`, 'utf8').toString('base64'),
    decrypt: (cipher: string) => {
      const decoded = Buffer.from(cipher, 'base64').toString('utf8')
      if (!decoded.startsWith('enc:')) throw new Error('bad cipher')
      return decoded.slice(4)
    }
  }

  it('encrypts URL & secret on disk, masks previews, preserves on partial edit, and filters reminder targets', () => {
    const userData = makeTempDir()
    const store = new ConfigStore(userData, xorCrypto)

    const added = store.upsertWebhookChannel({
      provider: 'dingtalk',
      name: '钉钉工作群',
      webhookUrl: DINGTALK_URL,
      secret: 'SECmysecret',
      enabled: true,
      forwardReminders: true
    })
    expect(added).toHaveLength(1)
    expect(added[0].urlPreview).toBe(maskWebhookUrl('dingtalk', DINGTALK_URL))
    expect(added[0].hasWebhookUrl).toBe(true)
    expect(added[0].hasSecret).toBe(true)

    // Plaintext URL and secret must never appear on disk.
    const rawDisk = fs.readFileSync(path.join(userData, 'markvault-config.json'), 'utf8')
    expect(rawDisk).not.toContain('dingsecret123456abcd')
    expect(rawDisk).not.toContain('SECmysecret')

    // Partial edit preserves URL & secret.
    const renamed = store.upsertWebhookChannel({
      id: added[0].id,
      provider: 'dingtalk',
      name: '钉钉研发群',
      forwardReminders: false
    })
    expect(renamed[0].name).toBe('钉钉研发群')
    expect(renamed[0].hasSecret).toBe(true)
    expect(store.getResolvedWebhookTarget(added[0].id)?.webhookUrl).toBe(DINGTALK_URL)
    expect(store.getResolvedWebhookTarget(added[0].id)?.secret).toBe('SECmysecret')
    expect(store.getReminderWebhookTargets()).toHaveLength(0)

    // Switching provider without providing a new matching URL must throw.
    expect(() =>
      store.upsertWebhookChannel({
        id: added[0].id,
        provider: 'wecom',
        name: '企微群'
      })
    ).toThrow(/重新填写/)

    // Switching to WeCom with valid URL clears secret.
    const switched = store.upsertWebhookChannel({
      id: added[0].id,
      provider: 'wecom',
      name: '企微群',
      webhookUrl: WECOM_URL,
      forwardReminders: true
    })
    expect(switched[0].hasSecret).toBe(false)
    expect(store.getReminderWebhookTargets()).toHaveLength(1)

    // Delete removes channel.
    expect(store.deleteWebhookChannel(added[0].id)).toHaveLength(0)
  })
})
