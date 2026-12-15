import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { Quote, Sparkles } from 'lucide-react'
import { cardGradients, cardRatios, cardTemplates, initialCard, type TextCard } from '@shared/textCardTemplates'
import { drawCard, measureCard } from '../../utils/textCardRenderer'
import { registerMemoryCache } from '../../utils/cacheRegistry'
import { Button, Checkbox, DropdownSelect, SegmentedControl, Slider, TextArea, TextField } from '../../ui'
import { downloadLocalFile, useInitialToolText, WorkbenchLayout, type WorkbenchToolProps } from './WorkbenchLayout'
import { useToolVisible } from './useToolVisible'

const example = '在忙碌的日子里，留一点空白。\n\n> 给自己一个慢下来的下午。'
const opts = (labels: string[]) => labels.map((label, i) => ({ value: String(i), label }))
const ranges = [
  ['size', '字号', 14, 28, 1],
  ['line', '行高', 1.4, 2, 0.05],
  ['margin', '边距', 24, 64, 2],
  ['radius', '圆角', 0, 48, 2]
] as const
type Action = 'copy' | 'png' | 'webp' | 'zip' | 'insert'

export default function TextCardTool(tool: WorkbenchToolProps) {
  const [form, set] = useState(initialCard)
  const [preview, toggle] = useState(false)
  const [page, go] = useState(0)
  const [scale, zoom] = useState(2)
  const [busy, wait] = useState(false)
  const [aiQuoteBusy, setAiQuoteBusy] = useState(false)
  const update = (patch: Partial<TextCard>) => set((prev) => ({ ...prev, ...patch }))
  useInitialToolText(tool.initialText, (text) => {
    update({ text })
    go(0)
  })
  useEffect(() => {
    const h = tool.handoff
    if (h?.kind !== 'text-card-transfer') return
    update({ text: h.text, title: h.title ?? '', footer: h.footer ?? '' })
    go(0)
    tool.onConsumeHandoff?.(h.id)
  }, [tool.handoff])
  const canvas = useRef<HTMLCanvasElement>(null)
  const visible = useToolVisible()
  const current = useDeferredValue(form)
  const empty = !current.text && !current.title
  const card = useMemo(() => (empty ? { ...current, text: example } : current), [current, empty])
  const pages = useMemo(() => (visible ? measureCard(card) : []), [card, visible])
  const index = Math.max(0, Math.min(page, pages.length - 1))
  useEffect(() => {
    const node = canvas.current!
    const clear = () => {
      node.width = node.height = 0
    }
    if (visible) drawCard(node, card, pages, index, Math.min(1.5, window.devicePixelRatio))
    else clear()
    const off = registerMemoryCache({
      id: tool.pluginId,
      label: '文字卡片预览',
      getStats: () => ({ entries: Number(node.width > 0), approxBytes: node.width * node.height * 4 }),
      trim: () => {
        if (!visible) clear()
      }
    })
    return () => {
      off()
      clear()
    }
  }, [card, pages, index, visible])

  async function output(action: Action) {
    if (!visible || busy || empty || current !== form) return
    wait(true)
    const out = document.createElement('canvas')
    let inserted = 0
    try {
      const batch = action === 'zip' || action === 'insert'
      const bytes: Uint8Array[] = []
      let size = 0
      let attachments: Parameters<typeof window.api.insertPluginWithAttachments>[0]['attachments'] = []
      for (let i = batch ? 0 : index; i < (batch ? pages.length : index + 1); i++) {
        if (document.hidden) throw new Error('窗口已隐藏，导出已暂停')
        drawCard(out, card, pages, i, scale)
        if (action === 'copy') {
          if (!(await window.api.writeWorkbenchImage(out.toDataURL()))) throw new Error('复制失败')
        } else if (action === 'insert') {
          attachments.push({
            fileName: '文字卡片-' + (i + 1) + '.png',
            mimeType: 'image/png',
            dataBase64: out.toDataURL().split(',')[1],
            placeholder: '{{CARD_' + i + '}}'
          })
          if (attachments.length === 4 || i === pages.length - 1) {
            const res = await window.api.insertPluginWithAttachments({
              attachments,
              markdownTemplate: attachments.map((a) => '\n![文字卡片](' + a.placeholder + ')\n').join('')
            })
            if (!res.ok) throw new Error('插入失败，已写入 ' + inserted + ' 页')
            inserted += attachments.length
            attachments = []
          }
        } else {
          const ext = action === 'webp' ? 'webp' : 'png'
          const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, 'image/' + ext, 0.96))
          if (!blob) throw new Error('无法生成图片')
          if (action !== 'zip') downloadLocalFile(blob, '文字卡片-' + (i + 1) + '.' + ext)
          else {
            size += blob.size
            if (size > 128 * 1024 * 1024 || i >= 500) throw new Error('文件过大，请分段导出')
            bytes.push(new Uint8Array(await blob.arrayBuffer()))
          }
        }
        out.width = out.height = 0
      }
      if (action === 'zip' && !(await window.api.saveCardZip(bytes))) return
      tool.onToast(action === 'copy' ? '已复制图片' : action === 'insert' ? '已插入笔记' : '已生成文件', 'success')
    } catch (error) {
      tool.onToast(error instanceof Error ? error.message : '导出失败', 'error')
    } finally {
      out.width = out.height = 0
      wait(false)
    }
  }
  const disabled = empty || busy || form !== current || !visible
  return (
    <WorkbenchLayout
      {...tool}
      title="文字卡片"
      flush
      icon={<Quote size={16} />}
      onCopyResult={() => void output('copy')}
      toolbar={
        <>
          <div className="flex min-[760px]:hidden">
            <SegmentedControl
              size="sm"
              label="视图"
              value={preview ? 'preview' : 'edit'}
              options={[
                { value: 'edit', label: '编辑' },
                { value: 'preview', label: '预览' }
              ]}
              onChange={(v) => toggle(v === 'preview')}
            />
          </div>
          <label className="inline-flex items-center gap-1.5 text-caption text-tertiary shrink-0">
            <span>模板</span>
            <DropdownSelect
              size="sm"
              className="w-32"
              ariaLabel="模板"
              value={String(form.template)}
              options={opts(cardTemplates.map((t) => t.name))}
              onChange={(v) => update({ template: +v, font: cardTemplates[+v].font, gradient: +v === 1 ? 0 : -1 })}
            />
          </label>
          <label className="inline-flex items-center gap-1.5 text-caption text-tertiary shrink-0">
            <span>比例</span>
            <DropdownSelect
              size="sm"
              className="w-24"
              ariaLabel="比例"
              value={form.ratio}
              options={Object.keys(cardRatios).map((value) => ({
                value,
                label: value === 'auto' ? '自适应' : value
              }))}
              onChange={(v) => update({ ratio: v as TextCard['ratio'] })}
            />
          </label>
          <label className="inline-flex items-center gap-1.5 text-caption text-tertiary shrink-0">
            <span>背景</span>
            <DropdownSelect
              size="sm"
              className="w-28"
              ariaLabel="背景"
              value={String(form.gradient + 1)}
              options={opts(['模板纯色', ...cardGradients.map((g) => g[0])])}
              onChange={(v) => update({ gradient: +v - 1 })}
            />
          </label>
          <label className="inline-flex items-center gap-1.5 text-caption text-tertiary shrink-0">
            <span>清晰度</span>
            <DropdownSelect
              size="sm"
              className="w-28"
              ariaLabel="导出倍率"
              value={String(scale)}
              options={[
                { value: '2', label: '2× 高清' },
                { value: '3', label: '3× 超清' }
              ]}
              onChange={(v) => zoom(+v)}
            />
          </label>
          {empty && (
            <Button
              size="sm"
              variant="plain"
              className="ml-auto"
              onClick={() => update({ text: example })}
            >
              填入示例文案
            </Button>
          )}
        </>
      }
      statusBar={
        empty ? '示例预览 · 输入正文或点击「填入示例文案」即可导出' : pages.length + ' 页 · ' + Array.from(form.text).length + ' 字'
      }
      actions={
        <>
          <Button disabled={disabled} onClick={() => output('png')}>
            保存 PNG
          </Button>
          <Button disabled={disabled} onClick={() => output('webp')}>
            WebP
          </Button>
          <Button disabled={disabled} onClick={() => output('zip')}>
            打包 ZIP
          </Button>
          <Button disabled={disabled || !tool.hasActiveNote} onClick={() => output('insert')}>
            全部插入笔记
          </Button>
          <Button variant="primary" disabled={disabled} onClick={() => output('copy')}>
            复制当前页
          </Button>
        </>
      }
    >
      <div className="flex min-h-0 flex-1">
        <section
          data-guide-target="card-editor"
          className={
            'w-full min-[760px]:w-[39%] min-[760px]:block overflow-y-auto border-r border-separator p-4 space-y-3 ' +
            (preview ? 'hidden' : '')
          }
        >
          <div className="flex items-center gap-2">
            <div className="flex-1 min-w-0">
              <TextField
                data-initial-focus
                aria-label="标题"
                placeholder="标题（选填）"
                value={form.title}
                onChange={(e) => update({ title: e.target.value })}
              />
            </div>
            <Button
              size="sm"
              variant="secondary"
              loading={aiQuoteBusy}
              disabled={!form.text.trim() || aiQuoteBusy}
              icon={<Sparkles className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />}
              title="让 AI 从当前正文提炼金句与短标题"
              onClick={async () => {
                if (!form.text.trim()) return
                setAiQuoteBusy(true)
                try {
                  const res = await window.api?.runAiJob?.<{ title?: string; quote?: string; subtitle?: string }>({
                    capability: 'plugin.text-card-quote',
                    surface: 'plugin:builtin.text-card',
                    tier: 'fast',
                    userPrompt: `请从下方文字中提炼一句最具质感的核心金句（12–42 字）与一个简短标题（4–12 字），严格返回 JSON {"title":"","quote":"","subtitle":""}：\n\n${form.text.slice(0, 2400)}`
                  })
                  if (!res || !res.ok) {
                    tool.onToast(res?.error || 'AI 提炼失败，请检查模型配置', 'error')
                    return
                  }
                  update({
                    title: res.data.title?.trim() || form.title,
                    text: res.data.quote?.trim() || form.text,
                    footer: res.data.subtitle?.trim() || form.footer
                  })
                  tool.onToast('已提炼卡片金句与标题', 'success')
                } finally {
                  setAiQuoteBusy(false)
                }
              }}
            >
              AI 提炼金句
            </Button>
          </div>
          <TextArea
            aria-label="正文"
            placeholder="输入或粘贴正文，支持 Markdown 标题、加粗、列表和引用"
            className="h-44"
            value={form.text}
            onChange={(e) => update({ text: e.target.value })}
          />
          <div className="grid grid-cols-2 gap-2">
            <TextField
              placeholder="出处或署名"
              value={form.footer}
              onChange={(e) => update({ footer: e.target.value })}
            />
            <TextField
              placeholder="水印"
              value={form.watermark}
              onChange={(e) => update({ watermark: e.target.value })}
            />
          </div>
          <div className="flex gap-4 text-footnote">
            {(['date', 'count', 'center'] as const).map((key, i) => (
              <label key={key} className="flex gap-1 items-center">
                <Checkbox checked={form[key]} onChange={(e) => update({ [key]: e.target.checked })} />
                {['日期', '字数', '居中'][i]}
              </label>
            ))}
          </div>
          <div className="border-t border-separator pt-3">
            <SegmentedControl
              label="字体风格"
              fullWidth
              value={form.font}
              options={[
                { value: 'sans', label: '无衬线' },
                { value: 'serif', label: '衬线' },
                { value: 'mono', label: '等宽' }
              ]}
              onChange={(font) => update({ font })}
            />
          </div>
          {ranges.map(([key, label, min, max, step]) => (
            <label key={key} className="flex gap-3 items-center text-footnote text-secondary">
              {label}
              <Slider
                className="flex-1"
                min={min}
                max={max}
                step={step}
                value={form[key]}
                onChange={(e) => update({ [key]: Number(e.target.value) })}
              />
              <span className="w-9 tabular-nums text-right">{form[key]}</span>
            </label>
          ))}
        </section>
        <section
          data-guide-target="card-preview"
          className={
            'min-[760px]:flex min-w-0 flex-1 flex-col gap-3 p-5 bg-subtle ' + (preview ? 'flex' : 'hidden')
          }
        >
          <div className="min-h-0 flex-1 flex justify-center items-center">
            <canvas
              ref={canvas}
              className="max-w-full max-h-full object-contain"
              style={{ filter: 'drop-shadow(0 8px 12px rgb(0 0 0 / 10%))' }}
            />
          </div>
          <div className="flex justify-center gap-3 items-center tabular-nums text-footnote">
            <Button disabled={!index} onClick={() => go(index - 1)}>
              上一页
            </Button>
            {index + 1} / {pages.length}
            <Button disabled={index + 1 >= pages.length} onClick={() => go(index + 1)}>
              下一页
            </Button>
          </div>
        </section>
      </div>
    </WorkbenchLayout>
  )
}
