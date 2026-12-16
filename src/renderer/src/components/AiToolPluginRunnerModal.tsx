import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUp,
  AtSign,
  BookOpen,
  Check,
  ClipboardPaste,
  Copy,
  Database,
  Download,
  FileDown,
  FilePlus2,
  FileText,
  ImagePlus,
  PanelLeft,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
  Wand2,
  X
} from 'lucide-react'
import type {
  AiConfig,
  AiContentPart,
  AiReasoningEffort,
  InstalledPluginRecord,
  NoteSummary,
  PluginManifest
} from '@shared/types'
import type { PluginHandoffPayload } from '@shared/workbenchTypes'
import { renderAiPluginPrompt } from '@shared/ai/aiPluginRuntime'
import { estimateTokens, formatTokenCount } from '@shared/ai/tokens'
import { aiClient, isAiConfigured, type RunningAiStreamHandle } from '../services/ai/aiClient'
import { useStickyChatScroll } from '../hooks/useStickyChatScroll'
import {
  buildPluginApiMessages,
  createThreadId,
  deleteAiPluginThread,
  derivePluginThreadTitle,
  formatPluginConversationMarkdown,
  loadAiPluginThreads,
  renameAiPluginThread,
  saveAiPluginThreads,
  togglePinAiPluginThread,
  upsertAiPluginThread,
  type AiPluginAttachedNote,
  type AiPluginThread,
  type AiPluginTurn
} from '../services/ai/aiPluginThreads'
import { copyTextToClipboard, readTextFromClipboard } from '../utils/clipboardWrite'
import { usePref } from '../utils/prefs'
import {
  Button,
  DropdownSelect,
  formatShortcut,
  IconButton,
  Kbd,
  MenuItem,
  MenuSeparator,
  PluginSheet,
  Popover,
  PortalMenu,
  SearchField,
  SegmentedControl,
  Switch,
  TextField,
  useConfirm
} from '../ui'
import { AiMarkdownRenderer } from './ai/AiMarkdownRenderer'
import { AiModelSwitcher } from './ai/AiModelSwitcher'
import { AiPluginThreadRail, type AiPluginThreadRailItem } from './ai/AiPluginThreadRail'
import { AiScrollToBottomPill } from './ai/AiScrollToBottomPill'
import { PluginIcon } from './PluginIcon'
import { PluginQuickSwitcher } from './PluginQuickSwitcher'
import { SplitPane } from './workbench/SplitPane'

interface AiToolPluginRunnerModalProps {
  open: boolean
  plugin: PluginManifest | null
  initialText?: string | null
  handoff?: PluginHandoffPayload | null
  onConsumeHandoff?: (id: string) => void
  plugins?: InstalledPluginRecord[]
  hasActiveNote?: boolean
  canCreateNote?: boolean
  onClose: () => void
  onSwitchPlugin?: (pluginId: string) => void
  onOpenPluginCenter?: () => void
  onEditWithAi?: (manifest: PluginManifest) => void
  onInsertToNote?: (markdownBlock: string) => void | Promise<boolean | void>
  onCreateNoteWithText?: (title: string, markdownBlock: string) => void | Promise<boolean | void>
  onExportPlugin?: (pluginId: string) => void
  onToast?: (message: string, kind?: 'info' | 'success' | 'error') => void
}

interface PendingVisionImage {
  id: string
  previewUrl: string
  part: Extract<AiContentPart, { type: 'image' }>
  width: number
  height: number
  sizeKb: number
}

const MAX_ATTACHED_NOTES = 5
const MAX_NOTE_CHARS = 8000
const MAX_PENDING_IMAGES = 3
const USER_PREVIEW_LIMIT = 240
const LAST_PLUGIN_THREAD_PREFIX = 'mv:aiPluginLastThread:v1:'

export function readLastPluginThreadId(pluginId: string): string | null {
  try {
    return localStorage.getItem(`${LAST_PLUGIN_THREAD_PREFIX}${pluginId}`) || null
  } catch {
    return null
  }
}

export function writeLastPluginThreadId(pluginId: string, threadId: string | null): void {
  try {
    const key = `${LAST_PLUGIN_THREAD_PREFIX}${pluginId}`
    if (threadId) {
      localStorage.setItem(key, threadId)
    } else {
      localStorage.removeItem(key)
    }
  } catch {
    // Ignore storage errors
  }
}

function buildDefaultFieldValues(plugin: PluginManifest | null): Record<string, string | boolean> {
  const values: Record<string, string | boolean> = {}
  for (const field of plugin?.aiConfig?.fields ?? []) {
    if (field.type === 'toggle') {
      values[field.id] = field.defaultValue === 'true'
    } else {
      values[field.id] = field.defaultValue ?? field.options?.[0] ?? ''
    }
  }
  return values
}

function resolveCurrentModelName(
  aiConfig: AiConfig | null,
  sessionModel: { profileId: string; model: string } | null
): string {
  if (sessionModel?.model?.trim()) return sessionModel.model.trim()
  if (sessionModel?.profileId && aiConfig?.profiles?.length) {
    const matched = aiConfig.profiles.find((p) => p.id === sessionModel.profileId)
    if (matched?.model) return matched.model
  }
  return aiConfig?.model || ''
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.readAsDataURL(blob)
  })
}

function downloadMarkdownFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const AiToolPluginRunnerModal: React.FC<AiToolPluginRunnerModalProps> = ({
  open,
  plugin,
  initialText,
  handoff,
  onConsumeHandoff,
  plugins,
  hasActiveNote = false,
  canCreateNote = false,
  onClose,
  onSwitchPlugin,
  onOpenPluginCenter,
  onEditWithAi,
  onInsertToNote,
  onCreateNoteWithText,
  onExportPlugin,
  onToast
}) => {
  const confirm = useConfirm()
  const [aiConfig, setAiConfig] = useState<AiConfig | null>(null)
  const [sessionModel, setSessionModel] = useState<{ profileId: string; model: string } | null>(null)
  const [turnCtxMenu, setTurnCtxMenu] = useState<{
    turn: AiPluginTurn
    isLastAssistant: boolean
    selectedText: string
    point: { x: number; y: number }
  } | null>(null)
  const [reasoningEffort, setReasoningEffort] = useState<AiReasoningEffort>('auto')

  const [threads, setThreads] = useState<AiPluginThread[]>([])
  const [activeThreadId, setActiveThreadId] = useState<string>(() => createThreadId('ai'))
  const [showThreadRail, setShowThreadRail] = useState(true)

  const [input, setInput] = useState('')
  const [fieldValues, setFieldValues] = useState<Record<string, string | boolean>>({})
  const [turns, setTurns] = useState<AiPluginTurn[]>([])
  const [streamingOutput, setStreamingOutput] = useState('')
  const [streamingReasoning, setStreamingReasoning] = useState('')
  const [streamingThinkingMs, setStreamingThinkingMs] = useState(0)
  const [running, setRunning] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [followUpInput, setFollowUpInput] = useState('')
  const [outputView, setOutputView] = useState<'preview' | 'raw'>('preview')
  const [splitMode, setSplitMode] = usePref('transformSplitMode')
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [expandedUserTurnIds, setExpandedUserTurnIds] = useState<Record<string, boolean>>({})

  // Rich context helpers: notes, vault RAG, vision images
  const [attachedNotes, setAttachedNotes] = useState<AiPluginAttachedNote[]>([])
  const [useKnowledgeBase, setUseKnowledgeBase] = useState(false)
  const [pendingImages, setPendingImages] = useState<PendingVisionImage[]>([])

  // @ 引用笔记 Popover
  const [notePickerOpen, setNotePickerOpen] = useState(false)
  const [notePickerAnchor, setNotePickerAnchor] = useState<HTMLElement | null>(null)
  const [noteQuery, setNoteQuery] = useState('')
  const [noteResults, setNoteResults] = useState<NoteSummary[]>([])
  const [loadingNotes, setLoadingNotes] = useState(false)

  const streamRef = useRef<RunningAiStreamHandle | null>(null)
  const streamFlushTimerRef = useRef<number | null>(null)
  const pendingDeltaRef = useRef<{ output: string; reasoning: string } | null>(null)
  const lastPluginIdRef = useRef<string | null>(null)
  const outputScrollRef = useRef<HTMLDivElement | null>(null)
  const outputContentRef = useRef<HTMLDivElement | null>(null)
  const {
    showScrollBottom,
    handleScroll: handleOutputScroll,
    snapToBottom: snapOutputToBottom,
    stickRef: isNearBottomRef
  } = useStickyChatScroll({
    scrollRef: outputScrollRef,
    contentRef: outputContentRef,
    active: running,
    viewportKey: `${open}:${plugin?.id ?? ''}:${activeThreadId}:${splitMode}:${outputView}`
  })
  const imageInputRef = useRef<HTMLInputElement | null>(null)
  const reasoningStartRef = useRef<number | null>(null)
  const pasteShortcut = formatShortcut('Mod+V')

  const configured = isAiConfigured(aiConfig)
  const aiDef = plugin?.aiConfig

  const stopStream = useCallback(() => {
    if (streamFlushTimerRef.current !== null) {
      window.clearTimeout(streamFlushTimerRef.current)
      streamFlushTimerRef.current = null
    }
    pendingDeltaRef.current = null
    if (streamRef.current) {
      streamRef.current.abort()
      streamRef.current = null
    }
    reasoningStartRef.current = null
    setRunning(false)
  }, [])

  // Load AI config when opened
  useEffect(() => {
    if (!open) return
    let alive = true
    void window.api?.getAiConfig?.().then((cfg) => {
      if (alive) setAiConfig(cfg)
    })
    const unsub = window.api?.onAiConfigChanged?.((cfg) => {
      if (alive) setAiConfig(cfg)
    })
    return () => {
      alive = false
      unsub?.()
    }
  }, [open])

  // Load saved threads & reset or restore form state when switching plugin
  useEffect(() => {
    if (!open || !plugin) return
    const requestedThreadId = initialText?.startsWith('__ai_thread__:')
      ? initialText.slice('__ai_thread__:'.length).trim()
      : null
    if (lastPluginIdRef.current !== plugin.id) {
      stopStream()
      lastPluginIdRef.current = plugin.id
      const savedThreads = loadAiPluginThreads(plugin.id)
      setThreads(savedThreads)
      const preferredThreadId =
        requestedThreadId || (!initialText?.trim() ? readLastPluginThreadId(plugin.id) : null)
      const restored = preferredThreadId
        ? savedThreads.find((t) => t.id === preferredThreadId) ?? null
        : null
      setStreamingOutput('')
      setStreamingReasoning('')
      setStreamingThinkingMs(0)
      setErrorMsg('')
      setFollowUpInput('')
      setAttachedNotes([])
      setPendingImages([])
      setExpandedUserTurnIds({})
      setNotePickerOpen(false)
      if (restored) {
        setActiveThreadId(restored.id)
        setFieldValues(
          Object.keys(restored.fieldValues).length > 0
            ? restored.fieldValues
            : buildDefaultFieldValues(plugin)
        )
        setTurns(restored.turns)
        setInput(restored.input)
        writeLastPluginThreadId(plugin.id, restored.id)
      } else {
        setActiveThreadId(createThreadId('ai'))
        setFieldValues(buildDefaultFieldValues(plugin))
        setTurns([])
        if (initialText?.trim() && !requestedThreadId) {
          setInput(initialText)
        } else {
          try {
            const saved = localStorage.getItem(`mv:aiPluginDraft:${plugin.id}`)
            setInput(saved ?? plugin.sampleInput ?? '')
          } catch {
            setInput(plugin.sampleInput ?? '')
          }
        }
      }
    } else if (requestedThreadId) {
      stopStream()
      const savedThreads = loadAiPluginThreads(plugin.id)
      setThreads(savedThreads)
      const restored = savedThreads.find((t) => t.id === requestedThreadId) ?? null
      if (restored) {
        setActiveThreadId(restored.id)
        setInput(restored.input)
        setFieldValues(
          Object.keys(restored.fieldValues).length > 0
            ? restored.fieldValues
            : buildDefaultFieldValues(plugin)
        )
        setTurns(restored.turns)
        setStreamingOutput('')
        setStreamingReasoning('')
        setStreamingThinkingMs(0)
        setErrorMsg('')
        setFollowUpInput('')
        setAttachedNotes([])
        setPendingImages([])
        setExpandedUserTurnIds({})
        writeLastPluginThreadId(plugin.id, restored.id)
      }
    } else if (initialText?.trim()) {
      setInput(initialText)
    }
  }, [initialText, open, plugin, stopStream])

  // Consume handoff text if sent from another tool or editor
  useEffect(() => {
    if (!open || !handoff) return
    if ('text' in handoff && typeof handoff.text === 'string' && handoff.text.trim()) {
      setInput(handoff.text)
    }
    onConsumeHandoff?.(handoff.id)
  }, [handoff, onConsumeHandoff, open])

  // Debounced persist draft input per plugin (avoids sync localStorage writes on every keystroke)
  useEffect(() => {
    if (!plugin?.id) return
    const pluginId = plugin.id
    const flush = () => {
      try {
        localStorage.setItem(`mv:aiPluginDraft:${pluginId}`, input)
      } catch {
        // ignore storage quota errors
      }
    }
    const timer = window.setTimeout(flush, 300)
    return () => {
      window.clearTimeout(timer)
      flush()
    }
  }, [input, plugin?.id])

  // Live reasoning timer while thinking is streaming
  const hasStreamingReasoning = Boolean(streamingReasoning)
  useEffect(() => {
    if (!running || !hasStreamingReasoning) return
    if (!reasoningStartRef.current) reasoningStartRef.current = Date.now()
    const timer = window.setInterval(() => {
      if (reasoningStartRef.current) {
        setStreamingThinkingMs(Date.now() - reasoningStartRef.current)
      }
    }, 250)
    return () => window.clearInterval(timer)
  }, [running, hasStreamingReasoning])

  // Keep output timeline pinned smoothly only while user is following bottom
  useEffect(() => {
    if (!isNearBottomRef.current) return
    snapOutputToBottom(false)
  }, [isNearBottomRef, snapOutputToBottom, turns.length])

  const handleScrollOutputToBottom = useCallback(() => {
    snapOutputToBottom(true)
  }, [snapOutputToBottom])

  // Fetch unlocked notes for `@ 引用笔记` Popover
  useEffect(() => {
    if (!notePickerOpen) return
    let alive = true
    setLoadingNotes(true)
    const timer = window.setTimeout(() => {
      const q = noteQuery.trim()
      const load = async () => {
        try {
          if (!q && window.api?.listNotes) {
            const list = await window.api.listNotes({
              sortBy: 'updated_at',
              sortDir: 'desc',
              limit: 20
            })
            if (alive) setNoteResults(list.filter((n) => !n.isLocked && !n.isDeleted))
          } else if (q && window.api?.searchNotes) {
            const hits = await window.api.searchNotes(q, { limit: 20 })
            if (alive) {
              setNoteResults(hits.map((h) => h.note).filter((n) => !n.isLocked && !n.isDeleted))
            }
          }
        } catch {
          if (alive) setNoteResults([])
        } finally {
          if (alive) setLoadingNotes(false)
        }
      }
      void load()
    }, 120)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [notePickerOpen, noteQuery])

  // Abort active stream on close/unmount
  useEffect(() => {
    if (!open) stopStream()
    return () => stopStream()
  }, [open, stopStream])

  const deferredInput = useDeferredValue(input)
  const tokenEstimate = useMemo(() => estimateTokens(deferredInput), [deferredInput])

  const activeThreadTitle = useMemo(() => {
    const saved = threads.find((t) => t.id === activeThreadId)
    if (saved) return saved.title
    const firstUser = turns.find((t) => t.role === 'user')?.content ?? ''
    return derivePluginThreadTitle(input, firstUser, plugin?.name || '新对话')
  }, [activeThreadId, input, plugin?.name, threads, turns])

  const latestAssistantOutput = useMemo(() => {
    if (running && streamingOutput) return streamingOutput
    const last = [...turns].reverse().find((t) => t.role === 'assistant')
    return last?.content ?? ''
  }, [running, streamingOutput, turns])

  const threadRailItems: AiPluginThreadRailItem[] = useMemo(
    () =>
      threads.map((th) => {
        const lastReply = [...th.turns].reverse().find((t) => t.role === 'assistant')?.content
        return {
          id: th.id,
          title: th.title,
          preview: lastReply ? lastReply.replace(/\s+/g, ' ').slice(0, 48) : undefined,
          badge: th.model,
          turnCount: th.turns.length,
          updatedAt: th.updatedAt,
          pinned: th.pinned
        }
      }),
    [threads]
  )

  const handleFilesToImages = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files).filter((f) => f.type.startsWith('image/'))
      if (list.length === 0) return
      const slotsLeft = MAX_PENDING_IMAGES - pendingImages.length
      if (slotsLeft <= 0) {
        onToast?.(`最多附加 ${MAX_PENDING_IMAGES} 张图片`, 'info')
        return
      }
      const nextImages: PendingVisionImage[] = []
      for (const file of list.slice(0, slotsLeft)) {
        try {
          const dataUrl = await readBlobAsDataUrl(file)
          if (!dataUrl) continue
          const prepared = await aiClient.prepareVisionImagePart(dataUrl)
          nextImages.push({
            id: `img_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            previewUrl: dataUrl,
            ...prepared
          })
        } catch (err) {
          onToast?.(err instanceof Error ? err.message : '图片处理失败', 'error')
        }
      }
      if (nextImages.length > 0) {
        setPendingImages((prev) => [...prev, ...nextImages].slice(0, MAX_PENDING_IMAGES))
        onToast?.(`已添加 ${nextImages.length} 张识图图片`, 'info')
      }
    },
    [onToast, pendingImages.length]
  )

  const handleTextareaPaste = useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const items = e.clipboardData?.items
      if (!items) return
      const imageFiles: File[] = []
      for (const item of Array.from(items)) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const f = item.getAsFile()
          if (f) imageFiles.push(f)
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault()
        void handleFilesToImages(imageFiles)
      }
    },
    [handleFilesToImages]
  )

  const handleLoadActiveNote = useCallback(async () => {
    try {
      const note = await window.api?.getActiveNoteForPluginSdk?.()
      if (!note) {
        onToast?.('当前没有打开的可读取笔记（加密笔记已自动排除）', 'info')
        return
      }
      if (!input.trim()) {
        setInput(note.contentMd)
        onToast?.(`已载入当前笔记《${note.title}》`, 'success')
        return
      }
      setAttachedNotes((prev) => {
        if (prev.some((n) => n.id === note.id)) return prev
        return [
          ...prev,
          {
            id: note.id,
            title: note.title,
            content: note.contentMd.slice(0, MAX_NOTE_CHARS)
          }
        ].slice(0, MAX_ATTACHED_NOTES)
      })
      onToast?.(`已附加当前笔记《${note.title}》作为参考`, 'success')
    } catch {
      onToast?.('读取当前笔记失败', 'error')
    }
  }, [input, onToast])

  const handleAttachNoteSummary = useCallback(
    async (summary: NoteSummary) => {
      if (summary.isLocked) return
      if (attachedNotes.some((n) => n.id === summary.id)) {
        setNotePickerOpen(false)
        return
      }
      if (attachedNotes.length >= MAX_ATTACHED_NOTES) {
        onToast?.(`最多引用 ${MAX_ATTACHED_NOTES} 篇笔记`, 'info')
        return
      }
      try {
        const note = await window.api?.getNote?.(summary.id)
        if (!note || note.isLocked) {
          onToast?.('无法读取该笔记（可能已加密）', 'info')
          return
        }
        setAttachedNotes((prev) => [
          ...prev.filter((n) => n.id !== note.id),
          {
            id: note.id,
            title: note.title || '无标题笔记',
            content: (note.contentMd || '').slice(0, MAX_NOTE_CHARS)
          }
        ])
        setNotePickerOpen(false)
        onToast?.(`已引用《${note.title || '无标题笔记'}》`, 'success')
      } catch {
        onToast?.('读取引用笔记失败', 'error')
      }
    },
    [attachedNotes, onToast]
  )

  const handleNewThread = useCallback(() => {
    stopStream()
    if (plugin) writeLastPluginThreadId(plugin.id, null)
    setActiveThreadId(createThreadId('ai'))
    setTurns([])
    setStreamingOutput('')
    setStreamingReasoning('')
    setStreamingThinkingMs(0)
    setErrorMsg('')
    setFollowUpInput('')
    setAttachedNotes([])
    setPendingImages([])
    setExpandedUserTurnIds({})
    if (plugin) {
      setFieldValues(buildDefaultFieldValues(plugin))
      if (turns.length > 0) setInput('')
    }
  }, [plugin, stopStream, turns.length])

  const handleSelectThread = useCallback(
    (threadId: string) => {
      if (running) return
      if (threadId === activeThreadId) return
      const target = threads.find((t) => t.id === threadId)
      if (!target) return
      if (plugin) writeLastPluginThreadId(plugin.id, target.id)
      setActiveThreadId(target.id)
      setInput(target.input)
      setFieldValues(
        Object.keys(target.fieldValues).length > 0
          ? target.fieldValues
          : buildDefaultFieldValues(plugin)
      )
      setTurns(target.turns)
      setStreamingOutput('')
      setStreamingReasoning('')
      setStreamingThinkingMs(0)
      setErrorMsg('')
      setFollowUpInput('')
      setAttachedNotes([])
      setPendingImages([])
      setExpandedUserTurnIds({})
    },
    [activeThreadId, plugin, running, threads]
  )

  const handleTogglePinThread = useCallback(
    (threadId: string) => {
      if (!plugin) return
      setThreads((prev) => {
        const next = togglePinAiPluginThread(prev, threadId)
        saveAiPluginThreads(plugin.id, next)
        return next
      })
    },
    [plugin]
  )

  const handleRenameThread = useCallback(
    (threadId: string, title: string) => {
      if (!plugin) return
      setThreads((prev) => {
        const next = renameAiPluginThread(prev, threadId, title)
        saveAiPluginThreads(plugin.id, next)
        return next
      })
    },
    [plugin]
  )

  const handleDeleteThread = useCallback(
    (threadId: string) => {
      if (!plugin || (running && threadId === activeThreadId)) return
      setThreads((prev) => {
        const next = deleteAiPluginThread(prev, threadId)
        saveAiPluginThreads(plugin.id, next)
        return next
      })
      if (threadId === activeThreadId) {
        writeLastPluginThreadId(plugin.id, null)
        setActiveThreadId(createThreadId('ai'))
        setTurns([])
        setErrorMsg('')
      }
      onToast?.('已删除对话', 'info')
    },
    [activeThreadId, onToast, plugin, running]
  )

  const handleCopyThreadById = useCallback(
    (threadId: string) => {
      if (!plugin) return
      const target = threads.find((t) => t.id === threadId)
      if (!target) return
      const md = formatPluginConversationMarkdown(plugin.name, target.title, target.turns)
      void copyTextToClipboard(md).then((ok) => {
        if (ok) onToast?.('已复制完整对话', 'success')
      })
    },
    [onToast, plugin, threads]
  )

  const handleExportThreadById = useCallback(
    (threadId: string) => {
      if (!plugin) return
      const target = threads.find((t) => t.id === threadId)
      if (!target) return
      const md = formatPluginConversationMarkdown(plugin.name, target.title, target.turns)
      const safeName = `${plugin.name}-${target.title}`.replace(/[^\w\u4e00-\u9fa5-]+/g, '-')
      downloadMarkdownFile(`${safeName}.md`, md)
      onToast?.('已导出对话 Markdown 文档', 'success')
    },
    [onToast, plugin, threads]
  )

  const handleDuplicateThreadById = useCallback(
    (threadId: string) => {
      if (!plugin || running) return
      const target = threads.find((t) => t.id === threadId)
      if (!target) return
      const newId = createThreadId('ai')
      const duplicated: AiPluginThread = {
        ...target,
        id: newId,
        title: `${target.title} (副本)`,
        pinned: false,
        updatedAt: Date.now()
      }
      setThreads((prev) => {
        const next = upsertAiPluginThread(prev, duplicated)
        saveAiPluginThreads(plugin.id, next)
        return next
      })
      writeLastPluginThreadId(plugin.id, newId)
      setActiveThreadId(newId)
      setInput(duplicated.input)
      setFieldValues(
        Object.keys(duplicated.fieldValues).length > 0
          ? duplicated.fieldValues
          : buildDefaultFieldValues(plugin)
      )
      setTurns(duplicated.turns)
      setErrorMsg('')
      onToast?.('已复制为新会话', 'success')
    },
    [onToast, plugin, running, threads]
  )

  const handleClearAllThreads = useCallback(async () => {
    if (!plugin || running || threads.length === 0) return
    const ok = await confirm({
      title: `清空「${plugin.name}」全部历史对话？`,
      message: `将移除当前扩展下保存的 ${threads.length} 条本地对话，无法恢复。`,
      confirmText: '确认清空',
      cancelText: '取消',
      destructive: true
    })
    if (!ok) return
    saveAiPluginThreads(plugin.id, [])
    writeLastPluginThreadId(plugin.id, null)
    setThreads([])
    setActiveThreadId(createThreadId('ai'))
    setTurns([])
    setErrorMsg('')
    onToast?.('已清空历史对话列表', 'success')
  }, [confirm, onToast, plugin, running, threads.length])

  const handleDeleteTurnById = useCallback(
    (turnId: string) => {
      if (!plugin || running) return
      setTurns((prev) => {
        const nextTurns = prev.filter((t) => t.id !== turnId)
        setThreads((prevThreads) => {
          const existing = prevThreads.find((th) => th.id === activeThreadId)
          if (!existing) return prevThreads
          const nextThreads =
            nextTurns.length === 0
              ? deleteAiPluginThread(prevThreads, activeThreadId)
              : upsertAiPluginThread(prevThreads, {
                  ...existing,
                  turns: nextTurns,
                  updatedAt: Date.now()
                })
          saveAiPluginThreads(plugin.id, nextThreads)
          if (nextTurns.length === 0) {
            writeLastPluginThreadId(plugin.id, null)
          }
          return nextThreads
        })
        return nextTurns
      })
      onToast?.('已删除该条消息', 'info')
    },
    [activeThreadId, onToast, plugin, running]
  )

  const handleRun = useCallback(
    async (options?: { followUpText?: string; rerun?: boolean }) => {
      if (!plugin || !aiDef) return
      if (!configured) {
        setErrorMsg('尚未配置 AI 模型，请先前往「设置 → AI 模型」接入云端或本机模型。')
        onToast?.('请先在设置中配置 AI 模型', 'info')
        return
      }

      const followUp = options?.followUpText?.trim() ?? ''
      const isRerun = Boolean(options?.rerun && turns.length > 0)
      const isFollowUp = Boolean(followUp && turns.length > 0)

      if (!isFollowUp && !isRerun && aiDef.requiresInput !== false && !input.trim() && pendingImages.length === 0) {
        onToast?.(`请先填写「${aiDef.inputLabel || '输入内容'}」`, 'info')
        return
      }

      stopStream()
      setErrorMsg('')
      setRunning(true)
      setStreamingOutput('')
      setStreamingReasoning('')
      setStreamingThinkingMs(0)
      reasoningStartRef.current = null

      const rendered = renderAiPluginPrompt(aiDef, input, fieldValues)
      let baseTurns: AiPluginTurn[]
      let imagesForThisRun = pendingImages.map((img) => img.part)

      if (isRerun) {
        // Drop the trailing assistant turn(s) and re-run from the last user turn
        let lastUserIdx = -1
        for (let i = turns.length - 1; i >= 0; i--) {
          if (turns[i].role === 'user') {
            lastUserIdx = i
            break
          }
        }
        if (lastUserIdx >= 0) {
          baseTurns = turns.slice(0, lastUserIdx + 1)
          // Refresh modelContent if only 1 user turn (uses latest input & params!)
          if (lastUserIdx === 0) {
            baseTurns = [
              {
                ...baseTurns[0],
                content: input.trim() || '请按当前参数执行',
                modelContent: rendered.userPrompt
              }
            ]
          }
        } else {
          baseTurns = turns
        }
      } else {
        const extraSections: string[] = []
        if (attachedNotes.length > 0) {
          extraSections.push(
            attachedNotes
              .map((n) => `【参考笔记：${n.title}】\n${n.content}`)
              .join('\n\n')
          )
        }
        const retrievalQuery = isFollowUp ? followUp : input.trim()
        if (useKnowledgeBase && retrievalQuery) {
          try {
            const retrieved = await aiClient.retrieveKnowledge({
              query: retrievalQuery.slice(0, 400),
              maxChars: 3500,
              topK: 5
            })
            if (retrieved.materialText?.trim()) {
              extraSections.push(`【知识库检索参考】\n${retrieved.materialText}`)
            }
          } catch {
            // Non-fatal: continue without knowledge snippets
          }
        }

        const extraBlock = extraSections.length > 0 ? `\n\n${extraSections.join('\n\n')}` : ''

        if (isFollowUp) {
          const userTurn: AiPluginTurn = {
            id: `u_${Date.now().toString(36)}`,
            role: 'user',
            content: followUp,
            modelContent: `${followUp}${extraBlock}`,
            createdAt: Date.now(),
            noteTitles: attachedNotes.length > 0 ? attachedNotes.map((n) => n.title) : undefined,
            imageCount: imagesForThisRun.length > 0 ? imagesForThisRun.length : undefined
          }
          baseTurns = [...turns, userTurn]
          setFollowUpInput('')
        } else {
          const displayContent =
            input.trim() || (imagesForThisRun.length > 0 ? '请分析附带的截图内容' : '请按当前参数执行')
          const userTurn: AiPluginTurn = {
            id: `u_${Date.now().toString(36)}`,
            role: 'user',
            content: displayContent,
            modelContent: `${rendered.userPrompt}${extraBlock}`,
            createdAt: Date.now(),
            noteTitles: attachedNotes.length > 0 ? attachedNotes.map((n) => n.title) : undefined,
            imageCount: imagesForThisRun.length > 0 ? imagesForThisRun.length : undefined
          }
          baseTurns = [...turns, userTurn]
        }
      }

      setTurns(baseTurns)
      if (imagesForThisRun.length > 0) {
        setPendingImages([])
      }

      const apiMessages = buildPluginApiMessages(rendered.systemPrompt, baseTurns, imagesForThisRun)
      const activeModelLabel = resolveCurrentModelName(aiConfig, sessionModel)
      const currentThreadId = activeThreadId
      const currentInputSnapshot = input
      const currentFieldsSnapshot = { ...fieldValues }

      let accText = ''
      let accReason = ''

      const handle = aiClient.runStream({
        capability: `plugin.ai:${plugin.id}`,
        surface: 'ai-plugin-runner',
        tier: aiDef.tier ?? 'main',
        profileId: sessionModel?.profileId,
        model: sessionModel?.model,
        messages: apiMessages,
        temperature: aiDef.temperature,
        reasoningEffort,
        handlers: {
          onDelta: (delta) => {
            accText += delta
            pendingDeltaRef.current = { output: accText, reasoning: accReason }
            if (streamFlushTimerRef.current === null) {
              streamFlushTimerRef.current = window.setTimeout(() => {
                streamFlushTimerRef.current = null
                const snap = pendingDeltaRef.current
                if (snap) {
                  setStreamingOutput(snap.output)
                  if (snap.reasoning) setStreamingReasoning(snap.reasoning)
                }
              }, 50)
            }
          },
          onReasoning: (rDelta) => {
            if (!reasoningStartRef.current) reasoningStartRef.current = Date.now()
            accReason += rDelta
            pendingDeltaRef.current = { output: accText, reasoning: accReason }
            if (streamFlushTimerRef.current === null) {
              streamFlushTimerRef.current = window.setTimeout(() => {
                streamFlushTimerRef.current = null
                const snap = pendingDeltaRef.current
                if (snap) {
                  setStreamingReasoning(snap.reasoning)
                  if (snap.output) setStreamingOutput(snap.output)
                }
              }, 50)
            }
          },
          onDone: ({ fullText, fullReasoning, elapsedMs }) => {
            if (streamFlushTimerRef.current !== null) {
              window.clearTimeout(streamFlushTimerRef.current)
              streamFlushTimerRef.current = null
            }
            pendingDeltaRef.current = null
            const text = (fullText || accText).trim()
            const finalReasoning = (fullReasoning || accReason).trim() || undefined
            const computedThinkingMs = reasoningStartRef.current
              ? Math.max(200, Date.now() - reasoningStartRef.current)
              : elapsedMs
            reasoningStartRef.current = null

            const assistantTurn: AiPluginTurn = {
              id: `a_${Date.now().toString(36)}`,
              role: 'assistant',
              content: text,
              reasoning: finalReasoning,
              thinkingMs: finalReasoning ? computedThinkingMs : undefined,
              model: activeModelLabel || undefined,
              createdAt: Date.now()
            }
            const completedTurns = [...baseTurns, assistantTurn]
            setTurns(completedTurns)
            setStreamingOutput('')
            setStreamingReasoning('')
            setStreamingThinkingMs(0)
            setRunning(false)
            streamRef.current = null

            // Persist thread cleanly into localStorage
            const firstUser = completedTurns.find((t) => t.role === 'user')?.content ?? ''
            setThreads((prev) => {
              const existing = prev.find((t) => t.id === currentThreadId)
              const title =
                existing?.title ||
                derivePluginThreadTitle(currentInputSnapshot, firstUser, plugin.name)
              const next = upsertAiPluginThread(prev, {
                id: currentThreadId,
                pluginId: plugin.id,
                title,
                pinned: existing?.pinned,
                updatedAt: Date.now(),
                input: currentInputSnapshot,
                fieldValues: currentFieldsSnapshot,
                turns: completedTurns,
                model: activeModelLabel || undefined
              })
              saveAiPluginThreads(plugin.id, next)
              writeLastPluginThreadId(plugin.id, currentThreadId)
              return next
            })
          },
          onError: (err) => {
            if (streamFlushTimerRef.current !== null) {
              window.clearTimeout(streamFlushTimerRef.current)
              streamFlushTimerRef.current = null
            }
            pendingDeltaRef.current = null
            reasoningStartRef.current = null
            setErrorMsg(err || 'AI 调用失败，请稍后重试')
            setStreamingOutput('')
            setStreamingReasoning('')
            setStreamingThinkingMs(0)
            setRunning(false)
            streamRef.current = null
          }
        }
      })
      streamRef.current = handle
    },
    [
      activeThreadId,
      aiConfig,
      aiDef,
      attachedNotes,
      configured,
      fieldValues,
      input,
      onToast,
      pendingImages,
      plugin,
      reasoningEffort,
      sessionModel,
      stopStream,
      turns,
      useKnowledgeBase
    ]
  )

  const handleCopyText = useCallback(
    async (text: string, key = 'latest') => {
      if (!text.trim()) return
      const ok = await copyTextToClipboard(text)
      if (ok) {
        setCopiedId(key)
        window.setTimeout(() => setCopiedId((cur) => (cur === key ? null : cur)), 1600)
        onToast?.('已复制 AI 输出结果', 'success')
      }
    },
    [onToast]
  )

  const handlePaste = useCallback(async () => {
    const text = await readTextFromClipboard()
    if (text) {
      setInput(text)
      onToast?.('已从剪贴板粘贴内容', 'info')
    }
  }, [onToast])

  const handleClearAllThreadsAction = useCallback(() => {
    void handleClearAllThreads()
  }, [handleClearAllThreads])

  const handleInsertMarkdownCode = useCallback(
    (code: string) => {
      void onInsertToNote?.(code)
      onToast?.('已插入代码块到当前笔记', 'success')
    },
    [onInsertToNote, onToast]
  )

  const handleRunnerCopyToast = useCallback(
    (msg: string) => {
      onToast?.(msg, 'success')
    },
    [onToast]
  )

  const liveActiveMeta = useMemo(
    () => ({
      title: activeThreadTitle,
      streaming: running,
      turnCount: turns.length,
      badge: resolveCurrentModelName(aiConfig, sessionModel) || undefined
    }),
    [activeThreadTitle, aiConfig, running, sessionModel, turns.length]
  )

  const canModifyNote = Boolean(hasActiveNote && onInsertToNote)

  if (!open || !plugin) return null

  const fields = aiDef?.fields ?? []
  const quickFollowUps = aiDef?.quickFollowUps ?? ['再精简一点', '换更专业语气', '整理成表格']
  const roundCount = Math.ceil(turns.length / 2)

  return (
    <PluginSheet
      pluginId={plugin.id}
      open={open}
      title={plugin.name}
      icon={<PluginIcon icon={plugin.icon} className="w-4 h-4 text-accent" />}
      closeOnBackdrop={false}
      preventEscInEditable
      maximizable
      onPrimary={() => {
        if (!running) void handleRun()
      }}
      headerExtra={
        <div className="flex items-center gap-1.5 min-w-0">
          <Button
            size="xs"
            variant={showThreadRail ? 'secondary' : 'plain'}
            icon={<PanelLeft className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => setShowThreadRail((v) => !v)}
            title="显示/收起历史对话列表"
          >
            对话列表{threads.length > 0 ? ` (${threads.length})` : ''}
          </Button>
          <PluginQuickSwitcher
            plugins={plugins}
            activeId={plugin.id}
            compact
            onSwitchPlugin={onSwitchPlugin}
            onOpenPluginCenter={onOpenPluginCenter}
          />
          <SegmentedControl<'split' | 'first' | 'second'>
            size="sm"
            value={splitMode}
            onChange={setSplitMode}
            options={[
              { value: 'split', label: '分栏' },
              { value: 'first', label: '输入' },
              { value: 'second', label: '输出' }
            ]}
          />
          {onEditWithAi && (
            <Button
              size="xs"
              variant="secondary"
              icon={<Sparkles className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />}
              onClick={() => onEditWithAi(plugin)}
              title="使用 AI 对话继续修改此扩展的表单和提示词"
            >
              AI 改造
            </Button>
          )}
          {onExportPlugin && (
            <Button
              size="xs"
              variant="plain"
              icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => onExportPlugin(plugin.id)}
              title="导出插件配置 JSON"
            >
              导出
            </Button>
          )}
        </div>
      }
      onClose={onClose}
    >
      <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
        {/* Whisper-quiet model + reasoning bar */}
        <div className="shrink-0 px-4 py-1.5 border-b border-hairline bg-window flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="px-2 py-0.5 rounded-full bg-accent-soft text-accent text-caption font-medium shrink-0">
              AI 扩展
            </span>
            <span className="text-caption text-secondary truncate">
              {plugin.description || '由 AI 驱动的自定义工作流扩展'}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {aiConfig && (
              <AiModelSwitcher
                aiConfig={aiConfig}
                isConfigured={configured}
                sessionProfileId={sessionModel?.profileId ?? null}
                sessionModel={sessionModel?.model ?? null}
                onSelectProfileModel={(profileId, model) =>
                  setSessionModel({ profileId, model: model ?? '' })
                }
                onSetAsDefault={(profileId, model) => {
                  void window.api?.setActiveAiProfile?.({ profileId, model }).then(setAiConfig)
                }}
                onOpenSettings={() => {
                  void window.api?.openHomeWindow?.()
                  onToast?.('请在主窗口「设置 → AI 模型」中管理模型档案', 'info')
                }}
              />
            )}
            <DropdownSelect
              size="xs"
              variant="ghost"
              ariaLabel="推理强度"
              className="w-auto"
              menuWidthClass="w-36"
              value={reasoningEffort}
              options={[
                { value: 'auto', label: '推理·自动' },
                { value: 'low', label: '推理·低' },
                { value: 'medium', label: '推理·中' },
                { value: 'high', label: '推理·高' }
              ]}
              onChange={(v) => setReasoningEffort(v as AiReasoningEffort)}
            />
            <Button
              size="xs"
              variant="plain"
              icon={<Plus className="w-3 h-3" strokeWidth={2} />}
              onClick={handleNewThread}
            >
              新对话
            </Button>
          </div>
        </div>

        {/* Hidden image file input for Vision attachments */}
        <input
          ref={imageInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) {
              void handleFilesToImages(e.target.files)
              e.target.value = ''
            }
          }}
        />

        {/* Codex 3-zone body: Toggleable Left Thread Rail + Split Input & Output Stage */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {showThreadRail && (
            <AiPluginThreadRail
              title="对话列表"
              items={threadRailItems}
              activeId={activeThreadId}
              liveActive={liveActiveMeta}
              disabledSwitch={running}
              emptyHint="运行或追问后将自动保存对话，可随时回看或切换模型重跑"
              onNew={handleNewThread}
              onSelect={handleSelectThread}
              onTogglePin={handleTogglePinThread}
              onRename={handleRenameThread}
              onDelete={handleDeleteThread}
              onCopyThread={handleCopyThreadById}
              onExportThread={handleExportThreadById}
              onDuplicateThread={handleDuplicateThreadById}
              onClearAll={handleClearAllThreadsAction}
              onToast={onToast}
            />
          )}

          <SplitPane
            mode={splitMode}
            className="flex-1 min-h-0"
            first={
              <div className="h-full flex flex-col min-h-0 bg-window">
                {/* Structured custom fields */}
                {fields.length > 0 && (
                  <div className="shrink-0 px-4 py-3 border-b border-hairline bg-subtle/40 grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {fields.map((field) => {
                      const val = fieldValues[field.id]
                      if (field.type === 'select' && field.options?.length) {
                        return (
                          <div key={field.id} className="space-y-1 min-w-0">
                            <label className="text-caption font-medium text-secondary block truncate">
                              {field.label}
                            </label>
                            <DropdownSelect
                              size="sm"
                              ariaLabel={field.label}
                              value={String(val ?? field.defaultValue ?? field.options[0])}
                              options={field.options.map((opt) => ({ value: opt, label: opt }))}
                              onChange={(next) =>
                                setFieldValues((prev) => ({ ...prev, [field.id]: next }))
                              }
                            />
                          </div>
                        )
                      }
                      if (field.type === 'toggle') {
                        const checked = typeof val === 'boolean' ? val : val === 'true'
                        return (
                          <div
                            key={field.id}
                            className="flex items-center justify-between gap-2 rounded-lg border border-separator/80 bg-window px-3 py-1.5"
                          >
                            <span className="text-caption font-medium text-primary truncate">
                              {field.label}
                            </span>
                            <Switch
                              checked={checked}
                              ariaLabel={field.label}
                              onChange={(next) =>
                                setFieldValues((prev) => ({ ...prev, [field.id]: next }))
                              }
                            />
                          </div>
                        )
                      }
                      if (field.type === 'textarea') {
                        return (
                          <div key={field.id} className="sm:col-span-2 space-y-1">
                            <label className="text-caption font-medium text-secondary block">
                              {field.label}
                            </label>
                            <textarea
                              rows={2}
                              value={String(val ?? '')}
                              placeholder={field.placeholder || `输入${field.label}…`}
                              onChange={(e) =>
                                setFieldValues((prev) => ({ ...prev, [field.id]: e.target.value }))
                              }
                              className="w-full px-2.5 py-1.5 rounded-lg border border-separator bg-window text-caption text-primary placeholder:text-tertiary focus:outline-none focus:border-accent/60 resize-none select-text"
                            />
                          </div>
                        )
                      }
                      return (
                        <div key={field.id} className="space-y-1 min-w-0">
                          <label className="text-caption font-medium text-secondary block truncate">
                            {field.label}
                          </label>
                          <TextField
                            controlSize="sm"
                            value={String(val ?? '')}
                            placeholder={field.placeholder || `输入${field.label}…`}
                            onChange={(e) =>
                              setFieldValues((prev) => ({ ...prev, [field.id]: e.target.value }))
                            }
                          />
                        </div>
                      )
                    })}
                  </div>
                )}

                {/* Input label + quick context tools */}
                <div className="shrink-0 px-4 py-2 border-b border-hairline flex flex-wrap items-center justify-between gap-1.5">
                  <span className="text-caption font-semibold text-secondary">
                    {aiDef?.inputLabel || '输入内容'}
                  </span>
                  <div className="flex flex-wrap items-center gap-1">
                    <Button
                      size="xs"
                      variant="plain"
                      icon={<BookOpen className="w-3.5 h-3.5" strokeWidth={1.75} />}
                      onClick={() => void handleLoadActiveNote()}
                      title="读取当前编辑器打开的笔记内容"
                    >
                      当前笔记
                    </Button>
                    <Button
                      size="xs"
                      variant={attachedNotes.length > 0 ? 'secondary' : 'plain'}
                      icon={<AtSign className="w-3.5 h-3.5" strokeWidth={1.75} />}
                      onClick={(e) => {
                        setNotePickerAnchor(e.currentTarget)
                        setNotePickerOpen((v) => !v)
                      }}
                      title="搜索并引用知识库中的笔记作为参考上下文"
                    >
                      引用笔记{attachedNotes.length > 0 ? ` (${attachedNotes.length})` : ''}
                    </Button>
                    <Button
                      size="xs"
                      variant={useKnowledgeBase ? 'secondary' : 'plain'}
                      icon={<Database className="w-3.5 h-3.5" strokeWidth={1.75} />}
                      onClick={() => setUseKnowledgeBase((v) => !v)}
                      title="开启后将自动检索关联笔记作为背景参考（仅限未加密笔记）"
                    >
                      知识库
                    </Button>
                    <Button
                      size="xs"
                      variant={pendingImages.length > 0 ? 'secondary' : 'plain'}
                      icon={<ImagePlus className="w-3.5 h-3.5" strokeWidth={1.75} />}
                      onClick={() => imageInputRef.current?.click()}
                      title={`添加图片或截图进行多模态识图（支持直接在输入框内 ${pasteShortcut} 粘贴）`}
                    >
                      识图{pendingImages.length > 0 ? ` (${pendingImages.length})` : ''}
                    </Button>
                    <Button
                      size="xs"
                      variant="plain"
                      icon={<ClipboardPaste className="w-3.5 h-3.5" strokeWidth={1.75} />}
                      onClick={() => void handlePaste()}
                    >
                      粘贴
                    </Button>
                    {plugin.sampleInput && (
                      <Button
                        size="xs"
                        variant="plain"
                        icon={<Wand2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                        onClick={() => setInput(plugin.sampleInput || '')}
                      >
                        示例
                      </Button>
                    )}
                    {input && (
                      <Button
                        size="xs"
                        variant="plain"
                        icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                        onClick={() => setInput('')}
                      >
                        清空
                      </Button>
                    )}
                  </div>
                </div>

                {/* Context attachment chips strip */}
                {(attachedNotes.length > 0 || pendingImages.length > 0) && (
                  <div className="shrink-0 px-3.5 pt-2.5 flex flex-wrap items-center gap-1.5">
                    {attachedNotes.map((n) => (
                      <span
                        key={n.id}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-subtle text-caption text-primary max-w-xs"
                      >
                        <FileText className="w-3 h-3 text-accent shrink-0" strokeWidth={1.75} />
                        <span className="truncate">{n.title}</span>
                        <IconButton
                          size="xs"
                          label={`移除《${n.title}》`}
                          onClick={() =>
                            setAttachedNotes((prev) => prev.filter((item) => item.id !== n.id))
                          }
                        >
                          <X className="w-3 h-3" strokeWidth={1.75} />
                        </IconButton>
                      </span>
                    ))}
                    {pendingImages.map((img) => (
                      <span
                        key={img.id}
                        className="inline-flex items-center gap-1.5 pl-1 pr-1.5 py-0.5 rounded-md bg-subtle text-caption text-primary"
                      >
                        <img
                          src={img.previewUrl}
                          alt="识图附件"
                          className="w-5 h-5 rounded-sm object-cover shrink-0"
                        />
                        <span className="text-micro text-secondary tabular-nums">
                          {img.width}×{img.height} · {img.sizeKb}KB
                        </span>
                        <IconButton
                          size="xs"
                          label="移除图片"
                          onClick={() =>
                            setPendingImages((prev) => prev.filter((item) => item.id !== img.id))
                          }
                        >
                          <X className="w-3 h-3" strokeWidth={1.75} />
                        </IconButton>
                      </span>
                    ))}
                  </div>
                )}

                {/* Main textarea */}
                <div className="flex-1 min-h-0 p-3 flex flex-col">
                  <textarea
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onPaste={handleTextareaPaste}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return
                      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !running) {
                        e.preventDefault()
                        void handleRun()
                      }
                    }}
                    placeholder={
                      aiDef?.inputPlaceholder ||
                      `粘贴文本或 ${pasteShortcut} 粘贴截图，按 ${formatShortcut('Mod+Enter')} 运行 AI 扩展…`
                    }
                    className="flex-1 w-full min-h-32 resize-none rounded-xl border border-hairline bg-window px-3.5 py-2.5 text-body text-primary placeholder:text-tertiary leading-relaxed focus:outline-none focus:border-accent/60 select-text mv-thin-scroll"
                  />
                </div>

                {/* Bottom run bar */}
                <div className="shrink-0 px-4 py-2 border-t border-hairline bg-window flex items-center justify-between gap-2">
                  <span className="text-caption text-tertiary tabular-nums">
                    {input.length} 字 · 约 {formatTokenCount(tokenEstimate)} tok
                    {useKnowledgeBase ? ' · 已开启知识库' : ''}
                  </span>
                  <div className="flex items-center gap-2">
                    {running ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<Square className="w-3.5 h-3.5 fill-current" />}
                        onClick={stopStream}
                      >
                        停止生成
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="primary"
                        icon={<Play className="w-3.5 h-3.5" strokeWidth={2} />}
                        disabled={
                          !configured ||
                          (aiDef?.requiresInput !== false &&
                            !input.trim() &&
                            pendingImages.length === 0)
                        }
                        onClick={() => void handleRun()}
                      >
                        <span>运行 AI 扩展</span>
                        <Kbd keys="Mod+Enter" inverted className="ml-0.5" />
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            }
            second={
              <div className="h-full flex flex-col min-h-0 mv-codex-canvas p-3">
                <div className="mv-codex-stage flex-1 min-h-0 flex flex-col rounded-xl overflow-hidden">
                  {/* Codex Stage Output Header */}
                  <div className="shrink-0 h-11 px-3.5 border-b border-hairline bg-window flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="text-caption font-semibold text-primary truncate">
                        {turns.length > 0 ? activeThreadTitle : 'AI 对话结果'}
                      </span>
                      {roundCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-md bg-subtle text-micro text-secondary tabular-nums shrink-0">
                          {roundCount} 轮
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <SegmentedControl<'preview' | 'raw'>
                        size="sm"
                        value={outputView}
                        onChange={setOutputView}
                        options={[
                          { value: 'preview', label: '排版' },
                          { value: 'raw', label: '源码' }
                        ]}
                      />
                      <IconButton
                        size="xs"
                        label="重新运行"
                        disabled={turns.length === 0 || running}
                        onClick={() => void handleRun({ rerun: true })}
                      >
                        <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </IconButton>
                      <Button
                        size="xs"
                        variant="secondary"
                        disabled={!latestAssistantOutput.trim()}
                        icon={
                          copiedId === 'latest' ? (
                            <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
                          ) : (
                            <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                          )
                        }
                        onClick={() => void handleCopyText(latestAssistantOutput, 'latest')}
                      >
                        {copiedId === 'latest' ? '已复制' : '复制'}
                      </Button>
                      <IconButton
                        size="xs"
                        label="导出 Markdown (.md)"
                        disabled={turns.length === 0}
                        onClick={() => {
                          const md = formatPluginConversationMarkdown(
                            plugin.name,
                            activeThreadTitle,
                            turns
                          )
                          const safeName = (plugin.name || 'ai-plugin').replace(/[^\w\u4e00-\u9fa5-]+/g, '-')
                          downloadMarkdownFile(`${safeName}.md`, md)
                          onToast?.('已导出对话 Markdown 文档', 'success')
                        }}
                      >
                        <FileDown className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </IconButton>
                      {hasActiveNote && onInsertToNote && (
                        <Button
                          size="xs"
                          variant="secondary"
                          disabled={!latestAssistantOutput.trim()}
                          icon={<FileText className="w-3.5 h-3.5" strokeWidth={1.75} />}
                          onClick={() => {
                            void onInsertToNote(latestAssistantOutput)
                            onToast?.('已插入到当前笔记', 'success')
                          }}
                        >
                          插入笔记
                        </Button>
                      )}
                      {canCreateNote && onCreateNoteWithText && (
                        <IconButton
                          size="xs"
                          label="另存为新笔记"
                          disabled={turns.length === 0 && !latestAssistantOutput.trim()}
                          onClick={() => {
                            const contentToSave =
                              roundCount > 1
                                ? formatPluginConversationMarkdown(
                                    plugin.name,
                                    activeThreadTitle,
                                    turns
                                  )
                                : latestAssistantOutput
                            void onCreateNoteWithText(
                              `${plugin.name} · ${activeThreadTitle}`,
                              contentToSave
                            )
                            onToast?.('已另存为新笔记', 'success')
                          }}
                        >
                          <FilePlus2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                        </IconButton>
                      )}
                    </div>
                  </div>

                  {/* Multi-Turn Conversation Timeline */}
                  <div
                    ref={outputScrollRef}
                    onScroll={handleOutputScroll}
                    className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll mv-ai-scroll-pane p-4 select-text"
                  >
                    <div ref={outputContentRef} className="max-w-3xl mx-auto space-y-5 min-h-full">
                    {errorMsg && (
                      <div className="rounded-xl border border-danger/30 bg-danger-soft/40 px-3.5 py-2.5 text-caption text-danger">
                        {errorMsg}
                      </div>
                    )}

                    {turns.length === 0 && !running && !errorMsg ? (
                      <div className="h-full min-h-52 flex flex-col items-center justify-center text-center gap-2.5 text-tertiary px-6">
                        <div className="w-10 h-10 rounded-xl bg-subtle/80 flex items-center justify-center">
                          <PluginIcon icon={plugin.icon} className="w-5 h-5 text-accent" />
                        </div>
                        <div className="text-body font-semibold text-primary">
                          {plugin.name}
                        </div>
                        <p className="text-caption text-tertiary max-w-sm leading-relaxed">
                          {configured
                            ? '支持读取当前笔记、@ 引用多篇笔记与识图分析；运行后可多轮追问并保留在左侧对话列表。'
                            : '请先前往主窗口「设置 → AI 模型」连接任意云端或本机模型。'}
                        </p>
                        {configured && plugin.sampleInput && (
                          <Button
                            size="xs"
                            variant="secondary"
                            icon={<Wand2 className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />}
                            onClick={() => {
                              setInput(plugin.sampleInput || '')
                            }}
                          >
                            填入示例内容试跑
                          </Button>
                        )}
                      </div>
                    ) : outputView === 'raw' ? (
                      <pre className="text-caption font-mono text-primary whitespace-pre-wrap break-words leading-relaxed">
                        {latestAssistantOutput}
                      </pre>
                    ) : (
                      <>
                        {turns.map((turn, idx) => {
                          if (turn.role === 'user') {
                            const isLong = turn.content.length > USER_PREVIEW_LIMIT
                            const isExpanded = Boolean(expandedUserTurnIds[turn.id])
                            const shownText =
                              isLong && !isExpanded
                                ? `${turn.content.slice(0, USER_PREVIEW_LIMIT)}…`
                                : turn.content
                            return (
                              <div
                                key={turn.id}
                                onContextMenu={(e) => {
                                  e.preventDefault()
                                  e.stopPropagation()
                                  setTurnCtxMenu({
                                    turn,
                                    isLastAssistant: false,
                                    selectedText: window.getSelection()?.toString().trim() ?? '',
                                    point: { x: e.clientX, y: e.clientY }
                                  })
                                }}
                                className="flex justify-end"
                              >
                                <div className="max-w-lg rounded-xl rounded-br-sm border border-hairline bg-subtle/80 shadow-xs px-3.5 py-2 text-footnote text-primary leading-relaxed space-y-1.5">
                                  {(turn.noteTitles?.length || turn.imageCount) && (
                                    <div className="flex flex-wrap items-center gap-1 text-micro text-secondary">
                                      {turn.noteTitles?.map((nt) => (
                                        <span
                                          key={nt}
                                          className="inline-flex items-center gap-1 px-1.5 py-px rounded-sm bg-window text-secondary"
                                        >
                                          <FileText className="w-2.5 h-2.5" strokeWidth={1.75} />
                                          <span>《{nt}》</span>
                                        </span>
                                      ))}
                                      {turn.imageCount && turn.imageCount > 0 && (
                                        <span className="inline-flex items-center gap-1 px-1.5 py-px rounded-sm bg-window text-secondary">
                                          <ImagePlus className="w-2.5 h-2.5" strokeWidth={1.75} />
                                          <span>{turn.imageCount} 张图</span>
                                        </span>
                                      )}
                                    </div>
                                  )}
                                  <div className="whitespace-pre-wrap break-words">{shownText}</div>
                                  {isLong && (
                                    <Button
                                      size="xs"
                                      variant="plain"
                                      onClick={() =>
                                        setExpandedUserTurnIds((prev) => ({
                                          ...prev,
                                          [turn.id]: !isExpanded
                                        }))
                                      }
                                    >
                                      {isExpanded ? '收起原文' : `展开全文 (${turn.content.length} 字)`}
                                    </Button>
                                  )}
                                </div>
                              </div>
                            )
                          }

                          const isLastAssistant =
                            idx === turns.length - 1 ||
                            turns.slice(idx + 1).every((t) => t.role !== 'assistant')

                          return (
                            <div
                              key={turn.id}
                              onContextMenu={(e) => {
                                e.preventDefault()
                                e.stopPropagation()
                                setTurnCtxMenu({
                                  turn,
                                  isLastAssistant,
                                  selectedText: window.getSelection()?.toString().trim() ?? '',
                                  point: { x: e.clientX, y: e.clientY }
                                })
                              }}
                              className="group space-y-2"
                            >
                              <AiMarkdownRenderer
                                text={turn.content}
                                reasoning={turn.reasoning}
                                thinkingMs={turn.thinkingMs}
                                streaming={false}
                                canInsert={canModifyNote}
                                onInsertCode={handleInsertMarkdownCode}
                                onCopySuccess={handleRunnerCopyToast}
                              />
                              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-micro text-tertiary">
                                <div className="flex items-center gap-2 min-w-0">
                                  {turn.model && (
                                    <span className="px-1.5 py-px rounded-sm bg-subtle/70 text-secondary truncate">
                                      {turn.model}
                                    </span>
                                  )}
                                </div>
                                <div
                                  className={`flex items-center gap-1 transition-opacity ${
                                    isLastAssistant
                                      ? 'opacity-100'
                                      : 'opacity-60 group-hover:opacity-100 focus-within:opacity-100'
                                  }`}
                                >
                                  <Button
                                    size="xs"
                                    variant="plain"
                                    icon={
                                      copiedId === turn.id ? (
                                        <Check className="w-3 h-3 text-success" strokeWidth={2} />
                                      ) : (
                                        <Copy className="w-3 h-3" strokeWidth={1.75} />
                                      )
                                    }
                                    onClick={() => void handleCopyText(turn.content, turn.id)}
                                  >
                                    {copiedId === turn.id ? '已复制' : '复制'}
                                  </Button>
                                  {hasActiveNote && onInsertToNote && (
                                    <Button
                                      size="xs"
                                      variant="plain"
                                      icon={<FileText className="w-3 h-3" strokeWidth={1.75} />}
                                      onClick={() => {
                                        void onInsertToNote(turn.content)
                                        onToast?.('已插入该回复到当前笔记', 'success')
                                      }}
                                    >
                                      插入笔记
                                    </Button>
                                  )}
                                  {isLastAssistant && !running && (
                                    <Button
                                      size="xs"
                                      variant="plain"
                                      icon={<RefreshCw className="w-3 h-3" strokeWidth={1.75} />}
                                      onClick={() => void handleRun({ rerun: true })}
                                    >
                                      重写此轮
                                    </Button>
                                  )}
                                </div>
                              </div>
                            </div>
                          )
                        })}

                        {running && (
                          <div className="space-y-2">
                            {!streamingOutput && !streamingReasoning ? (
                              <div className="inline-flex items-center gap-2 text-caption text-secondary">
                                <span
                                  aria-hidden="true"
                                  className="w-1.5 h-1.5 rounded-full bg-accent mv-pulse-dot shrink-0"
                                />
                                <span>正在生成回复…</span>
                              </div>
                            ) : (
                              <AiMarkdownRenderer
                                text={streamingOutput}
                                reasoning={streamingReasoning}
                                thinkingMs={streamingThinkingMs || undefined}
                                streaming
                                canInsert={canModifyNote}
                                onInsertCode={handleInsertMarkdownCode}
                                onCopySuccess={handleRunnerCopyToast}
                              />
                            )}
                          </div>
                        )}
                        {quickFollowUps.length > 0 && !running && turns.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            {quickFollowUps.map((q) => (
                              <button
                                key={q}
                                type="button"
                                data-composite-row
                                onClick={() => void handleRun({ followUpText: q })}
                                className="mv-codex-starter inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-caption text-secondary hover:text-primary"
                              >
                                <span>+ {q}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                    </div>
                  </div>

                  {/* Floating Codex Follow-Up Composer */}
                  {(turns.length > 0 || aiDef?.requiresInput === false) ? (
                    <div className="relative shrink-0 mv-codex-dock px-3.5 pb-3 pt-1.5 space-y-2">
                      <AiScrollToBottomPill
                        visible={showScrollBottom}
                        streaming={running}
                        onClick={handleScrollOutputToBottom}
                        className="absolute -top-9 inset-x-0 z-10"
                      />

                      <div className="mv-codex-composer rounded-xl px-3 pt-2.5 pb-2 flex flex-col gap-1.5">
                        <textarea
                          rows={2}
                          value={followUpInput}
                          disabled={running}
                          onChange={(e) => setFollowUpInput(e.target.value)}
                          onPaste={handleTextareaPaste}
                          onKeyDown={(e) => {
                            if (e.nativeEvent.isComposing || e.keyCode === 229) return
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault()
                              if (followUpInput.trim() && !running) {
                                void handleRun({ followUpText: followUpInput })
                              }
                            }
                          }}
                          placeholder="继续追问微调结果（Enter 发送，Shift+Enter 换行，支持粘贴截图）…"
                          className="w-full resize-none bg-transparent text-footnote text-primary placeholder:text-tertiary focus:outline-none leading-relaxed select-text"
                        />
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1 min-w-0">
                            <IconButton
                              size="xs"
                              label="添加识图图片"
                              onClick={() => imageInputRef.current?.click()}
                            >
                              <ImagePlus className="w-3.5 h-3.5" strokeWidth={1.75} />
                            </IconButton>
                            <IconButton
                              size="xs"
                              label="引用笔记"
                              onClick={(e) => {
                                setNotePickerAnchor(e.currentTarget)
                                setNotePickerOpen((v) => !v)
                              }}
                            >
                              <AtSign className="w-3.5 h-3.5" strokeWidth={1.75} />
                            </IconButton>
                            <span className="text-micro text-tertiary truncate">
                              Enter 追问 · 支持切模型/推理继续讨论
                            </span>
                          </div>
                          {running ? (
                            <Button
                              size="xs"
                              variant="secondary"
                              aria-label="停止生成"
                              title="停止生成"
                              className="mv-codex-stop-btn"
                              onClick={stopStream}
                            >
                              <Square className="w-2.5 h-2.5 fill-current rounded-xs" strokeWidth={2} />
                            </Button>
                          ) : (
                            <Button
                              size="xs"
                              variant="primary"
                              aria-label="发送追问"
                              disabled={!followUpInput.trim()}
                              className="mv-codex-send-btn"
                              onClick={() => void handleRun({ followUpText: followUpInput })}
                            >
                              <ArrowUp className="w-3.5 h-3.5" strokeWidth={2} />
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  ) : showScrollBottom ? (
                    <div className="relative shrink-0 h-0">
                      <AiScrollToBottomPill
                        visible={showScrollBottom}
                        streaming={running}
                        onClick={handleScrollOutputToBottom}
                        className="absolute -top-10 inset-x-0 z-10"
                      />
                    </div>
                  ) : null}
                </div>
              </div>
            }
          />
        </div>

        {/* @ 引用笔记 Popover */}
        <Popover
          open={notePickerOpen}
          anchorEl={notePickerAnchor}
          align="left"
          widthClass="w-80"
          label="选择要引用的笔记"
          onClose={() => setNotePickerOpen(false)}
        >
          <div className="p-2.5 space-y-2">
            <SearchField
              value={noteQuery}
              onValueChange={setNoteQuery}
              placeholder="搜索笔记标题或内容…"
              aria-label="搜索要引用的笔记"
              className="h-7 text-caption"
            />
            <div className="max-h-60 overflow-y-auto mv-thin-scroll space-y-1">
              {loadingNotes ? (
                <div className="py-4 text-center text-caption text-tertiary">正在查找笔记…</div>
              ) : noteResults.length === 0 ? (
                <div className="py-4 text-center text-caption text-tertiary">
                  {noteQuery.trim() ? '没有匹配的未加密笔记' : '暂无可用笔记'}
                </div>
              ) : (
                noteResults.map((n) => {
                  const alreadyAdded = attachedNotes.some((a) => a.id === n.id)
                  return (
                    <button
                      key={n.id}
                      type="button"
                      data-composite-row
                      onClick={() => void handleAttachNoteSummary(n)}
                      className="w-full rounded-lg px-2.5 py-1.5 text-left hover:bg-subtle/70 transition-colors flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-caption font-medium text-primary truncate">
                          {n.title || '无标题笔记'}
                        </div>
                        {n.summary && (
                          <div className="text-micro text-tertiary truncate">{n.summary}</div>
                        )}
                      </div>
                      {alreadyAdded && (
                        <Check className="w-3.5 h-3.5 text-success shrink-0" strokeWidth={2} />
                      )}
                    </button>
                  )
                })
              )}
            </div>
          </div>
        </Popover>

        {/* Turn / Message Right-Click Context Menu */}
        <PortalMenu
          open={Boolean(turnCtxMenu)}
          point={turnCtxMenu?.point}
          dialogLabel="消息操作菜单"
          onClose={() => setTurnCtxMenu(null)}
        >
          {turnCtxMenu && (
            <>
              {turnCtxMenu.selectedText && (
                <MenuItem
                  icon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label="复制选中文本"
                  onSelect={() => void handleCopyText(turnCtxMenu.selectedText, 'selection')}
                />
              )}
              <MenuItem
                icon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="复制整条内容"
                onSelect={() => void handleCopyText(turnCtxMenu.turn.content, turnCtxMenu.turn.id)}
              />
              {turnCtxMenu.turn.role === 'assistant' && hasActiveNote && onInsertToNote && (
                <MenuItem
                  icon={<FileText className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label="插入当前笔记"
                  onSelect={() => {
                    void onInsertToNote(turnCtxMenu.turn.content)
                    onToast?.('已插入到当前笔记', 'success')
                  }}
                />
              )}
              {canCreateNote && onCreateNoteWithText && (
                <MenuItem
                  icon={<FilePlus2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label="另存为新笔记"
                  onSelect={() => {
                    void onCreateNoteWithText(`${plugin.name} · 摘录`, turnCtxMenu.turn.content)
                    onToast?.('已另存为新笔记', 'success')
                  }}
                />
              )}
              {turnCtxMenu.isLastAssistant && !running && (
                <MenuItem
                  icon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label="重写此轮回复"
                  onSelect={() => void handleRun({ rerun: true })}
                />
              )}
              {turnCtxMenu.turn.role === 'user' && !running && (
                <MenuItem
                  icon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label="再次发送此提问"
                  onSelect={() => void handleRun({ followUpText: turnCtxMenu.turn.content })}
                />
              )}
              <MenuSeparator />
              <MenuItem
                danger
                icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="删除此条消息"
                disabled={running}
                onSelect={() => handleDeleteTurnById(turnCtxMenu.turn.id)}
              />
            </>
          )}
        </PortalMenu>
      </div>
    </PluginSheet>
  )
}
