import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { copyTextToClipboard } from '../../utils/clipboardWrite'

const IS_MAC = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent)
const PASTE_LABEL = IS_MAC ? '⌘V' : 'Ctrl+V'
import {
  ArrowLeft,
  Camera,
  CheckSquare,
  Clipboard,
  Crop,
  Download,
  Eye,
  FileUp,
  ListChecks,
  RotateCcw,
  RotateCw,
  ScanText,
  Sparkles,
  Trash2,
  Undo2
} from 'lucide-react'
import type { OcrRegion } from '@shared/workbenchTypes'
import { Button, Checkbox, hasOpenPortalMenu, IconButton, isPageGuideTourOpen, SegmentedControl, Select, Switch } from '../../ui'
import { isConfirmDialogOpen, isHotkeyRecordingActive } from '../../hooks/useHotkeys'
import { registerMemoryCache } from '../../utils/cacheRegistry'
import { cropImageDataUrl, imageFileToPng, rotateImageDataUrl } from './imageUtils'
import { SplitPane } from './SplitPane'
import {
  downloadLocalFile,
  formatWorkbenchError,
  PaneHeader,
  TextResultActions,
  WorkbenchErrorBanner,
  WorkbenchLayout,
  workbenchFlushEditorClass,
  type WorkbenchToolProps
} from './WorkbenchLayout'

const MAX_OCR_HISTORY_ITEMS = 4
const MAX_OCR_HISTORY_TOTAL_CHARS = 12_000_000
const OCR_THUMB_MAX_EDGE = 180

interface OcrHistoryItem {
  id: string
  thumbnail: string
  image: string | null
  originalImage: string | null
  imageCacheKey?: string
  originalImageCacheKey?: string
  sameAsOriginal: boolean
  retentionChars: number
  text: string
  table: string
  regions: OcrRegion[]
  elapsedMs: number
  createdAt: number
}

function estimateOcrHistoryInMemoryChars(item: OcrHistoryItem): number {
  const imgLen = item.image ? item.image.length : 0
  const origExtra =
    item.originalImage && item.originalImage !== item.image ? item.originalImage.length : 0
  const thumbExtra = item.thumbnail && item.thumbnail !== item.image ? item.thumbnail.length : 0
  return imgLen + origExtra + thumbExtra + item.text.length + item.table.length
}

function estimateOcrHistoryRetentionChars(item: OcrHistoryItem): number {
  return Math.max(item.retentionChars, estimateOcrHistoryInMemoryChars(item))
}

function trimOcrHistory(items: readonly OcrHistoryItem[]): {
  kept: OcrHistoryItem[]
  dropped: OcrHistoryItem[]
} {
  const kept: OcrHistoryItem[] = []
  const dropped: OcrHistoryItem[] = []
  let totalChars = 0
  for (const item of items) {
    if (kept.length >= MAX_OCR_HISTORY_ITEMS) {
      dropped.push(item)
      continue
    }
    const itemChars = estimateOcrHistoryRetentionChars(item)
    if (kept.length > 0 && totalChars + itemChars > MAX_OCR_HISTORY_TOTAL_CHARS) {
      dropped.push(item)
      continue
    }
    totalChars += itemChars
    kept.push(item)
  }
  return { kept, dropped }
}

async function buildOcrThumbnailDataUrl(dataUrl: string): Promise<string> {
  if (!dataUrl || typeof Image === 'undefined' || typeof document === 'undefined') {
    return dataUrl
  }
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width
        const h = img.naturalHeight || img.height
        if (w <= 0 || h <= 0) {
          resolve(dataUrl)
          return
        }
        const scale = Math.min(1, OCR_THUMB_MAX_EDGE / Math.max(w, h))
        const tw = Math.max(1, Math.round(w * scale))
        const th = Math.max(1, Math.round(h * scale))
        const canvas = document.createElement('canvas')
        canvas.width = tw
        canvas.height = th
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          resolve(dataUrl)
          return
        }
        ctx.drawImage(img, 0, 0, tw, th)
        const jpg = canvas.toDataURL('image/jpeg', 0.8)
        resolve(jpg && jpg.length < dataUrl.length ? jpg : dataUrl)
      } catch {
        resolve(dataUrl)
      }
    }
    img.onerror = () => resolve(dataUrl)
    img.src = dataUrl
  })
}

function tsvToMatrix(tsv: string): string[][] {
  if (!tsv.trim()) return []
  const rows = tsv.split(/\r?\n/).filter((l) => l.length > 0).map((l) => l.split('\t'))
  const cols = Math.max(1, ...rows.map((r) => r.length))
  return rows.map((r) => Array.from({ length: cols }, (_, i) => r[i] ?? ''))
}

