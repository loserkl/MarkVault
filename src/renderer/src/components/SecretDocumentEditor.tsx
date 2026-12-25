/**
 * 专用密码文档编辑器（Apple Passwords 风格主从分栏布局）：
 * - 顶部精简标题栏常驻「不会被 AI 识别」徽章与安全说明提示（不占大块垂直空间）
 * - 左侧紧凑条目列表（服务首字徽章 + 标题 + 账号/地址），右侧单张分组表单卡（严格左右对齐、零浮动错位按钮）
 * - 2FA / 自定义字段 / 私密备注按需展开；密码默认掩码（查看 15s 自动隐藏）、强密码生成器、安全复制 30s 自动清空
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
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
import { Button, IconButton, SearchField, Slider, useConfirm } from '../ui'
import { copyTextToClipboard } from '../utils/clipboardWrite'

const AUTO_HIDE_SECONDS = 15
const SECRET_CLIPBOARD_CLEAR_MS = 30_000
const NARROW_LAYOUT_PX = 620
const SECRET_LIST_MIN_WIDTH = 160
const SECRET_LIST_MAX_WIDTH = 360
const SECRET_LIST_DEFAULT_WIDTH = 240

const STRENGTH_COLOR_CLASS: Record<number, string> = {
  0: 'bg-separator',
  1: 'bg-danger',
  2: 'bg-warning',
  3: 'bg-accent',
  4: 'bg-success'
}

const AVATAR_TONES = [
  'bg-accent-soft text-accent border-accent/20',
  'bg-success-soft text-success border-success/20',
  'bg-warning-soft text-warning border-warning/20',
  'bg-info-soft text-info border-info/20',
  'bg-subtle text-primary border-separator'
] as const

function pickAvatarTone(seed: string): string {
  let hash = 0
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) | 0
  return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length]
}

function getMonogram(entry: SecretEntry): string | null {
  const source = entry.title.trim() || extractHost(entry.url) || entry.username.trim()
  if (!source) return null
  return Array.from(source)[0].toUpperCase()
}

function extractHost(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  try {
    const u = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`)
    return u.hostname.replace(/^www\./i, '')
  } catch {
    return trimmed
  }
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

function makeFieldId(): string {
  const bytes = new Uint8Array(4)
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes)
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  }
  return Math.random().toString(36).slice(2, 10)
}

function formatEntryDate(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return ''
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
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

const EntryAvatar: React.FC<{ entry: SecretEntry; size: 'sm' | 'lg' }> = ({ entry, size }) => {
  const mono = getMonogram(entry)
  const tone = pickAvatarTone(entry.title || entry.url || entry.id)
  const boxClass =
    size === 'lg'
      ? 'w-11 h-11 rounded-xl text-title3 font-semibold'
      : 'w-8 h-8 rounded-lg text-caption font-semibold'
  return (
    <span
      aria-hidden="true"
      className={`${boxClass} ${tone} border inline-flex items-center justify-center shrink-0 select-none`}
    >
      {mono ?? <KeyRound className={size === 'lg' ? 'w-5 h-5' : 'w-3.5 h-3.5'} strokeWidth={1.75} />}
    </span>
  )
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
  const [selectedId, setSelectedId] = useState<string>(() => {
    const parsed = parseSecretDocument(note.contentMd)
    return parsed.entries[0]?.id ?? ''
  })
  const [query, setQuery] = useState('')
  const [revealedMap, setRevealedMap] = useState<Record<string, number>>({})
  const [showTotpMap, setShowTotpMap] = useState<Record<string, boolean>>({})
  const [expandedNotes, setExpandedNotes] = useState<Record<string, boolean>>({})
  const [generatorOpen, setGeneratorOpen] = useState(false)
  const [genLength, setGenLength] = useState(20)
  const [genSymbols, setGenSymbols] = useState(true)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [isNarrow, setIsNarrow] = useState(false)
  const [mobileDetailOpen, setMobileDetailOpen] = useState(true)
  const [listWidth, setListWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('mv:secretListW'))
      if (Number.isFinite(saved) && saved > 0) {
        return Math.max(SECRET_LIST_MIN_WIDTH, Math.min(SECRET_LIST_MAX_WIDTH, Math.round(saved)))
      }
    } catch {
      // ignore
    }
    return SECRET_LIST_DEFAULT_WIDTH
  })
  const [draggingList, setDraggingList] = useState(false)
  const listWidthRef = useRef(listWidth)
  listWidthRef.current = listWidth

  const bodyRef = useRef<HTMLDivElement>(null)
  const titleInputRef = useRef<HTMLInputElement>(null)
  const lastNoteIdRef = useRef(note.id)
  const lastSerializedRef = useRef(note.contentMd)
  const copiedTimerRef = useRef<number | null>(null)

  useEffect(() => {
    if (!draggingList) return
    let rafId: number | null = null
    let pendingWidth = listWidthRef.current
    const onMove = (e: MouseEvent) => {
      const bodyRect = bodyRef.current?.getBoundingClientRect()
      if (!bodyRect) return
      const maxW = Math.min(SECRET_LIST_MAX_WIDTH, Math.max(SECRET_LIST_MIN_WIDTH, Math.round(bodyRect.width - 320)))
      pendingWidth = Math.max(SECRET_LIST_MIN_WIDTH, Math.min(maxW, Math.round(e.clientX - bodyRect.left)))
      if (rafId === null) {
        rafId = window.requestAnimationFrame(() => {
          rafId = null
          setListWidth(pendingWidth)
        })
      }
    }
    const onUp = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId)
        rafId = null
      }
      setListWidth(pendingWidth)
      try {
        localStorage.setItem('mv:secretListW', String(pendingWidth))
      } catch {
        // ignore
      }
      setDraggingList(false)
    }
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    window.addEventListener('mousemove', onMove, { passive: true })
    window.addEventListener('mouseup', onUp)
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [draggingList])

  const stepListWidth = useCallback((delta: number) => {
    const bodyWidth = bodyRef.current?.getBoundingClientRect().width ?? 0
    const maxW = bodyWidth > 0
      ? Math.min(SECRET_LIST_MAX_WIDTH, Math.max(SECRET_LIST_MIN_WIDTH, Math.round(bodyWidth - 320)))
      : SECRET_LIST_MAX_WIDTH
    const next = Math.max(SECRET_LIST_MIN_WIDTH, Math.min(maxW, listWidthRef.current + delta))
    setListWidth(next)
    try {
      localStorage.setItem('mv:secretListW', String(next))
    } catch {
      // ignore
    }
  }, [])

  useEffect(() => {
    const el = bodyRef.current
    if (!el) return
    const check = () => setIsNarrow(el.getBoundingClientRect().width < NARROW_LAYOUT_PX)
    check()
    const observer = new ResizeObserver(check)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // Re-parse only when switching notes or when external reload updates note.contentMd.
  useEffect(() => {
    if (lastNoteIdRef.current !== note.id) {
      lastNoteIdRef.current = note.id
      lastSerializedRef.current = note.contentMd
      const parsed = parseSecretDocument(note.contentMd)
      setDoc({ version: parsed.version, encrypted: false, entries: parsed.entries })
      setSelectedId(parsed.entries[0]?.id ?? '')
      setRevealedMap({})
      setShowTotpMap({})
      setExpandedNotes({})
      setGeneratorOpen(false)
      setQuery('')
      return
    }
    if (note.contentMd !== lastSerializedRef.current) {
      lastSerializedRef.current = note.contentMd
      const parsed = parseSecretDocument(note.contentMd)
      setDoc({ version: parsed.version, encrypted: false, entries: parsed.entries })
      setSelectedId((prev) =>
        parsed.entries.some((e) => e.id === prev) ? prev : (parsed.entries[0]?.id ?? '')
      )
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
        entries: doc.entries.map((e) =>
          e.id === entryId ? { ...updater(e), updatedAt: Date.now() } : e
        )
      })
    },
    [commitDoc, doc]
  )

  const handleAddEntry = useCallback(() => {
    const entry = createSecretEntry({ title: '' })
    commitDoc({ ...doc, entries: [entry, ...doc.entries] })
    setSelectedId(entry.id)
    setGeneratorOpen(false)
    setMobileDetailOpen(true)
    window.requestAnimationFrame(() => titleInputRef.current?.focus())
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
      const finalEntries = nextEntries.length > 0 ? nextEntries : [createSecretEntry()]
      commitDoc({ ...doc, entries: finalEntries })
      if (selectedId === entry.id) {
        setSelectedId(finalEntries[0].id)
      }
    },
    [commitDoc, confirm, doc, selectedId]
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

  const activeEntry =
    filteredEntries.find((e) => e.id === selectedId) ??
    doc.entries.find((e) => e.id === selectedId) ??
    filteredEntries[0] ??
    doc.entries[0] ??
    null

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

  const showListPane = !isNarrow || !mobileDetailOpen
  const showDetailPane = !isNarrow || mobileDetailOpen

  const renderDetail = (entry: SecretEntry) => {
    const pwdKey = `${entry.id}:pwd`
    const totpKey = `${entry.id}:totp`
    const pwdRevealed = Boolean(revealedMap[pwdKey])
    const totpRevealed = Boolean(revealedMap[totpKey])
    const pwdLeftSec = pwdRevealed ? Math.max(1, Math.ceil((revealedMap[pwdKey] - Date.now()) / 1000)) : 0
    const strength = evaluatePasswordStrength(entry.password)
    const safeUrl = normalizeHttpUrl(entry.url)
    const hostSubtitle = extractHost(entry.url)
    const showTotpRow = Boolean(entry.totp || showTotpMap[entry.id])
    const notesOpen = Boolean(expandedNotes[entry.id])

    return (
      <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll px-5 py-6">
        <div className="max-w-[560px] mx-auto flex flex-col gap-5">
          {isNarrow && (
            <Button
              size="xs"
              variant="plain"
              className="self-start -mb-2 -ml-1"
              icon={<ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => setMobileDetailOpen(false)}
            >
              返回列表（{doc.entries.length}）
            </Button>
          )}

          {/* Hero Identity Row */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3.5 min-w-0 flex-1">
              <EntryAvatar entry={entry} size="lg" />
              <div className="min-w-0 flex-1">
                <input
                  ref={titleInputRef}
                  aria-label="服务或站点名称"
                  value={entry.title}
                  onChange={(e) => updateEntry(entry.id, (prev) => ({ ...prev, title: e.target.value }))}
                  placeholder="服务名称（如：阿里云 / GitHub）"
                  className="w-full bg-transparent border-0 outline-none text-title3 font-semibold text-primary placeholder:text-tertiary tracking-tight"
                />
                <div className="text-caption text-tertiary truncate mt-0.5">
                  {hostSubtitle || entry.username.trim() || '填写登录地址或账号便于检索'}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {entry.password && (
                <Button
                  size="xs"
                  variant="secondary"
                  icon={
                    copiedKey === pwdKey ? (
                      <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
                    ) : (
                      <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                    )
                  }
                  onClick={() => void copySecret(pwdKey, entry.password, '密码')}
                >
                  复制密码
                </Button>
              )}
              <IconButton
                size="sm"
                danger
                nativeTooltip
                label="删除此条目"
                onClick={() => void handleDeleteEntry(entry)}
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
            </div>
          </div>

          {/* Primary Grouped Surface (Apple Passwords style — flush aligned edges!) */}
          <div className="rounded-xl border border-separator bg-elevated shadow-card overflow-hidden divide-y divide-hairline">
            {/* Username Row */}
            <div className="min-h-[44px] px-3.5 flex items-center gap-3">
              <span className="w-[76px] shrink-0 text-caption font-medium text-secondary">账号</span>
              <input
                aria-label="账号或用户名"
                value={entry.username}
                onChange={(e) => updateEntry(entry.id, (prev) => ({ ...prev, username: e.target.value }))}
                placeholder="用户名 / 邮箱 / 手机号"
                className="flex-1 min-w-0 bg-transparent border-0 outline-none text-body text-primary placeholder:text-tertiary"
              />
              <div className="shrink-0 w-[84px] flex items-center justify-end gap-0.5">
                <IconButton
                  size="xs"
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

            {/* Password Row */}
            <div className="flex flex-col">
              <div className={`px-3.5 flex items-center gap-3 ${entry.password || pwdRevealed ? 'pt-2.5 pb-1' : 'min-h-[44px]'}`}>
                <span className="w-[76px] shrink-0 text-caption font-medium text-secondary">密码</span>
                <input
                  aria-label="密码"
                  type={pwdRevealed ? 'text' : 'password'}
                  autoComplete="off"
                  spellCheck={false}
                  value={entry.password}
                  onChange={(e) => updateEntry(entry.id, (prev) => ({ ...prev, password: e.target.value }))}
                  placeholder="输入或生成强密码"
                  className="flex-1 min-w-0 bg-transparent border-0 outline-none text-body font-mono text-primary placeholder:text-tertiary placeholder:font-sans"
                />
                <div className="shrink-0 w-[84px] flex items-center justify-end gap-0.5">
                  <IconButton
                    size="xs"
                    nativeTooltip
                    label={pwdRevealed ? '立即隐藏' : '显示 15 秒'}
                    onClick={() => toggleReveal(pwdKey)}
                  >
                    {pwdRevealed ? (
                      <EyeOff className="w-3.5 h-3.5" strokeWidth={1.75} />
                    ) : (
                      <Eye className="w-3.5 h-3.5" strokeWidth={1.75} />
                    )}
                  </IconButton>
                  <IconButton
                    size="xs"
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
                    size="xs"
                    nativeTooltip
                    active={generatorOpen}
                    label="生成强密码"
                    onClick={() => setGeneratorOpen((v) => !v)}
                  >
                    <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                </div>
              </div>

              {/* Compact strength / countdown hint strip (only shown when meaningful) */}
              {(entry.password || pwdRevealed) && (
                <div className="px-3.5 pb-2.5 flex items-center gap-3">
                  <span className="w-[76px] shrink-0" aria-hidden="true" />
                  <div className="flex-1 flex items-center justify-between gap-2 text-micro">
                    {entry.password ? (
                      <span className="inline-flex items-center gap-1.5 text-tertiary">
                        <span className="inline-flex items-center gap-0.5" aria-hidden="true">
                          {[1, 2, 3, 4].map((step) => (
                            <span
                              key={step}
                              className={`w-3.5 h-1 rounded-full ${
                                step <= strength.score ? STRENGTH_COLOR_CLASS[strength.score] : 'bg-separator'
                              }`}
                            />
                          ))}
                        </span>
                        <span>强度：{strength.label}</span>
                      </span>
                    ) : (
                      <span />
                    )}
                    {pwdRevealed && (
                      <span className="text-warning tabular-nums">{pwdLeftSec}s 后自动隐藏</span>
                    )}
                  </div>
                </div>
              )}

              {/* Recessed password generator drawer */}
              {generatorOpen && (
                <div className="px-3.5 py-2.5 border-t border-hairline bg-subtle/60 flex flex-wrap items-center justify-between gap-2">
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
                      setRevealedMap((prev) => ({
                        ...prev,
                        [pwdKey]: Date.now() + AUTO_HIDE_SECONDS * 1000
                      }))
                    }}
                  >
                    生成并填入
                  </Button>
                </div>
              )}
            </div>

            {/* URL Row */}
            <div className="min-h-[44px] px-3.5 flex items-center gap-3">
              <span className="w-[76px] shrink-0 text-caption font-medium text-secondary">网址</span>
              <input
                aria-label="登录地址或 IP"
                value={entry.url}
                onChange={(e) => updateEntry(entry.id, (prev) => ({ ...prev, url: e.target.value }))}
                placeholder="https:// 或 10.0.0.1:22"
                className="flex-1 min-w-0 bg-transparent border-0 outline-none text-body text-primary placeholder:text-tertiary"
              />
              <div className="shrink-0 w-[84px] flex items-center justify-end gap-0.5">
                {safeUrl && (
                  <IconButton
                    size="xs"
                    nativeTooltip
                    label="在浏览器打开"
                    onClick={() => window.open(safeUrl, '_blank', 'noopener,noreferrer')}
                  >
                    <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                )}
              </div>
            </div>

            {/* Optional 2FA Row (only rendered when filled or expanded) */}
            {showTotpRow && (
              <div className="min-h-[44px] px-3.5 flex items-center gap-3">
                <span className="w-[76px] shrink-0 text-caption font-medium text-secondary">2FA / 恢复</span>
                <input
                  aria-label="2FA 动态密钥或恢复码"
                  type={totpRevealed ? 'text' : 'password'}
                  autoComplete="off"
                  spellCheck={false}
                  value={entry.totp}
                  onChange={(e) => updateEntry(entry.id, (prev) => ({ ...prev, totp: e.target.value }))}
                  placeholder="动态密钥或备用恢复码"
                  className="flex-1 min-w-0 bg-transparent border-0 outline-none text-body font-mono text-primary placeholder:text-tertiary placeholder:font-sans"
                />
                <div className="shrink-0 w-[84px] flex items-center justify-end gap-0.5">
                  <IconButton
                    size="xs"
                    nativeTooltip
                    label={totpRevealed ? '隐藏' : '显示 15 秒'}
                    onClick={() => toggleReveal(totpKey)}
                  >
                    {totpRevealed ? (
                      <EyeOff className="w-3.5 h-3.5" strokeWidth={1.75} />
                    ) : (
                      <Eye className="w-3.5 h-3.5" strokeWidth={1.75} />
                    )}
                  </IconButton>
                  <IconButton
                    size="xs"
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
            )}

            {/* Custom Fields (flush aligned rows inside the SAME card) */}
            {entry.customFields.map((field) => {
              const fKey = `${entry.id}:cf:${field.id}`
              const fRevealed = !field.secret || Boolean(revealedMap[fKey])
              return (
                <div key={field.id} className="min-h-[44px] px-3.5 flex items-center gap-3">
                  <input
                    aria-label="自定义字段名"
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
                    className="w-[76px] shrink-0 bg-transparent border-0 outline-none text-caption font-medium text-secondary placeholder:text-tertiary"
                  />
                  <input
                    aria-label="自定义字段值"
                    type={fRevealed ? 'text' : 'password'}
                    autoComplete="off"
                    spellCheck={false}
                    value={field.value}
                    onChange={(e) =>
                      updateEntry(entry.id, (prev) => ({
                        ...prev,
                        customFields: prev.customFields.map((cf) =>
                          cf.id === field.id ? { ...cf, value: e.target.value } : cf
                        )
                      }))
                    }
                    placeholder="值"
                    className="flex-1 min-w-0 bg-transparent border-0 outline-none text-body font-mono text-primary placeholder:text-tertiary placeholder:font-sans"
                  />
                  <div className="shrink-0 w-[84px] flex items-center justify-end gap-0.5">
                    {field.secret && (
                      <IconButton
                        size="xs"
                        nativeTooltip
                        label={fRevealed ? '隐藏' : '显示 15 秒'}
                        onClick={() => toggleReveal(fKey)}
                      >
                        {fRevealed ? (
                          <EyeOff className="w-3.5 h-3.5" strokeWidth={1.75} />
                        ) : (
                          <Eye className="w-3.5 h-3.5" strokeWidth={1.75} />
                        )}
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
                        <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
                      ) : (
                        <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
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
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </IconButton>
                  </div>
                </div>
              )
            })}
          </div>

          {/* Quiet Inline Add Controls */}
          <div className="flex items-center gap-2 -mt-2 px-0.5 flex-wrap">
            {!showTotpRow && (
              <Button
                size="xs"
                variant="plain"
                icon={<Plus className="w-3 h-3" strokeWidth={1.75} />}
                onClick={() => setShowTotpMap((prev) => ({ ...prev, [entry.id]: true }))}
              >
                添加 2FA / 恢复码
              </Button>
            )}
            <Button
              size="xs"
              variant="plain"
              icon={<Plus className="w-3 h-3" strokeWidth={1.75} />}
              onClick={() => addCustomField(entry.id)}
            >
              添加私密字段
            </Button>
          </div>

          {/* Secondary Grouped Surface: Collapsible Private Notes */}
          <div className="rounded-xl border border-separator bg-elevated overflow-hidden">
            <button
              type="button"
              data-composite-row="true"
              onClick={() => setExpandedNotes((prev) => ({ ...prev, [entry.id]: !prev[entry.id] }))}
              className="w-full h-10 px-3.5 flex items-center justify-between gap-2 text-left hover:bg-subtle/60 transition-colors cursor-pointer"
            >
              <span className="text-caption font-medium text-secondary">
                私密备注
                {!notesOpen && entry.notes.trim() && (
                  <span className="ml-2 text-micro text-tertiary font-normal">已折叠保护</span>
                )}
              </span>
              {notesOpen ? (
                <ChevronUp className="w-3.5 h-3.5 text-tertiary" strokeWidth={1.75} />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-tertiary" strokeWidth={1.75} />
              )}
            </button>
            {notesOpen && (
              <div className="border-t border-hairline">
                <textarea
                  aria-label="私密备注"
                  value={entry.notes}
                  onChange={(e) => updateEntry(entry.id, (prev) => ({ ...prev, notes: e.target.value }))}
                  rows={4}
                  spellCheck={false}
                  placeholder="可存放 SSH 命令、内网说明、密钥备注（不会被 AI 识别）"
                  className="w-full bg-transparent border-0 outline-none px-3.5 py-2.5 text-caption font-mono text-primary placeholder:text-tertiary placeholder:font-sans resize-y"
                />
              </div>
            )}
          </div>

          {/* Calm Footer Meta Guarantee */}
          <div className="px-1 flex flex-wrap items-center justify-between gap-2 text-micro text-tertiary">
            <span className="inline-flex items-center gap-1.5 text-success">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
              <span>不会被 AI 识别 · 复制跳过剪贴板历史，30 秒自动清空</span>
            </span>
            {entry.updatedAt > 0 && (
              <span className="tabular-nums">更新于 {formatEntryDate(entry.updatedAt)}</span>
            )}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
      {/* Slim Unified Document Header */}
      <header className="shrink-0 h-11 px-3.5 border-b border-separator bg-chrome/60 flex items-center justify-between gap-2 titlebar-drag">
        <div className="flex items-center gap-2 min-w-0 flex-1 titlebar-no-drag">
          {sidebarCollapsed && onToggleSidebar && (
            <IconButton size="sm" label="展开侧边栏" onClick={onToggleSidebar}>
              <PanelLeft className="w-4 h-4" strokeWidth={1.75} />
            </IconButton>
          )}
          <span
            aria-hidden="true"
            className="w-6 h-6 rounded-md bg-success-soft text-success border border-success/25 flex items-center justify-center shrink-0"
          >
            <ShieldCheck className="w-3.5 h-3.5" strokeWidth={2} />
          </span>
          <div className="flex items-center gap-2 min-w-0">
            <div className="inline-grid items-center max-w-[280px] min-w-[72px]">
              <span
                aria-hidden="true"
                className="invisible whitespace-pre col-start-1 row-start-1 text-body font-semibold pr-1"
              >
                {note.title || '密码文档标题'}
              </span>
              <input
                aria-label="密码文档标题"
                value={note.title}
                onChange={(event) => onChangeTitle(event.target.value, note.id)}
                placeholder="密码文档标题"
                className="col-start-1 row-start-1 w-full min-w-0 bg-transparent border-0 outline-none text-body font-semibold text-primary placeholder:text-tertiary"
              />
            </div>
            <span
              title="已隔绝 AI 对话、本地模型、向量索引、群机器人推送、全文检索正文及明文导出镜像"
              className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-success-soft border border-success/25 text-micro font-medium text-success shrink-0 whitespace-nowrap"
            >
              不会被 AI 识别
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0 titlebar-no-drag">
          <Button
            size="xs"
            variant="plain"
            icon={<FileOutput className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => void handleCopyMaskedMarkdown()}
            title="复制不含真实密码的脱敏副本"
          >
            脱敏副本
          </Button>
          {onToggleLock && (
            <Button
              size="xs"
              variant="plain"
              icon={
                note.isLocked ? (
                  <LockOpen className="w-3.5 h-3.5" strokeWidth={1.75} />
                ) : (
                  <Lock className="w-3.5 h-3.5" strokeWidth={1.75} />
                )
              }
              onClick={onToggleLock}
            >
              {note.isLocked ? '取消加锁' : '加锁'}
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

      {/* Master-Detail Body */}
      <div ref={bodyRef} className="flex-1 min-h-0 flex overflow-hidden">
        {showListPane && (
          <aside
            className={`${
              isNarrow ? 'flex-1' : 'shrink-0 border-r border-separator'
            } min-h-0 flex flex-col bg-sidebar/50`}
            style={isNarrow ? undefined : { width: `${listWidth}px` }}
          >
            <div className="p-2.5 border-b border-hairline flex items-center gap-1.5 shrink-0">
              <SearchField
                controlSize="sm"
                value={query}
                onValueChange={setQuery}
                placeholder="搜索服务或账号…"
                aria-label="筛选密码条目"
                className="flex-1 min-w-0"
              />
              <IconButton
                size="sm"
                nativeTooltip
                label="新增条目"
                onClick={handleAddEntry}
                className="shrink-0 bg-accent-soft text-accent hover:bg-accent-soft"
              >
                <Plus className="w-4 h-4" strokeWidth={2} />
              </IconButton>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-1.5 flex flex-col gap-0.5">
              {filteredEntries.length === 0 ? (
                <div className="py-10 px-3 text-center text-caption text-tertiary">
                  没有匹配的条目
                </div>
              ) : (
                filteredEntries.map((entry) => {
                  const selected = activeEntry?.id === entry.id && !isNarrow
                  const subtitle = entry.username.trim() || extractHost(entry.url) || '未填写账号'
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      data-composite-row="true"
                      onClick={() => {
                        setSelectedId(entry.id)
                        setGeneratorOpen(false)
                        if (isNarrow) setMobileDetailOpen(true)
                      }}
                      className={`w-full px-2.5 py-2 rounded-lg flex items-center gap-2.5 text-left cursor-pointer transition-colors ${
                        selected
                          ? 'bg-selected text-primary'
                          : 'hover:bg-subtle/80 text-primary'
                      }`}
                    >
                      <EntryAvatar entry={entry} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="text-caption font-semibold truncate">
                          {entry.title.trim() || '未命名条目'}
                        </div>
                        <div className="text-micro text-tertiary truncate">{subtitle}</div>
                      </div>
                      {entry.password && (
                        <span
                          aria-hidden="true"
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            STRENGTH_COLOR_CLASS[evaluatePasswordStrength(entry.password).score]
                          }`}
                        />
                      )}
                    </button>
                  )
                })
              )}
            </div>

            <div className="px-3 py-2 border-t border-hairline text-micro text-tertiary flex items-center justify-between shrink-0">
              <span>{doc.entries.length} 条记录</span>
              <span className="text-success">AI 不可见</span>
            </div>
          </aside>
        )}

        {showListPane && !isNarrow && (
          <div
            role="separator"
            aria-label="调整密码列表宽度"
            aria-orientation="vertical"
            aria-valuemin={SECRET_LIST_MIN_WIDTH}
            aria-valuemax={SECRET_LIST_MAX_WIDTH}
            aria-valuenow={listWidth}
            tabIndex={0}
            className={`pane-resizer ${draggingList ? 'dragging' : ''}`}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault()
                stepListWidth(e.key === 'ArrowRight' ? 10 : -10)
              } else if (e.key === 'Home') {
                e.preventDefault()
                stepListWidth(-1000)
              } else if (e.key === 'End') {
                e.preventDefault()
                stepListWidth(1000)
              }
            }}
            onMouseDown={(e) => {
              e.preventDefault()
              setDraggingList(true)
            }}
          />
        )}

        {showDetailPane && (
          <section className="flex-1 min-w-0 min-h-0 flex flex-col bg-window">
            {activeEntry ? (
              renderDetail(activeEntry)
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center gap-3 text-center p-6">
                <span className="w-12 h-12 rounded-xl bg-subtle border border-separator flex items-center justify-center text-tertiary">
                  <KeyRound className="w-5 h-5" strokeWidth={1.75} />
                </span>
                <p className="text-body text-secondary">点击左上角「+」添加第一条账号密码</p>
                <Button size="sm" variant="primary" onClick={handleAddEntry}>
                  新增条目
                </Button>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  )
}

export default SecretDocumentEditor
