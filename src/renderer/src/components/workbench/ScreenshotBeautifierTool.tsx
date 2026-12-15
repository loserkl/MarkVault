import { useEffect, useRef, useState } from 'react'
import { ImagePlus } from 'lucide-react'
import {
  addBeautyPreset,
  backgrounds,
  defaultStyle,
  frameSize,
  shells,
  type BeautyPreset,
  type BeautyStyle
} from '@shared/screenshotBeautifierPresets'
import { paintBeauty, previewImage, type PreviewImage } from '../../utils/screenshotBeautifierRenderer'
import { registerMemoryCache } from '../../utils/cacheRegistry'
import { Button, Checkbox, DropdownSelect, Slider, TextField } from '../../ui'
import { downloadLocalFile, WorkbenchLayout, type WorkbenchToolProps } from './WorkbenchLayout'
import { useToolVisible } from './useToolVisible'

const options = (names: string[]) => names.map((label, i) => ({ label, value: String(i) }))
const sliders = [
  ['pad', '边距', 160],
  ['radius', '圆角', 36],
  ['shadow', '阴影', 100],
  ['inset', '内嵌', 32]
] as const
async function imageBlob(url: string) {
  if (!/^data:image\/(?:png|jpeg|webp);base64,/.test(url) || url.length > 28 * 1024 * 1024)
    throw new Error('图片无效或过大')
  const binary = atob(url.slice(url.indexOf(',') + 1))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type: url.slice(5, url.indexOf(';')) })
}
const checker = {
  backgroundImage: 'repeating-conic-gradient(rgb(127 127 127 / 10%) 0% 25%, transparent 25% 50%)',
  backgroundSize: '24px 24px'
}

