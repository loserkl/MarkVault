// 解码、过期判断和签名结果独立显示，验签在本地执行。
import React, { useCallback, useMemo, useState } from 'react'
import { Check, Copy, FileCheck2, KeyRound, ShieldAlert, ShieldCheck, Sparkles, Trash2 } from 'lucide-react'
import {
  base64UrlEncodeBytes,
  base64UrlEncodeUtf8,
  decodeJwtToken,
  formatJwtMarkdownSummary
} from '@shared/newPlugins'
import { buildJwtDiagnosticSummary } from '@shared/waveDBuiltinHelpers'
import { Button, FilterChip, TextField } from '../../ui'
import { SplitPane } from './SplitPane'
import {
  CodeBlockViewer,
  PaneHeader,
  PasteClipboardButton,
  TextResultActions,
  WorkbenchLayout,
  useCopyFeedback,
  useUndoableClear,
  workbenchFlushEditorClass,
  useInitialToolText,
  type WorkbenchToolProps
} from './WorkbenchLayout'

async function signHs256(signingInput: string, secret: string): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('当前运行环境不支持 WebCrypto 离线验签')
  }
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signingInput))
  return base64UrlEncodeBytes(new Uint8Array(sig))
}

function buildSampleJwt(): string {
  const now = Math.floor(Date.now() / 1000)
  const header = base64UrlEncodeUtf8(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const payload = base64UrlEncodeUtf8(
    JSON.stringify({
      sub: 'user_10086',
      name: '唐雪松',
      role: 'admin',
      tenantId: 'siwei-scm',
      iat: now - 600,
      exp: now + 7200,
      jti: 'tok_demo_2026'
    })
  )
  return `${header}.${payload}.demo-signature-replace-by-hs256`
}

export default function JwtInspectorTool(props: WorkbenchToolProps) {
  const [token, setToken] = useState('')
  useInitialToolText(props.initialText, setToken)
  const [secret, setSecret] = useState('')
  const [verifyState, setVerifyState] = useState<'idle' | 'valid' | 'invalid'>('idle')
  const [showDiagSummary, setShowDiagSummary] = useState(false)
  const [excludedClaimNames, setExcludedClaimNames] = useState<string[]>([])
  const verifySeqRef = React.useRef(0)
  const mountedRef = React.useRef(true)

  React.useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      verifySeqRef.current += 1
    }
  }, [])

  const invalidateVerify = useCallback(() => {
    verifySeqRef.current += 1
    setVerifyState('idle')
  }, [])

  const { copiedKey, copyText } = useCopyFeedback(props.onToast)
  const { clearWithUndo, undoButton } = useUndoableClear(
    token,
    (next) => {
      setToken(next)
      invalidateVerify()
    },
    props.onToast
  )

  const decoded = useMemo(() => decodeJwtToken(token), [token])

  const allClaimNames = useMemo(
    () => (decoded.ok ? decoded.claims.map((c) => c.key) : []),
    [decoded]
  )

  const selectedClaimNames = useMemo(
    () => allClaimNames.filter((name) => !excludedClaimNames.includes(name)),
    [allClaimNames, excludedClaimNames]
  )

  const diagnosticSummary = useMemo(() => {
    if (!decoded.ok) return ''
    const findClaimTime = (key: string) => {
      const c = decoded.claims.find((item) => item.key === key)
      return c?.humanTime ? `${c.humanTime} (${c.value})` : null
    }
    return buildJwtDiagnosticSummary({
      alg: decoded.alg,
      statusLabel: decoded.statusLabel,
      issuedAt: findClaimTime('iat'),
      expiresAt: findClaimTime('exp'),
      notBefore: findClaimTime('nbf'),
      verifyState,
      claimNames: selectedClaimNames
    })
  }, [decoded, selectedClaimNames, verifyState])

  const summaryMarkdown = useMemo(
    () => (decoded.ok ? formatJwtMarkdownSummary(decoded) : ''),
    [decoded]
  )

  const handleVerifyHs256 = useCallback(async () => {
    if (!decoded.ok) {
      return
    }
    if (!secret) {
      props.onToast('请先输入 HS256 密钥（Secret）', 'info')
      return
    }
    const seq = ++verifySeqRef.current
    try {
      const expected = await signHs256(decoded.signingInput, secret)
      if (!mountedRef.current || seq !== verifySeqRef.current) {
        return
      }
      const matched = expected === decoded.signature
      setVerifyState(matched ? 'valid' : 'invalid')
      props.onToast(matched ? 'HS256 签名验证通过' : '签名不匹配，请检查密钥或 Token 是否被篡改', matched ? 'success' : 'error')
    } catch (err) {
      if (!mountedRef.current || seq !== verifySeqRef.current) {
        return
      }
      setVerifyState('invalid')
      props.onToast(err instanceof Error ? err.message : '签名验证失败', 'error')
    }
  }, [decoded, secret, props])

  const handleResignDemo = useCallback(async () => {
    const sampleSecret = secret.trim() || 'markvault-demo-secret'
    if (!secret.trim()) {
      setSecret(sampleSecret)
    }
    const sample = buildSampleJwt()
    const [h, p] = sample.split('.')
    const seq = ++verifySeqRef.current
    try {
      const sig = await signHs256(`${h}.${p}`, sampleSecret)
      if (!mountedRef.current || seq !== verifySeqRef.current) {
        return
      }
      setToken(`${h}.${p}.${sig}`)
      setVerifyState('valid')
      props.onToast('已生成带有效 HS256 签名的示例令牌', 'success')
    } catch {
      if (mountedRef.current && seq === verifySeqRef.current) {
        setToken(sample)
      }
    }
  }, [secret, props])

  const statusToneClass =
    decoded.status === 'valid'
      ? 'bg-success-soft text-success'
      : decoded.status === 'expired'
        ? 'bg-danger-soft text-danger'
        : decoded.status === 'expiring-soon' || decoded.status === 'not-yet-valid'
          ? 'bg-warning-soft text-warning'
          : 'bg-subtle text-secondary'

  return (
    <WorkbenchLayout
      pluginId={props.pluginId}
      title="JWT 与令牌解析"
      subtitle="离线解析 JWT 字段、过期时间与 HS256 签名"
      icon={<KeyRound className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      plugins={props.plugins}
      onClose={props.onClose}
      onSwitchPlugin={props.onSwitchPlugin}
      onOpenPluginCenter={props.onOpenPluginCenter}
      onPrimary={() => {
        if (decoded.ok) {
          void copyText(JSON.stringify(decoded.payload, null, 2), 'payload', '已复制 Payload JSON')
        }
      }}
      onCopyResult={() => {
        if (decoded.ok) {
          void copyText(JSON.stringify(decoded.payload, null, 2), 'payload', '已复制 Payload JSON')
        }
      }}
      flush
      toolbar={
        <>
          <TextField
            controlSize="sm"
            value={secret}
            onChange={(e) => {
              setSecret(e.target.value)
              invalidateVerify()
            }}
            placeholder="输入 HS256 密钥（本地离线验签，不会上传网络）"
            className="w-72 max-w-full"
          />
          <Button
            size="sm"
            variant="secondary"
            disabled={!decoded.ok || decoded.alg.toUpperCase() !== 'HS256'}
            icon={<ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => void handleVerifyHs256()}
          >
            离线验签 HS256
          </Button>
          {decoded.ok && decoded.alg.toUpperCase() !== 'HS256' && (
            <span className="shrink-0 whitespace-nowrap px-2 py-0.5 rounded-full text-caption bg-warning-soft text-warning">
              {decoded.alg} 暂不支持本地验签
            </span>
          )}
          {verifyState !== 'idle' && (
            <span
              className={`shrink-0 whitespace-nowrap px-2 py-0.5 rounded-full text-caption font-medium ${
                verifyState === 'valid' ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger'
              }`}
            >
              {verifyState === 'valid' ? '签名有效' : '签名不匹配'}
            </span>
          )}
          <div className="ml-auto flex items-center gap-1.5">
            <Button
              size="sm"
              variant={showDiagSummary ? 'primary' : 'secondary'}
              disabled={!decoded.ok}
              icon={<FileCheck2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => setShowDiagSummary((v) => !v)}
            >
              脱敏诊断摘要
            </Button>
            <Button
              size="sm"
              variant="plain"
              icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => void handleResignDemo()}
            >
              填入示例
            </Button>
          </div>
        </>
      }
      statusBar={
        <span>
          {decoded.ok
            ? `算法 ${decoded.alg} · ${decoded.statusLabel} · 共 ${decoded.claims.length} 个字段`
            : '纯本地离线解析，Token 不会离开你的电脑 · Cmd/Ctrl+Enter 复制 Payload'}
        </span>
      }
      actions={
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="secondary"
            disabled={!decoded.ok}
            icon={
              copiedKey === 'diag-summary' ? (
                <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
              ) : (
                <FileCheck2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              )
            }
            onClick={() =>
              void copyText(diagnosticSummary, 'diag-summary', '已复制脱敏诊断摘要（不含令牌原文与密钥）')
            }
          >
            {copiedKey === 'diag-summary' ? '已复制诊断摘要' : '复制诊断摘要'}
          </Button>
          <TextResultActions
            text={showDiagSummary ? diagnosticSummary : summaryMarkdown}
            title={showDiagSummary ? 'JWT 诊断摘要（脱敏）' : 'JWT 解析摘要'}
            tool={props}
            language=""
            compact
            copyLabel={showDiagSummary ? '复制当前摘要' : '复制摘要'}
            disabled={!decoded.ok}
          />
        </div>
      }
    >
      <SplitPane
        storageKey="mv:split:jwt-inspector"
        defaultRatio={46}
        first={
          <div className="flex flex-col h-full min-h-0">
            <PaneHeader
              title="JWT Token 输入"
              badge={
                decoded.ok ? (
                  <span className="flex items-center gap-1.5">
                    <span className={`px-2 py-0.5 rounded-full text-caption font-medium ${statusToneClass}`}>
                      {decoded.statusLabel}
                    </span>
                    {/^Bearer\s+/i.test(token.trim()) && (
                      <span className="text-caption text-tertiary">已自动去除 Bearer</span>
                    )}
                  </span>
                ) : undefined
              }
              actions={
                <>
                  <PasteClipboardButton
                    onPaste={(t) => {
                      setToken(t)
                      invalidateVerify()
                    }}
                    onToast={props.onToast}
                  />
                  {undoButton}
                  {token && (
                    <Button
                      size="xs"
                      variant="plain"
                      icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                      onClick={clearWithUndo}
                    >
                      清空
                    </Button>
                  )}
                </>
              }
            />
            <textarea
              className={workbenchFlushEditorClass}
              value={token}
              onChange={(e) => {
                setToken(e.target.value)
                invalidateVerify()
              }}
              placeholder="粘贴 JWT 令牌（例如：Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...）"
              spellCheck={false}
            />
            {!decoded.ok && token.trim() && (
              <div className="mv-slide-down shrink-0 px-3.5 py-2 bg-danger-soft text-danger text-caption flex items-center gap-2 border-t border-danger/20">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                <span>{decoded.error}</span>
              </div>
            )}
          </div>
        }
        second={
          <div className="flex flex-col h-full min-h-0 overflow-hidden">
            <PaneHeader
              title="解析详情"
              badge={
                decoded.ok ? (
                  <span className="text-caption text-tertiary font-mono">
                    {decoded.alg} / {decoded.typ}
                  </span>
                ) : undefined
              }
              actions={
                decoded.ok ? (
                  <Button
                    size="xs"
                    variant="plain"
                    icon={
                      copiedKey === 'payload' ? (
                        <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
                      ) : (
                        <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                      )
                    }
                    onClick={() =>
                      void copyText(JSON.stringify(decoded.payload, null, 2), 'payload', '已复制 Payload JSON')
                    }
                  >
                    复制 Payload
                  </Button>
                ) : undefined
              }
            />
            {decoded.ok ? (
              <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3.5 flex flex-col gap-3">
                {showDiagSummary && (
                  <div className="rounded-xl border border-accent/30 bg-accent-soft/20 p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-caption font-semibold text-primary">
                        脱敏诊断摘要（仅含算法、时间、验签结论与所选字段名，不含原文/密钥/用户标识）
                      </span>
                      <Button
                        size="xs"
                        variant="primary"
                        onClick={() =>
                          void copyText(diagnosticSummary, 'diag-summary', '已复制脱敏诊断摘要')
                        }
                      >
                        {copiedKey === 'diag-summary' ? '已复制' : '复制诊断摘要'}
                      </Button>
                    </div>
                    {allClaimNames.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-caption text-tertiary mr-1">包含字段名：</span>
                        {allClaimNames.map((name) => {
                          const included = !excludedClaimNames.includes(name)
                          return (
                            <FilterChip
                              key={name}
                              active={included}
                              onClick={() =>
                                setExcludedClaimNames((prev) =>
                                  prev.includes(name) ? prev.filter((item) => item !== name) : [...prev, name]
                                )
                              }
                            >
                              {name}
                            </FilterChip>
                          )
                        })}
                      </div>
                    )}
                    <pre className="rounded-lg bg-window border border-separator/70 p-2.5 text-caption font-mono text-primary whitespace-pre-wrap select-text">
                      {diagnosticSummary}
                    </pre>
                  </div>
                )}

                <div className="flex flex-col gap-1.5">
                  <div className="text-caption font-semibold text-secondary">关键字段速览（点击可复制）</div>
                  <div className="grid grid-cols-1 gap-1.5">
                    {decoded.claims.map((claim) => (
                      <div
                        key={claim.key}
                        className="px-3 py-2 rounded-lg bg-subtle/60 border border-separator hover:border-separator-strong transition-colors duration-[var(--mv-dur-fast)] flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-caption text-tertiary">{claim.label}</div>
                          <div className="text-footnote font-mono text-primary break-all">
                            {claim.value}
                            {claim.humanTime && (
                              <span className="ml-2 text-caption text-accent font-sans">
                                ({claim.humanTime})
                              </span>
                            )}
                          </div>
                        </div>
                        <Button
                          size="xs"
                          variant="plain"
                          onClick={() => void copyText(claim.value, `claim-${claim.key}`, `已复制 ${claim.key}`)}
                        >
                          {copiedKey === `claim-${claim.key}` ? '已复制' : '复制'}
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col gap-1.5 min-h-[120px]">
                  <div className="text-caption font-semibold text-secondary">Header & Payload JSON</div>
                  <div className="rounded-lg border border-separator overflow-hidden">
                    <CodeBlockViewer
                      code={JSON.stringify({ header: decoded.header, payload: decoded.payload }, null, 2)}
                      language="json"
                      showLineNumbers={false}
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center text-center p-6 text-tertiary gap-1.5">
                <KeyRound className="w-6 h-6 opacity-50" strokeWidth={1.75} />
                <div className="text-footnote text-secondary">粘贴任意 JWT 令牌即可离线拆解</div>
                <div className="text-caption">自动识别 Bearer 前缀、换算 exp/iat 本地时间并提示过期状态</div>
              </div>
            )}
          </div>
        }
      />
    </WorkbenchLayout>
  )
}
