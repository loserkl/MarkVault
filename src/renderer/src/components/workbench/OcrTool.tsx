import { useEffect, useRef, useState } from 'react'
import { Button, SegmentedControl, Select } from '../../ui'
import { TextResultActions, WorkbenchLayout, workbenchEditorClass, downloadLocalFile, type WorkbenchToolProps } from './WorkbenchLayout'
import { imageFileToPng } from './imageUtils'

export default function OcrTool(tool: WorkbenchToolProps) {
  const [image, setImage] = useState('')
  const [language, setLanguage] = useState<'auto' | 'zh' | 'en'>('auto')
  const [text, setText] = useState('')
  const [table, setTable] = useState('')
  const [mode, setMode] = useState<'text' | 'table'>('text')
  const [busy, setBusy] = useState(false)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const file = useRef<HTMLInputElement>(null)
  const sequence = useRef(0)
  const running = useRef(false)
  useEffect(() => () => { sequence.current++; if (running.current) void window.api.cancelWorkbenchJob().catch(() => undefined) }, [])

  const replaceImage = async (read: () => Promise<string>) => {
    const request = ++sequence.current
    setReading(true)
    setError('')
    if (running.current) {
      running.current = false
      setBusy(false)
      await window.api.cancelWorkbenchJob().catch(() => undefined)
    }
    try {
      const next = await read()
      if (sequence.current !== request) return
      setImage(next)
      setText('')
      setTable('')
      setError('')
    } catch (err) {
      if (sequence.current === request) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (sequence.current === request) setReading(false)
    }
  }
  const recognize = async () => {
    if (!image || reading || running.current) return
    const request = ++sequence.current
    setError('')
    setBusy(true)
    running.current = true
    try {
      const result = await window.api.workbenchOcr(image, language)
      if (sequence.current !== request) return
      setText(result.text)
      setTable(result.table)
      if (!result.text) setError('未检测到文字，请尝试更清晰的图片')
    } catch (err) {
      if (sequence.current === request) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (sequence.current === request) {
        setBusy(false)
        running.current = false
      }
    }
  }
  const cancel = () => {
    sequence.current++
    running.current = false
    setBusy(false)
    void window.api.cancelWorkbenchJob().catch(() => undefined)
  }
  const onPaste = () => void replaceImage(async () => {
    const next = await window.api.readWorkbenchClipboard(true)
    if (next?.kind !== 'image') throw new Error('剪贴板中暂无图片')
    return next.value
  })
  const result = mode === 'text' ? text : table
  return <WorkbenchLayout {...tool} title="OCR 文字识别" actions={<>
    <Button disabled={!result} onClick={() => downloadLocalFile(new Blob([result], { type: 'text/plain;charset=utf-8' }), mode === 'text' ? 'OCR.txt' : 'OCR.tsv')}>导出{mode === 'text' ? '文本' : '表格'}</Button>
    <TextResultActions text={result} title="OCR 识别结果" tool={tool} />
  </>}>
    <div className="flex items-center flex-wrap gap-2">
      <input ref={file} type="file" accept="image/*" className="hidden" onChange={e => {
        const chosen = e.target.files?.[0]
        e.target.value = ''
        if (chosen) void replaceImage(() => imageFileToPng(chosen))
      }} />
      <Button onClick={() => file.current?.click()}>选择图片</Button>
      <Button onClick={onPaste}>粘贴图片</Button>
      <div className="w-36"><Select ariaLabel="识别语言" value={language} onChange={e => setLanguage(e.target.value as typeof language)}><option value="auto">自动识别</option><option value="zh">中文</option><option value="en">英文</option></Select></div>
      {busy ? <Button variant="danger" onClick={cancel}>取消识别</Button> : <Button variant="primary" disabled={!image || reading} onClick={() => void recognize()}>识别文字</Button>}
      <Button variant="plain" disabled={(!image && !reading) || busy} onClick={() => {
        sequence.current++; setReading(false); setImage(''); setText(''); setTable(''); setError('')
      }}>清空</Button>
    </div>
    {reading && <p role="status" className="text-caption text-secondary">正在读取图片…</p>}
    {error && <p role="alert" className="text-danger text-footnote break-words">{error}</p>}
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 flex-1 min-h-0">
      <section className="flex flex-col gap-2 min-w-0">
        <h3 className="text-body font-medium">识别图片</h3>
        <div className="border border-dashed border-separator-strong min-h-48 rounded-lg bg-subtle flex items-center justify-center p-3 flex-1"
          onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); const chosen = e.dataTransfer.files[0]; if (chosen) void replaceImage(() => imageFileToPng(chosen)) }}>
          {image ? <img src={image} alt="OCR 源图片" className="max-h-[50vh] max-w-full object-contain" /> : <button type="button" className="text-secondary text-footnote" onClick={() => file.current?.click()}>选择或拖入图片</button>}
        </div>
      </section>
      <section className="flex flex-col gap-2 min-w-0">
        <SegmentedControl label="结果类型" value={mode} fullWidth options={[{ value: 'text', label: '文字' }, { value: 'table', label: '表格 TSV' }]} onChange={setMode} />
        <textarea rows={10} aria-label="识别结果" className={workbenchEditorClass} value={result} readOnly={busy || reading} onChange={e => mode === 'text' ? setText(e.target.value) : setTable(e.target.value)} placeholder={busy ? '正在识别…' : mode === 'text' ? '识别后的文字可在这里编辑' : '识别后的表格可在这里校正，再导出 TSV'} />
      </section>
    </div>
  </WorkbenchLayout>
}
