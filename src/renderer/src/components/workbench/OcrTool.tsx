import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Camera,
  Clipboard,
  Crop,
  Download,
  Eye,
  FileUp,
  RotateCcw,
  RotateCw,
  ScanText,
  Sparkles,
  Trash2,
  Undo2
} from 'lucide-react'
import type { OcrRegion } from '@shared/workbenchTypes'
import { Button, IconButton, SegmentedControl, Select, Switch } from '../../ui'
import { registerMemoryCache } from '../../utils/cacheRegistry'
import { cropImageDataUrl, imageFileToPng, rotateImageDataUrl } from './imageUtils'
import { SplitPane } from './SplitPane'
import {
  downloadLocalFile,
  formatWorkbenchError,
  PaneHeader,
  TextResultActions,
  WorkbenchLayout,
  workbenchFlushEditorClass,
  type WorkbenchToolProps
} from './WorkbenchLayout'

const MAX_OCR_HISTORY_ITEMS = 4
const MAX_OCR_HISTORY_TOTAL_CHARS = 12_000_000

interface OcrHistoryItem {
  id: string
  image: string
  originalImage: string
  text: string
  table: string
  regions: OcrRegion[]
  elapsedMs: number
  createdAt: number
}

function estimateOcrHistoryItemChars(item: OcrHistoryItem): number {
  const origExtra = item.originalImage && item.originalImage !== item.image ? item.originalImage.length : 0
  return item.image.length + origExtra + item.text.length + item.table.length
}

