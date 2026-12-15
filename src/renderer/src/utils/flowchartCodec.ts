// 面向非 IT 用户的流程图双向编解码器：在可视化节点/连线模型与标准 Mermaid flowchart 语法之间无损互转。

export type FlowDirection = 'LR' | 'TD'
export type FlowNodeShape = 'start' | 'process' | 'decision' | 'note'
export type FlowNodeColor = 'default' | 'blue' | 'green' | 'amber' | 'rose' | 'purple'

export interface FlowNode {
  id: string
  label: string
  shape: FlowNodeShape
  color: FlowNodeColor
}

export interface FlowEdge {
  id: string
  from: string
  to: string
  label: string
  dashed?: boolean
}

export interface FlowGraph {
  direction: FlowDirection
  nodes: FlowNode[]
  edges: FlowEdge[]
}

export const FLOW_NODE_SHAPE_META: ReadonlyArray<{ value: FlowNodeShape; label: string }> = [
  { value: 'process', label: '步骤' },
  { value: 'decision', label: '判断' },
  { value: 'start', label: '起止' },
  { value: 'note', label: '圆角' }
]

export const FLOW_NODE_COLOR_META: ReadonlyArray<{
  value: FlowNodeColor
  label: string
  dot: string
  fill: string
  stroke: string
  text: string
}> = [
  { value: 'default', label: '默认', dot: '#94A3B8', fill: '', stroke: '', text: '' },
  { value: 'blue', label: '浅蓝', dot: '#3B82F6', fill: '#EFF6FF', stroke: '#60A5FA', text: '#1E3A8A' },
  { value: 'green', label: '翠绿', dot: '#10B981', fill: '#ECFDF5', stroke: '#34D399', text: '#065F46' },
  { value: 'amber', label: '暖橙', dot: '#F59E0B', fill: '#FFFBEB', stroke: '#FBBF24', text: '#78350F' },
  { value: 'rose', label: '玫红', dot: '#F43F5E', fill: '#FFF1F2', stroke: '#FB7185', text: '#881337' },
  { value: 'purple', label: '紫罗兰', dot: '#8B5CF6', fill: '#F5F3FF', stroke: '#A78BFA', text: '#4C1D95' }
]

const COLOR_BY_FILL = new Map<string, FlowNodeColor>(
  FLOW_NODE_COLOR_META.filter((c) => c.fill).map((c) => [c.fill.toUpperCase(), c.value])
)

const COLOR_META_MAP = new Map(FLOW_NODE_COLOR_META.map((c) => [c.value, c]))

export function getFlowColorMeta(color: FlowNodeColor) {
  return COLOR_META_MAP.get(color) ?? FLOW_NODE_COLOR_META[0]
}

export interface FlowPreset {
  id: string
  label: string
  description: string
  graph: FlowGraph
}

