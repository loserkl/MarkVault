import webpush from 'web-push'
import type { ReminderItem } from '@shared/types'
import { MobileConfigStore } from './config'

export interface PushDispatchSummary {
  webPushAttempted: number
  webPushSent: number
  webPushRemovedStale: number
  barkAttempted: boolean
  barkOk: boolean
  errors: string[]
}

export interface PushPayload {
  title: string
  body: string
  tag?: string
  url?: string
  reminderId?: string | null
  noteId?: string | null
  timestamp?: number
}

function formatReminderTimeLabel(ts: number | null): string {
  if (!ts) return ''
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

export class MobilePushService {
  private readonly configStore: MobileConfigStore

  constructor(configStore: MobileConfigStore) {
    this.configStore = configStore
  }

  private ensureVapidConfigured(): void {
    const n = this.configStore.get().notifications
    webpush.setVapidDetails(n.vapidSubject, n.vapidPublicKey, n.vapidPrivateKey)
  }

  public async notifyReminders(items: ReminderItem[]): Promise<PushDispatchSummary> {
    const aggregate: PushDispatchSummary = {
      webPushAttempted: 0,
      webPushSent: 0,
      webPushRemovedStale: 0,
      barkAttempted: false,
      barkOk: false,
      errors: []
    }

    for (const item of items) {
      const modeTag =
        item.mode === 'interval' && item.intervalMinutes
          ? `每隔 ${item.intervalMinutes} 分钟`
          : item.remindAt
            ? formatReminderTimeLabel(item.remindAt)
            : '提醒'
      const bodyParts = [
        item.detail?.trim() || '',
        modeTag ? `MarkVault · ${modeTag}` : 'MarkVault 提醒'
      ].filter(Boolean)

      const res = await this.sendNotification({
        title: `⏰ ${item.title}`,
        body: bodyParts.join('\n'),
        tag: `markvault-reminder-${item.id}`,
        url: item.noteId
          ? `/?tab=notes&noteId=${encodeURIComponent(item.noteId)}`
          : `/?tab=reminders&reminderId=${encodeURIComponent(item.id)}`,
        reminderId: item.id,
        noteId: item.noteId,
        timestamp: Date.now()
      })

      aggregate.webPushAttempted += res.webPushAttempted
      aggregate.webPushSent += res.webPushSent
      aggregate.webPushRemovedStale += res.webPushRemovedStale
      aggregate.barkAttempted = aggregate.barkAttempted || res.barkAttempted
      aggregate.barkOk = aggregate.barkOk || res.barkOk
      aggregate.errors.push(...res.errors)
    }

    return aggregate
  }

  public async sendTestNotification(): Promise<PushDispatchSummary> {
    const now = new Date()
    const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`
    return this.sendNotification({
      title: 'MarkVault 推送测试成功',
      body: `已打通 iPhone 通知通道（${timeStr}）。后续到期提醒将自动推送到你的锁屏。`,
      tag: 'markvault-test',
      url: '/?tab=reminders',
      timestamp: Date.now()
    })
  }

  public async sendNotification(payload: PushPayload): Promise<PushDispatchSummary> {
    const summary: PushDispatchSummary = {
      webPushAttempted: 0,
      webPushSent: 0,
      webPushRemovedStale: 0,
      barkAttempted: false,
      barkOk: false,
      errors: []
    }

    const n = this.configStore.get().notifications

    // 1. iOS 16.4+ PWA Web Push (VAPID)
    if (n.webPushEnabled && n.subscriptions.length > 0) {
      this.ensureVapidConfigured()
      const serialized = JSON.stringify(payload)
      const subs = [...n.subscriptions]
      summary.webPushAttempted = subs.length

      await Promise.all(
        subs.map(async (sub) => {
          try {
            await webpush.sendNotification(
              {
                endpoint: sub.endpoint,
                keys: sub.keys
              },
              serialized,
              {
                TTL: 3600,
                urgency: 'high'
              }
            )
            summary.webPushSent++
            this.configStore.markSubscriptionSuccess(sub.endpoint)
          } catch (err: unknown) {
            const statusCode =
              err && typeof err === 'object' && 'statusCode' in err
                ? Number((err as { statusCode?: number }).statusCode)
                : 0
            if (statusCode === 404 || statusCode === 410) {
              this.configStore.removePushSubscription(sub.endpoint)
              summary.webPushRemovedStale++
            } else {
              const msg = err instanceof Error ? err.message : String(err)
              summary.errors.push(`WebPush(${sub.deviceLabel}): ${msg}`)
            }
          }
        })
      )
    }

    // 2. Bark APNs Push (Optional free App Store iOS native push channel)
    const barkBase = n.barkUrl.trim()
    if (barkBase) {
      summary.barkAttempted = true
      try {
        const publicUrl = process.env.MARKVAULT_PUBLIC_URL?.trim()
        const targetUrl =
          publicUrl && payload.url ? `${publicUrl.replace(/\/+$/, '')}${payload.url}` : undefined
        const res = await fetch(barkBase, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body: JSON.stringify({
            title: payload.title,
            body: payload.body,
            group: 'MarkVault',
            sound: 'minuet',
            level: 'timeSensitive',
            ...(targetUrl ? { url: targetUrl } : {})
          }),
          signal: AbortSignal.timeout(10_000)
        })
        if (!res.ok) {
          summary.errors.push(`Bark HTTP ${res.status}`)
        } else {
          summary.barkOk = true
        }
      } catch (err) {
        summary.errors.push(`Bark: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    return summary
  }
}
