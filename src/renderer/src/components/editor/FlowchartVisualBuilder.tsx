import React, { useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  Code2,
  FolderPlus,
  GitBranch,
  Layers,
  Link2,
  Minus,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Wand2,
  X
} from 'lucide-react'
import { generateAiFlowchartFromText } from '../../utils/aiFlowchartGen'
import {
  Button,
  DropdownSelect,
  EmptyState,
  IconButton,
  Popover,
  SegmentedControl,
  TextField
} from '../../ui'
import {
  cloneFlowGraph,
  FLOW_NODE_COLOR_META,
  FLOW_NODE_SHAPE_META,
  getFlowColorMeta,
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
  type FlowNodeShape,
  type FlowSubgraph
} from '../../utils/flowchartCodec'

interface FlowchartVisualBuilderProps {
  code: string
  onChange: (nextCode: string) => void
  onSwitchToSource?: () => void
  compact?: boolean
}

type BuilderSectionTab = 'all' | 'nodes' | 'edges' | 'groups'

const EDGE_STYLE_LABEL: Record<FlowEdgeStyle, string> = {
  solid: '实线',
  dashed: '虚线',
  thick: '粗线'
}

const EDGE_STYLE_CYCLE: Record<FlowEdgeStyle, FlowEdgeStyle> = {
  solid: 'dashed',
  dashed: 'thick',
  thick: 'solid'
}

const EDGE_ARROW_CYCLE: Record<FlowEdgeArrow, FlowEdgeArrow> = {
  arrow: 'bi',
  bi: 'open',
  open: 'arrow'
}

const EDGE_ARROW_TITLE: Record<FlowEdgeArrow, string> = {
  arrow: '单向箭头（点击切换为双向）',
  bi: '双向箭头（点击切换为无箭头连线）',
  open: '无箭头连线（点击切换为单向箭头）'
}

const GROUP_DIRECTION_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: '继承方向' },
  { value: 'LR', label: '横向 →' },
  { value: 'TD', label: '纵向 ↓' },
  { value: 'RL', label: '反向 ←' },
  { value: 'BT', label: '自下 ↑' }
]

