import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
  Position,
  ReactFlow,
  ReactFlowProvider,
  getSmoothStepPath,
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
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  Code2,
  Copy,
  Database,
  Diamond,
  FolderPlus,
  GitBranch,
  Layers,
  LayoutGrid,
  Map as MapIcon,
  Maximize2,
  Play,
  Plus,
  Redo2,
  SlidersHorizontal,
  Sparkles,
  Square,
  StickyNote,
  Trash2,
  Undo2,
  Wand2
} from 'lucide-react'
import {
  Button,
  DropdownSelect,
  EmptyState,
  IconButton,
  Popover,
  SegmentedControl
} from '../../ui'
import { generateAiFlowchartFromText } from '../../utils/aiFlowchartGen'
import {
  cloneFlowGraph,
  computeAutoFlowLayout,
  FLOW_NODE_COLOR_META,
  FLOW_NODE_SHAPE_META,
  getFlowEdgeStyle,
  nextFlowEdgeId,
  nextFlowNodeId,
  nextFlowSubgraphId,
  NON_IT_FLOW_PRESETS,
  parseMermaidFlowchart,
  serializeFlowchartToMermaid,
  type FlowDirection,
  type FlowEdge,
  type FlowEdgeArrow,
  type FlowEdgeStyle,
  type FlowGraph,
  type FlowNode,
  type FlowNodeColor,
  type FlowNodePosition,
  type FlowNodeShape
} from '../../utils/flowchartCodec'

const SNAP_GRID: [number, number] = [16, 16]
const MAX_HISTORY = 40
const QUICK_EDGE_LABELS = ['是', '否', '通过', '退回'] as const
const DEFAULT_SHAPE_LABEL: Record<FlowNodeShape, string> = {
  start: '开始 / 结束',
  process: '处理步骤',
  decision: '条件判断？',
  note: '说明节点',
  database: '数据存储',
  subroutine: '子流程',
  io: '输入 / 输出'
}

interface WorkflowNodeData extends Record<string, unknown> {
  label: string
  shape: FlowNodeShape
  color: FlowNodeColor
  subgraphTitle?: string
  direction: FlowDirection
  onRename: (id: string, nextLabel: string) => void
  onQuickAddNext: (id: string) => void
}

interface WorkflowEdgeData extends Record<string, unknown> {
  label: string
  edgeStyle: FlowEdgeStyle
  arrow: FlowEdgeArrow
  onRenameEdge: (id: string, nextLabel: string) => void
}

type WorkflowRFNode = Node<WorkflowNodeData, 'workflowNode'>
type WorkflowRFEdge = Edge<WorkflowEdgeData, 'workflowEdge'>

const SHAPE_ICONS: Record<FlowNodeShape, React.ReactNode> = {
  start: <Play className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />,
  process: <Square className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />,
  decision: <Diamond className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />,
  note: <StickyNote className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />,
  database: <Database className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />,
  subroutine: <Layers className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />,
  io: <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
}

