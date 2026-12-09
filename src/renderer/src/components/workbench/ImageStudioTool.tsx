import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Copy, Download, FileUp, Image as ImageIcon } from 'lucide-react'
import { Button, SegmentedControl, Switch, TextField } from '../../ui'
import { imageUrlToBlob } from './imageUtils'
import {
  downloadLocalFile,
  formatByteCount,
  formatWorkbenchError,
  WorkbenchLayout,
  type WorkbenchToolProps
} from './WorkbenchLayout'

type OutputFormat = 'image/webp' | 'image/jpeg' | 'image/png'

const EXT_BY_MIME: Record<OutputFormat, string> = {
  'image/webp': 'webp',
  'image/jpeg': 'jpg',
  'image/png': 'png'
}

export default function ImageStudioTool(tool: WorkbenchToolProps) {
  const [sourceUrl, setSourceUrl] = useState('')
  const [sourceName, setSourceName] = useState('image')
  const [sourceBytes, setSourceBytes] = useState(0)
  const [natSize, setNatSize] = useState<{ w: number; h: number } | null>(null)

  const [format, setFormat] = useState<OutputFormat>('image/webp')
  const [quality, setQuality] = useState(82)
  const [scalePct, setScalePct] = useState('100')
  const [watermarkText, setWatermarkText] = useState('')
  const [watermarkTiled, setWatermarkTiled] = useState(true)

  const [outputUrl, setOutputUrl] = useState('')
  const [outputBytes, setOutputBytes] = useState(0)
  const [outSize, setOutSize] = useState<{ w: number; h: number } | null>(null)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [error, setError] = useState('')
  const imgRef = useRef<HTMLImageElement | null>(null)

  const loadFile = useCallback((file: File) => {
    setError('')
    setSourceName(file.name.replace(/\.[^.]+$/, '') || 'image')
    setSourceBytes(file.size)
    const reader = new FileReader()
    reader.onload = () => {
      const url = typeof reader.result === 'string' ? reader.result : ''
      if (!url) return
      const img = new Image()
      img.onload = () => {
        imgRef.current = img
        setNatSize({ w: img.naturalWidth || img.width, h: img.naturalHeight || img.height })
        setSourceUrl(url)
      }
      img.onerror = () => setError('无法解码该图片文件')
      img.src = url
    }
    reader.onerror = () => setError('读取文件失败')
    reader.readAsDataURL(file)
  }, [])

  // Support direct Cmd+V / Ctrl+V image paste anywhere in the plugin
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items
      if (!items) return
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile()
          if (f) {
            e.preventDefault()
            loadFile(f)
            tool.onToast('已从剪贴板载入图片', 'success')
            break
          }
        }
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [loadFile, tool])

  // Re-render processed image whenever parameters change
  useEffect(() => {
    const img = imgRef.current
    if (!img || !natSize) return
    const ratio = Math.max(0.1, Math.min(2, (Number(scalePct) || 100) / 100))
    const targetW = Math.max(1, Math.round(natSize.w * ratio))
    const targetH = Math.max(1, Math.round(natSize.h * ratio))
    const canvas = document.createElement('canvas')
    canvas.width = targetW
    canvas.height = targetH
    try {
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      if (format === 'image/jpeg') {
        ctx.fillStyle = 'rgb(255, 255, 255)'
        ctx.fillRect(0, 0, targetW, targetH)
      }
      ctx.drawImage(img, 0, 0, targetW, targetH)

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

      const q = format === 'image/png' ? undefined : Math.max(0.1, Math.min(1, quality / 100))
      const dataUrl = canvas.toDataURL(format, q)
      const comma = dataUrl.indexOf(',')
      const approxBytes = comma >= 0 ? Math.round(((dataUrl.length - comma - 1) * 3) / 4) : 0
      setOutputUrl(dataUrl)
      setOutputBytes(approxBytes)
      setOutSize({ w: targetW, h: targetH })
    } catch (err) {
      setError(formatWorkbenchError(err, '处理图片失败'))
    } finally {
      canvas.width = 0
      canvas.height = 0
    }
  }, [format, natSize, quality, scalePct, sourceUrl, watermarkText, watermarkTiled])

  const savingsPct =
    sourceBytes > 0 && outputBytes > 0
      ? Math.round(((sourceBytes - outputBytes) / sourceBytes) * 100)
      : 0

  const copyText = async (text: string, key: string, msg: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedKey(key)
      tool.onToast(msg, 'success')
      window.setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 1000)
    } catch {
      tool.onToast('复制失败', 'error')
    }
  }

  return (
    <WorkbenchLayout
      {...tool}
      title="图片压缩工坊"
      subtitle="纯本地离线压缩、PNG/JPEG/WebP 互转、等比缩放、平铺防泄密水印与 Base64 导出"
      icon={<ImageIcon className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      headerActions={
        <SegmentedControl<OutputFormat>
          value={format}
          onChange={setFormat}
          options={[
            { value: 'image/webp', label: 'WebP (最小)' },
            { value: 'image/jpeg', label: 'JPEG' },
            { value: 'image/png', label: 'PNG 无损' }
          ]}
        />
      }
      toolbar={
        <div className="w-full flex flex-wrap items-center gap-3">
          <label className="inline-flex">
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) loadFile(f)
              }}
            />
            <span className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-accent text-on-ink text-caption font-medium cursor-pointer">
              <FileUp className="w-3.5 h-3.5" strokeWidth={1.75} />
              选择图片（或直接 ⌘V 粘贴）
            </span>
          </label>

          {format !== 'image/png' && (
            <label className="inline-flex items-center gap-2 text-caption text-secondary">
              <span>质量</span>
              <input
                type="range"
                min={10}
                max={100}
                value={quality}
                onChange={(e) => setQuality(Number(e.target.value))}
                className="w-24 accent-accent"
              />
              <span className="font-mono text-primary w-8">{quality}%</span>
            </label>
          )}

          <SegmentedControl<string>
            value={scalePct}
            onChange={setScalePct}
            options={[
              { value: '100', label: '原尺寸' },
              { value: '75', label: '75%' },
              { value: '50', label: '50%' },
              { value: '25', label: '25%' }
            ]}
          />

          <div className="flex items-center gap-2 ml-auto">
            <TextField
              value={watermarkText}
              onChange={(e) => setWatermarkText(e.target.value)}
              placeholder="可选：文字水印（如 内部资料）"
              className="w-48"
            />
            {watermarkText.trim() && (
              <label className="inline-flex items-center gap-1.5 text-caption text-secondary cursor-pointer">
                <Switch checked={watermarkTiled} onChange={setWatermarkTiled} ariaLabel="平铺水印" />
                <span>平铺</span>
              </label>
            )}
          </div>
        </div>
      }
      statusBar={
        natSize && outSize ? (
          <span>
            原图 {natSize.w}×{natSize.h} ({formatByteCount(sourceBytes)}) → 导出 {outSize.w}×{outSize.h} ({formatByteCount(outputBytes)}
            {savingsPct > 0 ? `，节省 ${savingsPct}%` : ''})
          </span>
        ) : (
          <span>支持拖拽图片、点击选择或直接按 ⌘V 粘贴截图</span>
        )
      }
      actions={
        outputUrl ? (
          <>
            <Button
              size="sm"
              variant="secondary"
              icon={copiedKey === 'b64' ? <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} /> : <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => void copyText(outputUrl, 'b64', '已复制 Data URL Base64')}
            >
              复制 Base64
            </Button>
            <Button
              size="sm"
              variant="primary"
              icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() =>
                downloadLocalFile(imageUrlToBlob(outputUrl), `${sourceName}.${EXT_BY_MIME[format]}`)
              }
            >
              下载图片
            </Button>
          </>
        ) : undefined
      }
    >
      {error && (
        <div role="alert" className="shrink-0 bg-danger-soft text-danger px-3.5 py-2 text-caption border-b border-danger/20">
          {error}
        </div>
      )}
      <div
        className="flex-1 min-h-0 flex items-center justify-center p-5 overflow-auto mv-thin-scroll bg-sidebar/30"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) e.preventDefault()
        }}
        onDrop={(e) => {
          const f = e.dataTransfer.files?.[0]
          if (f && f.type.startsWith('image/')) {
            e.preventDefault()
            loadFile(f)
          }
        }}
      >
        {outputUrl ? (
          <div className="flex flex-col items-center gap-3 max-w-full">
            <img
              src={outputUrl}
              alt="处理预览"
              className="max-h-[60vh] max-w-full object-contain rounded-xl border border-separator-strong shadow-card bg-window"
            />
          </div>
        ) : (
          <div className="text-center space-y-2 text-secondary">
            <ImageIcon className="w-10 h-10 mx-auto opacity-35" strokeWidth={1.75} />
            <p className="text-body font-medium text-primary">拖入图片、点击选择，或直接按 ⌘V 粘贴截图</p>
            <p className="text-caption text-tertiary">所有压缩、格式转换与水印均在本地 Canvas 完成，绝不上传服务器</p>
          </div>
        )}
      </div>
    </WorkbenchLayout>
  )
}
