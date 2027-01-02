import { ImagePlus, Plus } from 'lucide-react'
import { BUILTIN_PLUGIN_GUIDES, PAGE_GUIDES } from '../data/pageGuides'
import { shortcut } from '../data/shortcuts'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowUpRight,
  Camera,
  Circle,
  Clipboard,
  Copy,
  Download,
  Droplets,
  Eraser,
  Eye,
  EyeOff,
  FilePlus2,
  Ghost,
  Grid,
  Hash,
  Highlighter,
  Keyboard,
  Pencil,
  Pin,
  Redo2,
  RotateCcw,
  ScanText,
  Scissors,
  Square,
  Trash2,
  Type,
  Undo2,
  X
} from 'lucide-react'
import type { InstalledPluginRecord, ScreenshotState } from '@shared/types'
import {
  Button,
  Checkbox,
  hasOpenPortalMenu,
  IconButton,
  isPageGuideTourOpen,
  Kbd,
  Sheet,
  TextField,
  Tooltip
} from '../ui'
import { isConfirmDialogOpen, isHotkeyRecordingActive } from '../hooks/useHotkeys'
import { mouseEventToAccelerator } from '../utils/hotkeyAccelerator'
import { PluginQuickSwitcher } from './PluginQuickSwitcher'
import {
  ANNOTATION_SWATCHES,
  drawAnnotationItem,
  keyboardEventToAccelerator,
  renderAnnotatedImage,
  STROKE_PRESETS,
  stripDataUrlPrefix,
  type AnnotationItem,
  type AnnotationTool
} from '../utils/screenshotAnnotation'

export interface ScreenshotEditPayload {
  pinId?: string
  dataUrl: string
  width: number
  height: number
}

interface ScreenshotPluginModalProps {
  open: boolean
  editPayload?: ScreenshotEditPayload | null
  onReadyChange?: (ready: boolean) => void
  plugins?: InstalledPluginRecord[]
  hasActiveNote?: boolean
  activeNoteTitle?: string | null
  onClose: () => void
  onSwitchPlugin?: (pluginId: string) => void
  onOpenPluginCenter?: () => void
  onInsertToNote?: (markdownBlock: string) => void
  onClearEditPayload?: () => void
  onToast?: (message: string, kind?: 'info' | 'success' | 'error') => void
}

interface ActiveCanvasImage {
  dataUrl: string
  width: number
  height: number
  editingPinId?: string
}

interface PendingTextInput {
  imgX: number
  imgY: number
  pctX: number
  pctY: number
  value: string
}

const IS_MAC = typeof navigator !== 'undefined' && navigator.platform.includes('Mac')
const MOD_LABEL = IS_MAC ? '⌘' : 'Ctrl+'
const DEFAULT_CAPTURE_SHORTCUT = shortcut('screenshotPin')

async function resolveImageSourceToDataUrl(src: string): Promise<string> {
  if (src.startsWith('data:')) {
    return src
  }
  const res = await fetch(src)
  if (!res.ok) {
    throw new Error('读取截图原图缓存失败')
  }
  const blob = await res.blob()
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result)
      } else {
        reject(new Error('图片编码失败'))
      }
    }
    reader.onerror = () => {
      reject(new Error('读取图片数据失败'))
    }
    reader.readAsDataURL(blob)
  })
}

const TOOL_BUTTONS: ReadonlyArray<{
  id: AnnotationTool
  label: string
  shortcut: string
  icon: React.ReactNode
}> = [
  { id: 'rect', label: '矩形', shortcut: 'R', icon: <Square className="h-3.5 w-3.5" strokeWidth={1.75} /> },
  { id: 'ellipse', label: '椭圆', shortcut: 'E', icon: <Circle className="h-3.5 w-3.5" strokeWidth={1.75} /> },
  { id: 'arrow', label: '箭头', shortcut: 'A', icon: <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.75} /> },
  { id: 'pen', label: '画笔', shortcut: 'P', icon: <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} /> },
  { id: 'highlight', label: '荧光笔', shortcut: 'H', icon: <Highlighter className="h-3.5 w-3.5" strokeWidth={1.75} /> },
  { id: 'step', label: '序号', shortcut: 'N', icon: <Hash className="h-3.5 w-3.5" strokeWidth={1.75} /> },
  { id: 'mosaic', label: '马赛克', shortcut: 'M', icon: <Grid className="h-3.5 w-3.5" strokeWidth={1.75} /> },
  { id: 'blur', label: '模糊', shortcut: 'B', icon: <Droplets className="h-3.5 w-3.5" strokeWidth={1.75} /> },
  { id: 'text', label: '文字', shortcut: 'T', icon: <Type className="h-3.5 w-3.5" strokeWidth={1.75} /> }
]

