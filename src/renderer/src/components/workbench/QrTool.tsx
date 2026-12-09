import { useEffect, useRef, useState } from 'react'
import { Button, Select, SegmentedControl } from '../../ui'
import { downloadLocalFile, TextResultActions, WorkbenchLayout, workbenchEditorClass, type WorkbenchToolProps } from './WorkbenchLayout'
import { imageData, imageFileToPng, imageUrlToBlob } from './imageUtils'

export default function QrTool(tool: WorkbenchToolProps) {
  const [mode, setMode] = useState<'generate' | 'decode'>('generate')
  const [text, setText] = useState('')
  const [decoded, setDecoded] = useState('')
  const [level, setLevel] = useState<'L' | 'M' | 'Q' | 'H'>('M')
  const [size, setSize] = useState(512)
  const [preview, setPreview] = useState('')
  const [sourceImage, setSourceImage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const file = useRef<HTMLInputElement>(null)
  const seq = useRef(0)
  useEffect(() => () => { seq.current++ }, [])

  const generate = async () => {
    if (!text.trim() || busy) return
    const request = ++seq.current
    setError('')
    setBusy(true)
    try {
      const { default: QR } = await import('qrcode')
      const data = await QR.toDataURL(text, { width: size, margin: 4, errorCorrectionLevel: level })
      if (seq.current === request) setPreview(data)
    } catch (err) {
      if (seq.current === request) {
        const message = err instanceof Error ? err.message : String(err)
        setError(/too big|too long|cannot contain/i.test(message) ? '内容过长，请缩短内容或降低纠错级别' : message)
      }
    }
    finally { if (seq.current === request) setBusy(false) }
  }
  const decode = async (read: () => Promise<string>) => {
    const request = ++seq.current
    setError('')
    setBusy(true)
    setDecoded('')
    setSourceImage('')
    try {
      const image = await read()
      if (seq.current !== request) return
      setSourceImage(image)
      const pixels = await imageData(image)
      const { default: jsQR } = await import('jsqr')
      if (seq.current !== request) return
      const result = jsQR(pixels.data, pixels.width, pixels.height, { inversionAttempts: 'attemptBoth' })
      if (result) setDecoded(result.data)
      else setError('未检测到二维码，请尝试完整清晰的图片')
    } catch (err) { if (seq.current === request) setError(err instanceof Error ? err.message : String(err)) }
    finally { if (seq.current === request) setBusy(false) }
  }
  const paste = () => void decode(async () => {
    const next = await window.api.readWorkbenchClipboard(true)
    if (next?.kind !== 'image') throw new Error('剪贴板中暂无图片')
    return next.value
  })
  const copyImage = () => void window.api.writeWorkbenchImage(preview).then(copied => {
    tool.onToast(copied ? '二维码图片已复制' : '复制二维码图片失败', copied ? 'success' : 'error')
  }).catch(err => setError(String(err)))
  const downloadImage = async () => {
    try { downloadLocalFile(imageUrlToBlob(preview), 'MarkVault-QR.png') }
    catch (err) { setError(String(err)) }
  }

  return <WorkbenchLayout {...tool} title="二维码工具" actions={mode === 'generate' ?
    <><Button disabled={!preview} onClick={() => void downloadImage()}>保存 PNG</Button><Button variant="primary" disabled={!preview} onClick={copyImage}>复制二维码图片</Button></> :
    <TextResultActions text={decoded} title="二维码内容" tool={tool} />}>
    <SegmentedControl fullWidth label="二维码操作" value={mode} options={[{ value: 'generate', label: '生成' }, { value: 'decode', label: '识别' }]} onChange={next => {
      if (next === mode) return
      seq.current++; setBusy(false); setError(''); setMode(next)
    }} />
    {error && <p role="alert" className="text-danger text-footnote">{error}</p>}
    {mode === 'generate' ? <div className="grid grid-cols-1 md:grid-cols-2 gap-3 flex-1 min-h-0">
      <section className="flex flex-col gap-3 min-w-0">
        <textarea aria-label="二维码内容" className={workbenchEditorClass} value={text} disabled={busy} maxLength={2953} onChange={e => { setText(e.target.value); setPreview(''); setError('') }}
          onKeyDown={event => {
            if (!event.nativeEvent.isComposing && event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void generate() }
          }} rows={8} placeholder="输入文本或网址" />
        <div className="flex items-end flex-wrap gap-2">
          <Select label="尺寸" disabled={busy} value={size} onChange={e => { setSize(Number(e.target.value)); setPreview(''); setError('') }}>
            {[256, 512, 1024].map(width => <option key={width} value={width}>{width} × {width}</option>)}
          </Select>
          <Select label="纠错级别" disabled={busy} value={level} onChange={e => { setLevel(e.target.value as typeof level); setPreview(''); setError('') }}><option value="L">L（低）</option><option value="M">M（中）</option><option value="Q">Q（高）</option><option value="H">H（最高）</option></Select>
          <Button className="ml-auto" variant="plain" disabled={!text || busy} onClick={() => { setText(''); setPreview(''); setError('') }}>清空</Button>
          <Button variant="primary" shortcut="Mod+Enter" disabled={!text.trim() || busy} onClick={() => void generate()}>{busy ? '生成中…' : '生成二维码'}</Button>
        </div>
      </section>
      <div className="flex items-center justify-center min-h-52 border border-separator rounded-lg bg-subtle p-3">{preview ? <img src={preview} alt="生成的二维码" className="w-full max-w-72 aspect-square rounded-sm object-contain" /> : <p className="text-secondary text-footnote">生成后预览二维码</p>}</div>
    </div> : <div className="grid grid-cols-1 md:grid-cols-2 gap-3 flex-1">
      <section className="flex flex-col gap-2 min-w-0">
        <input ref={file} type="file" accept="image/*" className="hidden" onChange={e => { const chosen = e.target.files?.[0]; e.target.value = ''; if (chosen) void decode(() => imageFileToPng(chosen, 2048)) }} />
        <div className="flex gap-2"><Button disabled={busy} onClick={() => file.current?.click()}>选择二维码图片</Button><Button disabled={busy} onClick={paste}>读取剪贴板</Button></div>
        <div className="min-h-48 border border-dashed border-separator rounded-lg bg-subtle flex items-center justify-center p-3" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); const chosen = e.dataTransfer.files[0]; if (chosen && !busy) void decode(() => imageFileToPng(chosen, 2048)) }}>{sourceImage ? <img src={sourceImage} alt="被识别的二维码" className="max-w-full max-h-72 object-contain" /> : <p className="text-secondary">可拖入图片</p>}</div>
      </section>
      <textarea aria-label="二维码识别结果" className={workbenchEditorClass} value={decoded} onChange={e => setDecoded(e.target.value)} rows={10} placeholder={busy ? '正在识别…' : '识别结果，可直接修改'} />
    </div>}
  </WorkbenchLayout>
}