function trimOcrHistory(items: readonly OcrHistoryItem[]): OcrHistoryItem[] {
  const kept: OcrHistoryItem[] = []
  let totalChars = 0
  for (const item of items) {
    if (kept.length >= MAX_OCR_HISTORY_ITEMS) {
      break
    }
    const itemChars = estimateOcrHistoryItemChars(item)
    if (kept.length > 0 && totalChars + itemChars > MAX_OCR_HISTORY_TOTAL_CHARS) {
      continue
    }
    totalChars += itemChars
    kept.push(item)
  }
  return kept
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
  const [mode, setMode] = useState<'text' | 'markdown' | 'table'>('text')
  const [busy, setBusy] = useState(false)
  const [reading, setReading] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [elapsedMs, setElapsedMs] = useState(0)
  const [error, setError] = useState('')
  const [history, setHistory] = useState<OcrHistoryItem[]>([])

  // Interactive crop state (normalized 0..1)
  const [cropMode, setCropMode] = useState(false)
  const [cropRect, setCropRect] = useState<{ x: number; y: number; width: number; height: number } | null>(null)
  const cropStartRef = useRef<{ x: number; y: number } | null>(null)
  const imgBoxRef = useRef<HTMLDivElement | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const sequence = useRef(0)
  const running = useRef(false)
  const autoRecognizeRef = useRef(autoRecognize)
  autoRecognizeRef.current = autoRecognize
  const languageRef = useRef(language)
  languageRef.current = language
  const historyRef = useRef(history)
  historyRef.current = history
  const activeImageRef = useRef(image)
  activeImageRef.current = image

  useEffect(() => {
    const unregister = registerMemoryCache({
      id: 'workbench-ocr-history',
      label: 'OCR 识别历史图片',
      getStats: () => {
        const items = historyRef.current
        const approxBytes = items.reduce((sum, item) => sum + estimateOcrHistoryItemChars(item), 0)
        return { entries: items.length, approxBytes }
      },
      trim: (trimMode) => {
        if (trimMode === 'deep') {
          setHistory([])
          return
        }
        setHistory((prev) => {
          if (prev.length <= 1) {
            return prev
          }
          const active = prev.find((h) => h.image === activeImageRef.current)
          return active ? [active] : prev.slice(0, 1)
        })
      }
    })
    return () => {
      unregister()
      sequence.current++
      if (running.current) {
        void window.api.cancelWorkbenchJob().catch(() => undefined)
      }
    }
  }, [])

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
        setRegions(res.regions ?? [])
        if (!res.text) {
          setError('未检测到文字，可尝试旋转或框选裁剪目标区域后重试')
        } else {
          const item: OcrHistoryItem = {
            id: `ocr-${Date.now()}`,
            image: targetImg,
            originalImage: targetOrigImg,
            text: res.text,
            table: res.table,
            regions: res.regions ?? [],
            elapsedMs: ms,
            createdAt: Date.now()
          }
          setHistory((prev) => trimOcrHistory([item, ...prev.filter((h) => h.image !== targetImg)]))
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
    []
  )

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

  const activeOutput = mode === 'text' ? text : mode === 'markdown' ? markdownTable : table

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
        <div className="shrink-0 px-3 py-1.5 bg-accent-soft/60 border-b border-accent/20 flex items-center justify-between gap-2 text-caption">
          <span className="text-primary">在图片上拖拽框选需要识别的局部区域</span>
          <div className="flex items-center gap-1.5">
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
                {regions.map((reg, idx) => (
                  <button
                    key={idx}
                    type="button"
                    data-composite-row
                    title={`点击复制：${reg.text}`}
                    onClick={() =>
                      void navigator.clipboard
                        .writeText(reg.text)
                        .then(
                          () => tool.onToast(`已复制「${reg.text.slice(0, 28)}」`, 'success'),
                          () => tool.onToast('复制失败', 'error')
                        )
                    }
                    style={{
                      left: `${reg.x * 100}%`,
                      top: `${reg.y * 100}%`,
                      width: `${reg.width * 100}%`,
                      height: `${reg.height * 100}%`
                    }}
                    className="absolute pointer-events-auto border border-accent/50 bg-accent/10 hover:bg-accent/30 hover:border-accent rounded-sm transition-colors duration-[var(--mv-dur-fast)]"
                  />
                ))}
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
            className="w-full h-full min-h-[220px] rounded-xl border-2 border-dashed border-separator-strong hover:border-accent/60 hover:bg-accent-soft/20 flex flex-col items-center justify-center gap-2.5 text-secondary transition-colors duration-[var(--mv-dur-fast)]"
          >
            <Camera className="w-8 h-8 text-accent/70" strokeWidth={1.75} />
            <div className="text-footnote font-medium text-primary">直接 ⌘V 粘贴截图、拖入图片或点击选择</div>
            <div className="text-caption text-tertiary">导入后自动本地 Vision 识别，支持表格提取与局部裁剪</div>
          </button>
        )}
      </div>

      {/* Session history thumbnails */}
      {history.length > 1 && (
        <div className="shrink-0 px-3 py-1.5 border-t border-separator/70 bg-list/40 flex items-center gap-1.5 overflow-x-auto mv-thin-scroll">
          <span className="text-caption text-tertiary shrink-0">近期:</span>
          {history.map((item) => (
            <button
              key={item.id}
              type="button"
              data-composite-row
              onClick={() => {
                setImage(item.image)
                setOriginalImage(item.originalImage)
                setRawText(item.text)
                setText(item.text)
                setTable(item.table)
                setRegions(item.regions)
                setElapsedMs(item.elapsedMs)
                setCropMode(false)
              }}
              className={`h-9 w-12 shrink-0 rounded-md overflow-hidden border transition-colors duration-[var(--mv-dur-fast)] ${
                image === item.image ? 'border-accent ring-1 ring-accent' : 'border-separator opacity-75 hover:opacity-100'
              }`}
            >
              <img src={item.image} alt="历史截图" className="w-full h-full object-cover" />
            </button>
          ))}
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
              {text.length} 字{elapsedMs ? ` · ${elapsedMs} ms` : ''}
            </span>
          ) : null
        }
        actions={
          <SegmentedControl<'text' | 'markdown' | 'table'>
            value={mode}
            onChange={setMode}
            options={[
              { value: 'text', label: '纯文本' },
              { value: 'markdown', label: 'MD 表格' },
              { value: 'table', label: '表格视图' }
            ]}
          />
        }
      />

      {mode === 'text' && (
        <div className="shrink-0 px-3 py-1.5 border-b border-separator/60 bg-list/30 flex items-center gap-1 flex-wrap">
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

      {mode === 'table' ? (
        tableMatrix.length > 0 ? (
          <div className="flex-1 min-h-0 overflow-auto mv-thin-scroll bg-window p-2">
            <table className="w-full border-collapse text-caption">
              <tbody>
                {tableMatrix.map((row, ri) => (
                  <tr key={ri} className={ri === 0 ? 'bg-list/60 font-semibold' : 'hover:bg-hover/30'}>
                    {row.map((cell, ci) => (
                      <td key={ci} className="border border-separator/70 p-0">
                        <input
                          type="text"
                          value={cell}
                          onChange={(e) => updateTableCell(ri, ci, e.target.value)}
                          className="w-full px-2 py-1.5 bg-transparent text-primary focus:outline-none focus:bg-accent-soft/40"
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
            识别含表格的图片后可在此直接编辑单元格并导出 CSV / Markdown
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
          placeholder={busy ? '正在本地识别文字…' : mode === 'text' ? '识别结果会显示在这里，支持直接修改和一键排版' : '自动转换为 Markdown 表格，可直接插入当前笔记'}
        />
      )}
    </div>
  )

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="OCR 文字识别"
      subtitle="离线系统视觉引擎、Live Text 点击取词、裁剪旋转与 Markdown 表格"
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
            <label className="inline-flex items-center gap-1.5 text-caption text-secondary cursor-pointer select-none">
              <Switch checked={autoRecognize} onChange={setAutoRecognize} ariaLabel="导入自动识别" />
              <span>导入自动识别</span>
            </label>
          </div>

          <div className="flex items-center gap-1.5">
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
                setError('')
              }}
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          </div>
        </div>
      }
      statusBar={
        <>
          <span>{busy ? '正在识别文字…' : reading ? '正在读取图片…' : '全本地离线识别 · 点击左侧识别框可单独复制该行'}</span>
        </>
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
                downloadLocalFile(new Blob([text], { type: 'text/plain;charset=utf-8' }), 'OCR.txt')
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
      {error && (
        <div role="alert" className="shrink-0 bg-danger-soft text-danger px-3.5 py-2 text-caption border-b border-danger/20">
          {error}
        </div>
      )}
      <SplitPane storageKey="mv:split:ocr" defaultRatio={48} first={leftImagePane} second={rightOutputPane} />
    </WorkbenchLayout>
  )
}