export const NON_IT_FLOW_PRESETS: readonly FlowPreset[] = [
  {
    id: 'approval',
    label: '审批决策',
    description: '申请 → 审批 → 通过或退回',
    graph: {
      direction: 'LR',
      nodes: [
        { id: 'N1', label: '提交申请', shape: 'start', color: 'blue' },
        { id: 'N2', label: '负责人审批', shape: 'decision', color: 'amber' },
        { id: 'N3', label: '执行落地', shape: 'process', color: 'green' },
        { id: 'N4', label: '修改后重提', shape: 'note', color: 'rose' },
        { id: 'N5', label: '流程归档', shape: 'start', color: 'default' }
      ],
      edges: [
        { id: 'e1', from: 'N1', to: 'N2', label: '' },
        { id: 'e2', from: 'N2', to: 'N3', label: '通过' },
        { id: 'e3', from: 'N2', to: 'N4', label: '退回', dashed: true },
        { id: 'e4', from: 'N4', to: 'N2', label: '重新提交', dashed: true },
        { id: 'e5', from: 'N3', to: 'N5', label: '' }
      ]
    }
  },
  {
    id: 'steps',
    label: '通用步骤',
    description: '线性推进的常规工作流',
    graph: {
      direction: 'LR',
      nodes: [
        { id: 'N1', label: '明确目标', shape: 'start', color: 'blue' },
        { id: 'N2', label: '准备资料', shape: 'process', color: 'default' },
        { id: 'N3', label: '推进执行', shape: 'process', color: 'default' },
        { id: 'N4', label: '验收复盘', shape: 'process', color: 'green' },
        { id: 'N5', label: '完成', shape: 'start', color: 'default' }
      ],
      edges: [
        { id: 'e1', from: 'N1', to: 'N2', label: '' },
        { id: 'e2', from: 'N2', to: 'N3', label: '' },
        { id: 'e3', from: 'N3', to: 'N4', label: '' },
        { id: 'e4', from: 'N4', to: 'N5', label: '' }
      ]
    }
  },
  {
    id: 'troubleshoot',
    label: '问题排查',
    description: '定位问题 → 分类处理 → 沉淀',
    graph: {
      direction: 'TD',
      nodes: [
        { id: 'N1', label: '发现问题', shape: 'start', color: 'rose' },
        { id: 'N2', label: '定位原因', shape: 'process', color: 'default' },
        { id: 'N3', label: '可快速修复？', shape: 'decision', color: 'amber' },
        { id: 'N4', label: '立即修复验证', shape: 'process', color: 'green' },
        { id: 'N5', label: '升级跨团队协同', shape: 'process', color: 'purple' },
        { id: 'N6', label: '复盘沉淀文档', shape: 'start', color: 'blue' }
      ],
      edges: [
        { id: 'e1', from: 'N1', to: 'N2', label: '' },
        { id: 'e2', from: 'N2', to: 'N3', label: '' },
        { id: 'e3', from: 'N3', to: 'N4', label: '是' },
        { id: 'e4', from: 'N3', to: 'N5', label: '否' },
        { id: 'e5', from: 'N4', to: 'N6', label: '' },
        { id: 'e6', from: 'N5', to: 'N6', label: '' }
      ]
    }
  },
  {
    id: 'collab',
    label: '跨部门协作',
    description: '需求发起 → 评估 → 对齐 → 交付',
    graph: {
      direction: 'LR',
      nodes: [
        { id: 'N1', label: '需求方发起', shape: 'start', color: 'blue' },
        { id: 'N2', label: '承接方评估', shape: 'process', color: 'default' },
        { id: 'N3', label: '排期对齐', shape: 'note', color: 'purple' },
        { id: 'N4', label: '交付确认', shape: 'start', color: 'green' }
      ],
      edges: [
        { id: 'e1', from: 'N1', to: 'N2', label: '' },
        { id: 'e2', from: 'N2', to: 'N3', label: '确认范围' },
        { id: 'e3', from: 'N3', to: 'N4', label: '按期验收' }
      ]
    }
  },
  {
    id: 'starter',
    label: '极简三步',
    description: '最简洁的起点，按需增减',
    graph: {
      direction: 'LR',
      nodes: [
        { id: 'N1', label: '开始', shape: 'start', color: 'blue' },
        { id: 'N2', label: '处理步骤', shape: 'process', color: 'default' },
        { id: 'N3', label: '完成', shape: 'start', color: 'green' }
      ],
      edges: [
        { id: 'e1', from: 'N1', to: 'N2', label: '' },
        { id: 'e2', from: 'N2', to: 'N3', label: '' }
      ]
    }
  }
]

export const DEFAULT_STARTER_FLOWCHART_CODE = serializeFlowchartToMermaid(
  NON_IT_FLOW_PRESETS.find((p) => p.id === 'starter')!.graph
)

