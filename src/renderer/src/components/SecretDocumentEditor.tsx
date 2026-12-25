/**
 * 专用密码文档编辑器：
 * - 顶部显著提示「不会被 AI 识别」（硬隔离 AI 对话、向量索引、全文检索正文及明文导出镜像）
 * - 结构化账号/密码卡片：密码默认掩码，点眼睛临时显示 15s 自动重新隐藏，内置强密码生成器
 * - 安全复制联动主进程：跳过剪贴板历史入库，并在 30s 后自动清空系统剪贴板（若内容未被覆盖）
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FileOutput,
  KeyRound,
  Lock,
  LockOpen,
  PanelLeft,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unlock
} from 'lucide-react'
import type { Note } from '@shared/types'
import {
  buildMaskedSecretMarkdown,
  createSecretEntry,
  evaluatePasswordStrength,
  generateStrongPassword,
  parseSecretDocument,
  serializeSecretDocument,
  type SecretCustomField,
  type SecretDocument,
  type SecretEntry
} from '@shared/secretDocument'
import { Button, IconButton, SearchField, Slider, TextField, useConfirm } from '../ui'
import { copyTextToClipboard } from '../utils/clipboardWrite'

const AUTO_HIDE_SECONDS = 15
const SECRET_CLIPBOARD_CLEAR_MS = 30_000

const STRENGTH_COLOR_CLASS: Record<number, string> = {
  0: 'bg-separator',
  1: 'bg-danger',
  2: 'bg-warning',
  3: 'bg-accent',
  4: 'bg-success'
}

export interface SecretDocumentEditorProps {
  note: Note
  sidebarCollapsed?: boolean
  onToggleSidebar?: () => void
  onChangeTitle: (title: string, noteId: string) => void
  onChangeContent: (contentMd: string, noteId: string) => void
  onToggleLock?: () => void
  onConvertToStandard?: () => void
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

function makeFieldId(): string {
  const bytes = new Uint8Array(4)
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes)
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  }
  return Math.random().toString(36).slice(2, 10)
}

function normalizeHttpUrl(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const parsed = new URL(candidate)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.href
    return null
  } catch {
    return null
  }
}

export const SecretDocumentEditor: React.FC<SecretDocumentEditorProps> = ({
  note,
  sidebarCollapsed,
  onToggleSidebar,
  onChangeTitle,
  onChangeContent,
  onToggleLock,
  onConvertToStandard,
  onToast
}) => {
  const confirm = useConfirm()
  const [doc, setDoc] = useState<SecretDocument>(() => {
    const parsed = parseSecretDocument(note.contentMd)
    return { version: parsed.version, encrypted: false, entries: parsed.entries }
  })
  const [query, setQuery] = useState('')
  const [revealedMap, setRevealedMap] = useState<Record<string, number>>({})
  const [expandedNotes, setExpandedNotes] = useState<Record<string, boolean>>({})
  const [generatorFor, setGeneratorFor] = useState<string | null>(null)
  const [genLength, setGenLength] = useState(20)
  const [genSymbols, setGenSymbols] = useState(true)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  const lastNoteIdRef = useRef(note.id)
  const lastSerializedRef = useRef(note.contentMd)
  const copiedTimerRef = useRef<number | null>(null)

  // Re-parse only when switching notes or when external reload updates note.contentMd.
  useEffect(() => {
    if (lastNoteIdRef.current !== note.id) {
      lastNoteIdRef.current = note.id
      lastSerializedRef.current = note.contentMd
      const parsed = parseSecretDocument(note.contentMd)
      setDoc({ version: parsed.version, encrypted: false, entries: parsed.entries })
      setRevealedMap({})
      setExpandedNotes({})
      setGeneratorFor(null)
      setQuery('')
      return
    }
    if (note.contentMd !== lastSerializedRef.current) {
      lastSerializedRef.current = note.contentMd
      const parsed = parseSecretDocument(note.contentMd)
      setDoc({ version: parsed.version, encrypted: false, entries: parsed.entries })
    }
  }, [note.contentMd, note.id])

  // Countdown tick for revealed secret fields (auto-re-hides after 15 seconds).
  const hasRevealed = Object.keys(revealedMap).length > 0
  useEffect(() => {
    if (!hasRevealed) return
    const timer = window.setInterval(() => {
      const now = Date.now()
      setRevealedMap((prev) => {
        let changed = false
        const next: Record<string, number> = {}
        for (const [k, exp] of Object.entries(prev)) {
          if (exp > now) next[k] = exp
          else changed = true
        }
        return changed ? next : prev
      })
    }, 500)
    return () => window.clearInterval(timer)
  }, [hasRevealed])

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
    }
  }, [])

  const commitDoc = useCallback(
    (next: SecretDocument) => {
      setDoc(next)
      const serialized = serializeSecretDocument(next)
      lastSerializedRef.current = serialized
      onChangeContent(serialized, note.id)
    },
    [note.id, onChangeContent]
  )

  const updateEntry = useCallback(
    (entryId: string, updater: (prev: SecretEntry) => SecretEntry) => {
      commitDoc({
        ...doc,
        entries: doc.entries.map((e) => (e.id === entryId ? { ...updater(e), updatedAt: Date.now() } : e))
      })
    },
    [commitDoc, doc]
  )

  const handleAddEntry = useCallback(() => {
    const entry = createSecretEntry({ title: '' })
    commitDoc({ ...doc, entries: [entry, ...doc.entries] })
  }, [commitDoc, doc])

  const handleDeleteEntry = useCallback(
    async (entry: SecretEntry) => {
      const ok = await confirm({
        title: `删除「${entry.title.trim() || '未命名条目'}」？`,
        message: '删除后该条目将从当前密码文档移除（可从历史快照找回）。',
        confirmText: '删除',
        destructive: true
      })
      if (!ok) return
      const nextEntries = doc.entries.filter((item) => item.id !== entry.id)
      commitDoc({ ...doc, entries: nextEntries.length > 0 ? nextEntries : [createSecretEntry()] })
    },
    [commitDoc, confirm, doc]
  )

  const toggleReveal = useCallback((key: string) => {
    setRevealedMap((prev) => {
      if (prev[key]) {
        const next = { ...prev }
        delete next[key]
        return next
      }
      return { ...prev, [key]: Date.now() + AUTO_HIDE_SECONDS * 1000 }
    })
  }, [])

  const flashCopied = useCallback((key: string) => {
    setCopiedKey(key)
    if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
    copiedTimerRef.current = window.setTimeout(() => {
      copiedTimerRef.current = null
      setCopiedKey(null)
    }, 1600)
  }, [])

  const copySecret = useCallback(
    async (key: string, value: string, label: string) => {
      if (!value) return
      try {
        const ok = await window.api.copySecretText(value, SECRET_CLIPBOARD_CLEAR_MS)
        if (!ok) throw new Error('复制失败')
        flashCopied(key)
        onToast(`已安全复制${label}（未入剪贴板历史，30 秒后自动清空）`, 'success')
      } catch {
        onToast(`复制${label}失败`, 'error')
      }
    },
    [flashCopied, onToast]
  )

  const copyPlain = useCallback(
    async (key: string, value: string, label: string) => {
      if (!value) return
      const ok = await copyTextToClipboard(value)
      if (!ok) {
        onToast(`复制${label}失败`, 'error')
        return
      }
      flashCopied(key)
      onToast(`已复制${label}`, 'success')
    },
    [flashCopied, onToast]
  )

  const handleCopyMaskedMarkdown = useCallback(async () => {
    const md = buildMaskedSecretMarkdown(note.title, doc)
    const ok = await copyTextToClipboard(md)
    onToast(ok ? '已复制脱敏副本（不含任何真实密码）' : '复制脱敏副本失败', ok ? 'success' : 'error')
  }, [doc, note.title, onToast])

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return doc.entries
    return doc.entries.filter(
      (e) =>
        e.title.toLowerCase().includes(q) ||
        e.username.toLowerCase().includes(q) ||
        e.url.toLowerCase().includes(q) ||
        e.customFields.some((f) => f.label.toLowerCase().includes(q))
    )
  }, [doc.entries, query])

  const handleOpenConvert = useCallback(async () => {
    if (!onConvertToStandard) return
    const ok = await confirm({
      title: '转为普通笔记？',
      message: '转回普通笔记后将不再受密码文档硬隔离保护，内容可能进入全文检索或被 AI（经脱敏后）读取。确认转换？',
      confirmText: '确认转换',
      destructive: true
    })
    if (ok) onConvertToStandard()
  }, [confirm, onConvertToStandard])

  const addCustomField = (entryId: string) => {
    const field: SecretCustomField = { id: makeFieldId(), label: '', value: '', secret: true }
    updateEntry(entryId, (e) => ({ ...e, customFields: [...e.customFields, field] }))
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
      {/* Header */}
      <header className="shrink-0 h-12 px-4 border-b border-separator bg-chrome/60 flex items-center justify-between gap-2 titlebar-drag">
        <div className="flex items-center gap-2 min-w-0 flex-1 titlebar-no-drag">
          {sidebarCollapsed && onToggleSidebar && (
            <IconButton size="sm" label="展开侧边栏" onClick={onToggleSidebar}>
              <PanelLeft className="w-4 h-4" strokeWidth={1.75} />
            </IconButton>
          )}
          <span
            aria-hidden="true"
            className="w-6 h-6 rounded-md bg-accent-soft text-accent border border-accent/25 flex items-center justify-center shrink-0"
          >
            <ShieldCheck className="w-3.5 h-3.5" strokeWidth={2} />
          </span>
          <input
            aria-label="密码文档标题"
            value={note.title}
            onChange={(event) => onChangeTitle(event.target.value, note.id)}
            placeholder="密码文档标题（如：服务器与云账号）"
            className="flex-1 min-w-0 bg-transparent border-0 outline-none text-body font-semibold text-primary placeholder:text-tertiary"
          />
        </div>
        <div className="flex items-center gap-1.5 shrink-0 titlebar-no-drag">
          <Button
            size="xs"
            variant="secondary"
            icon={<FileOutput className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => void handleCopyMaskedMarkdown()}
            title="复制不含真实密码的脱敏副本"
          >
            脱敏副本
          </Button>
          {onToggleLock && (
            <Button
              size="xs"
              variant="secondary"
              icon={note.isLocked ? <LockOpen className="w-3.5 h-3.5" strokeWidth={1.75} /> : <Lock className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={onToggleLock}
            >
              {note.isLocked ? '取消加锁' : '加锁保护'}
            </Button>
          )}
          {onConvertToStandard && (
            <Button
              size="xs"
              variant="plain"
              icon={<Unlock className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => void handleOpenConvert()}
              title="转换回普通 Markdown 笔记"
            >
              转为普通
            </Button>
          )}
        </div>
      </header>

      {/* Prominent AI-Isolation Guarantee Banner */}
      <div className="shrink-0 px-4 py-2.5 bg-success-soft/60 border-b border-success/25 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0 flex-1">
          <ShieldCheck className="w-4 h-4 text-success shrink-0 mt-0.5" strokeWidth={2} />
          <div className="min-w-0">
            <div className="text-caption font-semibold text-primary">
              此文档为专用密码文档，不会被 AI 识别
            </div>
            <div className="text-micro text-secondary mt-0.5">
              已自动隔绝 AI 对话 / 本地模型 / 向量索引 / 群机器人推送 / 全文检索正文与明文导出镜像；密码默认掩码（查看 15 秒自动隐藏），复制不入剪贴板历史并于 30 秒后自动清空。
            </div>
          </div>
        </div>
        <span className="shrink-0 text-micro font-medium text-success bg-elevated/80 border border-success/30 px-2 py-0.5 rounded-full tabular-nums">
          {doc.entries.length} 条记录
        </span>
      </div>

      {/* Filter & Add Toolbar */}
      <div className="shrink-0 px-4 py-2.5 border-b border-hairline flex items-center gap-2 bg-window">
        <SearchField
          controlSize="sm"
          value={query}
          onValueChange={setQuery}
          placeholder="搜索服务名、账号或地址（密码不会进入检索）…"
          aria-label="筛选密码条目"
          className="flex-1 min-w-0"
        />
        <Button
          size="sm"
          variant="primary"
          icon={<Plus className="w-3.5 h-3.5" strokeWidth={2} />}
          onClick={handleAddEntry}
        >
          新增条目
        </Button>
      </div>

      {/* Entry Cards */}
      <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll px-4 py-3">
        <div className="max-w-3xl mx-auto flex flex-col gap-3">
          {filteredEntries.length === 0 ? (
            <div className="py-12 text-center text-caption text-tertiary">
              未找到匹配的密码条目
            </div>
          ) : (
            filteredEntries.map((entry) => {
              const pwdKey = `${entry.id}:pwd`
              const totpKey = `${entry.id}:totp`
              const pwdRevealed = Boolean(revealedMap[pwdKey])
              const totpRevealed = Boolean(revealedMap[totpKey])
              const pwdLeftSec = pwdRevealed ? Math.max(1, Math.ceil((revealedMap[pwdKey] - Date.now()) / 1000)) : 0
              const strength = evaluatePasswordStrength(entry.password)
              const safeUrl = normalizeHttpUrl(entry.url)
              const notesOpen = Boolean(expandedNotes[entry.id])
              const genOpen = generatorFor === entry.id

              return (
                <section
                  key={entry.id}
                  className="rounded-xl border border-separator bg-elevated shadow-card overflow-hidden"
                >
                  {/* Card Header */}
                  <div className="px-3.5 py-2 border-b border-hairline bg-chrome/50 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <KeyRound className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
                      <input
                        aria-label="服务或站点名称"
                        value={entry.title}
                        onChange={(e) => updateEntry(entry.id, (prev) => ({ ...prev, title: e.target.value }))}
                        placeholder="服务名称（如：阿里云 / GitHub / 数据库）"
                        className="flex-1 min-w-0 bg-transparent border-0 outline-none text-footnote font-semibold text-primary placeholder:text-tertiary"
                      />
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {safeUrl && (
                        <IconButton
                          size="xs"
                          nativeTooltip
                          label="打开网址"
                          onClick={() => window.open(safeUrl, '_blank', 'noopener,noreferrer')}
                        >
                          <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />
                        </IconButton>
                      )}
                      <IconButton
                        size="xs"
                        danger
                        nativeTooltip
                        label="删除条目"
                        onClick={() => void handleDeleteEntry(entry)}
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </IconButton>
                    </div>
                  </div>

                  {/* Fields */}
                  <div className="p-3.5 flex flex-col gap-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <label className="flex flex-col gap-1">
                        <span className="text-micro text-tertiary">登录地址 / IP</span>
                        <TextField
                          controlSize="sm"
                          value={entry.url}
                          onChange={(e) => updateEntry(entry.id, (prev) => ({ ...prev, url: e.target.value }))}
                          placeholder="https:// 或 10.0.0.1:22"
                        />
                      </label>
                      <div className="flex flex-col gap-1">
                        <span className="text-micro text-tertiary">账号 / 用户名</span>
                        <div className="flex items-center gap-1">
                          <TextField
                            controlSize="sm"
                            className="flex-1 min-w-0"
                            value={entry.username}
                            onChange={(e) => updateEntry(entry.id, (prev) => ({ ...prev, username: e.target.value }))}
                            placeholder="用户名 / 邮箱 / 手机号"
                          />
                          <IconButton
                            size="sm"
                            nativeTooltip
                            label="复制账号"
                            disabled={!entry.username}
                            onClick={() => void copyPlain(`${entry.id}:user`, entry.username, '账号')}
                          >
                            {copiedKey === `${entry.id}:user` ? (
                              <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
                            ) : (
                              <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                            )}
                          </IconButton>
                        </div>
                      </div>
                    </div>

                    {/* Password Row */}
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-micro text-tertiary">密码</span>
                        <div className="flex items-center gap-2 text-micro">
                          {entry.password && (
                            <span className="flex items-center gap-1.5 text-tertiary">
                              <span className="flex items-center gap-0.5" aria-hidden="true">
                                {[1, 2, 3, 4].map((step) => (
                                  <span
                                    key={step}
                                    className={`w-3 h-1 rounded-full ${
                                      step <= strength.score ? STRENGTH_COLOR_CLASS[strength.score] : 'bg-separator'
                                    }`}
                                  />
                                ))}
                              </span>
                              <span>{strength.label}</span>
                            </span>
                          )}
                          {pwdRevealed && (
                            <span className="text-warning tabular-nums">{pwdLeftSec}s 后自动隐藏</span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <TextField
                          controlSize="sm"
                          type={pwdRevealed ? 'text' : 'password'}
                          autoComplete="off"
                          spellCheck={false}
                          className="flex-1 min-w-0 font-mono"
                          value={entry.password}
                          onChange={(e) => updateEntry(entry.id, (prev) => ({ ...prev, password: e.target.value }))}
                          placeholder="输入或点击右侧生成强密码"
                        />
                        <IconButton
                          size="sm"
                          nativeTooltip
                          label={pwdRevealed ? '立即隐藏密码' : '临时显示密码（15 秒）'}
                          onClick={() => toggleReveal(pwdKey)}
                        >
                          {pwdRevealed ? <EyeOff className="w-3.5 h-3.5" strokeWidth={1.75} /> : <Eye className="w-3.5 h-3.5" strokeWidth={1.75} />}
                        </IconButton>
                        <IconButton
                          size="sm"
                          nativeTooltip
                          label="安全复制密码（不入剪贴板历史）"
                          disabled={!entry.password}
                          onClick={() => void copySecret(pwdKey, entry.password, '密码')}
                        >
                          {copiedKey === pwdKey ? (
                            <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
                          ) : (
                            <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                          )}
                        </IconButton>
                        <IconButton
                          size="sm"
                          nativeTooltip
                          active={genOpen}
                          label="生成强密码"
                          onClick={() => setGeneratorFor((prev) => (prev === entry.id ? null : entry.id))}
                        >
                          <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />
                        </IconButton>
                      </div>

                      {/* Inline Password Generator */}
                      {genOpen && (
                        <div className="mt-1 p-2.5 rounded-lg border border-separator bg-subtle/60 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 flex-wrap">
                            <span className="text-micro text-secondary tabular-nums">长度 {genLength}</span>
                            <Slider
                              aria-label="强密码长度"
                              className="w-24"
                              min={12}
                              max={36}
                              step={1}
                              value={genLength}
                              onChange={(e) => setGenLength(Number(e.target.value))}
                            />
                            <Button
                              size="xs"
                              variant={genSymbols ? 'secondary' : 'plain'}
                              pressed={genSymbols}
                              onClick={() => setGenSymbols((v) => !v)}
                            >
                              含符号
                            </Button>
                          </div>
                          <Button
                            size="xs"
                            variant="primary"
                            onClick={() => {
                              const nextPwd = generateStrongPassword({ length: genLength, symbols: genSymbols })
                              updateEntry(entry.id, (prev) => ({ ...prev, password: nextPwd }))
                              setRevealedMap((prev) => ({ ...prev, [pwdKey]: Date.now() + AUTO_HIDE_SECONDS * 1000 }))
                            }}
                          >
                            生成并填入
                          </Button>
                        </div>
                      )}
                    </div>

                    {/* Optional 2FA / Recovery */}
                    <div className="flex flex-col gap-1">
                      <span className="text-micro text-tertiary">2FA 动态密钥 / 恢复码（可选，默认掩码）</span>
                      <div className="flex items-center gap-1">
                        <TextField
                          controlSize="sm"
                          type={totpRevealed ? 'text' : 'password'}
                          autoComplete="off"
                          spellCheck={false}
                          className="flex-1 min-w-0 font-mono"
                          value={entry.totp}
                          onChange={(e) => updateEntry(entry.id, (prev) => ({ ...prev, totp: e.target.value }))}
                          placeholder="留空或填写密钥/恢复码"
                        />
                        <IconButton
                          size="sm"
                          nativeTooltip
                          label={totpRevealed ? '隐藏' : '临时显示（15 秒）'}
                          onClick={() => toggleReveal(totpKey)}
                        >
                          {totpRevealed ? <EyeOff className="w-3.5 h-3.5" strokeWidth={1.75} /> : <Eye className="w-3.5 h-3.5" strokeWidth={1.75} />}
                        </IconButton>
                        <IconButton
                          size="sm"
                          nativeTooltip
                          label="安全复制"
                          disabled={!entry.totp}
                          onClick={() => void copySecret(totpKey, entry.totp, '恢复码')}
                        >
                          {copiedKey === totpKey ? (
                            <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
                          ) : (
                            <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                          )}
                        </IconButton>
                      </div>
                    </div>

                    {/* Custom Fields */}
                    {entry.customFields.length > 0 && (
                      <div className="flex flex-col gap-1.5 pt-1 border-t border-hairline">
                        {entry.customFields.map((field) => {
                          const fKey = `${entry.id}:cf:${field.id}`
                          const fRevealed = !field.secret || Boolean(revealedMap[fKey])
                          return (
                            <div key={field.id} className="flex items-center gap-1.5">
                              <TextField
                                controlSize="sm"
                                className="w-28 sm:w-36 shrink-0"
                                value={field.label}
                                onChange={(e) =>
                                  updateEntry(entry.id, (prev) => ({
                                    ...prev,
                                    customFields: prev.customFields.map((cf) =>
                                      cf.id === field.id ? { ...cf, label: e.target.value } : cf
                                    )
                                  }))
                                }
                                placeholder="字段名"
                              />
                              <TextField
                                controlSize="sm"
                                type={fRevealed ? 'text' : 'password'}
                                className="flex-1 min-w-0 font-mono"
                                value={field.value}
                                onChange={(e) =>
                                  updateEntry(entry.id, (prev) => ({
                                    ...prev,
                                    customFields: prev.customFields.map((cf) =>
                                      cf.id === field.id ? { ...cf, value: e.target.value } : cf
                                    )
                                  }))
                                }
                                placeholder="字段值"
                              />
                              {field.secret && (
                                <IconButton
                                  size="xs"
                                  nativeTooltip
                                  label={fRevealed ? '隐藏' : '临时显示'}
                                  onClick={() => toggleReveal(fKey)}
                                >
                                  {fRevealed ? <EyeOff className="w-3 h-3" strokeWidth={1.75} /> : <Eye className="w-3 h-3" strokeWidth={1.75} />}
                                </IconButton>
                              )}
                              <IconButton
                                size="xs"
                                nativeTooltip
                                label={field.secret ? '安全复制' : '复制'}
                                disabled={!field.value}
                                onClick={() =>
                                  field.secret
                                    ? void copySecret(fKey, field.value, field.label || '私密字段')
                                    : void copyPlain(fKey, field.value, field.label || '字段')
                                }
                              >
                                {copiedKey === fKey ? (
                                  <Check className="w-3 h-3 text-success" strokeWidth={2} />
                                ) : (
                                  <Copy className="w-3 h-3" strokeWidth={1.75} />
                                )}
                              </IconButton>
                              <IconButton
                                size="xs"
                                danger
                                nativeTooltip
                                label="删除字段"
                                onClick={() =>
                                  updateEntry(entry.id, (prev) => ({
                                    ...prev,
                                    customFields: prev.customFields.filter((cf) => cf.id !== field.id)
                                  }))
                                }
                              >
                                <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                              </IconButton>
                            </div>
                          )
                        })}
                      </div>
                    )}

                    {/* Card Footer Controls */}
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <Button
                        size="xs"
                        variant="plain"
                        icon={<Plus className="w-3 h-3" strokeWidth={1.75} />}
                        onClick={() => addCustomField(entry.id)}
                      >
                        添加私密字段
                      </Button>
                      <Button
                        size="xs"
                        variant="plain"
                        icon={notesOpen ? <ChevronUp className="w-3 h-3" strokeWidth={1.75} /> : <ChevronDown className="w-3 h-3" strokeWidth={1.75} />}
                        onClick={() => setExpandedNotes((prev) => ({ ...prev, [entry.id]: !prev[entry.id] }))}
                      >
                        {notesOpen ? '收起私密备注' : entry.notes.trim() ? '查看私密备注（已折叠保护）' : '添加私密备注'}
                      </Button>
                    </div>

                    {notesOpen && (
                      <textarea
                        value={entry.notes}
                        onChange={(e) => updateEntry(entry.id, (prev) => ({ ...prev, notes: e.target.value }))}
                        rows={4}
                        spellCheck={false}
                        placeholder="可存放服务器 SSH 命令、内网说明、密钥备注等（不会被 AI 识别）"
                        className="w-full rounded-lg border border-separator bg-window px-2.5 py-2 text-caption font-mono text-primary placeholder:text-tertiary outline-none focus:border-accent resize-y"
                      />
                    )}
                  </div>
                </section>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}

export default SecretDocumentEditor
