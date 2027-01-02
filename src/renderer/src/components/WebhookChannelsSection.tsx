import React, { useCallback, useEffect, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Pencil,
  Plus,
  Send,
  Trash2,
  X
} from 'lucide-react'
import {
  WEBHOOK_PROVIDER_LIST,
  WEBHOOK_PROVIDERS,
  type WebhookChannel,
  type WebhookProvider
} from '@shared/webhook'
import { Button, IconButton, SegmentedControl, Switch, TextField, useConfirm, useDelayedLoading } from '../ui'

interface WebhookChannelsSectionProps {
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

interface DraftState {
  id?: string
  provider: WebhookProvider
  originalProvider?: WebhookProvider
  name: string
  webhookUrl: string
  secret: string
  clearSecret: boolean
  enabled: boolean
  forwardReminders: boolean
  hasExistingUrl: boolean
  hasExistingSecret: boolean
}

function createEmptyDraft(provider: WebhookProvider = 'feishu'): DraftState {
  return {
    provider,
    name: '',
    webhookUrl: '',
    secret: '',
    clearSecret: false,
    enabled: true,
    forwardReminders: true,
    hasExistingUrl: false,
    hasExistingSecret: false
  }
}

function formatIpcError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .trim()
}

let cachedWebhookChannels: WebhookChannel[] | null = null

