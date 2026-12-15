import React, { useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  Code2,
  GitBranch,
  Link2,
  Plus,
  Sparkles,
  Trash2,
  Wand2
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
  nextFlowEdgeId,
  nextFlowNodeId,
  NON_IT_FLOW_PRESETS,
  parseMermaidFlowchart,
  serializeFlowchartToMermaid,
  type FlowDirection,
  type FlowEdge,
  type FlowGraph,
  type FlowNode,
  type FlowNodeColor,
  type FlowNodeShape
} from '../../utils/flowchartCodec'

interface FlowchartVisualBuilderProps {
  code: string
  onChange: (nextCode: string) => void
  onSwitchToSource?: () => void
  compact?: boolean
}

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
  const [aiGenConfirmPending, setAiGenConfirmPending] = useState<{ mermaid: string; nextCount: number } | null>(null)
  const [colorPicker, setColorPicker] = useState<{ nodeId: string; anchor: HTMLElement } | null>(null)
  const [edgesExpanded, setEdgesExpanded] = useState(true)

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
          title="当前为高级图表类型"
          description="时序图、甘特图、思维导图或含子图的流程图请使用源码编辑，或一键切换为可视化流程图模板。"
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

  const nodeOptions = graph.nodes.map((n, idx) => ({
    value: n.id,
    label: `${idx + 1}. ${n.label || n.id}`
  }))

  const handleAddStep = (fromNodeId?: string) => {
    commit((g) => {
      const id = nextFlowNodeId(g.nodes)
      const prev = fromNodeId
        ? g.nodes.find((n) => n.id === fromNodeId)
        : g.nodes[g.nodes.length - 1]
      const newNode: FlowNode = {
        id,
        label: `步骤 ${g.nodes.length + 1}`,
        shape: 'process',
        color: 'default'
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
      const condId = nextFlowNodeId(g.nodes)
      const condNode: FlowNode = {
        id: condId,
        label: '是否通过？',
        shape: 'decision',
        color: 'amber'
      }
      g.nodes.push(condNode)
      if (prev) {
        g.edges.push({ id: nextFlowEdgeId(g.edges), from: prev.id, to: condId, label: '' })
      }
      const yesId = nextFlowNodeId(g.nodes)
      g.nodes.push({ id: yesId, label: '执行通过方案', shape: 'process', color: 'green' })
      const noId = nextFlowNodeId(g.nodes)
      g.nodes.push({ id: noId, label: '退回修改', shape: 'note', color: 'rose' })
      g.edges.push({ id: nextFlowEdgeId(g.edges), from: condId, to: yesId, label: '是' })
      g.edges.push({ id: nextFlowEdgeId(g.edges), from: condId, to: noId, label: '否', dashed: true })
    })
  }

  const handleMoveNode = (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta
    if (targetIdx < 0 || targetIdx >= graph.nodes.length) return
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
  }

  const handleUpdateEdge = (edgeId: string, patch: Partial<FlowEdge>) => {
    commit((g) => {
      const target = g.edges.find((e) => e.id === edgeId)
      if (target) Object.assign(target, patch)
    })
  }

  const activeColorNode = colorPicker ? graph.nodes.find((n) => n.id === colorPicker.nodeId) : null

  return (
    <div className={`space-y-3 ${compact ? '' : 'p-3.5'}`}>
      {/* Top Visual Quick Bar: Direction + Everyday Templates + Quick Add */}
      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl<FlowDirection>
          size="sm"
          label="排列方向"
          value={graph.direction}
          onChange={(direction) => commit((g) => { g.direction = direction })}
          options={[
            { value: 'LR', label: '横向 →' },
            { value: 'TD', label: '纵向 ↓' }
          ]}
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
            <div className="px-2 py-1 text-caption font-medium text-tertiary">点击直接套用（可随时修改）</div>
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
                  <Button
                    size="xs"
                    variant="plain"
                    onClick={() => setAiGenConfirmPending(null)}
                  >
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
            添加判断分支
          </Button>
        </div>
      </div>

      {/* Section 1: Nodes / Steps */}
      <section className="space-y-1.5">
        <div className="flex items-center justify-between px-0.5">
          <span className="text-caption font-semibold text-secondary">
            步骤与节点 · <span className="tabular-nums text-tertiary">{graph.nodes.length}</span>
          </span>
          <span className="text-caption text-tertiary">修改文字与连线后实时预览</span>
        </div>

        {graph.nodes.length === 0 ? (
          <div className="rounded-lg border border-dashed border-separator bg-sidebar px-3 py-4 text-center text-caption text-tertiary">
            还没有节点，点击上方「添加步骤」或「场景模板」开始绘制
          </div>
        ) : (
          <div className="space-y-1.5">
            {graph.nodes.map((node, index) => {
              const colorMeta = getFlowColorMeta(node.color)
              return (
                <div
                  key={node.id}
                  className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 px-2 py-1.5 rounded-lg border border-separator bg-sidebar/60 hover:border-separator-strong transition-colors"
                >
                  <span className="w-5 text-center text-caption font-mono text-tertiary tabular-nums shrink-0">
                    {index + 1}
                  </span>

                  <DropdownSelect
                    size="sm"
                    ariaLabel={`节点 ${index + 1} 形状`}
                    className="w-20 shrink-0"
                    value={node.shape}
                    options={FLOW_NODE_SHAPE_META.map((s) => ({ value: s.value, label: s.label }))}
                    onChange={(v) =>
                      commit((g) => {
                        const t = g.nodes.find((n) => n.id === node.id)
                        if (t) t.shape = v as FlowNodeShape
                      })
                    }
                  />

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

                  <IconButton
                    size="xs"
                    label={`节点配色（当前：${colorMeta.label}）`}
                    onClick={(e) =>
                      setColorPicker((cur) =>
                        cur?.nodeId === node.id ? null : { nodeId: node.id, anchor: e.currentTarget }
                      )
                    }
                  >
                    <span
                      className="w-3.5 h-3.5 rounded-full border border-separator-strong shrink-0"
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
                      disabled={index === 0}
                      onClick={() => handleMoveNode(index, -1)}
                    >
                      <ArrowUp className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </IconButton>
                    <IconButton
                      size="xs"
                      label="下移"
                      disabled={index === graph.nodes.length - 1}
                      onClick={() => handleMoveNode(index, 1)}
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

      {/* Section 2: Edges / Connections */}
      <section className="space-y-1.5 pt-1 border-t border-hairline">
        <div className="flex items-center justify-between px-0.5">
          <Button
            size="xs"
            variant="plain"
            className="-ml-1.5 gap-1 text-caption font-semibold text-secondary"
            onClick={() => setEdgesExpanded((v) => !v)}
          >
            <Link2 className="w-3.5 h-3.5 text-tertiary" strokeWidth={1.75} />
            <span>连线与分支条件</span>
            <span className="tabular-nums text-tertiary">({graph.edges.length})</span>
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

        {edgesExpanded && graph.edges.length > 0 && (
          <div className="space-y-1.5">
            {graph.edges.map((edge, idx) => (
              <div
                key={edge.id}
                className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 px-2 py-1.5 rounded-lg border border-separator bg-sidebar/40"
              >
                <DropdownSelect
                  size="sm"
                  ariaLabel={`连线 ${idx + 1} 起点`}
                  className="flex-1 min-w-[100px]"
                  value={edge.from}
                  options={nodeOptions}
                  onChange={(from) => handleUpdateEdge(edge.id, { from })}
                />
                <ArrowRight className="w-3.5 h-3.5 text-tertiary shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <TextField
                  controlSize="sm"
                  aria-label={`连线 ${idx + 1} 条件文字`}
                  className="w-20 sm:w-24 shrink-0"
                  value={edge.label}
                  placeholder="条件(选填)"
                  onChange={(e) => handleUpdateEdge(edge.id, { label: e.target.value })}
                />
                <ArrowRight className="w-3.5 h-3.5 text-tertiary shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <DropdownSelect
                  size="sm"
                  ariaLabel={`连线 ${idx + 1} 终点`}
                  className="flex-1 min-w-[100px]"
                  value={edge.to}
                  options={nodeOptions}
                  onChange={(to) => handleUpdateEdge(edge.id, { to })}
                />
                <Button
                  size="xs"
                  variant="plain"
                  pressed={Boolean(edge.dashed)}
                  title={edge.dashed ? '当前为虚线，点击改为实线' : '当前为实线，点击改为虚线'}
                  onClick={() => handleUpdateEdge(edge.id, { dashed: !edge.dashed })}
                >
                  {edge.dashed ? '虚线' : '实线'}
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
            ))}
          </div>
        )}
      </section>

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
          <div className="p-2 grid grid-cols-3 gap-1">
            {FLOW_NODE_COLOR_META.map((c) => {
              const active = activeColorNode.color === c.value
              return (
                <button
                  key={c.value}
                  type="button"
                  data-composite-row
                  aria-pressed={active}
                  onClick={() => {
                    commit((g) => {
                      const t = g.nodes.find((n) => n.id === activeColorNode.id)
                      if (t) t.color = c.value as FlowNodeColor
                    })
                    setColorPicker(null)
                  }}
                  className={`flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-caption transition-colors ${
                    active ? 'bg-accent-soft text-accent font-medium' : 'text-primary hover:bg-subtle'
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
        )}
      </Popover>
    </div>
  )
}
