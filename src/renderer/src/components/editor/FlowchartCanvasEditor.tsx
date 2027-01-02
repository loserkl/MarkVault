import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  ConnectionMode,
  Controls,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  MiniMap,
  NodeResizer,
  Position,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  getBezierPath,
  getSmoothStepPath,
  getStraightPath,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
  type OnNodeDrag,
  type OnSelectionChangeParams
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import './flowchart-canvas.css'
import {
  Activity,
  AlignCenter,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignLeft,
  AlignRight,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardPaste,
  Code2,
  Columns3,
  Copy,
  CopyPlus,
  FolderPlus,
  GitBranch,
  GitFork,
  GripVertical,
  Hand,
  Layers,
  LayoutGrid,
  Link2,
  Lock,
  Magnet,
  Map as MapIcon,
  Maximize2,
  Minus,
  MousePointer2,
  Paintbrush,
  Pencil,
  Play,
  Plus,
  PlusCircle,
  Redo2,
  RotateCcw,
  Search,
  Shrink,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Unlink,
  Unlock,
  Wand2,
  X
} from 'lucide-react'
import {
  Button,
  DropdownSelect,
  EmptyState,
  IconButton,
  Popover,
  SegmentedControl
} from '../../ui'
import { copyTextToClipboard } from '../../utils/clipboardWrite'
import { generateAiFlowchartFromText } from '../../utils/aiFlowchartGen'
import {
  applyFlowVisualShape,
  buildEqualLaneDividers,
  cloneFlowGraph,
  computeAutoFlowLayout,
  computeSingleSwimlaneLayout,
  computeSubgraphEnclosingBounds,
  FLOW_NODE_COLOR_META,
  FLOW_VISUAL_SHAPES,
  getFlowEdgeStyle,
  getFlowVisualShapeKey,
  nextFlowEdgeId,
  nextFlowNodeId,
  nextFlowSubgraphId,
  NON_IT_FLOW_PRESETS,
  normalizeLaneDividers,
  parseMermaidFlowchart,
  serializeFlowchartToMermaid,
  type FlowDirection,
  type FlowEdge,
  type FlowEdgeArrow,
  type FlowEdgeStyle,
  type FlowGraph,
  type FlowLaneOrientation,
  type FlowNode,
  type FlowNodeBorderStyle,
  type FlowNodeColor,
  type FlowNodePosition,
  type FlowNodeSizeMap,
  type FlowSubgraph,
  type FlowTextAlign,
  type FlowVisualShapeKey
} from '../../utils/flowchartCodec'
import {
  FlowNodeShapeBackdrop,
  FlowShapeIcon,
  FlowSwimlaneIcon,
  getShapeDefaultDimensions,
  getShapeMinDimensions,
  isSvgVectorShape
} from './FlowchartShapeSvg'

const IS_MAC = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent)
const MOD_LABEL = IS_MAC ? '⌘' : 'Ctrl+'
const SNAP_GRID: [number, number] = [16, 16]
const MAX_HISTORY = 50
const LANE_PREFIX = '__mv_lane__:'
const isLaneRfId = (id: string) => id.startsWith(LANE_PREFIX)
const toLaneRfId = (sgId: string) => `${LANE_PREFIX}${sgId}`
const fromLaneRfId = (rfId: string) => rfId.slice(LANE_PREFIX.length)
const QUICK_EDGE_LABELS = ['是', '否', '通过', '退回', '异常', '异步'] as const
const PRIMARY_SHAPES = FLOW_VISUAL_SHAPES.filter((s) => s.primary)
const EXTRA_SHAPES = FLOW_VISUAL_SHAPES.filter((s) => !s.primary)
const QUICK_MENU_SHAPES: readonly FlowVisualShapeKey[] = [
  'process',
  'note',
  'start',
  'decision',
  'database',
  'circle'
]
const VISUAL_SHAPE_SPEC_MAP = new Map(FLOW_VISUAL_SHAPES.map((s) => [s.key, s]))

type EdgeCurveMode = 'smoothstep' | 'bezier' | 'straight'
type InteractionMode = 'select' | 'pan'
type EdgeAnimOverride = 'inherit' | 'on' | 'off'
type QuickAddDir = 'top' | 'right' | 'bottom' | 'left'

interface CopiedNodeStyle {
  visualShape: FlowVisualShapeKey
  color: FlowNodeColor
  borderStyle: FlowNodeBorderStyle
  textAlign?: FlowTextAlign
}

interface WorkflowNodeData extends Record<string, unknown> {
  label: string
  visualShape: FlowVisualShapeKey
  color: FlowNodeColor
  borderStyle: FlowNodeBorderStyle
  textAlign: FlowTextAlign
  subgraphTitle?: string
  direction: FlowDirection
  editToken: number
  isFlowActive: boolean
  singleSelected: boolean
}

interface SwimlaneNodeData extends Record<string, unknown> {
  sgId: string
  title: string
  color: FlowNodeColor
  laneOrientation: FlowLaneOrientation
  borderStyle: FlowNodeBorderStyle
  textAlign: FlowTextAlign
  locked: boolean
  dropTarget: boolean
  dividers: number[]
  sectionTitles: string[]
  memberCount: number
  editToken: number
}

interface WorkflowEdgeData extends Record<string, unknown> {
  label: string
  edgeStyle: FlowEdgeStyle
  arrow: FlowEdgeArrow
  curveMode: EdgeCurveMode
  editToken: number
  flowAnimated: boolean
  highlighted: boolean
  reciprocalOffset?: number
}

type WorkflowRFNode = Node<WorkflowNodeData, 'workflowNode'>
type SwimlaneRFNode = Node<SwimlaneNodeData, 'swimlaneNode'>
type CanvasRFNode = WorkflowRFNode | SwimlaneRFNode
type WorkflowRFEdge = Edge<WorkflowEdgeData, 'workflowEdge'>

interface CanvasActions {
  renameNode: (id: string, nextLabel: string) => void
  quickAddNext: (id: string, startEditing?: boolean, dir?: QuickAddDir) => void
  resizeNode: (id: string, x: number, y: number, w: number, h: number) => void
  renameEdge: (id: string, nextLabel: string) => void
  renameSubgraph: (sgId: string, nextTitle: string) => void
  resizeSubgraph: (sgId: string, x: number, y: number, w: number, h: number) => void
  updateSubgraphDividers: (sgId: string, dividers: number[]) => void
  removeSubgraphDivider: (sgId: string, dividerIdx: number) => void
  renameSubgraphSection: (sgId: string, sectionIdx: number, title: string) => void
  addNodeInSwimlane: (sgId: string, clientX: number, clientY: number) => void
}

const CanvasActionsContext = createContext<React.MutableRefObject<CanvasActions> | null>(null)

interface CanvasContextMenu {
  x: number
  y: number
  flowPos: FlowNodePosition
  kind: 'pane' | 'node' | 'edge' | 'lane'
  targetId?: string
}

interface CopiedSelection {
  nodes: Array<{ node: FlowNode; pos: FlowNodePosition }>
  edges: FlowEdge[]
}

const WorkflowNodeComponent: React.FC<NodeProps<WorkflowRFNode>> = React.memo(({ id, data, selected }) => {
  const actionsRef = useContext(CanvasActionsContext)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(data.label)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const lastEditTokenRef = useRef(data.editToken)

  useEffect(() => {
    if (!editing) setDraft(data.label)
  }, [data.label, editing])

  useEffect(() => {
    if (data.editToken > 0 && data.editToken !== lastEditTokenRef.current) {
      lastEditTokenRef.current = data.editToken
      setDraft(data.label)
      setEditing(true)
    }
  }, [data.editToken, data.label])

  useEffect(() => {
    if (editing) {
      requestAnimationFrame(() => {
        inputRef.current?.focus()
        inputRef.current?.select()
      })
    }
  }, [editing])

  const commit = () => {
    setEditing(false)
    const trimmed = draft.trim()
    if (trimmed && trimmed !== data.label) {
      actionsRef?.current.renameNode(id, trimmed)
    } else {
      setDraft(data.label)
    }
  }

  const minDim = getShapeMinDimensions(data.visualShape)
  const vector = isSvgVectorShape(data.visualShape)
  const primaryDir: QuickAddDir =
    data.direction === 'TD'
      ? 'bottom'
      : data.direction === 'BT'
        ? 'top'
        : data.direction === 'RL'
          ? 'left'
          : 'right'
  const quickAddSpecs: ReadonlyArray<{
    dir: QuickAddDir
    title: string
    style: React.CSSProperties
  }> = [
    { dir: 'top', title: '向上方添加节点并连线', style: { left: '50%', top: -30, transform: 'translateX(-50%)' } },
    { dir: 'right', title: '向右侧添加节点并连线', style: { top: '50%', right: -30, transform: 'translateY(-50%)' } },
    { dir: 'bottom', title: '向下方添加节点并连线', style: { left: '50%', bottom: -30, transform: 'translateX(-50%)' } },
    { dir: 'left', title: '向左侧添加节点并连线', style: { top: '50%', left: -30, transform: 'translateY(-50%)' } }
  ]

  const singleSelected = Boolean(selected && data.singleSelected)
  const alignClass =
    data.textAlign === 'left'
      ? 'text-left'
      : data.textAlign === 'right'
        ? 'text-right'
        : 'text-center'

  return (
    <div
      className={`mv-wf-node ${selected ? 'is-selected' : ''} ${
        singleSelected ? 'is-single-selected' : ''
      } ${data.isFlowActive ? 'is-flow-active' : ''}`}
      data-vshape={data.visualShape}
      data-vector={vector ? 'true' : undefined}
      data-color={data.color}
      data-border={data.borderStyle !== 'solid' ? data.borderStyle : undefined}
      data-align={data.textAlign !== 'center' ? data.textAlign : undefined}
      onDoubleClick={(e) => {
        e.stopPropagation()
        setEditing(true)
      }}
    >
      <NodeResizer
        isVisible={Boolean(singleSelected && !editing)}
        minWidth={minDim.w}
        minHeight={minDim.h}
        maxWidth={560}
        maxHeight={380}
        keepAspectRatio={data.visualShape === 'circle' || data.visualShape === 'doubleCircle'}
        lineClassName="mv-wf-resizer-line"
        handleClassName="mv-wf-resizer-handle"
        onResizeEnd={(_event, params) => {
          actionsRef?.current.resizeNode(id, params.x, params.y, params.width, params.height)
        }}
      />

      <FlowNodeShapeBackdrop shapeKey={data.visualShape} />

      <Handle id="top" type="source" position={Position.Top} className="mv-wf-handle" />
      <Handle id="right" type="source" position={Position.Right} className="mv-wf-handle" />
      <Handle id="bottom" type="source" position={Position.Bottom} className="mv-wf-handle" />
      <Handle id="left" type="source" position={Position.Left} className="mv-wf-handle" />

      <div className="relative flex flex-col items-center justify-center w-full min-w-0">
        {editing ? (
          <textarea
            ref={inputRef}
            rows={Math.max(1, Math.min(4, draft.split('\n').length))}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onMouseDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                commit()
              } else if (e.key === 'Escape') {
                e.preventDefault()
                setDraft(data.label)
                setEditing(false)
              }
            }}
            data-custom-bg-solid="true"
            className={`nodrag nopan w-full min-w-[76px] resize-none rounded-sm bg-window px-1.5 py-0.5 text-footnote ${alignClass} leading-snug text-primary outline-none ring-1 ring-accent select-text`}
          />
        ) : (
          <div className={`text-footnote font-medium leading-snug ${alignClass} break-words whitespace-pre-wrap w-full max-w-full`}>
            {data.label || id}
          </div>
        )}
      </div>

      {!editing &&
        quickAddSpecs.map((item) => {
          const isPrimary = item.dir === primaryDir
          if (!isPrimary && !singleSelected) return null
          return (
            <button
              key={item.dir}
              type="button"
              data-composite-row="true"
              title={isPrimary ? `${item.title} (Tab)` : item.title}
              aria-label={isPrimary ? '快速添加下一步' : item.title}
              style={item.style}
              className={`mv-wf-quick-add nodrag nopan ${isPrimary ? 'is-primary' : 'is-secondary'}`}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                actionsRef?.current.quickAddNext(id, true, item.dir)
              }}
            >
              <Plus className={isPrimary ? 'w-3.5 h-3.5' : 'w-3 h-3'} strokeWidth={2} />
            </button>
          )
        })}
    </div>
  )
})

const SwimlaneNodeComponent: React.FC<NodeProps<SwimlaneRFNode>> = React.memo(({ data, selected }) => {
  const actionsRef = useContext(CanvasActionsContext)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(data.title)
  const [editingSectionIdx, setEditingSectionIdx] = useState<number | null>(null)
  const [sectionDraft, setSectionDraft] = useState('')
  const [draggingDivider, setDraggingDivider] = useState<{ idx: number; ratio: number } | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const sectionInputRef = useRef<HTMLInputElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const lastEditTokenRef = useRef(data.editToken)
  const dividerDragCleanupRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    return () => {
      dividerDragCleanupRef.current?.()
    }
  }, [])

  useEffect(() => {
    if (!editing) setDraft(data.title)
  }, [data.title, editing])

  useEffect(() => {
    if (data.editToken > 0 && data.editToken !== lastEditTokenRef.current) {
      lastEditTokenRef.current = data.editToken
      setDraft(data.title)
      setEditing(true)
    }
  }, [data.editToken, data.title])

  useEffect(() => {
    if (editing) {
      requestAnimationFrame(() => {
        inputRef.current?.focus()
        inputRef.current?.select()
      })
    }
  }, [editing])

  const commit = () => {
    setEditing(false)
    const trimmed = draft.trim()
    if (trimmed && trimmed !== data.title) {
      actionsRef?.current.renameSubgraph(data.sgId, trimmed)
    } else {
      setDraft(data.title)
    }
  }

  const isHoriz = data.laneOrientation === 'horizontal'
  const effectiveDividers = useMemo(() => {
    if (!draggingDivider) return data.dividers
    return data.dividers.map((val, idx) => (idx === draggingDivider.idx ? draggingDivider.ratio : val))
  }, [data.dividers, draggingDivider])

  const handleDividerPointerDown = (idx: number) => (e: React.PointerEvent<HTMLDivElement>) => {
    if (data.locked || e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    const bodyEl = bodyRef.current
    if (!bodyEl) return
    const minRatio = idx === 0 ? 0.06 : data.dividers[idx - 1] + 0.06
    const maxRatio = idx === data.dividers.length - 1 ? 0.94 : data.dividers[idx + 1] - 0.06
    if (minRatio >= maxRatio) return
    const computeRatio = (clientX: number, clientY: number) => {
      const rect = bodyEl.getBoundingClientRect()
      const raw = isHoriz
        ? (clientX - rect.left) / Math.max(1, rect.width)
        : (clientY - rect.top) / Math.max(1, rect.height)
      return Math.round(Math.max(minRatio, Math.min(maxRatio, raw)) * 1000) / 1000
    }
    let latestRatio = data.dividers[idx]
    dividerDragCleanupRef.current?.()
    setDraggingDivider({ idx, ratio: latestRatio })

    const onMove = (ev: PointerEvent) => {
      latestRatio = computeRatio(ev.clientX, ev.clientY)
      setDraggingDivider({ idx, ratio: latestRatio })
    }
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      dividerDragCleanupRef.current = null
    }
    const onUp = () => {
      cleanup()
      setDraggingDivider(null)
      if (Math.abs(latestRatio - data.dividers[idx]) >= 0.002) {
        const next = data.dividers.map((v, i) => (i === idx ? latestRatio : v))
        actionsRef?.current.updateSubgraphDividers(data.sgId, next)
      }
    }
    dividerDragCleanupRef.current = cleanup
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  const commitSection = () => {
    const idx = editingSectionIdx
    setEditingSectionIdx(null)
    if (idx === null) return
    actionsRef?.current.renameSubgraphSection(data.sgId, idx, sectionDraft.trim())
  }

  const sectionStops = effectiveDividers.length > 0 ? [0, ...effectiveDividers, 1] : []

  return (
    <div
      className={`mv-wf-lane ${selected ? 'is-selected' : ''} ${
        data.dropTarget ? 'is-drop-target' : ''
      } ${data.locked ? 'is-locked' : ''}`}
      data-orientation={data.laneOrientation}
      data-color={data.color}
      data-border={data.borderStyle !== 'solid' ? data.borderStyle : undefined}
      data-align={data.textAlign !== 'center' ? data.textAlign : undefined}
    >
      <NodeResizer
        isVisible={Boolean(selected && !editing && !data.locked)}
        minWidth={220}
        minHeight={140}
        maxWidth={2400}
        maxHeight={1600}
        lineClassName="mv-wf-resizer-line"
        handleClassName="mv-wf-resizer-handle"
        onResizeEnd={(_event, params) => {
          actionsRef?.current.resizeSubgraph(data.sgId, params.x, params.y, params.width, params.height)
        }}
      />

      {!data.locked && !selected && (
        <>
          <div className="mv-wf-lane-drag mv-wf-lane-drag-edge edge-top" title="拖动泳道" />
          <div className="mv-wf-lane-drag mv-wf-lane-drag-edge edge-bottom" title="拖动泳道" />
          <div className="mv-wf-lane-drag mv-wf-lane-drag-edge edge-left" title="拖动泳道" />
          <div className="mv-wf-lane-drag mv-wf-lane-drag-edge edge-right" title="拖动泳道" />
        </>
      )}

      <div
        className={`mv-wf-lane-header ${data.locked ? '' : 'mv-wf-lane-drag'}`}
        title={data.locked ? '泳道已锁定（点击上方解锁可拖动）' : '按住泳道任意空白处或标题栏即可拖动 · 双击标题重命名'}
        onDoubleClick={(e) => {
          e.stopPropagation()
          setEditing(true)
        }}
      >
        {!editing && !data.locked && (
          <GripVertical
            aria-hidden="true"
            className="mv-wf-lane-header-icon w-3 h-3 opacity-45 shrink-0"
            strokeWidth={2}
          />
        )}
        {!editing && data.locked && (
          <Lock
            aria-hidden="true"
            className="mv-wf-lane-header-icon w-3 h-3 opacity-70 shrink-0"
            strokeWidth={2}
          />
        )}
        {editing ? (
          <input
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onMouseDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === 'Enter') {
                e.preventDefault()
                commit()
              } else if (e.key === 'Escape') {
                e.preventDefault()
                setDraft(data.title)
                setEditing(false)
              }
            }}
            data-custom-bg-solid="true"
            className={`nodrag nopan w-36 rounded-sm bg-window px-2 py-0.5 text-caption font-semibold text-center text-primary outline-none ring-1 ring-accent select-text ${
              data.laneOrientation === 'horizontal' ? 'mv-wf-lane-edit-float' : ''
            }`}
          />
        ) : (
          <span className="mv-wf-lane-title text-caption font-semibold truncate text-center">
            {data.title}
          </span>
        )}
        {!editing && <span className="mv-wf-lane-count">{data.memberCount}</span>}
      </div>
      <div
        ref={bodyRef}
        className={`mv-wf-lane-body ${data.locked ? '' : 'mv-wf-lane-drag'}`}
        onDoubleClick={(e) => {
          const targetEl = e.target as HTMLElement | null
          if (targetEl?.closest('.mv-wf-lane-divider') || targetEl?.closest('.mv-wf-lane-section-chip')) {
            return
          }
          e.stopPropagation()
          actionsRef?.current.addNodeInSwimlane(data.sgId, e.clientX, e.clientY)
        }}
      >
        {sectionStops.length > 1 &&
          sectionStops.slice(0, -1).map((start, idx) => {
            const label = (data.sectionTitles[idx] ?? '').trim()
            const isEditingSec = editingSectionIdx === idx
            if (!label && !isEditingSec) return null
            const end = sectionStops[idx + 1]
            const style: React.CSSProperties = isHoriz
              ? { left: `${start * 100}%`, width: `${(end - start) * 100}%`, top: 6 }
              : { top: `calc(${start * 100}% + 6px)`, left: 0, right: 0 }
            return (
              <div key={`sec-${idx}`} className="mv-wf-lane-section-label px-2" style={style}>
                {isEditingSec ? (
                  <input
                    ref={sectionInputRef}
                    autoFocus
                    value={sectionDraft}
                    onChange={(e) => setSectionDraft(e.target.value)}
                    onBlur={commitSection}
                    onMouseDown={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      e.stopPropagation()
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        commitSection()
                      } else if (e.key === 'Escape') {
                        e.preventDefault()
                        setEditingSectionIdx(null)
                      }
                    }}
                    data-custom-bg-solid="true"
                    className="nodrag nopan pointer-events-auto w-28 rounded-sm bg-window px-1.5 py-0.5 text-micro font-medium text-center text-primary outline-none ring-1 ring-accent select-text"
                  />
                ) : (
                  <span
                    className="mv-wf-lane-section-chip nodrag nopan"
                    title="双击直接修改分段标题"
                    onDoubleClick={(e) => {
                      e.stopPropagation()
                      setSectionDraft(label)
                      setEditingSectionIdx(idx)
                      requestAnimationFrame(() => sectionInputRef.current?.select())
                    }}
                  >
                    {label}
                  </span>
                )}
              </div>
            )
          })}
        {effectiveDividers.map((ratio, idx) => (
          <div
            key={`div-${idx}`}
            title={data.locked ? '泳道已锁定' : '拖动调整分割线位置'}
            onPointerDown={handleDividerPointerDown(idx)}
            className={`mv-wf-lane-divider nodrag nopan ${
              isHoriz ? 'is-vertical-line' : 'is-horizontal-line'
            } ${draggingDivider?.idx === idx ? 'is-dragging' : ''} ${
              data.locked ? 'is-locked' : ''
            }`}
            style={isHoriz ? { left: `${ratio * 100}%` } : { top: `${ratio * 100}%` }}
          >
            <span className="mv-wf-lane-divider-stroke" />
            {!data.locked && <span className="mv-wf-lane-divider-grip" />}
            {!data.locked && (
              <button
                type="button"
                aria-label="删除此分割线"
                title="删除此分割线"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation()
                  actionsRef?.current.removeSubgraphDivider(data.sgId, idx)
                }}
                className="mv-wf-lane-divider-del nodrag nopan"
              >
                <X className="w-2.5 h-2.5" strokeWidth={2} />
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  )
})

const WorkflowEdgeComponent: React.FC<EdgeProps<WorkflowRFEdge>> = React.memo(
  ({
    id,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    markerStart,
    markerEnd,
    style,
    selected,
    data
  }) => {
    const actionsRef = useContext(CanvasActionsContext)
    const curveMode = data?.curveMode ?? 'smoothstep'
    const [edgePath, rawLabelX, rawLabelY] =
      curveMode === 'bezier'
        ? getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition })
        : curveMode === 'straight'
          ? getStraightPath({ sourceX, sourceY, targetX, targetY })
          : getSmoothStepPath({
              sourceX,
              sourceY,
              sourcePosition,
              targetX,
              targetY,
              targetPosition,
              borderRadius: 12
            })
    const reciprocalOffset = data?.reciprocalOffset ?? 0
    const labelX = rawLabelX
    const labelY = rawLabelY + reciprocalOffset

    const [editing, setEditing] = useState(false)
    const [draft, setDraft] = useState(data?.label ?? '')
    const inputRef = useRef<HTMLInputElement | null>(null)
    const lastEditTokenRef = useRef(data?.editToken ?? 0)

    useEffect(() => {
      if (!editing) setDraft(data?.label ?? '')
    }, [data?.label, editing])

    useEffect(() => {
      const token = data?.editToken ?? 0
      if (token > 0 && token !== lastEditTokenRef.current) {
        lastEditTokenRef.current = token
        setDraft(data?.label ?? '')
        setEditing(true)
      }
    }, [data?.editToken, data?.label])

    useEffect(() => {
      if (editing) {
        requestAnimationFrame(() => {
          inputRef.current?.focus()
          inputRef.current?.select()
        })
      }
    }, [editing])

    const commit = () => {
      setEditing(false)
      const next = draft.trim()
      if (next !== (data?.label ?? '')) {
        actionsRef?.current.renameEdge(id, next)
      }
    }

    const labelText = data?.label ?? ''
    const arrow = data?.arrow ?? 'arrow'
    const edgeStyle = data?.edgeStyle ?? 'solid'
    const showFlow = Boolean(data?.flowAnimated && arrow !== 'open')
    const highlighted = Boolean(selected || data?.highlighted)
    const flowClass = `mv-wf-edge-flow ${edgeStyle === 'thick' ? 'is-thick' : ''} ${
      edgeStyle === 'dashed' ? 'is-dashed' : ''
    } ${highlighted ? 'is-highlighted' : ''}`

    return (
      <>
        <BaseEdge
          id={id}
          path={edgePath}
          markerStart={markerStart}
          markerEnd={markerEnd}
          style={style}
        />
        {showFlow && <path d={edgePath} className={flowClass} />}
        {showFlow && arrow === 'bi' && <path d={edgePath} className={`${flowClass} is-reverse`} />}
        {(labelText || selected || editing) && (
          <EdgeLabelRenderer>
            <div
              style={{
                position: 'absolute',
                transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
                pointerEvents: 'all'
              }}
              className="nodrag nopan"
            >
              {editing ? (
                <input
                  ref={inputRef}
                  value={draft}
                  placeholder="连线文字…"
                  onChange={(e) => setDraft(e.target.value)}
                  onBlur={commit}
                  onMouseDown={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    e.stopPropagation()
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      commit()
                    } else if (e.key === 'Escape') {
                      e.preventDefault()
                      setDraft(labelText)
                      setEditing(false)
                    }
                  }}
                  className="w-28 rounded-full border border-accent bg-window px-2.5 py-0.5 text-micro text-primary shadow-card outline-none select-text"
                />
              ) : (
                <button
                  type="button"
                  data-composite-row="true"
                  title="双击编辑连线文字"
                  className={`mv-wf-edge-pill ${selected ? 'is-selected' : ''} ${
                    !labelText ? 'opacity-70 border-dashed' : ''
                  }`}
                  onDoubleClick={(e) => {
                    e.stopPropagation()
                    setEditing(true)
                  }}
                >
                  {labelText || '+ 标签'}
                </button>
              )}
            </div>
          </EdgeLabelRenderer>
        )}
      </>
    )
  }
)

const NODE_TYPES = {
  workflowNode: WorkflowNodeComponent,
  swimlaneNode: SwimlaneNodeComponent
}
const EDGE_TYPES = { workflowEdge: WorkflowEdgeComponent }
const ARROW_MARKER = { type: MarkerType.ArrowClosed, width: 16, height: 16 } as const

function defaultHandlesForDirection(direction: FlowDirection): {
  sourceHandle: string
  targetHandle: string
} {
  if (direction === 'TD') return { sourceHandle: 'bottom', targetHandle: 'top' }
  if (direction === 'BT') return { sourceHandle: 'top', targetHandle: 'bottom' }
  if (direction === 'RL') return { sourceHandle: 'left', targetHandle: 'right' }
  return { sourceHandle: 'right', targetHandle: 'left' }
}

function resolveSmartHandles(
  fromPos: FlowNodePosition | undefined,
  toPos: FlowNodePosition | undefined,
  direction: FlowDirection,
  explicit?: { sourceHandle?: string | null; targetHandle?: string | null },
  fromDim?: { w: number; h: number },
  toDim?: { w: number; h: number }
): { sourceHandle: string; targetHandle: string } {
  if (explicit?.sourceHandle && explicit?.targetHandle) {
    return { sourceHandle: explicit.sourceHandle, targetHandle: explicit.targetHandle }
  }
  if (fromPos && toPos) {
    const fw = fromPos.w ?? fromDim?.w ?? 168
    const fh = fromPos.h ?? fromDim?.h ?? 52
    const tw = toPos.w ?? toDim?.w ?? 168
    const th = toPos.h ?? toDim?.h ?? 52
    const dx = toPos.x + tw / 2 - (fromPos.x + fw / 2)
    const dy = toPos.y + th / 2 - (fromPos.y + fh / 2)
    const absX = Math.abs(dx)
    const absY = Math.abs(dy)
    if (absY > absX * 1.15 && absY > 24) {
      return dy >= 0
        ? { sourceHandle: 'bottom', targetHandle: 'top' }
        : { sourceHandle: 'top', targetHandle: 'bottom' }
    }
    if (absX > absY * 1.15 && absX > 24) {
      return dx >= 0
        ? { sourceHandle: 'right', targetHandle: 'left' }
        : { sourceHandle: 'left', targetHandle: 'right' }
    }
  }
  return defaultHandlesForDirection(direction)
}

