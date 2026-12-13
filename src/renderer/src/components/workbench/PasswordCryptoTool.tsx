// 密码生成、加密和摘要计算都在本机执行。
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  FileUp,
  Fingerprint,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  Unlock
} from 'lucide-react'
import {
  buildAesInputFingerprint,
  isAesEnvelopeFresh,
  type AesResultEnvelope
} from '@shared/waveEBuiltinHelpers'
import { Button, IconButton, SegmentedControl, Slider, Switch, TextField } from '../../ui'
import {
  computeHashHex,
  computeHmacSha256Hex,
  decryptAesGcm,
  encryptAesGcm,
  generateBatchIds,
  generateSecurePassword,
  type PasswordOptions
} from '../../utils/workbenchExtras'
import { SplitPane } from './SplitPane'
import {
  formatWorkbenchError,
  PaneHeader,
  PasteClipboardButton,
  TextResultActions,
  useCopyFeedback,
  WorkbenchErrorBanner,
  WorkbenchLayout,
  workbenchFlushEditorClass,
  type WorkbenchToolProps
} from './WorkbenchLayout'

type TabMode = 'password' | 'aes' | 'hash' | 'ids'

export default function PasswordCryptoTool(tool: WorkbenchToolProps) {
  const [tab, setTab] = useState<TabMode>('password')
  const [error, setError] = useState('')
  const { copiedKey, copyText } = useCopyFeedback(tool.onToast)
  const hashFileInputRef = useRef<HTMLInputElement>(null)

  // Password generator state
  const [pwOpts, setPwOpts] = useState<PasswordOptions>({
    length: 16,
    upper: true,
    lower: true,
    digits: true,
    symbols: true,
    excludeAmbiguous: true
  })
  const [pwCount, setPwCount] = useState(5)
  const [passwords, setPasswords] = useState(() =>
    Array.from({ length: 5 }, () =>
      generateSecurePassword({
        length: 16,
        upper: true,
        lower: true,
        digits: true,
        symbols: true,
        excludeAmbiguous: true
      })
    )
  )

  // AES-256-GCM state
  const [aesInput, setAesInput] = useState('')
  const [aesPassphrase, setAesPassphrase] = useState('')
  const [aesResult, setAesResult] = useState<AesResultEnvelope | null>(null)
  const [showPlaintext, setShowPlaintext] = useState(true)
  const [aesBusy, setAesBusy] = useState(false)

  const aesFresh = isAesEnvelopeFresh(aesResult, aesInput, aesPassphrase)
  const validAesOutput = aesFresh && aesResult ? aesResult.value : ''
  const aesOutputTitle = !aesFresh || !aesResult
    ? '输出结果'
    : aesResult.mode === 'encrypt'
      ? '本次密文'
      : '本次解密明文'
  const aesCopyLabel = !aesFresh || !aesResult
    ? '复制结果'
    : aesResult.mode === 'encrypt'
      ? '复制本次密文'
      : '复制本次明文'

  // Hash & HMAC state
  const [hashInput, setHashInput] = useState('MarkVault 离线安全校验')
  const [hmacSecret, setHmacSecret] = useState('')
  const [hashResults, setHashResults] = useState<Record<string, string>>({})
  const [fileHashInfo, setFileHashInfo] = useState<{ name: string; sha256: string; md5: string } | null>(null)

  // Batch IDs state
  const [idKind, setIdKind] = useState<'uuid' | 'nanoid' | 'ulid'>('uuid')
  const [idCount, setIdCount] = useState(8)
  const [ids, setIds] = useState<string[]>(() => generateBatchIds('uuid', 8))

  const copyQuick = useCallback(
    (text: string, key: string, label = '已复制') => {
      if (!text) return Promise.resolve(false)
      return copyText(text, key, label)
    },
    [copyText]
  )

  const toggleCharset = (field: 'upper' | 'lower' | 'digits' | 'symbols', val: boolean) => {
    const next = { ...pwOpts, [field]: val }
    if (!next.upper && !next.lower && !next.digits && !next.symbols) {
      tool.onToast('至少需要保留一种字符集', 'info')
      return
    }
    setPwOpts(next)
    regeneratePasswords(next, pwCount)
  }

  const regeneratePasswords = useCallback(
    (nextOpts = pwOpts, nextCount = pwCount) => {
      setPasswords(Array.from({ length: nextCount }, () => generateSecurePassword(nextOpts)))
    },
    [pwCount, pwOpts]
  )

  useEffect(() => {
    let live = true
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          if (hashInput.length > 500_000) {
            if (live) setError('文本超过 500 KB 上限，请使用文件校验功能')
            return
          }
          const [md5, sha256, sha384, sha512] = await Promise.all([
            computeHashHex(hashInput, 'MD5'),
            computeHashHex(hashInput, 'SHA-256'),
            computeHashHex(hashInput, 'SHA-384'),
            computeHashHex(hashInput, 'SHA-512')
          ])
          const next: Record<string, string> = { MD5: md5, 'SHA-256': sha256, 'SHA-384': sha384, 'SHA-512': sha512 }
          if (hmacSecret) {
            next['HMAC-SHA256'] = await computeHmacSha256Hex(hashInput, hmacSecret)
          }
          if (live) setHashResults(next)
        } catch (err) {
          if (live) setError(formatWorkbenchError(err, '计算哈希失败'))
        }
      })()
    }, 120)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [hashInput, hmacSecret])

  const handleAesEncrypt = async () => {
    setError('')
    setAesBusy(true)
    const fp = buildAesInputFingerprint(aesInput, aesPassphrase)
    try {
      const out = await encryptAesGcm(aesInput, aesPassphrase)
      setAesResult({ mode: 'encrypt', value: out, fingerprint: fp })
      tool.onToast('已完成 AES-256-GCM 离线加密', 'success')
    } catch (err) {
      setAesResult(null)
      setError(formatWorkbenchError(err, '加密失败'))
    } finally {
      setAesBusy(false)
    }
  }

  const handleAesDecrypt = async () => {
    setError('')
    setAesBusy(true)
    const fp = buildAesInputFingerprint(aesInput, aesPassphrase)
    try {
      const out = await decryptAesGcm(aesInput, aesPassphrase)
      setAesResult({ mode: 'decrypt', value: out, fingerprint: fp })
      setShowPlaintext(true)
      tool.onToast('已完成 AES-256-GCM 解密', 'success')
    } catch (err) {
      setAesResult(null)
      setError(formatWorkbenchError(err, '解密失败（口令错误或密文损坏，已清空旧结果）'))
    } finally {
      setAesBusy(false)
    }
  }

  const handleHashFile = async (file: File) => {
    setError('')
    if (file.size > 50 * 1024 * 1024) {
      setError('单次校验文件上限 50 MB，请改用「文件校验」插件处理更大文件')
      return
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const [sha256, md5] = await Promise.all([
        computeHashHex(bytes, 'SHA-256'),
        computeHashHex(bytes, 'MD5')
      ])
      setFileHashInfo({ name: file.name, sha256, md5 })
      tool.onToast(`已计算文件 ${file.name} 校验和`, 'success')
    } catch (err) {
      setError(formatWorkbenchError(err, '读取文件校验失败'))
    }
  }

  const allPasswordsText = passwords.map((p) => p.value).join('\n')
  const allIdsText = ids.join('\n')

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="密码与加解密"
      subtitle="离线强密码、AES-256 加解密、哈希与 ID 生成"
      icon={<ShieldCheck className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      toolbar={
        <SegmentedControl<TabMode>
          size="sm"
          value={tab}
          onChange={(v) => {
            setError('')
            setTab(v)
          }}
          options={[
            { value: 'password', label: '强密码' },
            { value: 'aes', label: 'AES 加解密' },
            { value: 'hash', label: '哈希 / HMAC' },
            { value: 'ids', label: 'ID 生成' }
          ]}
        />
      }
      statusBar={
        <span className="truncate">
          {tab === 'password'
            ? `熵值 ${passwords[0]?.entropyBits ?? 0} bits · 强度 ${passwords[0]?.strength ?? '强'}`
            : tab === 'aes'
              ? 'PBKDF2-SHA256 (120k) + AES-256-GCM 本地运算，绝不联网'
              : tab === 'hash'
                ? '实时计算 MD5 / SHA-256 / SHA-384 / SHA-512，支持拖入文件验签'
                : `已生成 ${ids.length} 条 ${idKind.toUpperCase()}`}
        </span>
      }
      onCopyResult={() => {
        if (tab === 'aes') {
          if (validAesOutput) {
            void copyQuick(validAesOutput, 'aes-shortcut', `已${aesCopyLabel}`)
          } else {
            tool.onToast('当前无有效的新加解密结果可复制', 'info')
          }
        }
      }}
      actions={
        tab === 'password' ? (
          <TextResultActions compact text={allPasswordsText} title="随机密码列表" tool={tool} language="text" copyLabel="复制全部" />
        ) : tab === 'aes' ? (
          <TextResultActions
            compact
            text={validAesOutput}
            title={aesOutputTitle}
            tool={tool}
            language="text"
            copyLabel={aesCopyLabel}
            disabled={!aesFresh}
          />
        ) : tab === 'ids' ? (
          <TextResultActions compact text={allIdsText} title={`${idKind.toUpperCase()} 列表`} tool={tool} language="text" copyLabel="复制全部" />
        ) : undefined
      }
    >
      <WorkbenchErrorBanner error={error} onDismiss={() => setError('')} />

      {tab === 'password' && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="shrink-0 px-4 py-2.5 border-b border-separator/70 bg-list/40 flex flex-wrap items-center gap-x-4 gap-y-2">
            <label className="inline-flex items-center gap-2 text-caption text-secondary whitespace-nowrap">
              <span>长度</span>
              <Slider
                aria-label="密码长度"
                min={8}
                max={48}
                value={pwOpts.length}
                onChange={(e) => {
                  const next = { ...pwOpts, length: Number(e.target.value) }
                  setPwOpts(next)
                  regeneratePasswords(next, pwCount)
                }}
                className="w-28"
              />
              <span className="font-mono font-semibold text-primary tabular-nums w-6">{pwOpts.length}</span>
            </label>

            <label className="inline-flex items-center gap-1.5 text-caption text-secondary cursor-pointer whitespace-nowrap">
              <Switch
                checked={pwOpts.upper}
                onChange={(v) => toggleCharset('upper', v)}
                ariaLabel="大写字母"
              />
              <span>A-Z</span>
            </label>
            <label className="inline-flex items-center gap-1.5 text-caption text-secondary cursor-pointer whitespace-nowrap">
              <Switch
                checked={pwOpts.lower}
                onChange={(v) => toggleCharset('lower', v)}
                ariaLabel="小写字母"
              />
              <span>a-z</span>
            </label>
            <label className="inline-flex items-center gap-1.5 text-caption text-secondary cursor-pointer whitespace-nowrap">
              <Switch
                checked={pwOpts.digits}
                onChange={(v) => toggleCharset('digits', v)}
                ariaLabel="数字"
              />
              <span>0-9</span>
            </label>
            <label className="inline-flex items-center gap-1.5 text-caption text-secondary cursor-pointer whitespace-nowrap">
              <Switch
                checked={pwOpts.symbols}
                onChange={(v) => toggleCharset('symbols', v)}
                ariaLabel="特殊符号"
              />
              <span>符号</span>
            </label>
            <label className="inline-flex items-center gap-1.5 text-caption text-secondary cursor-pointer whitespace-nowrap">
              <Switch
                checked={pwOpts.excludeAmbiguous}
                onChange={(v) => {
                  const next = { ...pwOpts, excludeAmbiguous: v }
                  setPwOpts(next)
                  regeneratePasswords(next, pwCount)
                }}
                ariaLabel="排除易混淆字符"
              />
              <span>排除 0O1lI</span>
            </label>

            <div className="ml-auto flex items-center gap-2">
              <SegmentedControl<string>
                size="sm"
                value={String(pwCount)}
                onChange={(v) => {
                  const n = Number(v)
                  setPwCount(n)
                  regeneratePasswords(pwOpts, n)
                }}
                options={[
                  { value: '1', label: '1 条' },
                  { value: '5', label: '5 条' },
                  { value: '12', label: '12 条' }
                ]}
              />
              <Button
                size="sm"
                variant="primary"
                icon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => regeneratePasswords()}
              >
                重新生成
              </Button>
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-4 space-y-2">
            {passwords.map((item, idx) => (
              <div
                key={`${idx}-${item.value}`}
                data-composite-row
                onClick={() => void copyQuick(item.value, `pw-${idx}`, '已复制密码')}
                className="flex items-center gap-3 rounded-xl border border-separator/70 bg-elevated/60 hover:border-accent/60 hover:bg-subtle-hover/60 px-3.5 py-2.5 cursor-pointer transition-colors"
              >
                <KeyRound className="w-4 h-4 text-accent shrink-0" strokeWidth={1.75} />
                <code className="flex-1 min-w-0 font-mono text-body text-primary break-all select-all">
                  {item.value}
                </code>
                <span
                  className={`shrink-0 whitespace-nowrap px-2 py-0.5 rounded-full text-caption font-medium ${
                    item.strength === '极强' || item.strength === '强'
                      ? 'bg-success-soft text-success'
                      : item.strength === '中'
                        ? 'bg-warning-soft text-warning'
                        : 'bg-danger-soft text-danger'
                  }`}
                >
                  {item.strength} · {item.entropyBits}b
                </span>
                <IconButton
                  size="xs"
                  label="复制密码"
                  onClick={(e) => {
                    e.stopPropagation()
                    void copyQuick(item.value, `pw-${idx}`, '已复制密码')
                  }}
                >
                  {copiedKey === `pw-${idx}` ? (
                    <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
                  ) : (
                    <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                  )}
                </IconButton>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'aes' && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="shrink-0 px-4 py-2.5 border-b border-separator/70 bg-list/40 flex flex-wrap items-center gap-2">
            <div className="w-full max-w-[260px]">
              <TextField
                controlSize="sm"
                type="password"
                value={aesPassphrase}
                onChange={(e) => {
                  setAesPassphrase(e.target.value)
                  setAesResult(null)
                }}
                placeholder="输入加解密口令（本地 PBKDF2 派生）"
              />
            </div>
            <Button
              size="sm"
              variant="primary"
              disabled={aesBusy || !aesInput || !aesPassphrase}
              icon={<Lock className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => void handleAesEncrypt()}
            >
              加密 (AES-256-GCM)
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={aesBusy || !aesInput || !aesPassphrase}
              icon={<Unlock className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => void handleAesDecrypt()}
            >
              解密
            </Button>
          </div>
          <SplitPane
            storageKey="mv:split:aes"
            defaultRatio={50}
            first={
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                <PaneHeader
                  title="原文 / MV1 密文"
                  actions={
                    <div className="flex items-center gap-1">
                      <PasteClipboardButton
                        onPaste={(next) => {
                          setAesInput(next)
                          setAesResult(null)
                        }}
                        onToast={tool.onToast}
                      />
                      {aesInput && (
                        <Button
                          size="xs"
                          variant="plain"
                          onClick={() => {
                            setAesInput('')
                            setAesResult(null)
                          }}
                        >
                          清空
                        </Button>
                      )}
                    </div>
                  }
                />
                <textarea
                  value={aesInput}
                  onChange={(e) => {
                    setAesInput(e.target.value)
                    setAesResult(null)
                  }}
                  placeholder="粘贴需要加密的配置/密钥原文，或粘贴 MV1:... 密文用于解密"
                  className={workbenchFlushEditorClass}
                />
              </div>
            }
            second={
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                <PaneHeader
                  title={aesOutputTitle}
                  actions={
                    aesFresh && aesResult ? (
                      <div className="flex items-center gap-1">
                        {aesResult.mode === 'decrypt' && (
                          <Button
                            size="xs"
                            variant="plain"
                            icon={
                              showPlaintext ? (
                                <EyeOff className="w-3 h-3" strokeWidth={1.75} />
                              ) : (
                                <Eye className="w-3 h-3" strokeWidth={1.75} />
                              )
                            }
                            onClick={() => setShowPlaintext((v) => !v)}
                          >
                            {showPlaintext ? '隐藏明文' : '显示明文'}
                          </Button>
                        )}
                        <Button
                          size="xs"
                          variant="plain"
                          onClick={() => {
                            setAesInput(aesResult.value)
                            setAesResult(null)
                            tool.onToast('已将结果回填至左侧输入区', 'info')
                          }}
                        >
                          回填左侧
                        </Button>
                      </div>
                    ) : undefined
                  }
                />
                <textarea
                  readOnly
                  value={
                    !aesFresh || !aesResult
                      ? ''
                      : aesResult.mode === 'decrypt' && !showPlaintext
                        ? '••••••••••••••••（明文已收起，点击上方「显示明文」查看）'
                        : aesResult.value
                  }
                  placeholder="点击上方加密或解密后显示本次结果（修改输入或口令会自动失效旧结果）"
                  className={workbenchFlushEditorClass}
                />
              </div>
            }
          />
        </div>
      )}

      {tab === 'hash' && (
        <div
          className="flex-1 min-h-0 flex flex-col overflow-hidden"
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) e.preventDefault()
          }}
          onDrop={(e) => {
            const f = e.dataTransfer.files?.[0]
            if (f) {
              e.preventDefault()
              void handleHashFile(f)
            }
          }}
        >
          <div className="shrink-0 px-4 py-2.5 border-b border-separator/70 bg-list/40 flex flex-wrap items-center gap-2">
            <div className="w-full max-w-[260px]">
              <TextField
                controlSize="sm"
                value={hmacSecret}
                onChange={(e) => setHmacSecret(e.target.value)}
                placeholder="可选：输入 HMAC-SHA256 Secret"
              />
            </div>
            <input
              ref={hashFileInputRef}
              type="file"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) void handleHashFile(f)
              }}
            />
            <Button
              size="sm"
              variant="secondary"
              icon={<FileUp className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => hashFileInputRef.current?.click()}
            >
              选择或拖入文件计算校验和
            </Button>
          </div>
          <SplitPane
            storageKey="mv:split:hash"
            defaultRatio={42}
            first={
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                <PaneHeader
                  title="输入文本"
                  badge={`${hashInput.length} 字符`}
                  actions={
                    <div className="flex items-center gap-1">
                      <PasteClipboardButton onPaste={setHashInput} onToast={tool.onToast} />
                      {hashInput && (
                        <Button size="xs" variant="plain" onClick={() => setHashInput('')}>
                          清空
                        </Button>
                      )}
                    </div>
                  }
                />
                <textarea
                  value={hashInput}
                  onChange={(e) => setHashInput(e.target.value)}
                  placeholder="输入任意文本实时计算多算法摘要…"
                  className={workbenchFlushEditorClass}
                />
              </div>
            }
            second={
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-window">
                <PaneHeader title="哈希摘要" badge={`${Object.keys(hashResults).length} 种算法`} />
                <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3.5 space-y-2.5">
                  {Object.entries(hashResults).map(([algo, hex]) => (
                    <div
                      key={algo}
                      className="rounded-lg border border-separator/70 bg-elevated/60 p-2.5 space-y-1"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-caption font-semibold text-secondary">{algo}</span>
                        <Button
                          size="xs"
                          variant="plain"
                          icon={
                            copiedKey === algo ? (
                              <Check className="w-3 h-3 text-success" strokeWidth={2} />
                            ) : (
                              <Copy className="w-3 h-3" strokeWidth={1.75} />
                            )
                          }
                          onClick={() => void copyQuick(hex, algo, `已复制 ${algo}`)}
                        >
                          复制
                        </Button>
                      </div>
                      <code className="block font-mono text-caption text-primary break-all select-all">{hex}</code>
                    </div>
                  ))}
                  {fileHashInfo && (
                    <div className="rounded-lg border border-accent/40 bg-accent-soft/40 p-3 space-y-2">
                      <div className="text-caption font-semibold text-accent">
                        文件校验：{fileHashInfo.name}
                      </div>
                      <div className="space-y-1.5 text-caption font-mono break-all">
                        <div className="flex items-center justify-between gap-2">
                          <span className="min-w-0 truncate">SHA-256: {fileHashInfo.sha256}</span>
                          <Button size="xs" variant="plain" onClick={() => void copyQuick(fileHashInfo.sha256, 'file-sha256', '已复制文件 SHA-256')}>
                            {copiedKey === 'file-sha256' ? '已复制' : '复制'}
                          </Button>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="min-w-0 truncate">MD5: {fileHashInfo.md5}</span>
                          <Button size="xs" variant="plain" onClick={() => void copyQuick(fileHashInfo.md5, 'file-md5', '已复制文件 MD5')}>
                            {copiedKey === 'file-md5' ? '已复制' : '复制'}
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            }
          />
        </div>
      )}

      {tab === 'ids' && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="shrink-0 px-4 py-2.5 border-b border-separator/70 bg-list/40 flex flex-wrap items-center gap-2">
            <SegmentedControl<'uuid' | 'nanoid' | 'ulid'>
              size="sm"
              value={idKind}
              onChange={(k) => {
                setIdKind(k)
                setIds(generateBatchIds(k, idCount))
              }}
              options={[
                { value: 'uuid', label: 'UUID v4' },
                { value: 'nanoid', label: 'NanoID (21)' },
                { value: 'ulid', label: 'ULID (时序可排序)' }
              ]}
            />
            <SegmentedControl<string>
              size="sm"
              value={String(idCount)}
              onChange={(v) => {
                const n = Number(v)
                setIdCount(n)
                setIds(generateBatchIds(idKind, n))
              }}
              options={[
                { value: '5', label: '5 条' },
                { value: '8', label: '8 条' },
                { value: '20', label: '20 条' }
              ]}
            />
            <Button
              size="sm"
              variant="primary"
              className="ml-auto"
              icon={<Fingerprint className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => setIds(generateBatchIds(idKind, idCount))}
            >
              批量生成
            </Button>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-4 grid mv-sheet-grid-2 gap-2 content-start">
            {ids.map((id, idx) => (
              <div
                key={`${idx}-${id}`}
                data-composite-row
                onClick={() => void copyQuick(id, `id-${idx}`, '已复制 ID')}
                className="flex items-center justify-between gap-2 rounded-lg border border-separator/70 bg-elevated/60 hover:border-accent/60 hover:bg-subtle-hover/60 px-3 py-2 cursor-pointer transition-colors"
              >
                <code className="font-mono text-footnote text-primary truncate select-all">{id}</code>
                {copiedKey === `id-${idx}` ? (
                  <Check className="w-3.5 h-3.5 text-success shrink-0" strokeWidth={2} />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-tertiary shrink-0" strokeWidth={1.75} />
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </WorkbenchLayout>
  )
}