function sanitizeLabel(raw: string): string {
  return raw.replace(/"/g, "'").replace(/\r?\n/g, ' ').trim() || '未命名'
}

function formatNodeToken(node: FlowNode): string {
  const safe = sanitizeLabel(node.label)
  switch (node.shape) {
    case 'start':
      return `${node.id}(["${safe}"])`
    case 'decision':
      return `${node.id}{"${safe}"}`
    case 'note':
      return `${node.id}("${safe}")`
    default:
      return `${node.id}["${safe}"]`
  }
}

function sanitizeEdgeLabel(raw: string): string {
  return raw.replace(/\|/g, '/').replace(/\r?\n/g, ' ').trim()
}

export function serializeFlowchartToMermaid(graph: FlowGraph): string {
  const lines: string[] = [`flowchart ${graph.direction}`]
  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]))

  for (const node of graph.nodes) {
    lines.push(`  ${formatNodeToken(node)}`)
  }

  for (const edge of graph.edges) {
    if (!nodeMap.has(edge.from) || !nodeMap.has(edge.to)) continue
    const label = sanitizeEdgeLabel(edge.label)
    if (edge.dashed) {
      lines.push(label ? `  ${edge.from} -. ${label} .-> ${edge.to}` : `  ${edge.from} -.-> ${edge.to}`)
    } else {
      lines.push(label ? `  ${edge.from} -->|${label}| ${edge.to}` : `  ${edge.from} --> ${edge.to}`)
    }
  }

  for (const node of graph.nodes) {
    if (node.color === 'default') continue
    const meta = getFlowColorMeta(node.color)
    if (meta.fill) {
      lines.push(`  style ${node.id} fill:${meta.fill},stroke:${meta.stroke},color:${meta.text}`)
    }
  }

  return lines.join('\n')
}

function unquote(raw: string): string {
  const t = raw.trim()
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1)
  }
  return t
}

interface ParsedNodeToken {
  id: string
  label?: string
  shape?: FlowNodeShape
}

function parseNodeToken(raw: string): ParsedNodeToken | null {
  const s = raw.trim()
  if (!s) return null
  // Order matters: longest delimiters first (([...]) before (...), {{...}}, {...}, [...])
  const patterns: Array<{ re: RegExp; shape: FlowNodeShape }> = [
    { re: /^([A-Za-z0-9_]+)\(\[([\s\S]+)\]\)$/, shape: 'start' },
    { re: /^([A-Za-z0-9_]+)\(\(([\s\S]+)\)\)$/, shape: 'start' },
    { re: /^([A-Za-z0-9_]+)\{\{([\s\S]+)\}\}$/, shape: 'decision' },
    { re: /^([A-Za-z0-9_]+)\{([\s\S]+)\}$/, shape: 'decision' },
    { re: /^([A-Za-z0-9_]+)\[([\s\S]+)\]$/, shape: 'process' },
    { re: /^([A-Za-z0-9_]+)\(([\s\S]+)\)$/, shape: 'note' }
  ]
  for (const { re, shape } of patterns) {
    const m = re.exec(s)
    if (m) {
      return { id: m[1], label: unquote(m[2]), shape }
    }
  }
  if (/^[A-Za-z0-9_]+$/.test(s)) {
    return { id: s }
  }
  return null
}

// Split a single edge line into chained segments: e.g. A["开始"] -->|通过| B["完成"] -. 备注 .-> C
const EDGE_OP_RE = /\s*(-->\|([^|]*)\||--\s+([^-\n]+?)\s+-->|-\.\s+([^.\n]+?)\s+\.->|-\.->|-->)\s*/g