function getNodeCenterRect(
  node: FlowNode,
  positions: Readonly<Record<string, FlowNodePosition>> | undefined
): { cx: number; cy: number } | null {
  const pos = positions?.[node.id]
  if (!pos) return null
  const def = getShapeDefaultDimensions(getFlowVisualShapeKey(node))
  const w = pos.w ?? def.w
  const h = pos.h ?? def.h
  return { cx: pos.x + w / 2, cy: pos.y + h / 2 }
}

/**
 * Keeps node.subgraphId strictly synchronized with visual swimlane geometry so dragging/resizing
 * OR creating a swimlane over existing nodes immediately absorbs them (and shrinking off releases them).
 */
function syncSwimlaneContainment(
  draft: FlowGraph,
  options: { targetLaneId?: string; releaseOutsideTarget?: boolean; nodeIds?: ReadonlySet<string> }
): void {
  const subgraphs = draft.subgraphs ?? []
  if (subgraphs.length === 0) return
  const positions = draft.positions ?? {}
  const laneRects = subgraphs.map((sg) => {
    const p = positions[sg.id]
    const rect =
      p && p.w && p.h
        ? { x: p.x, y: p.y, w: p.w, h: p.h }
        : computeSubgraphEnclosingBounds(sg, draft.nodes, positions)
    return { id: sg.id, ...rect, area: rect.w * rect.h }
  })
  const findSmallestContainingLane = (cx: number, cy: number): string | undefined => {
    let matched: (typeof laneRects)[number] | null = null
    for (const lr of laneRects) {
      if (cx >= lr.x && cx <= lr.x + lr.w && cy >= lr.y && cy <= lr.y + lr.h) {
        if (!matched || lr.area < matched.area) matched = lr
      }
    }
    return matched?.id
  }

  if (options.nodeIds) {
    for (const node of draft.nodes) {
      if (!options.nodeIds.has(node.id)) continue
      const c = getNodeCenterRect(node, positions)
      if (!c) continue
      const containing = findSmallestContainingLane(c.cx, c.cy)
      if (containing) node.subgraphId = containing
      else delete node.subgraphId
    }
    return
  }

  if (options.targetLaneId) {
    const targetRect = laneRects.find((lr) => lr.id === options.targetLaneId)
    if (!targetRect) return
    for (const node of draft.nodes) {
      const c = getNodeCenterRect(node, positions)
      if (!c) continue
      const insideTarget =
        c.cx >= targetRect.x &&
        c.cx <= targetRect.x + targetRect.w &&
        c.cy >= targetRect.y &&
        c.cy <= targetRect.y + targetRect.h
      if (!node.subgraphId && insideTarget) {
        node.subgraphId = targetRect.id
      } else if (options.releaseOutsideTarget && node.subgraphId === targetRect.id && !insideTarget) {
        const fallback = findSmallestContainingLane(c.cx, c.cy)
        if (fallback) node.subgraphId = fallback
        else delete node.subgraphId
      }
    }
  }
}

/**
 * Ensures a swimlane's bounds safely enclose all its member nodes with full header clearance
 * (vertical top header >= 56px, horizontal left header >= 64px) so nodes never overlap the lane title
 * or dangle half-outside the border.
 */
function ensureSwimlaneSafeEnclosing(draft: FlowGraph, sgId: string, snap: boolean): void {
  const sg = (draft.subgraphs ?? []).find((s) => s.id === sgId)
  if (!sg) return
  const positions = draft.positions ?? {}
  const members = draft.nodes.filter((n) => n.subgraphId === sgId && positions[n.id])
  if (members.length === 0) return
  const current = positions[sgId] ?? computeSubgraphEnclosingBounds(sg, draft.nodes, positions)
  const isHoriz = sg.laneOrientation === 'horizontal'
  const padLeft = isHoriz ? 64 : 24
  const padTop = isHoriz ? 24 : 56
  const padRight = 24
  const padBottom = 24

  let minX = current.x
  let minY = current.y
  let maxX = current.x + (current.w ?? 320)
  let maxY = current.y + (current.h ?? 240)

  for (const m of members) {
    const p = positions[m.id]
    const def = getShapeDefaultDimensions(getFlowVisualShapeKey(m))
    const nw = p.w ?? def.w
    const nh = p.h ?? def.h
    minX = Math.min(minX, p.x - padLeft)
    minY = Math.min(minY, p.y - padTop)
    maxX = Math.max(maxX, p.x + nw + padRight)
    maxY = Math.max(maxY, p.y + nh + padBottom)
  }

  draft.positions = {
    ...positions,
    [sgId]: {
      x: snapCoord(minX, snap),
      y: snapCoord(minY, snap),
      w: Math.max(240, Math.round(maxX - minX)),
      h: Math.max(148, Math.round(maxY - minY))
    }
  }
}

function oppositeHandle(dir: QuickAddDir): QuickAddDir {
  if (dir === 'top') return 'bottom'
  if (dir === 'bottom') return 'top'
  if (dir === 'left') return 'right'
  return 'left'
}

function hydrateGraphPositions(parsed: FlowGraph): FlowGraph {
  const cloned = cloneFlowGraph(parsed)
  const missingAnyNode = cloned.nodes.some((n) => !cloned.positions?.[n.id])
  if (missingAnyNode) {
    const auto = computeAutoFlowLayout(cloned)
    cloned.positions = { ...auto, ...(cloned.positions ?? {}) }
  }
  const subgraphs = cloned.subgraphs ?? []
  if (subgraphs.length > 0) {
    const nextPositions = { ...(cloned.positions ?? {}) }
    for (const sg of subgraphs) {
      if (!nextPositions[sg.id] || !nextPositions[sg.id].w || !nextPositions[sg.id].h) {
        nextPositions[sg.id] = computeSubgraphEnclosingBounds(sg, cloned.nodes, nextPositions)
      }
    }
    cloned.positions = nextPositions
  }
  return cloned
}

function snapCoord(value: number, snap: boolean): number {
  return snap ? Math.round(value / 16) * 16 : Math.round(value)
}

/** Computes topological traversal order for step-by-step live workflow demo playback. */
function computeFlowPlaybackOrder(graph: FlowGraph): string[] {
  if (graph.nodes.length === 0) return []
  const inDegree = new Map<string, number>()
  const adj = new Map<string, string[]>()
  for (const n of graph.nodes) {
    inDegree.set(n.id, 0)
    adj.set(n.id, [])
  }
  for (const e of graph.edges) {
    if (!adj.has(e.from) || !inDegree.has(e.to)) continue
    adj.get(e.from)!.push(e.to)
    inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1)
  }
  const order: string[] = []
  const visited = new Set<string>()
  const queue: string[] = graph.nodes.filter((n) => (inDegree.get(n.id) ?? 0) === 0).map((n) => n.id)
  if (queue.length === 0) queue.push(graph.nodes[0].id)
  const drain = () => {
    while (queue.length > 0) {
      const cur = queue.shift()!
      if (visited.has(cur)) continue
      visited.add(cur)
      order.push(cur)
      for (const nxt of adj.get(cur) ?? []) {
        if (!visited.has(nxt)) queue.push(nxt)
      }
    }
  }
  drain()
  for (const n of graph.nodes) {
    if (!visited.has(n.id)) {
      queue.push(n.id)
      drain()
    }
  }
  return order
}

export interface FlowchartCanvasEditorProps {
  code: string
  onChange: (nextCode: string) => void
  onSwitchToSource?: () => void
  toolbarExtra?: React.ReactNode
  flushRef?: React.MutableRefObject<(() => void) | null>
}

