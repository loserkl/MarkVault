import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'

const IS_MAC = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent)
const MOD_WHEEL_LABEL = IS_MAC ? '⌘+' : 'Ctrl+'
import {
  ArrowLeftRight,
  ChevronDown,
  Copy,
  Download,
  Maximize2,
  Minimize2,
  RefreshCw,
  Sparkles,
  Trash2,
  Workflow,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import {
  Button,
  IconButton,
  MenuItem,
  PortalMenu,
  SegmentedControl,
  Select,
  Switch
} from '../../ui'
import { resolveDiagramPreviewState } from '@shared/waveEBuiltinHelpers'
import {
  computeAutoFlowLayout,
  NON_IT_FLOW_PRESETS,
  parseMermaidFlowchart,
  serializeFlowchartToMermaid
} from '../../utils/flowchartCodec'
import { renderMermaidSvg, type MermaidRenderOptions } from '../../utils/mermaidRenderer'
import { hasSvgForeignObject, normalizeMermaidSvgForRaster } from '../../utils/mermaidExport'
const FlowchartCanvasEditor = lazy(() =>
  import('../editor/FlowchartCanvasEditor').then((m) => ({ default: m.FlowchartCanvasEditor }))
)
import { SplitPane } from './SplitPane'
import {
  downloadLocalFile,
  formatWorkbenchError,
  PaneHeader,
  TextResultActions,
  WorkbenchLayout,
  workbenchFlushEditorClass,
  useInitialToolText,
  type WorkbenchToolProps
} from './WorkbenchLayout'

const DIAGRAM_TEMPLATES: Array<{ id: string; label: string; group: string; code: string }> = [
  ...NON_IT_FLOW_PRESETS.slice(0, 4).map((p) => ({
    id: `biz-${p.id}`,
    label: `${p.label}（可视化）`,
    group: '日常办公',
    code: serializeFlowchartToMermaid(p.graph)
  })),
  {
    id: 'flow-td',
    label: '系统流程 (纵向 TD)',
    group: '流程',
    code: `flowchart TD\n  A([收到请求]) --> B{参数校验}\n  B -->|通过| C[写入本地 SQLite]\n  B -->|失败| D[返回错误详情]\n  C --> E[异步 Git 同步]\n  E --> F([完成])`
  },
  {
    id: 'flow-lr',
    label: '架构拓扑图 (横向 LR)',
    group: '流程',
    code: `flowchart LR\n  Client[客户端] --> Gateway[API 网关]\n  subgraph Core[核心服务]\n    Gateway --> Auth[认证服务]\n    Gateway --> Order[订单服务]\n  end\n  Order --> DB[(MySQL)]\n  Order --> MQ((Kafka))`
  },
  {
    id: 'sequence',
    label: '时序图 (Sequence)',
    group: '交互',
    code: `sequenceDiagram\n  autonumber\n  participant U as 用户\n  participant App as MarkVault\n  participant Git as 远端仓库\n  U->>App: 编辑并保存笔记\n  App->>App: 写入本地 SQLite\n  App->>Git: 拉取并三路合并\n  Git-->>App: 推送成功\n  App-->>U: 显示已同步`
  },
  {
    id: 'state',
    label: '状态机图 (State)',
    group: '交互',
    code: `stateDiagram-v2\n  [*] --> Draft: 新建\n  Draft --> Review: 提交审核\n  Review --> Approved: 通过\n  Review --> Draft: 退回修改\n  Approved --> Published: 发布\n  Published --> [*]`
  },
  {
    id: 'er',
    label: 'ER 实体关系图',
    group: '数据',
    code: `erDiagram\n  USER ||--o{ ORDER : places\n  ORDER ||--|{ ORDER_ITEM : contains\n  PRODUCT ||--o{ ORDER_ITEM : referenced_by\n  USER {\n    bigint id PK\n    string email\n  }\n  ORDER {\n    bigint id PK\n    decimal amount\n    string status\n  }`
  },
  {
    id: 'class',
    label: '类图 (Class)',
    group: '数据',
    code: `classDiagram\n  class NoteService {\n    +listNotes()\n    +saveNote(patch)\n  }\n  class SyncEngine {\n    +pull()\n    +merge3Way()\n    +push()\n  }\n  NoteService --> SyncEngine : triggers`
  },
  {
    id: 'gantt',
    label: '甘特图 (Gantt)',
    group: '规划',
    code: `gantt\n  title 版本发布排期\n  dateFormat YYYY-MM-DD\n  section 设计与研发\n  原型评审 :done, a1, 2026-12-01, 2d\n  核心开发 :active, a2, after a1, 5d\n  section 测试发布\n  回归测试 :a3, after a2, 2d\n  灰度上线 :milestone, after a3, 1d`
  },
  {
    id: 'mindmap',
    label: '思维导图 (Mindmap)',
    group: '规划',
    code: `mindmap\n  root((知识管理))\n    输入\n      阅读摘录\n      会议纪要\n      截图贴图\n    整理\n      双链图谱\n      标签体系\n    输出\n      技术方案\n      复盘总结`
  },
  {
    id: 'pie',
    label: '饼图 (Pie)',
    group: '统计',
    code: `pie showData\n  title 缺陷分布占比\n  "前端交互" : 38\n  "接口联调" : 27\n  "性能内存" : 20\n  "打包部署" : 15`
  },
  {
    id: 'timeline',
    label: '时间轴 (Timeline)',
    group: '规划',
    code: `timeline\n  title 产品演进里程碑\n  2026 Q1 : 离线双链与 Git 同步\n  2026 Q2 : 桌面小工具与全局快捷键\n  2026 Q3 : 16 款内置开发工作台插件`
  }
]

const SNIPPETS = [
  { label: '+ 节点', code: '\n  N1[新节点] --> N2[下一步]' },
  { label: '+ 条件', code: '\n  Cond{判断条件}\n  Cond -->|是| Yes[执行分支]\n  Cond -->|否| No[备选分支]' },
  { label: '+ 子图', code: '\n  subgraph 模块名\n    S1[步骤一] --> S2[步骤二]\n  end' }
]

export default function DiagramTool(tool: WorkbenchToolProps) {
  const [source, setSource] = useState(DIAGRAM_TEMPLATES[0].code)
  const [leftMode, setLeftMode] = useState<'canvas' | 'code'>('canvas')
  useInitialToolText(tool.initialText, (incoming) => {
    setSource(incoming)
    setLeftMode(parseMermaidFlowchart(incoming) ? 'canvas' : 'code')
  })
  const [svg, setSvg] = useState('')
  const [renderedSource, setRenderedSource] = useState('')
  const [previewUrl, setPreviewUrl] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [pendingStaleExport, setPendingStaleExport] = useState<'copy-png' | 'download-png' | 'download-svg' | null>(null)
  const [auto, setAuto] = useState(true)
  const [themeChoice, setThemeChoice] = useState<NonNullable<MermaidRenderOptions['theme']>>('auto')
  const [handDrawn, setHandDrawn] = useState(false)
  const [transparentPng, setTransparentPng] = useState(false)
  const [pngScale, setPngScale] = useState<1 | 2 | 3>(2)
  const [splitMode, setSplitMode] = useState<'split' | 'first' | 'second'>('split')
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'))
  const [manualTick, setManualTick] = useState(0)

  // Interactive Pan & Zoom canvas state
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [panning, setPanning] = useState(false)
  const panStartRef = useRef({ x: 0, y: 0, ox: 0, oy: 0 })

  const [tplOpen, setTplOpen] = useState(false)
  const tplBtnRef = useRef<HTMLButtonElement | null>(null)
  const editorRef = useRef<HTMLTextAreaElement | null>(null)
  const seq = useRef(0)
  const queue = useRef<Promise<void>>(Promise.resolve())

  useEffect(() => {
    const sync = () => setDark(document.documentElement.classList.contains('dark'))
    const observer = new MutationObserver(sync)
    observer.observe(document.documentElement, { attributeFilter: ['class', 'data-theme'] })
    return () => {
      observer.disconnect()
      seq.current++
    }
  }, [])

  const renderOptions = useMemo<MermaidRenderOptions>(
    () => ({ theme: themeChoice, look: handDrawn ? 'handDrawn' : 'classic' }),
    [themeChoice, handDrawn]
  )

  const latestSourceRef = useRef(source)
  latestSourceRef.current = source

  const triggerRender = (targetSource: string, delayMs: number) => {
    const request = ++seq.current
    if (!targetSource.trim()) {
      setBusy(false)
      setSvg('')
      setRenderedSource('')
      setError('')
      return () => undefined
    }
    const timer = window.setTimeout(() => {
      if (seq.current !== request) return
      setBusy(true)
      queue.current = queue.current
        .catch(() => undefined)
        .then(async () => {
          if (seq.current !== request) return
          try {
            if (targetSource.length > 40_000) throw new Error('图表源码超过 40,000 字符')
            const result = await renderMermaidSvg(targetSource, dark, undefined, renderOptions)
            if (seq.current !== request) return
            if (result.svg) {
              setSvg(result.svg)
              setRenderedSource(targetSource)
              setError('')
            } else {
              setError(result.error ?? '图表渲染失败')
            }
          } catch (err) {
            if (seq.current === request) setError(formatWorkbenchError(err, '图表渲染失败'))
          } finally {
            if (seq.current === request) setBusy(false)
          }
        })
    }, delayMs)
    return () => window.clearTimeout(timer)
  }

  // Auto-render Mermaid SVG only when in Source/Preview mode (skip while in full-screen Canvas to keep 60/120fps)
  useEffect(() => {
    if (!auto || leftMode === 'canvas') return
    return triggerRender(source, 340)
  }, [source, auto, leftMode, dark, renderOptions])

  // Manual trigger (⌘Enter / Refresh button) or theme/look change while in manual mode
  useEffect(() => {
    if (leftMode === 'canvas') return
    if (auto && manualTick === 0) return
    return triggerRender(latestSourceRef.current, 0)
  }, [manualTick, leftMode, dark, renderOptions])

  useEffect(() => {
    if (!svg) {
      setPreviewUrl('')
      return
    }
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [svg])

  const resetViewport = () => {
    setZoom(1)
    setPan({ x: 0, y: 0 })
  }

  const flipDirection = () => {
    setSource((prev) => {
      const parsed = parseMermaidFlowchart(prev)
      if (parsed) {
        const nextDirection: 'TD' | 'LR' =
          parsed.direction === 'LR' || parsed.direction === 'RL' ? 'TD' : 'LR'
        const nextLaneOrientation: 'horizontal' | 'vertical' =
          nextDirection === 'LR' ? 'horizontal' : 'vertical'
        const updatedGraph = {
          ...parsed,
          direction: nextDirection,
          subgraphs: parsed.subgraphs?.map((sg) => ({
            ...sg,
            laneOrientation: nextLaneOrientation
          }))
        }
        const nextPositions = parsed.positions ? computeAutoFlowLayout(updatedGraph) : undefined
        return serializeFlowchartToMermaid({
          ...updatedGraph,
          ...(nextPositions ? { positions: nextPositions } : {})
        })
      }
      if (/\b(flowchart|graph)\s+(TD|TB|BT)\b/i.test(prev)) {
        return prev.replace(/\b(flowchart|graph)\s+(TD|TB|BT)\b/i, '$1 LR')
      }
      if (/\b(flowchart|graph)\s+(LR|RL)\b/i.test(prev)) {
        return prev.replace(/\b(flowchart|graph)\s+(LR|RL)\b/i, '$1 TD')
      }
      return prev
    })
  }

  const renderPngBlob = async (targetSourceForExport?: string, fallbackSvg?: string): Promise<{ blob: Blob; dataUrl: string }> => {
    const exportResult = await renderMermaidSvg(targetSourceForExport ?? (renderedSource || source), dark, undefined, {
      ...renderOptions,
      htmlLabels: false
    })
    const rawSvg = exportResult.svg ?? fallbackSvg ?? svg
    const normalized = normalizeMermaidSvgForRaster(rawSvg)
    const useDataUri = hasSvgForeignObject(normalized.svg)
    const url = useDataUri
      ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(normalized.svg)}`
      : URL.createObjectURL(new Blob([normalized.svg], { type: 'image/svg+xml;charset=utf-8' }))
    const canvas = document.createElement('canvas')
    try {
      const image = new Image()
      image.crossOrigin = 'anonymous'
      image.src = url
      await image.decode()
      const natW = image.naturalWidth || normalized.width
      const natH = image.naturalHeight || normalized.height
      const maxEdge = Math.max(natW, natH, 1)
      const effectiveScale = Math.min(pngScale, 3600 / maxEdge)
      canvas.width = Math.max(1, Math.round(natW * effectiveScale))
      canvas.height = Math.max(1, Math.round(natH * effectiveScale))
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('无法建立画布')
      if (!transparentPng) {
        const effectiveDark = themeChoice === 'dark' || (themeChoice === 'auto' && dark)
        const appBg =
          themeChoice === 'auto'
            ? getComputedStyle(document.documentElement).getPropertyValue('--mv-bg-window').trim()
            : ''
        ctx.fillStyle = appBg || (effectiveDark ? 'rgb(28, 30, 34)' : 'rgb(255, 255, 255)')
        ctx.fillRect(0, 0, canvas.width, canvas.height)
      }
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
      const dataUrl = canvas.toDataURL('image/png')
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!blob) throw new Error('无法生成 PNG')
      return { blob, dataUrl }
    } finally {
      if (!useDataUri) URL.revokeObjectURL(url)
      canvas.width = 0
      canvas.height = 0
    }
  }

  const previewState = useMemo(
    () =>
      resolveDiagramPreviewState({
        source,
        renderedSource,
        hasSvg: Boolean(svg),
        busy,
        error
      }),
    [source, renderedSource, svg, busy, error]
  )

  const performExportAction = async (
    action: 'copy-png' | 'download-png' | 'download-svg',
    mode: 'refresh-then-export' | 'last-rendered'
  ) => {
    setPendingStaleExport(null)
    if (exporting) return
    if (mode === 'refresh-then-export') {
      setExporting(true)
      setError('')
      try {
        const refreshed = await renderMermaidSvg(source, dark, undefined, renderOptions)
        if (!refreshed.svg) {
          setError(refreshed.error ?? '当前源码存在语法错误，无法刷新导出')
          return
        }
        setSvg(refreshed.svg)
        setRenderedSource(source)
        if (action === 'download-svg') {
          downloadLocalFile(new Blob([refreshed.svg], { type: 'image/svg+xml' }), 'MarkVault-Diagram.svg')
          tool.onToast('已刷新并导出最新 SVG', 'success')
          return
        }
        const { blob, dataUrl } = await renderPngBlob(source, refreshed.svg)
        if (action === 'copy-png') {
          const ok = await window.api.writeWorkbenchImage(dataUrl)
          tool.onToast(ok ? '已刷新并复制最新 PNG 到剪贴板' : '写入剪贴板失败，请改用下载 PNG', ok ? 'success' : 'error')
        } else {
          downloadLocalFile(blob, `MarkVault-Diagram-${pngScale}x.png`)
          tool.onToast(`已刷新并导出最新 ${pngScale}x PNG`, 'success')
        }
      } catch {
        setError('刷新导出失败，请检查源码语法或改用「导出 SVG」')
      } finally {
        setExporting(false)
      }
      return
    }

    if (!svg) return
    if (action === 'download-svg') {
      downloadLocalFile(new Blob([svg], { type: 'image/svg+xml' }), 'MarkVault-Diagram.svg')
      tool.onToast('已导出上次成功预览的 SVG', 'success')
      return
    }
    setExporting(true)
    try {
      const { blob, dataUrl } = await renderPngBlob(renderedSource, svg)
      if (action === 'copy-png') {
        const ok = await window.api.writeWorkbenchImage(dataUrl)
        tool.onToast(ok ? '已复制上次成功预览的 PNG 到剪贴板' : '写入剪贴板失败', ok ? 'success' : 'error')
      } else {
        downloadLocalFile(blob, `MarkVault-Diagram-${pngScale}x.png`)
        tool.onToast(`已导出上次成功预览的 ${pngScale}x PNG`, 'success')
      }
    } catch {
      setError('PNG 导出受样式限制，建议改用「导出 SVG」获取无损矢量图')
    } finally {
      setExporting(false)
    }
  }

  const requestExport = (action: 'copy-png' | 'download-png' | 'download-svg') => {
    if (!source.trim() || exporting) return
    if (leftMode === 'canvas' || !svg) {
      void performExportAction(action, 'refresh-then-export')
      return
    }
    if (!previewState.canExportCurrent) {
      setPendingStaleExport(action)
      return
    }
    void performExportAction(action, 'last-rendered')
  }

  const lineCount = useMemo(() => source.split('\n').length, [source])
  const markdownBlock = source.trim() ? '```mermaid\n' + source.trim() + '\n```' : ''

  const gutterRef = useRef<HTMLDivElement | null>(null)
  const canvasWrapRef = useRef<HTMLDivElement | null>(null)

  // Attach native non-passive wheel listener so ⌘/Ctrl+wheel zooms smoothly without passive warnings
  useEffect(() => {
    const el = canvasWrapRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        const delta = e.deltaY < 0 ? 0.14 : -0.14
        setZoom((z) => Math.max(0.25, Math.min(4, Math.round((z + delta) * 100) / 100)))
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [splitMode, leftMode])

  const leftEditorPane = (
    <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
      <PaneHeader
        title="Mermaid 源码"
        badge={
          <SegmentedControl<'canvas' | 'code'>
            size="sm"
            label="编辑模式"
            value={leftMode}
            onChange={setLeftMode}
            options={[
              { value: 'canvas', label: '画布' },
              { value: 'code', label: '源码' }
            ]}
          />
        }
        actions={
          <div className="flex items-center gap-1">
            {SNIPPETS.map((s) => (
              <Button
                key={s.label}
                variant="plain"
                size="xs"
                onClick={() => setSource((prev) => `${prev.trimEnd()}${s.code}`)}
                className="px-1.5 py-0.5 rounded-md text-caption text-secondary bg-subtle hover:bg-subtle-hover hover:text-primary"
              >
                {s.label}
              </Button>
            ))}
            <IconButton size="xs" label="切换流程图方向 TD ⇄ LR" onClick={flipDirection}>
              <ArrowLeftRight className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          </div>
        }
      />
      <div className="flex-1 min-h-0 flex overflow-hidden bg-[var(--mv-code-card-bg)]">
        <div
          ref={gutterRef}
          aria-hidden="true"
          className="mv-code-gutter w-9 shrink-0 py-2.5 pr-2 text-right font-mono text-footnote leading-[21px] select-none overflow-hidden tabular-nums"
        >
          {Array.from({ length: Math.min(lineCount, 400) }, (_, i) => (
            <div key={i}>{i + 1}</div>
          ))}
        </div>
        <textarea
          ref={editorRef}
          aria-label="Mermaid 源码"
          maxLength={40_000}
          className={`${workbenchFlushEditorClass} leading-[21px] whitespace-pre overflow-x-auto`}
          value={source}
          onChange={(e) => setSource(e.target.value)}
          onScroll={(e) => {
            if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop
          }}
          onKeyDown={(e) => {
            if (e.key === 'Tab') {
              e.preventDefault()
              const el = e.currentTarget
              const start = el.selectionStart
              const end = el.selectionEnd
              const next = source.slice(0, start) + '  ' + source.slice(end)
              setSource(next)
              requestAnimationFrame(() => {
                el.selectionStart = el.selectionEnd = start + 2
              })
            }
          }}
          placeholder="输入 Mermaid 代码…"
          spellCheck={false}
        />
      </div>
    </div>
  )

  const rightCanvasPane = (
    <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden relative">
      <PaneHeader
        title="交互画布预览"
        badge={
          <span
            className={`px-2 py-0.5 rounded-full text-caption font-medium ${
              previewState.status === 'fresh'
                ? 'bg-success-soft text-success'
                : previewState.status === 'stale'
                  ? 'bg-warning-soft text-warning'
                  : previewState.status === 'error'
                    ? 'bg-danger-soft text-danger'
                    : 'bg-accent-soft text-accent'
            }`}
          >
            {previewState.label}
          </span>
        }
        actions={
          <div className="flex items-center gap-1">
            <IconButton
              size="xs"
              label={splitMode === 'second' ? '恢复分栏' : '全屏预览画布'}
              onClick={() => setSplitMode((m) => (m === 'second' ? 'split' : 'second'))}
            >
              {splitMode === 'second' ? (
                <Minimize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              )}
            </IconButton>
          </div>
        }
      />

      <div
        ref={canvasWrapRef}
        className={`flex-1 min-h-0 relative overflow-hidden mv-flow-canvas select-none ${
          panning ? 'cursor-grabbing' : 'cursor-grab'
        }`}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          setPanning(true)
          panStartRef.current = { x: e.clientX, y: e.clientY, ox: pan.x, oy: pan.y }
        }}
        onPointerMove={(e) => {
          if (!panning) return
          setPan({
            x: panStartRef.current.ox + (e.clientX - panStartRef.current.x),
            y: panStartRef.current.oy + (e.clientY - panStartRef.current.y)
          })
        }}
        onPointerUp={() => setPanning(false)}
        onPointerCancel={() => setPanning(false)}
      >
        {previewUrl ? (
          <div className="w-full h-full flex items-center justify-center p-6">
            <img
              src={previewUrl}
              alt="Mermaid 图表预览"
              draggable={false}
              style={{
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                transformOrigin: 'center center'
              }}
              className="max-w-full max-h-full object-contain pointer-events-none"
            />
          </div>
        ) : (
          <div className="h-full flex flex-col items-center justify-center text-caption text-tertiary gap-2">
            <Workflow className="w-7 h-7 opacity-35" strokeWidth={1.75} />
            <p>输入 Mermaid 源码或从左上角「模板库」选择一个图表</p>
          </div>
        )}

        {/* Floating Zoom/Pan HUD */}
        {previewUrl && (
          <div
            data-custom-bg-solid="true"
            className="absolute bottom-3 right-3 z-10 flex items-center gap-0.5 px-1.5 py-1 rounded-lg border border-separator bg-elevated shadow-popover"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <IconButton size="xs" label="缩小" onClick={() => setZoom((z) => Math.max(0.25, Math.round((z - 0.15) * 100) / 100))}>
              <ZoomOut className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
            <Button
              size="xs"
              variant="plain"
              onClick={resetViewport}
              title="点击重置视图与缩放"
              className="font-mono tabular-nums"
            >
              {Math.round(zoom * 100)}%
            </Button>
            <IconButton size="xs" label="放大" onClick={() => setZoom((z) => Math.min(4, Math.round((z + 0.15) * 100) / 100))}>
              <ZoomIn className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          </div>
        )}

        {/* Floating non-jarring syntax error toast */}
        {error && (
          <div
            role="alert"
            data-custom-bg-solid="true"
            className="absolute bottom-14 left-3 right-3 z-10 px-3 py-2 rounded-lg border border-danger/30 bg-elevated shadow-popover text-caption text-danger max-h-24 overflow-y-auto mv-thin-scroll mv-pop-in"
            onPointerDown={(e) => e.stopPropagation()}
          >
            {error}
          </div>
        )}
      </div>
    </div>
  )

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="流程图工具"
      subtitle="可视化工作流画布、Mermaid 源码与高清导出"
      icon={<Workflow className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      onPrimary={() => setManualTick((n) => n + 1)}
      headerActions={
        leftMode === 'code' ? (
          <SegmentedControl<'split' | 'first' | 'second'>
            size="sm"
            value={splitMode}
            onChange={setSplitMode}
            options={[
              { value: 'split', label: '分栏' },
              { value: 'first', label: '源码' },
              { value: 'second', label: '预览' }
            ]}
          />
        ) : undefined
      }
      toolbar={
        <div className="w-full flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <SegmentedControl<'canvas' | 'code'>
              size="sm"
              label="流程图工作模式"
              value={leftMode}
              onChange={setLeftMode}
              options={[
                { value: 'canvas', label: '画布设计' },
                { value: 'code', label: 'Mermaid 源码' }
              ]}
            />
            <Button
              ref={tplBtnRef}
              size="sm"
              variant="secondary"
              icon={<Sparkles className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />}
              onClick={() => setTplOpen((v) => !v)}
            >
              <span>模板库 ({DIAGRAM_TEMPLATES.length})</span>
              <ChevronDown className="w-3 h-3 opacity-70" strokeWidth={1.75} />
            </Button>
            <PortalMenu
              open={tplOpen}
              anchorEl={tplBtnRef.current}
              align="left"
              widthClass="w-56"
              onClose={() => setTplOpen(false)}
            >
              {DIAGRAM_TEMPLATES.map((tpl) => (
                <MenuItem
                  key={tpl.id}
                  label={`${tpl.label}`}
                  onSelect={() => {
                    setSource(tpl.code)
                    setLeftMode(parseMermaidFlowchart(tpl.code) ? 'canvas' : 'code')
                    resetViewport()
                    setManualTick((n) => n + 1)
                  }}
                />
              ))}
            </PortalMenu>

            <Select
              controlSize="sm"
              className="w-[144px]"
              ariaLabel="图表主题"
              value={themeChoice}
              onChange={(e) => setThemeChoice(e.target.value as NonNullable<MermaidRenderOptions['theme']>)}
            >
              <option value="auto">主题：跟随系统</option>
              <option value="default">Default</option>
              <option value="neutral">Neutral</option>
              <option value="forest">Forest</option>
              <option value="dark">Dark</option>
            </Select>

            <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 text-caption text-secondary cursor-pointer select-none">
              <Switch checked={handDrawn} onChange={setHandDrawn} ariaLabel="手绘风" />
              <span>手绘风</span>
            </label>
            <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 text-caption text-secondary cursor-pointer select-none">
              <Switch checked={auto} onChange={setAuto} ariaLabel="实时预览" />
              <span>实时预览</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {!auto && (
              <Button
                size="sm"
                variant="primary"
                icon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => setManualTick((n) => n + 1)}
              >
                刷新渲染
              </Button>
            )}
            <Select controlSize="sm" className="w-[96px]" ariaLabel="导出倍率" value={String(pngScale)} onChange={(e) => setPngScale(Number(e.target.value) as 1 | 2 | 3)}>
              <option value="1">1x PNG</option>
              <option value="2">2x PNG</option>
              <option value="3">3x PNG</option>
            </Select>
            <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 text-caption text-secondary cursor-pointer select-none">
              <Switch checked={transparentPng} onChange={setTransparentPng} ariaLabel="透明背景" />
              <span>透明背景</span>
            </label>
            <IconButton size="sm" label="清空源码" onClick={() => setSource('')}>
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          </div>
        </div>
      }
      statusBar={
        <>
          <span>拖拽画布平移 · {MOD_WHEEL_LABEL}滚轮缩放 · Tab 自动缩进</span>
        </>
      }
      actions={
        <>
          <Button
            size="sm"
            variant="secondary"
            disabled={!source.trim() || exporting}
            icon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => requestExport('copy-png')}
          >
            复制 PNG
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={!source.trim() || exporting}
            loading={exporting}
            icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => requestExport('download-png')}
          >
            导出 PNG
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={!source.trim() || exporting}
            onClick={() => requestExport('download-svg')}
          >
            导出 SVG
          </Button>
          <TextResultActions compact text={markdownBlock} title="Mermaid 流程图" language="" tool={tool} />
        </>
      }
    >
      {pendingStaleExport && (
        <div className="shrink-0 px-3.5 py-2 border-b border-warning/30 bg-warning-soft/50 flex flex-wrap items-center justify-between gap-2 text-caption text-primary">
          <span>
            {previewState.status === 'error'
              ? '当前源码存在语法错误，画布展示的是上次成功预览。是否仍导出上次成功预览？'
              : '源码已改动，当前预览尚未刷新。请选择先刷新再导出，或显式导出上次成功预览：'}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            {previewState.status !== 'error' && (
              <Button
                size="xs"
                variant="primary"
                onClick={() => void performExportAction(pendingStaleExport, 'refresh-then-export')}
              >
                刷新后导出
              </Button>
            )}
            <Button
              size="xs"
              variant="secondary"
              onClick={() => void performExportAction(pendingStaleExport, 'last-rendered')}
            >
              导出上次成功预览
            </Button>
            <Button size="xs" variant="plain" onClick={() => setPendingStaleExport(null)}>
              取消
            </Button>
          </div>
        </div>
      )}
      {leftMode === 'canvas' ? (
        <Suspense
          fallback={
            <div className="flex-1 min-h-0 flex items-center justify-center text-caption text-tertiary">
              正在加载可视化工作流画布…
            </div>
          }
        >
          <FlowchartCanvasEditor
            code={source}
            onChange={setSource}
            onSwitchToSource={() => setLeftMode('code')}
          />
        </Suspense>
      ) : (
        <SplitPane
          storageKey="mv:split:diagram"
          defaultRatio={46}
          mode={splitMode}
          first={leftEditorPane}
          second={rightCanvasPane}
        />
      )}
    </WorkbenchLayout>
  )
}