export function parseMermaidFlowchart(source: string): FlowGraph | null {
  const trimmed = source.trim()
  if (!trimmed) {
    return { direction: 'LR', nodes: [], edges: [] }
  }
  const rawLines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('%%'))

  if (rawLines.length === 0) {
    return { direction: 'LR', nodes: [], edges: [] }
  }

  const headerMatch = /^(?:flowchart|graph)\s+(LR|RL|TD|TB|BT)\b/i.exec(rawLines[0])
  if (!headerMatch) return null

  const rawDir = headerMatch[1].toUpperCase()
  const direction: FlowDirection = rawDir === 'LR' || rawDir === 'RL' ? 'LR' : 'TD'

  const nodes: FlowNode[] = []
  const nodeMap = new Map<string, FlowNode>()
  const edges: FlowEdge[] = []
  let edgeSeq = 1

  const upsertNode = (tok: ParsedNodeToken): FlowNode => {
    const existing = nodeMap.get(tok.id)
    if (existing) {
      if (tok.label !== undefined) existing.label = tok.label
      if (tok.shape !== undefined) existing.shape = tok.shape
      return existing
    }
    const created: FlowNode = {
      id: tok.id,
      label: tok.label ?? tok.id,
      shape: tok.shape ?? 'process',
      color: 'default'
    }
    nodeMap.set(tok.id, created)
    nodes.push(created)
    return created
  }

  for (let i = 1; i < rawLines.length; i++) {
    const line = rawLines[i].replace(/;$/, '').trim()
    if (!line) continue

    // Bail out gracefully for subgraphs / classDef / click handlers so complex IT diagrams stay intact in source mode
    if (/^(?:subgraph|end|classDef|class|click|linkStyle)\b/i.test(line)) {
      return null
    }

    // Parse style directives for node colors
    const styleMatch = /^style\s+([A-Za-z0-9_]+)\s+(.+)$/i.exec(line)
    if (styleMatch) {
      const target = nodeMap.get(styleMatch[1])
      const fillMatch = /fill:\s*(#[0-9A-Fa-f]{6})/i.exec(styleMatch[2])
      if (target && fillMatch) {
        const mapped = COLOR_BY_FILL.get(fillMatch[1].toUpperCase())
        if (mapped) target.color = mapped
      }
      continue
    }

    EDGE_OP_RE.lastIndex = 0
    const matches = Array.from(line.matchAll(EDGE_OP_RE))
    if (matches.length === 0) {
      const single = parseNodeToken(line)
      if (!single) return null
      upsertNode(single)
      continue
    }

    // Extract alternating node tokens and edge operators
    const tokenSlices: string[] = []
    let cursor = 0
    for (const m of matches) {
      tokenSlices.push(line.slice(cursor, m.index))
      cursor = (m.index ?? 0) + m[0].length
    }
    tokenSlices.push(line.slice(cursor))

    const parsedNodes: FlowNode[] = []
    for (const slice of tokenSlices) {
      const tok = parseNodeToken(slice)
      if (!tok) return null
      parsedNodes.push(upsertNode(tok))
    }

    for (let k = 0; k < matches.length; k++) {
      const m = matches[k]
      const op = m[1]
      const label = (m[2] ?? m[3] ?? m[4] ?? '').trim()
      const dashed = op.startsWith('-.')
      edges.push({
        id: `e${edgeSeq++}`,
        from: parsedNodes[k].id,
        to: parsedNodes[k + 1].id,
        label,
        ...(dashed ? { dashed: true } : {})
      })
    }
  }

  return { direction, nodes, edges }
}

export function nextFlowNodeId(nodes: readonly FlowNode[]): string {
  const used = new Set(nodes.map((n) => n.id))
  let idx = nodes.length + 1
  while (used.has(`N${idx}`)) idx++
  return `N${idx}`
}

export function nextFlowEdgeId(edges: readonly FlowEdge[]): string {
  const used = new Set(edges.map((e) => e.id))
  let idx = edges.length + 1
  while (used.has(`e${idx}`)) idx++
  return `e${idx}`
}

export function cloneFlowGraph(graph: FlowGraph): FlowGraph {
  return {
    direction: graph.direction,
    nodes: graph.nodes.map((n) => ({ ...n })),
    edges: graph.edges.map((e) => ({ ...e }))
  }
}
