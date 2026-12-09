import { useEffect, useRef, useState } from 'react'
import { Button, Select } from '../../ui'
import { clearMermaidCache, renderMermaidSvg } from '../../utils/mermaidRenderer'
import { downloadLocalFile, TextResultActions, WorkbenchLayout, workbenchEditorClass, type WorkbenchToolProps } from './WorkbenchLayout'

const EXAMPLES = {
  flow: 'flowchart TD\n    A[开始] --> B{是否通过?}\n    B -->|是| C[处理完成]\n    B -->|否| D[人工审核]\n    D --> C',
  sequence: 'sequenceDiagram\n    participant U as 用户\n    participant A as 应用\n    U->>A: 提交请求\n    A-->>U: 返回结果',
  state: 'stateDiagram-v2\n    [*] --> Draft\n    Draft --> Review\n    Review --> Published\n    Review --> Draft\n    Published --> [*]'
}

export default function DiagramTool(tool: WorkbenchToolProps) {
  const [source, setSource] = useState(EXAMPLES.flow)
  const [example, setExample] = useState<keyof typeof EXAMPLES>('flow')
  const [svg, setSvg] = useState('')
  const [renderedSource, setRenderedSource] = useState('')
  const [preview, setPreview] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [auto, setAuto] = useState(false)
  const [fitPreview, setFitPreview] = useState(true)
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'))
  const [manualRequest, setManualRequest] = useState<{ source: string } | null>(null)
  const seq = useRef(0)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const requestedSource = auto ? source : manualRequest?.source

  useEffect(() => {
    const sync = () => setDark(document.documentElement.classList.contains('dark'))
    const observer = new MutationObserver(sync)
    observer.observe(document.documentElement, { attributeFilter: ['class', 'data-theme'] })
    return () => { observer.disconnect(); seq.current++; clearMermaidCache() }
  }, [])

  useEffect(() => {
    const request = ++seq.current
    if (!requestedSource?.trim()) {
      setBusy(false)
      setSvg('')
      setRenderedSource('')
      setError('')
      return
    }
    setBusy(true)
    const timer = window.setTimeout(() => {
      setError('')
      queue.current = queue.current.catch(() => undefined).then(async () => {
        if (seq.current !== request) return
        try {
          if (requestedSource.length > 40_000) throw new Error('图表源码超过 40,000 字符')
          const result = await renderMermaidSvg(requestedSource, dark)
          if (seq.current !== request) return
          setSvg(result.svg ?? '')
          setRenderedSource(requestedSource)
          setError(result.error ?? '')
        } catch (err) { if (seq.current === request) { setSvg(''); setError(String(err)) } }
        finally { if (seq.current === request) setBusy(false) }
      })
    }, auto ? 400 : 0)
    return () => window.clearTimeout(timer)
  }, [auto, requestedSource, dark, manualRequest])

  useEffect(() => {
    if (!svg) { setPreview(''); return }
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [svg])

  const markdown = '```mermaid\n' + source + '\n```'
  const exportPng = async () => {
    if (!svg) return
    const image = new Image()
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
    const canvas = document.createElement('canvas')
    try {
      image.src = url
      await image.decode()
      const scale = Math.min(2, 2400 / Math.max(image.naturalWidth, image.naturalHeight, 1))
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
      const context = canvas.getContext('2d')
      if (!context) throw new Error('无法建立画布')
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
      if (!blob) throw new Error('无法生成 PNG')
      downloadLocalFile(blob, 'MarkVault-Diagram.png')
    } catch { setError('PNG 导出遇到图表样式限制，请导出 SVG 矢量图片。') }
    finally { URL.revokeObjectURL(url); canvas.width = canvas.height = 0 }
  }

  return <WorkbenchLayout {...tool} title="流程图工具" actions={<>
    <Button disabled={!svg || busy || renderedSource !== source} onClick={() => downloadLocalFile(new Blob([svg], { type: 'image/svg+xml' }), 'MarkVault-Diagram.svg')}>导出 SVG</Button>
    <Button disabled={!svg || busy || renderedSource !== source} onClick={() => void exportPng()}>导出 PNG</Button>
    <TextResultActions text={source.trim() ? markdown : ''} title="Mermaid 流程图" tool={tool} />
  </>}>
    <div className="flex items-center gap-2 flex-wrap">
      <div className="w-36"><Select ariaLabel="图表示例" value={example} onChange={e => setExample(e.target.value as keyof typeof EXAMPLES)}><option value="flow">流程图</option><option value="sequence">时序图</option><option value="state">状态图</option></Select></div>
      <Button onClick={() => setSource(EXAMPLES[example])}>载入示例</Button>
      <Button pressed={auto} onClick={() => {
        if (auto) setManualRequest(renderedSource ? { source: renderedSource } : null)
        setAuto(!auto)
      }}>实时预览</Button>
      <Button variant="primary" disabled={!source.trim() || busy || auto} onClick={() => setManualRequest({ source })}>刷新预览</Button>
      {busy && <span className="text-secondary text-caption">正在渲染…</span>}
    </div>
    {error && <pre role="alert" className="text-danger whitespace-pre-wrap break-words text-footnote rounded-md bg-danger-soft p-2">{error}</pre>}
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 min-h-0 flex-1">
      <section className="min-w-0 flex flex-col gap-2">
        <h3 className="text-body font-medium">Mermaid 源码</h3>
        <textarea aria-label="Mermaid 源码" rows={12} maxLength={40_000} className={workbenchEditorClass} value={source} onChange={e => setSource(e.target.value)} spellCheck={false} />
      </section>
      <section className="min-w-0 flex flex-col gap-2">
        <div className="flex min-h-7 items-center justify-between gap-2">
          <h3 className="text-body font-medium">图表预览</h3>
          {preview && <Button size="xs" onClick={() => setFitPreview(value => !value)}>{fitPreview ? '查看原尺寸' : '适应窗口'}</Button>}
        </div>
        <div className="flex-1 rounded-lg border border-separator bg-window overflow-auto min-h-48 max-h-[55vh] p-4">
          {preview ? <img src={preview} alt="Mermaid 图表预览" className={fitPreview ? 'mx-auto max-w-full max-h-[48vh] w-auto h-auto object-contain' : 'max-w-none w-auto h-auto'} /> : <p className="text-caption text-secondary text-center py-12">点击「刷新预览」生成图表</p>}
        </div>
        {!auto && preview && renderedSource !== source && <p className="text-caption text-secondary" role="status">源码已修改，刷新后可导出新版图表。</p>}
      </section>
    </div>
  </WorkbenchLayout>
}