export default function ScreenshotBeautifierTool(tool: WorkbenchToolProps) {
  const visible = useToolVisible()
  const picker = useRef<HTMLInputElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [s, set] = useState(defaultStyle)
  const patch = (change: Partial<BeautyStyle>) => set((old) => ({ ...old, ...change }))
  const [presets, list] = useState<BeautyPreset[]>([])
  const [name, rename] = useState('')
  const [scale, zoom] = useState('1')
  const [format, choose] = useState('png')
  const [busy, wait] = useState(false)
  const [photo, setPhoto] = useState<PreviewImage>()
  const pending = useRef(0)
  const original = useRef<Blob | undefined>(undefined)
  const fail = (err: unknown) => tool.onToast(err instanceof Error ? err.message : '图片处理失败', 'error')
  async function load(input?: Blob | Promise<Blob>) {
    if (!input) return
    const seq = ++pending.current
    try {
      const next = await previewImage(await input)
      if (seq !== pending.current) {
        next.bitmap.close()
        return
      }
      original.current = next.blob
      setPhoto(next)
    } catch (err) {
      if (seq === pending.current) fail(err)
    }
  }
  async function paste() {
    const item = await window.api.readWorkbenchClipboard(true)
    if (item?.kind !== 'image') throw new Error('剪贴板中没有可用图片')
    return imageBlob(item.value)
  }
  useEffect(() => () => photo?.bitmap.close(), [photo])
  useEffect(() => {
    if (!visible) {
      setPhoto(undefined)
      return
    }
    let live = true
    if (!photo && original.current) void load(original.current)
    window.api
      .readPluginData<BeautyPreset[]>()
      .then((data) => {
        if (live && Array.isArray(data))
          list(
            data
              .filter((p) => p?.style && p.name && p.style.bg >= -3 && p.style.bg < backgrounds.length)
              .slice(0, 12)
          )
      })
      .catch(fail)
    const onPaste = (e: ClipboardEvent) => {
      const file = e.clipboardData?.files[0]
      if (file?.type.startsWith('image/')) {
        e.preventDefault()
        void load(file)
      }
    }
    window.addEventListener('paste', onPaste)
    return () => {
      live = false
      pending.current++
      window.removeEventListener('paste', onPaste)
    }
  }, [visible])
  useEffect(() => {
    const h = tool.handoff
    if (!visible || h?.kind !== 'image-beautify-transfer') return
    if (h.dataUrl) void load(imageBlob(h.dataUrl))
    else if (h.filePath)
      void load(window.api.readBeautifyImage(h.filePath).then((b) => new Blob([new Uint8Array(b)])))
    else fail(new Error('原图缺失或超过 20 MiB'))
    tool.onConsumeHandoff?.(h.id)
  }, [visible, tool.handoff])
  useEffect(() => {
    const c = canvas.current!
    if (!visible || !photo) {
      c.width = c.height = 0
      return
    }
    const id = requestAnimationFrame(() => paintBeauty(c, photo, s))
    return () => cancelAnimationFrame(id)
  }, [s, photo, visible])
  useEffect(
    () =>
      registerMemoryCache({
        id: tool.pluginId,
        label: '美化预览',
        getStats: () => ({
          entries: photo ? 1 : 0,
          approxBytes:
            (original.current?.size ?? 0) +
            (photo ? photo.bitmap.width * photo.bitmap.height * 4 : 0) +
            (canvas.current ? canvas.current.width * canvas.current.height * 4 : 0)
        }),
        trim: () => {
          if (!visible) {
            original.current = undefined
            setPhoto(undefined)
          }
        }
      }),
    [visible, photo]
  )
  async function saveStyle() {
    const next = addBeautyPreset(presets, name.trim(), s)
    try {
      await window.api.writePluginData(next)
      list(next)
      rename('')
    } catch (err) {
      fail(err)
    }
  }
  async function output(action: string) {
    if (!photo || busy) return
    wait(true)
    const c = document.createElement('canvas')
    let bitmap: ImageBitmap | undefined
    try {
      bitmap = await createImageBitmap(photo.blob)
      paintBeauty(c, photo, s, +scale, bitmap, action === 'save' && format === 'jpeg')
      bitmap.close()
      if (action === 'save') {
        const blob = await new Promise<Blob | null>((resolve) => c.toBlob(resolve, 'image/' + format, 0.96))
        if (!blob) throw new Error('导出失败')
        downloadLocalFile(blob, '美化截图.' + format)
        return
      }
      const dataUrl = c.toDataURL()
      if (!dataUrl.startsWith('data:image') || dataUrl.length > 28 * 1024 * 1024)
        throw new Error('导出图过大，请降低倍率或保存到本地')
      if (action === 'pin') {
        if (
          !(await window.api.pinScreenshotImage({ dataUrl, width: c.width / +scale, height: c.height / +scale }))
        )
          throw new Error('请确认截图插件已开启')
      } else if (action === 'insert') {
        const res = await window.api.insertPluginWithAttachments({
          markdownTemplate: '\n![美化截图]({{IMAGE}})\n',
          attachments: [
            {
              dataBase64: dataUrl.split(',')[1],
              placeholder: '{{IMAGE}}',
              fileName: '美化截图.png',
              mimeType: 'image/png'
            }
          ]
        })
        if (!res.ok) throw new Error(res.error || '无法插入笔记')
      } else if (!(await window.api.writeWorkbenchImage(dataUrl))) throw new Error('复制失败')
      tool.onToast(action === 'pin' ? '已贴屏' : action === 'insert' ? '已插入笔记' : '已复制图片', 'success')
    } catch (err) {
      fail(err)
    } finally {
      bitmap?.close()
      c.width = c.height = 0
      wait(false)
    }
  }
  const frame = photo && frameSize(photo.width, photo.height, s)
  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="截图美化"
      icon={<ImagePlus size={17} />}
      toolbar={
        <>
          <input
            ref={picker}
            hidden
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => {
              void load(e.target.files?.[0])
              e.target.value = ''
            }}
          />
          <Button data-guide-target="beauty-input" onClick={() => picker.current?.click()}>
            选择图片
          </Button>
          <Button onClick={() => load(paste())}>粘贴图片</Button>
          <DropdownSelect
            size="sm"
            className="w-28"
            ariaLabel="输出比例"
            value={String(s.ratio)}
            options={options(['自适应', '16:9', '4:3', '1:1', '3:4', '2:1'])}
            onChange={(v) => patch({ ratio: +v })}
          />
          <DropdownSelect
            size="sm"
            className="w-24"
            ariaLabel="导出格式"
            value={format}
            options={['png', 'webp', 'jpeg'].map((value) => ({ label: value.toUpperCase(), value }))}
            onChange={choose}
          />
          <DropdownSelect
            size="sm"
            className="w-20"
            ariaLabel="倍率"
            value={scale}
            options={['1', '2'].map((value) => ({ label: value + '×', value }))}
            onChange={zoom}
          />
          <Button variant="plain" onClick={() => set(defaultStyle)}>
            重置
          </Button>
        </>
      }
      statusBar={frame ? frame.width * +scale + ' × ' + frame.height * +scale + ' px' : 'PNG · WebP · JPEG'}
      actions={
        <>
          {[
            ['save', '保存'],
            ['pin', '贴屏'],
            ['insert', '插入笔记'],
            ['copy', '复制图片']
          ].map(([a, label]) => (
            <Button
              key={a}
              variant={a === 'copy' ? 'primary' : 'secondary'}
              disabled={busy || !photo || (a === 'insert' && !tool.hasActiveNote)}
              onClick={() => output(a)}
            >
              {label}
            </Button>
          ))}
        </>
      }
    >
      <div
        className="flex flex-1 min-h-0"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          void load(e.dataTransfer.files[0])
        }}
      >
        <main
          className="flex flex-1 min-w-0 items-center justify-center p-6 bg-subtle"
          style={s.bg === -2 ? checker : undefined}
        >
          <canvas ref={canvas} className="max-w-full max-h-full object-contain" hidden={!photo} />
          {!photo && (
            <div className="space-y-3 text-center text-secondary text-body">
              <ImagePlus size={38} className="mx-auto text-accent" />
              <p>拖入截图，或粘贴图片</p>
              <p className="text-caption text-tertiary">20 MiB 以内 · 最多 1600 万像素</p>
            </div>
          )}
        </main>
        <aside
          data-guide-target="beauty-style"
          className="w-72 border-l border-separator overflow-y-auto p-4 space-y-3 text-footnote"
        >
          <div className="grid grid-cols-2 gap-2">
            <DropdownSelect
              ariaLabel="背景"
              value={String(s.bg)}
              options={[
                ...options(backgrounds.map((g) => g[0])),
                { label: '纯色', value: '-1' },
                { label: '透明', value: '-2' },
                { label: '智能取色', value: '-3' }
              ]}
              onChange={(v) => patch({ bg: +v })}
            />
            <Button size="md" pressed={s.bg === -3} onClick={() => patch({ bg: -3 })}>
              智能取色
            </Button>
          </div>
          <div className="grid grid-cols-7 gap-2">
            {backgrounds.map(([name, a, b], i) => (
              <Button
                key={name}
                aria-label={name}
                title={name}
                style={{ background: 'linear-gradient(140deg,' + a + ',' + b + ')' }}
                className={i === s.bg ? 'ring-2 ring-accent' : ''}
                onClick={() => patch({ bg: i })}
              />
            ))}
          </div>
          {s.bg === -1 && (
            <TextField
              type="color"
              aria-label="底色"
              value={s.color}
              onChange={(e) => patch({ color: e.target.value })}
            />
          )}
          <DropdownSelect
            ariaLabel="窗口外壳"
            value={String(s.shell)}
            options={options(shells)}
            onChange={(v) => patch({ shell: +v })}
          />
          {(s.shell === 1 || s.shell === 2) && (
            <TextField
              placeholder="窗口标题（可选）"
              value={s.title}
              onChange={(e) => patch({ title: e.target.value })}
            />
          )}
          {s.ratio > 0 && (
            <label className="flex items-center gap-2">
              <Checkbox checked={!!s.crop} onChange={(e) => patch({ crop: e.target.checked })} />
              居中裁切原图
            </label>
          )}
          {sliders.map(([key, label, max]) => (
            <label className="flex items-center gap-3" key={key}>
              {label}
              <Slider
                className="flex-1 min-w-0"
                max={max}
                value={s[key]}
                onChange={(e) => patch({ [key]: +e.target.value })}
              />
              <span className="tabular-nums w-8 text-right">{s[key]}</span>
            </label>
          ))}
          <div className="flex gap-2 items-center">
            <TextField
              className="flex-1"
              value={s.watermark}
              placeholder="水印文字"
              onChange={(e) => patch({ watermark: e.target.value })}
            />
            <label className="flex items-center gap-1">
              <Checkbox checked={s.left} onChange={(e) => patch({ left: e.target.checked })} />
              左下
            </label>
          </div>
          <div className="flex items-center gap-2 border-t border-separator pt-3">
            <TextField
              className="flex-1"
              value={name}
              placeholder="常用风格名称"
              maxLength={30}
              onChange={(e) => rename(e.target.value)}
            />
            <Button disabled={!name.trim()} onClick={saveStyle}>
              保存预设
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            {presets.map((p) => (
              <Button key={p.name} onClick={() => set(p.style)}>
                {p.name}
              </Button>
            ))}
          </div>
        </aside>
      </div>
    </WorkbenchLayout>
  )
}