export const FlowchartVisualBuilder: React.FC<FlowchartVisualBuilderProps> = ({
  code,
  onChange,
  onSwitchToSource,
  compact = false
}) => {
  const graph = useMemo(() => parseMermaidFlowchart(code), [code])
  const [tplOpen, setTplOpen] = useState(false)
  const tplBtnRef = useRef<HTMLButtonElement | null>(null)
  const [aiGenOpen, setAiGenOpen] = useState(false)
  const aiGenBtnRef = useRef<HTMLButtonElement | null>(null)
  const [aiGenPrompt, setAiGenPrompt] = useState('')
  const [aiGenBusy, setAiGenBusy] = useState(false)
  const [aiGenError, setAiGenError] = useState('')
  const [aiGenConfirmPending, setAiGenConfirmPending] = useState<{
    mermaid: string
    nextCount: number
  } | null>(null)
  const [colorPicker, setColorPicker] = useState<{ nodeId: string; anchor: HTMLElement } | null>(null)
  const [edgesExpanded, setEdgesExpanded] = useState(true)
  const [groupsExpanded, setGroupsExpanded] = useState(true)
  const [sectionTab, setSectionTab] = useState<BuilderSectionTab>('all')
  const [searchQuery, setSearchQuery] = useState('')

  const commit = (updater: (draft: FlowGraph) => void) => {
    const base = graph ? cloneFlowGraph(graph) : cloneFlowGraph(NON_IT_FLOW_PRESETS[4].graph)
    updater(base)
    onChange(serializeFlowchartToMermaid(base))
  }

  if (!graph) {
    return (
      <div className="py-4">
        <EmptyState
          compact
          icon={<Code2 className="w-5 h-5" strokeWidth={1.75} />}
          title="当前为非流程图或暂不兼容的语法"
          description="时序图、甘特图、ER 图、思维导图等图表请使用高级源码编辑，或一键切换为可视化流程图模板。"
          actions={
            <>
              {onSwitchToSource && (
                <Button size="sm" variant="primary" onClick={onSwitchToSource}>
                  切换至高级源码
                </Button>
              )}
              <Button
                size="sm"
                variant="secondary"
                onClick={() => onChange(serializeFlowchartToMermaid(NON_IT_FLOW_PRESETS[0].graph))}
              >
                改用审批模板
              </Button>
            </>
          }
        />
      </div>
    )
  }

  const subgraphs = graph.subgraphs ?? []
  const subgraphMap = new Map(subgraphs.map((s) => [s.id, s]))
  const nodeLabelById = new Map(graph.nodes.map((n) => [n.id, n.label || n.id]))
  const hasAdvancedPreserved =
    Boolean(graph.preservedHeader?.length) ||
    Boolean(graph.preservedFooter?.length) ||
    graph.nodes.some((n) => Boolean(n.customStyle || n.className))

  const showFilterBar = graph.nodes.length > 6 || subgraphs.length > 0 || graph.edges.length > 6
  const effectiveTab: BuilderSectionTab =
    !showFilterBar ? 'all' : sectionTab === 'groups' && subgraphs.length === 0 ? 'all' : sectionTab

  const normalizedSearch = searchQuery.trim().toLowerCase()

  const filteredNodes = normalizedSearch
    ? graph.nodes.filter((n) => {
        const sgTitle = n.subgraphId ? subgraphMap.get(n.subgraphId)?.title ?? '' : ''
        return (
          n.label.toLowerCase().includes(normalizedSearch) ||
          n.id.toLowerCase().includes(normalizedSearch) ||
          sgTitle.toLowerCase().includes(normalizedSearch)
        )
      })
    : graph.nodes

  const filteredEdges = normalizedSearch
    ? graph.edges.filter((e) => {
        const fromName = nodeLabelById.get(e.from) ?? subgraphMap.get(e.from)?.title ?? e.from
        const toName = nodeLabelById.get(e.to) ?? subgraphMap.get(e.to)?.title ?? e.to
        return (
          e.label.toLowerCase().includes(normalizedSearch) ||
          fromName.toLowerCase().includes(normalizedSearch) ||
          toName.toLowerCase().includes(normalizedSearch) ||
          e.from.toLowerCase().includes(normalizedSearch) ||
          e.to.toLowerCase().includes(normalizedSearch)
        )
      })
    : graph.edges

  const endpointOptions = [
    ...graph.nodes.map((n, idx) => {
      const compactLabel = n.label.replace(/\s*\n\s*/g, ' / ')
      return {
        value: n.id,
        label: `${idx + 1}. ${compactLabel || n.id}`
      }
    }),
    ...subgraphs.map((sg) => ({
      value: sg.id,
      label: `[分组] ${sg.title || sg.id}`
    }))
  ]

  const groupAssignOptions = [
    { value: '', label: '无分组' },
    ...subgraphs.map((sg) => ({
      value: sg.id,
      label: sg.title || sg.id
    }))
  ]

  const directionOptions: Array<{ value: FlowDirection; label: string }> = [
    { value: 'LR', label: '横向 →' },
    { value: 'TD', label: '纵向 ↓' },
    ...(graph.direction === 'RL' ? [{ value: 'RL' as const, label: '反向 ←' }] : []),
    ...(graph.direction === 'BT' ? [{ value: 'BT' as const, label: '自下 ↑' }] : [])
  ]

  const handleAddStep = (fromNodeId?: string, targetSubgraphId?: string) => {
    commit((g) => {
      const id = nextFlowNodeId(g.nodes)
      const prev = fromNodeId
        ? g.nodes.find((n) => n.id === fromNodeId)
        : targetSubgraphId
          ? [...g.nodes].reverse().find((n) => n.subgraphId === targetSubgraphId)
          : g.nodes[g.nodes.length - 1]
      const assignedGroup = targetSubgraphId ?? prev?.subgraphId
      const newNode: FlowNode = {
        id,
        label: `步骤 ${g.nodes.length + 1}`,
        shape: 'process',
        color: 'default',
        ...(assignedGroup ? { subgraphId: assignedGroup } : {})
      }
      if (fromNodeId && prev) {
        const idx = g.nodes.findIndex((n) => n.id === fromNodeId)
        g.nodes.splice(idx + 1, 0, newNode)
      } else {
        g.nodes.push(newNode)
      }
      if (prev) {
        g.edges.push({
          id: nextFlowEdgeId(g.edges),
          from: prev.id,
          to: id,
          label: prev.shape === 'decision' ? '分支' : ''
        })
      }
    })
  }

  const handleAddDecisionBranch = () => {
    commit((g) => {
      const prev = g.nodes[g.nodes.length - 1]
      const inheritedGroup = prev?.subgraphId
      const condId = nextFlowNodeId(g.nodes)
      const condNode: FlowNode = {
        id: condId,
        label: '是否通过？',
        shape: 'decision',
        color: 'amber',
        ...(inheritedGroup ? { subgraphId: inheritedGroup } : {})
      }
      g.nodes.push(condNode)
      if (prev) {
        g.edges.push({ id: nextFlowEdgeId(g.edges), from: prev.id, to: condId, label: '' })
      }
      const yesId = nextFlowNodeId(g.nodes)
      g.nodes.push({
        id: yesId,
        label: '执行通过方案',
        shape: 'process',
        color: 'green',
        ...(inheritedGroup ? { subgraphId: inheritedGroup } : {})
      })
      const noId = nextFlowNodeId(g.nodes)
      g.nodes.push({
        id: noId,
        label: '退回修改',
        shape: 'note',
        color: 'rose',
        ...(inheritedGroup ? { subgraphId: inheritedGroup } : {})
      })
      g.edges.push({ id: nextFlowEdgeId(g.edges), from: condId, to: yesId, label: '是' })
      g.edges.push({ id: nextFlowEdgeId(g.edges), from: condId, to: noId, label: '否', dashed: true })
    })
  }

  const handleAddSubgraph = () => {
    commit((g) => {
      const existing = g.subgraphs ?? []
      const id = nextFlowSubgraphId(existing, g.nodes)
      const sg: FlowSubgraph = { id, title: `模块分组 ${existing.length + 1}` }
      g.subgraphs = [...existing, sg]
    })
    setGroupsExpanded(true)
  }

  const handleDeleteSubgraph = (sgId: string) => {
    commit((g) => {
      const target = g.subgraphs?.find((s) => s.id === sgId)
      const parentId = target?.parentId
      g.subgraphs = (g.subgraphs ?? [])
        .filter((s) => s.id !== sgId)
        .map((s) => (s.parentId === sgId ? { ...s, ...(parentId ? { parentId } : { parentId: undefined }) } : s))
      if (g.subgraphs.length === 0) delete g.subgraphs
      // Keep member nodes intact and lift them to parent group or top-level
      for (const n of g.nodes) {
        if (n.subgraphId === sgId) {
          if (parentId) n.subgraphId = parentId
          else delete n.subgraphId
        }
      }
      g.edges = g.edges.filter((e) => e.from !== sgId && e.to !== sgId)
    })
  }

  const handleMoveNode = (nodeId: string, delta: -1 | 1) => {
    const index = graph.nodes.findIndex((n) => n.id === nodeId)
    const targetIdx = index + delta
    if (index === -1 || targetIdx < 0 || targetIdx >= graph.nodes.length) return
    commit((g) => {
      const [item] = g.nodes.splice(index, 1)
      g.nodes.splice(targetIdx, 0, item)
    })
  }

  const handleDeleteNode = (nodeId: string) => {
    commit((g) => {
      g.nodes = g.nodes.filter((n) => n.id !== nodeId)
      g.edges = g.edges.filter((e) => e.from !== nodeId && e.to !== nodeId)
    })
  }

  const handleAddEdge = () => {
    if (graph.nodes.length < 2) return
    commit((g) => {
      const from = g.nodes[0].id
      const to = g.nodes[g.nodes.length - 1].id
      g.edges.push({ id: nextFlowEdgeId(g.edges), from, to, label: '' })
    })
    setEdgesExpanded(true)
    if (effectiveTab === 'nodes' || effectiveTab === 'groups') setSectionTab('all')
  }

  const handleUpdateEdge = (edgeId: string, patch: Partial<FlowEdge>) => {
    commit((g) => {
      const target = g.edges.find((e) => e.id === edgeId)
      if (!target) return
      Object.assign(target, patch)
      if (patch.style !== undefined) {
        if (patch.style === 'dashed') {
          target.dashed = true
          delete target.style
        } else if (patch.style === 'solid') {
          delete target.dashed
          delete target.style
        } else {
          delete target.dashed
          target.style = 'thick'
        }
      }
      if (patch.arrow === 'arrow') {
        delete target.arrow
      }
    })
  }

  const activeColorNode = colorPicker ? graph.nodes.find((n) => n.id === colorPicker.nodeId) : null

  return (
    <div className={`space-y-3 ${compact ? '' : 'p-3.5'}`}>
      {/* Top Visual Quick Bar: Direction + Templates + AI + Quick Add */}
      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl<FlowDirection>
          size="sm"
          label="排列方向"
          value={graph.direction}
          onChange={(direction) =>
            commit((g) => {
              g.direction = direction
            })
          }
          options={directionOptions}
        />

        <Button
          ref={tplBtnRef}
          size="sm"
          variant="secondary"
          icon={<Sparkles className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />}
          onClick={() => setTplOpen((v) => !v)}
        >
          <span>场景模板</span>
          <ChevronDown className="w-3 h-3 opacity-70" strokeWidth={1.75} />
        </Button>

        <Popover
          open={tplOpen}
          anchorEl={tplBtnRef.current}
          onClose={() => setTplOpen(false)}
          align="left"
          widthClass="w-64"
          label="选择流程场景模板"
        >
          <div className="p-1.5 space-y-0.5">
            <div className="px-2 py-1 text-caption font-medium text-tertiary">
              点击直接套用（可随时修改）
            </div>
            {NON_IT_FLOW_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                data-composite-row
                onClick={() => {
                  onChange(serializeFlowchartToMermaid(preset.graph))
                  setTplOpen(false)
                }}
                className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-subtle transition-colors"
              >
                <div className="text-footnote font-semibold text-primary">{preset.label}</div>
                <div className="text-caption text-tertiary truncate">{preset.description}</div>
              </button>
            ))}
          </div>
        </Popover>

        <Button
          ref={aiGenBtnRef}
          size="sm"
          variant="secondary"
          icon={<Wand2 className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />}
          onClick={() => {
            setAiGenError('')
            setAiGenConfirmPending(null)
            setAiGenOpen((v) => !v)
          }}
        >
          <span>AI 生成</span>
        </Button>

        <Popover
          open={aiGenOpen}
          anchorEl={aiGenBtnRef.current}
          onClose={() => {
            if (!aiGenBusy) setAiGenOpen(false)
          }}
          align="left"
          widthClass="w-80"
          label="一句话 AI 生成流程图"
        >
          <div className="p-3 space-y-2.5">
            <div className="text-footnote font-semibold text-primary flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
              <span>一句话生成流程图</span>
            </div>
            <textarea
              rows={3}
              value={aiGenPrompt}
              onChange={(e) => setAiGenPrompt(e.target.value)}
              onKeyDown={async (e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && aiGenPrompt.trim() && !aiGenBusy) {
                  e.preventDefault()
                  setAiGenBusy(true)
                  setAiGenError('')
                  const res = await generateAiFlowchartFromText(aiGenPrompt)
                  setAiGenBusy(false)
                  if (!res.ok) {
                    setAiGenError(res.error)
                    return
                  }
                  if (graph.nodes.length > 0) {
                    setAiGenConfirmPending({
                      mermaid: res.mermaid,
                      nextCount: res.graph.nodes.length
                    })
                  } else {
                    onChange(res.mermaid)
                    setAiGenPrompt('')
                    setAiGenOpen(false)
                  }
                }
              }}
              placeholder="例如：员工请假：提交申请 → 主管审批 → 超过 3 天找总监 → 人事备案，不通过退回修改"
              className="w-full px-2.5 py-2 rounded-lg bg-window border border-separator text-caption text-primary placeholder:text-tertiary focus:outline-none focus:border-accent/60 resize-none leading-relaxed select-text"
            />
            {aiGenError && <div className="text-caption text-danger">{aiGenError}</div>}
            {aiGenConfirmPending ? (
              <div className="rounded-lg border border-warning/40 bg-warning-soft/50 p-2 space-y-2 text-caption">
                <div className="text-primary">
                  将替换当前 <strong>{graph.nodes.length}</strong> 个节点为 AI 生成的{' '}
                  <strong>{aiGenConfirmPending.nextCount}</strong> 个节点，确认替换？
                </div>
                <div className="flex items-center justify-end gap-1.5">
                  <Button size="xs" variant="plain" onClick={() => setAiGenConfirmPending(null)}>
                    取消
                  </Button>
                  <Button
                    size="xs"
                    variant="primary"
                    onClick={() => {
                      onChange(aiGenConfirmPending.mermaid)
                      setAiGenConfirmPending(null)
                      setAiGenPrompt('')
                      setAiGenOpen(false)
                    }}
                  >
                    确认替换
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <span className="text-caption text-tertiary">⌘↵ 生成</span>
                <div className="flex items-center gap-1.5">
                  <Button size="xs" variant="plain" onClick={() => setAiGenOpen(false)}>
                    取消
                  </Button>
                  <Button
                    size="xs"
                    variant="primary"
                    loading={aiGenBusy}
                    disabled={!aiGenPrompt.trim()}
                    onClick={async () => {
                      setAiGenBusy(true)
                      setAiGenError('')
                      const res = await generateAiFlowchartFromText(aiGenPrompt)
                      setAiGenBusy(false)
                      if (!res.ok) {
                        setAiGenError(res.error)
                        return
                      }
                      if (graph.nodes.length > 0) {
                        setAiGenConfirmPending({
                          mermaid: res.mermaid,
                          nextCount: res.graph.nodes.length
                        })
                      } else {
                        onChange(res.mermaid)
                        setAiGenPrompt('')
                        setAiGenOpen(false)
                      }
                    }}
                  >
                    生成流程图
                  </Button>
                </div>
              </div>
            )}
          </div>
        </Popover>

        <div className="flex items-center gap-1.5 ml-auto flex-wrap">
          <Button
            size="sm"
            variant="secondary"
            icon={<Plus className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => handleAddStep()}
          >
            添加步骤
          </Button>
          <Button
            size="sm"
            variant="secondary"
            icon={<GitBranch className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={handleAddDecisionBranch}
          >
            判断分支
          </Button>
          <Button
            size="sm"
            variant="secondary"
            icon={<FolderPlus className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={handleAddSubgraph}
          >
            分组
          </Button>
        </div>
      </div>

      {/* Calm preservation banner for complex pasted Mermaid directives */}
      {hasAdvancedPreserved && (
        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-separator bg-sidebar/70 text-caption text-secondary">
          <span className="truncate">
            已无损保留原图的高级样式与指令（classDef / style / linkStyle 等），可视化编辑不会丢失。
          </span>
          {onSwitchToSource && (
            <Button size="xs" variant="plain" onClick={onSwitchToSource} className="shrink-0">
              查看源码
            </Button>
          )}
        </div>
      )}

      {/* Search & Section Filter Bar for complex / multi-group flowcharts */}
      {showFilterBar && (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <SegmentedControl<BuilderSectionTab>
            size="sm"
            label="视图筛选"
            value={effectiveTab}
            onChange={setSectionTab}
            options={[
              { value: 'all', label: '全部' },
              { value: 'nodes', label: `节点 ${graph.nodes.length}` },
              { value: 'edges', label: `连线 ${graph.edges.length}` },
              ...(subgraphs.length > 0
                ? [{ value: 'groups' as const, label: `分组 ${subgraphs.length}` }]
                : [])
            ]}
          />
          <div className="relative flex-1 min-w-[140px] max-w-[240px] ml-auto">
            <Search
              className="w-3.5 h-3.5 text-tertiary absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <input
              type="text"
              aria-label="筛选节点或连线"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索节点、分组或连线…"
              className="w-full h-7 pl-7 pr-6 rounded-lg border border-separator bg-sidebar/60 text-caption text-primary placeholder:text-tertiary focus:outline-none focus:border-accent/60 select-text"
            />
            {searchQuery && (
              <IconButton
                size="xs"
                label="清除筛选"
                className="absolute right-1 top-1/2 -translate-y-1/2"
                onClick={() => setSearchQuery('')}
              >
                <X className="w-3 h-3" strokeWidth={1.75} />
              </IconButton>
            )}
          </div>
        </div>
      )}

      {/* Section 0: Subgraphs / Groups (only rendered when groups exist) */}
      {subgraphs.length > 0 && (effectiveTab === 'all' || effectiveTab === 'groups') && (
        <section className="space-y-1.5">
          <div className="flex items-center justify-between px-0.5">
            <Button
              size="xs"
              variant="plain"
              className="-ml-1.5 gap-1 text-caption font-semibold text-secondary"
              onClick={() => setGroupsExpanded((v) => !v)}
            >
              <Layers className="w-3.5 h-3.5 text-tertiary" strokeWidth={1.75} />
              <span>子图分组</span>
              <span className="tabular-nums text-tertiary">({subgraphs.length})</span>
              <ChevronDown
                className={`w-3 h-3 text-tertiary transition-transform ${groupsExpanded ? 'rotate-180' : ''}`}
                strokeWidth={1.75}
              />
            </Button>
            <Button
              size="xs"
              variant="plain"
              icon={<Plus className="w-3 h-3" strokeWidth={1.75} />}
              onClick={handleAddSubgraph}
            >
              新增分组
            </Button>
          </div>

          {groupsExpanded && (
            <div className="space-y-1.5">
              {subgraphs.map((sg) => {
                const memberCount = graph.nodes.filter((n) => n.subgraphId === sg.id).length
                const parentTitle = sg.parentId ? subgraphMap.get(sg.parentId)?.title : undefined
                return (
                  <div
                    key={sg.id}
                    className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 px-2 py-1.5 rounded-lg border border-separator bg-sidebar/50"
                  >
                    <span
                      className="px-1.5 py-0.5 rounded-md bg-subtle text-caption font-mono text-tertiary shrink-0 max-w-[84px] truncate"
                      title={`分组 ID：${sg.id}`}
                    >
                      {sg.id}
                    </span>

                    <TextField
                      controlSize="sm"
                      aria-label={`分组 ${sg.id} 名称`}
                      className="flex-1 min-w-[120px]"
                      value={sg.title}
                      placeholder="分组标题…"
                      onChange={(e) =>
                        commit((g) => {
                          const t = g.subgraphs?.find((item) => item.id === sg.id)
                          if (t) t.title = e.target.value
                        })
                      }
                    />

                    {parentTitle && (
                      <span
                        className="text-caption text-tertiary shrink-0 hidden md:inline max-w-[96px] truncate"
                        title={`上级分组：${parentTitle}`}
                      >
                        ↳ {parentTitle}
                      </span>
                    )}

                    <DropdownSelect
                      size="sm"
                      ariaLabel={`分组 ${sg.title} 排列方向`}
                      className="w-24 shrink-0"
                      value={sg.direction ?? ''}
                      options={GROUP_DIRECTION_OPTIONS}
                      onChange={(val) =>
                        commit((g) => {
                          const t = g.subgraphs?.find((item) => item.id === sg.id)
                          if (!t) return
                          if (val) t.direction = val as FlowDirection
                          else delete t.direction
                        })
                      }
                    />

                    <span className="text-caption text-tertiary tabular-nums shrink-0 px-1">
                      {memberCount} 步
                    </span>

                    <IconButton
                      size="xs"
                      label={`在分组「${sg.title}」内添加步骤`}
                      onClick={() => handleAddStep(undefined, sg.id)}
                    >
                      <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </IconButton>

                    <IconButton
                      size="xs"
                      danger
                      label={`移除分组「${sg.title}」（保留内部节点）`}
                      onClick={() => handleDeleteSubgraph(sg.id)}
                    >
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </IconButton>
                  </div>
                )
              })}
            </div>
          )}
        </section>
      )}

      {/* Section 1: Nodes / Steps */}
      {(effectiveTab === 'all' || effectiveTab === 'nodes') && (
        <section className={`space-y-1.5 ${subgraphs.length > 0 && effectiveTab === 'all' ? 'pt-1 border-t border-hairline' : ''}`}>
          <div className="flex items-center justify-between px-0.5">
            <span className="text-caption font-semibold text-secondary">
              步骤与节点 ·{' '}
              <span className="tabular-nums text-tertiary">
                {normalizedSearch
                  ? `${filteredNodes.length}/${graph.nodes.length}`
                  : graph.nodes.length}
              </span>
            </span>
            <span className="text-caption text-tertiary">修改文字、形状与连线后实时预览</span>
          </div>

          {graph.nodes.length === 0 ? (
            <div className="rounded-lg border border-dashed border-separator bg-sidebar px-3 py-4 text-center text-caption text-tertiary">
              还没有节点，点击上方「添加步骤」或「场景模板」开始绘制
            </div>
          ) : filteredNodes.length === 0 ? (
            <div className="rounded-lg border border-dashed border-separator bg-sidebar px-3 py-3 text-center text-caption text-tertiary">
              没有匹配「{searchQuery}」的节点
            </div>
          ) : (
            <div className="space-y-1.5">
              {filteredNodes.map((node) => {
                const index = graph.nodes.findIndex((n) => n.id === node.id)
                const colorMeta = getFlowColorMeta(node.color)
                const isMultiline = node.label.includes('\n')
                return (
                  <div
                    key={node.id}
                    className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 px-2 py-1.5 rounded-lg border border-separator bg-sidebar/60 hover:border-separator-strong transition-colors"
                  >
                    <span
                      className="w-5 text-center text-caption font-mono text-tertiary tabular-nums shrink-0"
                      title={`节点 ID：${node.id}${node.className ? ` (:::${node.className})` : ''}`}
                    >
                      {index + 1}
                    </span>

                    <DropdownSelect
                      size="sm"
                      ariaLabel={`节点 ${index + 1} 形状`}
                      className="w-24 shrink-0"
                      value={node.shape}
                      options={FLOW_NODE_SHAPE_META.map((s) => ({ value: s.value, label: s.label }))}
                      onChange={(v) =>
                        commit((g) => {
                          const t = g.nodes.find((n) => n.id === node.id)
                          if (t) {
                            t.shape = v as FlowNodeShape
                            delete t.shapeVariant
                          }
                        })
                      }
                    />

                    {isMultiline ? (
                      <textarea
                        rows={Math.min(3, node.label.split('\n').length)}
                        aria-label={`节点 ${index + 1} 内容`}
                        value={node.label}
                        placeholder="输入步骤名称…"
                        onChange={(e) =>
                          commit((g) => {
                            const t = g.nodes.find((n) => n.id === node.id)
                            if (t) t.label = e.target.value
                          })
                        }
                        className="flex-1 min-w-[120px] px-2.5 py-1 rounded-lg bg-window border border-separator text-footnote text-primary placeholder:text-tertiary focus:outline-none focus:border-accent/60 resize-none leading-snug select-text"
                      />
                    ) : (
                      <TextField
                        controlSize="sm"
                        aria-label={`节点 ${index + 1} 内容`}
                        className="flex-1 min-w-[120px]"
                        value={node.label}
                        placeholder="输入步骤名称…"
                        onChange={(e) =>
                          commit((g) => {
                            const t = g.nodes.find((n) => n.id === node.id)
                            if (t) t.label = e.target.value
                          })
                        }
                      />
                    )}

                    {subgraphs.length > 0 && (
                      <DropdownSelect
                        size="sm"
                        ariaLabel={`节点 ${index + 1} 所属分组`}
                        className="w-28 shrink-0"
                        value={node.subgraphId ?? ''}
                        options={groupAssignOptions}
                        onChange={(val) =>
                          commit((g) => {
                            const t = g.nodes.find((n) => n.id === node.id)
                            if (!t) return
                            if (val) t.subgraphId = val
                            else delete t.subgraphId
                          })
                        }
                      />
                    )}

                    <IconButton
                      size="xs"
                      label={
                        node.customStyle
                          ? '节点配色（当前保留源码自定义样式，点击可改用预设色）'
                          : `节点配色（当前：${colorMeta.label}）`
                      }
                      onClick={(e) =>
                        setColorPicker((cur) =>
                          cur?.nodeId === node.id
                            ? null
                            : { nodeId: node.id, anchor: e.currentTarget }
                        )
                      }
                    >
                      <span
                        className={`w-3.5 h-3.5 rounded-full border shrink-0 ${
                          node.customStyle
                            ? 'border-accent ring-1 ring-accent/40'
                            : 'border-separator-strong'
                        }`}
                        style={{ backgroundColor: colorMeta.dot }}
                        aria-hidden="true"
                      />
                    </IconButton>

                    <div className="flex items-center gap-0.5 shrink-0">
                      <IconButton
                        size="xs"
                        label="在此步骤后追加下一步"
                        onClick={() => handleAddStep(node.id)}
                      >
                        <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </IconButton>
                      <IconButton
                        size="xs"
                        label="上移"
                        disabled={index <= 0}
                        onClick={() => handleMoveNode(node.id, -1)}
                      >
                        <ArrowUp className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </IconButton>
                      <IconButton
                        size="xs"
                        label="下移"
                        disabled={index >= graph.nodes.length - 1}
                        onClick={() => handleMoveNode(node.id, 1)}
                      >
                        <ArrowDown className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </IconButton>
                      <IconButton
                        size="xs"
                        danger
                        label={`删除节点 ${node.label}`}
                        disabled={graph.nodes.length <= 1}
                        onClick={() => handleDeleteNode(node.id)}
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </IconButton>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>
      )}

      {/* Section 2: Edges / Connections */}
      {(effectiveTab === 'all' || effectiveTab === 'edges') && (
        <section className={`space-y-1.5 ${effectiveTab === 'all' ? 'pt-1 border-t border-hairline' : ''}`}>
          <div className="flex items-center justify-between px-0.5">
            <Button
              size="xs"
              variant="plain"
              className="-ml-1.5 gap-1 text-caption font-semibold text-secondary"
              onClick={() => setEdgesExpanded((v) => !v)}
            >
              <Link2 className="w-3.5 h-3.5 text-tertiary" strokeWidth={1.75} />
              <span>连线与分支条件</span>
              <span className="tabular-nums text-tertiary">
                (
                {normalizedSearch
                  ? `${filteredEdges.length}/${graph.edges.length}`
                  : graph.edges.length}
                )
              </span>
              <ChevronDown
                className={`w-3 h-3 text-tertiary transition-transform ${edgesExpanded ? 'rotate-180' : ''}`}
                strokeWidth={1.75}
              />
            </Button>
            <Button
              size="xs"
              variant="plain"
              disabled={graph.nodes.length < 2}
              icon={<Plus className="w-3 h-3" strokeWidth={1.75} />}
              onClick={handleAddEdge}
            >
              添加连线
            </Button>
          </div>

          {edgesExpanded && filteredEdges.length === 0 && normalizedSearch && (
            <div className="rounded-lg border border-dashed border-separator bg-sidebar px-3 py-3 text-center text-caption text-tertiary">
              没有匹配「{searchQuery}」的连线
            </div>
          )}

          {edgesExpanded && filteredEdges.length > 0 && (
            <div className="space-y-1.5">
              {filteredEdges.map((edge, idx) => {
                const edgeStyle = getFlowEdgeStyle(edge)
                const edgeArrow: FlowEdgeArrow = edge.arrow ?? 'arrow'
                return (
                  <div
                    key={edge.id}
                    className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 px-2 py-1.5 rounded-lg border border-separator bg-sidebar/40"
                  >
                    <DropdownSelect
                      size="sm"
                      ariaLabel={`连线 ${idx + 1} 起点`}
                      className="flex-1 min-w-[100px]"
                      value={edge.from}
                      options={endpointOptions}
                      onChange={(from) => handleUpdateEdge(edge.id, { from })}
                    />

                    <IconButton
                      size="xs"
                      label={EDGE_ARROW_TITLE[edgeArrow]}
                      onClick={() =>
                        handleUpdateEdge(edge.id, { arrow: EDGE_ARROW_CYCLE[edgeArrow] })
                      }
                    >
                      {edgeArrow === 'bi' ? (
                        <ArrowLeftRight className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                      ) : edgeArrow === 'open' ? (
                        <Minus className="w-3.5 h-3.5 text-tertiary" strokeWidth={1.75} />
                      ) : (
                        <ArrowRight className="w-3.5 h-3.5 text-tertiary" strokeWidth={1.75} />
                      )}
                    </IconButton>

                    <TextField
                      controlSize="sm"
                      aria-label={`连线 ${idx + 1} 条件文字`}
                      className="w-20 sm:w-24 shrink-0"
                      value={edge.label}
                      placeholder="条件(选填)"
                      onChange={(e) => handleUpdateEdge(edge.id, { label: e.target.value })}
                    />

                    <DropdownSelect
                      size="sm"
                      ariaLabel={`连线 ${idx + 1} 终点`}
                      className="flex-1 min-w-[100px]"
                      value={edge.to}
                      options={endpointOptions}
                      onChange={(to) => handleUpdateEdge(edge.id, { to })}
                    />

                    <Button
                      size="xs"
                      variant="plain"
                      pressed={edgeStyle !== 'solid'}
                      title={`当前为${EDGE_STYLE_LABEL[edgeStyle]}，点击切换为${EDGE_STYLE_LABEL[EDGE_STYLE_CYCLE[edgeStyle]]}`}
                      onClick={() =>
                        handleUpdateEdge(edge.id, { style: EDGE_STYLE_CYCLE[edgeStyle] })
                      }
                    >
                      {EDGE_STYLE_LABEL[edgeStyle]}
                    </Button>

                    <IconButton
                      size="xs"
                      danger
                      label={`删除连线 ${idx + 1}`}
                      onClick={() =>
                        commit((g) => {
                          g.edges = g.edges.filter((e) => e.id !== edge.id)
                        })
                      }
                    >
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </IconButton>
                  </div>
                )
              })}
            </div>
          )}
        </section>
      )}

      {/* Node Color Popover */}
      <Popover
        open={Boolean(colorPicker && activeColorNode)}
        anchorEl={colorPicker?.anchor ?? null}
        onClose={() => setColorPicker(null)}
        align="right"
        widthClass="w-48"
        label="节点颜色"
      >
        {activeColorNode && (
          <div className="p-2 space-y-1.5">
            {activeColorNode.customStyle && (
              <div className="px-2 py-1 rounded-md bg-subtle text-caption text-secondary">
                当前使用源码自定义样式，选择下方预设将覆盖它
              </div>
            )}
            <div className="grid grid-cols-3 gap-1">
              {FLOW_NODE_COLOR_META.map((c) => {
                const active = !activeColorNode.customStyle && activeColorNode.color === c.value
                return (
                  <button
                    key={c.value}
                    type="button"
                    data-composite-row
                    aria-pressed={active}
                    onClick={() => {
                      commit((g) => {
                        const t = g.nodes.find((n) => n.id === activeColorNode.id)
                        if (t) {
                          t.color = c.value as FlowNodeColor
                          delete t.customStyle
                        }
                      })
                      setColorPicker(null)
                    }}
                    className={`flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-caption transition-colors ${
                      active
                        ? 'bg-accent-soft text-accent font-medium'
                        : 'text-primary hover:bg-subtle'
                    }`}
                  >
                    <span
                      className="w-3 h-3 rounded-full shrink-0 border border-separator-strong"
                      style={{ backgroundColor: c.dot }}
                      aria-hidden="true"
                    />
                    <span>{c.label}</span>
                  </button>
                )
              })}
            </div>
          </div>
        )}
      </Popover>
    </div>
  )
}
