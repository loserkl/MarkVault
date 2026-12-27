import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Camera,
  Check,
  ClipboardPaste,
  Copy,
  Download,
  Eraser,
  FileInput,
  FileUp,
  Trash2
} from 'lucide-react'
import { Button, IconButton, SegmentedControl, Slider, Switch } from '../../ui'
import { imageUrlToBlob } from './imageUtils'
import { SplitPane } from './SplitPane'
import {
  downloadLocalFile,
  formatByteCount,
  formatWorkbenchError,
  PaneHeader,
  WorkbenchErrorBanner,
  WorkbenchLayout,
  type WorkbenchToolProps
} from './WorkbenchLayout'

type StitchLayout = 'vertical' | 'horizontal' | 'grid2'
type BgStyle = 'transparent' | 'white' | 'dark'

interface StitchFrame {
  id: string
  name: string
  bitmap: ImageBitmap
  thumbUrl: string
  width: number
  height: number
  bytes: number
}

const MAX_FRAMES = 20
const MAX_CANVAS_SIDE = 12_000
const MAX_CANVAS_PIXELS = 40_000_000

export default function ImageStitchTool(tool: WorkbenchToolProps) {
  const [frames, setFrames] = useState<StitchFrame[]>([])
  const [layout, setLayout] = useState<StitchLayout>('vertical')
  const [uniformScale, setUniformScale] = useState(true)
  const [gap, setGap] = useState(12)
  const [padding, setPadding] = useState(16)
  const [radius, setRadius] = useState(8)
  const [bgStyle, setBgStyle] = useState<BgStyle>('white')
  const [output, setOutput] = useState<{ blob: Blob; url: string; width: number; height: number } | null>(null)
  const [rendering, setRendering] = useState(false)
  const [insertConfirmOpen, setInsertConfirmOpen] = useState(false)
  const [inserting, setInserting] = useState(false)
  const [copiedImg, setCopiedImg] = useState(false)
  const [error, setError] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const framesRef = useRef<StitchFrame[]>([])
  framesRef.current = frames
  const outputUrlRef = useRef('')
  outputUrlRef.current = output?.url ?? ''
  const copyTimerRef = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
      if (outputUrlRef.current) {
        URL.revokeObjectURL(outputUrlRef.current)
        outputUrlRef.current = ''
      }
      for (const f of framesRef.current) {
        f.bitmap.close()
        URL.revokeObjectURL(f.thumbUrl)
      }
    },
    []
  )

  const addFiles = useCallback(async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList).filter((f) => f.type.startsWith('image/'))
    if (!incoming.length) return
    setError('')
    const remaining = MAX_FRAMES - framesRef.current.length
    if (remaining <= 0) {
      setError(`最多支持拼接 ${MAX_FRAMES} 张图片`)
      return
    }
    const added: StitchFrame[] = []
    for (const file of incoming.slice(0, remaining)) {
      if (file.size > 20 * 1024 * 1024) {
        setError(`图片「${file.name || '剪贴板图片'}」超过 20 MB，已跳过`)
        continue
      }
      try {
        const bitmap = await createImageBitmap(file)
        const thumbUrl = URL.createObjectURL(file)
        added.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name || `截图 ${framesRef.current.length + added.length + 1}`,
          bitmap,
          thumbUrl,
          width: bitmap.width,
          height: bitmap.height,
          bytes: file.size
        })
      } catch {
        setError(`无法解码图片「${file.name || '剪贴板图片'}」`)
      }
    }
    if (added.length > 0) {
      setFrames((prev) => [...prev, ...added])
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
      await addFiles([file])
    } catch (err) {
      setError(formatWorkbenchError(err, '读取剪贴板图片失败'))
    }
  }, [addFiles, tool])

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const files: File[] = []
      for (const item of Array.from(event.clipboardData?.items ?? [])) {
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile()
          if (f) files.push(f)
        }
      }
      if (files.length > 0) {
        event.preventDefault()
        void addFiles(files)
        return
      }
      if (!event.clipboardData?.getData('text/plain')) {
        event.preventDefault()
        void pasteFromSystemClipboard()
      }
    }
    window.addEventListener('paste', onPaste)
    const handleInsertStitchedToNote = async () => {
    if (!output || rendering || inserting || !tool.hasActiveNote) return
    setInserting(true)
    setError('')
    try {
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || '').replace(/^data:[^;]+;base64,/, ''))
        reader.onerror = () => reject(new Error('读取拼图数据失败'))
        reader.readAsDataURL(output.blob)
      })
      const fileName = `stitched-${frames.length}p-${output.width}x${output.height}.png`
      const res = await window.api.insertPluginWithAttachments({
        requestId: `stitch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        markdownTemplate: `\n![拼图（${frames.length} 张 · ${output.width}×${output.height}）]({{STITCH_IMG}})\n`,
        attachments: [{ placeholder: '{{STITCH_IMG}}', dataBase64, fileName, mimeType: 'image/png' }]
      })
      if (!res.ok) {
        setError(res.error || '插入拼图失败（未产生多余附件，仍可下载）')
        return
      }
      setInsertConfirmOpen(false)
      tool.onToast(`已将拼图插入${tool.activeNoteTitle ? `《${tool.activeNoteTitle}》` : '当前笔记'}`, 'success')
    } catch (err) {
      setError(formatWorkbenchError(err, '插入拼图失败'))
    } finally {
      setInserting(false)
    }
  }

  return () => window.removeEventListener('paste', onPaste)
  }, [addFiles, pasteFromSystemClipboard])

  useEffect(() => {
    if (frames.length === 0) {
      setRendering(false)
      setInsertConfirmOpen(false)
      setOutput((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url)
        return null
      })
      return
    }
    let cancelled = false
    setRendering(true)
    const timer = window.setTimeout(() => {
      try {
        const rects: Array<{ frame: StitchFrame; x: number; y: number; w: number; h: number }> = []
        let totalW = 0
        let totalH = 0

        if (layout === 'vertical') {
          const baseW = uniformScale
            ? Math.min(2400, Math.max(...frames.map((f) => f.width)))
            : Math.max(...frames.map((f) => f.width))
          let y = padding
          for (const f of frames) {
            const w = uniformScale ? baseW : f.width
            const h = uniformScale ? Math.max(1, Math.round((f.height * baseW) / f.width)) : f.height
            const x = padding + Math.round((baseW - w) / 2)
            rects.push({ frame: f, x, y, w, h })
            y += h + gap
          }
          totalW = baseW + padding * 2
          totalH = y - gap + padding
        } else if (layout === 'horizontal') {
          const baseH = uniformScale
            ? Math.min(1800, Math.max(...frames.map((f) => f.height)))
            : Math.max(...frames.map((f) => f.height))
          let x = padding
          for (const f of frames) {
            const h = uniformScale ? baseH : f.height
            const w = uniformScale ? Math.max(1, Math.round((f.width * baseH) / f.height)) : f.width
            const y = padding + Math.round((baseH - h) / 2)
            rects.push({ frame: f, x, y, w, h })
            x += w + gap
          }
          totalW = x - gap + padding
          totalH = baseH + padding * 2
        } else {
          // 2-column grid
          const colW = Math.min(1400, Math.max(...frames.map((f) => f.width)))
          let y = padding
          for (let i = 0; i < frames.length; i += 2) {
            const left = frames[i]
            const right = frames[i + 1]
            const lh = Math.max(1, Math.round((left.height * colW) / left.width))
            const rh = right ? Math.max(1, Math.round((right.height * colW) / right.width)) : 0
            const rowH = Math.max(lh, rh)
            rects.push({ frame: left, x: padding, y: y + Math.round((rowH - lh) / 2), w: colW, h: lh })
            if (right) {
              rects.push({
                frame: right,
                x: padding + colW + gap,
                y: y + Math.round((rowH - rh) / 2),
                w: colW,
                h: rh
              })
            }
            y += rowH + gap
          }
          totalW = (frames.length > 1 ? colW * 2 + gap : colW) + padding * 2
          totalH = y - gap + padding
        }

        // Auto-downscale if total canvas exceeds browser safe limits
        let scale = 1
        if (totalW > MAX_CANVAS_SIDE) scale = Math.min(scale, MAX_CANVAS_SIDE / totalW)
        if (totalH > MAX_CANVAS_SIDE) scale = Math.min(scale, MAX_CANVAS_SIDE / totalH)
        if (totalW * totalH * scale * scale > MAX_CANVAS_PIXELS) {
          scale = Math.min(scale, Math.sqrt(MAX_CANVAS_PIXELS / (totalW * totalH)))
        }

        const outW = Math.max(1, Math.round(totalW * scale))
        const outH = Math.max(1, Math.round(totalH * scale))
        const canvas = document.createElement('canvas')
        canvas.width = outW
        canvas.height = outH
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error('无法创建拼图画布')

        if (bgStyle === 'white') {
          ctx.fillStyle = 'rgb(255, 255, 255)'
          ctx.fillRect(0, 0, outW, outH)
        } else if (bgStyle === 'dark') {
          ctx.fillStyle = 'rgb(24, 24, 27)'
          ctx.fillRect(0, 0, outW, outH)
        }

        const drawRounded = (x: number, y: number, w: number, h: number, r: number) => {
          const rr = Math.min(r, w / 2, h / 2)
          ctx.beginPath()
          ctx.moveTo(x + rr, y)
          ctx.arcTo(x + w, y, x + w, y + h, rr)
          ctx.arcTo(x + w, y + h, x, y + h, rr)
          ctx.arcTo(x, y + h, x, y, rr)
          ctx.arcTo(x, y, x + w, y, rr)
          ctx.closePath()
        }

        for (const r of rects) {
          const rx = Math.round(r.x * scale)
          const ry = Math.round(r.y * scale)
          const rw = Math.max(1, Math.round(r.w * scale))
          const rh = Math.max(1, Math.round(r.h * scale))
          ctx.save()
          if (radius > 0) {
            drawRounded(rx, ry, rw, rh, Math.round(radius * scale))
            ctx.clip()
          }
          ctx.drawImage(r.frame.bitmap, rx, ry, rw, rh)
          ctx.restore()
        }

        canvas.toBlob((blob) => {
          canvas.width = canvas.height = 0
          if (cancelled) return
          setRendering(false)
          if (!blob) {
            setError('生成拼接图片失败，请减少图片数量或间距')
            return
          }
          const url = URL.createObjectURL(blob)
          setOutput((prev) => {
            if (prev?.url) URL.revokeObjectURL(prev.url)
            return { blob, url, width: outW, height: outH }
          })
          setError('')
        }, 'image/png')
      } catch (err) {
        if (!cancelled) {
          setRendering(false)
          setError(formatWorkbenchError(err, '拼接图片失败'))
        }
      }
    }, 90)
    const handleInsertStitchedToNote = async () => {
    if (!output || rendering || inserting || !tool.hasActiveNote) return
    setInserting(true)
    setError('')
    try {
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || '').replace(/^data:[^;]+;base64,/, ''))
        reader.onerror = () => reject(new Error('读取拼图数据失败'))
        reader.readAsDataURL(output.blob)
      })
      const fileName = `stitched-${frames.length}p-${output.width}x${output.height}.png`
      const res = await window.api.insertPluginWithAttachments({
        requestId: `stitch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        markdownTemplate: `\n![拼图（${frames.length} 张 · ${output.width}×${output.height}）]({{STITCH_IMG}})\n`,
        attachments: [{ placeholder: '{{STITCH_IMG}}', dataBase64, fileName, mimeType: 'image/png' }]
      })
      if (!res.ok) {
        setError(res.error || '插入拼图失败（未产生多余附件，仍可下载）')
        return
      }
      setInsertConfirmOpen(false)
      tool.onToast(`已将拼图插入${tool.activeNoteTitle ? `《${tool.activeNoteTitle}》` : '当前笔记'}`, 'success')
    } catch (err) {
      setError(formatWorkbenchError(err, '插入拼图失败'))
    } finally {
      setInserting(false)
    }
  }

  return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [frames, layout, uniformScale, gap, padding, radius, bgStyle])

  const moveFrame = (index: number, delta: -1 | 1) => {
    setFrames((prev) => {
      const nextIdx = index + delta
      if (nextIdx < 0 || nextIdx >= prev.length) return prev
      const copy = [...prev]
      const [item] = copy.splice(index, 1)
      copy.splice(nextIdx, 0, item)
      return copy
    })
  }

  const removeFrame = (id: string) => {
    setFrames((prev) => {
      const target = prev.find((f) => f.id === id)
      if (target) {
        target.bitmap.close()
        URL.revokeObjectURL(target.thumbUrl)
      }
      return prev.filter((f) => f.id !== id)
    })
  }

  const clearAll = () => {
    for (const f of frames) {
      f.bitmap.close()
      URL.revokeObjectURL(f.thumbUrl)
    }
    setFrames([])
    setError('')
  }

  const copyStitchedImage = async () => {
    if (!output) return
    try {
      if (typeof window.api.writeWorkbenchImage === 'function') {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result))
          reader.onerror = () => reject(new Error('图片编码失败'))
          reader.readAsDataURL(output.blob)
        })
        const ok = await window.api.writeWorkbenchImage(dataUrl)
        if (!ok) throw new Error('写入剪贴板失败')
      } else {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': output.blob })])
      }
      setCopiedImg(true)
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => setCopiedImg(false), 1400)
      tool.onToast('已复制拼接图到剪贴板', 'success')
    } catch {
      tool.onToast('复制图片失败，请尝试下载 PNG', 'error')
    }
  }

  const handleInsertStitchedToNote = async () => {
    if (!output || rendering || inserting || !tool.hasActiveNote) return
    setInserting(true)
    setError('')
    try {
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || '').replace(/^data:[^;]+;base64,/, ''))
        reader.onerror = () => reject(new Error('读取拼图数据失败'))
        reader.readAsDataURL(output.blob)
      })
      const fileName = `stitched-${frames.length}p-${output.width}x${output.height}.png`
      const res = await window.api.insertPluginWithAttachments({
        requestId: `stitch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        markdownTemplate: `\n![拼图（${frames.length} 张 · ${output.width}×${output.height}）]({{STITCH_IMG}})\n`,
        attachments: [{ placeholder: '{{STITCH_IMG}}', dataBase64, fileName, mimeType: 'image/png' }]
      })
      if (!res.ok) {
        setError(res.error || '插入拼图失败（未产生多余附件，仍可下载）')
        return
      }
      setInsertConfirmOpen(false)
      tool.onToast(`已将拼图插入${tool.activeNoteTitle ? `《${tool.activeNoteTitle}》` : '当前笔记'}`, 'success')
    } catch (err) {
      setError(formatWorkbenchError(err, '插入拼图失败'))
    } finally {
      setInserting(false)
    }
  }

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="截图拼接"
      subtitle="多图粘贴或拖入，拼接纵向长图、横排或网格"
      icon={<Camera className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      headerActions={
        <SegmentedControl<StitchLayout>
          size="sm"
          label="拼接方向"
          value={layout}
          onChange={setLayout}
          options={[
            { value: 'vertical', label: '纵向长图' },
            { value: 'horizontal', label: '横向并排' },
            { value: 'grid2', label: '两列网格' }
          ]}
        />
      }
      toolbar={
        <div className="w-full flex flex-wrap items-center gap-2.5">
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) void addFiles(e.target.files)
              e.target.value = ''
            }}
          />
          <Button
            size="sm"
            variant="primary"
            icon={<FileUp className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => inputRef.current?.click()}
          >
            添加图片
          </Button>
          <Button
            size="sm"
            variant="secondary"
            icon={<ClipboardPaste className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => void pasteFromSystemClipboard()}
          >
            粘贴剪贴板
          </Button>
          <SegmentedControl<BgStyle>
            size="sm"
            label="背景"
            value={bgStyle}
            onChange={setBgStyle}
            options={[
              { value: 'white', label: '白底' },
              { value: 'dark', label: '深底' },
              { value: 'transparent', label: '透明' }
            ]}
          />
          <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 text-caption text-secondary">
            <span>间距</span>
            <Slider
              min={0}
              max={48}
              value={gap}
              onChange={(e) => setGap(Number(e.target.value))}
              className="w-20"
            />
            <span className="font-mono text-primary w-6 text-right tabular-nums">{gap}</span>
          </label>
          <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 text-caption text-secondary">
            <span>留白</span>
            <Slider
              min={0}
              max={48}
              value={padding}
              onChange={(e) => setPadding(Number(e.target.value))}
              className="w-20"
            />
            <span className="font-mono text-primary w-6 text-right tabular-nums">{padding}</span>
          </label>
          <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 text-caption text-secondary">
            <span>圆角</span>
            <Slider
              min={0}
              max={24}
              value={radius}
              onChange={(e) => setRadius(Number(e.target.value))}
              className="w-16"
            />
            <span className="font-mono text-primary w-5 text-right tabular-nums">{radius}</span>
          </label>
          {layout !== 'grid2' && (
            <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 text-caption text-secondary cursor-pointer">
              <Switch checked={uniformScale} onChange={setUniformScale} ariaLabel="统一对齐尺寸" />
              <span>统一尺寸</span>
            </label>
          )}
          <Button
            size="sm"
            variant="plain"
            className="ml-auto"
            icon={<Eraser className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={clearAll}
            disabled={frames.length === 0}
          >
            清空
          </Button>
        </div>
      }
      statusBar={
        <span>
          {output
            ? `已拼接 ${frames.length} 张 · ${output.width}×${output.height} px · ${formatByteCount(output.blob.size)}`
            : '支持连续 Cmd/Ctrl+V 粘贴截图或拖拽多张图片进来'}
        </span>
      }
      actions={
        <>
          <Button
            size="sm"
            variant="secondary"
            disabled={!output || rendering}
            icon={
              copiedImg ? (
                <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
              ) : (
                <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
              )
            }
            onClick={() => void copyStitchedImage()}
          >
            {copiedImg ? '已复制图片' : '复制图片'}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={!output || rendering || !tool.hasActiveNote}
            title={tool.hasActiveNote ? '预览最终尺寸并将拼图作为单一附件插入笔记' : '请先在主窗口打开或解锁一篇笔记'}
            icon={<FileInput className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => setInsertConfirmOpen((v) => !v)}
          >
            将拼图插入…
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={!output || rendering}
            icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => output && downloadLocalFile(output.blob, `stitched-${Date.now()}.png`)}
          >
            下载 PNG
          </Button>
        </>
      }
    >
      <WorkbenchErrorBanner error={error} onDismiss={() => setError('')} />
      {insertConfirmOpen && output && (
        <div className="shrink-0 border-b border-accent/30 bg-accent-soft/40 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-caption">
          <div className="flex flex-wrap items-center gap-2 text-primary">
            <span className="font-semibold">
              将生成 1 张附件（{frames.length} 张按当前顺序拼接 · {output.width}×{output.height} px · {formatByteCount(output.blob.size)}）
            </span>
            <span className="text-secondary">
              目标：{tool.activeNoteTitle ? `《${tool.activeNoteTitle}》` : '当前笔记'}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <Button size="xs" variant="secondary" disabled={inserting} onClick={() => setInsertConfirmOpen(false)}>
              取消
            </Button>
            <Button
              size="xs"
              variant="primary"
              disabled={inserting || rendering || !tool.hasActiveNote}
              onClick={() => void handleInsertStitchedToNote()}
            >
              {inserting ? '插入中…' : tool.activeNoteTitle ? `插入《${tool.activeNoteTitle}》` : '确认插入'}
            </Button>
          </div>
        </div>
      )}
      <SplitPane
        storageKey="mv:split:image-stitch"
        defaultRatio={36}
        minFirstPx={230}
        minSecondPx={240}
        first={
          <div
            className="flex-1 min-h-0 flex flex-col overflow-hidden bg-sidebar/30"
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('Files')) e.preventDefault()
            }}
            onDrop={(e) => {
              if (e.dataTransfer.files?.length) {
                e.preventDefault()
                void addFiles(e.dataTransfer.files)
              }
            }}
          >
            <PaneHeader title="待拼接图片列表" badge={`${frames.length} / ${MAX_FRAMES}`} />
            <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-2.5 space-y-2">
              {frames.length === 0 ? (
                <div className="h-full min-h-[180px] rounded-xl border border-dashed border-separator-strong flex flex-col items-center justify-center gap-2 p-4 text-center text-secondary">
                  <Camera className="w-8 h-8 opacity-35" strokeWidth={1.75} />
                  <p className="text-footnote font-medium text-primary">直接粘贴截图或拖入多图</p>
                  <p className="text-caption text-tertiary">连续 Cmd/Ctrl+V 可逐张追加，支持调序</p>
                </div>
              ) : (
                frames.map((frame, idx) => (
                  <div
                    key={frame.id}
                    className="group relative flex items-center gap-2 p-2 rounded-lg border border-separator/80 bg-window shadow-xs overflow-hidden"
                  >
                    <span className="text-caption font-mono text-tertiary w-5 text-center shrink-0 tabular-nums">
                      #{idx + 1}
                    </span>
                    <img
                      src={frame.thumbUrl}
                      alt={frame.name}
                      className="w-11 h-11 rounded-md object-cover border border-separator/60 bg-subtle shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-caption font-medium text-primary truncate">{frame.name}</div>
                      <div className="text-caption text-tertiary font-mono truncate tabular-nums">
                        {frame.width}×{frame.height} · {formatByteCount(frame.bytes)}
                      </div>
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <IconButton
                        size="xs"
                        label="上移"
                        disabled={idx === 0}
                        onClick={() => moveFrame(idx, -1)}
                      >
                        <ArrowUp className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </IconButton>
                      <IconButton
                        size="xs"
                        label="下移"
                        disabled={idx === frames.length - 1}
                        onClick={() => moveFrame(idx, 1)}
                      >
                        <ArrowDown className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </IconButton>
                      <IconButton size="xs" label="移除" danger onClick={() => removeFrame(frame.id)}>
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </IconButton>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        }
        second={
          <div
            className="flex-1 min-h-0 flex flex-col overflow-hidden bg-window"
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('Files')) e.preventDefault()
            }}
            onDrop={(e) => {
              if (e.dataTransfer.files?.length) {
                e.preventDefault()
                void addFiles(e.dataTransfer.files)
              }
            }}
          >
            <PaneHeader
              title="拼接预览"
              badge={output ? `${output.width}×${output.height}` : undefined}
            />
            <div className="flex-1 min-h-0 overflow-auto mv-thin-scroll p-5 flex items-start justify-center bg-sidebar/20">
              {output ? (
                <img
                  src={output.url}
                  alt="拼接结果预览"
                  className={`max-w-full rounded-xl border border-separator-strong shadow-card ${
                    bgStyle === 'transparent' ? 'mv-thumb-checker' : ''
                  }`}
                />
              ) : (
                <div className="my-auto text-center space-y-1.5 text-tertiary">
                  <p className="text-body font-medium text-secondary">添加至少 1 张图片即可实时预览拼接效果</p>
                  <p className="text-caption">支持复制截图后直接按 Cmd/Ctrl+V 连续拼图</p>
                </div>
              )}
            </div>
          </div>
        }
      />
    </WorkbenchLayout>
  )
}
