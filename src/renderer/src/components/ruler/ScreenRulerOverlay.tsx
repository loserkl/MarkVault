import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Copy, Crosshair, Eraser, Minus, Pin, Plus, RotateCw, X } from 'lucide-react'
import type { RulerAction, RulerState } from '@shared/rulerWindow'
import {
  formatRulerValue, rulerAspect, rulerColor, rulerLine, scanRulerEdges,
  type RulerPoint, type RulerRect
} from '@shared/screenRulerEdge'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
const red = 'rgb(238 65 72)'
const cyan = 'rgb(33 189 230)'
const navy = 'rgb(15 28 44 / 95%)'
type Run = (a: RulerAction) => Promise<boolean>

export default function ScreenRulerOverlay() {
  const [state, set] = useState<RulerState>()
  const [notice, show] = useState('')
  const run = useCallback<Run>(async action => {
    try {
      await window.api.rulerAction(action)
      if (action.type === 'copy' || action.type === 'copy-image') show('已复制')
      return true
    } catch (e) {
      show(e instanceof Error ? e.message : '标尺操作失败')
      return false
    }
  }, [])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => show(''), 2200)
    return () => window.clearTimeout(timer)
  }, [notice])
  useLayoutEffect(() => {
    for (const el of [document.documentElement, document.body, document.getElementById('root')]) {
      el?.style.setProperty('background', 'transparent', 'important')
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') void run({ type: 'close' })
    }
    window.addEventListener('keydown', key)
    const off = window.api.onRulerChanged(set)
    window.api.rulerState().then(s => {
      set(s)
      if (s.error) show(s.error)
    }).catch(() => show('无法读取设置，请按 Esc 退出'))
    return () => { off(); window.removeEventListener('keydown', key) }
  }, [run])
  return <>
    {state?.mode === 'bar' && <Bar state={state} run={run} />}
    {state?.mode === 'inspect' && state.frameUrl && <Inspector frameUrl={state.frameUrl} run={run} />}
    {notice && <div role="status" className="fixed top-1 left-1/2 -translate-x-1/2 bg-ink text-on-ink px-2 py-1 text-caption rounded-md pointer-events-none text-center w-max max-w-full">{notice}</div>}
  </>
}