function matrixToMarkdownTable(matrix: string[][]): string {
  if (!matrix.length) return ''
  const esc = (s: string) => s.replace(/\|/g, '\\|').trim()
  const header = matrix[0]
  const body = matrix.slice(1)
  return [
    `| ${header.map(esc).join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...body.map((r) => `| ${r.map(esc).join(' | ')} |`)
  ].join('\n')
}

function matrixToCsv(matrix: string[][]): string {
  const quote = (s: string) => (/[,"\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s)
  return matrix.map((r) => r.map(quote).join(',')).join('\n')
}

function smartJoinLines(raw: string): string {
  return raw
    .split(/\r?\n\s*\r?\n/)
    .map((para) =>
      para
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .reduce((acc, line) => {
          if (!acc) return line
          const endsCjk = /[\u3400-\u9fff，。！？；：、）\]】]$/.test(acc)
          const startsCjk = /^[\u3400-\u9fff（\[【]/.test(line)
          return endsCjk || startsCjk ? acc + line : `${acc} ${line}`
        }, '')
    )
    .join('\n\n')
}

export default function OcrTool(tool: WorkbenchToolProps) {
  const [originalImage, setOriginalImage] = useState('')
  const [image, setImage] = useState('')
  const [language, setLanguage] = useState<'auto' | 'zh' | 'en'>('auto')
  const [autoRecognize, setAutoRecognize] = useState(true)
  const [rawText, setRawText] = useState('')
  const [text, setText] = useState('')
  const [table, setTable] = useState('')
  const [regions, setRegions] = useState<OcrRegion[]>([])
  const [showOverlay, setShowOverlay] = useState(true)
  const [mode, setMode] = useState<'text' | 'paragraphs' | 'markdown' | 'table'>('text')
  const [paragraphs, setParagraphs] = useState<Array<{ id: string; text: string; regionIndex?: number }>>([])
  const [selectedParagraphIds, setSelectedParagraphIds] = useState<Set<string>>(() => new Set())
  const [sourceImageName, setSourceImageName] = useState('')
  const [handoffSourcePluginId, setHandoffSourcePluginId] = useState<string | null>(null)
  const lastHandledHandoffIdRef = useRef<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [reading, setReading] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [elapsedMs, setElapsedMs] = useState(0)
  const [error, setError] = useState('')
  const [history, setHistory] = useState<OcrHistoryItem[]>([])
  const [activeHistoryId, setActiveHistoryId] = useState<string | null>(null)

  // Interactive crop state (normalized 0..1)
  const [cropMode, setCropMode] = useState(false)
  const [cropRect, setCropRect] = useState<{ x: number; y: number; width: number; height: number } | null>(null)
  const cropStartRef = useRef<{ x: number; y: number } | null>(null)
  const imgBoxRef = useRef<HTMLDivElement | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const sequence = useRef(0)
  const running = useRef(false)
  const mountedRef = useRef(true)
  const sessionKeysRef = useRef<Set<string>>(new Set())
  const cacheKeySeqRef = useRef(0)
  const autoRecognizeRef = useRef(autoRecognize)
  autoRecognizeRef.current = autoRecognize
  const languageRef = useRef(language)
  languageRef.current = language
  const historyRef = useRef(history)
  historyRef.current = history
  const activeImageRef = useRef(image)
  activeImageRef.current = image
  const activeHistoryIdRef = useRef(activeHistoryId)
  activeHistoryIdRef.current = activeHistoryId

  const ensureReadableBacking = useCallback(
    async (existingKey: string | undefined, dataUrl: string | null): Promise<string | null> => {
      if (existingKey && window.api.ocrSessionCacheVerify) {
        try {
          if (await window.api.ocrSessionCacheVerify(existingKey)) {
            return existingKey
          }
        } catch {
          // fall through to re-store
        }
      }
      if (!dataUrl || !window.api.ocrSessionCachePut) {
        return null
      }
      const key = existingKey || `ocr-${Date.now().toString(36)}-${++cacheKeySeqRef.current}`
      try {
        const res = await window.api.ocrSessionCachePut(key, dataUrl)
        if (res?.ok) {
          sessionKeysRef.current.add(key)
          return key
        }
      } catch {
        // keep inline dataUrl on backing failure
      }
      return null
    },
    []
  )

  const evictColdHistoryImages = useCallback(
    async (trimMode: 'gentle' | 'deep') => {
      const snapshot = historyRef.current
      if (snapshot.length === 0) return
      const activeId = activeHistoryIdRef.current
      const activeImg = activeImageRef.current
      const updates = new Map<
        string,
        {
          evictImage: boolean
          imageCacheKey?: string
          evictOriginal: boolean
          originalImageCacheKey?: string
        }
      >()

      for (let i = 0; i < snapshot.length; i++) {
        const item = snapshot[i]
        const isActive =
          (activeId !== null && item.id === activeId) ||
          (activeImg !== '' && item.image === activeImg)
        if (isActive) continue
        // On gentle trim keep the immediately previous item warm in memory if small count;
        // on deep trim offload all inactive items that have a confirmed readable backing file.
        if (trimMode === 'gentle' && i === 0) continue
        if (!item.image && !item.originalImage) continue

        const verifiedImgKey = item.image
          ? await ensureReadableBacking(item.imageCacheKey, item.image)
          : item.imageCacheKey ?? null
        let verifiedOrigKey: string | null = null
        if (item.sameAsOriginal) {
          verifiedOrigKey = verifiedImgKey
        } else if (item.originalImage) {
          verifiedOrigKey = await ensureReadableBacking(
            item.originalImageCacheKey,
            item.originalImage
          )
        } else {
          verifiedOrigKey = item.originalImageCacheKey ?? null
        }

        const canEvictImage = Boolean(item.image && verifiedImgKey)
        const canEvictOrig = Boolean(
          item.originalImage && (item.sameAsOriginal ? verifiedImgKey : verifiedOrigKey)
        )
        if (canEvictImage || canEvictOrig) {
          updates.set(item.id, {
            evictImage: canEvictImage,
            imageCacheKey: verifiedImgKey ?? item.imageCacheKey,
            evictOriginal: canEvictOrig,
            originalImageCacheKey: verifiedOrigKey ?? item.originalImageCacheKey
          })
        }
      }

      if (!mountedRef.current || updates.size === 0) return
      setHistory((prev) =>
        prev.map((item) => {
          const patch = updates.get(item.id)
          if (!patch) return item
          return {
            ...item,
            image: patch.evictImage ? null : item.image,
            imageCacheKey: patch.imageCacheKey,
            originalImage: patch.evictOriginal ? null : item.originalImage,
            originalImageCacheKey: patch.originalImageCacheKey
          }
        })
      )
    },
    [ensureReadableBacking]
  )

  useEffect(() => {
    mountedRef.current = true
    const unregister = registerMemoryCache({
      id: 'workbench-ocr-history',
      label: 'OCR 识别历史图片',
      getStats: () => {
        const items = historyRef.current
        const approxBytes = items.reduce((sum, item) => sum + estimateOcrHistoryInMemoryChars(item), 0)
        return { entries: items.length, approxBytes }
      },
      trim: (trimMode) => {
        // Never drop history entries or text/table/regions; only evict reloadable full images
        // after confirming an independent readable backing source exists.
        void evictColdHistoryImages(trimMode)
      }
    })
    return () => {
      mountedRef.current = false
      unregister()
      sequence.current++
      if (running.current) {
        void window.api.cancelWorkbenchJob().catch(() => undefined)
      }
      if (sessionKeysRef.current.size > 0) {
        const keys = Array.from(sessionKeysRef.current)
        sessionKeysRef.current.clear()
        void window.api.ocrSessionCacheDelete?.(keys).catch(() => undefined)
      }
    }
  }, [evictColdHistoryImages])

  const runRecognize = useCallback(
    async (targetImg: string, targetOrigImg: string, lang: 'auto' | 'zh' | 'en') => {
      if (!targetImg) {
        return
      }
      const request = ++sequence.current
      if (running.current) {
        running.current = false
        await window.api.cancelWorkbenchJob().catch(() => undefined)
        if (sequence.current !== request) {
          return
        }
      }
      setError('')
      setBusy(true)
      running.current = true
      const started = performance.now()
      try {
        const res = await window.api.workbenchOcr(targetImg, lang)
        if (sequence.current !== request) {
          return
        }
        const ms = Math.round(performance.now() - started)
        setElapsedMs(ms)
        setRawText(res.text)
        setText(res.text)
        setTable(res.table)
        const nextRegions = res.regions ?? []
        setRegions(nextRegions)
        const nextParas =
          nextRegions.length > 0
            ? nextRegions
                .map((reg, idx) => ({ id: `p-${idx}`, text: reg.text.trim(), regionIndex: idx }))
                .filter((p) => p.text.length > 0)
            : res.text
                .split(/\r?\n/)
                .map((line, idx) => ({ id: `l-${idx}`, text: line.trim() }))
                .filter((p) => p.text.length > 0)
        setParagraphs(nextParas)
        setSelectedParagraphIds(new Set())
        if (!res.text) {
          setError('未检测到文字，可尝试旋转或框选裁剪目标区域后重试')
        } else {
          const itemId = `ocr-${Date.now()}-${++cacheKeySeqRef.current}`
          const sameAsOriginal = !targetOrigImg || targetOrigImg === targetImg
          const [thumbnail, imgKey, origKey] = await Promise.all([
            buildOcrThumbnailDataUrl(targetImg),
            ensureReadableBacking(undefined, targetImg),
            sameAsOriginal ? Promise.resolve<string | null>(null) : ensureReadableBacking(undefined, targetOrigImg)
          ])
          if (sequence.current !== request) {
            const orphanKeys = [imgKey, origKey].filter((k): k is string => Boolean(k))
            if (orphanKeys.length > 0) {
              void window.api.ocrSessionCacheDelete?.(orphanKeys).catch(() => undefined)
            }
            return
          }
          const origExtra = sameAsOriginal ? 0 : targetOrigImg.length
          const item: OcrHistoryItem = {
            id: itemId,
            thumbnail,
            image: targetImg,
            originalImage: targetOrigImg || targetImg,
            imageCacheKey: imgKey ?? undefined,
            originalImageCacheKey: sameAsOriginal ? (imgKey ?? undefined) : (origKey ?? undefined),
            sameAsOriginal,
            retentionChars: targetImg.length + origExtra + res.text.length + res.table.length,
            text: res.text,
            table: res.table,
            regions: res.regions ?? [],
            elapsedMs: ms,
            createdAt: Date.now()
          }
          setActiveHistoryId(itemId)
          setHistory((prev) => {
            const deduped = prev.filter((h) => h.image !== targetImg)
            const { kept, dropped } = trimOcrHistory([item, ...deduped])
            const stillReferenced = new Set<string>()
            for (const k of kept) {
              if (k.imageCacheKey) stillReferenced.add(k.imageCacheKey)
              if (k.originalImageCacheKey) stillReferenced.add(k.originalImageCacheKey)
            }
            const toDelete: string[] = []
            for (const d of dropped) {
              if (d.imageCacheKey && !stillReferenced.has(d.imageCacheKey)) {
                toDelete.push(d.imageCacheKey)
                sessionKeysRef.current.delete(d.imageCacheKey)
              }
              if (d.originalImageCacheKey && !stillReferenced.has(d.originalImageCacheKey)) {
                toDelete.push(d.originalImageCacheKey)
                sessionKeysRef.current.delete(d.originalImageCacheKey)
              }
            }
            if (toDelete.length > 0) {
              void window.api.ocrSessionCacheDelete?.(toDelete).catch(() => undefined)
            }
            return kept
          })
        }
      } catch (err) {
        if (sequence.current === request) {
          setError(formatWorkbenchError(err, 'OCR 识别失败'))
        }
      } finally {
        if (sequence.current === request) {
          setBusy(false)
          running.current = false
        }
      }
    },
    [ensureReadableBacking]
  )

  const restoreHistoryItem = useCallback(async (item: OcrHistoryItem) => {
    const request = ++sequence.current
    setActiveHistoryId(item.id)
    setRawText(item.text)
    setText(item.text)
    setTable(item.table)
    setRegions(item.regions)
    const nextParas =
      item.regions.length > 0
        ? item.regions
            .map((reg, idx) => ({ id: `p-${idx}`, text: reg.text.trim(), regionIndex: idx }))
            .filter((p) => p.text.length > 0)
        : item.text
            .split(/\r?\n/)
            .map((line, idx) => ({ id: `l-${idx}`, text: line.trim() }))
            .filter((p) => p.text.length > 0)
    setParagraphs(nextParas)
    setSelectedParagraphIds(new Set())
    setElapsedMs(item.elapsedMs)
    setCropMode(false)
    setCropRect(null)
    setError('')

    let resolvedImage = item.image
    if (!resolvedImage && item.imageCacheKey && window.api.ocrSessionCacheGet) {
      resolvedImage = await window.api.ocrSessionCacheGet(item.imageCacheKey).catch(() => null)
    }
    if (sequence.current !== request || !mountedRef.current) return

    let resolvedOriginal = item.sameAsOriginal ? resolvedImage : item.originalImage
    if (!item.sameAsOriginal && !resolvedOriginal && item.originalImageCacheKey && window.api.ocrSessionCacheGet) {
      resolvedOriginal = await window.api.ocrSessionCacheGet(item.originalImageCacheKey).catch(() => null)
    }
    if (sequence.current !== request || !mountedRef.current) return

    const finalImage = resolvedImage || item.thumbnail
    const finalOriginal = resolvedOriginal || finalImage
    setImage(finalImage)
    setOriginalImage(finalOriginal)
    if (resolvedImage && (!item.image || (!item.sameAsOriginal && !item.originalImage && resolvedOriginal))) {
      setHistory((prev) =>
        prev.map((h) =>
          h.id === item.id
            ? { ...h, image: resolvedImage, originalImage: resolvedOriginal ?? resolvedImage }
            : h
        )
      )
    }
  }, [])

  const replaceImage = useCallback(
    async (read: () => Promise<string>, isTransform = false) => {
      if (running.current) {
        void window.api.cancelWorkbenchJob?.().catch(() => undefined)
        running.current = false
        setBusy(false)
      }
      const request = ++sequence.current
      setReading(true)
      setError('')
      setCropMode(false)
      setCropRect(null)
      try {
        const next = await read()
        if (sequence.current !== request) return
        const orig = isTransform ? originalImage || next : next
        if (!isTransform) setOriginalImage(next)
        setImage(next)
        setRegions([])
        setReading(false)
        if (autoRecognizeRef.current) {
          void runRecognize(next, orig, languageRef.current)
        }
      } catch (err) {
        if (sequence.current === request) {
          setError(formatWorkbenchError(err, '读取图片失败'))
          setReading(false)
        }
      }
    },
    [originalImage, runRecognize]
  )

  useEffect(() => {
    const incoming = tool.handoff
    if (!incoming || (incoming.kind !== 'ocr-image-file' && incoming.kind !== 'ocr-image-data')) return
    if (incoming.id === lastHandledHandoffIdRef.current) return
    lastHandledHandoffIdRef.current = incoming.id
    tool.onConsumeHandoff?.(incoming.id)
    setHandoffSourcePluginId(incoming.sourcePluginId)
    if (incoming.kind === 'ocr-image-data') {
      setSourceImageName('剪贴板图片')
      void replaceImage(async () => incoming.dataUrl)
      return
    }
    setSourceImageName(incoming.file.name)
    void replaceImage(async () => {
      const loaded = await window.api.readWorkbenchOcrImageFile(incoming.file.path)
      setSourceImageName(loaded.name || incoming.file.name)
      return loaded.dataUrl
    })
  }, [replaceImage, tool])

  useEffect(() => {
    const onWindowPaste = (event: ClipboardEvent) => {
      if (reading) return
      const imageFile = Array.from(event.clipboardData?.items ?? [])
        .find((item) => item.type.startsWith('image/'))
        ?.getAsFile()
      if (!imageFile) return
      event.preventDefault()
      void replaceImage(() => imageFileToPng(imageFile))
    }
    window.addEventListener('paste', onWindowPaste)
    return () => window.removeEventListener('paste', onWindowPaste)
  }, [reading, replaceImage])

  const pasteClipboardImage = () =>
    void replaceImage(async () => {
      const next = await window.api.readWorkbenchClipboard(true)
      if (next?.kind !== 'image') throw new Error('剪贴板中暂无图片')
      return next.value
    })

  const handleRotate = (deg: 90 | -90) => {
    if (!image || busy || reading) return
    void replaceImage(() => rotateImageDataUrl(image, deg), true)
  }

  const applyCrop = () => {
    if (!image || !cropRect || cropRect.width < 0.03 || cropRect.height < 0.03) return
    const target = cropRect
    void replaceImage(() => cropImageDataUrl(image, target), true)
  }

  // Layered Escape: capture phase so crop mode exits before Sheet dismisses the whole OCR tool
  useEffect(() => {
    if (!cropMode) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.keyCode === 229 ||
        isConfirmDialogOpen() ||
        hasOpenPortalMenu() ||
        isPageGuideTourOpen() ||
        isHotkeyRecordingActive()
      ) {
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setCropMode(false)
        setCropRect(null)
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [cropMode])

  const tableMatrix = useMemo(() => tsvToMatrix(table), [table])
  const markdownTable = useMemo(() => matrixToMarkdownTable(tableMatrix), [tableMatrix])

  const updateTableCell = (rIdx: number, cIdx: number, val: string) => {
    const cleanVal = val.replace(/[\t\r\n]+/g, ' ')
    const next = tableMatrix.map((row, ri) => (ri === rIdx ? row.map((cell, ci) => (ci === cIdx ? cleanVal : cell)) : row))
    setTable(next.map((r) => r.join('\t')).join('\n'))
  }

  const selectedParagraphs = useMemo(
    () => paragraphs.filter((p) => selectedParagraphIds.has(p.id) && p.text.trim().length > 0),
    [paragraphs, selectedParagraphIds]
  )
  const selectedRegionIndexSet = useMemo(() => {
    const set = new Set<number>()
    for (const p of selectedParagraphs) {
      if (p.regionIndex !== undefined) set.add(p.regionIndex)
    }
    return set
  }, [selectedParagraphs])

  const selectedParagraphsOutput = useMemo(() => {
    if (selectedParagraphs.length === 0) return ''
    const header = sourceImageName ? `> 来源图片：${sourceImageName}\n\n` : ''
    return `${header}${selectedParagraphs.map((p) => p.text.trim()).join('\n')}`
  }, [selectedParagraphs, sourceImageName])

  const toggleParagraphSelection = useCallback((id: string) => {
    setSelectedParagraphIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const handleSendSelectedToAi = useCallback(async () => {
    if (selectedParagraphs.length === 0) {
      tool.onToast('请先在「选择段落」中勾选要整理的段落', 'info')
      return
    }
    try {
      await window.api.sendPluginMaterialToAi({
        id: `ocr-ai-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        sourcePluginId: tool.pluginId,
        sourceLabel: 'OCR 识别段落',
        localSourceDetail: sourceImageName || undefined,
        taskPreset: 'ocr-to-tasks',
        instruction:
          '请将下方勾选并校对过的 OCR 文字整理为清晰、可执行的 Markdown 待办清单（- [ ] 事项），保持原条目顺序，不要编造未出现的信息。',
        items: selectedParagraphs.map((p, idx) => ({
          id: p.id,
          label: `段落 ${idx + 1}`,
          text: p.text.trim()
        })),
        createdAt: Date.now()
      })
      tool.onToast(`已将所选 ${selectedParagraphs.length} 段文字送至 AI 助手确认（不含原图、文件名和路径）`, 'success')
    } catch (err) {
      tool.onToast(formatWorkbenchError(err, '发送至 AI 助手失败'), 'error')
    }
  }, [selectedParagraphs, sourceImageName, tool])

  const activeOutput =
    mode === 'paragraphs'
      ? selectedParagraphsOutput
      : mode === 'text'
        ? text
        : mode === 'markdown'
          ? markdownTable
          : table

  const leftImagePane = (
    <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
      <PaneHeader
        title="源图片工作区"
        badge={
          regions.length > 0 ? (
            <span className="px-1.5 py-0.5 rounded-full bg-accent-soft text-accent text-caption font-normal tabular-nums">
              {regions.length} 处文本块
            </span>
          ) : null
        }
        actions={
          image && (
            <div className="flex items-center gap-0.5">
              <IconButton
                size="xs"
                active={cropMode}
                label="框选裁剪区域（大幅提升复杂截图识别精度）"
                onClick={() => {
                  setCropMode((v) => !v)
                  setCropRect(null)
                }}
              >
                <Crop className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
              <IconButton size="xs" label="逆时针旋转 90°" onClick={() => handleRotate(-90)}>
                <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
              <IconButton size="xs" label="顺时针旋转 90°" onClick={() => handleRotate(90)}>
                <RotateCw className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
              {originalImage && originalImage !== image && (
                <IconButton
                  size="xs"
                  label="还原原图"
                  onClick={() => void replaceImage(async () => originalImage, false)}
                >
                  <Undo2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              )}
              {regions.length > 0 && (
                <IconButton
                  size="xs"
                  active={showOverlay}
                  label="显示/隐藏可点击 Live Text 识别框"
                  onClick={() => setShowOverlay((v) => !v)}
                >
                  <Eye className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              )}
            </div>
          )
        }
      />

      {cropMode && image && (
        <div className="shrink-0 px-3 py-1.5 bg-accent-soft/60 border-b border-accent/20 flex flex-wrap items-center justify-between gap-2 text-caption">
          <span className="text-primary">在图片上拖拽框选需要识别的局部区域</span>
          <div className="flex items-center gap-1.5 shrink-0">
            <Button size="xs" variant="plain" onClick={() => { setCropMode(false); setCropRect(null) }}>
              取消
            </Button>
            <Button
              size="xs"
              variant="primary"
              disabled={!cropRect || cropRect.width < 0.03 || cropRect.height < 0.03}
              onClick={applyCrop}
            >
              裁剪并识别
            </Button>
          </div>
        </div>
      )}

      <div
        className={`flex-1 min-h-0 p-3 flex items-center justify-center overflow-hidden transition-colors duration-[var(--mv-dur-fast)] ${
          dragging ? 'bg-accent-soft/40' : 'bg-subtle/40'
        }`}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault()
            setDragging(true)
          }
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          setDragging(false)
          const f = e.dataTransfer.files[0]
          if (f) {
            e.preventDefault()
            void replaceImage(() => imageFileToPng(f))
          }
        }}
      >
        {image ? (
          <div
            ref={imgBoxRef}
            className={`relative inline-flex max-w-full max-h-full select-none ${cropMode ? 'cursor-crosshair' : ''}`}
            onPointerDown={(e) => {
              if (!cropMode || !imgBoxRef.current) return
              const box = imgBoxRef.current.getBoundingClientRect()
              const x = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width))
              const y = Math.max(0, Math.min(1, (e.clientY - box.top) / box.height))
              cropStartRef.current = { x, y }
              setCropRect({ x, y, width: 0, height: 0 })
              e.currentTarget.setPointerCapture(e.pointerId)
            }}
            onPointerMove={(e) => {
              if (!cropMode || !cropStartRef.current || !imgBoxRef.current) return
              const box = imgBoxRef.current.getBoundingClientRect()
              const x2 = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width))
              const y2 = Math.max(0, Math.min(1, (e.clientY - box.top) / box.height))
              const s = cropStartRef.current
              setCropRect({
                x: Math.min(s.x, x2),
                y: Math.min(s.y, y2),
                width: Math.abs(x2 - s.x),
                height: Math.abs(y2 - s.y)
              })
            }}
            onPointerUp={() => {
              cropStartRef.current = null
            }}
            onPointerCancel={() => {
              cropStartRef.current = null
            }}
          >
            <img
              src={image}
              alt="OCR 源图片"
              draggable={false}
              className="max-w-full max-h-full object-contain rounded-md shadow-card block"
            />
            {/* Interactive Live Text bounding boxes */}
            {showOverlay && !cropMode && regions.length > 0 && (
              <div className="absolute inset-0 pointer-events-none">
                {regions.map((reg, idx) => {
                  const isParaSelected = selectedRegionIndexSet.has(idx)
                  const matchingPara = paragraphs.find((p) => p.regionIndex === idx)
                  return (
                    <button
                      key={idx}
                      type="button"
                      data-composite-row
                      title={
                        mode === 'paragraphs'
                          ? `${isParaSelected ? '取消勾选' : '勾选此段'}：${reg.text}`
                          : `点击复制：${reg.text}`
                      }
                      onClick={() => {
                        if (mode === 'paragraphs' && matchingPara) {
                          toggleParagraphSelection(matchingPara.id)
                          return
                        }
                        void copyTextToClipboard(reg.text).then((ok) =>
                          tool.onToast(
                            ok ? `已复制「${reg.text.slice(0, 28)}」` : '复制失败',
                            ok ? 'success' : 'error'
                          )
                        )
                      }}
                      style={{
                        left: `${reg.x * 100}%`,
                        top: `${reg.y * 100}%`,
                        width: `${reg.width * 100}%`,
                        height: `${reg.height * 100}%`
                      }}
                      className={`absolute pointer-events-auto border rounded-sm transition-colors duration-[var(--mv-dur-fast)] ${
                        isParaSelected
                          ? 'border-accent bg-accent/30 ring-1 ring-accent'
                          : 'border-accent/50 bg-accent/10 hover:bg-accent/30 hover:border-accent'
                      }`}
                    />
                  )
                })}
              </div>
            )}
            {/* Crop selection box */}
            {cropMode && cropRect && (
              <div
                style={{
                  left: `${cropRect.x * 100}%`,
                  top: `${cropRect.y * 100}%`,
                  width: `${cropRect.width * 100}%`,
                  height: `${cropRect.height * 100}%`
                }}
                className="absolute border-2 border-accent bg-accent/20 pointer-events-none"
              />
            )}
          </div>
        ) : (
          <button
            type="button"
            data-composite-row
            onClick={() => fileInputRef.current?.click()}
            className="w-full h-full min-h-[220px] px-4 text-center rounded-xl border-2 border-dashed border-separator-strong hover:border-accent/60 hover:bg-accent-soft/20 flex flex-col items-center justify-center gap-2.5 text-secondary transition-colors duration-[var(--mv-dur-fast)]"
          >
            <Camera className="w-8 h-8 text-accent/70" strokeWidth={1.75} />
            <div className="text-footnote font-medium text-primary">直接 {PASTE_LABEL} 粘贴截图、拖入图片或点击选择</div>
            <div className="text-caption text-tertiary">
              {IS_MAC
                ? '导入后自动本地 Vision 识别，支持表格提取与局部裁剪'
                : '导入后自动调用系统本地 OCR 识别，支持表格提取与局部裁剪'}
            </div>
          </button>
        )}
      </div>

      {/* Session history thumbnails */}
      {history.length > 1 && (
        <div className="shrink-0 px-3 py-1.5 border-t border-separator/70 bg-list/40 flex items-center gap-1.5 overflow-x-auto mv-thin-scroll">
          <span className="text-caption text-tertiary shrink-0">近期:</span>
          {history.map((item) => {
            const isSelected = activeHistoryId === item.id || (item.image !== null && image === item.image)
            return (
              <button
                key={item.id}
                type="button"
                data-composite-row
                onClick={() => void restoreHistoryItem(item)}
                className={`h-9 w-12 shrink-0 rounded-md overflow-hidden border transition-colors duration-[var(--mv-dur-fast)] ${
                  isSelected ? 'border-accent ring-1 ring-accent' : 'border-separator opacity-75 hover:opacity-100'
                }`}
              >
                <img src={item.thumbnail || item.image || ''} alt="历史截图" className="w-full h-full object-cover" />
              </button>
            )
          })}
        </div>
      )}
    </div>
  )

  const rightOutputPane = (
    <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
      <PaneHeader
        title="识别结果"
        badge={
          text ? (
            <span className="text-caption text-tertiary font-normal tabular-nums">
              {text.length} 字
            </span>
          ) : null
        }
      />

      <div className="shrink-0 px-3 py-1.5 border-b border-separator/60 bg-list/30 flex items-center gap-1.5 flex-wrap">
        <SegmentedControl<'text' | 'paragraphs' | 'markdown' | 'table'>
          size="sm"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'text', label: '纯文本' },
            { value: 'paragraphs', label: `选择段落${selectedParagraphs.length ? ` (${selectedParagraphs.length})` : ''}` },
            { value: 'markdown', label: 'MD 表格' },
            { value: 'table', label: '表格视图' }
          ]}
        />
        {mode === 'paragraphs' && (
          <div className="flex items-center gap-1.5 ml-auto flex-wrap">
            <Button
              size="xs"
              variant="secondary"
              disabled={paragraphs.length === 0}
              icon={<CheckSquare className="w-3 h-3" strokeWidth={1.75} />}
              onClick={() => {
                if (selectedParagraphIds.size === paragraphs.length) setSelectedParagraphIds(new Set())
                else setSelectedParagraphIds(new Set(paragraphs.map((p) => p.id)))
              }}
            >
              {selectedParagraphIds.size === paragraphs.length && paragraphs.length > 0 ? '取消全选' : '全选'}
            </Button>
            <Button
              size="xs"
              variant="primary"
              disabled={selectedParagraphs.length === 0 || busy || reading}
              icon={<ListChecks className="w-3 h-3" strokeWidth={2} />}
              onClick={() => void handleSendSelectedToAi()}
            >
              整理成待办 (AI)
            </Button>
          </div>
        )}
        {mode === 'text' && (
          <div className="flex items-center gap-1 flex-wrap ml-auto">
            <Sparkles className="w-3.5 h-3.5 text-accent mr-0.5 shrink-0" strokeWidth={1.75} />
            <Button
              size="xs"
              variant="plain"
              disabled={!text}
              onClick={() => {
                setText(smartJoinLines(text))
                tool.onToast('已智能合并断行', 'info')
              }}
            >
              智能合并换行
            </Button>
            <Button
              size="xs"
              variant="plain"
              disabled={!text}
              onClick={() => setText((t) => t.replace(/\n{3,}/g, '\n\n').trim())}
            >
              去多余空行
            </Button>
            <Button
              size="xs"
              variant="plain"
              disabled={!text}
              onClick={() => setText((t) => t.replace(/([\u3400-\u9fff])\s+([\u3400-\u9fff])/g, '$1$2'))}
            >
              去中文多余空格
            </Button>
            {rawText && text !== rawText && (
              <Button size="xs" variant="plain" onClick={() => setText(rawText)}>
                还原原文
              </Button>
            )}
          </div>
        )}
      </div>

      <div key={mode} className="mv-fade-in flex-1 min-h-0 flex flex-col overflow-hidden">
      {mode === 'paragraphs' ? (
        paragraphs.length > 0 ? (
          <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll bg-window p-3 space-y-2">
            <div className="text-caption text-tertiary">
              勾选需要摘录或发给 AI 的段落（可直接修改错字；左侧图像识别框同步高亮；即使未配置 AI 模型也可复制或写入笔记）。
            </div>
            {paragraphs.map((para, idx) => {
              const checked = selectedParagraphIds.has(para.id)
              return (
                <div
                  key={para.id}
                  className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border transition-colors ${
                    checked ? 'border-accent/60 bg-accent-soft/40' : 'border-separator/70 bg-window'
                  }`}
                >
                  <Checkbox
                    aria-label={`选择第 ${idx + 1} 段`}
                    checked={checked}
                    onChange={() => toggleParagraphSelection(para.id)}
                  />
                  <span className="text-caption text-tertiary tabular-nums shrink-0 w-5">{idx + 1}.</span>
                  <input
                    type="text"
                    aria-label={`编辑第 ${idx + 1} 段文字`}
                    value={para.text}
                    onChange={(e) => {
                      const val = e.target.value
                      setParagraphs((prev) =>
                        prev.map((item) => (item.id === para.id ? { ...item, text: val } : item))
                      )
                    }}
                    className="flex-1 min-w-0 bg-transparent text-footnote text-primary focus:outline-none select-text"
                  />
                </div>
              )
            })}
          </div>
        ) : (
          <div className="flex-1 flex items-center justify-center text-caption text-tertiary">
            识别文字后可在此逐段勾选、校字并写入笔记或送入 AI 整理待办
          </div>
        )
      ) : mode === 'table' ? (
        tableMatrix.length > 0 ? (
          <div className="flex-1 min-h-0 overflow-auto mv-thin-scroll bg-window p-2">
            <table className="w-full border-collapse text-caption">
              <tbody>
                {tableMatrix.map((row, ri) => (
                  <tr key={ri} className={ri === 0 ? 'bg-list/60 font-semibold' : 'hover:bg-subtle-hover/40'}>
                    {row.map((cell, ci) => (
                      <td key={ci} className="border border-separator/70 p-0">
                        <input
                          type="text"
                          value={cell}
                          onChange={(e) => updateTableCell(ri, ci, e.target.value)}
                          className="w-full min-w-[88px] px-2 py-1.5 bg-transparent text-primary focus:outline-none focus:bg-accent-soft/40"
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="flex-1 flex items-center justify-center text-caption text-tertiary">
            暂无表格结果
          </div>
        )
      ) : (
        <textarea
          aria-label="OCR 识别结果"
          className={workbenchFlushEditorClass}
          value={mode === 'text' ? text : markdownTable}
          readOnly={busy || reading || mode === 'markdown'}
          onChange={(e) => {
            if (mode === 'text') setText(e.target.value)
          }}
          placeholder={busy ? '识别中…' : undefined}
        />
      )}
      </div>
    </div>
  )

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="OCR 文字识别"
      subtitle="本地识别图片中的文字与表格"
      icon={<ScanText className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      onPrimary={() => image && void runRecognize(image, originalImage || image, language)}
      toolbar={
        <div className="w-full flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              size="sm"
              variant="secondary"
              disabled={reading}
              icon={<FileUp className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => fileInputRef.current?.click()}
            >
              选择图片
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={reading}
              icon={<Clipboard className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={pasteClipboardImage}
            >
              粘贴图片
            </Button>
            <div className="w-32">
              <Select
                controlSize="sm"
                ariaLabel="识别语言"
                value={language}
                onChange={(e) => {
                  const next = e.target.value as 'auto' | 'zh' | 'en'
                  setLanguage(next)
                  if (image && autoRecognize) void runRecognize(image, originalImage || image, next)
                }}
              >
                <option value="auto">语言：自动</option>
                <option value="zh">简体/繁体中文</option>
                <option value="en">英文 (English)</option>
              </Select>
            </div>
            <label className="inline-flex items-center gap-1.5 text-caption text-secondary cursor-pointer select-none whitespace-nowrap">
              <Switch checked={autoRecognize} onChange={setAutoRecognize} ariaLabel="导入自动识别" />
              <span>导入自动识别</span>
            </label>
          </div>

          <div className="flex items-center gap-1.5">
            {handoffSourcePluginId === 'builtin.folder-search' && (
              <Button
                size="sm"
                variant="secondary"
                icon={<ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => tool.onSwitchPlugin('builtin.folder-search')}
              >
                返回文件搜索
              </Button>
            )}
            {busy ? (
              <Button
                size="sm"
                variant="danger"
                onClick={() => {
                  sequence.current++
                  running.current = false
                  setBusy(false)
                  void window.api.cancelWorkbenchJob().catch(() => undefined)
                }}
              >
                取消识别
              </Button>
            ) : (
              <Button
                size="sm"
                variant="primary"
                disabled={!image || reading}
                icon={<ScanText className="w-3.5 h-3.5" strokeWidth={2} />}
                onClick={() => void runRecognize(image, originalImage || image, language)}
              >
                重新识别
              </Button>
            )}
            <IconButton
              size="sm"
              label="清空"
              disabled={busy}
              onClick={() => {
                sequence.current++
                setImage('')
                setOriginalImage('')
                setRawText('')
                setText('')
                setTable('')
                setRegions([])
                setParagraphs([])
                setSelectedParagraphIds(new Set())
                setActiveHistoryId(null)
                setCropMode(false)
                setCropRect(null)
                setElapsedMs(0)
                setError('')
              }}
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          </div>
        </div>
      }
      statusBar={
        <span className="truncate">{busy ? '正在识别文字…' : reading ? '正在读取图片…' : '全本地离线识别 · 点击左侧识别框可单独复制该行'}</span>
      }
      actions={
        <>
          <Button
            size="sm"
            variant="secondary"
            disabled={!activeOutput || busy || reading}
            icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => {
              if (mode === 'table') {
                downloadLocalFile(new Blob([`\uFEFF${matrixToCsv(tableMatrix)}`], { type: 'text/csv;charset=utf-8' }), 'OCR-Table.csv')
              } else if (mode === 'markdown') {
                downloadLocalFile(new Blob([markdownTable], { type: 'text/markdown;charset=utf-8' }), 'OCR-Table.md')
              } else {
                downloadLocalFile(new Blob([activeOutput], { type: 'text/plain;charset=utf-8' }), 'OCR.txt')
              }
            }}
          >
            {mode === 'table' ? '导出 CSV' : mode === 'markdown' ? '导出 .md' : '导出 .txt'}
          </Button>
          <TextResultActions
            compact
            text={activeOutput}
            title="OCR 识别结果"
            language={mode === 'markdown' ? '' : 'text'}
            tool={tool}
            disabled={busy || reading}
          />
        </>
      }
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void replaceImage(() => imageFileToPng(f))
        }}
      />
      <WorkbenchErrorBanner error={error} onDismiss={() => setError('')} />
      <SplitPane storageKey="mv:split:ocr" defaultRatio={48} first={leftImagePane} second={rightOutputPane} />
    </WorkbenchLayout>
  )
}
