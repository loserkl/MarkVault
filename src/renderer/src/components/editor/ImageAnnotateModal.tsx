import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Grid3X3, MoveUpRight, RotateCcw, Square, Type, Undo2 } from 'lucide-react'
import { Button, IconButton, Sheet, TextField, ToolbarGroup } from '../../ui'
import {
  ANNOTATE_COLOR_OPTIONS,
  exportAnnotatedPngBase64,
  renderImageWithAnnotations,
  type ImageAnnotateTool,
  type ImageAnnotationItem
} from '../../utils/imageAnnotateCanvas'

interface ImageAnnotateModalProps {
  open: boolean
  imageSrc: string
  onClose: () => void
  onSaveAnnotatedPng: (base64Png: string) => Promise<void>
}

export const ImageAnnotateModal: React.FC<ImageAnnotateModalProps> = ({
  open,
  imageSrc,
  onClose,
  onSaveAnnotatedPng
}) => {
  const [tool, setTool] = useState<ImageAnnotateTool>('rect')
  const [colorHex, setColorHex] = useState<string>(ANNOTATE_COLOR_OPTIONS[0].hex)
  const [items, setItems] = useState<ImageAnnotationItem[]>([])
  const [draft, setDraft] = useState<ImageAnnotationItem | null>(null)
  const [textPrompt, setTextPrompt] = useState<{ nx: number; ny: number; value: string } | null>(
    null
  )
  const [saving, setSaving] = useState(false)
  const [loadedImg, setLoadedImg] = useState<HTMLImageElement | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const dragStartRef = useRef<{ nx: number; ny: number } | null>(null)

  useEffect(() => {
    if (!open || !imageSrc) {
      setLoadedImg(null)
      setItems([])
      setDraft(null)
      setTextPrompt(null)
      setLoadError(false)
      setSaveError(null)
      return
    }
    let active = true
    const img = new window.Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      if (!active) return
      setLoadedImg(img)
      setLoadError(false)
    }
    img.onerror = () => {
      if (!active) return
      setLoadError(true)
    }
    img.src = imageSrc
    return () => {
      active = false
    }
  }, [open, imageSrc])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!open || !canvas || !loadedImg) return
    const natW = loadedImg.naturalWidth || loadedImg.width
    const natH = loadedImg.naturalHeight || loadedImg.height
    renderImageWithAnnotations(canvas, loadedImg, items, draft, natW, natH)
  }, [open, loadedImg, items, draft])

  const resolveNormalizedPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height))
    return { nx, ny }
  }

  const commitTextPrompt = useCallback(() => {
    setTextPrompt((cur) => {
      if (cur && cur.value.trim()) {
        setItems((prev) => [
          ...prev,
          {
            id: `ann-${Date.now()}-${prev.length}`,
            tool: 'text',
            colorHex,
            x1: cur.nx,
            y1: cur.ny,
            x2: cur.nx,
            y2: cur.ny,
            text: cur.value.trim()
          }
        ])
      }
      return null
    })
  }, [colorHex])

  const handleSave = async () => {
    if (!loadedImg || saving) return
    const pendingText = textPrompt?.value.trim()
      ? {
          id: `ann-${Date.now()}-${items.length}`,
          tool: 'text' as const,
          colorHex,
          x1: textPrompt.nx,
          y1: textPrompt.ny,
          x2: textPrompt.nx,
          y2: textPrompt.ny,
          text: textPrompt.value.trim()
        }
      : null
    const finalItems = pendingText ? [...items, pendingText] : items
    if (finalItems.length === 0) {
      onClose()
      return
    }
    if (pendingText) {
      setItems(finalItems)
      setTextPrompt(null)
    }
    setSaving(true)
    setSaveError(null)
    try {
      const base64 = exportAnnotatedPngBase64(loadedImg, finalItems)
      if (!base64) {
        setSaveError('导出标注图片失败，请重试')
        return
      }
      await onSaveAnnotatedPng(base64)
      onClose()
    } catch (err) {
      setSaveError(
        err instanceof Error && /tainted|cross-origin|security/i.test(err.message)
          ? '该外部远程图片禁止跨域绘制，请先将图片保存到本地笔记后再标注'
          : `保存失败：${err instanceof Error ? err.message : String(err)}`
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet
      open={open}
      size="xl"
      maximizable
      title="图片标注与打码"
      subtitle="框选重点、画箭头、添加说明或给敏感信息打马赛克（保存后支持 ⌘Z / Ctrl+Z 一步撤销）"
      onClose={onClose}
      footer={
        <div className="flex items-center justify-between gap-3 w-full">
          <span className={`text-caption truncate ${saveError ? 'text-danger' : 'text-tertiary'}`}>
            {saveError || `已添加 ${items.length} 处标注`}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <Button variant="secondary" size="sm" onClick={onClose} disabled={saving}>
              取消
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={saving}
              disabled={!loadedImg || (items.length === 0 && !textPrompt?.value.trim())}
              onClick={() => void handleSave()}
            >
              保存回笔记
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-3 min-h-[380px] max-h-[72vh]">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <ToolbarGroup>
              <Button
                variant={tool === 'rect' ? 'primary' : 'secondary'}
                size="xs"
                icon={<Square className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => {
                  commitTextPrompt()
                  setTool('rect')
                }}
              >
                矩形框
              </Button>
              <Button
                variant={tool === 'arrow' ? 'primary' : 'secondary'}
                size="xs"
                icon={<MoveUpRight className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => {
                  commitTextPrompt()
                  setTool('arrow')
                }}
              >
                箭头
              </Button>
              <Button
                variant={tool === 'text' ? 'primary' : 'secondary'}
                size="xs"
                icon={<Type className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => {
                  commitTextPrompt()
                  setTool('text')
                }}
              >
                文字
              </Button>
              <Button
                variant={tool === 'mosaic' ? 'primary' : 'secondary'}
                size="xs"
                icon={<Grid3X3 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => {
                  commitTextPrompt()
                  setTool('mosaic')
                }}
              >
                马赛克打码
              </Button>
            </ToolbarGroup>

            {tool !== 'mosaic' && (
              <div className="flex items-center gap-1.5 pl-2 border-l border-separator">
                {ANNOTATE_COLOR_OPTIONS.map((opt) => {
                  const active = colorHex === opt.hex
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-composite-row
                      aria-label={`标注颜色：${opt.label}`}
                      title={opt.label}
                      onClick={() => setColorHex(opt.hex)}
                      className={`w-5 h-5 rounded-full flex items-center justify-center cursor-pointer transition-transform ${
                        active ? 'ring-2 ring-accent scale-110' : 'opacity-80 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: opt.uiVar }}
                    />
                  )
                })}
              </div>
            )}
          </div>

          <ToolbarGroup>
            <IconButton
              size="xs"
              label="撤销上一步"
              disabled={items.length === 0}
              onClick={() => setItems((prev) => prev.slice(0, -1))}
            >
              <Undo2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
            <IconButton
              size="xs"
              label="清空全部标注"
              disabled={items.length === 0}
              onClick={() => setItems([])}
            >
              <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          </ToolbarGroup>
        </div>

        {textPrompt && (
          <div className="flex items-center gap-2 px-1">
            <TextField
              autoFocus
              controlSize="sm"
              value={textPrompt.value}
              onChange={(e) =>
                setTextPrompt((prev) => (prev ? { ...prev, value: e.target.value } : null))
              }
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === 'Enter') {
                  e.preventDefault()
                  commitTextPrompt()
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation()
                  setTextPrompt(null)
                }
              }}
              placeholder="输入要印在点击位置的标注文字，按回车确认…"
              className="flex-1"
            />
            <Button variant="primary" size="xs" onClick={commitTextPrompt}>
              添加文字
            </Button>
            <Button variant="plain" size="xs" onClick={() => setTextPrompt(null)}>
              取消
            </Button>
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-auto mv-thin-scroll rounded-xl border border-separator bg-subtle/40 flex items-center justify-center p-3">
          {loadError ? (
            <span className="text-footnote text-danger">图片加载失败，无法进行标注</span>
          ) : !loadedImg ? (
            <span className="text-footnote text-tertiary">正在加载原图…</span>
          ) : (
            <canvas
              ref={canvasRef}
              onPointerDown={(e) => {
                if (e.button !== 0) return
                const pt = resolveNormalizedPoint(e)
                if (!pt) return
                if (tool === 'text') {
                  commitTextPrompt()
                  setTextPrompt({ nx: pt.nx, ny: pt.ny, value: '' })
                  return
                }
                e.currentTarget.setPointerCapture(e.pointerId)
                dragStartRef.current = pt
                setDraft({
                  id: 'draft',
                  tool,
                  colorHex,
                  x1: pt.nx,
                  y1: pt.ny,
                  x2: pt.nx,
                  y2: pt.ny
                })
              }}
              onPointerMove={(e) => {
                const start = dragStartRef.current
                if (!start) return
                const pt = resolveNormalizedPoint(e)
                if (!pt) return
                setDraft({
                  id: 'draft',
                  tool,
                  colorHex,
                  x1: start.nx,
                  y1: start.ny,
                  x2: pt.nx,
                  y2: pt.ny
                })
              }}
              onPointerUp={(e) => {
                const start = dragStartRef.current
                dragStartRef.current = null
                if (!start) return
                try {
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId)
                  }
                } catch {
                  // ignore
                }
                const pt = resolveNormalizedPoint(e) ?? start
                setDraft(null)
                if (Math.hypot(pt.nx - start.nx, pt.ny - start.ny) < 0.006) return
                setItems((prev) => [
                  ...prev,
                  {
                    id: `ann-${Date.now()}-${prev.length}`,
                    tool,
                    colorHex,
                    x1: start.nx,
                    y1: start.ny,
                    x2: pt.nx,
                    y2: pt.ny
                  }
                ])
              }}
              onPointerCancel={(e) => {
                dragStartRef.current = null
                setDraft(null)
                try {
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId)
                  }
                } catch {
                  // ignore
                }
              }}
              className="max-w-full max-h-[58vh] w-auto h-auto rounded-lg shadow-card cursor-crosshair select-none"
            />
          )}
        </div>
      </div>
    </Sheet>
  )
}

export default ImageAnnotateModal