export const ScreenshotPluginModal: React.FC<ScreenshotPluginModalProps> = ({
  open,
  editPayload,
  onReadyChange,
  plugins = [],
  hasActiveNote = false,
  activeNoteTitle = null,
  onClose,
  onSwitchPlugin,
  onOpenPluginCenter,
  onInsertToNote,
  onClearEditPayload,
  onToast
}) => {
  const [shotState, setShotState] = useState<ScreenshotState | null>(null)
  const [stateLoaded, setStateLoaded] = useState(false)
  const [activeImage, setActiveImage] = useState<ActiveCanvasImage | null>(() =>
    editPayload?.dataUrl
      ? {
          dataUrl: editPayload.dataUrl,
          width: editPayload.width,
          height: editPayload.height,
          editingPinId: editPayload.pinId
        }
      : null
  )
  const [loadedImgEl, setLoadedImgEl] = useState<HTMLImageElement | null>(null)
  const [failedImageSrc, setFailedImageSrc] = useState<string | null>(null)
  const [capturing, setCapturing] = useState(false)

  // Annotation state (only shown when user opens an image to edit)
  const [tool, setTool] = useState<AnnotationTool>('rect')
  const [color, setColor] = useState<string>(ANNOTATION_SWATCHES[0].hex)
  const [strokeWidth, setStrokeWidth] = useState<number>(STROKE_PRESETS[1].width)
  const [annotationHistory, setAnnotationHistory] = useState<{
    items: AnnotationItem[]
    redo: AnnotationItem[]
  }>({ items: [], redo: [] })
  const annotations = annotationHistory.items
  const redoStack = annotationHistory.redo
  const nextStepNumber = useMemo(() => {
    let max = 0
    for (const item of annotations) {
      if (item.kind === 'step' && item.num > max) max = item.num
    }
    return max + 1
  }, [annotations])
  const [pendingText, setPendingText] = useState<PendingTextInput | null>(null)
  const pendingTextRef = useRef<PendingTextInput | null>(null)
  pendingTextRef.current = pendingText

  const [shortcutEditorOpen, setShortcutEditorOpen] = useState(false)
  const [captureShortcutInput, setCaptureShortcutInput] = useState(DEFAULT_CAPTURE_SHORTCUT)
  const [recordingShortcut, setRecordingShortcut] = useState(false)

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const draftCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const draftRef = useRef<AnnotationItem | null>(null)
  const draftRafRef = useRef<number | null>(null)
  const drawStartRef = useRef<{ x: number; y: number } | null>(null)
  const textInputRef = useRef<HTMLInputElement | null>(null)

  const syncState = useCallback((next: ScreenshotState) => {
    setShotState(next)
    setCaptureShortcutInput(next.config.capturePinShortcut)
    setStateLoaded(true)
  }, [])

  useEffect(() => {
    if (!open) return
    let active = true
    void window.api
      .getScreenshotState()
      .then((state) => {
        if (active && state) syncState(state)
      })
      .finally(() => {
        if (active) setStateLoaded(true)
      })
      .catch(() => undefined)
    const off = window.api.onScreenshotStateChanged((next) => {
      syncState(next)
    })
    return () => {
      active = false
      off()
    }
  }, [open, syncState])

  // Release GPU canvas backing store cleanly on unmount (after Sheet's 180ms exit fade finishes)
  useEffect(() => {
    return () => {
      draftRef.current = null
      if (draftRafRef.current !== null) {
        window.cancelAnimationFrame(draftRafRef.current)
        draftRafRef.current = null
      }
      if (canvasRef.current) {
        canvasRef.current.width = 0
        canvasRef.current.height = 0
      }
      if (draftCanvasRef.current) {
        draftCanvasRef.current.width = 0
        draftCanvasRef.current.height = 0
      }
    }
  }, [])

  const clearDraftLayer = useCallback(() => {
    drawStartRef.current = null
    if (draftRafRef.current !== null) {
      window.cancelAnimationFrame(draftRafRef.current)
      draftRafRef.current = null
    }
    const dc = draftCanvasRef.current
    if (dc && dc.width > 0 && dc.height > 0) {
      const dctx = dc.getContext('2d')
      dctx?.clearRect(0, 0, dc.width, dc.height)
    }
  }, [])

  useEffect(() => {
    if (!open) {
      setActiveImage(null)
      setAnnotationHistory({ items: [], redo: [] })
      setPendingText(null)
      pendingTextRef.current = null
      setRecordingShortcut(false)
      draftRef.current = null
      clearDraftLayer()
      return
    }
    if (!editPayload?.dataUrl) return
    setActiveImage({
      dataUrl: editPayload.dataUrl,
      width: editPayload.width,
      height: editPayload.height,
      editingPinId: editPayload.pinId
    })
    setAnnotationHistory({ items: [], redo: [] })
    setRecordingShortcut(false)
    draftRef.current = null
    clearDraftLayer()
    setPendingText(null)
    pendingTextRef.current = null
    onClearEditPayload?.()
  }, [clearDraftLayer, editPayload, onClearEditPayload, open])

  const scheduleDraftPaint = useCallback(() => {
    if (draftRafRef.current !== null) return
    draftRafRef.current = window.requestAnimationFrame(() => {
      draftRafRef.current = null
      const base = canvasRef.current
      const dc = draftCanvasRef.current
      if (!base || !dc) return
      const w = base.width
      const h = base.height
      if (w <= 0 || h <= 0) return
      if (dc.width !== w || dc.height !== h) {
        dc.width = w
        dc.height = h
      }
      const dctx = dc.getContext('2d')
      if (!dctx) return
      dctx.setTransform(1, 0, 0, 1, 0, 0)
      dctx.clearRect(0, 0, w, h)
      const cur = draftRef.current
      if (!cur) return
      if (cur.kind === 'mosaic') {
        // Lightweight live dashed preview on draft layer; actual mosaic pixelation bakes on pointerup
        dctx.save()
        dctx.strokeStyle = 'rgba(59, 130, 246, 0.9)'
        dctx.fillStyle = 'rgba(59, 130, 246, 0.14)'
        dctx.lineWidth = Math.max(2, Math.round(w / 450))
        dctx.setLineDash([8, 6])
        dctx.fillRect(cur.x, cur.y, cur.w, cur.h)
        dctx.strokeRect(cur.x, cur.y, cur.w, cur.h)
        dctx.restore()
      } else {
        drawAnnotationItem(dctx, cur, { bgCanvas: base })
      }
    })
  }, [])

  useEffect(() => {
    setFailedImageSrc(null)
    if (!activeImage?.dataUrl) {
      setLoadedImgEl(null)
      return
    }
    let cancelled = false
    const img = new Image()
    if (activeImage.dataUrl.startsWith('capture-frame://')) {
      img.crossOrigin = 'anonymous'
    }
    img.onload = () => {
      if (!cancelled) {
        setLoadedImgEl(img)
      }
    }
    img.onerror = () => {
      if (!cancelled) {
        setLoadedImgEl(null)
        setFailedImageSrc(img.src)
        onToast?.('图片加载失败，请重试', 'error')
      }
    }
    img.src = activeImage.dataUrl
    return () => {
      cancelled = true
      img.onload = null
      img.onerror = null
      img.src = ''
    }
  }, [activeImage?.dataUrl, onToast])

  const ready = open && stateLoaded && !editPayload?.dataUrl &&
    (!activeImage || loadedImgEl?.src === activeImage.dataUrl || failedImageSrc === activeImage.dataUrl)
  useLayoutEffect(() => {
    onReadyChange?.(ready)
  }, [onReadyChange, ready])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !loadedImgEl) return
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return
    renderAnnotatedImage(ctx, loadedImgEl, annotations, null)
    const dc = draftCanvasRef.current
    if (dc && (dc.width !== canvas.width || dc.height !== canvas.height)) {
      dc.width = canvas.width
      dc.height = canvas.height
    }
  }, [annotations, loadedImgEl])

  useEffect(() => {
    if (!pendingText) return
    const timer = window.setTimeout(() => textInputRef.current?.focus(), 20)
    return () => window.clearTimeout(timer)
  }, [pendingText])

  const loadIntoCanvas = useCallback(
    (img: { dataUrl: string; width: number; height: number; editingPinId?: string }) => {
      setActiveImage(img)
      setAnnotationHistory({ items: [], redo: [] })
      setRecordingShortcut(false)
      draftRef.current = null
      clearDraftLayer()
      setPendingText(null)
      pendingTextRef.current = null
    },
    [clearDraftLayer]
  )

  const exitCanvasMode = useCallback(() => {
    setActiveImage(null)
    setAnnotationHistory({ items: [], redo: [] })
    draftRef.current = null
    clearDraftLayer()
    setPendingText(null)
    pendingTextRef.current = null
  }, [clearDraftLayer])

  const exportCompositeDataUrl = useCallback((): string | null => {
    if (!activeImage) return null
    const pending = pendingTextRef.current
    const pendingTrimmed = pending?.value.trim() || ''
    const hasPendingText = Boolean(pending && pendingTrimmed)
    if (annotations.length === 0 && !hasPendingText) return activeImage.dataUrl
    const canvas = canvasRef.current
    if (!canvas) return activeImage.dataUrl
    if (hasPendingText && pending && loadedImgEl) {
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      if (ctx) {
        const fontSize = Math.max(
          18,
          Math.round((loadedImgEl.naturalWidth || 800) * 0.022) + strokeWidth * 2
        )
        const bakedItem: AnnotationItem = {
          kind: 'text',
          x: pending.imgX,
          y: pending.imgY,
          text: pendingTrimmed,
          color,
          fontSize
        }
        renderAnnotatedImage(ctx, loadedImgEl, [...annotations, bakedItem], null)
        pendingTextRef.current = null
        setPendingText(null)
        setAnnotationHistory((prev) => ({ items: [...prev.items, bakedItem], redo: [] }))
      }
    }
    return canvas.toDataURL('image/png')
  }, [activeImage, annotations, color, loadedImgEl, strokeWidth])

  // Launches the Snipaste/WeChat-style full-screen capture overlay after modal closes cleanly
  const handleStartInteractiveCapture = useCallback(() => {
    if (capturing) return
    setCapturing(true)
    const hideMain = shotState?.config.hideMainWindow ?? true
    onClose()
    void window.api
      .startInteractiveCapture({
        hideMain,
        delayMs: 24,
        restoreMainAfter: false
      })
      .then((res) => {
        if (!res.started && res.error) {
          onToast?.(res.error, 'error')
        }
      })
      .catch((err) => {
        onToast?.(`启动截图失败：${err instanceof Error ? err.message : String(err)}`, 'error')
      })
      .finally(() => {
        setCapturing(false)
      })
  }, [capturing, onClose, onToast, shotState?.config.hideMainWindow])

  const handleLoadClipboard = useCallback(async () => {
    try {
      const res = await window.api.captureClipboardImage()
      if (res.error) {
        onToast?.(res.error, 'info')
        return
      }
      if (res.dataUrl) {
        loadIntoCanvas({
          dataUrl: res.dataUrl,
          width: res.width ?? 400,
          height: res.height ?? 300
        })
        onToast?.('已从剪贴板载入图片，可标注后复制或固定到屏幕', 'success')
      }
    } catch (err) {
      onToast?.(`读取剪贴板图片失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }, [loadIntoCanvas, onToast])

  const handlePinCurrent = useCallback(
    async (asNew = false) => {
      const dataUrl = exportCompositeDataUrl()
      if (!dataUrl || !activeImage) return
      const updatePinId = asNew ? undefined : activeImage.editingPinId
      try {
        const pinned = await window.api.pinScreenshotImage({
          dataUrl,
          width: activeImage.width,
          height: activeImage.height,
          updatePinId
        })
        if (!pinned) {
          onToast?.('固定贴图失败', 'error')
          return
        }
        setActiveImage((prev) =>
          prev ? { ...prev, dataUrl, editingPinId: pinned.id } : prev
        )
        setAnnotationHistory({ items: [], redo: [] })
        onToast?.(updatePinId ? '已更新屏幕贴图' : '已固定到屏幕置顶显示', 'success')
      } catch (err) {
        onToast?.(`固定贴图失败：${err instanceof Error ? err.message : String(err)}`, 'error')
      }
    },
    [activeImage, exportCompositeDataUrl, onToast]
  )

  const handleCopyDataUrl = useCallback(
    async (dataUrl: string) => {
      try {
        const ok = await window.api.copyScreenshotDataUrl(dataUrl)
        onToast?.(ok ? '已复制图片到剪贴板' : '复制失败', ok ? 'success' : 'error')
      } catch (err) {
        onToast?.(`复制图片失败：${err instanceof Error ? err.message : String(err)}`, 'error')
      }
    },
    [onToast]
  )

  async function stashImage(dataUrl: string | null) {
    if (!dataUrl) return
    let resolved: string
    try {
      resolved = await resolveImageSourceToDataUrl(dataUrl)
    } catch (err) {
      onToast?.(`读取图片失败：${err instanceof Error ? err.message : String(err)}`, 'error')
      return
    }
    const opened = await window.api.openPluginWindow('builtin.universal-box', { handoff: {
      id: crypto.randomUUID(), sourcePluginId:'builtin.screenshot-pin', createdAt:Date.now(),
      kind: 'universal-box-stash', itemKind: 'image', dataUrl: resolved
    }}).catch(() => false)
    if (!opened) onToast?.('请先安装并开启「万能收纳盒」', 'info')
  }

  async function beautify(dataUrl: string | null) {
    if (!dataUrl) return
    let resolved: string
    try {
      resolved = await resolveImageSourceToDataUrl(dataUrl)
    } catch (err) {
      onToast?.(`读取图片失败：${err instanceof Error ? err.message : String(err)}`, 'error')
      return
    }
    const opened = await window.api.openPluginWindow('builtin.screenshot-beautifier', { handoff: {
      id: crypto.randomUUID(), sourcePluginId:'builtin.screenshot-pin', createdAt: Date.now(),
      kind: 'image-beautify-transfer', dataUrl: resolved
    }}).catch(() => false)
    if (!opened) onToast?.('请先安装并开启「截图美化」', 'info')
  }

  const handleSaveCurrent = useCallback(async () => {
    const dataUrl = exportCompositeDataUrl()
    if (!dataUrl) return
    try {
      const res = await window.api.saveScreenshotDataUrl(dataUrl)
      if (res?.filePath) {
        onToast?.(`已保存 PNG：${res.filePath}`, 'success')
      }
    } catch (err) {
      onToast?.(`保存图片失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }, [exportCompositeDataUrl, onToast])

  const handleInsertDataUrlToNote = useCallback(
    async (dataUrl: string) => {
      if (!hasActiveNote) {
        onToast?.('请先打开一篇可编辑的笔记', 'info')
        return
      }
      try {
        const resolvedDataUrl = await resolveImageSourceToDataUrl(dataUrl)
        if (window.api.insertScreenshotDataUrlToNote) {
          const res = await window.api.insertScreenshotDataUrlToNote(resolvedDataUrl)
          if (!res.ok) {
            onToast?.(res.error || '插入笔记失败，未生成多余附件', 'info')
          }
          return
        }
        if (!onInsertToNote) {
          onToast?.('请先打开一篇可编辑的笔记', 'info')
          return
        }
        const att = await window.api.saveAttachmentBuffer(
          stripDataUrlPrefix(resolvedDataUrl),
          `screenshot-${Date.now()}.png`,
          'image/png'
        )
        onInsertToNote(`\n![截图](${att.relPath})\n`)
      } catch (err) {
        onToast?.(`插入笔记失败：${err instanceof Error ? err.message : String(err)}`, 'error')
      }
    },
    [hasActiveNote, onInsertToNote, onToast]
  )

  const pushAnnotation = useCallback((item: AnnotationItem) => {
    setAnnotationHistory((cur) => ({ items: [...cur.items, item], redo: [] }))
  }, [])

  const handleUndo = useCallback(() => {
    setAnnotationHistory((cur) => {
      if (cur.items.length === 0) return cur
      const last = cur.items[cur.items.length - 1]
      return {
        items: cur.items.slice(0, -1),
        redo: [...cur.redo, last]
      }
    })
  }, [])

  const handleRedo = useCallback(() => {
    setAnnotationHistory((cur) => {
      if (cur.redo.length === 0) return cur
      const last = cur.redo[cur.redo.length - 1]
      return {
        items: [...cur.items, last],
        redo: cur.redo.slice(0, -1)
      }
    })
  }, [])

  const handleClearAnnotations = useCallback(() => {
    setAnnotationHistory({ items: [], redo: [] })
    draftRef.current = null
    clearDraftLayer()
    setPendingText(null)
    pendingTextRef.current = null
  }, [clearDraftLayer])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return
      if (
        recordingShortcut ||
        shortcutEditorOpen ||
        isConfirmDialogOpen() ||
        hasOpenPortalMenu() ||
        isPageGuideTourOpen() ||
        isHotkeyRecordingActive()
      ) {
        return
      }
      const target = e.target as HTMLElement | null
      if (target?.matches('input, textarea')) return
      if (e.key === 'Escape' && activeImage) {
        e.preventDefault()
        e.stopPropagation()
        if (pendingTextRef.current) {
          pendingTextRef.current = null
          setPendingText(null)
        } else if (draftRef.current) {
          draftRef.current = null
          clearDraftLayer()
        } else {
          exitCanvasMode()
        }
        return
      }
      const mod = e.metaKey || e.ctrlKey
      if (!mod && !e.altKey && activeImage) {
        const keyMap: Record<string, AnnotationTool> = {
          r: 'rect',
          e: 'ellipse',
          a: 'arrow',
          p: 'pen',
          h: 'highlight',
          n: 'step',
          m: 'mosaic',
          b: 'blur',
          t: 'text'
        }
        const matchedTool = keyMap[e.key.toLowerCase()]
        if (matchedTool) {
          e.preventDefault()
          setTool(matchedTool)
          return
        }
      }
      if (mod && !e.altKey && e.key.toLowerCase() === 'z' && activeImage) {
        e.preventDefault()
        if (e.shiftKey) handleRedo()
        else handleUndo()
      } else if (!IS_MAC && e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'y' && activeImage) {
        e.preventDefault()
        handleRedo()
      } else if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'c' && activeImage) {
        e.preventDefault()
        const url = exportCompositeDataUrl()
        if (url) void handleCopyDataUrl(url)
      } else if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's' && activeImage) {
        e.preventDefault()
        void handleSaveCurrent()
      } else if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'v') {
        e.preventDefault()
        void handleLoadClipboard()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [
    activeImage,
    clearDraftLayer,
    exitCanvasMode,
    exportCompositeDataUrl,
    handleCopyDataUrl,
    handleLoadClipboard,
    handleRedo,
    handleSaveCurrent,
    handleUndo,
    open,
    recordingShortcut,
    shortcutEditorOpen
  ])

  const getCanvasPoint = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } | null => {
      const canvas = canvasRef.current
      if (!canvas) return null
      const rect = canvas.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return null
      const scaleX = canvas.width / rect.width
      const scaleY = canvas.height / rect.height
      return {
        x: Math.max(0, Math.min(canvas.width, (e.clientX - rect.left) * scaleX)),
        y: Math.max(0, Math.min(canvas.height, (e.clientY - rect.top) * scaleY))
      }
    },
    []
  )

  const commitPendingText = useCallback(() => {
    const cur = pendingTextRef.current
    if (!cur) return
    pendingTextRef.current = null
    setPendingText(null)
    const text = cur.value.trim()
    if (text) {
      const fontSize = Math.max(
        18,
        Math.round((loadedImgEl?.naturalWidth ?? 800) * 0.022) + strokeWidth * 2
      )
      pushAnnotation({ kind: 'text', x: cur.imgX, y: cur.imgY, text, color, fontSize })
    }
  }, [color, loadedImgEl?.naturalWidth, pushAnnotation, strokeWidth])

  const handleCanvasPointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (e.button !== 0 || !loadedImgEl) return
      const pt = getCanvasPoint(e)
      if (!pt) return

      if (tool === 'text') {
        // Prevent browser blur from firing after setting the new pending text input
        e.preventDefault()
        if (pendingTextRef.current) commitPendingText()
        const canvas = canvasRef.current
        if (!canvas) return
        const rect = canvas.getBoundingClientRect()
        const nextPending: PendingTextInput = {
          imgX: pt.x,
          imgY: pt.y,
          pctX: Math.max(2, Math.min(96, ((e.clientX - rect.left) / rect.width) * 100)),
          pctY: Math.max(2, Math.min(94, ((e.clientY - rect.top) / rect.height) * 100)),
          value: ''
        }
        pendingTextRef.current = nextPending
        setPendingText(nextPending)
        return
      }

      if (pendingTextRef.current) commitPendingText()

      if (tool === 'step') {
        const scaleBoost = Math.max(1, (loadedImgEl.naturalWidth || 800) / 800)
        const radius = Math.round((strokeWidth <= 3 ? 11 : strokeWidth <= 5 ? 14 : 18) * scaleBoost)
        pushAnnotation({ kind: 'step', x: pt.x, y: pt.y, num: nextStepNumber, color, radius })
        return
      }

      e.currentTarget.setPointerCapture(e.pointerId)
      drawStartRef.current = pt
      const scaleBoost = Math.max(1, (loadedImgEl.naturalWidth || 800) / 800)
      const lw = Math.round(strokeWidth * scaleBoost)

      if (tool === 'rect') {
        draftRef.current = { kind: 'rect', x: pt.x, y: pt.y, w: 0, h: 0, color, lineWidth: lw }
      } else if (tool === 'ellipse') {
        draftRef.current = { kind: 'ellipse', x: pt.x, y: pt.y, w: 0, h: 0, color, lineWidth: lw }
      } else if (tool === 'arrow') {
        draftRef.current = { kind: 'arrow', x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y, color, lineWidth: lw }
      } else if (tool === 'pen' || tool === 'highlight') {
        draftRef.current = { kind: tool, points: [pt], color, lineWidth: lw }
      } else if (tool === 'mosaic') {
        const baseBlock = strokeWidth <= 3 ? 8 : strokeWidth <= 5 ? 14 : 22
        draftRef.current = {
          kind: 'mosaic',
          x: pt.x,
          y: pt.y,
          w: 0,
          h: 0,
          blockSize: Math.max(8, Math.round(baseBlock * scaleBoost))
        }
      } else if (tool === 'blur') {
        const baseRadius = strokeWidth <= 3 ? 6 : strokeWidth <= 5 ? 12 : 20
        draftRef.current = {
          kind: 'blur',
          x: pt.x,
          y: pt.y,
          w: 0,
          h: 0,
          radius: Math.max(4, Math.round(baseRadius * scaleBoost))
        }
      }
      scheduleDraftPaint()
    },
    [color, commitPendingText, getCanvasPoint, loadedImgEl, nextStepNumber, pushAnnotation, scheduleDraftPaint, strokeWidth, tool]
  )

  const handleCanvasPointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const start = drawStartRef.current
      const cur = draftRef.current
      if (!start || !cur) return
      const pt = getCanvasPoint(e)
      if (!pt) return
      if (
        cur.kind === 'rect' ||
        cur.kind === 'ellipse' ||
        cur.kind === 'mosaic' ||
        cur.kind === 'blur'
      ) {
        cur.w = pt.x - start.x
        cur.h = pt.y - start.y
      } else if (cur.kind === 'arrow') {
        cur.x2 = pt.x
        cur.y2 = pt.y
      } else if (cur.kind === 'pen' || cur.kind === 'highlight') {
        const last = cur.points[cur.points.length - 1]
        if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 1.5) {
          cur.points.push(pt)
        }
      }
      scheduleDraftPaint()
    },
    [getCanvasPoint, scheduleDraftPaint]
  )

  const handleCanvasPointerUp = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawStartRef.current) return
    drawStartRef.current = null
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // ignore
    }
    const cur = draftRef.current
    draftRef.current = null
    clearDraftLayer()
    if (!cur) return
    const meaningful =
      cur.kind === 'rect' ||
      cur.kind === 'ellipse' ||
      cur.kind === 'mosaic' ||
      cur.kind === 'blur'
        ? Math.abs(cur.w) >= 4 && Math.abs(cur.h) >= 4
        : cur.kind === 'arrow'
          ? Math.hypot(cur.x2 - cur.x1, cur.y2 - cur.y1) >= 6
          : cur.kind === 'pen' || cur.kind === 'highlight'
            ? cur.points.length >= 2
            : true
    if (meaningful) {
      pushAnnotation(cur)
    }
  }, [clearDraftLayer, pushAnnotation])

  const handleDropImageFile = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault()
      const file = Array.from(e.dataTransfer.files).find((f) => f.type.startsWith('image/'))
      if (!file) return
      const reader = new FileReader()
      reader.onload = () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : ''
        if (!dataUrl) return
        const img = new Image()
        img.onload = () => {
          loadIntoCanvas({
            dataUrl,
            width: Math.max(120, img.naturalWidth),
            height: Math.max(90, img.naturalHeight)
          })
          onToast?.(`已载入图片：${file.name}`, 'success')
        }
        img.onerror = () => {
          onToast?.('无法读取该图片文件', 'error')
        }
        img.src = dataUrl
      }
      reader.readAsDataURL(file)
    },
    [loadIntoCanvas, onToast]
  )

  const applyCaptureShortcut = useCallback(
    async (capturePinShortcut: string) => {
      try {
        const next = await window.api.updateScreenshotConfig({ capturePinShortcut })
        syncState(next)
        if (next.config.capturePinShortcutOk) {
          onToast?.('截图快捷键已更新', 'success')
        } else {
          onToast?.('该快捷键可能已被系统或其他软件占用，请换一个组合键', 'error')
        }
      } catch (err) {
        onToast?.(err instanceof Error ? err.message : String(err), 'error')
      }
    },
    [onToast, syncState]
  )

  // 录制时暂停系统快捷键，避免输入原组合键时启动截图。
  useEffect(() => {
    if (!open || !shortcutEditorOpen || activeImage || !recordingShortcut) return
    void window.api.setGlobalShortcutsPaused(true).catch(() => undefined)
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape' || e.code === 'Escape') {
        setRecordingShortcut(false)
        return
      }
      const accel = keyboardEventToAccelerator(e)
      if (!accel) return
      setRecordingShortcut(false)
      setCaptureShortcutInput(accel)
      // Resume global shortcuts BEFORE saving so main process does not report a false conflict while paused.
      void window.api
        .setGlobalShortcutsPaused(false)
        .catch(() => undefined)
        .then(() => applyCaptureShortcut(accel))
    }
    const onMouseCapture = (e: MouseEvent) => {
      const accel = mouseEventToAccelerator(e)
      if (!accel) return
      e.preventDefault()
      e.stopPropagation()
      setRecordingShortcut(false)
      setCaptureShortcutInput(accel)
      void window.api
        .setGlobalShortcutsPaused(false)
        .catch(() => undefined)
        .then(() => applyCaptureShortcut(accel))
    }
    const onBlur = () => setRecordingShortcut(false)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('mousedown', onMouseCapture, true)
    window.addEventListener('auxclick', onMouseCapture, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('mousedown', onMouseCapture, true)
      window.removeEventListener('auxclick', onMouseCapture, true)
      window.removeEventListener('blur', onBlur)
      void window.api.setGlobalShortcutsPaused(false).catch(() => undefined)
    }
  }, [activeImage, applyCaptureShortcut, open, recordingShortcut, shortcutEditorOpen])

  const handleToggleHideMain = useCallback(
    async (checked: boolean) => {
      const next = await window.api.updateScreenshotConfig({ hideMainWindow: checked })
      syncState(next)
    },
    [syncState]
  )

  const handleToggleKeepInTray = useCallback(
    async (checked: boolean) => {
      const next = await window.api.updateScreenshotConfig({ keepInTrayOnClose: checked })
      syncState(next)
    },
    [syncState]
  )

  const pins = shotState?.pins ?? []
  const history = shotState?.history ?? []
  const config = shotState?.config
  const anyPinVisible = useMemo(() => pins.some((p) => p.visible), [pins])
  const isEditing = Boolean(activeImage)

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="workbench"
      heightClass="h-[86vh]"
      maximizable
      maximizeStorageKey="mv:pluginMax:builtin.screenshot-pin"
      popoutPluginId="builtin.screenshot-pin:manager"
      pageGuide={isEditing ? PAGE_GUIDES.screenshotEditor : BUILTIN_PLUGIN_GUIDES['builtin.screenshot-pin']}
      closeOnBackdrop={!isEditing}
      resizeStorageKey={
        isEditing
          ? 'mv:sheetSize:plugin:builtin.screenshot-pin:edit'
          : 'mv:sheetSize:plugin:builtin.screenshot-pin'
      }
      title={isEditing ? '截图二次标注' : '截图与贴图'}
      icon={<Camera className="h-4 w-4 text-accent" strokeWidth={1.75} />}
      headerExtra={
        <PluginQuickSwitcher
          plugins={plugins}
          activeId="builtin.screenshot-pin"
          onSwitchPlugin={onSwitchPlugin}
          onOpenPluginCenter={onOpenPluginCenter}
        />
      }
    >
      <div
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDropImageFile}
      >
        {activeImage ? (
          <>
            {/* Compact Single-Row Annotation Toolbar (icon-only tools + single-key shortcuts + context-aware swatches) */}
            <div className="mv-plugin-toolbar flex shrink-0 flex-wrap items-center justify-between gap-2 px-4 py-2">
              <div className="flex items-center gap-1">
                <Button
                  variant="plain"
                  size="xs"
                  onClick={exitCanvasMode}
                  icon={<ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />}
                >
                  返回
                </Button>
                {activeImage.editingPinId && (
                  <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-accent/30 bg-accent-soft/50 text-caption">
                    <img
                      src={activeImage.dataUrl}
                      alt="正在编辑的贴图"
                      className="h-5 w-7 rounded-sm object-cover border border-separator/70 shrink-0"
                    />
                    <span className="font-medium text-primary">编辑已有贴图</span>
                    {annotations.length > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-warning-soft text-warning font-medium">
                        有未应用标注 ({annotations.length})
                      </span>
                    )}
                  </div>
                )}
                <div className="mx-1 h-4 w-px bg-separator-strong" />
                {TOOL_BUTTONS.map((item) => {
                  const isActive = tool === item.id
                  return (
                    <IconButton
                      key={item.id}
                      size="xs"
                      active={isActive}
                      label={`${item.label} (${item.shortcut})`}
                      onClick={() => setTool(item.id)}
                    >
                      {item.icon}
                    </IconButton>
                  )
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {tool !== 'mosaic' && tool !== 'blur' && (
                  <div className="flex items-center gap-1 rounded-md border border-separator bg-window px-1.5 py-1">
                    {ANNOTATION_SWATCHES.map((swatch) => {
                      const selected = color === swatch.hex
                      return (
                        <button
                          key={swatch.id}
                          type="button"
                          data-composite-row="true"
                          title={swatch.label}
                          aria-label={swatch.label}
                          onClick={() => setColor(swatch.hex)}
                          style={{ backgroundColor: swatch.hex }}
                          className={`h-4 w-4 rounded-full transition-transform ${
                            selected
                              ? 'scale-110 ring-2 ring-accent ring-offset-1 ring-offset-window'
                              : 'opacity-80 hover:opacity-100'
                          }`}
                        />
                      )
                    })}
                  </div>
                )}

                <div className="flex items-center gap-0.5 rounded-md border border-separator bg-window p-0.5">
                  {STROKE_PRESETS.map((preset) => (
                    <Button
                      key={preset.id}
                      variant={strokeWidth === preset.width ? 'secondary' : 'plain'}
                      size="xs"
                      onClick={() => setStrokeWidth(preset.width)}
                    >
                      {tool === 'mosaic' || tool === 'blur'
                        ? preset.id === 'thin'
                          ? '轻'
                          : preset.id === 'medium'
                            ? '中'
                            : '强'
                        : preset.label}
                    </Button>
                  ))}
                </div>

                <div className="flex items-center gap-0.5">
                  <IconButton
                    size="xs"
                    label={`撤销标注 (${MOD_LABEL}Z)`}
                    disabled={annotations.length === 0}
                    onClick={handleUndo}
                  >
                    <Undo2 strokeWidth={1.75} />
                  </IconButton>
                  <IconButton
                    size="xs"
                    label={`重做标注 (${IS_MAC ? '⌘⇧Z' : 'Ctrl+Shift+Z'})`}
                    disabled={redoStack.length === 0}
                    onClick={handleRedo}
                  >
                    <Redo2 strokeWidth={1.75} />
                  </IconButton>
                  <IconButton
                    size="xs"
                    label="清空全部标注"
                    disabled={annotations.length === 0}
                    onClick={handleClearAnnotations}
                  >
                    <Eraser strokeWidth={1.75} />
                  </IconButton>
                </div>
              </div>
            </div>

            {/* Canvas Stage */}
            <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-subtle/30 p-4">
              <div className="relative inline-flex max-h-full max-w-full items-center justify-center rounded-lg border border-separator-strong bg-window shadow-card">
                <div className="relative inline-flex max-h-full max-w-full items-center justify-center overflow-hidden rounded-[inherit]">
                  <canvas
                    ref={canvasRef}
                    onPointerDown={handleCanvasPointerDown}
                    onPointerMove={handleCanvasPointerMove}
                    onPointerUp={handleCanvasPointerUp}
                    onPointerCancel={handleCanvasPointerUp}
                    className={`block max-h-full max-w-full touch-none object-contain ${
                      tool === 'text' ? 'cursor-text' : 'cursor-crosshair'
                    }`}
                  />
                  <canvas
                    ref={draftCanvasRef}
                    className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                  />
                </div>

                {pendingText && (
                  <div
                    style={{
                      left: `${pendingText.pctX}%`,
                      top: `${pendingText.pctY}%`,
                      transform: `translate(${pendingText.pctX > 55 ? '-100%' : '0'}, ${pendingText.pctY > 75 ? '-100%' : '0'})`
                    }}
                    data-custom-bg-solid="true"
                    className="absolute z-popover flex items-center gap-1 rounded-md border border-accent bg-elevated p-1 shadow-popover"
                  >
                    <input
                      ref={textInputRef}
                      type="text"
                      value={pendingText.value}
                      onChange={(e) =>
                        setPendingText((cur) => {
                          const next = cur ? { ...cur, value: e.target.value } : null
                          pendingTextRef.current = next
                          return next
                        })
                      }
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          e.stopPropagation()
                          commitPendingText()
                        } else if (e.key === 'Escape') {
                          e.preventDefault()
                          e.stopPropagation()
                          pendingTextRef.current = null
                          setPendingText(null)
                        }
                      }}
                      onBlur={commitPendingText}
                      placeholder="输入标注文字，回车确认"
                      className="w-44 bg-transparent px-1.5 py-0.5 text-caption text-primary outline-none"
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Bottom Action Bar */}
            <div className="mv-plugin-statusbar flex shrink-0 flex-wrap items-center justify-between gap-2 px-4 py-2.5">
              <div className="flex items-center gap-2 text-caption text-secondary">
                <span className="tabular-nums">
                  {activeImage.width} × {activeImage.height}
                </span>
                {annotations.length > 0 && (
                  <span className="rounded-full bg-accent-soft px-2 py-0.5 text-caption font-medium text-accent">
                    已标注 {annotations.length} 处
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <Button size="sm" onClick={() => void stashImage(exportCompositeDataUrl())}>收入收纳盒</Button>
                <Button
                  size="sm"
                  icon={<ScanText className="h-3.5 w-3.5" strokeWidth={1.75} />}
                  onClick={() => {
                    const url = exportCompositeDataUrl()
                    if (!url) return
                    onToast?.('正在离线识别文字…', 'info')
                    void window.api.ocrScreenshotImage(url).then((res) => {
                      if (!res?.ok) {
                        onToast?.(res?.error || '识别失败', 'error')
                      } else if (!res.text.trim()) {
                        onToast?.('未识别到文字', 'info')
                      } else {
                        onToast?.(`已提取并复制 ${res.text.length} 字`, 'success')
                      }
                    }).catch(() => onToast?.('离线 OCR 识别失败', 'error'))
                  }}
                >
                  提取文字
                </Button>
                <Button size="sm" icon={<ImagePlus size={14}/>} onClick={() => void beautify(exportCompositeDataUrl())}>去美化</Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void handlePinCurrent(false)}
                  icon={<Pin className="h-3.5 w-3.5 text-accent" strokeWidth={2} />}
                >
                  {activeImage.editingPinId ? '更新这张贴图' : '固定到屏幕'}
                </Button>
                {activeImage.editingPinId && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handlePinCurrent(true)}
                  >
                    另存贴图
                  </Button>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!hasActiveNote}
                  title={hasActiveNote ? `将当前标注结果插入${activeNoteTitle ? `《${activeNoteTitle}》` : '当前笔记'}` : '请先在主窗口打开或解锁一篇笔记'}
                  onClick={() => {
                    const url = exportCompositeDataUrl()
                    if (url) void handleInsertDataUrlToNote(url)
                  }}
                  icon={<FilePlus2 className="h-3.5 w-3.5" strokeWidth={1.75} />}
                >
                  {activeNoteTitle ? `将当前标注插入《${activeNoteTitle}》` : '将当前标注插入…'}
                </Button>
                <Button
                  variant="plain"
                  size="sm"
                  onClick={() => void handleSaveCurrent()}
                  icon={<Download className="h-3.5 w-3.5" strokeWidth={1.75} />}
                >
                  保存 PNG
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  data-guide-target="screenshot-edit-actions"
                  onClick={() => {
                    const url = exportCompositeDataUrl()
                    if (url) void handleCopyDataUrl(url)
                  }}
                  icon={<Copy className="h-3.5 w-3.5" strokeWidth={1.75} />}
                >
                  复制图片
                </Button>
              </div>
            </div>
          </>
        ) : (
          /* Compact Snipaste-style Launcher & Pin Manager */
          <div className="mv-thin-scroll flex-1 space-y-4 overflow-y-auto p-4">
            {/* Primary Launcher Strip */}
            <div className="mv-card space-y-3 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    data-guide-target="screen-capture-launch"
                    disabled={capturing}
                    onClick={() => void handleStartInteractiveCapture()}
                    icon={<Scissors className="h-3.5 w-3.5" strokeWidth={1.75} />}
                  >
                    {capturing ? '准备截屏…' : '开始区域截图'}
                  </Button>
                  <Button
                    variant="plain"
                    size="sm"
                    onClick={() => void handleLoadClipboard()}
                    icon={<Clipboard className="h-3.5 w-3.5" strokeWidth={1.75} />}
                  >
                    粘贴标注 ({MOD_LABEL}V)
                  </Button>
                </div>

                <Tooltip label="自定义全局快捷键">
                  <Button
                    data-guide-target="capture-shortcuts"
                    variant={shortcutEditorOpen ? 'secondary' : 'plain'}
                    size="xs"
                    onClick={() =>
                      setShortcutEditorOpen((v) => {
                        if (v) setRecordingShortcut(false)
                        return !v
                      })
                    }
                    icon={<Keyboard className="h-3.5 w-3.5" strokeWidth={1.75} />}
                  >
                    <span>快捷键</span>
                    {config && <Kbd keys={config.capturePinShortcut} className="ml-1" />}
                  </Button>
                </Tooltip>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-separator pt-2.5 text-caption text-secondary">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex cursor-pointer items-center gap-1.5">
                    <Checkbox
                      checked={Boolean(config?.hideMainWindow)}
                      onChange={(e) => void handleToggleHideMain(e.target.checked)}
                    />
                    <span>截图时隐藏主窗口</span>
                  </label>
                  {!IS_MAC && (
                    <label className="inline-flex cursor-pointer items-center gap-1.5">
                      <Checkbox
                        checked={config?.keepInTrayOnClose ?? true}
                        onChange={(e) => void handleToggleKeepInTray(e.target.checked)}
                      />
                      <span>关闭窗口时最小化到托盘</span>
                    </label>
                  )}
                </div>
                <span>框选后可标注、复制、插笔记或贴屏</span>
              </div>

              {shortcutEditorOpen && (
                <div
                  data-hotkey-recording={recordingShortcut ? 'true' : undefined}
                  className="space-y-3 rounded-lg border border-separator bg-subtle/40 p-3"
                >
                  <div className="max-w-md space-y-1.5">
                    <div className="flex items-center justify-between text-caption text-secondary">
                      <span>全局区域截图</span>
                      <span className={config?.capturePinShortcutOk ? 'text-success' : 'text-warning'}>
                        {config?.capturePinShortcutOk ? '已生效' : '冲突/未生效'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <TextField
                        controlSize="sm"
                        value={captureShortcutInput}
                        onChange={(e) => setCaptureShortcutInput(e.target.value)}
                        placeholder={`例如 ${DEFAULT_CAPTURE_SHORTCUT}`}
                        aria-label="全局区域截图快捷键"
                      />
                      <Button
                        variant={recordingShortcut ? 'primary' : 'secondary'}
                        size="sm"
                        onClick={() => setRecordingShortcut((current) => !current)}
                      >
                        {recordingShortcut ? '请按键…' : '录制'}
                      </Button>
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      {[DEFAULT_CAPTURE_SHORTCUT, 'Alt+A', 'Control+Shift+A', 'F1'].map((preset) => (
                        <Button
                          key={preset}
                          variant={captureShortcutInput === preset ? 'secondary' : 'plain'}
                          size="xs"
                          onClick={() => {
                            setCaptureShortcutInput(preset)
                            void applyCaptureShortcut(preset)
                          }}
                        >
                          <Kbd keys={preset} />
                        </Button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-separator pt-2">
                    <span className="text-caption text-tertiary">
                      点「录制」后按组合键，Esc 取消
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button variant="primary" size="xs"
                        onClick={() => void applyCaptureShortcut(captureShortcutInput.trim() || DEFAULT_CAPTURE_SHORTCUT)}>
                        应用手输
                      </Button>
                      <Button
                        variant="plain"
                        size="xs"
                        onClick={() => {
                          setRecordingShortcut(false)
                          setCaptureShortcutInput(DEFAULT_CAPTURE_SHORTCUT)
                          void applyCaptureShortcut(DEFAULT_CAPTURE_SHORTCUT)
                        }}
                      >
                        恢复默认
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Active Screen Pins Management */}
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <div data-guide-target="active-pins" className="flex items-center gap-1.5 text-footnote font-semibold text-primary">
                  <Pin className="h-3.5 w-3.5 text-accent" strokeWidth={2} />
                  <span>当前固定在屏幕的贴图</span>
                  <span className="rounded-full bg-subtle px-1.5 py-0.5 text-caption tabular-nums text-secondary">
                    {pins.length}
                  </span>
                </div>
                {pins.length > 0 && (
                  <div className="flex items-center gap-1">
                    <Button
                      variant="plain"
                      size="xs"
                      onClick={() => void window.api.toggleAllPinWindowsVisible()}
                      icon={
                        anyPinVisible ? (
                          <EyeOff className="h-3.5 w-3.5" strokeWidth={1.75} />
                        ) : (
                          <Eye className="h-3.5 w-3.5" strokeWidth={1.75} />
                        )
                      }
                    >
                      {anyPinVisible ? '隐藏全部' : '显示全部'}
                    </Button>
                    <Button
                      variant="danger"
                      size="xs"
                      onClick={() => void window.api.closeAllPinWindows()}
                      icon={<Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />}
                    >
                      全部关闭
                    </Button>
                  </div>
                )}
              </div>

              {pins.length === 0 ? (
                <div className="rounded-lg border border-dashed border-separator px-4 py-4 text-center text-caption text-tertiary">
                  暂无贴图，截图后按 T 即可置顶显示
                </div>
              ) : (
                <div className="mv-sheet-grid-2 gap-2">
                  {pins.map((pin) => (
                    <div key={pin.id} className="mv-card flex items-center gap-2.5 p-2 min-w-0">
                      <button
                        type="button"
                        data-composite-row="true"
                        onClick={() => void window.api.focusPinWindow(pin.id)}
                        title="点击聚焦该贴图"
                        className="h-12 w-16 shrink-0 overflow-hidden rounded-md border border-separator bg-subtle"
                      >
                        <img
                          src={pin.thumbnailDataUrl}
                          alt="贴图缩略图"
                          className="h-full w-full object-cover"
                        />
                      </button>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 text-caption font-medium text-primary">
                          <span className="shrink-0 whitespace-nowrap tabular-nums">{Math.round(pin.zoom * 100)}%</span>
                          <span className="shrink-0 text-tertiary">·</span>
                          <span className="shrink-0 whitespace-nowrap tabular-nums text-secondary">
                            透明度 {Math.round(pin.opacity * 100)}%
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          {pin.collapsed && (
                            <span className="shrink-0 whitespace-nowrap rounded-sm bg-subtle px-1 py-0.5 text-caption text-secondary">
                              已折叠
                            </span>
                          )}
                          {pin.clickThrough && (
                            <span className="shrink-0 whitespace-nowrap rounded-sm bg-warning/15 px-1 py-0.5 text-caption text-warning">
                              鼠标穿透
                            </span>
                          )}
                          {!pin.visible && (
                            <span className="shrink-0 whitespace-nowrap rounded-sm bg-subtle px-1 py-0.5 text-caption text-tertiary">
                              已隐藏
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <IconButton
                          size="xs"
                          label="二次标注编辑"
                          onClick={async () => {
                            const detail = await window.api.getPinDetail(pin.id)
                            if (detail) {
                              loadIntoCanvas({
                                dataUrl: detail.dataUrl,
                                width: detail.width,
                                height: detail.height,
                                editingPinId: detail.id
                              })
                            }
                          }}
                        >
                          <Pencil strokeWidth={1.75} />
                        </IconButton>
                        <IconButton
                          size="xs"
                          active={pin.clickThrough}
                          label={pin.clickThrough ? '取消鼠标穿透' : '开启鼠标穿透'}
                          onClick={() =>
                            void window.api.setPinClickThrough(pin.id, !pin.clickThrough)
                          }
                        >
                          <Ghost strokeWidth={1.75} />
                        </IconButton>
                        <IconButton
                          size="xs"
                          danger
                          label="关闭此贴图"
                          onClick={() => void window.api.closePinWindow(pin.id)}
                        >
                          <X strokeWidth={2} />
                        </IconButton>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Recent Session Screenshots */}
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-footnote font-semibold text-primary">
                  最近截图（{history.length}）
                </span>
                {history.length > 0 && (
                  <Button
                    variant="plain"
                    size="xs"
                    onClick={() => void window.api.clearScreenshotHistory()}
                    icon={<RotateCcw className="h-3 w-3" strokeWidth={1.75} />}
                  >
                    清空
                  </Button>
                )}
              </div>

              {history.length === 0 ? (
                <div className="rounded-lg border border-dashed border-separator px-4 py-4 text-center text-caption text-tertiary">
                  暂无记录，可拖入或 {MOD_LABEL}V 粘贴图片
                </div>
              ) : (
                <div className="mv-sheet-grid-3 gap-2.5">
                  {history.map((item) => (
                    <div key={item.id} className="mv-card overflow-hidden p-1.5 min-w-0">
                      <button
                        type="button"
                        data-composite-row="true"
                        onClick={() =>
                          loadIntoCanvas({
                            dataUrl: item.dataUrl,
                            width: item.width,
                            height: item.height
                          })
                        }
                        title="点击进入标注编辑"
                        className="block aspect-video w-full overflow-hidden rounded-md bg-subtle"
                      >
                        <img
                          src={item.thumbnailDataUrl || item.dataUrl}
                          alt="历史截图"
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover"
                        />
                      </button>
                      <div className="mt-1.5 flex items-center justify-between gap-1 min-w-0">
                        <span className="min-w-0 truncate text-caption tabular-nums text-tertiary">
                          {item.width}×{item.height}
                        </span>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <IconButton size="xs" label="收入万能收纳盒" onClick={() => void stashImage(item.dataUrl)}>
                            <Plus strokeWidth={1.75}/>
                          </IconButton>
                          <IconButton size="xs" label="去美化" onClick={() => void beautify(item.dataUrl)}>
                            <ImagePlus strokeWidth={1.75}/>
                          </IconButton>
                          <IconButton
                            size="xs"
                            label="复制到剪贴板"
                            onClick={() => void handleCopyDataUrl(item.dataUrl)}
                          >
                            <Copy strokeWidth={1.75} />
                          </IconButton>
                          {hasActiveNote && (
                            <IconButton
                              size="xs"
                              label="插入当前笔记"
                              onClick={() => void handleInsertDataUrlToNote(item.dataUrl)}
                            >
                              <FilePlus2 strokeWidth={1.75} />
                            </IconButton>
                          )}
                          <IconButton
                            size="xs"
                            label="固定到屏幕"
                            onClick={async () => {
                              const pinned = await window.api.pinScreenshotImage({
                                dataUrl: item.dataUrl,
                                width: item.width,
                                height: item.height
                              })
                              if (pinned) onToast?.('已固定到屏幕置顶显示', 'success')
                            }}
                          >
                            <Pin strokeWidth={1.75} />
                          </IconButton>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </Sheet>
  )
}