export const WebhookChannelsSection: React.FC<WebhookChannelsSectionProps> = ({ onToast }) => {
  const confirm = useConfirm()
  const [channels, setChannels] = useState<WebhookChannel[]>(() => cachedWebhookChannels ?? [])
  const [loading, setLoading] = useState(() => cachedWebhookChannels === null)
  const showLoading = useDelayedLoading(loading && channels.length === 0)
  const [draft, setDraft] = useState<DraftState | null>(null)
  const [saving, setSaving] = useState(false)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    window.api
      .listWebhookChannels()
      .then((list) => {
        cachedWebhookChannels = list
        if (active) setChannels(list)
      })
      .catch(() => {
        if (active && cachedWebhookChannels === null) setChannels([])
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    const unsub = window.api.onWebhookChannelsChanged((next) => {
      cachedWebhookChannels = next
      if (active) setChannels(next)
    })
    return () => {
      active = false
      unsub()
    }
  }, [])

  const openCreate = useCallback(() => {
    setFormError(null)
    setDraft(createEmptyDraft('feishu'))
  }, [])

  const openEdit = useCallback((channel: WebhookChannel) => {
    setFormError(null)
    setDraft({
      id: channel.id,
      provider: channel.provider,
      originalProvider: channel.provider,
      name: channel.name,
      webhookUrl: '',
      secret: '',
      clearSecret: false,
      enabled: channel.enabled,
      forwardReminders: channel.forwardReminders,
      hasExistingUrl: channel.hasWebhookUrl,
      hasExistingSecret: channel.hasSecret
    })
  }, [])

  const handleSave = useCallback(async () => {
    if (!draft) return
    setFormError(null)
    const sameProviderAsOriginal = Boolean(draft.id && draft.provider === draft.originalProvider)
    if (draft.id && !sameProviderAsOriginal && !draft.webhookUrl.trim()) {
      setFormError('切换机器人平台后请填写新的 Webhook 地址')
      return
    }
    setSaving(true)
    try {
      const next = await window.api.upsertWebhookChannel({
        id: draft.id,
        provider: draft.provider,
        name: draft.name,
        enabled: draft.enabled,
        forwardReminders: draft.forwardReminders,
        webhookUrl: draft.webhookUrl.trim() || undefined,
        secret: !WEBHOOK_PROVIDERS[draft.provider].supportsSecret
          ? ''
          : draft.clearSecret
            ? ''
            : draft.secret.trim()
              ? draft.secret.trim()
              : sameProviderAsOriginal
                ? undefined
                : ''
      })
      setChannels(next)
      setDraft(null)
      onToast(draft.id ? '已更新群机器人配置' : '已添加群机器人', 'success')
    } catch (err) {
      setFormError(formatIpcError(err))
    } finally {
      setSaving(false)
    }
  }, [draft, onToast])

  const handleToggle = useCallback(
    async (channel: WebhookChannel, patch: { enabled?: boolean; forwardReminders?: boolean }) => {
      try {
        const next = await window.api.upsertWebhookChannel({
          id: channel.id,
          provider: channel.provider,
          name: channel.name,
          enabled: patch.enabled ?? channel.enabled,
          forwardReminders: patch.forwardReminders ?? channel.forwardReminders
        })
        setChannels(next)
      } catch (err) {
        onToast(formatIpcError(err), 'error')
      }
    },
    [onToast]
  )

  const handleTest = useCallback(
    async (channel: WebhookChannel) => {
      setTestingId(channel.id)
      try {
        const res = await window.api.testWebhookChannel(channel.id)
        if (res.ok) {
          onToast(`已发送测试消息到「${channel.name}」`, 'success')
        } else {
          onToast(res.error || '推送测试失败', 'error')
        }
      } catch (err) {
        onToast(formatIpcError(err), 'error')
      } finally {
        setTestingId(null)
      }
    },
    [onToast]
  )

  const handleDelete = useCallback(
    async (channel: WebhookChannel) => {
      const ok = await confirm({
        title: `删除「${channel.name}」？`,
        message: '删除后将移除本机加密保存的 Webhook 地址与密钥，不会影响群里已发出的消息。',
        confirmText: '删除',
        destructive: true
      })
      if (!ok) return
      try {
        const next = await window.api.deleteWebhookChannel(channel.id)
        setChannels(next)
        if (draft?.id === channel.id) setDraft(null)
        onToast('已删除群机器人', 'success')
      } catch (err) {
        onToast(formatIpcError(err), 'error')
      }
    },
    [confirm, draft?.id, onToast]
  )

  const activeMeta = draft ? WEBHOOK_PROVIDERS[draft.provider] : null

  return (
    <>
      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 border-b border-separator/70">
          <div className="min-w-0 flex-1">
            <div className="text-body font-medium text-primary">群机器人推送</div>
            <div className="text-caption text-secondary mt-0.5">
              支持到期提醒推送与笔记分享，配置经系统加密存储。
            </div>
          </div>
          {!draft && (
            <Button
              variant="secondary"
              size="sm"
              data-webhook-add
              icon={<Plus className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={openCreate}
            >
              添加机器人
            </Button>
          )}
        </div>

        {loading ? (
          showLoading ? (
            <div className="px-4 py-4 text-footnote text-tertiary">正在加载群机器人配置…</div>
          ) : (
            <div className="px-4 py-4 min-h-[48px]" aria-busy="true" />
          )
        ) : channels.length === 0 && !draft ? (
          <div className="px-4 py-4 text-footnote text-tertiary">
            尚未配置群机器人，可添加飞书、钉钉或企业微信自定义机器人。
          </div>
        ) : (
          channels.length > 0 && (
            <div className="divide-y divide-separator/70">
              {channels.map((channel) => {
                const meta = WEBHOOK_PROVIDERS[channel.provider]
                const isTesting = testingId === channel.id
                return (
                  <div key={channel.id} className="px-4 py-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex-1 flex items-center gap-2">
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-micro font-medium bg-accent-soft text-accent shrink-0">
                          {meta.shortLabel}
                        </span>
                        <span className="text-body font-medium text-primary truncate">
                          {channel.name}
                        </span>
                        {channel.hasSecret && (
                          <span className="inline-flex items-center gap-1 text-micro text-tertiary shrink-0">
                            <CheckCircle2 className="w-3 h-3 text-success" strokeWidth={1.75} />
                            已加签
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          variant="plain"
                          size="xs"
                          disabled={isTesting || !channel.hasWebhookUrl}
                          icon={<Send className="w-3.5 h-3.5" strokeWidth={1.75} />}
                          onClick={() => void handleTest(channel)}
                        >
                          {isTesting ? '发送中…' : '测试'}
                        </Button>
                        <IconButton
                          label={`编辑 ${channel.name}`}
                          size="sm"
                          onClick={() => openEdit(channel)}
                        >
                          <Pencil className="w-3.5 h-3.5" strokeWidth={1.75} />
                        </IconButton>
                        <IconButton
                          label={`删除 ${channel.name}`}
                          size="sm"
                          onClick={() => void handleDelete(channel)}
                        >
                          <Trash2 className="w-3.5 h-3.5 text-danger" strokeWidth={1.75} />
                        </IconButton>
                      </div>
                    </div>
                    <div className="text-caption text-tertiary truncate">{channel.urlPreview}</div>
                    <div className="flex flex-wrap items-center gap-5 pt-0.5">
                      <label className="inline-flex items-center gap-2 text-footnote text-secondary cursor-pointer">
                        <Switch
                          ariaLabel={`启用 ${channel.name}`}
                          checked={channel.enabled}
                          onChange={(v) => void handleToggle(channel, { enabled: v })}
                        />
                        <span>启用</span>
                      </label>
                      <label className="inline-flex items-center gap-2 text-footnote text-secondary cursor-pointer">
                        <Switch
                          ariaLabel={`自动推送提醒到 ${channel.name}`}
                          checked={channel.forwardReminders}
                          disabled={!channel.enabled}
                          onChange={(v) => void handleToggle(channel, { forwardReminders: v })}
                        />
                        <span>到期提醒自动推送</span>
                      </label>
                    </div>
                  </div>
                )
              })}
            </div>
          )
        )}

        {draft && activeMeta && (
          <div className="px-4 py-3.5 bg-subtle/50 border-t border-separator space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-footnote font-semibold text-primary">
                {draft.id ? '编辑群机器人' : '添加群机器人'}
              </div>
              <IconButton label="取消编辑" size="sm" onClick={() => setDraft(null)}>
                <X className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
            </div>

            <SegmentedControl
              size="sm"
              label="机器人平台"
              value={draft.provider}
              onChange={(nextProvider) => {
                setFormError(null)
                setDraft((prev) =>
                  prev
                    ? {
                        ...prev,
                        provider: nextProvider,
                        webhookUrl: '',
                        secret: '',
                        clearSecret: false
                      }
                    : null
                )
              }}
              options={WEBHOOK_PROVIDER_LIST.map((p) => ({
                value: p.id,
                label: p.shortLabel
              }))}
            />

            <TextField
              label="名称"
              aria-label="机器人名称"
              controlSize="sm"
              maxLength={40}
              placeholder={`例如：${activeMeta.shortLabel}工作群`}
              value={draft.name}
              onChange={(e) => setDraft((prev) => (prev ? { ...prev, name: e.target.value } : null))}
            />

            <TextField
              label="Webhook 地址"
              aria-label="Webhook 地址"
              controlSize="sm"
              type="password"
              autoComplete="off"
              placeholder={
                draft.id && draft.provider === draft.originalProvider && draft.hasExistingUrl
                  ? '留空保留已保存的地址，或粘贴新地址覆盖'
                  : activeMeta.urlPlaceholder
              }
              hint={activeMeta.urlHint}
              value={draft.webhookUrl}
              onChange={(e) =>
                setDraft((prev) => (prev ? { ...prev, webhookUrl: e.target.value } : null))
              }
            />

            {activeMeta.supportsSecret ? (
              <div className="space-y-1.5">
                <TextField
                  label={activeMeta.secretLabel}
                  aria-label="签名密钥"
                  controlSize="sm"
                  type="password"
                  autoComplete="off"
                  disabled={draft.clearSecret}
                  placeholder={
                    draft.id && draft.provider === draft.originalProvider && draft.hasExistingSecret
                      ? draft.clearSecret
                        ? '保存后将清除现有密钥'
                        : '留空保留已保存的密钥'
                      : '可选填'
                  }
                  hint={activeMeta.secretHint}
                  value={draft.secret}
                  onChange={(e) =>
                    setDraft((prev) => (prev ? { ...prev, secret: e.target.value } : null))
                  }
                />
                {draft.id && draft.provider === draft.originalProvider && draft.hasExistingSecret && (
                  <label className="inline-flex items-center gap-2 text-caption text-secondary cursor-pointer">
                    <Switch
                      ariaLabel="清除已保存的签名密钥"
                      checked={draft.clearSecret}
                      onChange={(v) =>
                        setDraft((prev) =>
                          prev ? { ...prev, clearSecret: v, secret: v ? '' : prev.secret } : null
                        )
                      }
                    />
                    <span>清除已保存的签名密钥</span>
                  </label>
                )}
              </div>
            ) : (
              <p className="text-caption text-tertiary">{activeMeta.secretHint}</p>
            )}

            <div className="flex flex-wrap items-center gap-5 pt-0.5">
              <label className="inline-flex items-center gap-2 text-footnote text-secondary cursor-pointer">
                <Switch
                  ariaLabel="保存后启用"
                  checked={draft.enabled}
                  onChange={(v) => setDraft((prev) => (prev ? { ...prev, enabled: v } : null))}
                />
                <span>启用</span>
              </label>
              <label className="inline-flex items-center gap-2 text-footnote text-secondary cursor-pointer">
                <Switch
                  ariaLabel="新机器人自动推送到期提醒"
                  checked={draft.forwardReminders}
                  onChange={(v) =>
                    setDraft((prev) => (prev ? { ...prev, forwardReminders: v } : null))
                  }
                />
                <span>到期提醒自动推送</span>
              </label>
            </div>

            {formError && (
              <div className="px-3 py-2 rounded-lg bg-danger-soft text-footnote text-danger flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                <span>{formError}</span>
              </div>
            )}

            <div className="flex items-center gap-2 pt-1">
              <Button variant="primary" size="sm" disabled={saving} onClick={() => void handleSave()}>
                {saving ? '保存中…' : '保存'}
              </Button>
              <Button variant="plain" size="sm" disabled={saving} onClick={() => setDraft(null)}>
                取消
              </Button>
            </div>
          </div>
        )}
    </>
  )
}