const units = ['px', 'phys', 'pt', 'rem'] as const
function Bar({ state, run }: { state: RulerState; run: Run }) {
  const { vertical, opacity, scale, unit, rootSize } = state
  const canvas = useRef<HTMLCanvasElement>(null)
  const [length, size] = useState(() => vertical ? innerHeight : innerWidth)
  const [cursor, point] = useState<number | null>(null)
  const [anchors, mark] = useState<number[]>([])
  const drag = useRef<{ x: number; y: number; mode: 'start' | 'end' | 'move'; moved: boolean } | null>(null)
  const display = (n: number) => formatRulerValue(n, unit, scale, rootSize)
  function fade(delta: number) {
    void run({ type: 'prefs', patch: { opacity: clamp(Math.round(opacity * 100 + delta) / 100, .4, .95) } })
  }
  useLayoutEffect(() => {
    const resize = () => size(vertical ? innerHeight : innerWidth)
    const key = (e: KeyboardEvent) => {
      const step = e.shiftKey ? 10 : 1
      if (e.key.toLowerCase() === 'r' && !e.repeat) void run({ type: 'rotate' })
      if (e.key === 'Delete' || e.key === 'Backspace') mark([])
      if (!e.key.startsWith('Arrow')) return
      e.preventDefault()
      const dx = e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0
      const dy = e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0
      void run({ type: 'move', dx, dy })
    }
    resize()
    window.addEventListener('resize', resize)
    window.addEventListener('keydown', key)
    return () => { window.removeEventListener('resize', resize); window.removeEventListener('keydown', key) }
  }, [vertical, run])

  useLayoutEffect(() => {
    const el = canvas.current!
    const width = Math.round(length * scale), height = Math.round(76 * scale)
    if (el.width !== width) el.width = width
    if (el.height !== height) el.height = height
    const ctx = el.getContext('2d')!
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    ctx.clearRect(0, 0, length, 76)
    const hairline = 1 / scale
    const align = (x: number) => Math.round(x * scale) / scale
    ctx.font = '10px ui-monospace, monospace'
    ctx.textAlign = 'center'
    for (let x = 0; x < length; x++) {
      const h = x % 50 === 0 ? 18 : x % 10 === 0 ? 12 : x % 5 === 0 ? 8 : 4
      ctx.fillStyle = h >= 12 ? navy : h === 8 ? 'rgb(67 82 104)' : 'rgb(152 164 179)'
      ctx.fillRect(align(x), 0, hairline, h)
      if (h === 18) ctx.fillText(display(x).split(' ')[0], x === 0 ? 6 : x, 29)
    }
    ctx.fillStyle = 'rgb(0 108 185)'
    const marks = anchors.filter(x => x <= length)
    marks.forEach((x, i) => {
      ctx.fillRect(align(x), 0, 2 * hairline, 46)
      const prev = marks[i - 1]
      if (prev == null) return
      const label = 'Δ ' + display(x - prev).split(' ')[0]
      if (x - prev > ctx.measureText(label).width + 4) ctx.fillText(label, (x + prev) / 2, 43)
    })
    if (cursor !== null) {
      ctx.fillStyle = red
      ctx.fillRect(align(cursor), 0, 2 * hairline, 46)
    }
  }, [anchors, cursor, length, scale, unit, rootSize])

  const location = (e: React.PointerEvent) => clamp(Math.round(vertical ? e.clientY : e.clientX), 0, length)
  const compact = length < 340
  const left = anchors.filter(x => x < (cursor ?? length)).at(-1)
  const endCursor = vertical ? 'ns-resize' : 'ew-resize'
  return <main className="absolute left-0 top-0 overflow-hidden select-none text-primary bg-window"
    style={{ opacity, width: length, height: 76, transformOrigin: 'top left', transform: vertical ? 'translateX(76px) rotate(90deg)' : undefined }}
    onWheel={e => fade(e.deltaY > 0 ? -5 : 5)}>
    <div className="relative h-full cursor-grab active:cursor-grabbing"
      onPointerDown={e => {
        if (e.button !== 0 || !e.isPrimary) return
        const x = location(e)
        drag.current = { x: e.screenX, y: e.screenY, mode: x < 10 ? 'start' : x > length - 10 ? 'end' : 'move', moved: false }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={e => {
        const d = drag.current
        if (!d) { point(location(e)); return }
        const dx = e.screenX - d.x, dy = e.screenY - d.y
        if (!dx && !dy) return
        d.moved = true
        d.x = e.screenX
        d.y = e.screenY
        point(null)
        if (d.mode === 'move') void run({ type: 'move', dx, dy })
        else void run({ type: 'resize', start: d.mode === 'start', delta: vertical ? dy : dx })
      }}
      onPointerUp={e => {
        const d = drag.current
        drag.current = null
        if (d && !d.moved && d.mode === 'move') {
          const x = location(e)
          mark(prev => prev.includes(x) ? prev.filter(n => n !== x) : [...prev, x].sort((a, b) => a - b))
        }
      }}
      onPointerCancel={() => { drag.current = null }}
      onPointerLeave={() => point(null)}
      onDoubleClick={e => void run({ type: 'copy', value: display(vertical ? e.clientY : e.clientX) })}>
      <canvas ref={canvas} className="absolute inset-0 w-full h-full" style={{ background: 'rgb(241 246 251)' }} />
      <div className="absolute inset-x-0 bottom-0 h-7 bg-window" />
      {[true, false].map(start => <span key={String(start)} className="absolute h-full w-2.5 flex justify-center items-end pb-1.5" style={{ cursor: endCursor, [start ? 'left' : 'right']: 0 }}>
        <span className="w-1 h-4 rounded-sm bg-ink/30" />
      </span>)}
    </div>
    <div className="absolute bottom-0 h-7 inset-x-2.5 flex items-center gap-0.5 pointer-events-none">
      <div className="flex-1 truncate text-caption px-1 font-semibold tabular-nums">
        {display(cursor ?? length)}
        {!compact && left != null && <span className="ml-2 text-accent">Δ {display((cursor ?? length) - left)}</span>}
      </div>
      <div className="flex items-center pointer-events-auto">
        {!compact && <>
          <IconButton nativeTooltip label="降低不透明度" size="xs" onClick={() => fade(-5)}><Minus size={13} /></IconButton>
          <span className="text-caption tabular-nums text-secondary">{Math.round(opacity * 100)}%</span>
          <IconButton nativeTooltip label="提高不透明度" size="xs" onClick={() => fade(5)}><Plus size={13} /></IconButton>
          <IconButton nativeTooltip label="清除参考线" size="xs" onClick={() => mark([])}><Eraser size={14} /></IconButton>
        </>}
        <Button variant="plain" size="xs" title="切换单位" onClick={() => run({ type: 'prefs', patch: { unit: units[(units.indexOf(unit) + 1) % units.length] } })}>{unit}</Button>
        <IconButton nativeTooltip label="旋转 (R)" size="xs" onClick={() => run({ type: 'rotate' })}><RotateCw size={14} /></IconButton>
        <IconButton nativeTooltip label="冻结测距" size="xs" onClick={() => run({ type: 'open', mode: 'inspect' })}><Crosshair size={14} /></IconButton>
        <IconButton nativeTooltip label="退出 (Esc)" size="xs" danger onClick={() => run({ type: 'close' })}><X size={15} /></IconButton>
      </div>
    </div>
  </main>
}

type Measurement = { start: RulerPoint; end: RulerPoint; line: boolean }
function measure(ctx: CanvasRenderingContext2D, width: number, height: number, zoom: number,
  cursor: RulerPoint, drag?: Measurement, edges?: RulerRect) {
  const { x, y } = cursor
  ctx.save()
  ctx.lineWidth = Math.max(1, zoom)
  ctx.strokeStyle = cyan
  ctx.fillStyle = 'rgb(33 189 230 / 10%)'
  ctx.shadowBlur = 2 * zoom
  ctx.shadowColor = navy
  let label = ''
  let labelX = x, labelY = y
  if (drag?.line) {
    const { start, end } = drag
    const { dx, dy, distance, angle } = rulerLine(start, end)
    ctx.beginPath()
    ctx.moveTo(start.x, start.y)
    ctx.lineTo(end.x, end.y)
    ctx.stroke()
    for (const p of [start, end]) {
      ctx.fillStyle = cyan
      ctx.beginPath()
      ctx.arc(p.x, p.y, 3 * zoom, 0, Math.PI * 2)
      ctx.fill()
    }
    labelX = (start.x + end.x) / 2
    labelY = (start.y + end.y) / 2
    label = 'ΔX ' + dx + '   ΔY ' + dy + '   ' + distance.toFixed(2) + ' px   ' + angle.toFixed(1) + '°'
  } else if (edges || drag) {
    const { left, top, right, bottom } = drag ? {
      left: Math.min(drag.start.x, drag.end.x), top: Math.min(drag.start.y, drag.end.y),
      right: Math.max(drag.start.x, drag.end.x), bottom: Math.max(drag.start.y, drag.end.y)
    } : edges!
    const w = right - left, h = bottom - top
    ctx.fillRect(left, top, w, h)
    ctx.strokeRect(left, top, w, h)
    if (!drag) {
      ctx.setLineDash([3 * zoom, 2 * zoom])
      ctx.beginPath()
      ctx.moveTo(left, y)
      ctx.lineTo(right, y)
      ctx.moveTo(x, top)
      ctx.lineTo(x, bottom)
      ctx.stroke()
    }
    label = w + ' × ' + h + ' px   ' + (drag
      ? w * h + ' px²   ' + rulerAspect(w, h)
      : '← ' + (x - left) + '   → ' + (right - x - 1) + '   ↑ ' + (y - top) + '   ↓ ' + (bottom - y - 1))
    labelX = (left + right) / 2
    labelY = top
  }
  if (label) {
    ctx.font = '600 ' + 12 * zoom + 'px system-ui, sans-serif'
    const w = ctx.measureText(label).width + 20 * zoom, h = 26 * zoom
    const left = clamp(labelX - w / 2, 0, width - w)
    const top = clamp(labelY > h + 6 * zoom ? labelY - h - 5 * zoom : labelY + 5 * zoom, 0, height - h)
    ctx.fillStyle = navy
    ctx.beginPath()
    ctx.roundRect(left, top, w, h, 6 * zoom)
    ctx.fill()
    ctx.shadowBlur = 0
    ctx.fillStyle = 'white'
    ctx.textBaseline = 'middle'
    ctx.fillText(label, left + 10 * zoom, top + h / 2)
  }
  ctx.restore()
}

function Inspector({ frameUrl, run }: { frameUrl: string; run: Run }) {
  const base = useRef<HTMLCanvasElement>(null)
  const layer = useRef<HTMLCanvasElement>(null)
  const lens = useRef<HTMLCanvasElement>(null)
  const loupe = useRef<HTMLDivElement>(null)
  const details = useRef<HTMLDivElement>(null)
  const [error, fail] = useState('')
  const [top, dock] = useState(false)
  const [threshold, showThreshold] = useState(24)
  const [ready, loaded] = useState(false)
  const commands = useRef<(cmd: string) => void>(() => {})
  useEffect(() => {
    const backdrop = base.current!, overlay = layer.current!, magnifier = lens.current!
    const source = backdrop.getContext('2d', { willReadFrequently: true })!
    const ctx = overlay.getContext('2d')!, view = magnifier.getContext('2d')!
    const image = new Image()
    let pixels: ImageData | undefined
    let position = { x: 0, y: 0 }
    let frozen: Measurement | undefined
    let tolerance = 24, raf = 0, dragging = false, alt = false, busy = false
    let disposed = false
    function paint() {
      raf = 0
      if (!pixels || disposed || !loupe.current || !details.current) return
      const { width, height } = pixels
      const { x, y } = position
      const sx = width / innerWidth, sy = height / innerHeight
      const edges = alt || frozen ? undefined : scanRulerEdges(pixels, position, tolerance)
      ctx.clearRect(0, 0, width, height)
      measure(ctx, width, height, sx, position, frozen, edges)
      const { hex, rgb } = rulerColor(pixels, position)
      const size = 17 * 8
      view.imageSmoothingEnabled = false
      view.fillStyle = navy
      view.fillRect(0, 0, size, size)
      view.drawImage(backdrop, x - 8, y - 8, 17, 17, 0, 0, size, size)
      view.fillStyle = 'rgb(0 0 0 / 25%)'
      for (let n = 0; n <= size; n += 8) {
        view.fillRect(n, 0, 1, size)
        view.fillRect(0, n, size, 1)
      }
      view.strokeStyle = 'white'
      view.lineWidth = 3
      view.strokeRect(64, 64, 8, 8)
      view.strokeStyle = red
      view.lineWidth = 1
      view.strokeRect(64, 64, 8, 8)
      details.current.textContent = '(' + x + ', ' + y + ') · 8×\n' + hex + '  ' + rgb
      const lx = x / sx, ly = y / sy
      const left = lx + 220 <= innerWidth ? lx + 18 : lx - 216
      const top = ly + 230 <= innerHeight ? ly + 18 : ly - 218
      loupe.current.style.transform = 'translate(' + Math.max(0, left) + 'px,' + Math.max(0, top) + 'px)'
    }
    function draw() {
      if (!raf && !document.hidden) raf = requestAnimationFrame(paint)
    }
    image.crossOrigin = 'anonymous'
    image.onload = () => {
      if (disposed) return
      try {
        const width = backdrop.width = overlay.width = image.naturalWidth
        const height = backdrop.height = overlay.height = image.naturalHeight
        source.drawImage(image, 0, 0)
        pixels = source.getImageData(0, 0, width, height)
        position = { x: Math.floor(width / 2), y: Math.floor(height / 2) }
        loaded(true)
        draw()
      } catch { fail('无法读取像素，请退出后重新测量') }
      image.onload = image.onerror = null
      image.removeAttribute('src')
    }
    image.onerror = () => fail('未能载入画面，请切换到悬浮直尺')
    image.src = frameUrl
    function pointer(e: PointerEvent) {
      if (!pixels) return
      position = {
        x: clamp(Math.floor(e.clientX * pixels.width / innerWidth), 0, pixels.width - 1),
        y: clamp(Math.floor(e.clientY * pixels.height / innerHeight), 0, pixels.height - 1)
      }
      alt = e.altKey
      if (dragging && frozen) frozen = { ...frozen, end: position, line: e.shiftKey }
      draw()
    }
    function start(e: PointerEvent) {
      if (!pixels || e.button !== 0) return
      pointer(e)
      overlay.setPointerCapture(e.pointerId)
      dragging = true
      frozen = { start: position, end: position, line: e.shiftKey }
    }
    function end(e: PointerEvent) {
      if (!dragging) return
      pointer(e)
      dragging = false
      if (frozen && rulerLine(frozen.start, frozen.end).distance < 1) frozen = undefined
      draw()
    }
    function wheel(e: WheelEvent) {
      e.preventDefault()
      tolerance = clamp(tolerance + (e.deltaY < 0 ? 2 : -2), 8, 60)
      showThreshold(tolerance)
      draw()
    }
    async function command(cmd: string) {
      if (busy || !pixels || disposed) return
      if (cmd === 'clear') {
        frozen = undefined
        dragging = false
        draw()
      } else if (cmd === 'color') {
        await run({ type: 'copy', value: rulerColor(pixels, position).hex })
      } else if (cmd === 'pin' || cmd === 'copy-image') {
        busy = true
        const out = document.createElement('canvas')
        try {
          if (raf) { cancelAnimationFrame(raf); paint() }
          out.width = pixels.width
          out.height = pixels.height
          const context = out.getContext('2d')!
          context.drawImage(backdrop, 0, 0)
          context.drawImage(overlay, 0, 0)
          const value = out.toDataURL('image/png')
          out.width = out.height = 0
          if (await run({ type: cmd, value }) && cmd === 'pin' && !disposed) await run({ type: 'close' })
        } catch { fail('无法导出标注画面') }
        finally { out.width = out.height = 0; busy = false }
      }
    }
    commands.current = command
    function key(e: KeyboardEvent) {
      if (e.key === 'Alt') { alt = e.type === 'keydown'; draw() }
      if (e.key === 'Shift' && dragging && frozen) { frozen.line = e.type === 'keydown'; draw() }
      if (e.type !== 'keydown' || e.repeat) return
      if (e.key.toLowerCase() === 'c') void command(e.metaKey || e.ctrlKey ? 'copy-image' : 'color')
      if (e.key.toLowerCase() === 'p') void command('pin')
      if (e.key === 'Backspace' || e.key === 'Delete') void command('clear')
      if (e.key.toLowerCase() === 'm') dock(v => !v)
    }
    overlay.addEventListener('pointerdown', start)
    overlay.addEventListener('pointermove', pointer)
    overlay.addEventListener('pointerup', end)
    overlay.addEventListener('pointercancel', end)
    overlay.addEventListener('wheel', wheel, { passive: false })
    window.addEventListener('keydown', key)
    window.addEventListener('keyup', key)
    document.addEventListener('visibilitychange', draw)
    return () => {
      disposed = true
      cancelAnimationFrame(raf)
      image.onload = image.onerror = null
      image.removeAttribute('src')
      overlay.removeEventListener('pointerdown', start)
      overlay.removeEventListener('pointermove', pointer)
      overlay.removeEventListener('pointerup', end)
      overlay.removeEventListener('pointercancel', end)
      overlay.removeEventListener('wheel', wheel)
      window.removeEventListener('keydown', key)
      window.removeEventListener('keyup', key)
      document.removeEventListener('visibilitychange', draw)
      commands.current = () => {}
      pixels = undefined
      backdrop.width = backdrop.height = overlay.width = overlay.height = 0
    }
  }, [frameUrl, run])

  return <main className="fixed inset-0 select-none">
    <canvas ref={base} className="absolute inset-0 w-full h-full" />
    <canvas ref={layer} className="absolute inset-0 w-full h-full cursor-crosshair" />
    <div ref={loupe} className="absolute left-0 top-0 pointer-events-none rounded-xl shadow-popover text-on-ink bg-ink p-2 flex flex-col items-center"
      style={{ width: 198, visibility: ready ? 'visible' : 'hidden' }}>
      <canvas ref={lens} width={136} height={136} className="rounded-md" />
      <div ref={details} className="mt-1.5 whitespace-pre text-center text-micro font-mono tabular-nums leading-relaxed" />
    </div>
    <div className={'absolute left-1/2 -translate-x-1/2 bg-window text-primary border border-separator shadow-modal rounded-xl p-2 flex items-center gap-1 whitespace-nowrap ' + (top ? 'top-4' : 'bottom-4')}>
      <Button size="xs" variant="plain" title="移动工具栏 (M)" onClick={() => dock(!top)}>{top ? '移到底部' : '移到顶部'}</Button>
      <span className="text-caption text-secondary px-2 tabular-nums">
        {error || (ready ? '滚轮调容差 ' + threshold + ' · Alt 暂停吸附 · Shift 拖动测距' : '正在读取画面…')}
      </span>
      <IconButton nativeTooltip size="sm" label="清除测量 (Delete)" onClick={() => commands.current('clear')}><Eraser size={15} strokeWidth={1.75} /></IconButton>
      <Button size="sm" disabled={!ready} onClick={() => commands.current('color')}>取色 C</Button>
      <Button size="sm" disabled={!ready} icon={<Copy size={14} strokeWidth={1.75} />} onClick={() => commands.current('copy-image')}>复制 PNG</Button>
      <Button size="sm" disabled={!ready} icon={<Pin size={14} strokeWidth={1.75} />} onClick={() => commands.current('pin')}>贴屏 P</Button>
      <Button size="sm" variant="plain" onClick={() => run({ type: 'open', mode: 'bar' })}>直尺</Button>
      <IconButton nativeTooltip label="退出 (Esc)" danger onClick={() => run({ type: 'close' })}><X size={16} strokeWidth={1.75} /></IconButton>
    </div>
  </main>
}