const FlowchartCanvasInner: React.FC<FlowchartCanvasEditorProps> = ({
  code,
  onChange,
  onSwitchToSource,
  toolbarExtra,
  flushRef
}) => {
  const rf = useReactFlow()
  const canvasWrapRef = useRef<HTMLDivElement | null>(null)
  const canvasStageRef = useRef<HTMLDivElement | null>(null)
  const lastEmittedCodeRef = useRef<string | null>(null)
  const recentEmittedCodesRef = useRef<Set<string>>(new Set())
  const emitTimerRef = useRef<number | null>(null)
  const pendingEmitGraphRef = useRef<FlowGraph | null>(null)
  const lastTextBurstAtRef = useRef(0)
  const edgeHandlesRef = useRef<Map<string, { sourceHandle?: string | null; targetHandle?: string | null }>>(
    new Map()
  )
  const copiedRef = useRef<CopiedSelection | null>(null)
  const pasteCountRef = useRef(0)
  const lastPaneClickRef = useRef<{ at: number; x: number; y: number } | null>(null)
  const editTokenCounterRef = useRef(0)

  const [graph, setGraph] = useState<FlowGraph | null>(() => {
    const parsed = parseMermaidFlowchart(code)
    return parsed ? hydrateGraphPositions(parsed) : null
  })

  const historyPastRef = useRef<FlowGraph[]>([])
  const historyFutureRef = useRef<FlowGraph[]>([])
  const [historyMeta, setHistoryMeta] = useState({ canUndo: false, canRedo: false })

  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([])
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<string[]>([])
  const [selectedLaneId, setSelectedLaneId] = useState<string | null>(null)
  const selectedNodeIdsRef = useRef<string[]>([])
  const selectedEdgeIdsRef = useRef<string[]>([])
  const selectedLaneIdRef = useRef<string | null>(null)
  selectedNodeIdsRef.current = selectedNodeIds
  selectedEdgeIdsRef.current = selectedEdgeIds
  selectedLaneIdRef.current = selectedLaneId

  const laneDragRef = useRef<{
    laneRfId: string
    sgId: string
    startX: number
    startY: number
    members: Map<string, { x: number; y: number }>
  } | null>(null)
  const laneDragRafRef = useRef<number | null>(null)
  const pendingLaneDragPosRef = useRef<{ x: number; y: number } | null>(null)
  const dropTargetLaneIdRef = useRef<string | null>(null)
  const zoomLabelRef = useRef<HTMLSpanElement | null>(null)
  const alignGuideVRef = useRef<HTMLDivElement | null>(null)
  const alignGuideHRef = useRef<HTMLDivElement | null>(null)
  const magneticSnapRef = useRef<{ nodeId: string; x?: number; y?: number } | null>(null)
  const altCloneSourceRef = useRef<{ nodeId: string; origPos: FlowNodePosition } | null>(null)

  const [interactionMode, setInteractionMode] = useState<InteractionMode>('pan')
  const [spacePanning, setSpacePanning] = useState(false)
  const [shiftHeld, setShiftHeld] = useState(false)
  const [dropTargetLaneId, setDropTargetLaneId] = useState<string | null>(null)
  const [snapEnabled, setSnapEnabled] = useState(false)
  const [edgeCurve, setEdgeCurve] = useState<EdgeCurveMode>(() => graph?.curveMode ?? 'smoothstep')
  const [flowAnimEnabled, setFlowAnimEnabled] = useState(true)
  const [edgeAnimOverrides, setEdgeAnimOverrides] = useState<Record<string, EdgeAnimOverride>>({})
  const [playingFlow, setPlayingFlow] = useState(false)
  const [activeFlowNodeId, setActiveFlowNodeId] = useState<string | null>(null)
  const [showMoreShapes, setShowMoreShapes] = useState(false)
  const [zoomPct, setZoomPct] = useState(100)
  const [showMinimap, setShowMinimap] = useState(false)
  const [copiedSource, setCopiedSource] = useState(false)
  const [copiedStyle, setCopiedStyle] = useState<CopiedNodeStyle | null>(null)
  const [hasClipboard, setHasClipboard] = useState(false)
  const [contextMenu, setContextMenu] = useState<CanvasContextMenu | null>(null)
  const [editTarget, setEditTarget] = useState<{ kind: 'node' | 'edge' | 'lane'; id: string; token: number } | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchIndex, setSearchIndex] = useState(0)
  const searchInputRef = useRef<HTMLInputElement | null>(null)

  // Toggle DOM class directly during pan/zoom/drag so zero React re-renders fire at 120fps.
  const setCanvasInteracting = useCallback((active: boolean) => {
    canvasWrapRef.current?.classList.toggle('is-interacting', active)
  }, [])

  const updateZoomLabelDirect = useCallback((nextPct: number) => {
    if (zoomLabelRef.current) {
      zoomLabelRef.current.textContent = `${nextPct}%`
    }
  }, [])

  useEffect(() => {
    return () => {
      if (laneDragRafRef.current !== null) {
        window.cancelAnimationFrame(laneDragRafRef.current)
        laneDragRafRef.current = null
      }
    }
  }, [])

  const [tplOpen, setTplOpen] = useState(false)
  const tplBtnRef = useRef<HTMLButtonElement | null>(null)
  const [aiOpen, setAiOpen] = useState(false)
  const aiBtnRef = useRef<HTMLButtonElement | null>(null)
  const [aiPrompt, setAiPrompt] = useState('')
  const [aiBusy, setAiBusy] = useState(false)
  const [aiError, setAiError] = useState('')
  const [newGroupName, setNewGroupName] = useState('')
  const [addingGroup, setAddingGroup] = useState(false)

  const graphRef = useRef<FlowGraph | null>(graph)
  graphRef.current = graph

  const flushEmit = useCallback(
    (explicitGraph?: FlowGraph) => {
      if (emitTimerRef.current !== null) {
        window.clearTimeout(emitTimerRef.current)
        emitTimerRef.current = null
      }
      const target = explicitGraph ?? pendingEmitGraphRef.current
      pendingEmitGraphRef.current = null
      if (!target) return
      const serialized = serializeFlowchartToMermaid(target)
      if (serialized === lastEmittedCodeRef.current) return
      lastEmittedCodeRef.current = serialized
      const recent = recentEmittedCodesRef.current
      recent.delete(serialized)
      recent.add(serialized)
      if (recent.size > 16) {
        const oldest = recent.values().next().value
        if (oldest !== undefined) recent.delete(oldest)
      }
      onChange(serialized)
    },
    [onChange]
  )

  const scheduleEmit = useCallback(
    (nextGraph: FlowGraph, immediate: boolean) => {
      pendingEmitGraphRef.current = nextGraph
      if (immediate) {
        flushEmit(nextGraph)
        return
      }
      if (emitTimerRef.current !== null) {
        window.clearTimeout(emitTimerRef.current)
      }
      emitTimerRef.current = window.setTimeout(() => {
        emitTimerRef.current = null
        flushEmit()
      }, 140)
    },
    [flushEmit]
  )

  useEffect(() => () => flushEmit(), [flushEmit])

  useEffect(() => {
    if (!flushRef) return
    flushRef.current = () => flushEmit()
    return () => {
      flushRef.current = null
    }
  }, [flushEmit, flushRef])

  // Sync only when parent passes a genuinely external code change (ignore stale echoes of our own rapid emits)
  useEffect(() => {
    if (
      (lastEmittedCodeRef.current !== null && code === lastEmittedCodeRef.current) ||
      recentEmittedCodesRef.current.has(code)
    ) {
      return
    }
    recentEmittedCodesRef.current.clear()
    if (emitTimerRef.current !== null) {
      window.clearTimeout(emitTimerRef.current)
      emitTimerRef.current = null
      pendingEmitGraphRef.current = null
    }
    const parsed = parseMermaidFlowchart(code)
    if (!parsed) {
      setGraph(null)
      return
    }
    edgeHandlesRef.current.clear()
    historyPastRef.current = []
    historyFutureRef.current = []
    setHistoryMeta({ canUndo: false, canRedo: false })
    setPlayingFlow(false)
    setActiveFlowNodeId(null)
    setEdgeCurve(parsed.curveMode ?? 'smoothstep')
    setGraph(hydrateGraphPositions(parsed))
  }, [code])

  // Step-by-step live node flow playback traversal
  useEffect(() => {
    if (!playingFlow || !graph || graph.nodes.length === 0) {
      setActiveFlowNodeId(null)
      return
    }
    const order = computeFlowPlaybackOrder(graph)
    if (order.length === 0) {
      setPlayingFlow(false)
      return
    }
    let idx = 0
    setActiveFlowNodeId(order[0])
    const timer = window.setInterval(() => {
      idx = (idx + 1) % order.length
      setActiveFlowNodeId(order[idx])
    }, 760)
    return () => {
      window.clearInterval(timer)
      setActiveFlowNodeId(null)
    }
  }, [graph, playingFlow])

  const syncHistoryMeta = useCallback(() => {
    setHistoryMeta({
      canUndo: historyPastRef.current.length > 0,
      canRedo: historyFutureRef.current.length > 0
    })
  }, [])

  const triggerInlineEdit = useCallback((kind: 'node' | 'edge' | 'lane', id: string) => {
    const token = ++editTokenCounterRef.current
    setEditTarget({ kind, id, token })
  }, [])

  const commitGraph = useCallback(
    (
      updater: (draft: FlowGraph) => void,
      options?: { textBurst?: boolean; debounceEmit?: boolean }
    ) => {
      const current = graphRef.current
      if (!current) return
      const next = cloneFlowGraph(current)
      updater(next)
      const now = Date.now()
      const shouldRecordHistory = options?.textBurst
        ? now - lastTextBurstAtRef.current > 450
        : true
      if (options?.textBurst) {
        lastTextBurstAtRef.current = now
      } else {
        lastTextBurstAtRef.current = 0
      }
      if (shouldRecordHistory) {
        historyPastRef.current = [
          ...historyPastRef.current.slice(-(MAX_HISTORY - 1)),
          cloneFlowGraph(current)
        ]
        historyFutureRef.current = []
        syncHistoryMeta()
      }
      setGraph(next)
      scheduleEmit(next, !options?.debounceEmit)
    },
    [scheduleEmit, syncHistoryMeta]
  )

  const handleUndo = useCallback(() => {
    const current = graphRef.current
    if (!current || historyPastRef.current.length === 0) return
    lastTextBurstAtRef.current = 0
    const prev = historyPastRef.current.pop()!
    historyFutureRef.current.push(cloneFlowGraph(current))
    syncHistoryMeta()
    setGraph(prev)
    scheduleEmit(prev, true)
  }, [scheduleEmit, syncHistoryMeta])

  const handleRedo = useCallback(() => {
    const current = graphRef.current
    if (!current || historyFutureRef.current.length === 0) return
    lastTextBurstAtRef.current = 0
    const next = historyFutureRef.current.pop()!
    historyPastRef.current.push(cloneFlowGraph(current))
    syncHistoryMeta()
    setGraph(next)
    scheduleEmit(next, true)
  }, [scheduleEmit, syncHistoryMeta])

  const handleRenameNode = useCallback(
    (nodeId: string, nextLabel: string) => {
      commitGraph((draft) => {
        const target = draft.nodes.find((n) => n.id === nodeId)
        if (target) target.label = nextLabel
      })
    },
    [commitGraph]
  )

  const handleResizeNode = useCallback(
    (nodeId: string, x: number, y: number, w: number, h: number) => {
      commitGraph(
        (draft) => {
          const nextPositions = { ...(draft.positions ?? {}) }
          nextPositions[nodeId] = {
            x: snapCoord(x, snapEnabled),
            y: snapCoord(y, snapEnabled),
            w: Math.max(64, Math.min(560, Math.round(w))),
            h: Math.max(36, Math.min(380, Math.round(h)))
          }
          draft.positions = nextPositions
          const target = draft.nodes.find((n) => n.id === nodeId)
          if (target?.subgraphId) {
            ensureSwimlaneSafeEnclosing(draft, target.subgraphId, snapEnabled)
          }
        },
        { debounceEmit: true }
      )
    },
    [commitGraph, snapEnabled]
  )

  const handleRenameEdge = useCallback(
    (edgeId: string, nextLabel: string) => {
      commitGraph((draft) => {
        const target = draft.edges.find((e) => e.id === edgeId)
        if (target) target.label = nextLabel
      })
    },
    [commitGraph]
  )

  const handleRenameSubgraph = useCallback(
    (sgId: string, nextTitle: string) => {
      commitGraph((draft) => {
        const target = (draft.subgraphs ?? []).find((s) => s.id === sgId)
        if (target) target.title = nextTitle
      })
    },
    [commitGraph]
  )

  const handleResizeSubgraph = useCallback(
    (sgId: string, x: number, y: number, w: number, h: number) => {
      commitGraph(
        (draft) => {
          const nextPositions = { ...(draft.positions ?? {}) }
          nextPositions[sgId] = {
            x: snapCoord(x, snapEnabled),
            y: snapCoord(y, snapEnabled),
            w: Math.max(220, Math.min(2400, Math.round(w))),
            h: Math.max(140, Math.min(1600, Math.round(h)))
          }
          draft.positions = nextPositions
          syncSwimlaneContainment(draft, { targetLaneId: sgId, releaseOutsideTarget: true })
        },
        { debounceEmit: true }
      )
    },
    [commitGraph, snapEnabled]
  )

  const handleUpdateSwimlaneDividers = useCallback(
    (sgId: string, nextDividers: number[]) => {
      commitGraph((draft) => {
        const target = (draft.subgraphs ?? []).find((s) => s.id === sgId)
        if (!target) return
        const normalized = normalizeLaneDividers(nextDividers)
        if (normalized.length === 0) {
          delete target.dividers
          delete target.sectionTitles
        } else {
          target.dividers = normalized
          if (target.sectionTitles) {
            target.sectionTitles = Array.from(
              { length: normalized.length + 1 },
              (_, idx) => target.sectionTitles?.[idx] ?? ''
            )
          }
        }
      })
    },
    [commitGraph]
  )

  const handleSetSwimlaneSectionCount = useCallback(
    (sgId: string, sectionCount: number) => {
      const clamped = Math.max(1, Math.min(8, Math.round(sectionCount)))
      commitGraph((draft) => {
        const target = (draft.subgraphs ?? []).find((s) => s.id === sgId)
        if (!target) return
        const nextDivs = buildEqualLaneDividers(clamped)
        if (nextDivs.length === 0) {
          delete target.dividers
          delete target.sectionTitles
        } else {
          target.dividers = nextDivs
          if (target.sectionTitles && target.sectionTitles.length > 0) {
            target.sectionTitles = Array.from(
              { length: clamped },
              (_, idx) => target.sectionTitles?.[idx] ?? ''
            )
          }
        }
      })
    },
    [commitGraph]
  )

  const handleUpdateSwimlaneSectionTitle = useCallback(
    (sgId: string, sectionIdx: number, title: string) => {
      commitGraph(
        (draft) => {
          const target = (draft.subgraphs ?? []).find((s) => s.id === sgId)
          if (!target || !target.dividers || target.dividers.length === 0) return
          const count = target.dividers.length + 1
          const nextTitles = Array.from({ length: count }, (_, idx) =>
            idx === sectionIdx ? title : target.sectionTitles?.[idx] ?? ''
          )
          if (nextTitles.some((t) => Boolean(t.trim()))) {
            target.sectionTitles = nextTitles
          } else {
            delete target.sectionTitles
          }
        },
        { textBurst: true, debounceEmit: true }
      )
    },
    [commitGraph]
  )

  const handleRemoveSwimlaneDivider = useCallback(
    (sgId: string, dividerIdx: number) => {
      commitGraph((draft) => {
        const target = (draft.subgraphs ?? []).find((s) => s.id === sgId)
        if (!target || !target.dividers || dividerIdx < 0 || dividerIdx >= target.dividers.length) return
        const nextDivs = target.dividers.filter((_, i) => i !== dividerIdx)
        if (nextDivs.length === 0) {
          delete target.dividers
          delete target.sectionTitles
        } else {
          target.dividers = nextDivs
          if (target.sectionTitles) {
            const nextTitles = [...target.sectionTitles]
            // Drop the trailing section title of the merged pair cleanly
            nextTitles.splice(dividerIdx + 1, 1)
            const trimmed = Array.from({ length: nextDivs.length + 1 }, (_, i) => nextTitles[i] ?? '')
            if (trimmed.some((t) => Boolean(t.trim()))) target.sectionTitles = trimmed
            else delete target.sectionTitles
          }
        }
      })
    },
    [commitGraph]
  )

  const handleInsertSwimlaneDividerAt = useCallback(
    (sgId: string, flowPos: FlowNodePosition) => {
      commitGraph((draft) => {
        const target = (draft.subgraphs ?? []).find((s) => s.id === sgId)
        if (!target) return
        const positions = draft.positions ?? {}
        const rect =
          positions[sgId] && positions[sgId].w && positions[sgId].h
            ? positions[sgId]
            : computeSubgraphEnclosingBounds(target, draft.nodes, positions)
        const isHoriz = target.laneOrientation === 'horizontal'
        const headerSpan = isHoriz ? 38 : 34
        const bodyOrigin = isHoriz ? rect.x + headerSpan : rect.y + headerSpan
        const bodySpan = Math.max(1, (isHoriz ? rect.w ?? 560 : rect.h ?? 360) - headerSpan)
        const rawRatio = ((isHoriz ? flowPos.x : flowPos.y) - bodyOrigin) / bodySpan
        const clampedRatio = Math.max(0.08, Math.min(0.92, Math.round(rawRatio * 1000) / 1000))
        const existing = normalizeLaneDividers(target.dividers)
        if (existing.length >= 7) return
        const merged = normalizeLaneDividers([...existing, clampedRatio])
        if (merged.length <= existing.length) return
        target.dividers = merged
        if (target.sectionTitles && target.sectionTitles.length > 0) {
          const insertedIdx = merged.findIndex((v) => Math.abs(v - clampedRatio) < 0.002)
          const nextTitles = [...target.sectionTitles]
          if (insertedIdx >= 0) nextTitles.splice(insertedIdx + 1, 0, '')
          target.sectionTitles = Array.from({ length: merged.length + 1 }, (_, i) => nextTitles[i] ?? '')
        }
      })
    },
    [commitGraph]
  )

  const handleQuickAddNext = useCallback(
    (fromId: string, startEditing = true, explicitDir?: QuickAddDir) => {
      setContextMenu(null)
      let createdId = ''
      let createdEdgeId = ''
      const chosenDir: QuickAddDir =
        explicitDir ??
        (graphRef.current?.direction === 'TD'
          ? 'bottom'
          : graphRef.current?.direction === 'BT'
            ? 'top'
            : graphRef.current?.direction === 'RL'
              ? 'left'
              : 'right')
      commitGraph((draft) => {
        const fromNode = draft.nodes.find((n) => n.id === fromId)
        const basePos = draft.positions?.[fromId] ?? { x: 128, y: 128 }
        const fromDef = fromNode
          ? getShapeDefaultDimensions(getFlowVisualShapeKey(fromNode))
          : { w: 168, h: 52 }
        const fw = basePos.w ?? fromDef.w
        const fh = basePos.h ?? fromDef.h
        const stepX = chosenDir === 'right' ? fw + 76 : chosenDir === 'left' ? -(168 + 76) : 0
        const stepY = chosenDir === 'bottom' ? fh + 68 : chosenDir === 'top' ? -(52 + 68) : 0
        const existingOut = explicitDir ? 0 : draft.edges.filter((e) => e.from === fromId).length
        const fanOffset = existingOut * 84
        const nextPos: FlowNodePosition = {
          x: snapCoord(basePos.x + stepX + (stepX === 0 ? fanOffset : 0), snapEnabled),
          y: snapCoord(basePos.y + stepY + (stepY === 0 ? fanOffset : 0), snapEnabled)
        }
        createdId = nextFlowNodeId(draft.nodes)
        createdEdgeId = nextFlowEdgeId(draft.edges)
        draft.nodes.push({
          id: createdId,
          label: '下一步',
          shape: 'process',
          color: 'default',
          ...(fromNode?.subgraphId ? { subgraphId: fromNode.subgraphId } : {})
        })
        draft.edges.push({
          id: createdEdgeId,
          from: fromId,
          to: createdId,
          label: ''
        })
        draft.positions = { ...(draft.positions ?? {}), [createdId]: nextPos }
        if (fromNode?.subgraphId) {
          ensureSwimlaneSafeEnclosing(draft, fromNode.subgraphId, snapEnabled)
        } else {
          syncSwimlaneContainment(draft, { nodeIds: new Set([createdId]) })
        }
      })
      if (createdEdgeId && explicitDir) {
        edgeHandlesRef.current.set(createdEdgeId, {
          sourceHandle: chosenDir,
          targetHandle: oppositeHandle(chosenDir)
        })
      }
      if (createdId) {
        setSelectedNodeIds([createdId])
        setSelectedEdgeIds([])
        setSelectedLaneId(null)
        if (startEditing) {
          requestAnimationFrame(() => triggerInlineEdit('node', createdId))
        }
      }
    },
    [commitGraph, snapEnabled, triggerInlineEdit]
  )

  const handleInsertNodeBefore = useCallback(
    (targetId: string) => {
      setContextMenu(null)
      let createdId = ''
      commitGraph((draft) => {
        const targetNode = draft.nodes.find((n) => n.id === targetId)
        if (!targetNode) return
        const basePos = draft.positions?.[targetId] ?? { x: 160, y: 128 }
        const stepX = draft.direction === 'LR' ? -236 : draft.direction === 'RL' ? 236 : 0
        const stepY = draft.direction === 'TD' ? -120 : draft.direction === 'BT' ? 120 : 0
        createdId = nextFlowNodeId(draft.nodes)
        draft.nodes.push({
          id: createdId,
          label: '前置步骤',
          shape: 'process',
          color: 'default',
          ...(targetNode.subgraphId ? { subgraphId: targetNode.subgraphId } : {})
        })
        // Rewire all incoming edges of targetId -> createdId, then link createdId -> targetId
        for (const edge of draft.edges) {
          if (edge.to === targetId && edge.from !== targetId) {
            edge.to = createdId
          }
        }
        draft.edges.push({
          id: nextFlowEdgeId(draft.edges),
          from: createdId,
          to: targetId,
          label: ''
        })
        draft.positions = {
          ...(draft.positions ?? {}),
          [createdId]: {
            x: snapCoord(basePos.x + stepX, snapEnabled),
            y: snapCoord(basePos.y + stepY, snapEnabled)
          }
        }
        if (targetNode.subgraphId) {
          ensureSwimlaneSafeEnclosing(draft, targetNode.subgraphId, snapEnabled)
        }
      })
      if (createdId) {
        setSelectedNodeIds([createdId])
        setSelectedEdgeIds([])
        setSelectedLaneId(null)
        requestAnimationFrame(() => triggerInlineEdit('node', createdId))
      }
    },
    [commitGraph, snapEnabled, triggerInlineEdit]
  )

  const handleAddYesNoBranch = useCallback(
    (fromId: string) => {
      const created: string[] = []
      commitGraph((draft) => {
        const fromNode = draft.nodes.find((n) => n.id === fromId)
        const basePos = draft.positions?.[fromId] ?? { x: 128, y: 128 }
        const horizontal = draft.direction === 'LR' || draft.direction === 'RL'
        const dirSign = draft.direction === 'RL' || draft.direction === 'BT' ? -1 : 1
        const branches: Array<{ label: string; edgeLabel: string; color: FlowNodeColor; offset: number }> = [
          { label: '执行分支', edgeLabel: '是', color: 'green', offset: -68 },
          { label: '备选分支', edgeLabel: '否', color: 'rose', offset: 68 }
        ]
        for (const b of branches) {
          const nid = nextFlowNodeId(draft.nodes)
          created.push(nid)
          draft.nodes.push({
            id: nid,
            label: b.label,
            shape: 'process',
            color: b.color,
            ...(fromNode?.subgraphId ? { subgraphId: fromNode.subgraphId } : {})
          })
          draft.edges.push({
            id: nextFlowEdgeId(draft.edges),
            from: fromId,
            to: nid,
            label: b.edgeLabel,
            ...(b.edgeLabel === '否' ? { dashed: true, style: 'dashed' as const } : {})
          })
          const pos: FlowNodePosition = horizontal
            ? { x: snapCoord(basePos.x + 248 * dirSign, snapEnabled), y: snapCoord(basePos.y + b.offset, snapEnabled) }
            : { x: snapCoord(basePos.x + b.offset * 2.2, snapEnabled), y: snapCoord(basePos.y + 132 * dirSign, snapEnabled) }
          draft.positions = { ...(draft.positions ?? {}), [nid]: pos }
        }
        if (fromNode?.subgraphId) {
          ensureSwimlaneSafeEnclosing(draft, fromNode.subgraphId, snapEnabled)
        }
      })
      if (created.length > 0) {
        setSelectedNodeIds(created)
        setSelectedEdgeIds([])
      }
    },
    [commitGraph, snapEnabled]
  )

  const handleInsertNodeOnEdge = useCallback(
    (edgeId: string) => {
      let createdId = ''
      commitGraph((draft) => {
        const idx = draft.edges.findIndex((e) => e.id === edgeId)
        if (idx < 0) return
        const orig = draft.edges[idx]
        const fromPos = draft.positions?.[orig.from] ?? { x: 100, y: 100 }
        const toPos = draft.positions?.[orig.to] ?? { x: 340, y: 100 }
        const midPos: FlowNodePosition = {
          x: snapCoord((fromPos.x + toPos.x) / 2, snapEnabled),
          y: snapCoord((fromPos.y + toPos.y) / 2, snapEnabled)
        }
        createdId = nextFlowNodeId(draft.nodes)
        draft.nodes.push({
          id: createdId,
          label: '中间步骤',
          shape: 'process',
          color: 'default'
        })
        draft.positions = { ...(draft.positions ?? {}), [createdId]: midPos }
        draft.edges.splice(idx, 1, { ...orig, id: orig.id, to: createdId })
        draft.edges.push({
          id: nextFlowEdgeId(draft.edges),
          from: createdId,
          to: orig.to,
          label: '',
          style: orig.style,
          dashed: orig.dashed,
          arrow: orig.arrow
        })
        syncSwimlaneContainment(draft, { nodeIds: new Set([createdId]) })
      })
      if (createdId) {
        edgeHandlesRef.current.delete(edgeId)
        setSelectedNodeIds([createdId])
        setSelectedEdgeIds([])
        requestAnimationFrame(() => triggerInlineEdit('node', createdId))
      }
    },
    [commitGraph, snapEnabled, triggerInlineEdit]
  )

  const handleChangeNodesShape = useCallback(
    (nodeIds: string[], nextShapeKey: FlowVisualShapeKey) => {
      const idSet = new Set(nodeIds)
      if (idSet.size === 0) return
      commitGraph((draft) => {
        for (const node of draft.nodes) {
          if (!idSet.has(node.id)) continue
          applyFlowVisualShape(node, nextShapeKey)
          // Clear mismatched custom w/h so switching e.g. Rectangle -> Circle/Diamond immediately gets ideal geometry
          const pos = draft.positions?.[node.id]
          if (pos && (pos.w !== undefined || pos.h !== undefined)) {
            draft.positions![node.id] = { x: pos.x, y: pos.y }
          }
        }
      })
    },
    [commitGraph]
  )

  const clearAlignGuides = useCallback(() => {
    magneticSnapRef.current = null
    if (alignGuideVRef.current) alignGuideVRef.current.style.display = 'none'
    if (alignGuideHRef.current) alignGuideHRef.current.style.display = 'none'
  }, [])

  const collectMeasuredNodeSizes = useCallback((): FlowNodeSizeMap => {
    const sizes: Record<string, { w: number; h: number }> = {}
    for (const rfNode of rf.getNodes()) {
      if (isLaneRfId(rfNode.id)) continue
      const w = rfNode.measured?.width ?? (typeof rfNode.style?.width === 'number' ? rfNode.style.width : 0)
      const h = rfNode.measured?.height ?? (typeof rfNode.style?.height === 'number' ? rfNode.style.height : 0)
      if (w >= 48 && h >= 28) {
        sizes[rfNode.id] = { w: Math.round(w), h: Math.round(h) }
      }
    }
    return sizes
  }, [rf])

  const actionsRef = useRef<CanvasActions>({
    renameNode: handleRenameNode,
    quickAddNext: handleQuickAddNext,
    resizeNode: handleResizeNode,
    renameEdge: handleRenameEdge,
    renameSubgraph: handleRenameSubgraph,
    resizeSubgraph: handleResizeSubgraph,
    updateSubgraphDividers: handleUpdateSwimlaneDividers,
    removeSubgraphDivider: handleRemoveSwimlaneDivider,
    renameSubgraphSection: handleUpdateSwimlaneSectionTitle,
    addNodeInSwimlane: () => undefined
  })
  actionsRef.current = {
    renameNode: handleRenameNode,
    quickAddNext: handleQuickAddNext,
    resizeNode: handleResizeNode,
    renameEdge: handleRenameEdge,
    renameSubgraph: handleRenameSubgraph,
    resizeSubgraph: handleResizeSubgraph,
    updateSubgraphDividers: handleUpdateSwimlaneDividers,
    removeSubgraphDivider: handleRemoveSwimlaneDivider,
    renameSubgraphSection: handleUpdateSwimlaneSectionTitle,
    addNodeInSwimlane: (sgId: string, clientX: number, clientY: number) => {
      const dim = getShapeDefaultDimensions('process')
      const pos = rf.screenToFlowPosition({ x: clientX, y: clientY })
      addNodeAtRef.current('process', { x: pos.x - dim.w / 2, y: pos.y - dim.h / 2 }, true, sgId)
    }
  }

  const [rfNodes, setRfNodes, onNodesChange] = useNodesState<CanvasRFNode>([])
  const [rfEdges, setRfEdges, onEdgesChange] = useEdgesState<WorkflowRFEdge>([])

  const applySelection = useCallback(
    (nodeIds: string[], edgeIds: string[], laneId: string | null = null) => {
      const nodeSet = new Set(nodeIds)
      const laneRfId = laneId ? toLaneRfId(laneId) : null
      const edgeSet = new Set(edgeIds)
      selectedNodeIdsRef.current = nodeIds
      selectedEdgeIdsRef.current = edgeIds
      selectedLaneIdRef.current = laneId
      setSelectedNodeIds(nodeIds)
      setSelectedEdgeIds(edgeIds)
      setSelectedLaneId(laneId)
      setRfNodes((prev) => {
        let changed = false
        const next = prev.map((n) => {
          const sel = isLaneRfId(n.id) ? n.id === laneRfId : nodeSet.has(n.id)
          if (Boolean(n.selected) === sel) return n
          changed = true
          return { ...n, selected: sel }
        })
        return changed ? next : prev
      })
      setRfEdges((prev) => {
        let changed = false
        const next = prev.map((e) => {
          const sel = edgeSet.has(e.id)
          if (Boolean(e.selected) === sel) return e
          changed = true
          return { ...e, selected: sel }
        })
        return changed ? next : prev
      })
    },
    [setRfEdges, setRfNodes]
  )

  // Structural reconciliation into React Flow state so unchanged nodes/edges keep reference equality
  useEffect(() => {
    if (!graph) {
      setRfNodes([])
      setRfEdges([])
      return
    }
    const subgraphs = graph.subgraphs ?? []
    const sgCountMap = new Map<string, number>()
    for (const n of graph.nodes) {
      if (n.subgraphId) sgCountMap.set(n.subgraphId, (sgCountMap.get(n.subgraphId) ?? 0) + 1)
    }
    const missingAnyPos = graph.nodes.some((n) => !graph.positions?.[n.id])
    const fallbackPositions = missingAnyPos ? computeAutoFlowLayout(graph) : null
    const selectedNodeSet = new Set(selectedNodeIds)
    const selectedEdgeSet = new Set(selectedEdgeIds)
    const posMap = new Map<string, FlowNodePosition>()
    const resolvedPosRecord: Record<string, FlowNodePosition> = {}

    for (const node of graph.nodes) {
      const p = graph.positions?.[node.id] ?? fallbackPositions?.[node.id] ?? { x: 64, y: 64 }
      posMap.set(node.id, p)
      resolvedPosRecord[node.id] = p
    }

    setRfNodes((prevNodes) => {
      const prevMap = new Map(prevNodes.map((n) => [n.id, n]))
      const laneNodes: SwimlaneRFNode[] = subgraphs.map((sg) => {
        const rfId = toLaneRfId(sg.id)
        const saved = graph.positions?.[sg.id] ?? fallbackPositions?.[sg.id]
        const bounds =
          saved && saved.w && saved.h
            ? { x: saved.x, y: saved.y, w: saved.w, h: saved.h }
            : computeSubgraphEnclosingBounds(sg, graph.nodes, resolvedPosRecord)
        const selected = selectedLaneId === sg.id
        const color: FlowNodeColor = sg.color ?? 'default'
        const laneOrientation: FlowLaneOrientation = sg.laneOrientation ?? 'vertical'
        const borderStyle: FlowNodeBorderStyle = sg.borderStyle ?? 'solid'
        const textAlign: FlowTextAlign = sg.textAlign ?? 'center'
        const locked = Boolean(sg.locked)
        const dropTarget = dropTargetLaneId === sg.id
        const dividers = normalizeLaneDividers(sg.dividers)
        const sectionTitles =
          dividers.length > 0 && sg.sectionTitles
            ? Array.from({ length: dividers.length + 1 }, (_, i) => sg.sectionTitles?.[i] ?? '')
            : []
        const memberCount = sgCountMap.get(sg.id) ?? 0
        const title = sg.title || sg.id
        const editToken = editTarget?.kind === 'lane' && editTarget.id === sg.id ? editTarget.token : 0
        const prev = prevMap.get(rfId) as SwimlaneRFNode | undefined
        const sameDividers =
          Boolean(prev) &&
          prev!.data.dividers.length === dividers.length &&
          prev!.data.dividers.every((v, i) => v === dividers[i])
        const sameSectionTitles =
          Boolean(prev) &&
          prev!.data.sectionTitles.length === sectionTitles.length &&
          prev!.data.sectionTitles.every((v, i) => v === sectionTitles[i])
        if (
          prev &&
          prev.type === 'swimlaneNode' &&
          prev.position.x === bounds.x &&
          prev.position.y === bounds.y &&
          prev.style?.width === bounds.w &&
          prev.style?.height === bounds.h &&
          Boolean(prev.selected) === selected &&
          prev.draggable === !locked &&
          prev.data.title === title &&
          prev.data.color === color &&
          prev.data.laneOrientation === laneOrientation &&
          prev.data.borderStyle === borderStyle &&
          prev.data.textAlign === textAlign &&
          prev.data.locked === locked &&
          prev.data.dropTarget === dropTarget &&
          sameDividers &&
          sameSectionTitles &&
          prev.data.memberCount === memberCount &&
          prev.data.editToken === editToken
        ) {
          return prev
        }
        return {
          ...(prev ?? {}),
          id: rfId,
          type: 'swimlaneNode' as const,
          dragHandle: '.mv-wf-lane-drag',
          draggable: !locked,
          position: { x: bounds.x, y: bounds.y },
          style: { width: bounds.w, height: bounds.h },
          zIndex: -1,
          selected,
          data: {
            sgId: sg.id,
            title,
            color,
            laneOrientation,
            borderStyle,
            textAlign,
            locked,
            dropTarget,
            dividers,
            sectionTitles,
            memberCount,
            editToken
          }
        }
      })

      const workflowNodes: WorkflowRFNode[] = graph.nodes.map((node) => {
        const pos = posMap.get(node.id)!
        const visualShape = getFlowVisualShapeKey(node)
        const defDim = getShapeDefaultDimensions(visualShape)
        const width = pos.w ?? defDim.w
        const height = pos.h ?? defDim.h
        const selected = selectedNodeSet.has(node.id)
        const singleSelected = selected && selectedNodeSet.size === 1
        const borderStyle: FlowNodeBorderStyle = node.borderStyle ?? 'solid'
        const textAlign: FlowTextAlign = node.textAlign ?? 'center'
        const isFlowActive = activeFlowNodeId === node.id
        const editToken = editTarget?.kind === 'node' && editTarget.id === node.id ? editTarget.token : 0
        const prev = prevMap.get(node.id) as WorkflowRFNode | undefined
        if (
          prev &&
          prev.type === 'workflowNode' &&
          prev.position.x === pos.x &&
          prev.position.y === pos.y &&
          prev.style?.width === width &&
          prev.style?.height === height &&
          Boolean(prev.selected) === selected &&
          prev.data.label === node.label &&
          prev.data.visualShape === visualShape &&
          prev.data.color === node.color &&
          prev.data.borderStyle === borderStyle &&
          prev.data.textAlign === textAlign &&
          prev.data.direction === graph.direction &&
          prev.data.editToken === editToken &&
          prev.data.isFlowActive === isFlowActive &&
          prev.data.singleSelected === singleSelected
        ) {
          return prev
        }
        return {
          ...(prev ?? {}),
          id: node.id,
          type: 'workflowNode' as const,
          position: { x: pos.x, y: pos.y },
          style: { width, height },
          selected,
          data: {
            label: node.label,
            visualShape,
            color: node.color,
            borderStyle,
            textAlign,
            direction: graph.direction,
            editToken,
            isFlowActive,
            singleSelected
          }
        }
      })

      return [...laneNodes, ...workflowNodes]
    })

    const nodeDimMap = new Map<string, { w: number; h: number }>()
    for (const node of graph.nodes) {
      const def = getShapeDefaultDimensions(getFlowVisualShapeKey(node))
      const pos = posMap.get(node.id)
      nodeDimMap.set(node.id, { w: pos?.w ?? def.w, h: pos?.h ?? def.h })
    }

    setRfEdges((prevEdges) => {
      const prevMap = new Map(prevEdges.map((e) => [e.id, e]))
      const edgePairs = new Set(graph.edges.map((e) => `${e.from}->${e.to}`))
      return graph.edges.map((edge) => {
        const edgeStyle = getFlowEdgeStyle(edge)
        const arrow: FlowEdgeArrow = edge.arrow ?? 'arrow'
        const hasReciprocal = edge.from !== edge.to && edgePairs.has(`${edge.to}->${edge.from}`)
        const reciprocalOffset = hasReciprocal ? (edge.from < edge.to ? -24 : 24) : 0
        const handles = resolveSmartHandles(
          posMap.get(edge.from),
          posMap.get(edge.to),
          graph.direction,
          edgeHandlesRef.current.get(edge.id),
          nodeDimMap.get(edge.from),
          nodeDimMap.get(edge.to)
        )
        const selected = selectedEdgeSet.has(edge.id)
        const override = edgeAnimOverrides[edge.id] ?? 'inherit'
        const flowAnimated = override === 'on' ? true : override === 'off' ? false : flowAnimEnabled
        const highlighted =
          selected ||
          (activeFlowNodeId !== null && edge.from === activeFlowNodeId) ||
          (selectedNodeSet.size === 1 &&
            (selectedNodeSet.has(edge.from) || selectedNodeSet.has(edge.to)))
        const editToken = editTarget?.kind === 'edge' && editTarget.id === edge.id ? editTarget.token : 0
        const prev = prevMap.get(edge.id)
        if (
          prev &&
          prev.source === edge.from &&
          prev.target === edge.to &&
          prev.sourceHandle === handles.sourceHandle &&
          prev.targetHandle === handles.targetHandle &&
          Boolean(prev.selected) === selected &&
          prev.data?.label === edge.label &&
          prev.data?.edgeStyle === edgeStyle &&
          prev.data?.arrow === arrow &&
          prev.data?.curveMode === edgeCurve &&
          prev.data?.editToken === editToken &&
          prev.data?.flowAnimated === flowAnimated &&
          prev.data?.highlighted === highlighted &&
          (prev.data?.reciprocalOffset ?? 0) === reciprocalOffset
        ) {
          return prev
        }
        const strokeWidth = edgeStyle === 'thick' ? 2.6 : 1.75
        return {
          id: edge.id,
          source: edge.from,
          target: edge.to,
          sourceHandle: handles.sourceHandle,
          targetHandle: handles.targetHandle,
          type: 'workflowEdge' as const,
          selected,
          markerEnd: arrow === 'arrow' || arrow === 'bi' ? ARROW_MARKER : undefined,
          markerStart: arrow === 'bi' ? ARROW_MARKER : undefined,
          style: {
            strokeWidth,
            ...(edgeStyle === 'dashed' ? { strokeDasharray: '6 4' } : {})
          },
          data: {
            label: edge.label,
            edgeStyle,
            arrow,
            curveMode: edgeCurve,
            editToken,
            flowAnimated,
            highlighted,
            reciprocalOffset
          }
        }
      })
    })
  }, [
    activeFlowNodeId,
    dropTargetLaneId,
    edgeAnimOverrides,
    edgeCurve,
    editTarget,
    flowAnimEnabled,
    graph,
    selectedEdgeIds,
    selectedLaneId,
    selectedNodeIds,
    setRfEdges,
    setRfNodes
  ])

  const handleSelectionChange = useCallback((params: OnSelectionChangeParams) => {
    const wfIds: string[] = []
    let laneId: string | null = null
    for (const n of params.nodes) {
      if (isLaneRfId(n.id)) {
        if (!laneId) laneId = fromLaneRfId(n.id)
      } else {
        wfIds.push(n.id)
      }
    }
    setSelectedNodeIds(wfIds)
    setSelectedEdgeIds(params.edges.map((e) => e.id))
    setSelectedLaneId(wfIds.length === 0 ? laneId : null)
  }, [])

  const handleConnect = useCallback(
    (conn: Connection) => {
      if (!conn.source || !conn.target || conn.source === conn.target) return
      let createdEdgeId = ''
      commitGraph((draft) => {
        createdEdgeId = nextFlowEdgeId(draft.edges)
        draft.edges.push({
          id: createdEdgeId,
          from: conn.source!,
          to: conn.target!,
          label: ''
        })
      })
      if (createdEdgeId) {
        if (conn.sourceHandle && conn.targetHandle) {
          edgeHandlesRef.current.set(createdEdgeId, {
            sourceHandle: conn.sourceHandle,
            targetHandle: conn.targetHandle
          })
        }
        setSelectedNodeIds([])
        setSelectedEdgeIds([createdEdgeId])
      }
    },
    [commitGraph]
  )

  const handleReconnect = useCallback(
    (oldEdge: WorkflowRFEdge, nextConn: Connection) => {
      if (!nextConn.source || !nextConn.target || nextConn.source === nextConn.target) return
      commitGraph((draft) => {
        const target = draft.edges.find((e) => e.id === oldEdge.id)
        if (!target) return
        target.from = nextConn.source!
        target.to = nextConn.target!
      })
      if (nextConn.sourceHandle && nextConn.targetHandle) {
        edgeHandlesRef.current.set(oldEdge.id, {
          sourceHandle: nextConn.sourceHandle,
          targetHandle: nextConn.targetHandle
        })
      } else {
        edgeHandlesRef.current.delete(oldEdge.id)
      }
    },
    [commitGraph]
  )

  const handleNodeDragStart: OnNodeDrag<CanvasRFNode> = useCallback(
    (event, node) => {
      setCanvasInteracting(true)
      const current = graphRef.current
      if (!current || !isLaneRfId(node.id)) {
        laneDragRef.current = null
        // Alt/Option + drag a workflow node leaves a clone at its original position on drop
        if (current && !isLaneRfId(node.id) && (event as MouseEvent | PointerEvent)?.altKey) {
          const orig = current.positions?.[node.id]
          altCloneSourceRef.current = {
            nodeId: node.id,
            origPos: orig ? { ...orig } : { x: Math.round(node.position.x), y: Math.round(node.position.y) }
          }
        } else {
          altCloneSourceRef.current = null
        }
        return
      }
      altCloneSourceRef.current = null
      const sgId = fromLaneRfId(node.id)
      // Recursively collect descendant subgraphs so nested swimlanes move together with their parent container
      const descendantSgIds = new Set<string>([sgId])
      let added = true
      while (added) {
        added = false
        for (const sg of current.subgraphs ?? []) {
          if (sg.parentId && descendantSgIds.has(sg.parentId) && !descendantSgIds.has(sg.id)) {
            descendantSgIds.add(sg.id)
            added = true
          }
        }
      }
      const memberIds = new Set<string>()
      for (const n of current.nodes) {
        if (n.subgraphId && descendantSgIds.has(n.subgraphId)) memberIds.add(n.id)
      }
      for (const childSgId of descendantSgIds) {
        if (childSgId !== sgId) memberIds.add(toLaneRfId(childSgId))
      }
      const members = new Map<string, { x: number; y: number }>()
      for (const rfNode of rf.getNodes()) {
        if (memberIds.has(rfNode.id)) {
          members.set(rfNode.id, { x: rfNode.position.x, y: rfNode.position.y })
        }
      }
      laneDragRef.current = {
        laneRfId: node.id,
        sgId,
        startX: node.position.x,
        startY: node.position.y,
        members
      }
    },
    [rf, setCanvasInteracting]
  )

  const handleNodeDrag: OnNodeDrag<CanvasRFNode> = useCallback(
    (_event, node) => {
      const drag = laneDragRef.current
      if (drag && drag.laneRfId === node.id) {
        if (drag.members.size === 0) return
        // Coalesce lockstep member moves to strictly 1 update per display refresh (60/120Hz silky smooth).
        pendingLaneDragPosRef.current = { x: node.position.x, y: node.position.y }
        if (laneDragRafRef.current === null) {
          laneDragRafRef.current = window.requestAnimationFrame(() => {
            laneDragRafRef.current = null
            const activeDrag = laneDragRef.current
            const latest = pendingLaneDragPosRef.current
            if (!activeDrag || !latest) return
            const dx = latest.x - activeDrag.startX
            const dy = latest.y - activeDrag.startY
            setRfNodes((prev) =>
              prev.map((item) => {
                const orig = activeDrag.members.get(item.id)
                if (!orig) return item
                return {
                  ...item,
                  position: { x: orig.x + dx, y: orig.y + dy }
                }
              })
            )
          })
        }
        return
      }

      // Highlight target swimlane + show zero-re-render magnetic alignment guides while dragging a workflow node
      const current = graphRef.current
      if (!current || isLaneRfId(node.id)) return
      const w =
        node.measured?.width ?? (typeof node.style?.width === 'number' ? node.style.width : 168)
      const h =
        node.measured?.height ?? (typeof node.style?.height === 'number' ? node.style.height : 52)
      const cx = node.position.x + w / 2
      const cy = node.position.y + h / 2

      // Magnetic alignment guide check against other workflow nodes (6px threshold, direct DOM style update)
      const SNAP_THRESH = 6
      let bestDistX = SNAP_THRESH + 1
      let guideFlowX: number | null = null
      let snapX: number | undefined
      let bestDistY = SNAP_THRESH + 1
      let guideFlowY: number | null = null
      let snapY: number | undefined
      for (const other of rf.getNodes()) {
        if (other.id === node.id || isLaneRfId(other.id)) continue
        const ow =
          other.measured?.width ?? (typeof other.style?.width === 'number' ? other.style.width : 168)
        const oh =
          other.measured?.height ?? (typeof other.style?.height === 'number' ? other.style.height : 52)
        const ocx = other.position.x + ow / 2
        const ocy = other.position.y + oh / 2
        // Center-X, Left-X, Right-X checks
        const dCx = Math.abs(cx - ocx)
        if (dCx < bestDistX) {
          bestDistX = dCx
          guideFlowX = ocx
          snapX = Math.round(ocx - w / 2)
        }
        const dLeft = Math.abs(node.position.x - other.position.x)
        if (dLeft < bestDistX) {
          bestDistX = dLeft
          guideFlowX = other.position.x
          snapX = Math.round(other.position.x)
        }
        // Center-Y, Top-Y checks
        const dCy = Math.abs(cy - ocy)
        if (dCy < bestDistY) {
          bestDistY = dCy
          guideFlowY = ocy
          snapY = Math.round(ocy - h / 2)
        }
        const dTop = Math.abs(node.position.y - other.position.y)
        if (dTop < bestDistY) {
          bestDistY = dTop
          guideFlowY = other.position.y
          snapY = Math.round(other.position.y)
        }
      }
      const vp = rf.getViewport()
      if (alignGuideVRef.current) {
        if (guideFlowX !== null) {
          alignGuideVRef.current.style.left = `${guideFlowX * vp.zoom + vp.x}px`
          alignGuideVRef.current.style.display = 'block'
        } else {
          alignGuideVRef.current.style.display = 'none'
        }
      }
      if (alignGuideHRef.current) {
        if (guideFlowY !== null) {
          alignGuideHRef.current.style.top = `${guideFlowY * vp.zoom + vp.y}px`
          alignGuideHRef.current.style.display = 'block'
        } else {
          alignGuideHRef.current.style.display = 'none'
        }
      }
      magneticSnapRef.current =
        snapX !== undefined || snapY !== undefined ? { nodeId: node.id, x: snapX, y: snapY } : null

      if ((current.subgraphs?.length ?? 0) === 0) return
      let matchedId: string | null = null
      let matchedArea = Infinity
      for (const sg of current.subgraphs ?? []) {
        const lb = current.positions?.[sg.id]
        if (!lb || !lb.w || !lb.h) continue
        if (cx >= lb.x && cx <= lb.x + lb.w && cy >= lb.y && cy <= lb.y + lb.h) {
          const area = lb.w * lb.h
          if (area < matchedArea) {
            matchedArea = area
            matchedId = sg.id
          }
        }
      }
      if (matchedId !== dropTargetLaneIdRef.current) {
        dropTargetLaneIdRef.current = matchedId
        setDropTargetLaneId(matchedId)
      }
    },
    [rf, setRfNodes]
  )

  const handleNodeDragStop: OnNodeDrag<CanvasRFNode> = useCallback(
    (_event, draggedNode, draggedNodes) => {
      setCanvasInteracting(false)
      const pendingMagSnap = magneticSnapRef.current
      clearAlignGuides()
      if (laneDragRafRef.current !== null) {
        window.cancelAnimationFrame(laneDragRafRef.current)
        laneDragRafRef.current = null
      }
      pendingLaneDragPosRef.current = null
      if (dropTargetLaneIdRef.current !== null) {
        dropTargetLaneIdRef.current = null
        setDropTargetLaneId(null)
      }
      const current = graphRef.current
      const laneDrag = laneDragRef.current
      const altClone = altCloneSourceRef.current
      laneDragRef.current = null
      altCloneSourceRef.current = null
      if (!current) return

      if (laneDrag && laneDrag.laneRfId === draggedNode.id) {
        const snappedLaneX = snapCoord(draggedNode.position.x, snapEnabled)
        const snappedLaneY = snapCoord(draggedNode.position.y, snapEnabled)
        const snappedDx = snappedLaneX - laneDrag.startX
        const snappedDy = snappedLaneY - laneDrag.startY
        if (Math.abs(snappedDx) < 1 && Math.abs(snappedDy) < 1) return
        commitGraph(
          (draft) => {
            const nextPositions = { ...(draft.positions ?? {}) }
            const prevLane = nextPositions[laneDrag.sgId]
            nextPositions[laneDrag.sgId] = {
              x: snappedLaneX,
              y: snappedLaneY,
              w: prevLane?.w ?? (typeof draggedNode.style?.width === 'number' ? draggedNode.style.width : 420),
              h: prevLane?.h ?? (typeof draggedNode.style?.height === 'number' ? draggedNode.style.height : 200)
            }
            // Translate every member by the exact same delta as the swimlane so relative alignment never drifts on drop
            for (const [mid, orig] of laneDrag.members.entries()) {
              const posKey = isLaneRfId(mid) ? fromLaneRfId(mid) : mid
              const prevM = nextPositions[posKey]
              nextPositions[posKey] = {
                ...(prevM?.w !== undefined ? { w: prevM.w } : {}),
                ...(prevM?.h !== undefined ? { h: prevM.h } : {}),
                x: Math.round(orig.x + snappedDx),
                y: Math.round(orig.y + snappedDy)
              }
            }
            draft.positions = nextPositions
            const beforeCount = draft.nodes.filter((n) => n.subgraphId === laneDrag.sgId).length
            syncSwimlaneContainment(draft, { targetLaneId: laneDrag.sgId })
            const afterCount = draft.nodes.filter((n) => n.subgraphId === laneDrag.sgId).length
            if (afterCount > beforeCount) {
              ensureSwimlaneSafeEnclosing(draft, laneDrag.sgId, snapEnabled)
            }
          },
          { debounceEmit: true }
        )
        return
      }

      const wfDragged = draggedNodes.filter((n) => !isLaneRfId(n.id))
      if (wfDragged.length === 0) return

      const resolveDroppedPos = (n: CanvasRFNode) => {
        const useMag = !snapEnabled && wfDragged.length === 1 && pendingMagSnap?.nodeId === n.id
        const nx =
          useMag && pendingMagSnap.x !== undefined
            ? pendingMagSnap.x
            : snapCoord(n.position.x, snapEnabled)
        const ny =
          useMag && pendingMagSnap.y !== undefined
            ? pendingMagSnap.y
            : snapCoord(n.position.y, snapEnabled)
        return { nx, ny }
      }

      let actuallyChanged = false
      for (const n of wfDragged) {
        const prev = current.positions?.[n.id]
        const { nx, ny } = resolveDroppedPos(n)
        if (!prev || Math.abs(prev.x - nx) >= 1 || Math.abs(prev.y - ny) >= 1) {
          actuallyChanged = true
          break
        }
      }
      if (!actuallyChanged) return

      commitGraph(
        (draft) => {
          const nextPositions = { ...(draft.positions ?? {}) }
          const movedIds = new Set<string>()
          // If user held Alt/Option while dragging a single node, leave a clone at the starting spot
          if (
            altClone &&
            wfDragged.length === 1 &&
            wfDragged[0].id === altClone.nodeId
          ) {
            const { nx, ny } = resolveDroppedPos(wfDragged[0])
            if (Math.hypot(nx - altClone.origPos.x, ny - altClone.origPos.y) >= 8) {
              const srcNode = draft.nodes.find((item) => item.id === altClone.nodeId)
              if (srcNode) {
                const cloneId = nextFlowNodeId(draft.nodes)
                draft.nodes.push({ ...srcNode, id: cloneId })
                nextPositions[cloneId] = { ...altClone.origPos }
              }
            }
          }
          for (const n of wfDragged) {
            const prev = nextPositions[n.id]
            const { nx, ny } = resolveDroppedPos(n)
            movedIds.add(n.id)
            nextPositions[n.id] = {
              ...(prev?.w !== undefined ? { w: prev.w } : {}),
              ...(prev?.h !== undefined ? { h: prev.h } : {}),
              x: nx,
              y: ny
            }
          }
          draft.positions = nextPositions
          syncSwimlaneContainment(draft, { nodeIds: movedIds })
          // Auto-expand any affected swimlane so newly dropped nodes never collide with its header or border
          const touchedLanes = new Set<string>()
          for (const n of draft.nodes) {
            if (movedIds.has(n.id) && n.subgraphId) touchedLanes.add(n.subgraphId)
          }
          for (const sgId of touchedLanes) {
            ensureSwimlaneSafeEnclosing(draft, sgId, snapEnabled)
          }
        },
        { debounceEmit: true }
      )
    },
    [clearAlignGuides, commitGraph, setCanvasInteracting, snapEnabled]
  )

  const addSwimlaneAt = useCallback(
    (position?: FlowNodePosition, options?: { title?: string; orientation?: FlowLaneOrientation; color?: FlowNodeColor }) => {
      const current = graphRef.current
      if (!current) return
      const orientation: FlowLaneOrientation =
        options?.orientation ?? (current.direction === 'LR' || current.direction === 'RL' ? 'horizontal' : 'vertical')
      const defaultW = orientation === 'horizontal' ? 560 : 300
      const defaultH = orientation === 'horizontal' ? 184 : 360
      const palette: FlowNodeColor[] = ['blue', 'purple', 'green', 'amber', 'rose']
      let createdSgId = ''
      commitGraph((draft) => {
        const list = draft.subgraphs ?? []
        createdSgId = nextFlowSubgraphId(list, draft.nodes)
        const idx = list.length
        const color = options?.color ?? palette[idx % palette.length]
        const title = options?.title?.trim() || `泳道 ${idx + 1}`
        list.push({ id: createdSgId, title, color, laneOrientation: orientation })
        draft.subgraphs = list

        let targetX = 64
        let targetY = 64
        if (position) {
          targetX = snapCoord(position.x, snapEnabled)
          targetY = snapCoord(position.y, snapEnabled)
        } else {
          // Place cleanly beside or below existing lanes when adding via button
          const existingBounds = list
            .slice(0, -1)
            .map((s) => draft.positions?.[s.id])
            .filter((p): p is FlowNodePosition & { w: number; h: number } => Boolean(p && p.w && p.h))
          if (existingBounds.length > 0) {
            const last = existingBounds[existingBounds.length - 1]
            if (orientation === 'horizontal') {
              targetX = last.x
              targetY = snapCoord(last.y + last.h + 20, snapEnabled)
            } else {
              targetX = snapCoord(last.x + last.w + 20, snapEnabled)
              targetY = last.y
            }
          } else if (canvasStageRef.current) {
            const rect = canvasStageRef.current.getBoundingClientRect()
            const center = rf.screenToFlowPosition({
              x: rect.left + rect.width / 2,
              y: rect.top + rect.height / 2
            })
            targetX = snapCoord(center.x - defaultW / 2, snapEnabled)
            targetY = snapCoord(center.y - defaultH / 2, snapEnabled)
          }
        }
        draft.positions = {
          ...(draft.positions ?? {}),
          [createdSgId]: { x: targetX, y: targetY, w: defaultW, h: defaultH }
        }
        syncSwimlaneContainment(draft, { targetLaneId: createdSgId })
        ensureSwimlaneSafeEnclosing(draft, createdSgId, snapEnabled)
      })
      if (createdSgId) {
        applySelection([], [], createdSgId)
        requestAnimationFrame(() => triggerInlineEdit('lane', createdSgId))
      }
    },
    [applySelection, commitGraph, rf, snapEnabled, triggerInlineEdit]
  )

  const handleDeleteSubgraph = useCallback(
    (sgId: string, includeMembers = false) => {
      commitGraph((draft) => {
        draft.subgraphs = (draft.subgraphs ?? []).filter((s) => s.id !== sgId)
        if (includeMembers) {
          const memberIds = new Set(draft.nodes.filter((n) => n.subgraphId === sgId).map((n) => n.id))
          draft.nodes = draft.nodes.filter((n) => !memberIds.has(n.id))
          draft.edges = draft.edges.filter((e) => !memberIds.has(e.from) && !memberIds.has(e.to))
          if (draft.positions) {
            for (const id of memberIds) delete draft.positions[id]
          }
        } else {
          for (const n of draft.nodes) {
            if (n.subgraphId === sgId) delete n.subgraphId
          }
        }
        if (draft.positions) delete draft.positions[sgId]
      })
      if (selectedLaneIdRef.current === sgId) {
        setSelectedLaneId(null)
      }
    },
    [commitGraph]
  )

  const handleAddAdjacentSwimlane = useCallback(
    (anchorSgId: string, side: 'before' | 'after') => {
      const palette: FlowNodeColor[] = ['blue', 'purple', 'green', 'amber', 'rose']
      let createdSgId = ''
      commitGraph((draft) => {
        const list = draft.subgraphs ?? []
        const anchorIdx = list.findIndex((s) => s.id === anchorSgId)
        if (anchorIdx < 0) return
        const anchor = list[anchorIdx]
        const orient: FlowLaneOrientation = anchor.laneOrientation ?? 'vertical'
        const positions = draft.positions ?? {}
        const anchorRect =
          positions[anchorSgId] && positions[anchorSgId].w && positions[anchorSgId].h
            ? positions[anchorSgId]
            : computeSubgraphEnclosingBounds(anchor, draft.nodes, positions)
        const w = anchorRect.w ?? (orient === 'horizontal' ? 560 : 300)
        const h = anchorRect.h ?? (orient === 'horizontal' ? 184 : 360)
        const gap = 16
        createdSgId = nextFlowSubgraphId(list, draft.nodes)
        const usedColors = new Set(list.map((s) => s.color))
        const color = palette.find((c) => !usedColors.has(c)) ?? palette[list.length % palette.length]
        const nextSg: FlowSubgraph = {
          id: createdSgId,
          title: `泳道 ${list.length + 1}`,
          color,
          laneOrientation: orient,
          ...(anchor.borderStyle ? { borderStyle: anchor.borderStyle } : {})
        }
        const insertIdx = side === 'before' ? anchorIdx : anchorIdx + 1
        list.splice(insertIdx, 0, nextSg)
        draft.subgraphs = list

        const newX =
          orient === 'vertical'
            ? snapCoord(side === 'before' ? anchorRect.x - w - gap : anchorRect.x + w + gap, snapEnabled)
            : anchorRect.x
        const newY =
          orient === 'horizontal'
            ? snapCoord(side === 'before' ? anchorRect.y - h - gap : anchorRect.y + h + gap, snapEnabled)
            : anchorRect.y

        draft.positions = {
          ...positions,
          [createdSgId]: { x: newX, y: newY, w, h }
        }
        syncSwimlaneContainment(draft, { targetLaneId: createdSgId })
        ensureSwimlaneSafeEnclosing(draft, createdSgId, snapEnabled)
      })
      if (createdSgId) {
        applySelection([], [], createdSgId)
        requestAnimationFrame(() => {
          void rf.fitView({ padding: 0.18, duration: 200 })
          triggerInlineEdit('lane', createdSgId)
        })
      }
    },
    [applySelection, commitGraph, rf, snapEnabled, triggerInlineEdit]
  )

  const handleMoveSwimlaneOrder = useCallback(
    (sgId: string, delta: -1 | 1) => {
      commitGraph((draft) => {
        const list = draft.subgraphs ?? []
        const idx = list.findIndex((s) => s.id === sgId)
        const neighborIdx = idx + delta
        if (idx < 0 || neighborIdx < 0 || neighborIdx >= list.length) return
        const a = list[idx]
        const b = list[neighborIdx]
        const positions = { ...(draft.positions ?? {}) }
        const rectA =
          positions[a.id] && positions[a.id].w && positions[a.id].h
            ? positions[a.id]
            : computeSubgraphEnclosingBounds(a, draft.nodes, positions)
        const rectB =
          positions[b.id] && positions[b.id].w && positions[b.id].h
            ? positions[b.id]
            : computeSubgraphEnclosingBounds(b, draft.nodes, positions)
        const dxA = rectB.x - rectA.x
        const dyA = rectB.y - rectA.y
        const dxB = rectA.x - rectB.x
        const dyB = rectA.y - rectB.y

        positions[a.id] = { ...rectA, x: rectB.x, y: rectB.y }
        positions[b.id] = { ...rectB, x: rectA.x, y: rectA.y }
        for (const n of draft.nodes) {
          const np = positions[n.id]
          if (!np) continue
          if (n.subgraphId === a.id) {
            positions[n.id] = { ...np, x: np.x + dxA, y: np.y + dyA }
          } else if (n.subgraphId === b.id) {
            positions[n.id] = { ...np, x: np.x + dxB, y: np.y + dyB }
          }
        }
        list[idx] = b
        list[neighborIdx] = a
        draft.subgraphs = list
        draft.positions = positions
      })
    },
    [commitGraph]
  )

  const handleTidySwimlaneMembers = useCallback(
    (sgId: string) => {
      const measured = collectMeasuredNodeSizes()
      commitGraph((draft) => {
        const sg = (draft.subgraphs ?? []).find((s) => s.id === sgId)
        if (!sg) return
        const members = draft.nodes.filter((n) => n.subgraphId === sgId)
        if (members.length === 0) return
        const laidOut = computeSingleSwimlaneLayout(draft, sgId, measured)
        const positions = { ...(draft.positions ?? {}) }
        for (const [id, pos] of Object.entries(laidOut)) {
          positions[id] = pos
        }
        draft.positions = positions
      })
    },
    [collectMeasuredNodeSizes, commitGraph]
  )

  const handleFitSwimlaneToMembers = useCallback(
    (sgId: string) => {
      commitGraph((draft) => {
        const sg = (draft.subgraphs ?? []).find((s) => s.id === sgId)
        if (!sg) return
        const positions = { ...(draft.positions ?? {}) }
        positions[sgId] = computeSubgraphEnclosingBounds(sg, draft.nodes, positions)
        draft.positions = positions
      })
    },
    [commitGraph]
  )

  const handleDuplicateSwimlane = useCallback(
    (sgId: string) => {
      let createdSgId = ''
      commitGraph((draft) => {
        const list = draft.subgraphs ?? []
        const srcIdx = list.findIndex((s) => s.id === sgId)
        if (srcIdx < 0) return
        const src = list[srcIdx]
        const positions = { ...(draft.positions ?? {}) }
        const srcRect =
          positions[sgId] && positions[sgId].w && positions[sgId].h
            ? positions[sgId]
            : computeSubgraphEnclosingBounds(src, draft.nodes, positions)
        const w = srcRect.w ?? 320
        const h = srcRect.h ?? 240
        const isHoriz = src.laneOrientation === 'horizontal'
        const dx = isHoriz ? 0 : w + 20
        const dy = isHoriz ? h + 20 : 0

        createdSgId = nextFlowSubgraphId(list, draft.nodes)
        const clonedSg: FlowSubgraph = {
          ...src,
          id: createdSgId,
          title: `${src.title || src.id} 副本`,
          locked: undefined,
          ...(src.dividers ? { dividers: [...src.dividers] } : {}),
          ...(src.sectionTitles ? { sectionTitles: [...src.sectionTitles] } : {})
        }
        list.splice(srcIdx + 1, 0, clonedSg)
        draft.subgraphs = list
        positions[createdSgId] = {
          x: snapCoord(srcRect.x + dx, snapEnabled),
          y: snapCoord(srcRect.y + dy, snapEnabled),
          w,
          h
        }

        const memberNodes = draft.nodes.filter((n) => n.subgraphId === sgId)
        const idMap = new Map<string, string>()
        for (const mn of memberNodes) {
          const nid = nextFlowNodeId(draft.nodes)
          idMap.set(mn.id, nid)
          draft.nodes.push({ ...mn, id: nid, subgraphId: createdSgId })
          const mp = positions[mn.id]
          if (mp) {
            positions[nid] = {
              ...mp,
              x: snapCoord(mp.x + dx, snapEnabled),
              y: snapCoord(mp.y + dy, snapEnabled)
            }
          }
        }
        const internalEdges = draft.edges.filter((e) => idMap.has(e.from) && idMap.has(e.to))
        for (const edge of internalEdges) {
          draft.edges.push({
            ...edge,
            id: nextFlowEdgeId(draft.edges),
            from: idMap.get(edge.from)!,
            to: idMap.get(edge.to)!
          })
        }
        draft.positions = positions
      })
      if (createdSgId) {
        applySelection([], [], createdSgId)
        requestAnimationFrame(() => {
          void rf.fitView({ padding: 0.18, duration: 200 })
        })
      }
    },
    [applySelection, commitGraph, rf, snapEnabled]
  )

  const handleToggleSwimlaneLock = useCallback(
    (sgId: string) => {
      commitGraph((draft) => {
        const target = (draft.subgraphs ?? []).find((s) => s.id === sgId)
        if (!target) return
        if (target.locked) delete target.locked
        else target.locked = true
      })
    },
    [commitGraph]
  )

  const handleChangeSwimlaneOrientation = useCallback(
    (sgId: string, nextOrient: FlowLaneOrientation) => {
      commitGraph((draft) => {
        const target = (draft.subgraphs ?? []).find((s) => s.id === sgId)
        if (!target || target.laneOrientation === nextOrient) return
        target.laneOrientation = nextOrient
        const positions = { ...(draft.positions ?? {}) }
        const members = draft.nodes.filter((n) => n.subgraphId === sgId)
        if (members.length > 0) {
          positions[sgId] = computeSubgraphEnclosingBounds(target, draft.nodes, positions)
        } else {
          const prev = positions[sgId]
          if (prev) {
            positions[sgId] = {
              x: prev.x,
              y: prev.y,
              w: nextOrient === 'horizontal' ? 560 : 300,
              h: nextOrient === 'horizontal' ? 184 : 360
            }
          }
        }
        draft.positions = positions
      })
    },
    [commitGraph]
  )

  const handleInsertComboBlock = useCallback(
    (kind: 'branch' | 'approval' | 'dual-lane') => {
      const current = graphRef.current
      if (!current) return
      const stage = canvasStageRef.current
      let originX = 120
      let originY = 120
      if (stage) {
        const rect = stage.getBoundingClientRect()
        const center = rf.screenToFlowPosition({
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2
        })
        originX = snapCoord(center.x - 200, snapEnabled)
        originY = snapCoord(center.y - 100, snapEnabled)
      }
      // Avoid dropping a combo block directly on top of existing nodes/lanes: place cleanly to the right if occupied.
      if (current.nodes.length > 0 && current.positions) {
        let maxRight = -Infinity
        let minTop = Infinity
        let overlapsExisting = false
        for (const n of current.nodes) {
          const p = current.positions[n.id]
          if (!p) continue
          const def = getShapeDefaultDimensions(getFlowVisualShapeKey(n))
          const nw = p.w ?? def.w
          const nh = p.h ?? def.h
          maxRight = Math.max(maxRight, p.x + nw)
          minTop = Math.min(minTop, p.y)
          if (originX < p.x + nw + 24 && originX + 420 > p.x - 24 && originY < p.y + nh + 24 && originY + 180 > p.y - 24) {
            overlapsExisting = true
          }
        }
        for (const sg of current.subgraphs ?? []) {
          const lp = current.positions[sg.id]
          if (!lp || !lp.w || !lp.h) continue
          maxRight = Math.max(maxRight, lp.x + lp.w)
          minTop = Math.min(minTop, lp.y)
        }
        if (overlapsExisting && Number.isFinite(maxRight) && Number.isFinite(minTop)) {
          originX = snapCoord(maxRight + 72, snapEnabled)
          originY = snapCoord(minTop, snapEnabled)
        }
      }
      const createdNodeIds: string[] = []
      let createdLaneId: string | null = null
      commitGraph((draft) => {
        const positions = { ...(draft.positions ?? {}) }
        if (kind === 'branch') {
          const dId = nextFlowNodeId(draft.nodes)
          draft.nodes.push({ id: dId, label: '条件判断？', shape: 'decision', color: 'amber' })
          const yId = nextFlowNodeId(draft.nodes)
          draft.nodes.push({ id: yId, label: '通过执行', shape: 'process', color: 'green' })
          const nId = nextFlowNodeId(draft.nodes)
          draft.nodes.push({ id: nId, label: '退回处理', shape: 'process', color: 'rose' })
          draft.edges.push({ id: nextFlowEdgeId(draft.edges), from: dId, to: yId, label: '是' })
          draft.edges.push({
            id: nextFlowEdgeId(draft.edges),
            from: dId,
            to: nId,
            label: '否',
            style: 'dashed',
            dashed: true
          })
          positions[dId] = { x: originX, y: originY + 40 }
          positions[yId] = { x: originX + 252, y: originY }
          positions[nId] = { x: originX + 252, y: originY + 112 }
          createdNodeIds.push(dId, yId, nId)
        } else if (kind === 'approval') {
          const n1 = nextFlowNodeId(draft.nodes)
          draft.nodes.push({ id: n1, label: '提交申请', shape: 'start', color: 'blue' })
          const n2 = nextFlowNodeId(draft.nodes)
          draft.nodes.push({ id: n2, label: '审核通过？', shape: 'decision', color: 'amber' })
          const n3 = nextFlowNodeId(draft.nodes)
          draft.nodes.push({ id: n3, label: '归档完成', shape: 'start', color: 'green' })
          draft.edges.push({ id: nextFlowEdgeId(draft.edges), from: n1, to: n2, label: '' })
          draft.edges.push({ id: nextFlowEdgeId(draft.edges), from: n2, to: n3, label: '通过' })
          draft.edges.push({
            id: nextFlowEdgeId(draft.edges),
            from: n2,
            to: n1,
            label: '退回',
            style: 'dashed',
            dashed: true
          })
          positions[n1] = { x: originX, y: originY + 20 }
          positions[n2] = { x: originX + 228, y: originY + 4 }
          positions[n3] = { x: originX + 468, y: originY + 20 }
          createdNodeIds.push(n1, n2, n3)
        } else {
          const list = draft.subgraphs ?? []
          const isHoriz = draft.direction === 'LR' || draft.direction === 'RL'
          const sg1 = nextFlowSubgraphId(list, draft.nodes)
          list.push({
            id: sg1,
            title: `角色 ${list.length + 1}`,
            color: 'blue',
            laneOrientation: isHoriz ? 'horizontal' : 'vertical'
          })
          const sg2 = nextFlowSubgraphId(list, draft.nodes)
          list.push({
            id: sg2,
            title: `角色 ${list.length + 1}`,
            color: 'purple',
            laneOrientation: isHoriz ? 'horizontal' : 'vertical'
          })
          draft.subgraphs = list
          if (isHoriz) {
            positions[sg1] = { x: originX, y: originY, w: 560, h: 168 }
            positions[sg2] = { x: originX, y: originY + 184, w: 560, h: 168 }
          } else {
            positions[sg1] = { x: originX, y: originY, w: 280, h: 360 }
            positions[sg2] = { x: originX + 296, y: originY, w: 280, h: 360 }
          }
          createdLaneId = sg1
        }
        draft.positions = positions
        if (createdNodeIds.length > 0) {
          syncSwimlaneContainment(draft, { nodeIds: new Set(createdNodeIds) })
        }
      })
      if (createdNodeIds.length > 0) {
        applySelection(createdNodeIds, [], null)
        requestAnimationFrame(() => void rf.fitView({ padding: 0.18, duration: 200 }))
      } else if (createdLaneId) {
        applySelection([], [], createdLaneId)
        requestAnimationFrame(() => void rf.fitView({ padding: 0.18, duration: 200 }))
      }
    },
    [applySelection, commitGraph, rf, snapEnabled]
  )

  const handleCopyNodeStyle = useCallback((node: FlowNode) => {
    setCopiedStyle({
      visualShape: getFlowVisualShapeKey(node),
      color: node.color,
      borderStyle: node.borderStyle ?? 'solid',
      ...(node.textAlign ? { textAlign: node.textAlign } : {})
    })
  }, [])

  const handleApplyNodeStyle = useCallback(
    (nodeIds: string[]) => {
      if (!copiedStyle || nodeIds.length === 0) return
      const idSet = new Set(nodeIds)
      commitGraph((draft) => {
        for (const n of draft.nodes) {
          if (!idSet.has(n.id)) continue
          applyFlowVisualShape(n, copiedStyle.visualShape)
          n.color = copiedStyle.color
          if (copiedStyle.borderStyle === 'solid') delete n.borderStyle
          else n.borderStyle = copiedStyle.borderStyle
          if (copiedStyle.textAlign && copiedStyle.textAlign !== 'center') {
            n.textAlign = copiedStyle.textAlign
          } else {
            delete n.textAlign
          }
          delete n.customStyle
        }
      })
    },
    [commitGraph, copiedStyle]
  )

  const handleWrapSelectionInSwimlane = useCallback(() => {
    const ids = selectedNodeIdsRef.current
    if (ids.length < 2) return
    const idSet = new Set(ids)
    const palette: FlowNodeColor[] = ['blue', 'purple', 'green', 'amber', 'rose']
    let createdSgId = ''
    commitGraph((draft) => {
      const list = draft.subgraphs ?? []
      createdSgId = nextFlowSubgraphId(list, draft.nodes)
      const orient: FlowLaneOrientation =
        draft.direction === 'LR' || draft.direction === 'RL' ? 'horizontal' : 'vertical'
      const usedColors = new Set(list.map((s) => s.color))
      const color = palette.find((c) => !usedColors.has(c)) ?? palette[list.length % palette.length]
      const newSg: FlowSubgraph = {
        id: createdSgId,
        title: `泳道 ${list.length + 1}`,
        color,
        laneOrientation: orient
      }
      list.push(newSg)
      draft.subgraphs = list
      for (const n of draft.nodes) {
        if (idSet.has(n.id)) n.subgraphId = createdSgId
      }
      const positions = { ...(draft.positions ?? {}) }
      positions[createdSgId] = computeSubgraphEnclosingBounds(newSg, draft.nodes, positions)
      draft.positions = positions
    })
    if (createdSgId) {
      applySelection([], [], createdSgId)
      requestAnimationFrame(() => triggerInlineEdit('lane', createdSgId))
    }
  }, [applySelection, commitGraph, triggerInlineEdit])

  const handleMatchSelectedSize = useCallback(() => {
    const ids = selectedNodeIdsRef.current
    if (ids.length < 2) return
    const rfNodeMap = new Map(rf.getNodes().map((n) => [n.id, n]))
    commitGraph((draft) => {
      const firstId = ids[0]
      const firstNode = draft.nodes.find((n) => n.id === firstId)
      if (!firstNode) return
      const firstPos = draft.positions?.[firstId]
      const firstRf = rfNodeMap.get(firstId)
      const def = getShapeDefaultDimensions(getFlowVisualShapeKey(firstNode))
      const targetW = Math.round(firstRf?.measured?.width ?? firstPos?.w ?? def.w)
      const targetH = Math.round(firstRf?.measured?.height ?? firstPos?.h ?? def.h)
      const nextPositions = { ...(draft.positions ?? {}) }
      for (const id of ids) {
        const cur = nextPositions[id]
        if (!cur) continue
        nextPositions[id] = { x: cur.x, y: cur.y, w: targetW, h: targetH }
      }
      draft.positions = nextPositions
    })
  }, [commitGraph, rf])

  const handleChainConnectSelected = useCallback(() => {
    const ids = selectedNodeIdsRef.current
    if (ids.length < 2) return
    commitGraph((draft) => {
      const idSet = new Set(ids)
      const isHoriz = draft.direction === 'LR' || draft.direction === 'RL'
      const ordered = draft.nodes
        .filter((n) => idSet.has(n.id))
        .sort((a, b) => {
          const pa = draft.positions?.[a.id] ?? { x: 0, y: 0 }
          const pb = draft.positions?.[b.id] ?? { x: 0, y: 0 }
          if (draft.direction === 'RL') return pb.x - pa.x || pa.y - pb.y
          if (draft.direction === 'BT') return pb.y - pa.y || pa.x - pb.x
          return isHoriz ? pa.x - pb.x || pa.y - pb.y : pa.y - pb.y || pa.x - pb.x
        })
      for (let i = 0; i < ordered.length - 1; i++) {
        const from = ordered[i].id
        const to = ordered[i + 1].id
        const exists = draft.edges.some((e) => e.from === from && e.to === to)
        if (!exists) {
          draft.edges.push({ id: nextFlowEdgeId(draft.edges), from, to, label: '' })
        }
      }
    })
  }, [commitGraph])

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q || !graph) return []
    return graph.nodes.filter(
      (n) => n.label.toLowerCase().includes(q) || n.id.toLowerCase().includes(q)
    )
  }, [graph, searchQuery])

  const focusNodeById = useCallback(
    (nodeId: string) => {
      const current = graphRef.current
      if (!current) return
      const pos = current.positions?.[nodeId]
      const node = current.nodes.find((n) => n.id === nodeId)
      if (!pos || !node) return
      const def = getShapeDefaultDimensions(getFlowVisualShapeKey(node))
      const cx = pos.x + (pos.w ?? def.w) / 2
      const cy = pos.y + (pos.h ?? def.h) / 2
      applySelection([nodeId], [], null)
      const currentZoom = Math.max(0.85, Math.min(1.4, rf.getViewport().zoom))
      void rf.setCenter(cx, cy, { zoom: currentZoom, duration: 220 })
    },
    [applySelection, rf]
  )

  const handleJumpSearch = useCallback(
    (delta: 1 | -1) => {
      if (searchMatches.length === 0) return
      const nextIdx = (searchIndex + delta + searchMatches.length) % searchMatches.length
      setSearchIndex(nextIdx)
      focusNodeById(searchMatches[nextIdx].id)
    },
    [focusNodeById, searchIndex, searchMatches]
  )

  const addNodeAt = useCallback(
    (
      shapeKey: FlowVisualShapeKey,
      position?: FlowNodePosition,
      startEditing = false,
      targetSubgraphId?: string
    ) => {
      const current = graphRef.current
      if (!current) return
      const spec = VISUAL_SHAPE_SPEC_MAP.get(shapeKey) ?? FLOW_VISUAL_SHAPES[0]
      const dim = getShapeDefaultDimensions(shapeKey)
      let createdId = ''
      const anchorId =
        !position && !targetSubgraphId && selectedNodeIdsRef.current.length === 1
          ? selectedNodeIdsRef.current[0]
          : null
      commitGraph((draft) => {
        createdId = nextFlowNodeId(draft.nodes)
        let targetPos: FlowNodePosition
        let assignedSgId = targetSubgraphId
        if (position) {
          targetPos = { x: snapCoord(position.x, snapEnabled), y: snapCoord(position.y, snapEnabled) }
        } else if (targetSubgraphId && draft.positions?.[targetSubgraphId]) {
          const lane = draft.positions[targetSubgraphId]
          const existingMembers = draft.nodes.filter((n) => n.subgraphId === targetSubgraphId).length
          const sg = (draft.subgraphs ?? []).find((s) => s.id === targetSubgraphId)
          const isHoriz = sg?.laneOrientation === 'horizontal'
          targetPos = isHoriz
            ? {
                x: snapCoord(lane.x + 64 + (existingMembers % 4) * 204, snapEnabled),
                y: snapCoord(lane.y + 44 + Math.floor(existingMembers / 4) * 86, snapEnabled)
              }
            : {
                x: snapCoord(lane.x + 32 + (existingMembers % 2) * 188, snapEnabled),
                y: snapCoord(lane.y + 56 + Math.floor(existingMembers / 2) * 88, snapEnabled)
              }
        } else if (anchorId && draft.positions?.[anchorId]) {
          const base = draft.positions[anchorId]
          const anchorNode = draft.nodes.find((n) => n.id === anchorId)
          if (anchorNode?.subgraphId) assignedSgId = anchorNode.subgraphId
          const dx = draft.direction === 'LR' ? 244 : draft.direction === 'RL' ? -244 : 0
          const dy = draft.direction === 'TD' ? 128 : draft.direction === 'BT' ? -128 : 0
          const isHorizFlow = draft.direction === 'LR' || draft.direction === 'RL'
          const collides = (cand: { x: number; y: number }): boolean => {
            const margin = 20
            return draft.nodes.some((n) => {
              const p = draft.positions?.[n.id]
              if (!p) return false
              const nd = getShapeDefaultDimensions(getFlowVisualShapeKey(n))
              const nw = p.w ?? nd.w
              const nh = p.h ?? nd.h
              return (
                cand.x < p.x + nw + margin &&
                cand.x + dim.w + margin > p.x &&
                cand.y < p.y + nh + margin &&
                cand.y + dim.h + margin > p.y
              )
            })
          }
          const perpOffsets = [0, 1, -1, 2, -2, 3, -3, 4, -4]
          let resolvedPos: { x: number; y: number } | null = null
          for (let step = 1; step <= 6 && !resolvedPos; step++) {
            for (const po of perpOffsets) {
              const cand = {
                x: snapCoord(base.x + dx * step + (isHorizFlow ? 0 : po * 224), snapEnabled),
                y: snapCoord(base.y + dy * step + (isHorizFlow ? po * 116 : 0), snapEnabled)
              }
              if (!collides(cand)) {
                resolvedPos = cand
                break
              }
            }
          }
          targetPos = resolvedPos ?? {
            x: snapCoord(base.x + dx, snapEnabled),
            y: snapCoord(base.y + dy, snapEnabled)
          }
        } else {
          const stage = canvasStageRef.current
          if (stage) {
            const rect = stage.getBoundingClientRect()
            const center = rf.screenToFlowPosition({
              x: rect.left + rect.width / 2,
              y: rect.top + rect.height / 2
            })
            const offset = (draft.nodes.length % 5) * 20 - 40
            targetPos = {
              x: snapCoord(center.x - dim.w / 2 + offset, snapEnabled),
              y: snapCoord(center.y - dim.h / 2 + offset, snapEnabled)
            }
          } else {
            const idx = draft.nodes.length
            targetPos = {
              x: snapCoord(96 + (idx % 4) * 224, snapEnabled),
              y: snapCoord(96 + Math.floor(idx / 4) * 116, snapEnabled)
            }
          }
        }
        // If dropped inside an existing swimlane's bounds, auto-assign to that swimlane
        if (!assignedSgId && (draft.subgraphs?.length ?? 0) > 0) {
          const cx = targetPos.x + dim.w / 2
          const cy = targetPos.y + dim.h / 2
          for (const sg of draft.subgraphs ?? []) {
            const lb = draft.positions?.[sg.id]
            if (lb && lb.w && lb.h && cx >= lb.x && cx <= lb.x + lb.w && cy >= lb.y && cy <= lb.y + lb.h) {
              assignedSgId = sg.id
              break
            }
          }
        }
        const nextNode: FlowNode = {
          id: createdId,
          label: spec.defaultLabel,
          shape: spec.shape,
          color: spec.defaultColor,
          ...(spec.shapeVariant ? { shapeVariant: spec.shapeVariant } : {}),
          ...(assignedSgId ? { subgraphId: assignedSgId } : {})
        }
        draft.nodes.push(nextNode)
        if (anchorId) {
          draft.edges.push({
            id: nextFlowEdgeId(draft.edges),
            from: anchorId,
            to: createdId,
            label: ''
          })
        }
        draft.positions = { ...(draft.positions ?? {}), [createdId]: targetPos }
        if (assignedSgId) {
          ensureSwimlaneSafeEnclosing(draft, assignedSgId, snapEnabled)
        }
      })
      if (createdId) {
        applySelection([createdId], [], null)
        if (startEditing) {
          requestAnimationFrame(() => triggerInlineEdit('node', createdId))
        }
      }
    },
    [applySelection, commitGraph, rf, snapEnabled, triggerInlineEdit]
  )

  const addNodeAtRef = useRef(addNodeAt)
  addNodeAtRef.current = addNodeAt

  const handleAutoLayout = useCallback(() => {
    edgeHandlesRef.current.clear()
    const measured = collectMeasuredNodeSizes()
    commitGraph((draft) => {
      const auto = computeAutoFlowLayout(draft, measured)
      const merged: Record<string, FlowNodePosition> = {}
      for (const n of draft.nodes) {
        const prev = draft.positions?.[n.id]
        const next = auto[n.id] ?? { x: 64, y: 64 }
        merged[n.id] = {
          x: next.x,
          y: next.y,
          ...(prev?.w !== undefined ? { w: prev.w } : {}),
          ...(prev?.h !== undefined ? { h: prev.h } : {})
        }
      }
      for (const sg of draft.subgraphs ?? []) {
        merged[sg.id] = auto[sg.id] ?? computeSubgraphEnclosingBounds(sg, draft.nodes, merged)
      }
      draft.positions = merged
    })
    requestAnimationFrame(() => {
      void rf.fitView({ padding: 0.18, duration: 220 })
    })
  }, [collectMeasuredNodeSizes, commitGraph, rf])

  const handleDirectionChange = useCallback(
    (nextDir: FlowDirection) => {
      edgeHandlesRef.current.clear()
      const measured = collectMeasuredNodeSizes()
      commitGraph((draft) => {
        draft.direction = nextDir
        const horizontal = nextDir === 'LR' || nextDir === 'RL'
        for (const sg of draft.subgraphs ?? []) {
          sg.laneOrientation = horizontal ? 'horizontal' : 'vertical'
        }
        const auto = computeAutoFlowLayout(draft, measured)
        const merged: Record<string, FlowNodePosition> = {}
        for (const n of draft.nodes) {
          const prev = draft.positions?.[n.id]
          const next = auto[n.id] ?? { x: 64, y: 64 }
          merged[n.id] = {
            x: next.x,
            y: next.y,
            ...(prev?.w !== undefined ? { w: prev.w } : {}),
            ...(prev?.h !== undefined ? { h: prev.h } : {})
          }
        }
        for (const sg of draft.subgraphs ?? []) {
          merged[sg.id] = auto[sg.id] ?? computeSubgraphEnclosingBounds(sg, draft.nodes, merged)
        }
        draft.positions = merged
      })
      requestAnimationFrame(() => {
        void rf.fitView({ padding: 0.18, duration: 220 })
      })
    },
    [collectMeasuredNodeSizes, commitGraph, rf]
  )

  const handleDeleteSelection = useCallback(() => {
    const nodeIds = selectedNodeIdsRef.current
    const edgeIds = selectedEdgeIdsRef.current
    const laneId = selectedLaneIdRef.current
    if (nodeIds.length === 0 && edgeIds.length === 0) {
      if (laneId) handleDeleteSubgraph(laneId)
      return
    }
    const nodeSet = new Set(nodeIds)
    const edgeSet = new Set(edgeIds)
    commitGraph((draft) => {
      if (nodeSet.size > 0) {
        draft.nodes = draft.nodes.filter((n) => !nodeSet.has(n.id))
        draft.edges = draft.edges.filter((e) => !nodeSet.has(e.from) && !nodeSet.has(e.to))
        if (draft.positions) {
          for (const id of nodeSet) delete draft.positions[id]
        }
      }
      if (edgeSet.size > 0) {
        draft.edges = draft.edges.filter((e) => !edgeSet.has(e.id))
      }
    })
    applySelection([], [], null)
  }, [applySelection, commitGraph, handleDeleteSubgraph])

  const handleCopySelection = useCallback(() => {
    const current = graphRef.current
    const ids = selectedNodeIdsRef.current
    if (!current || ids.length === 0) return
    const idSet = new Set(ids)
    const nodes = current.nodes
      .filter((n) => idSet.has(n.id))
      .map((node) => ({
        node: { ...node },
        pos: { ...(current.positions?.[node.id] ?? { x: 96, y: 96 }) }
      }))
    const edges = current.edges
      .filter((e) => idSet.has(e.from) && idSet.has(e.to))
      .map((e) => ({ ...e }))
    copiedRef.current = { nodes, edges }
    pasteCountRef.current = 0
    setHasClipboard(true)
  }, [])

  const pasteCopiedNodes = useCallback(
    (atPos?: FlowNodePosition) => {
      const clip = copiedRef.current
      if (!clip || clip.nodes.length === 0) return
      pasteCountRef.current += 1
      const step = pasteCountRef.current * 28
      const createdIds: string[] = []
      commitGraph((draft) => {
        const idMap = new Map<string, string>()
        let minX = Infinity
        let minY = Infinity
        for (const item of clip.nodes) {
          minX = Math.min(minX, item.pos.x)
          minY = Math.min(minY, item.pos.y)
        }
        for (const item of clip.nodes) {
          const nid = nextFlowNodeId(draft.nodes)
          idMap.set(item.node.id, nid)
          createdIds.push(nid)
          draft.nodes.push({ ...item.node, id: nid, ...(atPos ? { subgraphId: undefined } : {}) })
          const nextX = atPos ? atPos.x + (item.pos.x - minX) : item.pos.x + step
          const nextY = atPos ? atPos.y + (item.pos.y - minY) : item.pos.y + step
          draft.positions = {
            ...(draft.positions ?? {}),
            [nid]: {
              x: snapCoord(nextX, snapEnabled),
              y: snapCoord(nextY, snapEnabled),
              ...(item.pos.w !== undefined ? { w: item.pos.w } : {}),
              ...(item.pos.h !== undefined ? { h: item.pos.h } : {})
            }
          }
        }
        for (const edge of clip.edges) {
          const from = idMap.get(edge.from)
          const to = idMap.get(edge.to)
          if (!from || !to) continue
          draft.edges.push({ ...edge, id: nextFlowEdgeId(draft.edges), from, to })
        }
        if (createdIds.length > 0) {
          syncSwimlaneContainment(draft, { nodeIds: new Set(createdIds) })
        }
      })
      if (createdIds.length > 0) {
        setSelectedNodeIds(createdIds)
        setSelectedEdgeIds([])
      }
    },
    [commitGraph, snapEnabled]
  )

  const handleDuplicateSelection = useCallback(() => {
    const current = graphRef.current
    const ids = selectedNodeIdsRef.current
    if (!current || ids.length === 0) return
    const idSet = new Set(ids)
    const createdIds: string[] = []
    commitGraph((draft) => {
      const idMap = new Map<string, string>()
      for (const src of current.nodes) {
        if (!idSet.has(src.id)) continue
        const nid = nextFlowNodeId(draft.nodes)
        idMap.set(src.id, nid)
        createdIds.push(nid)
        draft.nodes.push({
          ...src,
          id: nid,
          label: ids.length === 1 ? `${src.label} 副本` : src.label
        })
        const base = draft.positions?.[src.id] ?? { x: 96, y: 96 }
        draft.positions = {
          ...(draft.positions ?? {}),
          [nid]: {
            x: snapCoord(base.x + 32, snapEnabled),
            y: snapCoord(base.y + 44, snapEnabled),
            ...(base.w !== undefined ? { w: base.w } : {}),
            ...(base.h !== undefined ? { h: base.h } : {})
          }
        }
      }
      for (const edge of current.edges) {
        const from = idMap.get(edge.from)
        const to = idMap.get(edge.to)
        if (!from || !to) continue
        draft.edges.push({ ...edge, id: nextFlowEdgeId(draft.edges), from, to })
      }
    })
    if (createdIds.length > 0) {
      setSelectedNodeIds(createdIds)
      setSelectedEdgeIds([])
    }
  }, [commitGraph, snapEnabled])

  const handleAlignSelected = useCallback(
    (mode: 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom' | 'distX' | 'distY') => {
      const ids = selectedNodeIdsRef.current
      if (ids.length < 2) return
      const rfNodeMap = new Map(rf.getNodes().map((n) => [n.id, n]))
      commitGraph((draft) => {
        const items = ids
          .map((id) => {
            const pos = draft.positions?.[id]
            const node = draft.nodes.find((n) => n.id === id)
            if (!pos || !node) return null
            const rfNode = rfNodeMap.get(id)
            const def = getShapeDefaultDimensions(getFlowVisualShapeKey(node))
            const w = rfNode?.measured?.width ?? pos.w ?? def.w
            const h = rfNode?.measured?.height ?? pos.h ?? def.h
            return { id, pos, x: pos.x, y: pos.y, w, h }
          })
          .filter((item): item is NonNullable<typeof item> => item !== null)
        if (items.length < 2) return

        const nextPositions = { ...(draft.positions ?? {}) }
        const withSize = (item: (typeof items)[number], x: number, y: number): FlowNodePosition => ({
          x: Math.round(x),
          y: Math.round(y),
          ...(item.pos.w !== undefined ? { w: item.pos.w } : {}),
          ...(item.pos.h !== undefined ? { h: item.pos.h } : {})
        })
        if (mode === 'left') {
          const minX = Math.min(...items.map((i) => i.x))
          for (const i of items) nextPositions[i.id] = withSize(i, minX, i.y)
        } else if (mode === 'right') {
          const maxR = Math.max(...items.map((i) => i.x + i.w))
          for (const i of items) nextPositions[i.id] = withSize(i, maxR - i.w, i.y)
        } else if (mode === 'centerX') {
          const avgCx = items.reduce((sum, i) => sum + i.x + i.w / 2, 0) / items.length
          for (const i of items) nextPositions[i.id] = withSize(i, avgCx - i.w / 2, i.y)
        } else if (mode === 'top') {
          const minY = Math.min(...items.map((i) => i.y))
          for (const i of items) nextPositions[i.id] = withSize(i, i.x, minY)
        } else if (mode === 'bottom') {
          const maxB = Math.max(...items.map((i) => i.y + i.h))
          for (const i of items) nextPositions[i.id] = withSize(i, i.x, maxB - i.h)
        } else if (mode === 'centerY') {
          const avgCy = items.reduce((sum, i) => sum + i.y + i.h / 2, 0) / items.length
          for (const i of items) nextPositions[i.id] = withSize(i, i.x, avgCy - i.h / 2)
        } else if (mode === 'distX' && items.length >= 3) {
          const sorted = [...items].sort((a, b) => a.x - b.x)
          const first = sorted[0]
          const last = sorted[sorted.length - 1]
          const span = last.x + last.w - first.x
          const totalW = sorted.reduce((sum, i) => sum + i.w, 0)
          const gap = Math.max(24, (span - totalW) / (sorted.length - 1))
          let cursor = first.x
          for (const i of sorted) {
            nextPositions[i.id] = withSize(i, cursor, i.y)
            cursor += i.w + gap
          }
        } else if (mode === 'distY' && items.length >= 3) {
          const sorted = [...items].sort((a, b) => a.y - b.y)
          const first = sorted[0]
          const last = sorted[sorted.length - 1]
          const span = last.y + last.h - first.y
          const totalH = sorted.reduce((sum, i) => sum + i.h, 0)
          const gap = Math.max(20, (span - totalH) / (sorted.length - 1))
          let cursor = first.y
          for (const i of sorted) {
            nextPositions[i.id] = withSize(i, i.x, cursor)
            cursor += i.h + gap
          }
        }
        draft.positions = nextPositions
      })
    },
    [commitGraph, rf]
  )

  const handleBatchColor = useCallback(
    (color: FlowNodeColor) => {
      const idSet = new Set(selectedNodeIdsRef.current)
      if (idSet.size === 0) return
      commitGraph((draft) => {
        for (const n of draft.nodes) {
          if (idSet.has(n.id)) {
            n.color = color
            delete n.customStyle
          }
        }
      })
    },
    [commitGraph]
  )

  const handleBatchGroup = useCallback(
    (groupId: string) => {
      const idSet = new Set(selectedNodeIdsRef.current)
      if (idSet.size === 0) return
      commitGraph((draft) => {
        for (const n of draft.nodes) {
          if (idSet.has(n.id)) {
            if (groupId) n.subgraphId = groupId
            else delete n.subgraphId
          }
        }
      })
    },
    [commitGraph]
  )

  const handleSelectAll = useCallback(() => {
    const current = graphRef.current
    if (!current) return
    applySelection(
      current.nodes.map((n) => n.id),
      []
    )
  }, [applySelection])

  const openContextMenuAt = useCallback(
    (event: MouseEvent | React.MouseEvent, kind: 'pane' | 'node' | 'edge' | 'lane', targetId?: string) => {
      event.preventDefault()
      const stage = canvasStageRef.current
      if (!stage) return
      const rect = stage.getBoundingClientRect()
      const menuW = 216
      const menuH = kind === 'pane' ? 356 : kind === 'node' ? 320 : kind === 'lane' ? 248 : 216
      const relX = event.clientX - rect.left
      const relY = event.clientY - rect.top
      const x = Math.max(8, Math.min(relX, rect.width - menuW - 8))
      const y = Math.max(8, Math.min(relY, rect.height - menuH - 8))
      const flowPos = rf.screenToFlowPosition({ x: event.clientX, y: event.clientY })
      setContextMenu({ x, y, flowPos, kind, targetId })
    },
    [rf]
  )

  // Support macOS Cmd + Wheel zoom smoothly toward cursor while normal two-finger swipe/scroll always pans.
  useEffect(() => {
    const stage = canvasStageRef.current
    if (!stage) return
    const onWheelCapture = (e: WheelEvent) => {
      if (!e.metaKey || e.ctrlKey) return
      e.preventDefault()
      e.stopPropagation()
      const rect = stage.getBoundingClientRect()
      const vp = rf.getViewport()
      const scaleFactor = Math.pow(2, -e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0025))
      const nextZoom = Math.max(0.2, Math.min(2.5, vp.zoom * scaleFactor))
      if (Math.abs(nextZoom - vp.zoom) < 0.0001) return
      const px = e.clientX - rect.left
      const py = e.clientY - rect.top
      const ratio = nextZoom / vp.zoom
      const nextX = px - (px - vp.x) * ratio
      const nextY = py - (py - vp.y) * ratio
      void rf.setViewport({ x: nextX, y: nextY, zoom: nextZoom })
      updateZoomLabelDirect(Math.round(nextZoom * 100))
    }
    stage.addEventListener('wheel', onWheelCapture, { capture: true, passive: false })
    return () => stage.removeEventListener('wheel', onWheelCapture, { capture: true })
  }, [rf, updateZoomLabelDirect])

  // Keyboard shortcuts scoped to canvas container
  useEffect(() => {
    const el = canvasWrapRef.current
    if (!el) return
    const isEditableTarget = (target: EventTarget | null) => {
      const node = target as HTMLElement | null
      return Boolean(
        node &&
          (node.tagName === 'INPUT' ||
            node.tagName === 'TEXTAREA' ||
            node.tagName === 'SELECT' ||
            node.isContentEditable)
      )
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      if (isEditableTarget(e.target)) return
      const mod = e.metaKey || e.ctrlKey
      const key = e.key.toLowerCase()

      if (e.key === 'Shift') {
        setShiftHeld(true)
      }
      if (e.code === 'Space' && !mod && !e.altKey) {
        e.preventDefault()
        setSpacePanning(true)
        return
      }
      if (e.key === 'Escape') {
        if (playingFlow) {
          e.preventDefault()
          e.stopPropagation()
          setPlayingFlow(false)
        } else if (contextMenu) {
          e.preventDefault()
          e.stopPropagation()
          setContextMenu(null)
        } else if (
          selectedNodeIdsRef.current.length > 0 ||
          selectedEdgeIdsRef.current.length > 0 ||
          selectedLaneIdRef.current !== null
        ) {
          e.preventDefault()
          e.stopPropagation()
          applySelection([], [], null)
        }
        return
      }
      if (mod && !e.altKey && key === 'z') {
        e.preventDefault()
        if (e.shiftKey) handleRedo()
        else handleUndo()
        return
      }
      if (mod && !e.altKey && key === 'y') {
        e.preventDefault()
        handleRedo()
        return
      }
      if (mod && !e.altKey && key === 'c') {
        if (selectedNodeIdsRef.current.length > 0) {
          e.preventDefault()
          handleCopySelection()
        }
        return
      }
      if (mod && !e.altKey && key === 'v') {
        if (copiedRef.current) {
          e.preventDefault()
          pasteCopiedNodes()
        }
        return
      }
      if (mod && !e.altKey && key === 'd') {
        if (selectedNodeIdsRef.current.length > 0) {
          e.preventDefault()
          handleDuplicateSelection()
        } else if (selectedLaneIdRef.current) {
          e.preventDefault()
          handleDuplicateSwimlane(selectedLaneIdRef.current)
        }
        return
      }
      if (mod && !e.altKey && key === 'f') {
        e.preventDefault()
        setSearchOpen(true)
        requestAnimationFrame(() => {
          searchInputRef.current?.focus()
          searchInputRef.current?.select()
        })
        return
      }
      if (mod && !e.altKey && key === 'a') {
        e.preventDefault()
        handleSelectAll()
        return
      }
      if (mod && !e.altKey && key === '0') {
        e.preventDefault()
        void rf.fitView({ padding: 0.2, duration: 200 })
        return
      }
      if (mod && !e.altKey && (e.key === '=' || e.key === '+')) {
        e.preventDefault()
        void rf.zoomIn({ duration: 150 })
        return
      }
      if (mod && !e.altKey && e.key === '-') {
        e.preventDefault()
        void rf.zoomOut({ duration: 150 })
        return
      }
      if (!mod && !e.altKey && key === 'v') {
        setInteractionMode('select')
        return
      }
      if (!mod && !e.altKey && key === 'h') {
        setInteractionMode('pan')
        return
      }
      if (e.key === 'Tab' && !mod && selectedNodeIdsRef.current.length === 1) {
        e.preventDefault()
        handleQuickAddNext(selectedNodeIdsRef.current[0], true)
        return
      }
      if (e.key === 'Enter' && !mod && selectedNodeIdsRef.current.length === 1) {
        e.preventDefault()
        triggerInlineEdit('node', selectedNodeIdsRef.current[0])
        return
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (
          selectedNodeIdsRef.current.length > 0 ||
          selectedEdgeIdsRef.current.length > 0 ||
          selectedLaneIdRef.current !== null
        ) {
          e.preventDefault()
          handleDeleteSelection()
        }
        return
      }
      if (
        !mod &&
        (selectedNodeIdsRef.current.length > 0 || selectedLaneIdRef.current !== null) &&
        (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight')
      ) {
        e.preventDefault()
        const step = e.shiftKey ? 16 : 4
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
        if (selectedNodeIdsRef.current.length > 0) {
          const idSet = new Set(selectedNodeIdsRef.current)
          commitGraph(
            (draft) => {
              const nextPositions = { ...(draft.positions ?? {}) }
              for (const id of idSet) {
                const cur = nextPositions[id] ?? { x: 64, y: 64 }
                nextPositions[id] = { ...cur, x: cur.x + dx, y: cur.y + dy }
              }
              draft.positions = nextPositions
            },
            { textBurst: true, debounceEmit: true }
          )
        } else if (selectedLaneIdRef.current) {
          const sgId = selectedLaneIdRef.current
          commitGraph(
            (draft) => {
              const sg = (draft.subgraphs ?? []).find((s) => s.id === sgId)
              if (!sg || sg.locked) return
              const nextPositions = { ...(draft.positions ?? {}) }
              const curLane =
                nextPositions[sgId] ?? computeSubgraphEnclosingBounds(sg, draft.nodes, nextPositions)
              nextPositions[sgId] = { ...curLane, x: curLane.x + dx, y: curLane.y + dy }
              for (const n of draft.nodes) {
                if (n.subgraphId !== sgId) continue
                const np = nextPositions[n.id]
                if (np) nextPositions[n.id] = { ...np, x: np.x + dx, y: np.y + dy }
              }
              draft.positions = nextPositions
            },
            { textBurst: true, debounceEmit: true }
          )
        }
      }
    }
    const onWindowKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setShiftHeld(true)
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePanning(false)
      if (e.key === 'Shift') setShiftHeld(false)
    }
    const onBlur = () => {
      setSpacePanning(false)
      setShiftHeld(false)
    }
    el.addEventListener('keydown', onKeyDown)
    window.addEventListener('keydown', onWindowKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      el.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keydown', onWindowKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [
    applySelection,
    commitGraph,
    contextMenu,
    handleCopySelection,
    handleDeleteSelection,
    handleDuplicateSelection,
    handleDuplicateSwimlane,
    handleQuickAddNext,
    handleRedo,
    handleSelectAll,
    handleUndo,
    pasteCopiedNodes,
    playingFlow,
    rf,
    triggerInlineEdit
  ])

  const handleApplyTemplate = (presetGraph: FlowGraph) => {
    edgeHandlesRef.current.clear()
    const cloned = cloneFlowGraph(presetGraph)
    cloned.positions = computeAutoFlowLayout(cloned)
    commitGraph((draft) => {
      draft.direction = cloned.direction
      draft.nodes = cloned.nodes
      draft.edges = cloned.edges
      draft.subgraphs = cloned.subgraphs
      draft.preservedHeader = undefined
      draft.preservedFooter = undefined
      draft.positions = cloned.positions
    })
    setSelectedNodeIds([])
    setSelectedEdgeIds([])
    setTplOpen(false)
    requestAnimationFrame(() => {
      void rf.fitView({ padding: 0.2, duration: 220 })
    })
  }

  const handleAiGenerate = async () => {
    const clean = aiPrompt.trim()
    if (!clean || aiBusy) return
    setAiBusy(true)
    setAiError('')
    try {
      const res = await generateAiFlowchartFromText(clean, 'flowchart-canvas')
      if (!res.ok) {
        setAiError(res.error)
        return
      }
      edgeHandlesRef.current.clear()
      const next = cloneFlowGraph(res.graph)
      next.positions = computeAutoFlowLayout(next)
      commitGraph((draft) => {
        draft.direction = next.direction
        draft.nodes = next.nodes
        draft.edges = next.edges
        draft.subgraphs = next.subgraphs
        draft.preservedHeader = next.preservedHeader
        draft.preservedFooter = next.preservedFooter
        draft.positions = next.positions
      })
      setAiPrompt('')
      setAiOpen(false)
      setSelectedNodeIds([])
      setSelectedEdgeIds([])
      requestAnimationFrame(() => {
        void rf.fitView({ padding: 0.2, duration: 220 })
      })
    } finally {
      setAiBusy(false)
    }
  }

  const copiedSourceTimerRef = useRef<number | null>(null)
  useEffect(() => {
    return () => {
      if (copiedSourceTimerRef.current !== null) {
        window.clearTimeout(copiedSourceTimerRef.current)
        copiedSourceTimerRef.current = null
      }
    }
  }, [])

  const handleCopyMermaid = useCallback(() => {
    const current = graphRef.current
    if (!current) return
    flushEmit(current)
    const text = serializeFlowchartToMermaid(current)
    void copyTextToClipboard(text).then((ok) => {
      if (!ok) return
      setCopiedSource(true)
      if (copiedSourceTimerRef.current !== null) {
        window.clearTimeout(copiedSourceTimerRef.current)
      }
      copiedSourceTimerRef.current = window.setTimeout(() => {
        copiedSourceTimerRef.current = null
        setCopiedSource(false)
      }, 1600)
    })
  }, [flushEmit])

  const handlePaletteDragStart = (e: React.DragEvent, shapeKey: FlowVisualShapeKey) => {
    e.dataTransfer.setData('application/x-mv-flow-shape', shapeKey)
    e.dataTransfer.effectAllowed = 'copy'
  }

  const handleLaneDragStart = (e: React.DragEvent) => {
    e.dataTransfer.setData('application/x-mv-flow-lane', '1')
    e.dataTransfer.effectAllowed = 'copy'
  }

  const handleCanvasDragOver = (e: React.DragEvent) => {
    if (
      e.dataTransfer.types.includes('application/x-mv-flow-shape') ||
      e.dataTransfer.types.includes('application/x-mv-flow-lane')
    ) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
    }
  }

  const handleCanvasDrop = (e: React.DragEvent) => {
    if (e.dataTransfer.getData('application/x-mv-flow-lane')) {
      e.preventDefault()
      const pos = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY })
      const isHoriz = graphRef.current?.direction === 'LR' || graphRef.current?.direction === 'RL'
      addSwimlaneAt({ x: pos.x - (isHoriz ? 280 : 150), y: pos.y - (isHoriz ? 92 : 180) })
      return
    }
    const shapeKey = e.dataTransfer.getData('application/x-mv-flow-shape') as FlowVisualShapeKey
    if (!shapeKey || !VISUAL_SHAPE_SPEC_MAP.has(shapeKey)) return
    e.preventDefault()
    const dim = getShapeDefaultDimensions(shapeKey)
    const pos = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY })
    addNodeAt(shapeKey, { x: pos.x - dim.w / 2, y: pos.y - dim.h / 2 }, false)
  }

  const handlePaneClick = useCallback(
    (event: React.MouseEvent) => {
      setContextMenu(null)
      canvasWrapRef.current?.focus({ preventScroll: true })
      const now = performance.now()
      const prev = lastPaneClickRef.current
      if (
        prev &&
        now - prev.at <= 320 &&
        Math.hypot(event.clientX - prev.x, event.clientY - prev.y) <= 12
      ) {
        lastPaneClickRef.current = null
        const dim = getShapeDefaultDimensions('process')
        const pos = rf.screenToFlowPosition({ x: event.clientX, y: event.clientY })
        addNodeAt('process', { x: pos.x - dim.w / 2, y: pos.y - dim.h / 2 }, true)
      } else {
        lastPaneClickRef.current = { at: now, x: event.clientX, y: event.clientY }
      }
    },
    [addNodeAt, rf]
  )

  const subgraphCountMap = useMemo(() => {
    const counts = new Map<string, number>()
    if (!graph) return counts
    for (const n of graph.nodes) {
      if (n.subgraphId) counts.set(n.subgraphId, (counts.get(n.subgraphId) ?? 0) + 1)
    }
    return counts
  }, [graph])

  if (!graph) {
    return (
      <div className="flex-1 min-h-0 flex items-center justify-center bg-canvas p-6">
        <EmptyState
          icon={<Code2 className="w-6 h-6" strokeWidth={1.75} />}
          title="当前图表不是流程图语法"
          description="时序图、甘特图、ER 图、思维导图等请使用 Mermaid 源码编辑，或一键创建工作流模板。"
          actions={
            <>
              {onSwitchToSource && (
                <Button size="sm" variant="primary" onClick={onSwitchToSource}>
                  切换至 Mermaid 源码
                </Button>
              )}
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  const preset = cloneFlowGraph(NON_IT_FLOW_PRESETS[0].graph)
                  preset.positions = computeAutoFlowLayout(preset)
                  const serialized = serializeFlowchartToMermaid(preset)
                  lastEmittedCodeRef.current = serialized
                  setGraph(preset)
                  onChange(serialized)
                }}
              >
                新建工作流模板
              </Button>
            </>
          }
        />
      </div>
    )
  }

  const selectedNode: FlowNode | null =
    selectedNodeIds.length === 1 ? graph.nodes.find((n) => n.id === selectedNodeIds[0]) ?? null : null
  const selectedNodePos = selectedNode ? graph.positions?.[selectedNode.id] : undefined
  const selectedNodeShapeKey: FlowVisualShapeKey | null = selectedNode
    ? getFlowVisualShapeKey(selectedNode)
    : null
  const selectedEdge: FlowEdge | null =
    selectedEdgeIds.length === 1 ? graph.edges.find((e) => e.id === selectedEdgeIds[0]) ?? null : null
  const selectedLane: FlowSubgraph | null =
    !selectedNode && !selectedEdge && selectedLaneId
      ? (graph.subgraphs ?? []).find((s) => s.id === selectedLaneId) ?? null
      : null
  const multiSelected = selectedNodeIds.length >= 2
  const subgraphs = graph.subgraphs ?? []
  const effectivePanMode = spacePanning || interactionMode === 'pan'

  const contextNode =
    contextMenu?.kind === 'node' && contextMenu.targetId
      ? graph.nodes.find((n) => n.id === contextMenu.targetId) ?? null
      : null
  const contextEdge =
    contextMenu?.kind === 'edge' && contextMenu.targetId
      ? graph.edges.find((e) => e.id === contextMenu.targetId) ?? null
      : null
  const contextLane =
    contextMenu?.kind === 'lane' && contextMenu.targetId
      ? subgraphs.find((s) => s.id === contextMenu.targetId) ?? null
      : null

  return (
    <CanvasActionsContext.Provider value={actionsRef}>
      <div
        ref={canvasWrapRef}
        tabIndex={-1}
        onMouseDown={() => {
          if (contextMenu) setContextMenu(null)
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) {
            flushEmit()
          }
        }}
        className={`mv-wf-canvas-root flex-1 min-h-0 flex flex-col overflow-hidden bg-window outline-none ${
          effectivePanMode ? 'is-pan-mode' : ''
        } ${spacePanning ? 'is-space-panning' : ''} ${
          interactionMode === 'select' || shiftHeld ? 'is-marquee-mode' : ''
        }`}
      >
        {/* Studio Toolbar */}
        <div className="shrink-0 min-h-[42px] px-3 py-1.5 border-b border-separator bg-sidebar flex flex-wrap items-center gap-1.5">
          <SegmentedControl<InteractionMode>
            size="sm"
            label="画布操作模式"
            value={effectivePanMode ? 'pan' : 'select'}
            onChange={setInteractionMode}
            options={[
              { value: 'pan', label: '抓手', icon: <Hand className="w-3 h-3" strokeWidth={1.75} /> },
              { value: 'select', label: '框选', icon: <MousePointer2 className="w-3 h-3" strokeWidth={1.75} /> }
            ]}
          />

          <SegmentedControl<FlowDirection>
            size="sm"
            label="流程方向"
            value={graph.direction}
            onChange={handleDirectionChange}
            options={[
              { value: 'LR', label: '向右', icon: <ArrowRight className="w-3 h-3" strokeWidth={2} /> },
              { value: 'TD', label: '向下', icon: <ArrowDown className="w-3 h-3" strokeWidth={2} /> },
              { value: 'RL', label: '向左', icon: <ArrowLeft className="w-3 h-3" strokeWidth={2} /> },
              { value: 'BT', label: '向上', icon: <ArrowUp className="w-3 h-3" strokeWidth={2} /> }
            ]}
          />

          <span className="h-4 w-px bg-separator mx-0.5" aria-hidden="true" />

          <IconButton
            size="xs"
            label={`撤销 (${MOD_LABEL}Z)`}
            disabled={!historyMeta.canUndo}
            onClick={handleUndo}
          >
            <Undo2 className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          <IconButton
            size="xs"
            label={`重做 (${MOD_LABEL}Shift+Z)`}
            disabled={!historyMeta.canRedo}
            onClick={handleRedo}
          >
            <Redo2 className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>

          <Button size="xs" variant="plain" title="自动整理全部节点位置" onClick={handleAutoLayout}>
            <LayoutGrid className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>一键整理</span>
          </Button>

          <IconButton
            size="xs"
            label={snapEnabled ? '关闭网格吸附' : '开启网格吸附'}
            active={snapEnabled}
            onClick={() => setSnapEnabled((v) => !v)}
          >
            <Magnet className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>

          <SegmentedControl<EdgeCurveMode>
            size="sm"
            label="连线形态"
            value={edgeCurve}
            onChange={(nextMode) => {
              setEdgeCurve(nextMode)
              commitGraph((draft) => {
                if (nextMode === 'smoothstep') delete draft.curveMode
                else draft.curveMode = nextMode
              })
            }}
            options={[
              { value: 'smoothstep', label: '折线' },
              { value: 'bezier', label: '曲线' },
              { value: 'straight', label: '直线' }
            ]}
          />

          <Button
            size="xs"
            variant={flowAnimEnabled ? 'secondary' : 'plain'}
            title={flowAnimEnabled ? '点击暂停连线流转动效' : '点击开启连线流转动效'}
            onClick={() => setFlowAnimEnabled((v) => !v)}
          >
            <Activity
              className={`w-3.5 h-3.5 ${flowAnimEnabled ? 'text-accent' : ''}`}
              strokeWidth={1.75}
            />
            <span>流转动效</span>
          </Button>

          <Button
            size="xs"
            variant={playingFlow ? 'primary' : 'plain'}
            title="按流程拓扑顺序逐步演示节点流转（按 Esc 停止）"
            onClick={() => {
              if (!playingFlow && !flowAnimEnabled) setFlowAnimEnabled(true)
              setPlayingFlow((v) => !v)
            }}
          >
            {playingFlow ? (
              <Square className="w-3 h-3" strokeWidth={2} />
            ) : (
              <Play className="w-3 h-3" strokeWidth={2} />
            )}
            <span>{playingFlow ? '停止演示' : '演示'}</span>
          </Button>

          <IconButton
            size="xs"
            label={`适应画布视图 (${MOD_LABEL}0)`}
            onClick={() => void rf.fitView({ padding: 0.2, duration: 200 })}
          >
            <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>

          <Button
            size="xs"
            variant="plain"
            title="点击重置缩放至 100%"
            onClick={() => {
              void rf.zoomTo(1, { duration: 160 })
              setZoomPct(100)
              updateZoomLabelDirect(100)
            }}
            className="font-mono tabular-nums px-1.5"
          >
            <span ref={zoomLabelRef}>{zoomPct}%</span>
          </Button>

          <IconButton
            size="xs"
            label={`搜索定位节点 (${MOD_LABEL}F)`}
            active={searchOpen}
            onClick={() => {
              setSearchOpen((prev) => {
                const next = !prev
                if (next) {
                  requestAnimationFrame(() => {
                    searchInputRef.current?.focus()
                    searchInputRef.current?.select()
                  })
                }
                return next
              })
            }}
          >
            <Search className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>

          <IconButton
            size="xs"
            label={showMinimap ? '隐藏缩略小地图' : '显示缩略小地图'}
            active={showMinimap}
            onClick={() => setShowMinimap((v) => !v)}
          >
            <MapIcon className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>

          <span className="h-4 w-px bg-separator mx-0.5" aria-hidden="true" />

          <Button ref={tplBtnRef} size="xs" variant="secondary" onClick={() => setTplOpen((v) => !v)}>
            <Wand2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>模板</span>
            <ChevronDown className="w-3 h-3 opacity-60" strokeWidth={2} />
          </Button>
          <Popover
            open={tplOpen}
            anchorEl={tplBtnRef.current}
            onClose={() => setTplOpen(false)}
            align="left"
            widthClass="w-60"
            label="选择工作流模板"
          >
            <div className="p-1.5 space-y-0.5">
              {NON_IT_FLOW_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  role="menuitem"
                  onClick={() => handleApplyTemplate(preset.graph)}
                  className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-subtle transition-colors"
                >
                  <div className="text-footnote font-medium text-primary">{preset.label}</div>
                  <div className="text-caption text-tertiary truncate">{preset.description}</div>
                </button>
              ))}
            </div>
          </Popover>

          <Button
            ref={aiBtnRef}
            size="xs"
            variant="secondary"
            onClick={() => {
              setAiError('')
              setAiOpen((v) => !v)
            }}
          >
            <Sparkles className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
            <span>AI 生成</span>
          </Button>
          <Popover
            open={aiOpen}
            anchorEl={aiBtnRef.current}
            onClose={() => {
              if (!aiBusy) setAiOpen(false)
            }}
            align="left"
            widthClass="w-80"
            label="一句话 AI 生成工作流"
          >
            <div className="p-3 space-y-2.5">
              <div className="text-footnote font-medium text-primary">用一句话描述你的工作流</div>
              <textarea
                rows={3}
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                placeholder="例如：用户下单后校验库存，充足则扣减并发货，不足则通知补货并退款"
                className="w-full rounded-lg border border-separator-strong bg-sidebar px-2.5 py-2 text-footnote text-primary outline-none focus:border-accent select-text"
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault()
                    void handleAiGenerate()
                  }
                }}
              />
              {aiError && <div className="text-caption text-danger">{aiError}</div>}
              <div className="flex items-center justify-between gap-2">
                <span className="text-caption text-tertiary">{MOD_LABEL}↵ 生成</span>
                <Button
                  size="xs"
                  variant="primary"
                  disabled={aiBusy || !aiPrompt.trim()}
                  onClick={() => void handleAiGenerate()}
                >
                  {aiBusy ? '生成中…' : '生成画布'}
                </Button>
              </div>
            </div>
          </Popover>

          <div className="ml-auto flex items-center gap-1.5">
            <span className="text-caption text-tertiary tabular-nums hidden xl:inline">
              {graph.nodes.length} 节点 · {graph.edges.length} 连线
            </span>
            <IconButton
              size="xs"
              label={copiedSource ? '已复制 Mermaid 源码' : '复制 Mermaid 源码（可发给 AI 继续优化）'}
              onClick={handleCopyMermaid}
            >
              {copiedSource ? (
                <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
              ) : (
                <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
              )}
            </IconButton>
            {onSwitchToSource && (
              <Button
                size="xs"
                variant="plain"
                onClick={() => {
                  flushEmit()
                  onSwitchToSource()
                }}
              >
                <Code2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>源码</span>
              </Button>
            )}
            {toolbarExtra}
          </div>
        </div>

        {/* Main 3-Zone Studio Body */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Left Node Shape Palette */}
          <aside className="w-[172px] shrink-0 border-r border-separator bg-sidebar/80 p-2.5 flex flex-col gap-3 overflow-y-auto mv-thin-scroll select-none">
            <div>
              <div className="px-1.5 mb-1.5 text-micro font-semibold text-tertiary tracking-wide">
                拖拽或点击添加
              </div>
              <div className="space-y-1">
                {PRIMARY_SHAPES.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    data-composite-row="true"
                    data-palette-color={item.defaultColor}
                    draggable
                    onDragStart={(e) => handlePaletteDragStart(e, item.key)}
                    onClick={() => addNodeAt(item.key, undefined, false)}
                    className="mv-wf-palette-item w-full flex items-center gap-2 px-2.5 py-2 rounded-lg border border-hairline bg-elevated hover:border-accent/60 hover:bg-subtle text-footnote text-primary transition-colors cursor-grab active:cursor-grabbing"
                  >
                    <span className="mv-wf-palette-icon">
                      <FlowShapeIcon shapeKey={item.key} />
                    </span>
                    <span className="truncate">{item.label}</span>
                  </button>
                ))}
              </div>

              {/* Expandable Extra Shapes (5 additional native Mermaid geometries) */}
              <button
                type="button"
                data-composite-row="true"
                onClick={() => setShowMoreShapes((v) => !v)}
                className="mt-2 w-full flex items-center justify-between px-1.5 py-1 rounded-md text-micro font-semibold text-tertiary hover:text-primary hover:bg-subtle/70 transition-colors cursor-pointer"
              >
                <span>更多形状 ({EXTRA_SHAPES.length})</span>
                {showMoreShapes ? (
                  <ChevronDown className="w-3 h-3" strokeWidth={2} />
                ) : (
                  <ChevronRight className="w-3 h-3" strokeWidth={2} />
                )}
              </button>
              {showMoreShapes && (
                <div className="mt-1 space-y-1">
                  {EXTRA_SHAPES.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      data-composite-row="true"
                      data-palette-color={item.defaultColor}
                      draggable
                      onDragStart={(e) => handlePaletteDragStart(e, item.key)}
                      onClick={() => addNodeAt(item.key, undefined, false)}
                      className="mv-wf-palette-item w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-hairline bg-elevated hover:border-accent/60 hover:bg-subtle text-caption text-primary transition-colors cursor-grab active:cursor-grabbing"
                    >
                      <span className="mv-wf-palette-icon">
                        <FlowShapeIcon shapeKey={item.key} />
                      </span>
                      <span className="truncate">{item.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-2 border-t border-hairline">
              <div className="px-1.5 mb-1.5 flex items-center justify-between">
                <span className="text-micro font-semibold text-tertiary tracking-wide">泳道 / 分组</span>
                <IconButton size="xs" label="新增泳道容器" onClick={() => setAddingGroup((v) => !v)}>
                  <FolderPlus className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              </div>
              <button
                type="button"
                data-composite-row="true"
                data-palette-color="blue"
                draggable
                onDragStart={handleLaneDragStart}
                onClick={() => addSwimlaneAt()}
                className="mv-wf-palette-item mb-1.5 w-full flex items-center gap-2 px-2.5 py-2 rounded-lg border border-dashed border-separator-strong bg-elevated hover:border-accent/70 hover:bg-subtle text-footnote text-primary transition-colors cursor-grab active:cursor-grabbing"
              >
                <span className="mv-wf-palette-icon">
                  <FlowSwimlaneIcon />
                </span>
                <span className="truncate">泳道容器</span>
              </button>
              {addingGroup && (
                <div className="mb-2 space-y-1.5">
                  <input
                    autoFocus
                    value={newGroupName}
                    onChange={(e) => setNewGroupName(e.target.value)}
                    placeholder="泳道名称，回车创建…"
                    className="w-full rounded-md border border-separator-strong bg-window px-2 py-1 text-caption text-primary outline-none focus:border-accent select-text"
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return
                      if (e.key === 'Enter' && newGroupName.trim()) {
                        addSwimlaneAt(undefined, { title: newGroupName.trim() })
                        setNewGroupName('')
                        setAddingGroup(false)
                      } else if (e.key === 'Escape') {
                        e.preventDefault()
                        e.stopPropagation()
                        setAddingGroup(false)
                      }
                    }}
                  />
                </div>
              )}
              {subgraphs.length === 0 ? (
                <div className="px-1.5 text-caption text-tertiary leading-relaxed">
                  拖拽或点击添加泳道框，节点拖入即自动归组
                </div>
              ) : (
                <div className="space-y-1">
                  {subgraphs.map((sg) => {
                    const count = subgraphCountMap.get(sg.id) ?? 0
                    const isSelectedLane = selectedLaneId === sg.id
                    return (
                      <div
                        key={sg.id}
                        className={`flex items-center justify-between gap-1 px-2 py-1 rounded-md text-caption transition-colors ${
                          isSelectedLane
                            ? 'bg-accent-soft text-accent font-medium'
                            : 'bg-subtle/70 hover:bg-subtle text-secondary'
                        }`}
                      >
                        <button
                          type="button"
                          data-composite-row="true"
                          title="点击选中并定位该泳道容器（双击标题可改名）"
                          onClick={() => {
                            applySelection([], [], sg.id)
                            const lb = graph.positions?.[sg.id]
                            if (lb && lb.w && lb.h && canvasStageRef.current) {
                              const rect = canvasStageRef.current.getBoundingClientRect()
                              const vp = rf.getViewport()
                              const sx = (lb.x + lb.w / 2) * vp.zoom + vp.x
                              const sy = (lb.y + lb.h / 2) * vp.zoom + vp.y
                              if (sx < 40 || sx > rect.width - 40 || sy < 40 || sy > rect.height - 40) {
                                void rf.setCenter(lb.x + lb.w / 2, lb.y + lb.h / 2, {
                                  zoom: vp.zoom,
                                  duration: 200
                                })
                              }
                            }
                          }}
                          className="flex-1 min-w-0 flex items-center justify-between gap-1 text-left cursor-pointer"
                        >
                          <span className="truncate flex items-center gap-1 min-w-0">
                            {sg.locked && (
                              <Lock className="w-2.5 h-2.5 shrink-0 opacity-70" strokeWidth={2} />
                            )}
                            <span className="truncate">{sg.title || sg.id}</span>
                          </span>
                          <span className="text-micro text-tertiary tabular-nums shrink-0">{count}</span>
                        </button>
                        <IconButton
                          size="xs"
                          label={sg.locked ? '解锁泳道位置' : '锁定泳道位置防误拖'}
                          active={Boolean(sg.locked)}
                          onClick={() => handleToggleSwimlaneLock(sg.id)}
                        >
                          {sg.locked ? (
                            <Lock className="w-3 h-3 text-accent" strokeWidth={1.75} />
                          ) : (
                            <Unlock className="w-3 h-3" strokeWidth={1.75} />
                          )}
                        </IconButton>
                        <IconButton
                          size="xs"
                          label="删除泳道（保留内部节点）"
                          danger
                          onClick={() => handleDeleteSubgraph(sg.id)}
                        >
                          <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                        </IconButton>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            <div className="pt-2 border-t border-hairline">
              <div className="px-1.5 mb-1.5 text-micro font-semibold text-tertiary tracking-wide">
                常用组合组件
              </div>
              <div className="space-y-1">
                <button
                  type="button"
                  data-composite-row="true"
                  onClick={() => handleInsertComboBlock('branch')}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-hairline bg-elevated hover:border-accent/60 hover:bg-subtle text-caption text-primary transition-colors cursor-pointer"
                >
                  <GitFork className="w-3.5 h-3.5 text-warning shrink-0" strokeWidth={1.75} />
                  <span className="truncate">判断分叉组</span>
                </button>
                <button
                  type="button"
                  data-composite-row="true"
                  onClick={() => handleInsertComboBlock('approval')}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-hairline bg-elevated hover:border-accent/60 hover:bg-subtle text-caption text-primary transition-colors cursor-pointer"
                >
                  <GitBranch className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
                  <span className="truncate">审批流三步</span>
                </button>
                <button
                  type="button"
                  data-composite-row="true"
                  onClick={() => handleInsertComboBlock('dual-lane')}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-hairline bg-elevated hover:border-accent/60 hover:bg-subtle text-caption text-primary transition-colors cursor-pointer"
                >
                  <Layers className="w-3.5 h-3.5 text-success shrink-0" strokeWidth={1.75} />
                  <span className="truncate">并排双泳道</span>
                </button>
              </div>
            </div>

            <div className="mt-auto pt-2 border-t border-hairline px-1 text-micro text-tertiary leading-snug space-y-1">
              <div>• 滚轮平移 · {MOD_LABEL}滚轮缩放</div>
              <div>• 拖泳道空白/标题移动 · 双击加步骤</div>
              <div>• Shift+拖框选 · 空格+拖平移</div>
            </div>
          </aside>

          {/* Center Infinite Interactive Canvas */}
          <div
            ref={canvasStageRef}
            className="flex-1 min-w-0 min-h-0 relative"
            onDragOver={handleCanvasDragOver}
            onDrop={handleCanvasDrop}
          >
            <div ref={alignGuideVRef} className="mv-wf-align-guide-v" aria-hidden="true" />
            <div ref={alignGuideHRef} className="mv-wf-align-guide-h" aria-hidden="true" />
            {/* Multi-Selection Floating Alignment & Batch Action Bar */}
            {multiSelected && (
              <div
                data-custom-bg-solid="true"
                className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 px-2 py-1 rounded-xl border border-separator-strong bg-elevated shadow-popover"
              >
                <span className="text-caption font-medium text-primary px-1.5 tabular-nums whitespace-nowrap">
                  已选 {selectedNodeIds.length} 项
                </span>
                <span className="h-4 w-px bg-separator" aria-hidden="true" />
                <IconButton size="xs" label="左对齐" onClick={() => handleAlignSelected('left')}>
                  <AlignStartVertical className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
                <IconButton size="xs" label="水平居中对齐" onClick={() => handleAlignSelected('centerX')}>
                  <AlignCenterVertical className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
                <IconButton size="xs" label="右对齐" onClick={() => handleAlignSelected('right')}>
                  <AlignEndVertical className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
                <IconButton size="xs" label="顶对齐" onClick={() => handleAlignSelected('top')}>
                  <AlignStartHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
                <IconButton size="xs" label="垂直居中对齐" onClick={() => handleAlignSelected('centerY')}>
                  <AlignCenterHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
                <IconButton size="xs" label="底对齐" onClick={() => handleAlignSelected('bottom')}>
                  <AlignEndHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
                {selectedNodeIds.length >= 3 && (
                  <>
                    <span className="h-4 w-px bg-separator" aria-hidden="true" />
                    <IconButton size="xs" label="水平等距分布" onClick={() => handleAlignSelected('distX')}>
                      <AlignHorizontalSpaceAround className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </IconButton>
                    <IconButton size="xs" label="垂直等距分布" onClick={() => handleAlignSelected('distY')}>
                      <AlignVerticalSpaceAround className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </IconButton>
                  </>
                )}
                <span className="h-4 w-px bg-separator" aria-hidden="true" />
                <DropdownSelect
                  size="sm"
                  ariaLabel="批量切换形状"
                  value=""
                  onChange={(val) => {
                    if (val) handleChangeNodesShape(selectedNodeIdsRef.current, val as FlowVisualShapeKey)
                  }}
                  options={[
                    { value: '', label: '批量改形状' },
                    ...FLOW_VISUAL_SHAPES.map((s) => ({ value: s.key, label: s.label }))
                  ]}
                />
                <div className="flex items-center gap-1 px-1">
                  {FLOW_NODE_COLOR_META.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      data-composite-row="true"
                      title={`批量设为${c.label}`}
                      onClick={() => handleBatchColor(c.value)}
                      className="w-4 h-4 rounded-full hover:scale-110 transition-transform cursor-pointer"
                      style={{ backgroundColor: c.dot }}
                    />
                  ))}
                </div>
                {subgraphs.length > 0 && (
                  <DropdownSelect
                    size="sm"
                    ariaLabel="批量归入分组"
                    value=""
                    onChange={handleBatchGroup}
                    options={[
                      { value: '', label: '归入分组' },
                      ...subgraphs.map((sg) => ({ value: sg.id, label: sg.title || sg.id }))
                    ]}
                  />
                )}
                <span className="h-4 w-px bg-separator" aria-hidden="true" />
                <IconButton size="xs" label="统一为相同尺寸（以首个选中节点为准）" onClick={handleMatchSelectedSize}>
                  <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
                <IconButton size="xs" label="按顺序一键串联选中节点" onClick={handleChainConnectSelected}>
                  <Link2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
                <IconButton size="xs" label="将选中节点框入新泳道" onClick={handleWrapSelectionInSwimlane}>
                  <FolderPlus className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                </IconButton>
                {copiedStyle && (
                  <IconButton
                    size="xs"
                    label="批量应用已复制的节点样式"
                    onClick={() => handleApplyNodeStyle(selectedNodeIdsRef.current)}
                  >
                    <Paintbrush className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                  </IconButton>
                )}
                <IconButton size="xs" label={`复制选中项 (${MOD_LABEL}D)`} onClick={handleDuplicateSelection}>
                  <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
                <IconButton size="xs" danger label="删除选中项 (Del)" onClick={handleDeleteSelection}>
                  <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              </div>
            )}

            {/* Selected Swimlane Floating Quick Action Bar */}
            {selectedLane && !multiSelected && (() => {
              const laneIdx = subgraphs.findIndex((s) => s.id === selectedLane.id)
              const isHoriz = selectedLane.laneOrientation === 'horizontal'
              return (
                <div
                  data-custom-bg-solid="true"
                  className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 px-2 py-1 rounded-xl border border-separator-strong bg-elevated shadow-popover"
                >
                  <span className="text-caption font-medium text-primary px-1.5 max-w-[110px] truncate">
                    {selectedLane.title || selectedLane.id}
                  </span>
                  <span className="h-4 w-px bg-separator" aria-hidden="true" />
                  <IconButton
                    size="xs"
                    label={isHoriz ? '在上方新增相邻泳道' : '在左侧新增相邻泳道'}
                    onClick={() => handleAddAdjacentSwimlane(selectedLane.id, 'before')}
                  >
                    {isHoriz ? (
                      <ArrowUp className="w-3.5 h-3.5" strokeWidth={1.75} />
                    ) : (
                      <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
                    )}
                  </IconButton>
                  <IconButton
                    size="xs"
                    label={isHoriz ? '在下方新增相邻泳道' : '在右侧新增相邻泳道'}
                    onClick={() => handleAddAdjacentSwimlane(selectedLane.id, 'after')}
                  >
                    {isHoriz ? (
                      <ArrowDown className="w-3.5 h-3.5" strokeWidth={1.75} />
                    ) : (
                      <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                    )}
                  </IconButton>
                  {subgraphs.length >= 2 && (
                    <>
                      <span className="h-4 w-px bg-separator" aria-hidden="true" />
                      <IconButton
                        size="xs"
                        label={isHoriz ? '上移泳道顺序' : '左移泳道顺序'}
                        disabled={laneIdx <= 0}
                        onClick={() => handleMoveSwimlaneOrder(selectedLane.id, -1)}
                      >
                        {isHoriz ? (
                          <ChevronUp className="w-3.5 h-3.5" strokeWidth={2} />
                        ) : (
                          <ChevronLeft className="w-3.5 h-3.5" strokeWidth={2} />
                        )}
                      </IconButton>
                      <IconButton
                        size="xs"
                        label={isHoriz ? '下移泳道顺序' : '右移泳道顺序'}
                        disabled={laneIdx < 0 || laneIdx >= subgraphs.length - 1}
                        onClick={() => handleMoveSwimlaneOrder(selectedLane.id, 1)}
                      >
                        {isHoriz ? (
                          <ChevronDown className="w-3.5 h-3.5" strokeWidth={2} />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5" strokeWidth={2} />
                        )}
                      </IconButton>
                    </>
                  )}
                  <span className="h-4 w-px bg-separator" aria-hidden="true" />
                  {(() => {
                    const secCount = (selectedLane.dividers?.length ?? 0) + 1
                    return (
                      <div className="flex items-center gap-0.5 px-0.5">
                        <IconButton
                          size="xs"
                          label="减少一条泳道分割线"
                          disabled={secCount <= 1}
                          onClick={() => handleSetSwimlaneSectionCount(selectedLane.id, secCount - 1)}
                        >
                          <Minus className="w-3 h-3" strokeWidth={2} />
                        </IconButton>
                        <button
                          type="button"
                          data-composite-row="true"
                          title={secCount <= 1 ? '点击切割为 2 份' : `当前已切割为 ${secCount} 份，点击再加一份`}
                          onClick={() =>
                            handleSetSwimlaneSectionCount(
                              selectedLane.id,
                              secCount >= 6 ? 1 : secCount + 1
                            )
                          }
                          className="h-6 px-1.5 rounded-md text-micro font-medium text-secondary hover:text-primary hover:bg-subtle flex items-center gap-1 cursor-pointer tabular-nums whitespace-nowrap"
                        >
                          <Columns3 className="w-3 h-3 text-accent" strokeWidth={1.75} />
                          <span>{secCount > 1 ? `${secCount}份` : '分割'}</span>
                        </button>
                        <IconButton
                          size="xs"
                          label="增加一条泳道分割线（最多 8 份）"
                          disabled={secCount >= 8}
                          onClick={() => handleSetSwimlaneSectionCount(selectedLane.id, secCount + 1)}
                        >
                          <Plus className="w-3 h-3" strokeWidth={2} />
                        </IconButton>
                      </div>
                    )
                  })()}
                  <span className="h-4 w-px bg-separator" aria-hidden="true" />
                  <IconButton
                    size="xs"
                    label="整理泳道内节点（自动避开标题栏）"
                    onClick={() => handleTidySwimlaneMembers(selectedLane.id)}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                  <IconButton
                    size="xs"
                    label="自动贴合内部节点尺寸"
                    onClick={() => handleFitSwimlaneToMembers(selectedLane.id)}
                  >
                    <Shrink className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                  <IconButton
                    size="xs"
                    label="复制整条泳道（含内部节点与连线）"
                    onClick={() => handleDuplicateSwimlane(selectedLane.id)}
                  >
                    <CopyPlus className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                  <IconButton
                    size="xs"
                    active={Boolean(selectedLane.locked)}
                    label={selectedLane.locked ? '解锁泳道位置' : '锁定泳道位置（防误拖）'}
                    onClick={() => handleToggleSwimlaneLock(selectedLane.id)}
                  >
                    {selectedLane.locked ? (
                      <Lock className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                    ) : (
                      <Unlock className="w-3.5 h-3.5" strokeWidth={1.75} />
                    )}
                  </IconButton>
                  <span className="h-4 w-px bg-separator" aria-hidden="true" />
                  <IconButton
                    size="xs"
                    danger
                    label="删除泳道（保留内部节点）"
                    onClick={() => handleDeleteSubgraph(selectedLane.id, false)}
                  >
                    <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                </div>
              )
            })()}

            {/* Selected Single-Edge Floating Quick Action Pill */}
            {selectedEdge && !selectedNode && !selectedLane && !multiSelected && (() => {
              const curStyle = getFlowEdgeStyle(selectedEdge)
              const curArrow = selectedEdge.arrow ?? 'arrow'
              return (
                <div
                  data-custom-bg-solid="true"
                  className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 px-2 py-1 rounded-xl border border-separator-strong bg-elevated shadow-popover"
                >
                  <IconButton
                    size="xs"
                    label="编辑连线文字"
                    onClick={() => triggerInlineEdit('edge', selectedEdge.id)}
                  >
                    <Pencil className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                  <IconButton
                    size="xs"
                    label="在线上插入步骤节点"
                    onClick={() => handleInsertNodeOnEdge(selectedEdge.id)}
                  >
                    <PlusCircle className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                  </IconButton>
                  <IconButton
                    size="xs"
                    label="反转连线方向"
                    onClick={() => {
                      edgeHandlesRef.current.delete(selectedEdge.id)
                      commitGraph((draft) => {
                        const target = draft.edges.find((ed) => ed.id === selectedEdge.id)
                        if (!target) return
                        const tmp = target.from
                        target.from = target.to
                        target.to = tmp
                      })
                    }}
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                  <span className="h-4 w-px bg-separator" aria-hidden="true" />
                  {(['solid', 'dashed', 'thick'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      data-composite-row="true"
                      onClick={() =>
                        commitGraph((draft) => {
                          const target = draft.edges.find((ed) => ed.id === selectedEdge.id)
                          if (!target) return
                          target.style = st
                          target.dashed = st === 'dashed'
                        })
                      }
                      className={`h-6 px-1.5 rounded-md text-micro font-medium cursor-pointer transition-colors ${
                        curStyle === st
                          ? 'bg-accent-soft text-accent'
                          : 'text-secondary hover:text-primary hover:bg-subtle'
                      }`}
                    >
                      {st === 'solid' ? '实线' : st === 'dashed' ? '虚线' : '粗线'}
                    </button>
                  ))}
                  <span className="h-4 w-px bg-separator" aria-hidden="true" />
                  <button
                    type="button"
                    data-composite-row="true"
                    title="切换单向 / 双向箭头"
                    onClick={() =>
                      commitGraph((draft) => {
                        const target = draft.edges.find((ed) => ed.id === selectedEdge.id)
                        if (!target) return
                        target.arrow = curArrow === 'bi' ? 'arrow' : 'bi'
                      })
                    }
                    className={`h-6 px-1.5 rounded-md text-micro font-medium cursor-pointer transition-colors ${
                      curArrow === 'bi'
                        ? 'bg-accent-soft text-accent'
                        : 'text-secondary hover:text-primary hover:bg-subtle'
                    }`}
                  >
                    双向
                  </button>
                  <span className="h-4 w-px bg-separator" aria-hidden="true" />
                  <IconButton size="xs" danger label="删除连线 (Del)" onClick={handleDeleteSelection}>
                    <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                </div>
              )
            })()}

            {/* Compact Node Search Floating Pill (Cmd/Ctrl+F) */}
            {searchOpen && (
              <div
                onMouseDown={(e) => e.stopPropagation()}
                data-custom-bg-solid="true"
                className="absolute top-3 right-3 z-20 flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-separator-strong bg-elevated shadow-popover"
              >
                <Search className="w-3.5 h-3.5 text-tertiary shrink-0" strokeWidth={1.75} />
                <input
                  ref={searchInputRef}
                  value={searchQuery}
                  onChange={(e) => {
                    const nextQ = e.target.value
                    setSearchQuery(nextQ)
                    setSearchIndex(0)
                    const clean = nextQ.trim().toLowerCase()
                    if (clean && graph) {
                      const first = graph.nodes.find(
                        (n) => n.label.toLowerCase().includes(clean) || n.id.toLowerCase().includes(clean)
                      )
                      if (first) focusNodeById(first.id)
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                    if (e.key === 'Escape') {
                      e.preventDefault()
                      e.stopPropagation()
                      setSearchOpen(false)
                    } else if (e.key === 'Enter') {
                      e.preventDefault()
                      handleJumpSearch(e.shiftKey ? -1 : 1)
                    }
                  }}
                  placeholder="搜索节点文字或 ID…"
                  className="w-40 bg-transparent text-caption text-primary outline-none select-text"
                />
                {searchQuery.trim() && (
                  <span className="text-micro text-tertiary tabular-nums whitespace-nowrap">
                    {searchMatches.length > 0 ? `${(searchIndex % searchMatches.length) + 1}/${searchMatches.length}` : '0'}
                  </span>
                )}
                <IconButton
                  size="xs"
                  label="上一个匹配"
                  disabled={searchMatches.length === 0}
                  onClick={() => handleJumpSearch(-1)}
                >
                  <ChevronUp className="w-3 h-3" strokeWidth={2} />
                </IconButton>
                <IconButton
                  size="xs"
                  label="下一个匹配"
                  disabled={searchMatches.length === 0}
                  onClick={() => handleJumpSearch(1)}
                >
                  <ChevronDown className="w-3 h-3" strokeWidth={2} />
                </IconButton>
                <IconButton size="xs" label="关闭搜索" onClick={() => setSearchOpen(false)}>
                  <X className="w-3 h-3" strokeWidth={2} />
                </IconButton>
              </div>
            )}

            <ReactFlow
              nodes={rfNodes}
              edges={rfEdges}
              nodeTypes={NODE_TYPES}
              edgeTypes={EDGE_TYPES}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={handleConnect}
              onReconnect={handleReconnect}
              onNodeDragStart={handleNodeDragStart}
              onNodeDrag={handleNodeDrag}
              onNodeDragStop={handleNodeDragStop}
              onSelectionChange={handleSelectionChange}
              onPaneClick={handlePaneClick}
              onNodeClick={() => {
                setContextMenu(null)
                canvasWrapRef.current?.focus({ preventScroll: true })
              }}
              onEdgeClick={() => {
                setContextMenu(null)
                canvasWrapRef.current?.focus({ preventScroll: true })
              }}
              onPaneContextMenu={(e) => openContextMenuAt(e, 'pane')}
              onNodeContextMenu={(e, node) => {
                if (isLaneRfId(node.id)) {
                  const sgId = fromLaneRfId(node.id)
                  applySelection([], [], sgId)
                  openContextMenuAt(e, 'lane', sgId)
                  return
                }
                if (!selectedNodeIdsRef.current.includes(node.id)) {
                  applySelection([node.id], [], null)
                }
                openContextMenuAt(e, 'node', node.id)
              }}
              onEdgeContextMenu={(e, edge) => {
                applySelection([], [edge.id], null)
                openContextMenuAt(e, 'edge', edge.id)
              }}
              onMoveStart={() => setCanvasInteracting(true)}
              onMoveEnd={(_e, vp) => {
                setCanvasInteracting(false)
                const nextPct = Math.round(vp.zoom * 100)
                updateZoomLabelDirect(nextPct)
                setZoomPct((prev) => (prev === nextPct ? prev : nextPct))
              }}
              connectionMode={ConnectionMode.Loose}
              panOnScroll
              zoomOnScroll={false}
              zoomOnPinch
              panOnDrag={effectivePanMode ? true : [1]}
              selectionOnDrag={!effectivePanMode}
              selectionKeyCode="Shift"
              selectionMode={SelectionMode.Partial}
              zoomOnDoubleClick={false}
              snapToGrid={snapEnabled}
              snapGrid={SNAP_GRID}
              onlyRenderVisibleElements={graph.nodes.length >= 120}
              fitView
              fitViewOptions={{ padding: 0.2 }}
              minZoom={0.2}
              maxZoom={2.5}
              deleteKeyCode={null}
              proOptions={{ hideAttribution: true }}
            >
              <Background variant={BackgroundVariant.Dots} gap={16} size={1.1} />
              <Controls showInteractive={false} position="bottom-left" />
              {showMinimap && (
                <MiniMap
                  position="bottom-right"
                  pannable
                  zoomable
                  nodeStrokeWidth={2}
                  style={{ width: 150, height: 100 }}
                />
              )}
            </ReactFlow>

            {/* Right-Click Context Menu */}
            {contextMenu && (
              <div
                role="menu"
                style={{ left: contextMenu.x, top: contextMenu.y }}
                onMouseDown={(e) => e.stopPropagation()}
                data-custom-bg-solid="true"
                className="absolute z-30 w-[212px] rounded-xl border border-separator-strong bg-elevated shadow-popover p-1.5 flex flex-col gap-0.5 select-none"
              >
                {contextMenu.kind === 'node' && contextNode && (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextMenu(null)
                        triggerInlineEdit('node', contextNode.id)
                      }}
                      className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center justify-between gap-2 text-left cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <Pencil className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                        <span>编辑文字</span>
                      </span>
                      <span className="text-micro text-tertiary">Enter</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextMenu(null)
                        handleQuickAddNext(contextNode.id, true)
                      }}
                      className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center justify-between gap-2 text-left cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <Plus className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                        <span>添加下游步骤</span>
                      </span>
                      <span className="text-micro text-tertiary">Tab</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => handleInsertNodeBefore(contextNode.id)}
                      className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
                    >
                      <PlusCircle className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                      <span>在前方插入步骤</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextMenu(null)
                        handleAddYesNoBranch(contextNode.id)
                      }}
                      className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
                    >
                      <GitFork className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                      <span>添加「是 / 否」双分支</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextMenu(null)
                        handleCopyNodeStyle(contextNode)
                      }}
                      className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
                    >
                      <Paintbrush className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                      <span>复制节点样式（格式刷）</span>
                    </button>
                    {copiedStyle && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          const ids =
                            selectedNodeIdsRef.current.length > 0
                              ? selectedNodeIdsRef.current
                              : [contextNode.id]
                          setContextMenu(null)
                          handleApplyNodeStyle(ids)
                        }}
                        className="h-7 px-2 rounded-md text-caption text-accent hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
                      >
                        <Paintbrush className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                        <span>应用已复制样式</span>
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextMenu(null)
                        handleDuplicateSelection()
                      }}
                      className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center justify-between gap-2 text-left cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <Copy className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                        <span>复制节点</span>
                      </span>
                      <span className="text-micro text-tertiary">{MOD_LABEL}D</span>
                    </button>
                    <div className="my-1 border-t border-hairline" />
                    <div className="px-1.5 pt-0.5 text-micro text-tertiary">切换形状</div>
                    <div className="px-1 py-1 grid grid-cols-6 gap-1">
                      {QUICK_MENU_SHAPES.map((sk) => {
                        const active = getFlowVisualShapeKey(contextNode) === sk
                        const label = VISUAL_SHAPE_SPEC_MAP.get(sk)?.label ?? sk
                        return (
                          <button
                            key={sk}
                            type="button"
                            data-composite-row="true"
                            title={label}
                            onClick={() => {
                              const ids =
                                selectedNodeIdsRef.current.length > 0
                                  ? selectedNodeIdsRef.current
                                  : [contextNode.id]
                              setContextMenu(null)
                              handleChangeNodesShape(ids, sk)
                            }}
                            className={`h-7 rounded-md flex items-center justify-center border transition-colors cursor-pointer ${
                              active
                                ? 'border-accent bg-accent-soft text-accent'
                                : 'border-transparent hover:bg-subtle text-secondary hover:text-primary'
                            }`}
                          >
                            <FlowShapeIcon shapeKey={sk} className="w-4 h-3" />
                          </button>
                        )
                      })}
                    </div>
                    <div className="px-2 py-1 flex items-center justify-between">
                      {FLOW_NODE_COLOR_META.map((c) => (
                        <button
                          key={c.value}
                          type="button"
                          data-composite-row="true"
                          title={c.label}
                          onClick={() => {
                            setContextMenu(null)
                            handleBatchColor(c.value)
                          }}
                          className={`w-4 h-4 rounded-full transition-transform cursor-pointer ${
                            contextNode.color === c.value ? 'ring-2 ring-accent scale-110' : 'hover:scale-110'
                          }`}
                          style={{ backgroundColor: c.dot }}
                        />
                      ))}
                    </div>
                    <div className="my-1 border-t border-hairline" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const nid = contextNode.id
                        setContextMenu(null)
                        commitGraph((draft) => {
                          draft.edges = draft.edges.filter((e) => e.from !== nid && e.to !== nid)
                        })
                      }}
                      className="h-7 px-2 rounded-md text-caption text-secondary hover:text-primary hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
                    >
                      <Unlink className="w-3.5 h-3.5" strokeWidth={1.75} />
                      <span>断开全部连线</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextMenu(null)
                        handleDeleteSelection()
                      }}
                      className="h-7 px-2 rounded-md text-caption text-danger hover:bg-danger-soft flex items-center justify-between gap-2 text-left cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>删除节点</span>
                      </span>
                      <span className="text-micro opacity-75">Del</span>
                    </button>
                  </>
                )}

                {contextMenu.kind === 'edge' && contextEdge && (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextMenu(null)
                        triggerInlineEdit('edge', contextEdge.id)
                      }}
                      className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                      <span>编辑连线文字</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextMenu(null)
                        handleInsertNodeOnEdge(contextEdge.id)
                      }}
                      className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
                    >
                      <PlusCircle className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                      <span>在线上插入步骤节点</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const eid = contextEdge.id
                        setContextMenu(null)
                        commitGraph((draft) => {
                          const target = draft.edges.find((ed) => ed.id === eid)
                          if (!target) return
                          const nextStyle: FlowEdgeStyle =
                            getFlowEdgeStyle(target) === 'solid' ? 'dashed' : 'solid'
                          target.style = nextStyle
                          target.dashed = nextStyle === 'dashed'
                        })
                      }}
                      className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                      <span>切换为{getFlowEdgeStyle(contextEdge) === 'dashed' ? '实线' : '虚线'}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const eid = contextEdge.id
                        setContextMenu(null)
                        edgeHandlesRef.current.delete(eid)
                        commitGraph((draft) => {
                          const target = draft.edges.find((ed) => ed.id === eid)
                          if (!target) return
                          const tmp = target.from
                          target.from = target.to
                          target.to = tmp
                        })
                      }}
                      className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                      <span>反转连线方向</span>
                    </button>
                    <div className="my-1 border-t border-hairline" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextMenu(null)
                        handleDeleteSelection()
                      }}
                      className="h-7 px-2 rounded-md text-caption text-danger hover:bg-danger-soft flex items-center justify-between gap-2 text-left cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>删除连线</span>
                      </span>
                      <span className="text-micro opacity-75">Del</span>
                    </button>
                  </>
                )}

                {contextMenu.kind === 'lane' && contextLane && (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextMenu(null)
                        triggerInlineEdit('lane', contextLane.id)
                      }}
                      className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                      <span>重命名泳道</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const sgId = contextLane.id
                        setContextMenu(null)
                        addNodeAt('process', undefined, true, sgId)
                      }}
                      className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                      <span>在泳道内添加步骤</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const sgId = contextLane.id
                        setContextMenu(null)
                        handleAddAdjacentSwimlane(sgId, 'after')
                      }}
                      className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
                    >
                      <FolderPlus className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                      <span>
                        在{contextLane.laneOrientation === 'horizontal' ? '下方' : '右侧'}新增相邻泳道
                      </span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const sgId = contextLane.id
                        const pos = contextMenu.flowPos
                        setContextMenu(null)
                        handleInsertSwimlaneDividerAt(sgId, pos)
                      }}
                      className="h-7 px-2 rounded-md text-caption text-accent font-medium hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
                    >
                      <Columns3 className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                      <span>在此处插入分割线</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const sgId = contextLane.id
                        const curCount = (contextLane.dividers?.length ?? 0) + 1
                        setContextMenu(null)
                        handleSetSwimlaneSectionCount(sgId, Math.min(8, curCount + 1))
                      }}
                      className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
                    >
                      <Columns3 className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                      <span>
                        {(contextLane.dividers?.length ?? 0) === 0
                          ? '均分切割为 2 份'
                          : `均分切割为 ${Math.min(8, (contextLane.dividers?.length ?? 0) + 2)} 份`}
                      </span>
                    </button>
                    {(contextLane.dividers?.length ?? 0) > 0 && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          const sgId = contextLane.id
                          setContextMenu(null)
                          handleSetSwimlaneSectionCount(sgId, 1)
                        }}
                        className="h-7 px-2 rounded-md text-caption text-secondary hover:text-primary hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>清除泳道分割线</span>
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const sgId = contextLane.id
                        setContextMenu(null)
                        handleTidySwimlaneMembers(sgId)
                      }}
                      className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
                    >
                      <LayoutGrid className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                      <span>整理泳道内节点</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const sgId = contextLane.id
                        setContextMenu(null)
                        handleFitSwimlaneToMembers(sgId)
                      }}
                      className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
                    >
                      <Shrink className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                      <span>自动贴合节点尺寸</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const sgId = contextLane.id
                        setContextMenu(null)
                        handleDuplicateSwimlane(sgId)
                      }}
                      className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
                    >
                      <CopyPlus className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                      <span>复制整条泳道</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const sgId = contextLane.id
                        setContextMenu(null)
                        handleToggleSwimlaneLock(sgId)
                      }}
                      className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
                    >
                      {contextLane.locked ? (
                        <Unlock className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                      ) : (
                        <Lock className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                      )}
                      <span>{contextLane.locked ? '解锁泳道位置' : '锁定泳道位置'}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const sgId = contextLane.id
                        const nextOrient: FlowLaneOrientation =
                          contextLane.laneOrientation === 'horizontal' ? 'vertical' : 'horizontal'
                        setContextMenu(null)
                        handleChangeSwimlaneOrientation(sgId, nextOrient)
                      }}
                      className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
                    >
                      <Layers className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                      <span>
                        切换为{contextLane.laneOrientation === 'horizontal' ? '纵向泳道' : '横向泳道'}
                      </span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const memberIds = graph.nodes
                          .filter((n) => n.subgraphId === contextLane.id)
                          .map((n) => n.id)
                        setContextMenu(null)
                        applySelection(memberIds, [], null)
                      }}
                      className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
                    >
                      <MousePointer2 className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                      <span>选中泳道内节点</span>
                    </button>
                    <div className="px-2 py-1 flex items-center justify-between">
                      {FLOW_NODE_COLOR_META.map((c) => (
                        <button
                          key={c.value}
                          type="button"
                          data-composite-row="true"
                          title={c.label}
                          onClick={() => {
                            const sgId = contextLane.id
                            setContextMenu(null)
                            commitGraph((draft) => {
                              const target = (draft.subgraphs ?? []).find((s) => s.id === sgId)
                              if (target) target.color = c.value
                            })
                          }}
                          className={`w-4 h-4 rounded-full transition-transform cursor-pointer ${
                            (contextLane.color ?? 'default') === c.value
                              ? 'ring-2 ring-accent scale-110'
                              : 'hover:scale-110'
                          }`}
                          style={{ backgroundColor: c.dot }}
                        />
                      ))}
                    </div>
                    <div className="my-1 border-t border-hairline" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const sgId = contextLane.id
                        setContextMenu(null)
                        handleDeleteSubgraph(sgId, false)
                      }}
                      className="h-7 px-2 rounded-md text-caption text-danger hover:bg-danger-soft flex items-center gap-2 text-left cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      <span>删除泳道（保留节点）</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const sgId = contextLane.id
                        setContextMenu(null)
                        handleDeleteSubgraph(sgId, true)
                      }}
                      className="h-7 px-2 rounded-md text-caption text-danger hover:bg-danger-soft flex items-center gap-2 text-left cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      <span>删除泳道及内部节点</span>
                    </button>
                  </>
                )}

                {contextMenu.kind === 'pane' && (
                  <>
                    <div className="px-2 py-0.5 text-micro font-medium text-tertiary">在此处新建</div>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const pos = contextMenu.flowPos
                        const isHoriz = graph.direction === 'LR' || graph.direction === 'RL'
                        setContextMenu(null)
                        addSwimlaneAt({ x: pos.x - (isHoriz ? 280 : 150), y: pos.y - (isHoriz ? 92 : 180) })
                      }}
                      className="h-7 px-2 rounded-md text-caption text-accent font-medium hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
                    >
                      <FlowSwimlaneIcon className="w-4 h-3" />
                      <span>新建泳道容器</span>
                    </button>
                    {PRIMARY_SHAPES.map((sh) => (
                      <button
                        key={sh.key}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          const pos = contextMenu.flowPos
                          const dim = getShapeDefaultDimensions(sh.key)
                          setContextMenu(null)
                          addNodeAt(sh.key, { x: pos.x - dim.w / 2, y: pos.y - dim.h / 2 }, true)
                        }}
                        className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
                      >
                        <span className="text-secondary">
                          <FlowShapeIcon shapeKey={sh.key} className="w-4 h-3" />
                        </span>
                        <span>{sh.label}</span>
                      </button>
                    ))}
                    <div className="my-1 border-t border-hairline" />
                    {hasClipboard && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          const pos = contextMenu.flowPos
                          setContextMenu(null)
                          pasteCopiedNodes(pos)
                        }}
                        className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center justify-between gap-2 text-left cursor-pointer"
                      >
                        <span className="flex items-center gap-2">
                          <ClipboardPaste className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                          <span>粘贴节点</span>
                        </span>
                        <span className="text-micro text-tertiary">{MOD_LABEL}V</span>
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextMenu(null)
                        handleAutoLayout()
                      }}
                      className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
                    >
                      <LayoutGrid className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                      <span>一键整理布局</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextMenu(null)
                        void rf.fitView({ padding: 0.2, duration: 200 })
                      }}
                      className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center justify-between gap-2 text-left cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <Maximize2 className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                        <span>适应画布视图</span>
                      </span>
                      <span className="text-micro text-tertiary">{MOD_LABEL}0</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Right Contextual Inspector */}
          {(selectedNode || selectedEdge || selectedLane) && !multiSelected && (
            <aside className="w-[244px] shrink-0 border-l border-separator bg-sidebar/90 p-3 flex flex-col gap-3.5 overflow-y-auto mv-thin-scroll">
              {selectedLane && (
                <>
                  <div className="flex items-center justify-between">
                    <span className="text-footnote font-semibold text-primary flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                      泳道 / 容器属性
                    </span>
                    <span className="text-caption text-tertiary font-mono">{selectedLane.id}</span>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-caption font-medium text-secondary">泳道标题</label>
                    <input
                      value={selectedLane.title}
                      onChange={(e) =>
                        commitGraph(
                          (draft) => {
                            const target = (draft.subgraphs ?? []).find((s) => s.id === selectedLane.id)
                            if (target) target.title = e.target.value
                          },
                          { textBurst: true, debounceEmit: true }
                        )
                      }
                      onBlur={() => flushEmit()}
                      className="w-full rounded-lg border border-separator-strong bg-window px-2.5 py-1.5 text-footnote text-primary outline-none focus:border-accent select-text"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-caption font-medium text-secondary">泳道方向</div>
                    <SegmentedControl<FlowLaneOrientation>
                      size="sm"
                      label="泳道方向"
                      value={selectedLane.laneOrientation ?? 'vertical'}
                      onChange={(nextOrient) =>
                        handleChangeSwimlaneOrientation(selectedLane.id, nextOrient)
                      }
                      options={[
                        { value: 'horizontal', label: '横向泳道' },
                        { value: 'vertical', label: '纵向泳道' }
                      ]}
                    />
                  </div>

                  {selectedLane.laneOrientation !== 'horizontal' && (
                    <div className="space-y-1.5">
                      <div className="text-caption font-medium text-secondary">标题对齐</div>
                      <SegmentedControl<FlowTextAlign>
                        size="sm"
                        label="泳道标题对齐"
                        value={selectedLane.textAlign ?? 'center'}
                        onChange={(nextAlign) =>
                          commitGraph((draft) => {
                            const target = (draft.subgraphs ?? []).find((s) => s.id === selectedLane.id)
                            if (!target) return
                            if (nextAlign === 'center') delete target.textAlign
                            else target.textAlign = nextAlign
                          })
                        }
                        options={[
                          { value: 'left', label: '左', icon: <AlignLeft className="w-3 h-3" strokeWidth={1.75} /> },
                          { value: 'center', label: '居中', icon: <AlignCenter className="w-3 h-3" strokeWidth={1.75} /> },
                          { value: 'right', label: '右', icon: <AlignRight className="w-3 h-3" strokeWidth={1.75} /> }
                        ]}
                      />
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <div className="text-caption font-medium text-secondary">边框样式</div>
                    <SegmentedControl<FlowNodeBorderStyle>
                      size="sm"
                      label="泳道边框样式"
                      value={selectedLane.borderStyle ?? 'solid'}
                      onChange={(nextBorder) =>
                        commitGraph((draft) => {
                          const target = (draft.subgraphs ?? []).find((s) => s.id === selectedLane.id)
                          if (!target) return
                          if (nextBorder === 'solid') delete target.borderStyle
                          else target.borderStyle = nextBorder
                        })
                      }
                      options={[
                        { value: 'solid', label: '实线' },
                        { value: 'dashed', label: '虚线' },
                        { value: 'thick', label: '加粗' }
                      ]}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-caption font-medium text-secondary">泳道主题色</div>
                    <div className="flex flex-wrap gap-2">
                      {FLOW_NODE_COLOR_META.map((c) => (
                        <button
                          key={c.value}
                          type="button"
                          data-composite-row="true"
                          title={c.label}
                          onClick={() =>
                            commitGraph((draft) => {
                              const target = (draft.subgraphs ?? []).find((s) => s.id === selectedLane.id)
                              if (target) target.color = c.value
                            })
                          }
                          className={`w-6 h-6 rounded-full flex items-center justify-center transition-transform cursor-pointer ${
                            (selectedLane.color ?? 'default') === c.value
                              ? 'ring-2 ring-accent ring-offset-2 ring-offset-sidebar scale-110'
                              : 'hover:scale-105'
                          }`}
                          style={{ backgroundColor: c.dot }}
                        />
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-caption font-medium text-secondary">泳道分割（切割多份）</span>
                      {(selectedLane.dividers?.length ?? 0) > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            handleSetSwimlaneSectionCount(
                              selectedLane.id,
                              (selectedLane.dividers?.length ?? 0) + 1
                            )
                          }
                          className="text-micro text-accent hover:underline cursor-pointer"
                        >
                          均分对齐
                        </button>
                      )}
                    </div>
                    {(() => {
                      const secCount = (selectedLane.dividers?.length ?? 0) + 1
                      return (
                        <>
                          <div className="grid grid-cols-4 gap-1">
                            {[1, 2, 3, 4].map((cnt) => (
                              <button
                                key={cnt}
                                type="button"
                                data-composite-row="true"
                                onClick={() => handleSetSwimlaneSectionCount(selectedLane.id, cnt)}
                                className={`h-7 rounded-md border text-caption transition-colors cursor-pointer ${
                                  secCount === cnt
                                    ? 'border-accent bg-accent-soft text-accent font-medium'
                                    : 'border-hairline bg-elevated text-secondary hover:text-primary hover:bg-subtle'
                                }`}
                              >
                                {cnt === 1 ? '不分割' : `${cnt} 份`}
                              </button>
                            ))}
                          </div>
                          <div className="flex items-center justify-between gap-1.5 pt-0.5">
                            <span className="text-micro text-tertiary">
                              {secCount > 1 ? `当前 ${secCount} 份（可直接在画布拖动分割线）` : '可按阶段切割为 2–8 份'}
                            </span>
                            <div className="flex items-center gap-1 shrink-0">
                              <IconButton
                                size="xs"
                                label="减少一份"
                                disabled={secCount <= 1}
                                onClick={() => handleSetSwimlaneSectionCount(selectedLane.id, secCount - 1)}
                              >
                                <Minus className="w-3 h-3" strokeWidth={2} />
                              </IconButton>
                              <IconButton
                                size="xs"
                                label="增加一份（最多 8 份）"
                                disabled={secCount >= 8}
                                onClick={() => handleSetSwimlaneSectionCount(selectedLane.id, secCount + 1)}
                              >
                                <Plus className="w-3 h-3" strokeWidth={2} />
                              </IconButton>
                            </div>
                          </div>
                          {secCount >= 2 && (
                            <div className="space-y-1 pt-1">
                              {Array.from({ length: secCount }, (_, idx) => (
                                <input
                                  key={`sec-inp-${idx}`}
                                  value={selectedLane.sectionTitles?.[idx] ?? ''}
                                  placeholder={`第 ${idx + 1} 段标题（选填，如：阶段 ${idx + 1}）`}
                                  onChange={(e) =>
                                    handleUpdateSwimlaneSectionTitle(selectedLane.id, idx, e.target.value)
                                  }
                                  onBlur={() => flushEmit()}
                                  className="w-full rounded-md border border-hairline bg-window px-2 py-1 text-caption text-primary outline-none focus:border-accent select-text"
                                />
                              ))}
                            </div>
                          )}
                        </>
                      )
                    })()}
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-caption font-medium text-secondary">快捷扩充与排版</div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={() => handleAddAdjacentSwimlane(selectedLane.id, 'before')}
                      >
                        <Plus className="w-3 h-3" strokeWidth={2} />
                        <span>{selectedLane.laneOrientation === 'horizontal' ? '上方加泳道' : '左侧加泳道'}</span>
                      </Button>
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={() => handleAddAdjacentSwimlane(selectedLane.id, 'after')}
                      >
                        <Plus className="w-3 h-3" strokeWidth={2} />
                        <span>{selectedLane.laneOrientation === 'horizontal' ? '下方加泳道' : '右侧加泳道'}</span>
                      </Button>
                      <Button
                        size="xs"
                        variant="plain"
                        onClick={() => handleTidySwimlaneMembers(selectedLane.id)}
                      >
                        <LayoutGrid className="w-3 h-3" strokeWidth={1.75} />
                        <span>整理内部</span>
                      </Button>
                      <Button
                        size="xs"
                        variant="plain"
                        onClick={() => handleFitSwimlaneToMembers(selectedLane.id)}
                      >
                        <Shrink className="w-3 h-3" strokeWidth={1.75} />
                        <span>贴合尺寸</span>
                      </Button>
                    </div>
                  </div>

                  <div className="mt-auto pt-3 border-t border-hairline flex flex-col gap-1.5">
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => addNodeAt('process', undefined, true, selectedLane.id)}
                    >
                      <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
                      <span>在泳道内添加步骤</span>
                    </Button>
                    <div className="flex gap-1.5">
                      <Button
                        size="xs"
                        variant="plain"
                        className="flex-1"
                        onClick={() => handleDuplicateSwimlane(selectedLane.id)}
                      >
                        <CopyPlus className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>复制泳道</span>
                      </Button>
                      <Button
                        size="xs"
                        variant={selectedLane.locked ? 'secondary' : 'plain'}
                        className="flex-1"
                        onClick={() => handleToggleSwimlaneLock(selectedLane.id)}
                      >
                        {selectedLane.locked ? (
                          <Lock className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                        ) : (
                          <Unlock className="w-3.5 h-3.5" strokeWidth={1.75} />
                        )}
                        <span>{selectedLane.locked ? '已锁定' : '锁定位置'}</span>
                      </Button>
                    </div>
                    <Button
                      size="xs"
                      variant="plain"
                      onClick={() => {
                        const memberIds = graph.nodes
                          .filter((n) => n.subgraphId === selectedLane.id)
                          .map((n) => n.id)
                        applySelection(memberIds, [], null)
                      }}
                    >
                      <MousePointer2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      <span>选中泳道内节点 ({subgraphCountMap.get(selectedLane.id) ?? 0})</span>
                    </Button>
                    <div className="flex gap-1.5">
                      <Button
                        size="xs"
                        variant="danger"
                        className="flex-1"
                        title="仅移除泳道框，保留所有节点"
                        onClick={() => handleDeleteSubgraph(selectedLane.id, false)}
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>仅删泳道</span>
                      </Button>
                      <Button
                        size="xs"
                        variant="danger"
                        className="flex-1"
                        title="删除泳道以及内部全部节点"
                        onClick={() => handleDeleteSubgraph(selectedLane.id, true)}
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>连节点删</span>
                      </Button>
                    </div>
                  </div>
                </>
              )}

              {selectedNode && selectedNodeShapeKey && (
                <>
                  <div className="flex items-center justify-between">
                    <span className="text-footnote font-semibold text-primary flex items-center gap-1.5">
                      <GitBranch className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                      节点属性
                    </span>
                    <span className="text-caption text-tertiary font-mono">{selectedNode.id}</span>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-caption font-medium text-secondary">节点文字</label>
                    <textarea
                      rows={3}
                      value={selectedNode.label}
                      onChange={(e) =>
                        commitGraph(
                          (draft) => {
                            const target = draft.nodes.find((n) => n.id === selectedNode.id)
                            if (target) target.label = e.target.value
                          },
                          { textBurst: true, debounceEmit: true }
                        )
                      }
                      onBlur={() => flushEmit()}
                      className="w-full rounded-lg border border-separator-strong bg-window px-2.5 py-1.5 text-footnote text-primary outline-none focus:border-accent select-text"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-caption font-medium text-secondary">
                        自定义形状 ({FLOW_VISUAL_SHAPES.length})
                      </span>
                      {selectedNodePos && (selectedNodePos.w !== undefined || selectedNodePos.h !== undefined) && (
                        <button
                          type="button"
                          onClick={() =>
                            commitGraph((draft) => {
                              const p = draft.positions?.[selectedNode.id]
                              if (p) draft.positions![selectedNode.id] = { x: p.x, y: p.y }
                            })
                          }
                          className="inline-flex items-center gap-1 text-micro text-accent hover:underline cursor-pointer"
                        >
                          <RotateCcw className="w-2.5 h-2.5" strokeWidth={2} />
                          <span>默认尺寸</span>
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {FLOW_VISUAL_SHAPES.map((sh) => (
                        <button
                          key={sh.key}
                          type="button"
                          data-composite-row="true"
                          onClick={() => handleChangeNodesShape([selectedNode.id], sh.key)}
                          className={`flex items-center gap-1.5 px-2 py-1.5 rounded-lg border text-caption transition-colors cursor-pointer ${
                            selectedNodeShapeKey === sh.key
                              ? 'border-accent bg-accent-soft text-accent font-medium'
                              : 'border-hairline bg-elevated text-secondary hover:text-primary hover:bg-subtle'
                          }`}
                        >
                          <FlowShapeIcon shapeKey={sh.key} className="w-4 h-3 shrink-0" />
                          <span className="truncate">{sh.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-caption font-medium text-secondary">文字对齐</div>
                    <SegmentedControl<FlowTextAlign>
                      size="sm"
                      label="节点文字对齐"
                      value={selectedNode.textAlign ?? 'center'}
                      onChange={(nextAlign) =>
                        commitGraph((draft) => {
                          const target = draft.nodes.find((n) => n.id === selectedNode.id)
                          if (target) {
                            if (nextAlign === 'center') delete target.textAlign
                            else target.textAlign = nextAlign
                          }
                        })
                      }
                      options={[
                        { value: 'left', label: '左', icon: <AlignLeft className="w-3 h-3" strokeWidth={1.75} /> },
                        { value: 'center', label: '居中', icon: <AlignCenter className="w-3 h-3" strokeWidth={1.75} /> },
                        { value: 'right', label: '右', icon: <AlignRight className="w-3 h-3" strokeWidth={1.75} /> }
                      ]}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-caption font-medium text-secondary">边框样式</div>
                    <SegmentedControl<FlowNodeBorderStyle>
                      size="sm"
                      label="节点边框样式"
                      value={selectedNode.borderStyle ?? 'solid'}
                      onChange={(nextBorder) =>
                        commitGraph((draft) => {
                          const target = draft.nodes.find((n) => n.id === selectedNode.id)
                          if (target) {
                            if (nextBorder === 'solid') delete target.borderStyle
                            else target.borderStyle = nextBorder
                            delete target.customStyle
                          }
                        })
                      }
                      options={[
                        { value: 'solid', label: '实线' },
                        { value: 'dashed', label: '虚线' },
                        { value: 'thick', label: '加粗' }
                      ]}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-caption font-medium text-secondary">颜色标签</div>
                    <div className="flex flex-wrap gap-2">
                      {FLOW_NODE_COLOR_META.map((c) => (
                        <button
                          key={c.value}
                          type="button"
                          data-composite-row="true"
                          title={c.label}
                          onClick={() =>
                            commitGraph((draft) => {
                              const target = draft.nodes.find((n) => n.id === selectedNode.id)
                              if (target) {
                                target.color = c.value
                                delete target.customStyle
                              }
                            })
                          }
                          className={`w-6 h-6 rounded-full flex items-center justify-center transition-transform cursor-pointer ${
                            selectedNode.color === c.value
                              ? 'ring-2 ring-accent ring-offset-2 ring-offset-sidebar scale-110'
                              : 'hover:scale-105'
                          }`}
                          style={{ backgroundColor: c.dot }}
                        />
                      ))}
                    </div>
                  </div>

                  {subgraphs.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-caption font-medium text-secondary">所属分组</div>
                      <DropdownSelect
                        size="sm"
                        ariaLabel="所属分组"
                        value={selectedNode.subgraphId ?? ''}
                        onChange={(val) =>
                          commitGraph((draft) => {
                            const target = draft.nodes.find((n) => n.id === selectedNode.id)
                            if (target) {
                              if (val) target.subgraphId = val
                              else delete target.subgraphId
                            }
                          })
                        }
                        options={[
                          { value: '', label: '未分组' },
                          ...subgraphs.map((sg) => ({ value: sg.id, label: sg.title || sg.id }))
                        ]}
                      />
                    </div>
                  )}

                  <div className="mt-auto pt-3 border-t border-hairline flex flex-col gap-1.5">
                    <div className="flex gap-1.5">
                      <Button
                        size="xs"
                        variant="secondary"
                        className="flex-1"
                        onClick={() => handleInsertNodeBefore(selectedNode.id)}
                      >
                        <PlusCircle className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>前方插入</span>
                      </Button>
                      <Button
                        size="xs"
                        variant="secondary"
                        className="flex-1"
                        onClick={() => handleQuickAddNext(selectedNode.id, true)}
                      >
                        <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>下游节点</span>
                      </Button>
                    </div>
                    {(selectedNodeShapeKey === 'decision' || selectedNodeShapeKey === 'hexagon') && (
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={() => handleAddYesNoBranch(selectedNode.id)}
                      >
                        <GitFork className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>生成「是 / 否」双分支</span>
                      </Button>
                    )}
                    <div className="flex gap-1.5">
                      <Button
                        size="xs"
                        variant="plain"
                        className="flex-1"
                        onClick={() => handleCopyNodeStyle(selectedNode)}
                      >
                        <Paintbrush className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>复制样式</span>
                      </Button>
                      {copiedStyle && (
                        <Button
                          size="xs"
                          variant="secondary"
                          className="flex-1"
                          onClick={() => handleApplyNodeStyle([selectedNode.id])}
                        >
                          <Paintbrush className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                          <span>应用样式</span>
                        </Button>
                      )}
                    </div>
                    <div className="flex gap-1.5">
                      <Button
                        size="xs"
                        variant="plain"
                        className="flex-1"
                        onClick={handleDuplicateSelection}
                      >
                        <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>复制</span>
                      </Button>
                      <Button
                        size="xs"
                        variant="danger"
                        className="flex-1"
                        onClick={handleDeleteSelection}
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>删除</span>
                      </Button>
                    </div>
                  </div>
                </>
              )}

              {selectedEdge && !selectedNode && (
                <>
                  <div className="flex items-center justify-between">
                    <span className="text-footnote font-semibold text-primary">连线属性</span>
                    <span className="text-caption text-tertiary font-mono">
                      {selectedEdge.from} → {selectedEdge.to}
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-caption font-medium text-secondary">分支文字</label>
                    <input
                      value={selectedEdge.label}
                      placeholder="如：通过 / 退回 / 是 / 否"
                      onChange={(e) =>
                        commitGraph(
                          (draft) => {
                            const target = draft.edges.find((ed) => ed.id === selectedEdge.id)
                            if (target) target.label = e.target.value
                          },
                          { textBurst: true, debounceEmit: true }
                        )
                      }
                      onBlur={() => flushEmit()}
                      className="w-full rounded-lg border border-separator-strong bg-window px-2.5 py-1.5 text-footnote text-primary outline-none focus:border-accent select-text"
                    />
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {QUICK_EDGE_LABELS.map((lbl) => (
                        <Button
                          key={lbl}
                          size="xs"
                          variant="secondary"
                          onClick={() => handleRenameEdge(selectedEdge.id, lbl)}
                        >
                          {lbl}
                        </Button>
                      ))}
                      {selectedEdge.label && (
                        <Button
                          size="xs"
                          variant="plain"
                          onClick={() => handleRenameEdge(selectedEdge.id, '')}
                        >
                          清空
                        </Button>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-caption font-medium text-secondary">线条样式</div>
                    <SegmentedControl<FlowEdgeStyle>
                      size="sm"
                      label="线条样式"
                      value={getFlowEdgeStyle(selectedEdge)}
                      onChange={(nextStyle) =>
                        commitGraph((draft) => {
                          const target = draft.edges.find((ed) => ed.id === selectedEdge.id)
                          if (!target) return
                          target.style = nextStyle
                          target.dashed = nextStyle === 'dashed'
                        })
                      }
                      options={[
                        { value: 'solid', label: '实线' },
                        { value: 'dashed', label: '虚线' },
                        { value: 'thick', label: '粗线' }
                      ]}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-caption font-medium text-secondary">箭头类型</div>
                    <SegmentedControl<FlowEdgeArrow>
                      size="sm"
                      label="箭头类型"
                      value={selectedEdge.arrow ?? 'arrow'}
                      onChange={(nextArrow) =>
                        commitGraph((draft) => {
                          const target = draft.edges.find((ed) => ed.id === selectedEdge.id)
                          if (target) target.arrow = nextArrow
                        })
                      }
                      options={[
                        { value: 'arrow', label: '单向' },
                        { value: 'bi', label: '双向' },
                        { value: 'open', label: '无箭头' }
                      ]}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-caption font-medium text-secondary">节点流转动效</div>
                    <SegmentedControl<EdgeAnimOverride>
                      size="sm"
                      label="单条连线流转动效"
                      value={edgeAnimOverrides[selectedEdge.id] ?? 'inherit'}
                      onChange={(val) =>
                        setEdgeAnimOverrides((prev) => ({ ...prev, [selectedEdge.id]: val }))
                      }
                      options={[
                        { value: 'inherit', label: '跟随画布' },
                        { value: 'on', label: '开启' },
                        { value: 'off', label: '关闭' }
                      ]}
                    />
                  </div>

                  <div className="mt-auto pt-3 border-t border-hairline flex flex-col gap-1.5">
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => handleInsertNodeOnEdge(selectedEdge.id)}
                    >
                      <PlusCircle className="w-3.5 h-3.5" strokeWidth={1.75} />
                      <span>在线上插入步骤节点</span>
                    </Button>
                    <div className="flex gap-1.5">
                      <Button
                        size="xs"
                        variant="secondary"
                        className="flex-1"
                        onClick={() => {
                          edgeHandlesRef.current.delete(selectedEdge.id)
                          commitGraph((draft) => {
                            const target = draft.edges.find((ed) => ed.id === selectedEdge.id)
                            if (!target) return
                            const tmp = target.from
                            target.from = target.to
                            target.to = tmp
                          })
                        }}
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>反转</span>
                      </Button>
                      <Button
                        size="xs"
                        variant="danger"
                        className="flex-1"
                        onClick={handleDeleteSelection}
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>删除</span>
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </aside>
          )}
        </div>
      </div>
    </CanvasActionsContext.Provider>
  )
}

export const FlowchartCanvasEditor: React.FC<FlowchartCanvasEditorProps> = (props) => (
  <ReactFlowProvider>
    <FlowchartCanvasInner {...props} />
  </ReactFlowProvider>
)

export default FlowchartCanvasEditor