const WorkflowNodeComponent: React.FC<NodeProps<WorkflowRFNode>> = React.memo(({ id, data, selected }) => {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(data.label)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)

  useEffect(() => {
    if (!editing) setDraft(data.label)
  }, [data.label, editing])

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
      data.onRename(id, trimmed)
    } else {
      setDraft(data.label)
    }
  }

  const quickAddStyle: React.CSSProperties =
    data.direction === 'TD'
      ? { left: '50%', bottom: -28, transform: 'translateX(-50%)' }
      : data.direction === 'BT'
        ? { left: '50%', top: -28, transform: 'translateX(-50%)' }
        : data.direction === 'RL'
          ? { top: '50%', left: -28, transform: 'translateY(-50%)' }
          : { top: '50%', right: -28, transform: 'translateY(-50%)' }

  return (
    <div
      className={`mv-wf-node ${selected ? 'is-selected' : ''}`}
      data-shape={data.shape}
      data-color={data.color}
      onDoubleClick={(e) => {
        e.stopPropagation()
        setEditing(true)
      }}
    >
      <Handle id="top" type="source" position={Position.Top} className="mv-wf-handle" />
      <Handle id="right" type="source" position={Position.Right} className="mv-wf-handle" />
      <Handle id="bottom" type="source" position={Position.Bottom} className="mv-wf-handle" />
      <Handle id="left" type="source" position={Position.Left} className="mv-wf-handle" />

      {data.subgraphTitle && (
        <div className="mb-1 inline-flex items-center gap-1 rounded-full bg-subtle px-1.5 py-0.5 text-micro font-medium text-tertiary max-w-full truncate">
          <Layers className="w-2.5 h-2.5 shrink-0" strokeWidth={1.75} />
          <span className="truncate">{data.subgraphTitle}</span>
        </div>
      )}

      <div className="flex items-start gap-2 min-w-0">
        <span className="mt-0.5 opacity-75">{SHAPE_ICONS[data.shape]}</span>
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
            className="nodrag nopan w-full min-w-[96px] resize-none rounded-sm bg-window/90 px-1.5 py-0.5 text-footnote leading-snug text-primary outline-none ring-1 ring-accent select-text"
          />
        ) : (
          <div className="text-footnote font-medium leading-snug break-words whitespace-pre-wrap">
            {data.label || id}
          </div>
        )}
      </div>

      {!editing && (
        <button
          type="button"
          title="快速添加下一步并自动连线"
          aria-label="快速添加下一步"
          style={quickAddStyle}
          className="mv-wf-quick-add nodrag nopan"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation()
            data.onQuickAddNext(id)
          }}
        >
          <Plus className="w-3.5 h-3.5" strokeWidth={2} />
        </button>
      )}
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
    const [edgePath, labelX, labelY] = getSmoothStepPath({
      sourceX,
      sourceY,
      sourcePosition,
      targetX,
      targetY,
      targetPosition,
      borderRadius: 12
    })
    const [editing, setEditing] = useState(false)
    const [draft, setDraft] = useState(data?.label ?? '')
    const inputRef = useRef<HTMLInputElement | null>(null)

    useEffect(() => {
      if (!editing) setDraft(data?.label ?? '')
    }, [data?.label, editing])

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
        data?.onRenameEdge(id, next)
      }
    }

    const labelText = data?.label ?? ''

    return (
      <>
        <BaseEdge
          id={id}
          path={edgePath}
          markerStart={markerStart}
          markerEnd={markerEnd}
          style={style}
        />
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

const NODE_TYPES = { workflowNode: WorkflowNodeComponent }
const EDGE_TYPES = { workflowEdge: WorkflowEdgeComponent }

function defaultHandlesForDirection(direction: FlowDirection): {
  sourceHandle: string
  targetHandle: string
} {
  if (direction === 'TD') return { sourceHandle: 'bottom', targetHandle: 'top' }
  if (direction === 'BT') return { sourceHandle: 'top', targetHandle: 'bottom' }
  if (direction === 'RL') return { sourceHandle: 'left', targetHandle: 'right' }
  return { sourceHandle: 'right', targetHandle: 'left' }
}

function buildRfEdge(
  edge: FlowEdge,
  direction: FlowDirection,
  onRenameEdge: (id: string, nextLabel: string) => void
): WorkflowRFEdge {
  const edgeStyle = getFlowEdgeStyle(edge)
  const arrow: FlowEdgeArrow = edge.arrow ?? 'arrow'
  const handles = defaultHandlesForDirection(direction)
  const strokeWidth = edgeStyle === 'thick' ? 2.6 : 1.75
  const marker = { type: MarkerType.ArrowClosed, width: 16, height: 16 }
  return {
    id: edge.id,
    source: edge.from,
    target: edge.to,
    sourceHandle: handles.sourceHandle,
    targetHandle: handles.targetHandle,
    type: 'workflowEdge',
    markerEnd: arrow === 'arrow' || arrow === 'bi' ? marker : undefined,
    markerStart: arrow === 'bi' ? marker : undefined,
    style: {
      strokeWidth,
      ...(edgeStyle === 'dashed' ? { strokeDasharray: '6 4' } : {})
    },
    data: {
      label: edge.label,
      edgeStyle,
      arrow,
      onRenameEdge
    }
  }
}

export interface FlowchartCanvasEditorProps {
  code: string
  onChange: (nextCode: string) => void
  onSwitchToSource?: () => void
  onSwitchToForm?: () => void
  /** Optional extra buttons placed at the right end of the top toolbar. */
  toolbarExtra?: React.ReactNode
}

const FlowchartCanvasInner: React.FC<FlowchartCanvasEditorProps> = ({
  code,
  onChange,
  onSwitchToSource,
  onSwitchToForm,
  toolbarExtra
}) => {
  const rf = useReactFlow()
  const canvasWrapRef = useRef<HTMLDivElement | null>(null)
  const lastEmittedCodeRef = useRef<string | null>(null)

  const parsedInitial = useMemo(() => parseMermaidFlowchart(code), [code])
  const [graph, setGraph] = useState<FlowGraph | null>(() => {
    if (!parsedInitial) return null
    const cloned = cloneFlowGraph(parsedInitial)
    const auto = computeAutoFlowLayout(cloned)
    cloned.positions = { ...auto, ...(cloned.positions ?? {}) }
    return cloned
  })

  // Undo / Redo history stacks
  const historyPastRef = useRef<FlowGraph[]>([])
  const historyFutureRef = useRef<FlowGraph[]>([])
  const [historyMeta, setHistoryMeta] = useState({ canUndo: false, canRedo: false })

  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([])
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<string[]>([])
  const selectedNodeIdsRef = useRef<string[]>([])
  const selectedEdgeIdsRef = useRef<string[]>([])
  selectedNodeIdsRef.current = selectedNodeIds
  selectedEdgeIdsRef.current = selectedEdgeIds
  const [showMinimap, setShowMinimap] = useState(false)
  const [tplOpen, setTplOpen] = useState(false)
  const tplBtnRef = useRef<HTMLButtonElement | null>(null)
  const [aiOpen, setAiOpen] = useState(false)
  const aiBtnRef = useRef<HTMLButtonElement | null>(null)
  const [aiPrompt, setAiPrompt] = useState('')
  const [aiBusy, setAiBusy] = useState(false)
  const [aiError, setAiError] = useState('')
  const [newGroupName, setNewGroupName] = useState('')
  const [addingGroup, setAddingGroup] = useState(false)

  // Keep a ref to latest graph so stable callbacks never go stale
  const graphRef = useRef<FlowGraph | null>(graph)
  graphRef.current = graph

  // Re-sync when parent passes an external code update (e.g. template / source switch)
  useEffect(() => {
    if (lastEmittedCodeRef.current !== null && code === lastEmittedCodeRef.current) {
      return
    }
    const parsed = parseMermaidFlowchart(code)
    if (!parsed) {
      setGraph(null)
      return
    }
    const cloned = cloneFlowGraph(parsed)
    const auto = computeAutoFlowLayout(cloned)
    cloned.positions = { ...auto, ...(cloned.positions ?? {}) }
    historyPastRef.current = []
    historyFutureRef.current = []
    setHistoryMeta({ canUndo: false, canRedo: false })
    setGraph(cloned)
  }, [code])

  const syncHistoryMeta = useCallback(() => {
    setHistoryMeta({
      canUndo: historyPastRef.current.length > 0,
      canRedo: historyFutureRef.current.length > 0
    })
  }, [])

  const commitGraph = useCallback(
    (updater: (draft: FlowGraph) => void, options?: { skipHistory?: boolean }) => {
      const current = graphRef.current
      if (!current) return
      const next = cloneFlowGraph(current)
      updater(next)
      if (!options?.skipHistory) {
        historyPastRef.current = [...historyPastRef.current.slice(-(MAX_HISTORY - 1)), cloneFlowGraph(current)]
        historyFutureRef.current = []
        syncHistoryMeta()
      }
      setGraph(next)
      const serialized = serializeFlowchartToMermaid(next)
      lastEmittedCodeRef.current = serialized
      onChange(serialized)
    },
    [onChange, syncHistoryMeta]
  )

  const handleUndo = useCallback(() => {
    const current = graphRef.current
    if (!current || historyPastRef.current.length === 0) return
    const prev = historyPastRef.current.pop()!
    historyFutureRef.current.push(cloneFlowGraph(current))
    syncHistoryMeta()
    setGraph(prev)
    const serialized = serializeFlowchartToMermaid(prev)
    lastEmittedCodeRef.current = serialized
    onChange(serialized)
  }, [onChange, syncHistoryMeta])

  const handleRedo = useCallback(() => {
    const current = graphRef.current
    if (!current || historyFutureRef.current.length === 0) return
    const next = historyFutureRef.current.pop()!
    historyPastRef.current.push(cloneFlowGraph(current))
    syncHistoryMeta()
    setGraph(next)
    const serialized = serializeFlowchartToMermaid(next)
    lastEmittedCodeRef.current = serialized
    onChange(serialized)
  }, [onChange, syncHistoryMeta])

  const handleRenameNode = useCallback(
    (nodeId: string, nextLabel: string) => {
      commitGraph((draft) => {
        const target = draft.nodes.find((n) => n.id === nodeId)
        if (target) target.label = nextLabel
      })
    },
    [commitGraph]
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

  const handleQuickAddNext = useCallback(
    (fromId: string) => {
      let createdId = ''
      commitGraph((draft) => {
        const fromNode = draft.nodes.find((n) => n.id === fromId)
        const basePos = draft.positions?.[fromId] ?? { x: 128, y: 128 }
        const stepX = draft.direction === 'LR' ? 240 : draft.direction === 'RL' ? -240 : 0
        const stepY = draft.direction === 'TD' ? 128 : draft.direction === 'BT' ? -128 : 0
        const existingOut = draft.edges.filter((e) => e.from === fromId).length
        const fanOffset = existingOut * 88
        const nextPos: FlowNodePosition = {
          x: Math.round((basePos.x + stepX + (stepX === 0 ? fanOffset : 0)) / 16) * 16,
          y: Math.round((basePos.y + stepY + (stepY === 0 ? fanOffset : 0)) / 16) * 16
        }
        createdId = nextFlowNodeId(draft.nodes)
        draft.nodes.push({
          id: createdId,
          label: '下一步',
          shape: 'process',
          color: 'default',
          ...(fromNode?.subgraphId ? { subgraphId: fromNode.subgraphId } : {})
        })
        draft.edges.push({
          id: nextFlowEdgeId(draft.edges),
          from: fromId,
          to: createdId,
          label: ''
        })
        draft.positions = { ...(draft.positions ?? {}), [createdId]: nextPos }
      })
      if (createdId) {
        setSelectedNodeIds([createdId])
        setSelectedEdgeIds([])
      }
    },
    [commitGraph]
  )

  // Convert FlowGraph -> React Flow nodes & edges
  const [rfNodes, setRfNodes, onNodesChange] = useNodesState<WorkflowRFNode>([])
  const [rfEdges, setRfEdges, onEdgesChange] = useEdgesState<WorkflowRFEdge>([])

  useEffect(() => {
    if (!graph) {
      setRfNodes([])
      setRfEdges([])
      return
    }
    const sgTitleMap = new Map((graph.subgraphs ?? []).map((s) => [s.id, s.title || s.id]))
    const autoPositions = computeAutoFlowLayout(graph)
    const selectedNodeSet = new Set(selectedNodeIdsRef.current)
    const selectedEdgeSet = new Set(selectedEdgeIdsRef.current)

    setRfNodes(
      graph.nodes.map((node) => ({
        id: node.id,
        type: 'workflowNode',
        position: graph.positions?.[node.id] ?? autoPositions[node.id] ?? { x: 64, y: 64 },
        selected: selectedNodeSet.has(node.id),
        data: {
          label: node.label,
          shape: node.shape,
          color: node.color,
          subgraphTitle: node.subgraphId ? sgTitleMap.get(node.subgraphId) : undefined,
          direction: graph.direction,
          onRename: handleRenameNode,
          onQuickAddNext: handleQuickAddNext
        }
      }))
    )
    setRfEdges(
      graph.edges.map((edge) => ({
        ...buildRfEdge(edge, graph.direction, handleRenameEdge),
        selected: selectedEdgeSet.has(edge.id)
      }))
    )
  }, [graph, handleQuickAddNext, handleRenameEdge, handleRenameNode, setRfEdges, setRfNodes])

  const handleSelectionChange = useCallback((params: OnSelectionChangeParams) => {
    setSelectedNodeIds(params.nodes.map((n) => n.id))
    setSelectedEdgeIds(params.edges.map((e) => e.id))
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
        setSelectedNodeIds([])
        setSelectedEdgeIds([createdEdgeId])
      }
    },
    [commitGraph]
  )

  const handleNodeDragStop: OnNodeDrag<WorkflowRFNode> = useCallback(
    (_event, _node, draggedNodes) => {
      if (draggedNodes.length === 0) return
      commitGraph((draft) => {
        const nextPositions = { ...(draft.positions ?? {}) }
        for (const n of draggedNodes) {
          nextPositions[n.id] = {
            x: Math.round(n.position.x / 16) * 16,
            y: Math.round(n.position.y / 16) * 16
          }
        }
        draft.positions = nextPositions
      })
    },
    [commitGraph]
  )

  const addNodeAt = useCallback(
    (shape: FlowNodeShape, position?: FlowNodePosition) => {
      const current = graphRef.current
      if (!current) return
      let createdId = ''
      const anchorId =
        !position && selectedNodeIds.length === 1 ? selectedNodeIds[0] : null
      commitGraph((draft) => {
        createdId = nextFlowNodeId(draft.nodes)
        let targetPos: FlowNodePosition
        if (position) {
          targetPos = {
            x: Math.round(position.x / 16) * 16,
            y: Math.round(position.y / 16) * 16
          }
        } else if (anchorId && draft.positions?.[anchorId]) {
          const base = draft.positions[anchorId]
          const dx = draft.direction === 'LR' ? 240 : draft.direction === 'RL' ? -240 : 0
          const dy = draft.direction === 'TD' ? 128 : draft.direction === 'BT' ? -128 : 0
          targetPos = {
            x: Math.round((base.x + dx) / 16) * 16,
            y: Math.round((base.y + dy) / 16) * 16
          }
        } else {
          const idx = draft.nodes.length
          targetPos = {
            x: Math.round((96 + (idx % 4) * 224) / 16) * 16,
            y: Math.round((96 + Math.floor(idx / 4) * 112) / 16) * 16
          }
        }
        const defaultColor: FlowNodeColor =
          shape === 'start'
            ? 'blue'
            : shape === 'decision'
              ? 'amber'
              : shape === 'database'
                ? 'purple'
                : 'default'
        draft.nodes.push({
          id: createdId,
          label: DEFAULT_SHAPE_LABEL[shape],
          shape,
          color: defaultColor
        })
        if (anchorId) {
          draft.edges.push({
            id: nextFlowEdgeId(draft.edges),
            from: anchorId,
            to: createdId,
            label: ''
          })
        }
        draft.positions = { ...(draft.positions ?? {}), [createdId]: targetPos }
      })
      if (createdId) {
        setSelectedNodeIds([createdId])
        setSelectedEdgeIds([])
      }
    },
    [commitGraph, selectedNodeIds]
  )

  const handleAutoLayout = useCallback(() => {
    commitGraph((draft) => {
      draft.positions = computeAutoFlowLayout(draft)
    })
    requestAnimationFrame(() => {
      void rf.fitView({ padding: 0.2, duration: 240 })
    })
  }, [commitGraph, rf])

  const handleDirectionChange = useCallback(
    (nextDir: FlowDirection) => {
      commitGraph((draft) => {
        draft.direction = nextDir
        draft.positions = computeAutoFlowLayout(draft)
      })
      requestAnimationFrame(() => {
        void rf.fitView({ padding: 0.2, duration: 240 })
      })
    },
    [commitGraph, rf]
  )

  const handleDeleteSelection = useCallback(() => {
    if (selectedNodeIds.length === 0 && selectedEdgeIds.length === 0) return
    const nodeSet = new Set(selectedNodeIds)
    const edgeSet = new Set(selectedEdgeIds)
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
    setSelectedNodeIds([])
    setSelectedEdgeIds([])
  }, [commitGraph, selectedEdgeIds, selectedNodeIds])

  const handleDuplicateSelectedNode = useCallback(() => {
    if (selectedNodeIds.length !== 1) return
    const srcId = selectedNodeIds[0]
    let createdId = ''
    commitGraph((draft) => {
      const src = draft.nodes.find((n) => n.id === srcId)
      if (!src) return
      createdId = nextFlowNodeId(draft.nodes)
      draft.nodes.push({
        ...src,
        id: createdId,
        label: `${src.label} 副本`
      })
      const base = draft.positions?.[srcId] ?? { x: 96, y: 96 }
      draft.positions = {
        ...(draft.positions ?? {}),
        [createdId]: { x: base.x + 32, y: base.y + 48 }
      }
    })
    if (createdId) {
      setSelectedNodeIds([createdId])
      setSelectedEdgeIds([])
    }
  }, [commitGraph, selectedNodeIds])

  // Keyboard shortcuts scoped to canvas container (never intercept while typing in inputs)
  useEffect(() => {
    const el = canvasWrapRef.current
    if (!el) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      const mod = e.metaKey || e.ctrlKey
      if (mod && !e.altKey && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) handleRedo()
        else handleUndo()
        return
      }
      if (mod && !e.altKey && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        handleRedo()
        return
      }
      if (mod && !e.altKey && e.key.toLowerCase() === 'd') {
        e.preventDefault()
        handleDuplicateSelectedNode()
        return
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedNodeIds.length > 0 || selectedEdgeIds.length > 0) {
          e.preventDefault()
          handleDeleteSelection()
        }
      }
    }
    el.addEventListener('keydown', onKeyDown)
    return () => el.removeEventListener('keydown', onKeyDown)
  }, [
    handleDeleteSelection,
    handleDuplicateSelectedNode,
    handleRedo,
    handleUndo,
    selectedEdgeIds.length,
    selectedNodeIds.length
  ])

  const handleApplyTemplate = (presetGraph: FlowGraph) => {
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
      void rf.fitView({ padding: 0.2, duration: 240 })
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
        void rf.fitView({ padding: 0.2, duration: 240 })
      })
    } finally {
      setAiBusy(false)
    }
  }

  const handlePaletteDragStart = (e: React.DragEvent, shape: FlowNodeShape) => {
    e.dataTransfer.setData('application/x-mv-flow-shape', shape)
    e.dataTransfer.effectAllowed = 'copy'
  }

  const handleCanvasDragOver = (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes('application/x-mv-flow-shape')) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
    }
  }

  const handleCanvasDrop = (e: React.DragEvent) => {
    const shape = e.dataTransfer.getData('application/x-mv-flow-shape') as FlowNodeShape
    if (!shape || !DEFAULT_SHAPE_LABEL[shape]) return
    e.preventDefault()
    const pos = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY })
    addNodeAt(shape, { x: pos.x - 76, y: pos.y - 24 })
  }

  if (!graph) {
    return (
      <div className="flex-1 min-h-0 flex items-center justify-center bg-canvas p-6">
        <EmptyState
          icon={<Code2 className="w-6 h-6" strokeWidth={1.75} />}
          title="当前图表不是流程图语法"
          description="时序图、甘特图、ER 图、思维导图等请使用 Mermaid 源码编辑，或一键创建工作流流程图。"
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
  const selectedEdge: FlowEdge | null =
    selectedEdgeIds.length === 1 ? graph.edges.find((e) => e.id === selectedEdgeIds[0]) ?? null : null
  const subgraphs = graph.subgraphs ?? []

  return (
    <div
      ref={canvasWrapRef}
      tabIndex={-1}
      className="mv-wf-canvas-root flex-1 min-h-0 flex flex-col overflow-hidden bg-window outline-none"
    >
      {/* Compact Studio Toolbar */}
      <div className="shrink-0 min-h-[42px] px-3 py-1.5 border-b border-separator bg-sidebar flex flex-wrap items-center gap-1.5">
        <SegmentedControl<FlowDirection>
          size="sm"
          label="流程方向"
          value={graph.direction}
          onChange={handleDirectionChange}
          options={[
            { value: 'LR', label: '→', icon: <ArrowRight className="w-3 h-3" strokeWidth={2} /> },
            { value: 'TD', label: '↓', icon: <ArrowDown className="w-3 h-3" strokeWidth={2} /> },
            { value: 'RL', label: '←', icon: <ArrowLeft className="w-3 h-3" strokeWidth={2} /> },
            { value: 'BT', label: '↑', icon: <ArrowUp className="w-3 h-3" strokeWidth={2} /> }
          ]}
        />

        <span className="h-4 w-px bg-separator mx-0.5" aria-hidden="true" />

        <IconButton
          size="xs"
          label="撤销 (⌘/Ctrl+Z)"
          disabled={!historyMeta.canUndo}
          onClick={handleUndo}
        >
          <Undo2 className="w-3.5 h-3.5" strokeWidth={1.75} />
        </IconButton>
        <IconButton
          size="xs"
          label="重做 (⌘/Ctrl+Shift+Z)"
          disabled={!historyMeta.canRedo}
          onClick={handleRedo}
        >
          <Redo2 className="w-3.5 h-3.5" strokeWidth={1.75} />
        </IconButton>

        <Button
          size="xs"
          variant="plain"
          title="根据连接关系一键整理节点坐标"
          onClick={handleAutoLayout}
        >
          <LayoutGrid className="w-3.5 h-3.5" strokeWidth={1.75} />
          <span>一键整理</span>
        </Button>

        <IconButton
          size="xs"
          label="适应画布视图"
          onClick={() => void rf.fitView({ padding: 0.2, duration: 220 })}
        >
          <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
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

        {/* Templates */}
        <Button
          ref={tplBtnRef}
          size="xs"
          variant="secondary"
          onClick={() => setTplOpen((v) => !v)}
        >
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

        {/* AI Workflow Generator */}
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
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault()
                  void handleAiGenerate()
                }
              }}
            />
            {aiError && <div className="text-caption text-danger">{aiError}</div>}
            <div className="flex items-center justify-between gap-2">
              <span className="text-caption text-tertiary">⌘/Ctrl+↵ 生成</span>
              <Button size="xs" variant="primary" disabled={aiBusy || !aiPrompt.trim()} onClick={() => void handleAiGenerate()}>
                {aiBusy ? '生成中…' : '生成画布'}
              </Button>
            </div>
          </div>
        </Popover>

        <div className="ml-auto flex items-center gap-1.5">
          <span className="text-caption text-tertiary tabular-nums hidden md:inline">
            {graph.nodes.length} 节点 · {graph.edges.length} 连线
          </span>
          {onSwitchToForm && (
            <Button size="xs" variant="plain" onClick={onSwitchToForm}>
              列表编辑
            </Button>
          )}
          {onSwitchToSource && (
            <Button size="xs" variant="plain" onClick={onSwitchToSource}>
              <Code2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>源码</span>
            </Button>
          )}
          {toolbarExtra}
        </div>
      </div>

      {/* Main 3-Zone Studio Body */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Node Palette */}
        <aside className="w-[152px] shrink-0 border-r border-separator bg-sidebar/80 p-2.5 flex flex-col gap-3 overflow-y-auto mv-thin-scroll select-none">
          <div>
            <div className="px-1.5 mb-1.5 text-micro font-semibold text-tertiary tracking-wide">
              拖拽或点击添加
            </div>
            <div className="space-y-1">
              {FLOW_NODE_SHAPE_META.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  data-composite-row=""
                  draggable
                  onDragStart={(e) => handlePaletteDragStart(e, item.value)}
                  onClick={() => addNodeAt(item.value)}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg border border-hairline bg-elevated hover:border-accent/60 hover:bg-subtle text-footnote text-primary transition-colors cursor-grab active:cursor-grabbing"
                >
                  <span className="text-secondary">{SHAPE_ICONS[item.value]}</span>
                  <span className="truncate">{item.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="pt-2 border-t border-hairline">
            <div className="px-1.5 mb-1.5 flex items-center justify-between">
              <span className="text-micro font-semibold text-tertiary tracking-wide">分组</span>
              <IconButton
                size="xs"
                label="新增分组"
                onClick={() => setAddingGroup((v) => !v)}
              >
                <FolderPlus className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
            </div>
            {addingGroup && (
              <div className="mb-2 space-y-1.5">
                <input
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  placeholder="分组名称…"
                  className="w-full rounded-md border border-separator-strong bg-window px-2 py-1 text-caption text-primary outline-none focus:border-accent select-text"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && newGroupName.trim()) {
                      commitGraph((draft) => {
                        const list = draft.subgraphs ?? []
                        list.push({
                          id: nextFlowSubgraphId(list, draft.nodes),
                          title: newGroupName.trim()
                        })
                        draft.subgraphs = list
                      })
                      setNewGroupName('')
                      setAddingGroup(false)
                    } else if (e.key === 'Escape') {
                      setAddingGroup(false)
                    }
                  }}
                />
              </div>
            )}
            {subgraphs.length === 0 ? (
              <div className="px-1.5 text-caption text-tertiary leading-relaxed">
                可选中节点后归入分组
              </div>
            ) : (
              <div className="space-y-1">
                {subgraphs.map((sg) => (
                  <div
                    key={sg.id}
                    className="flex items-center justify-between gap-1 px-2 py-1 rounded-md bg-subtle/70 text-caption text-secondary"
                  >
                    <span className="truncate">{sg.title || sg.id}</span>
                    <button
                      type="button"
                      title="删除分组"
                      onClick={() =>
                        commitGraph((draft) => {
                          draft.subgraphs = (draft.subgraphs ?? []).filter((s) => s.id !== sg.id)
                          for (const n of draft.nodes) {
                            if (n.subgraphId === sg.id) delete n.subgraphId
                          }
                        })
                      }
                      className="text-tertiary hover:text-danger shrink-0"
                    >
                      <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="mt-auto pt-2 border-t border-hairline px-1 text-micro text-tertiary leading-relaxed space-y-0.5">
            <div>• 双击节点/连线直接改字</div>
            <div>• 悬停节点圆点拖拽连线</div>
            <div>• Del 删除 · ⌘Z 撤销</div>
          </div>
        </aside>

        {/* Center Infinite Interactive Canvas */}
        <div
          className="flex-1 min-w-0 min-h-0 relative"
          onDragOver={handleCanvasDragOver}
          onDrop={handleCanvasDrop}
        >
          <ReactFlow
            nodes={rfNodes}
            edges={rfEdges}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={handleConnect}
            onNodeDragStop={handleNodeDragStop}
            onSelectionChange={handleSelectionChange}
            connectionMode={ConnectionMode.Loose}
            snapToGrid
            snapGrid={SNAP_GRID}
            fitView
            fitViewOptions={{ padding: 0.2 }}
            minZoom={0.25}
            maxZoom={2.5}
            deleteKeyCode={null}
            proOptions={{ hideAttribution: true }}
          >
            <Background variant={BackgroundVariant.Dots} gap={16} size={1.2} />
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
        </div>

        {/* Right Contextual Inspector (appears only when a node or edge is selected) */}
        {(selectedNode || selectedEdge) && (
          <aside className="w-[232px] shrink-0 border-l border-separator bg-sidebar/90 p-3 flex flex-col gap-3.5 overflow-y-auto mv-thin-scroll">
            {selectedNode && (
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
                        { skipHistory: true }
                      )
                    }
                    className="w-full rounded-lg border border-separator-strong bg-window px-2.5 py-1.5 text-footnote text-primary outline-none focus:border-accent select-text"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="text-caption font-medium text-secondary">节点形状</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {FLOW_NODE_SHAPE_META.map((sh) => (
                      <button
                        key={sh.value}
                        type="button"
                        data-composite-row=""
                        onClick={() =>
                          commitGraph((draft) => {
                            const target = draft.nodes.find((n) => n.id === selectedNode.id)
                            if (target) {
                              target.shape = sh.value
                              delete target.shapeVariant
                            }
                          })
                        }
                        className={`flex items-center gap-1.5 px-2 py-1.5 rounded-lg border text-caption transition-colors ${
                          selectedNode.shape === sh.value
                            ? 'border-accent bg-accent-soft text-accent font-medium'
                            : 'border-hairline bg-elevated text-secondary hover:text-primary'
                        }`}
                      >
                        {SHAPE_ICONS[sh.value]}
                        <span className="truncate">{sh.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-caption font-medium text-secondary">颜色标签</div>
                  <div className="flex flex-wrap gap-2">
                    {FLOW_NODE_COLOR_META.map((c) => (
                      <button
                        key={c.value}
                        type="button"
                        data-composite-row=""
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
                        className={`w-6 h-6 rounded-full flex items-center justify-center transition-transform ${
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
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={() => handleQuickAddNext(selectedNode.id)}
                  >
                    <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>添加下游节点</span>
                  </Button>
                  <div className="flex gap-1.5">
                    <Button
                      size="xs"
                      variant="plain"
                      className="flex-1"
                      onClick={handleDuplicateSelectedNode}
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
                        { skipHistory: true }
                      )
                    }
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

                <div className="mt-auto pt-3 border-t border-hairline flex gap-1.5">
                  <Button
                    size="xs"
                    variant="secondary"
                    className="flex-1"
                    onClick={() =>
                      commitGraph((draft) => {
                        const target = draft.edges.find((ed) => ed.id === selectedEdge.id)
                        if (!target) return
                        const tmp = target.from
                        target.from = target.to
                        target.to = tmp
                      })
                    }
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
              </>
            )}
          </aside>
        )}
      </div>
    </div>
  )
}

export const FlowchartCanvasEditor: React.FC<FlowchartCanvasEditorProps> = (props) => (
  <ReactFlowProvider>
    <FlowchartCanvasInner {...props} />
  </ReactFlowProvider>
)

export default FlowchartCanvasEditor
