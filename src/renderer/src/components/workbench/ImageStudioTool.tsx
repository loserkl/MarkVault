import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ClipboardPaste, Copy, Download, FileUp, Image as ImageIcon, NotebookPen } from 'lucide-react'
import { isImageRenderFresh } from '@shared/waveEBuiltinHelpers'
import { Button, SegmentedControl, Slider, Switch, TextField } from '../../ui'
import { imageUrlToBlob } from './imageUtils'
import {
  downloadLocalFile,
  formatByteCount,
  formatWorkbenchError,
  WorkbenchErrorBanner,
  WorkbenchLayout,
  type WorkbenchToolProps
} from './WorkbenchLayout'

type OutputFormat = 'image/webp' | 'image/jpeg' | 'image/png'

const EXT_BY_MIME: Record<OutputFormat, string> = {
  'image/webp': 'webp',
  'image/jpeg': 'jpg',
  'image/png': 'png'
}

const MAX_FILE_BYTES = 20 * 1024 * 1024
const MAX_IMAGE_PIXELS = 16 * 1024 * 1024
const MAX_IMAGE_SIDE = 8192

interface ImageSource {
  token: number
  bitmap: ImageBitmap
  originalUrl: string
  name: string
  bytes: number
}

export default function ImageStudioTool(tool: WorkbenchToolProps) {
  const [source, setSource] = useState<ImageSource | null>(null)
  const [reading, setReading] = useState(false)
  const [format, setFormat] = useState<OutputFormat>('image/webp')
  const [quality, setQuality] = useState(82)
  const [scalePct, setScalePct] = useState('100')
  const [watermarkText, setWatermarkText] = useState('')
  const [watermarkTiled, setWatermarkTiled] = useState(true)
  const settings = useMemo(() => ({ format, quality, scalePct, watermarkText, watermarkTiled }),
    [format, quality, scalePct, watermarkText, watermarkTiled])
  const settingsKey = useMemo(
    () => `${format}|${quality}|${scalePct}|${watermarkText}|${watermarkTiled ? 1 : 0}`,
    [format, quality, scalePct, watermarkText, watermarkTiled]
  )
  const [output, setOutput] = useState<{ blob: Blob; width: number; height: number; sourceToken: number; settingsKey: string; source: ImageSource; settings: typeof settings } | null>(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [previewSide, setPreviewSide] = useState<'processed' | 'original'>('processed')
  const [zoom100, setZoom100] = useState(false)
  const [insertingNote, setInsertingNote] = useState(false)
  const [error, setError] = useState('')
  const [renderError, setRenderError] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const sourceRef = useRef<ImageSource | null>(null)
  const generation = useRef(0)

  useEffect(() => () => {
    generation.current++
    if (sourceRef.current) {
      sourceRef.current.bitmap.close()
      URL.revokeObjectURL(sourceRef.current.originalUrl)
    }
  }, [])

  const loadFile = useCallback(async (file: File) => {
    const request = ++generation.current
    setError('')
    setReading(true)
    try {
      if (!file.size || file.size > MAX_FILE_BYTES) throw new Error('请选择 20 MiB 以内的图片')
      const bitmap = await createImageBitmap(file).catch(() => { throw new Error('无法读取图片，请选择有效的图片文件') })
      if (generation.current !== request) {
        bitmap.close()
        return
      }
      if (bitmap.width > MAX_IMAGE_SIDE || bitmap.height > MAX_IMAGE_SIDE || bitmap.width * bitmap.height > MAX_IMAGE_PIXELS) {
        bitmap.close()
        throw new Error('图片过大，请先缩小至 1600 万像素以内，且边长不超过 8192 像素')
      }
      const originalUrl = URL.createObjectURL(file)
      const next: ImageSource = {
        token: request,
        bitmap,
        originalUrl,
        name: file.name.replace(/\.[^.]+$/, '') || 'image',
        bytes: file.size
      }
      if (sourceRef.current) {
        sourceRef.current.bitmap.close()
        URL.revokeObjectURL(sourceRef.current.originalUrl)
      }
      sourceRef.current = next
      setPreviewSide('processed')
      setZoom100(false)
      setSource(next)
    } catch (err) {
      if (generation.current === request) setError(formatWorkbenchError(err, '读取图片失败'))
    } finally {
      if (generation.current === request) setReading(false)
    }
  }, [])

  const pasteFromSystemClipboard = useCallback(async () => {
    try {
      const item = await window.api.readWorkbenchClipboard?.(true)
      if (!item || item.kind !== 'image') {
        tool.onToast('剪贴板中暂无图片', 'info')
        return
      }
      const blob = imageUrlToBlob(item.value)
      const file = new File([blob], `clipboard-${Date.now()}.png`, { type: blob.type || 'image/png' })
      await loadFile(file)
    } catch (err) {
      setError(formatWorkbenchError(err, '读取剪贴板图片失败'))
    }
  }, [loadFile, tool])

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const item = Array.from(event.clipboardData?.items ?? []).find(entry => entry.type.startsWith('image/'))
      const file = item?.getAsFile()
      if (file) {
        event.preventDefault()
        void loadFile(file)
        return
      }
      if (!event.clipboardData?.getData('text/plain')) {
        event.preventDefault()
        void pasteFromSystemClipboard()
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [loadFile, pasteFromSystemClipboard])

  useEffect(() => {
    setRenderError('')
    if (!source) { setOutput(null); return }
    let active = true
    const timer = window.setTimeout(() => {
      const { bitmap } = source
      if (sourceRef.current !== source) return
      const targetW = Math.max(1, Math.round(bitmap.width * Number(scalePct) / 100))
      const targetH = Math.max(1, Math.round(bitmap.height * Number(scalePct) / 100))
      const canvas = document.createElement('canvas')
      canvas.width = targetW
      canvas.height = targetH
      try {
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error('无法创建图片画布')
        if (format === 'image/jpeg') {
          ctx.fillStyle = 'white'
          ctx.fillRect(0, 0, targetW, targetH)
        }
        ctx.drawImage(bitmap, 0, 0, targetW, targetH)

        const wm = watermarkText.trim()
        if (wm) {
          ctx.save()
          const fontSize = Math.max(14, Math.round(Math.min(targetW, targetH) * 0.042))
          ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`
          ctx.fillStyle = 'rgba(148, 163, 184, 0.34)'
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          if (watermarkTiled) {
            const stepX = Math.max(160, ctx.measureText(wm).width + 90)
            const stepY = Math.max(110, fontSize * 4.2)
            ctx.translate(targetW / 2, targetH / 2)
            ctx.rotate(-Math.PI / 6)
            const span = Math.hypot(targetW, targetH)
            for (let y = -span / 2; y <= span / 2; y += stepY) {
              for (let x = -span / 2; x <= span / 2; x += stepX) {
                ctx.fillText(wm, x, y)
              }
            }
          } else {
            ctx.textAlign = 'right'
            ctx.textBaseline = 'bottom'
            ctx.fillText(wm, targetW - 20, targetH - 16)
          }
          ctx.restore()
        }

        canvas.toBlob((blob) => {
          if (!active) return
          if (!blob || blob.type !== format) {
            setRenderError('无法导出所选格式，请尝试其他格式或减小尺寸')
            return
          }
          setOutput({
            blob,
            width: targetW,
            height: targetH,
            sourceToken: source.token,
            settingsKey,
            source,
            settings
          })
        }, format, format === 'image/png' ? undefined : quality / 100)
      } catch (err) {
        setRenderError(formatWorkbenchError(err, '处理图片失败'))
      } finally {
        canvas.width = canvas.height = 0
      }
    }, 120)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [source, settings, settingsKey, format, quality, scalePct, watermarkText, watermarkTiled])

  const preview = output?.sourceToken === source?.token ? output : null
  const result = !reading && source && isImageRenderFresh(preview, source.token, settingsKey) ? preview : null
  useEffect(() => {
    if (!preview) { setPreviewUrl(''); return }
    const url = URL.createObjectURL(preview.blob)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [preview])

  const reset = () => {
    generation.current++
    if (sourceRef.current) {
      sourceRef.current.bitmap.close()
      URL.revokeObjectURL(sourceRef.current.originalUrl)
    }
    sourceRef.current = null
    setSource(null)
    setReading(false)
    setError('')
  }

  const insertAsAttachment = async () => {
    if (!result || insertingNote) return
    if (!tool.hasActiveNote) {
      tool.onToast('请先在主窗口打开一篇可编辑的笔记', 'info')
      return
    }
    setInsertingNote(true)
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(new Error('读取处理后图片失败'))
        reader.readAsDataURL(result.blob)
      })
      const base64 = dataUrl.includes(',') ? dataUrl.slice(dataUrl.indexOf(',') + 1) : dataUrl
      const ext = EXT_BY_MIME[result.settings.format]
      const fileName = `${result.source.name}-${result.width}x${result.height}.${ext}`
      const res = await window.api.insertPluginWithAttachments({
        requestId: `img-studio-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        markdownTemplate: `![${result.source.name} (${result.width}×${result.height})]({{IMG_0}})\n`,
        attachments: [
          {
            placeholder: '{{IMG_0}}',
            dataBase64: base64,
            fileName,
            mimeType: result.settings.format
          }
        ]
      })
      if (res.ok) {
        tool.onToast(
          tool.activeNoteTitle
            ? `已作为附件插入《${tool.activeNoteTitle}》（原图未改动）`
            : '已作为附件插入当前笔记（原图未改动）',
          'success'
        )
      } else {
        tool.onToast(res.error || '插入附件失败，结果已保留', 'info')
      }
    } catch (err) {
      tool.onToast(formatWorkbenchError(err, '插入附件失败'), 'error')
    } finally {
      setInsertingNote(false)
    }
  }

  const copyImage = async () => {
    if (!result) return
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(new Error('图片读取失败'))
        reader.readAsDataURL(result.blob)
      })
      if (typeof window.api.writeWorkbenchImage === 'function') {
        const ok = await window.api.writeWorkbenchImage(dataUrl)
        if (!ok) throw new Error('写入剪贴板失败')
      } else {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': result.blob })])
      }
      tool.onToast('已复制图片到剪贴板', 'success')
    } catch {
      tool.onToast('复制图片失败', 'error')
    }
  }

  const copyBase64 = async () => {
    if (!result) return
    try {
      const data = new Promise<Blob>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(new Blob([String(reader.result)], { type: 'text/plain' }))
        reader.onerror = () => reject(new Error('图片读取失败'))
        reader.readAsDataURL(result.blob)
      })
      // Keep the clipboard call in the click's activation window on macOS.
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': data })])
      tool.onToast('已复制 Base64 Data URL', 'success')
    } catch {
      tool.onToast('复制失败', 'error')
    }
  }

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="图片压缩工坊"
      subtitle="压缩、缩放、格式转换与文字水印"
      icon={<ImageIcon className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      headerActions={
        <SegmentedControl<OutputFormat>
          size="sm"
          value={format}
          onChange={setFormat}
          options={[
            { value: 'image/webp', label: 'WebP' },
            { value: 'image/jpeg', label: 'JPEG' },
            { value: 'image/png', label: 'PNG 无损' }
          ]}
        />
      }
      toolbar={
        <div className="w-full flex flex-wrap items-center gap-2.5">
          <input ref={inputRef} type="file" accept="image/*" className="hidden" onChange={event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void loadFile(file)
          }} />
          <Button size="sm" variant="primary" icon={<FileUp className="w-3.5 h-3.5" strokeWidth={1.75} />} onClick={() => inputRef.current?.click()}>
            选择图片
          </Button>
          <Button size="sm" variant="secondary" icon={<ClipboardPaste className="w-3.5 h-3.5" strokeWidth={1.75} />} onClick={() => void pasteFromSystemClipboard()}>
            粘贴剪贴板
          </Button>
          <Button size="sm" variant="plain" disabled={!source && !reading} onClick={reset}>清空</Button>

          {format !== 'image/png' && (
            <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-2 text-caption text-secondary">
              <span>质量</span>
              <Slider
                min={10}
                max={100}
                value={quality}
                onChange={(e) => setQuality(Number(e.target.value))}
                className="w-24"
              />
              <span className="font-mono text-primary w-9 text-right tabular-nums">{quality}%</span>
            </label>
          )}

          <SegmentedControl<string>
            size="sm"
            label="输出尺寸"
            value={scalePct}
            onChange={setScalePct}
            options={[
              { value: '100', label: '原尺寸' },
              { value: '75', label: '75%' },
              { value: '50', label: '50%' },
              { value: '25', label: '25%' }
            ]}
          />

          <div className="flex flex-wrap items-center gap-2 ml-auto">
            <TextField
              controlSize="sm"
              aria-label="文字水印"
              maxLength={100}
              value={watermarkText}
              onChange={(e) => setWatermarkText(e.target.value)}
              placeholder="可选：文字水印（如 内部资料）"
              className="w-44"
            />
            {watermarkText.trim() && (
              <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 text-caption text-secondary cursor-pointer">
                <Switch checked={watermarkTiled} onChange={setWatermarkTiled} ariaLabel="平铺水印" />
                <span>平铺</span>
              </label>
            )}
          </div>
        </div>
      }
      statusBar={result && source ? (
        <span>
          {source.bitmap.width}×{source.bitmap.height} · {formatByteCount(source.bytes)}
          {' → '}{result.width}×{result.height} · {formatByteCount(result.blob.size)}
          {result.blob.size < source.bytes && ` · 减少 ${Math.round((1 - result.blob.size / source.bytes) * 100)}%`}
        </span>
      ) : (
        <span role="status">{reading ? '正在读取图片…' : source && !renderError ? '正在生成预览…' : '支持选择、拖入或粘贴图片'}</span>
      )}
      actions={<>
        <Button size="sm" variant="secondary" disabled={!result} icon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />} onClick={() => void copyImage()}>
          复制图片
        </Button>
        <Button size="sm" variant="plain" disabled={!result} icon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />} onClick={() => void copyBase64()}>
          复制 Base64
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={!result || !tool.hasActiveNote || insertingNote}
          loading={insertingNote}
          icon={<NotebookPen className="w-3.5 h-3.5" strokeWidth={1.75} />}
          onClick={() => void insertAsAttachment()}
          title={tool.hasActiveNote ? '将当前已编码的新图作为笔记附件插入（不覆盖原文件）' : '请先在主窗口打开一篇可编辑笔记'}
        >
          {tool.activeNoteTitle ? `作为附件插入《${tool.activeNoteTitle}》` : '作为附件插入笔记'}
        </Button>
        <Button size="sm" variant="primary" disabled={!result}
          icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
          onClick={() => result && downloadLocalFile(result.blob, `${result.source.name}.${EXT_BY_MIME[result.settings.format]}`)}>
          下载图片
        </Button>
      </>}
    >
      <WorkbenchErrorBanner
        error={error || renderError}
        onDismiss={() => {
          setError('')
          setRenderError('')
        }}
      />
      <div
        className="flex-1 min-h-0 flex items-center justify-center p-5 overflow-auto mv-thin-scroll bg-sidebar/30"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) e.preventDefault()
        }}
        onDrop={(e) => {
          const f = e.dataTransfer.files?.[0]
          if (f) {
            e.preventDefault()
            void loadFile(f)
          }
        }}
      >
        {source && preview && previewUrl ? (
          <div className="flex flex-col items-center gap-3 max-w-full">
            <div className="flex flex-wrap items-center justify-center gap-2">
              <SegmentedControl<'processed' | 'original'>
                size="sm"
                value={previewSide}
                onChange={setPreviewSide}
                options={[
                  { value: 'processed', label: result ? `处理后 (${result.width}×${result.height})` : '重新编码中…' },
                  { value: 'original', label: `原图 (${source.bitmap.width}×${source.bitmap.height})` }
                ]}
              />
              <Button
                size="xs"
                variant={zoom100 ? 'primary' : 'secondary'}
                onClick={() => setZoom100((v) => !v)}
              >
                {zoom100 ? '100% 原像素' : '适应窗口'}
              </Button>
            </div>
            <img
              src={previewSide === 'original' ? source.originalUrl : previewUrl}
              alt={previewSide === 'original' ? '原图预览' : '处理后预览'}
              className={`${zoom100 ? 'max-w-none' : 'max-h-[56vh] max-w-full object-contain'} rounded-xl border border-separator-strong shadow-card ${
                format === 'image/png' ? 'mv-thumb-checker' : 'bg-window'
              }`}
            />
          </div>
        ) : (
          <div className="text-center space-y-2 text-secondary">
            <ImageIcon className="w-10 h-10 mx-auto opacity-35" strokeWidth={1.75} />
            <p className="text-body font-medium text-primary">{reading ? '正在读取图片…' : source ? (renderError || '正在生成预览…') : '拖入图片，或从剪贴板粘贴'}</p>
            <p className="text-caption text-tertiary">{!source && !reading && '可选择 PNG、JPEG 或 WebP，支持等比缩放与文字水印'}</p>
          </div>
        )}
      </div>
    </WorkbenchLayout>
  )
}
