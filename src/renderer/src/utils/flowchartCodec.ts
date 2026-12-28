// 面向日常与工程双场景的流程图双向编解码器：
// 兼容简单步骤图与复杂 Markdown Mermaid 流程图（子图、多种节点形状、自定义样式/classDef/linkStyle、
// 粗线/虚线/双向线、& 多连线、分号多语句、多行 <br/>、init/frontmatter）的无损解析与互转。

export type FlowDirection = 'LR' | 'TD' | 'RL' | 'BT'
export type FlowNodeShape =
  | 'start'
  | 'process'
  | 'decision'
  | 'note'
  | 'database'
  | 'subroutine'
  | 'io'
export type FlowNodeColor = 'default' | 'blue' | 'green' | 'amber' | 'rose' | 'purple'
export type FlowNodeBorderStyle = 'solid' | 'dashed' | 'thick'
export type FlowLaneOrientation = 'vertical' | 'horizontal'
export type FlowTextAlign = 'left' | 'center' | 'right'
export type FlowEdgeStyle = 'solid' | 'dashed' | 'thick'
export type FlowEdgeArrow = 'arrow' | 'open' | 'bi'
export type FlowEdgeCurveMode = 'smoothstep' | 'bezier' | 'straight'
export type FlowShapeVariant =
  | 'circle'
  | 'doubleCircle'
  | 'hexagon'
  | 'trap'
  | 'trapAlt'
  | 'ioAlt'
  | 'asymmetric'

export interface FlowSubgraph {
  id: string
  title: string
  parentId?: string
  direction?: FlowDirection
  color?: FlowNodeColor
  laneOrientation?: FlowLaneOrientation
  borderStyle?: FlowNodeBorderStyle
  locked?: boolean
  /** Header text horizontal alignment (defaults to 'center'). */
  textAlign?: FlowTextAlign
  /** Sorted normalized divider positions in (0.06, 0.94) that split this lane into multiple compartments. */
  dividers?: number[]
  /** Optional compartment titles corresponding to dividers.length + 1 sections. */
  sectionTitles?: string[]
}

/** Normalizes swimlane internal divider ratios (sorted ascending, clamped into [0.06, 0.94], >= 0.06 gap). */
export function normalizeLaneDividers(raw: readonly number[] | undefined): number[] {
  if (!raw || raw.length === 0) return []
  const sorted = raw
    .filter((v) => typeof v === 'number' && Number.isFinite(v))
    .map((v) => Math.max(0.06, Math.min(0.94, Math.round(v * 1000) / 1000)))
    .sort((a, b) => a - b)
  const out: number[] = []
  for (const val of sorted) {
    if (out.length === 0 || val - out[out.length - 1] >= 0.06) {
      out.push(val)
    }
    if (out.length >= 7) break
  }
  return out
}

/** Builds N-1 evenly spaced divider ratios to split a swimlane into `sectionCount` equal parts (1..8). */
export function buildEqualLaneDividers(sectionCount: number): number[] {
  const count = Math.max(1, Math.min(8, Math.round(sectionCount)))
  if (count <= 1) return []
  const out: number[] = []
  for (let i = 1; i < count; i++) {
    out.push(Math.round((i / count) * 1000) / 1000)
  }
  return out
}

export interface FlowNode {
  id: string
  label: string
  shape: FlowNodeShape
  color: FlowNodeColor
  borderStyle?: FlowNodeBorderStyle
  /** Node text horizontal alignment (defaults to 'center'). */
  textAlign?: FlowTextAlign
  subgraphId?: string
  customStyle?: string
  className?: string
  shapeVariant?: FlowShapeVariant
}

export interface FlowEdge {
  id: string
  from: string
  to: string
  label: string
  dashed?: boolean
  style?: FlowEdgeStyle
  arrow?: FlowEdgeArrow
}

export interface FlowNodePosition {
  x: number
  y: number
  w?: number
  h?: number
}

export type FlowVisualShapeKey =
  | 'process'
  | 'note'
  | 'start'
  | 'decision'
  | 'io'
  | 'ioAlt'
  | 'database'
  | 'subroutine'
  | 'hexagon'
  | 'circle'
  | 'doubleCircle'
  | 'trap'
  | 'trapAlt'
  | 'asymmetric'

export interface FlowVisualShapeSpec {
  key: FlowVisualShapeKey
  label: string
  shape: FlowNodeShape
  shapeVariant?: FlowShapeVariant
  defaultLabel: string
  defaultColor: FlowNodeColor
  primary?: boolean
}

export const FLOW_VISUAL_SHAPES: ReadonlyArray<FlowVisualShapeSpec> = [
  { key: 'process', label: '矩形步骤', shape: 'process', defaultLabel: '处理步骤', defaultColor: 'default', primary: true },
  { key: 'note', label: '圆角卡片', shape: 'note', defaultLabel: '圆角步骤', defaultColor: 'default', primary: true },
  { key: 'start', label: '胶囊起止', shape: 'start', defaultLabel: '开始 / 结束', defaultColor: 'blue', primary: true },
  { key: 'decision', label: '菱形判断', shape: 'decision', defaultLabel: '条件判断？', defaultColor: 'amber', primary: true },
  { key: 'io', label: '平行四边形', shape: 'io', defaultLabel: '输入 / 输出', defaultColor: 'default', primary: true },
  { key: 'database', label: '圆柱数据库', shape: 'database', defaultLabel: '数据存储', defaultColor: 'purple', primary: true },
  { key: 'subroutine', label: '子流程', shape: 'subroutine', defaultLabel: '子流程', defaultColor: 'default', primary: true },
  { key: 'hexagon', label: '六边形准备', shape: 'decision', shapeVariant: 'hexagon', defaultLabel: '前置准备', defaultColor: 'amber' },
  { key: 'circle', label: '圆形节点', shape: 'start', shapeVariant: 'circle', defaultLabel: '节点', defaultColor: 'blue' },
  { key: 'doubleCircle', label: '双圆终点', shape: 'start', shapeVariant: 'doubleCircle', defaultLabel: '结束', defaultColor: 'green' },
  { key: 'trap', label: '正梯形', shape: 'io', shapeVariant: 'trap', defaultLabel: '人工操作', defaultColor: 'default' },
  { key: 'trapAlt', label: '倒梯形', shape: 'io', shapeVariant: 'trapAlt', defaultLabel: '收尾校验', defaultColor: 'default' },
  { key: 'ioAlt', label: '左倾平行四边形', shape: 'io', shapeVariant: 'ioAlt', defaultLabel: '数据输出', defaultColor: 'default' },
  { key: 'asymmetric', label: '旗帜标签', shape: 'note', shapeVariant: 'asymmetric', defaultLabel: '事件标记', defaultColor: 'rose' }
]

const VISUAL_SHAPE_MAP = new Map(FLOW_VISUAL_SHAPES.map((s) => [s.key, s]))

export function getFlowVisualShapeKey(node: Pick<FlowNode, 'shape' | 'shapeVariant'>): FlowVisualShapeKey {
  if (node.shapeVariant) {
    if (
      node.shapeVariant === 'hexagon' ||
      node.shapeVariant === 'circle' ||
      node.shapeVariant === 'doubleCircle' ||
      node.shapeVariant === 'trap' ||
      node.shapeVariant === 'trapAlt' ||
      node.shapeVariant === 'ioAlt' ||
      node.shapeVariant === 'asymmetric'
    ) {
      return node.shapeVariant
    }
  }
  return node.shape
}

export function applyFlowVisualShape(node: FlowNode, key: FlowVisualShapeKey): void {
  const spec = VISUAL_SHAPE_MAP.get(key)
  if (!spec) return
  node.shape = spec.shape
  if (spec.shapeVariant) {
    node.shapeVariant = spec.shapeVariant
  } else {
    delete node.shapeVariant
  }
}

export function getFlowShapeDefaultDimensions(shapeKey: FlowVisualShapeKey): { w: number; h: number } {
  switch (shapeKey) {
    case 'decision':
      return { w: 168, h: 86 }
    case 'circle':
      return { w: 96, h: 96 }
    case 'doubleCircle':
      return { w: 104, h: 104 }
    case 'database':
      return { w: 160, h: 70 }
    case 'hexagon':
      return { w: 172, h: 58 }
    case 'io':
    case 'ioAlt':
    case 'trap':
    case 'trapAlt':
    case 'asymmetric':
      return { w: 172, h: 54 }
    case 'subroutine':
      return { w: 168, h: 52 }
    case 'start':
      return { w: 156, h: 48 }
    default:
      return { w: 164, h: 50 }
  }
}

export interface FlowGraph {
  direction: FlowDirection
  nodes: FlowNode[]
  edges: FlowEdge[]
  subgraphs?: FlowSubgraph[]
  preservedHeader?: string[]
  preservedFooter?: string[]
  /** Optional saved canvas coordinates (serialized as a standard `%% @mv-pos` Mermaid comment). */
  positions?: Record<string, FlowNodePosition>
  /** Optional saved canvas edge curve mode (serialized as `%% @mv-meta curve:...` when non-default). */
  curveMode?: FlowEdgeCurveMode
}

export const FLOW_NODE_SHAPE_META: ReadonlyArray<{ value: FlowNodeShape; label: string }> = [
  { value: 'process', label: '步骤' },
  { value: 'decision', label: '判断' },
  { value: 'start', label: '起止' },
  { value: 'note', label: '圆角' },
  { value: 'database', label: '数据库' },
  { value: 'subroutine', label: '子流程' },
  { value: 'io', label: '输入输出' }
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
    id: 'swimlane',
    label: '跨部门泳道图',
    description: '产品 / 研发 / 测试多泳道协同交付',
    graph: {
      direction: 'LR',
      subgraphs: [
        { id: 'SG1', title: '产品与需求方', color: 'blue', laneOrientation: 'horizontal' },
        { id: 'SG2', title: '研发团队', color: 'purple', laneOrientation: 'horizontal' },
        { id: 'SG3', title: '测试与发布', color: 'green', laneOrientation: 'horizontal' }
      ],
      nodes: [
        { id: 'N1', label: '提交需求评审', shape: 'start', color: 'blue', subgraphId: 'SG1' },
        { id: 'N6', label: '业务验收闭环', shape: 'note', color: 'blue', subgraphId: 'SG1' },
        { id: 'N2', label: '方案设计与排期', shape: 'process', color: 'purple', subgraphId: 'SG2' },
        { id: 'N3', label: '开发与自测', shape: 'process', color: 'purple', subgraphId: 'SG2' },
        { id: 'N4', label: 'QA 验收通过？', shape: 'decision', color: 'amber', subgraphId: 'SG3' },
        { id: 'N5', label: '灰度发布上线', shape: 'start', color: 'green', subgraphId: 'SG3' }
      ],
      edges: [
        { id: 'e1', from: 'N1', to: 'N2', label: '' },
        { id: 'e2', from: 'N2', to: 'N3', label: '' },
        { id: 'e3', from: 'N3', to: 'N4', label: '提测' },
        { id: 'e4', from: 'N4', to: 'N3', label: '缺陷修复', dashed: true },
        { id: 'e5', from: 'N4', to: 'N5', label: '通过' },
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

/**
 * Strips BOM, non-breaking spaces, and accidental outer ```mermaid ... ``` markdown fences
 * when users paste directly from another Markdown document.
 */
export function preprocessMermaidSource(raw: string): string {
  let text = raw.replace(/^\uFEFF/, '').replace(/\u00A0/g, ' ').trim()
  if (!text) return ''
  const fenceMatch = /^(`{3,}|~{3,})\s*(?:mermaid)?[^\n]*\r?\n([\s\S]*?)\r?\n\1\s*$/i.exec(text)
  if (fenceMatch) {
    text = fenceMatch[2].trim()
  }
  return text
}

function normalizeDirection(raw?: string): FlowDirection {
  const up = (raw ?? 'TD').toUpperCase()
  if (up === 'LR' || up === 'RL' || up === 'BT' || up === 'TD') return up
  return 'TD'
}

function sanitizeLabel(raw: string): string {
  const cleaned = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\\/g, '#92;').replace(/"/g, "'").trim())
    .join('<br/>')
    .trim()
  return cleaned || '未命名'
}

function formatNodeToken(node: FlowNode): string {
  const safe = sanitizeLabel(node.label)
  const cls = node.className ? `:::${node.className}` : ''
  if (node.shapeVariant) {
    switch (node.shapeVariant) {
      case 'doubleCircle':
        return `${node.id}((("${safe}")))${cls}`
      case 'circle':
        return `${node.id}(("${safe}"))${cls}`
      case 'hexagon':
        return `${node.id}{{"${safe}"}}${cls}`
      case 'trap':
        return `${node.id}[/"${safe}"\\]${cls}`
      case 'trapAlt':
        return `${node.id}[\\"${safe}"/]${cls}`
      case 'ioAlt':
        return `${node.id}[\\"${safe}"\\]${cls}`
      case 'asymmetric':
        return `${node.id}>"${safe}"]${cls}`
    }
  }
  switch (node.shape) {
    case 'start':
      return `${node.id}(["${safe}"])${cls}`
    case 'decision':
      return `${node.id}{"${safe}"}${cls}`
    case 'note':
      return `${node.id}("${safe}")${cls}`
    case 'database':
      return `${node.id}[("${safe}")]${cls}`
    case 'subroutine':
      return `${node.id}[["${safe}"]]${cls}`
    case 'io':
      return `${node.id}[/"${safe}"/]${cls}`
    default:
      return `${node.id}["${safe}"]${cls}`
  }
}

function sanitizeEdgeLabel(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\\/g, '#92;').replace(/\|/g, '/').replace(/"/g, "'").trim())
    .join('<br/>')
    .trim()
}

function formatPipeLabel(label: string): string {
  const safe = sanitizeEdgeLabel(label)
  if (!safe) return ''
  // Quote edge labels containing brackets, parens, quotes, angle brackets, or HTML breaks so Mermaid v12 always accepts them
  if (/[()[\]{}<>:;#]/.test(safe)) {
    return `|"${safe}"|`
  }
  return `|${safe}|`
}

export function getFlowEdgeStyle(edge: FlowEdge): FlowEdgeStyle {
  if (edge.style) return edge.style
  return edge.dashed ? 'dashed' : 'solid'
}

function formatEdgeLine(edge: FlowEdge): string {
  const style = getFlowEdgeStyle(edge)
  const arrow: FlowEdgeArrow = edge.arrow ?? 'arrow'
  const label = sanitizeEdgeLabel(edge.label)

  if (arrow === 'open') {
    const op = style === 'thick' ? '===' : style === 'dashed' ? '-.-' : '---'
    return label ? `  ${edge.from} ${op}${formatPipeLabel(label)} ${edge.to}` : `  ${edge.from} ${op} ${edge.to}`
  }

  if (arrow === 'bi') {
    const op = style === 'thick' ? '<==>' : style === 'dashed' ? '<-.->' : '<-->'
    return label ? `  ${edge.from} ${op}${formatPipeLabel(label)} ${edge.to}` : `  ${edge.from} ${op} ${edge.to}`
  }

  if (style === 'thick') {
    return label ? `  ${edge.from} ==>${formatPipeLabel(label)} ${edge.to}` : `  ${edge.from} ==> ${edge.to}`
  }

  if (style === 'dashed') {
    if (!label) return `  ${edge.from} -.-> ${edge.to}`
    // Keep clean `-. label .->` for simple labels (round-trips existing presets identically),
    // and use `-.->|"..."|` when label contains dots/special tokens that would confuse `-. ... .->`.
    if (/[.()[\]{}<>:;#]/.test(label)) {
      return `  ${edge.from} -.->${formatPipeLabel(label)} ${edge.to}`
    }
    return `  ${edge.from} -. ${label} .-> ${edge.to}`
  }

  return label ? `  ${edge.from} -->${formatPipeLabel(label)} ${edge.to}` : `  ${edge.from} --> ${edge.to}`
}

const SAFE_BARE_ID_RE = /^[\p{L}\p{N}_.-]+$/u

export function serializeFlowchartToMermaid(graph: FlowGraph): string {
  const lines: string[] = []

  if (graph.preservedHeader && graph.preservedHeader.length > 0) {
    lines.push(...graph.preservedHeader)
  }

  lines.push(`flowchart ${graph.direction}`)

  const subgraphs = graph.subgraphs ?? []
  const subgraphMap = new Map(subgraphs.map((sg) => [sg.id, sg]))
  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]))

  // Top-level nodes (nodes not assigned to an existing subgraph)
  for (const node of graph.nodes) {
    if (!node.subgraphId || !subgraphMap.has(node.subgraphId)) {
      lines.push(`  ${formatNodeToken(node)}`)
    }
  }

  // Emit subgraphs recursively (supporting nested subgraphs and per-subgraph direction)
  const emittedSubgraphs = new Set<string>()
  const emitSubgraph = (sg: FlowSubgraph, depth: number) => {
    if (emittedSubgraphs.has(sg.id)) return
    emittedSubgraphs.add(sg.id)
    const indent = '  '.repeat(depth)
    const cleanTitle = sanitizeLabel(sg.title || sg.id)
    const header =
      sg.title && sg.title !== sg.id
        ? `${indent}subgraph ${sg.id}["${cleanTitle}"]`
        : SAFE_BARE_ID_RE.test(sg.id)
          ? `${indent}subgraph ${sg.id}`
          : `${indent}subgraph ${sg.id}["${cleanTitle}"]`
    lines.push(header)
    if (sg.direction) {
      lines.push(`${indent}  direction ${sg.direction}`)
    }
    for (const node of graph.nodes) {
      if (node.subgraphId === sg.id) {
        lines.push(`${indent}  ${formatNodeToken(node)}`)
      }
    }
    for (const child of subgraphs) {
      if (child.parentId === sg.id) {
        emitSubgraph(child, depth + 1)
      }
    }
    lines.push(`${indent}end`)
  }

  for (const sg of subgraphs) {
    if (!sg.parentId || !subgraphMap.has(sg.parentId)) {
      emitSubgraph(sg, 1)
    }
  }
  // Safety net in case of cyclic parentId
  for (const sg of subgraphs) {
    if (!emittedSubgraphs.has(sg.id)) {
      emitSubgraph(sg, 1)
    }
  }

  for (const edge of graph.edges) {
    const hasFrom = nodeMap.has(edge.from) || subgraphMap.has(edge.from)
    const hasTo = nodeMap.has(edge.to) || subgraphMap.has(edge.to)
    if (!hasFrom || !hasTo) continue
    lines.push(formatEdgeLine(edge))
  }

  for (const node of graph.nodes) {
    if (node.customStyle) {
      lines.push(`  style ${node.id} ${node.customStyle}`)
      continue
    }
    const border = node.borderStyle && node.borderStyle !== 'solid' ? node.borderStyle : undefined
    if (node.color === 'default' && !border) continue
    const parts: string[] = []
    if (node.color !== 'default') {
      const meta = getFlowColorMeta(node.color)
      if (meta.fill) {
        parts.push(`fill:${meta.fill}`, `stroke:${meta.stroke}`, `color:${meta.text}`)
      }
    }
    if (border === 'dashed') {
      parts.push('stroke-dasharray:5 5')
    } else if (border === 'thick') {
      parts.push('stroke-width:2.5px')
    }
    if (parts.length > 0) {
      lines.push(`  style ${node.id} ${parts.join(',')}`)
    }
  }

  for (const sg of subgraphs) {
    if (!sg.color || sg.color === 'default') continue
    const meta = getFlowColorMeta(sg.color)
    if (meta.fill) {
      lines.push(`  style ${sg.id} fill:${meta.fill},stroke:${meta.stroke},stroke-width:1.5px,color:${meta.text}`)
    }
  }

  if (graph.preservedFooter && graph.preservedFooter.length > 0) {
    for (const line of graph.preservedFooter) {
      lines.push(line.startsWith('  ') ? line : `  ${line}`)
    }
  }

  if (subgraphs.length > 0) {
    const laneTokens: string[] = []
    for (const sg of subgraphs) {
      const c = sg.color ?? 'default'
      const o = sg.laneOrientation ?? 'vertical'
      const b = sg.borderStyle ?? 'solid'
      const l = sg.locked ? 'locked' : ''
      if (c === 'default' && o === 'vertical' && b === 'solid' && !l) continue
      if (l) {
        laneTokens.push(`${sg.id}:${c}:${o}:${b}:${l}`)
      } else if (b !== 'solid') {
        laneTokens.push(`${sg.id}:${c}:${o}:${b}`)
      } else {
        laneTokens.push(`${sg.id}:${c}:${o}`)
      }
    }
    if (laneTokens.length > 0) {
      lines.push(`  %% @mv-lane ${laneTokens.join(' ')}`)
    }
    const divTokens: string[] = []
    const secTokens: string[] = []
    for (const sg of subgraphs) {
      const divs = normalizeLaneDividers(sg.dividers)
      if (divs.length > 0) {
        divTokens.push(`${sg.id}:${divs.map((d) => String(Math.round(d * 1000) / 1000)).join(',')}`)
        if (sg.sectionTitles && sg.sectionTitles.some((t) => Boolean(t && t.trim()))) {
          const expected = divs.length + 1
          const encoded = Array.from({ length: expected }, (_, idx) =>
            encodeURIComponent((sg.sectionTitles?.[idx] ?? '').trim())
          ).join('|')
          secTokens.push(`${sg.id}:${encoded}`)
        }
      }
    }
    if (divTokens.length > 0) {
      lines.push(`  %% @mv-lane-div ${divTokens.join(' ')}`)
    }
    if (secTokens.length > 0) {
      lines.push(`  %% @mv-lane-sec ${secTokens.join(' ')}`)
    }
  }

  const alignTokens: string[] = []
  for (const node of graph.nodes) {
    if (node.textAlign && node.textAlign !== 'center') {
      alignTokens.push(`${node.id}:${node.textAlign}`)
    }
  }
  for (const sg of subgraphs) {
    if (sg.textAlign && sg.textAlign !== 'center') {
      alignTokens.push(`${sg.id}:${sg.textAlign}`)
    }
  }
  if (alignTokens.length > 0) {
    lines.push(`  %% @mv-align ${alignTokens.join(' ')}`)
  }

  if (graph.positions) {
    const posTokens: string[] = []
    const validIds = [...graph.nodes.map((n) => n.id), ...subgraphs.map((sg) => sg.id)]
    const seenPosIds = new Set<string>()
    for (const id of validIds) {
      if (seenPosIds.has(id)) continue
      seenPosIds.add(id)
      const pos = graph.positions[id]
      if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) continue
      const rx = Math.round(pos.x)
      const ry = Math.round(pos.y)
      if (
        typeof pos.w === 'number' &&
        typeof pos.h === 'number' &&
        Number.isFinite(pos.w) &&
        Number.isFinite(pos.h) &&
        pos.w >= 64 &&
        pos.h >= 36
      ) {
        posTokens.push(`${id}:${rx},${ry},${Math.round(pos.w)},${Math.round(pos.h)}`)
      } else {
        posTokens.push(`${id}:${rx},${ry}`)
      }
    }
    if (posTokens.length > 0) {
      lines.push(`  %% @mv-pos ${posTokens.join(' ')}`)
    }
  }

  if (graph.curveMode && graph.curveMode !== 'smoothstep') {
    lines.push(`  %% @mv-meta curve:${graph.curveMode}`)
  }

  return lines.join('\n')
}

function unquoteLabel(raw: string): string {
  let t = raw.trim()
  if ((t.startsWith('"') && t.endsWith('"') && t.length >= 2) || (t.startsWith("'") && t.endsWith("'") && t.length >= 2)) {
    t = t.slice(1, -1)
  }
  // Mermaid Markdown string form: "`bold **text**`"
  if (t.startsWith('`') && t.endsWith('`') && t.length >= 2) {
    t = t.slice(1, -1)
  }
  return t.replace(/#92;/g, '\\').replace(/<br\s*\/?>/gi, '\n').replace(/\\n/g, '\n').trim()
}

function isDoubleQuoteDelimiter(text: string, index: number, inQuote: boolean): boolean {
  if (text[index] !== '"') return false
  // Outside a string, `\"` in Mermaid `[\"..."]` (trapAlt / ioAlt) is a shape delimiter + opening quote, NOT an escaped quote.
  if (!inQuote) return true
  let backslashes = 0
  for (let k = index - 1; k >= 0 && text[k] === '\\'; k--) {
    backslashes++
  }
  return backslashes % 2 === 0
}

function stripTrailingComment(line: string): string {
  let inQuote = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (isDoubleQuoteDelimiter(line, i, inQuote)) {
      inQuote = !inQuote
      continue
    }
    if (!inQuote && ch === '%' && line[i + 1] === '%') {
      return line.slice(0, i).trimEnd()
    }
  }
  return line
}

function hasUnclosedDoubleQuote(line: string): boolean {
  let inQuote = false
  for (let i = 0; i < line.length; i++) {
    if (isDoubleQuoteDelimiter(line, i, inQuote)) {
      inQuote = !inQuote
    }
  }
  return inQuote
}

function splitSemicolonStatements(line: string): string[] {
  const out: string[] = []
  let inQuote = false
  let bracketDepth = 0
  let inPipe = false
  let start = 0
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (isDoubleQuoteDelimiter(line, i, inQuote)) {
      inQuote = !inQuote
      continue
    }
    if (inQuote) continue
    if (ch === '|' && bracketDepth === 0) {
      inPipe = !inPipe
      continue
    }
    if (inPipe) continue
    if (ch === '[' || ch === '(' || ch === '{') {
      bracketDepth++
    } else if ((ch === ']' || ch === ')' || ch === '}') && bracketDepth > 0) {
      bracketDepth--
    } else if (ch === ';' && bracketDepth === 0) {
      const seg = line.slice(start, i).trim()
      if (seg) out.push(seg)
      start = i + 1
    }
  }
  const tail = line.slice(start).trim()
  if (tail) out.push(tail)
  return out
}

function splitAmpersandGroup(segment: string): string[] {
  const out: string[] = []
  let inQuote = false
  let bracketDepth = 0
  let start = 0
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i]
    if (isDoubleQuoteDelimiter(segment, i, inQuote)) {
      inQuote = !inQuote
      continue
    }
    if (inQuote) continue
    if (ch === '[' || ch === '(' || ch === '{') {
      bracketDepth++
    } else if ((ch === ']' || ch === ')' || ch === '}') && bracketDepth > 0) {
      bracketDepth--
    } else if (ch === '&' && bracketDepth === 0) {
      const part = segment.slice(start, i).trim()
      if (part) out.push(part)
      start = i + 1
    }
  }
  const tail = segment.slice(start).trim()
  if (tail) out.push(tail)
  return out
}

interface ParsedNodeToken {
  id: string
  label?: string
  shape?: FlowNodeShape
  shapeVariant?: FlowShapeVariant
  className?: string
}

function mapV11Shape(rawShape: string): { shape: FlowNodeShape; shapeVariant?: FlowShapeVariant } {
  const s = rawShape.trim().toLowerCase()
  if (s === 'cyl' || s === 'cylinder' || s === 'db' || s === 'database' || s === 'h-cyl' || s === 'lin-cyl') {
    return { shape: 'database' }
  }
  if (s === 'diam' || s === 'diamond' || s === 'decision' || s === 'question') {
    return { shape: 'decision' }
  }
  if (s === 'hex' || s === 'hexagon') {
    return { shape: 'decision', shapeVariant: 'hexagon' }
  }
  if (s === 'stadium' || s === 'pill' || s === 'terminal') {
    return { shape: 'start' }
  }
  if (s === 'circ' || s === 'circle' || s === 'sm-circ' || s === 'f-circ') {
    return { shape: 'start', shapeVariant: 'circle' }
  }
  if (s === 'dbl-circ' || s === 'framed-circle') {
    return { shape: 'start', shapeVariant: 'doubleCircle' }
  }
  if (s === 'rounded' || s === 'doc' || s === 'docs' || s === 'notch-rect') {
    return { shape: 'note' }
  }
  if (s === 'subproc' || s === 'subprocess' || s === 'fr-rect') {
    return { shape: 'subroutine' }
  }
  if (s === 'lean-r' || s === 'lean-l' || s === 'in-out' || s === 'out-in') {
    return { shape: 'io' }
  }
  return { shape: 'process' }
}

function stripTrailingClassShorthand(raw: string): { core: string; className?: string } {
  // Match `:::className` only when it sits outside quotes/brackets at the end of a node token
  const m = /:::([A-Za-z0-9_-]+)\s*$/.exec(raw)
  if (!m) return { core: raw.trim() }
  const idx = m.index
  // Verify balanced quotes & brackets before `:::`
  let inQuote = false
  let depth = 0
  for (let i = 0; i < idx; i++) {
    const ch = raw[i]
    if (isDoubleQuoteDelimiter(raw, i, inQuote)) {
      inQuote = !inQuote
      continue
    }
    if (inQuote) continue
    if (ch === '[' || ch === '(' || ch === '{') depth++
    else if ((ch === ']' || ch === ')' || ch === '}') && depth > 0) depth--
  }
  if (inQuote || depth !== 0) return { core: raw.trim() }
  return { core: raw.slice(0, idx).trim(), className: m[1] }
}

function parseNodeToken(raw: string): ParsedNodeToken | null {
  const { core, className } = stripTrailingClassShorthand(raw)
  if (!core) return null

  // Mermaid v11 extended node syntax: A@{ shape: cyl, label: "MySQL" }
  const v11Match = /^([\p{L}\p{N}_.-]+)@\{([\s\S]+)\}$/u.exec(core)
  if (v11Match) {
    const id = v11Match[1]
    const body = v11Match[2]
    const labelMatch = /\blabel\s*:\s*(?:"([^"]*)"|'([^']*)'|([^,}]+))/i.exec(body)
    const shapeMatch = /\bshape\s*:\s*(?:"([^"]*)"|'([^']*)'|([A-Za-z0-9_-]+))/i.exec(body)
    const rawLabel = labelMatch ? (labelMatch[1] ?? labelMatch[2] ?? labelMatch[3] ?? '') : id
    const mapped = shapeMatch ? mapV11Shape(shapeMatch[1] ?? shapeMatch[2] ?? shapeMatch[3] ?? '') : { shape: 'process' as FlowNodeShape }
    return {
      id,
      label: unquoteLabel(rawLabel) || id,
      shape: mapped.shape,
      ...(mapped.shapeVariant ? { shapeVariant: mapped.shapeVariant } : {}),
      ...(className ? { className } : {})
    }
  }

  const idMatch = /^([\p{L}\p{N}_.-]+)([\s\S]*)$/u.exec(core)
  if (!idMatch) return null
  const id = idMatch[1]
  const rest = idMatch[2].trim()

  if (!rest) {
    return { id, ...(className ? { className } : {}) }
  }

  // Order matters: longest / most specific delimiters first!
  const delimiters: Array<{
    open: string
    close: string
    shape: FlowNodeShape
    shapeVariant?: FlowShapeVariant
  }> = [
    { open: '(((', close: ')))', shape: 'start', shapeVariant: 'doubleCircle' },
    { open: '([', close: '])', shape: 'start' },
    { open: '((', close: '))', shape: 'start', shapeVariant: 'circle' },
    { open: '[(', close: ')]', shape: 'database' },
    { open: '[[', close: ']]', shape: 'subroutine' },
    { open: '{{', close: '}}', shape: 'decision', shapeVariant: 'hexagon' },
    { open: '[/', close: '\\]', shape: 'io', shapeVariant: 'trap' },
    { open: '[\\', close: '/]', shape: 'io', shapeVariant: 'trapAlt' },
    { open: '[/', close: '/]', shape: 'io' },
    { open: '[\\', close: '\\]', shape: 'io', shapeVariant: 'ioAlt' },
    { open: '{', close: '}', shape: 'decision' },
    { open: '[', close: ']', shape: 'process' },
    { open: '(', close: ')', shape: 'note' },
    { open: '>', close: ']', shape: 'note', shapeVariant: 'asymmetric' }
  ]

  for (const d of delimiters) {
    if (rest.startsWith(d.open) && rest.endsWith(d.close) && rest.length >= d.open.length + d.close.length) {
      const inner = rest.slice(d.open.length, rest.length - d.close.length)
      return {
        id,
        label: unquoteLabel(inner),
        shape: d.shape,
        ...(d.shapeVariant ? { shapeVariant: d.shapeVariant } : {}),
        ...(className ? { className } : {})
      }
    }
  }

  return null
}

interface MatchedEdgeOp {
  length: number
  label: string
  style: FlowEdgeStyle
  arrow: FlowEdgeArrow
}

const INLINE_SOLID_RE = /^--[ \t]+(.+?)[ \t]+(--+[>ox]|---+)/
const INLINE_DASHED_RE = /^-\.[ \t]+(.+?)[ \t]+(\.+->|\.-+)/
const INLINE_THICK_RE = /^==[ \t]+(.+?)[ \t]+(==+>|===+)/
const BARE_OP_RE =
  /^(?:[A-Za-z0-9_-]+@)?(<-+\.+->|<--+>|<==+>|o--+o|x--+x|-\.+->|-\.+-|==+>|===+|--+[>ox]|---+|~~~+)(?:[ \t]*\|((?:"[^"]*"|[^|])*)\|)?/

function matchEdgeOperatorAt(stmt: string, pos: number): MatchedEdgeOp | null {
  const slice = stmt.slice(pos)
  const prevCh = pos > 0 ? stmt[pos - 1] : ' '

  const mSolid = INLINE_SOLID_RE.exec(slice)
  if (mSolid) {
    const tail = mSolid[2]
    const arrow: FlowEdgeArrow = tail.endsWith('>') || tail.endsWith('o') || tail.endsWith('x') ? 'arrow' : 'open'
    return { length: mSolid[0].length, label: unquoteLabel(mSolid[1]), style: 'solid', arrow }
  }

  const mDashed = INLINE_DASHED_RE.exec(slice)
  if (mDashed) {
    const tail = mDashed[2]
    const arrow: FlowEdgeArrow = tail.endsWith('>') ? 'arrow' : 'open'
    return { length: mDashed[0].length, label: unquoteLabel(mDashed[1]), style: 'dashed', arrow }
  }

  const mThick = INLINE_THICK_RE.exec(slice)
  if (mThick) {
    const tail = mThick[2]
    const arrow: FlowEdgeArrow = tail.endsWith('>') ? 'arrow' : 'open'
    return { length: mThick[0].length, label: unquoteLabel(mThick[1]), style: 'thick', arrow }
  }

  const mBare = BARE_OP_RE.exec(slice)
  if (mBare) {
    const op = mBare[1]
    // Guard `o--o`, `x--x`, or `id@-->` from matching mid-identifier (e.g. `foo--o` or `box--x`)
    if ((op.startsWith('o') || op.startsWith('x') || /^[A-Za-z0-9_-]+@/.test(mBare[0])) && /[\p{L}\p{N}_.-]/u.test(prevCh)) {
      return null
    }
    const rawLabel = mBare[2] ?? ''
    let style: FlowEdgeStyle = 'solid'
    let arrow: FlowEdgeArrow = 'arrow'
    if (op.startsWith('<-') && op.includes('.')) {
      style = 'dashed'
      arrow = 'bi'
    } else if (op.startsWith('<=')) {
      style = 'thick'
      arrow = 'bi'
    } else if (op.startsWith('<') || op.startsWith('o') || op.startsWith('x')) {
      style = 'solid'
      arrow = 'bi'
    } else if (op.startsWith('-.')) {
      style = 'dashed'
      arrow = op.endsWith('>') ? 'arrow' : 'open'
    } else if (op.startsWith('==')) {
      style = 'thick'
      arrow = op.endsWith('>') ? 'arrow' : 'open'
    } else if (op.startsWith('~~~')) {
      style = 'dashed'
      arrow = 'open'
    } else {
      style = 'solid'
      arrow = op.endsWith('>') || op.endsWith('o') || op.endsWith('x') ? 'arrow' : 'open'
    }
    return {
      length: mBare[0].length,
      label: rawLabel ? unquoteLabel(rawLabel) : '',
      style,
      arrow
    }
  }

  return null
}

function scanStatementEdges(stmt: string): {
  segments: string[]
  ops: MatchedEdgeOp[]
} {
  const segments: string[] = []
  const ops: MatchedEdgeOp[] = []
  let inQuote = false
  const bracketStack: string[] = []
  let segStart = 0

  for (let i = 0; i < stmt.length; ) {
    const ch = stmt[i]
    if (isDoubleQuoteDelimiter(stmt, i, inQuote)) {
      inQuote = !inQuote
      i++
      continue
    }
    if (inQuote) {
      i++
      continue
    }
    if (ch === '[') {
      bracketStack.push(']')
      i++
      continue
    }
    if (ch === '(') {
      bracketStack.push(')')
      i++
      continue
    }
    if (ch === '{') {
      bracketStack.push('}')
      i++
      continue
    }
    if (ch === ']' || ch === ')' || ch === '}') {
      const matchIdx = bracketStack.lastIndexOf(ch)
      if (matchIdx !== -1) {
        bracketStack.length = matchIdx
      }
      i++
      continue
    }
    if (bracketStack.length === 0) {
      const matched = matchEdgeOperatorAt(stmt, i)
      if (matched) {
        segments.push(stmt.slice(segStart, i).trim())
        ops.push(matched)
        i += matched.length
        segStart = i
        continue
      }
    }
    i++
  }

  segments.push(stmt.slice(segStart).trim())
  return { segments, ops }
}

function parseSubgraphHeader(
  rest: string,
  usedIds: Set<string>
): { id: string; title: string } {
  const trimmed = rest.trim()
  const nextAutoId = () => {
    let idx = 1
    while (usedIds.has(`SG${idx}`)) idx++
    return `SG${idx}`
  }
  if (!trimmed) {
    const id = nextAutoId()
    return { id, title: id }
  }
  // `subgraph id["Title"]` or `subgraph id [Title]` or `subgraph id[Title]`
  const bracketed = /^([\p{L}\p{N}_.-]+)\s*\[([\s\S]+)\]$/u.exec(trimmed)
  if (bracketed) {
    const id = bracketed[1]
    const title = unquoteLabel(bracketed[2]) || id
    return { id, title }
  }
  // `subgraph "Quoted Title"`
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    const title = unquoteLabel(trimmed)
    const id = nextAutoId()
    return { id, title: title || id }
  }
  // `subgraph bare_id` (no whitespace) vs `subgraph Multi Word Title`
  if (SAFE_BARE_ID_RE.test(trimmed)) {
    return { id: trimmed, title: trimmed }
  }
  const id = nextAutoId()
  return { id, title: trimmed }
}

function matchesPresetStyle(
  props: string
): { color: FlowNodeColor; borderStyle?: FlowNodeBorderStyle } | null {
  const parts = props
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
  if (parts.length === 0) return null

  const fillMatch = /fill:\s*(#[0-9A-Fa-f]{6})/i.exec(props)
  const mapped: FlowNodeColor = fillMatch
    ? (COLOR_BY_FILL.get(fillMatch[1].toUpperCase()) ?? (null as unknown as FlowNodeColor))
    : 'default'
  if (!mapped) return null
  const meta = getFlowColorMeta(mapped)
  let borderStyle: FlowNodeBorderStyle | undefined

  for (const part of parts) {
    const [kRaw, vRaw] = part.split(':').map((s) => s.trim())
    const k = (kRaw ?? '').toLowerCase()
    const v = (vRaw ?? '').toUpperCase()
    if (mapped !== 'default') {
      if (k === 'fill' && v === meta.fill.toUpperCase()) continue
      if (k === 'stroke' && v === meta.stroke.toUpperCase()) continue
      if (k === 'color' && v === meta.text.toUpperCase()) continue
    }
    if (k === 'stroke-dasharray' && /^\d+\s+\d+$/.test(vRaw ?? '')) {
      borderStyle = 'dashed'
      continue
    }
    if (k === 'stroke-width' && /^2\.5px$/i.test(vRaw ?? '')) {
      borderStyle = 'thick'
      continue
    }
    return null
  }
  return { color: mapped, ...(borderStyle ? { borderStyle } : {}) }
}

export function parseMermaidFlowchart(source: string): FlowGraph | null {
  const prepared = preprocessMermaidSource(source)
  if (!prepared) {
    return { direction: 'LR', nodes: [], edges: [] }
  }

  const rawLines = prepared.split(/\r?\n/)
  const preservedHeader: string[] = []
  const preservedFooter: string[] = []
  let idx = 0

  // 1. Collect leading YAML frontmatter (`--- ... ---`) and `%%{init: ...}%%` directives
  while (idx < rawLines.length) {
    const t = rawLines[idx].trim()
    if (!t) {
      idx++
      continue
    }
    if (t === '---') {
      const fmStart = idx
      let fmEnd = -1
      for (let k = idx + 1; k < rawLines.length; k++) {
        if (rawLines[k].trim() === '---') {
          fmEnd = k
          break
        }
      }
      if (fmEnd > fmStart) {
        for (let k = fmStart; k <= fmEnd; k++) preservedHeader.push(rawLines[k].trimEnd())
        idx = fmEnd + 1
        continue
      }
      break
    }
    if (t.startsWith('%%{')) {
      const dirLines: string[] = [rawLines[idx].trimEnd()]
      if (!t.includes('}%%')) {
        while (++idx < rawLines.length) {
          dirLines.push(rawLines[idx].trimEnd())
          if (rawLines[idx].includes('}%%')) break
        }
      }
      preservedHeader.push(...dirLines)
      idx++
      continue
    }
    if (t.startsWith('%%')) {
      idx++
      continue
    }
    break
  }

  if (idx >= rawLines.length) {
    return { direction: 'LR', nodes: [], edges: [] }
  }

  const headerLine = stripTrailingComment(rawLines[idx]).trim().replace(/;$/, '').trim()
  const headerMatch = /^(?:flowchart|graph)(?:\s+(LR|RL|TD|TB|BT))?\s*$/i.exec(headerLine)
  if (!headerMatch) return null
  idx++

  const direction = normalizeDirection(headerMatch[1])

  // Join multi-line double-quoted node labels before statement parsing
  const logicalLines: string[] = []
  const rawPositions: Record<string, FlowNodePosition> = {}
  const rawLaneMeta: Record<
    string,
    {
      color?: FlowNodeColor
      laneOrientation?: FlowLaneOrientation
      borderStyle?: FlowNodeBorderStyle
      locked?: boolean
      dividers?: number[]
      sectionTitles?: string[]
    }
  > = {}
  const rawTextAlign: Record<string, FlowTextAlign> = {}
  let rawCurveMode: FlowEdgeCurveMode | undefined
  const validColorSet = new Set<string>(FLOW_NODE_COLOR_META.map((c) => c.value))
  while (idx < rawLines.length) {
    const raw = rawLines[idx]
    const trimmed = raw.trim()
    if (!trimmed) {
      idx++
      continue
    }
    if (trimmed.startsWith('%%{')) {
      const dirLines: string[] = [raw.trimEnd()]
      if (!trimmed.includes('}%%')) {
        while (++idx < rawLines.length) {
          dirLines.push(rawLines[idx].trimEnd())
          if (rawLines[idx].includes('}%%')) break
        }
      }
      preservedHeader.push(...dirLines)
      idx++
      continue
    }
    if (trimmed.startsWith('%%')) {
      const posLineMatch = /^%%\s*@mv-pos\s+(.+)$/i.exec(trimmed)
      if (posLineMatch) {
        for (const tok of posLineMatch[1].trim().split(/\s+/)) {
          const m = /^([^:\s]+):(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,(\d+),(\d+))?$/.exec(tok)
          if (!m) continue
          const x = Math.round(Number(m[2]))
          const y = Math.round(Number(m[3]))
          if (!Number.isFinite(x) || !Number.isFinite(y)) continue
          const pos: FlowNodePosition = { x, y }
          if (m[4] && m[5]) {
            const w = Math.max(64, Math.min(2400, Math.round(Number(m[4]))))
            const h = Math.max(36, Math.min(1600, Math.round(Number(m[5]))))
            if (Number.isFinite(w) && Number.isFinite(h)) {
              pos.w = w
              pos.h = h
            }
          }
          rawPositions[m[1]] = pos
        }
      }
      const laneLineMatch = /^%%\s*@mv-lane\s+(.+)$/i.exec(trimmed)
      if (laneLineMatch) {
        for (const tok of laneLineMatch[1].trim().split(/\s+/)) {
          const m = /^([^:\s]+):([a-z]+):([a-z]+)(?::(solid|dashed|thick))?(?::(locked))?$/i.exec(tok)
          if (!m) continue
          const color = validColorSet.has(m[2]) ? (m[2] as FlowNodeColor) : undefined
          const orient: FlowLaneOrientation | undefined =
            m[3] === 'horizontal' || m[3] === 'vertical' ? m[3] : undefined
          const borderRaw = m[4]?.toLowerCase()
          const borderStyle: FlowNodeBorderStyle | undefined =
            borderRaw === 'dashed' || borderRaw === 'thick' ? borderRaw : undefined
          const locked = m[5]?.toLowerCase() === 'locked'
          rawLaneMeta[m[1]] = {
            ...(rawLaneMeta[m[1]] ?? {}),
            ...(color && color !== 'default' ? { color } : {}),
            ...(orient ? { laneOrientation: orient } : {}),
            ...(borderStyle ? { borderStyle } : {}),
            ...(locked ? { locked: true } : {})
          }
        }
      }
      const laneDivMatch = /^%%\s*@mv-lane-div\s+(.+)$/i.exec(trimmed)
      if (laneDivMatch) {
        for (const tok of laneDivMatch[1].trim().split(/\s+/)) {
          const colonIdx = tok.indexOf(':')
          if (colonIdx <= 0) continue
          const sgId = tok.slice(0, colonIdx)
          const ratios = normalizeLaneDividers(
            tok
              .slice(colonIdx + 1)
              .split(',')
              .map((s) => Number(s))
          )
          if (ratios.length > 0) {
            rawLaneMeta[sgId] = { ...(rawLaneMeta[sgId] ?? {}), dividers: ratios }
          }
        }
      }
      const laneSecMatch = /^%%\s*@mv-lane-sec\s+(.+)$/i.exec(trimmed)
      if (laneSecMatch) {
        for (const tok of laneSecMatch[1].trim().split(/\s+/)) {
          const colonIdx = tok.indexOf(':')
          if (colonIdx <= 0) continue
          const sgId = tok.slice(0, colonIdx)
          const titles = tok
            .slice(colonIdx + 1)
            .split('|')
            .map((part) => {
              try {
                return decodeURIComponent(part)
              } catch {
                return part
              }
            })
          if (titles.some((t) => Boolean(t.trim()))) {
            rawLaneMeta[sgId] = { ...(rawLaneMeta[sgId] ?? {}), sectionTitles: titles }
          }
        }
      }
      const alignLineMatch = /^%%\s*@mv-align\s+(.+)$/i.exec(trimmed)
      if (alignLineMatch) {
        for (const tok of alignLineMatch[1].trim().split(/\s+/)) {
          const m = /^([^:\s]+):(left|center|right)$/i.exec(tok)
          if (!m) continue
          const val = m[2].toLowerCase() as FlowTextAlign
          if (val !== 'center') rawTextAlign[m[1]] = val
        }
      }
      const metaLineMatch = /^%%\s*@mv-meta\s+(.+)$/i.exec(trimmed)
      if (metaLineMatch) {
        for (const tok of metaLineMatch[1].trim().split(/\s+/)) {
          const cm = /^curve:(smoothstep|bezier|straight)$/i.exec(tok)
          if (cm) rawCurveMode = cm[1].toLowerCase() as FlowEdgeCurveMode
        }
      }
      idx++
      continue
    }
    let acc = stripTrailingComment(raw).trim()
    while (acc && hasUnclosedDoubleQuote(acc) && idx + 1 < rawLines.length) {
      idx++
      acc += '<br/>' + stripTrailingComment(rawLines[idx]).trim()
    }
    if (acc) logicalLines.push(acc)
    idx++
  }

  const nodes: FlowNode[] = []
  const nodeMap = new Map<string, FlowNode>()
  const edges: FlowEdge[] = []
  const subgraphs: FlowSubgraph[] = []
  const subgraphMap = new Map<string, FlowSubgraph>()
  const subgraphStack: FlowSubgraph[] = []
  const usedIds = new Set<string>()
  const deferredStyles: Array<{ targetId: string; props: string }> = []
  let edgeSeq = 1
  let inAccDescrBlock = false

  const upsertNode = (tok: ParsedNodeToken, standaloneInSubgraph = false): FlowNode => {
    const currentSg = subgraphStack.length > 0 ? subgraphStack[subgraphStack.length - 1] : undefined
    const existing = nodeMap.get(tok.id)
    if (existing) {
      if (tok.label !== undefined) existing.label = tok.label
      if (tok.shape !== undefined) {
        existing.shape = tok.shape
        if (tok.shapeVariant) existing.shapeVariant = tok.shapeVariant
        else delete existing.shapeVariant
      }
      if (tok.className) existing.className = tok.className
      // Only pull an already-known node into a subgraph when explicitly declared inside it
      // (standalone statement or with explicit label/shape), not when merely referenced as an edge endpoint.
      if (currentSg && !existing.subgraphId && (standaloneInSubgraph || tok.label !== undefined || tok.shape !== undefined)) {
        existing.subgraphId = currentSg.id
      }
      return existing
    }
    const created: FlowNode = {
      id: tok.id,
      label: tok.label ?? tok.id,
      shape: tok.shape ?? 'process',
      color: 'default',
      ...(currentSg ? { subgraphId: currentSg.id } : {}),
      ...(tok.className ? { className: tok.className } : {}),
      ...(tok.shapeVariant ? { shapeVariant: tok.shapeVariant } : {})
    }
    usedIds.add(tok.id)
    nodeMap.set(tok.id, created)
    nodes.push(created)
    return created
  }

  for (const logicalLine of logicalLines) {
    if (inAccDescrBlock) {
      preservedFooter.push(logicalLine)
      if (logicalLine.includes('}')) inAccDescrBlock = false
      continue
    }

    const statements = splitSemicolonStatements(logicalLine)
    for (const stmt of statements) {
      if (!stmt) continue

      // Accessibility directives
      if (/^accTitle\s*:/i.test(stmt) || /^accDescr\s*:/i.test(stmt)) {
        preservedFooter.push(stmt)
        continue
      }
      if (/^accDescr\s*\{/i.test(stmt)) {
        preservedFooter.push(stmt)
        if (!stmt.includes('}')) inAccDescrBlock = true
        continue
      }

      // Subgraph start
      const sgMatch = /^subgraph\b(.*)$/i.exec(stmt)
      if (sgMatch) {
        const parsedSg = parseSubgraphHeader(sgMatch[1], usedIds)
        const parentSg = subgraphStack.length > 0 ? subgraphStack[subgraphStack.length - 1] : undefined
        const sg: FlowSubgraph = {
          id: parsedSg.id,
          title: parsedSg.title,
          ...(parentSg ? { parentId: parentSg.id } : {})
        }
        usedIds.add(sg.id)
        if (!subgraphMap.has(sg.id)) {
          subgraphMap.set(sg.id, sg)
          subgraphs.push(sg)
        }
        subgraphStack.push(subgraphMap.get(sg.id)!)
        continue
      }

      // Subgraph end
      if (/^end$/i.test(stmt)) {
        if (subgraphStack.length === 0) return null
        subgraphStack.pop()
        continue
      }

      // Direction directive inside a subgraph
      const dirMatch = /^direction\s+(LR|RL|TD|TB|BT)$/i.exec(stmt)
      if (dirMatch) {
        if (subgraphStack.length > 0) {
          subgraphStack[subgraphStack.length - 1].direction = normalizeDirection(dirMatch[1])
        }
        continue
      }

      // Preserved styling & interactive directives
      if (/^(?:classDef|class|linkStyle|click)\b/i.test(stmt)) {
        preservedFooter.push(stmt)
        continue
      }

      // Style directives (deferred until all nodes & subgraphs are discovered)
      const styleMatch = /^style\s+([\p{L}\p{N}_.-]+)\s+(.+)$/iu.exec(stmt)
      if (styleMatch) {
        deferredStyles.push({ targetId: styleMatch[1], props: styleMatch[2].trim() })
        continue
      }

      // Edges & node declarations
      const { segments, ops } = scanStatementEdges(stmt)
      if (ops.length === 0) {
        const groupParts = splitAmpersandGroup(stmt)
        for (const part of groupParts) {
          const tok = parseNodeToken(part)
          if (!tok) return null
          // If this bare ID refers to an already-declared subgraph, don't duplicate it as a node
          if (!tok.label && !tok.shape && subgraphMap.has(tok.id)) continue
          upsertNode(tok, true)
        }
        continue
      }

      const groupIds: string[][] = []
      for (const seg of segments) {
        if (!seg) return null
        const parts = splitAmpersandGroup(seg)
        if (parts.length === 0) return null
        const ids: string[] = []
        for (const part of parts) {
          const tok = parseNodeToken(part)
          if (!tok) return null
          if (!tok.label && !tok.shape && subgraphMap.has(tok.id)) {
            ids.push(tok.id)
          } else {
            ids.push(upsertNode(tok).id)
          }
        }
        groupIds.push(ids)
      }

      for (let k = 0; k < ops.length; k++) {
        const op = ops[k]
        const fromList = groupIds[k]
        const toList = groupIds[k + 1]
        for (const fromId of fromList) {
          for (const toId of toList) {
            const edge: FlowEdge = {
              id: `e${edgeSeq++}`,
              from: fromId,
              to: toId,
              label: op.label,
              ...(op.style === 'dashed' ? { dashed: true } : {}),
              ...(op.style === 'thick' ? { style: 'thick' } : {}),
              ...(op.arrow !== 'arrow' ? { arrow: op.arrow } : {})
            }
            edges.push(edge)
          }
        }
      }
    }
  }

  // Unclosed subgraph indicates malformed syntax -> bail safely to source mode
  if (subgraphStack.length > 0) return null

  // Apply deferred style directives
  for (const { targetId, props } of deferredStyles) {
    const node = nodeMap.get(targetId)
    if (node) {
      const preset = matchesPresetStyle(props)
      if (preset) {
        node.color = preset.color
        if (preset.borderStyle) node.borderStyle = preset.borderStyle
      } else {
        node.customStyle = props
      }
      continue
    }
    const sg = subgraphMap.get(targetId)
    if (sg) {
      const preset = matchesPresetStyle(props.replace(/,?\s*stroke-width:\s*1\.5px/i, ''))
      if (preset && preset.color !== 'default' && !preset.borderStyle) {
        sg.color = preset.color
        continue
      }
    }
    preservedFooter.push(`style ${targetId} ${props}`)
  }

  for (const node of nodes) {
    if (rawTextAlign[node.id]) {
      node.textAlign = rawTextAlign[node.id]
    }
  }

  for (const sg of subgraphs) {
    if (rawTextAlign[sg.id]) {
      sg.textAlign = rawTextAlign[sg.id]
    }
    const meta = rawLaneMeta[sg.id]
    if (!meta) continue
    if (meta.color) sg.color = meta.color
    if (meta.laneOrientation) sg.laneOrientation = meta.laneOrientation
    if (meta.borderStyle) sg.borderStyle = meta.borderStyle
    if (meta.locked) sg.locked = true
    if (meta.dividers && meta.dividers.length > 0) {
      sg.dividers = meta.dividers
      if (meta.sectionTitles && meta.sectionTitles.length > 0) {
        sg.sectionTitles = Array.from(
          { length: meta.dividers.length + 1 },
          (_, idx) => meta.sectionTitles?.[idx] ?? ''
        )
      }
    }
  }

  const positions: Record<string, FlowNodePosition> = {}
  for (const node of nodes) {
    if (rawPositions[node.id]) {
      positions[node.id] = rawPositions[node.id]
    }
  }
  for (const sg of subgraphs) {
    if (rawPositions[sg.id]) {
      positions[sg.id] = rawPositions[sg.id]
    }
  }

  const graph: FlowGraph = {
    direction,
    nodes,
    edges,
    ...(subgraphs.length > 0 ? { subgraphs } : {}),
    ...(preservedHeader.length > 0 ? { preservedHeader } : {}),
    ...(preservedFooter.length > 0 ? { preservedFooter } : {}),
    ...(Object.keys(positions).length > 0 ? { positions } : {}),
    ...(rawCurveMode && rawCurveMode !== 'smoothstep' ? { curveMode: rawCurveMode } : {})
  }
  return graph
}

/**
 * Best-effort repair for complex flowcharts pasted from legacy Markdown editors (Typora / Notion / AI chats)
 * when Mermaid v12 rejects unquoted parentheses or punctuation inside node/edge labels.
 */
export function repairPastedFlowchartForRender(source: string): string | null {
  const prepared = preprocessMermaidSource(source)
  if (!prepared) return null

  // Fast path: if our tolerant flowchart parser understands the diagram, canonical serialization
  // automatically quotes every label & edge label cleanly while preserving subgraphs and directives.
  const parsed = parseMermaidFlowchart(prepared)
  if (parsed && (parsed.nodes.length > 0 || (parsed.subgraphs?.length ?? 0) > 0)) {
    const canonical = serializeFlowchartToMermaid(parsed)
    if (canonical.trim() && canonical.trim() !== prepared.trim()) {
      return canonical
    }
  }

  // Fallback for flowcharts that still failed strict parsing: auto-quote bare `[...]` labels containing `(` or `)`
  if (!/^(?:---[\s\S]*?---\s*)?(?:%%\{[\s\S]*?\}%%\s*)*(?:flowchart|graph)\b/im.test(prepared)) {
    return null
  }
  let changed = false
  const repaired = prepared.replace(
    /([\p{L}\p{N}_.-]+)\[([^[\]"\n]+)\]/gu,
    (full, id: string, inner: string) => {
      // Skip compound shape delimiters `[(...)]`, `[/.../]`, `[\...\]`, `[/...\]`, `[\.../]`
      if (
        (inner.startsWith('(') && inner.endsWith(')')) ||
        (inner.startsWith('/') && (inner.endsWith('/') || inner.endsWith('\\'))) ||
        (inner.startsWith('\\') && (inner.endsWith('/') || inner.endsWith('\\')))
      ) {
        return full
      }
      if (/[(){}<>:#]/.test(inner)) {
        changed = true
        return `${id}["${inner.replace(/"/g, "'")}"]`
      }
      return full
    }
  )
  return changed ? repaired : null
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

export function nextFlowSubgraphId(
  subgraphs: readonly FlowSubgraph[],
  nodes: readonly FlowNode[]
): string {
  const used = new Set<string>([...subgraphs.map((s) => s.id), ...nodes.map((n) => n.id)])
  let idx = subgraphs.length + 1
  while (used.has(`SG${idx}`)) idx++
  return `SG${idx}`
}

export function cloneFlowGraph(graph: FlowGraph): FlowGraph {
  return {
    direction: graph.direction,
    nodes: graph.nodes.map((n) => ({ ...n })),
    edges: graph.edges.map((e) => ({ ...e })),
    ...(graph.subgraphs
      ? {
          subgraphs: graph.subgraphs.map((s) => ({
            ...s,
            ...(s.dividers ? { dividers: [...s.dividers] } : {}),
            ...(s.sectionTitles ? { sectionTitles: [...s.sectionTitles] } : {})
          }))
        }
      : {}),
    ...(graph.preservedHeader ? { preservedHeader: [...graph.preservedHeader] } : {}),
    ...(graph.preservedFooter ? { preservedFooter: [...graph.preservedFooter] } : {}),
    ...(graph.positions
      ? {
          positions: Object.fromEntries(
            Object.entries(graph.positions).map(([k, v]) => [
              k,
              {
                x: v.x,
                y: v.y,
                ...(typeof v.w === 'number' ? { w: v.w } : {}),
                ...(typeof v.h === 'number' ? { h: v.h } : {})
              }
            ])
          )
        }
      : {}),
    ...(graph.curveMode ? { curveMode: graph.curveMode } : {})
  }
}

const LAYOUT_GRID = 16
const snapToGrid = (n: number) => Math.round(n / LAYOUT_GRID) * LAYOUT_GRID

export interface FlowNodeSizeMap {
  readonly [nodeId: string]: { w: number; h: number }
}

function estimateLayoutNodeSize(
  node: FlowNode,
  positions?: Readonly<Record<string, FlowNodePosition>>,
  measuredSizes?: FlowNodeSizeMap
): { w: number; h: number } {
  const m = measuredSizes?.[node.id]
  if (m && Number.isFinite(m.w) && Number.isFinite(m.h) && m.w >= 48 && m.h >= 28) {
    return { w: Math.round(m.w), h: Math.round(m.h) }
  }
  const saved = positions?.[node.id]
  const def = getFlowShapeDefaultDimensions(getFlowVisualShapeKey(node))
  if (saved?.w && saved?.h) {
    return { w: Math.round(saved.w), h: Math.round(saved.h) }
  }
  const lines = (node.label || '').split('\n')
  const longestChars = lines.reduce((acc, line) => {
    let units = 0
    for (const ch of line) units += ch.charCodeAt(0) > 127 ? 1.85 : 1
    return Math.max(acc, units)
  }, 0)
  const estW = Math.max(def.w, Math.min(300, Math.round(longestChars * 7.5 + 48)))
  const estH = Math.max(def.h, Math.round(lines.length * 20 + 28))
  return {
    w: saved?.w ? Math.round(saved.w) : estW,
    h: saved?.h ? Math.round(saved.h) : estH
  }
}

interface DagRankResult {
  rank: Map<string, number>
  layers: Map<number, FlowNode[]>
  maxRank: number
  dagOut: Map<string, string[]>
  dagIn: Map<string, string[]>
}

/**
 * Cycle-safe longest-path layering + 4-pass Sugiyama barycenter crossing minimization.
 * Uses existing visual cross-axis order as a gentle tie-breaker so "一键整理" keeps
 * user-intended branch order (e.g. "通过" above "退回") while untangling spaghetti wires.
 */
function computeDagRanksAndOrder(
  nodes: readonly FlowNode[],
  edges: readonly FlowEdge[],
  positions: Readonly<Record<string, FlowNodePosition>> | undefined,
  horizontal: boolean
): DagRankResult {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]))
  const orderIdx = new Map(nodes.map((n, i) => [n.id, i]))
  const rawOut = new Map<string, string[]>()
  const rawIn = new Map<string, number>()
  for (const n of nodes) {
    rawOut.set(n.id, [])
    rawIn.set(n.id, 0)
  }
  for (const e of edges) {
    if (!nodeMap.has(e.from) || !nodeMap.has(e.to) || e.from === e.to) continue
    rawOut.get(e.from)!.push(e.to)
    rawIn.set(e.to, (rawIn.get(e.to) ?? 0) + 1)
  }

  // 1) DFS back-edge detection (start from roots first so cycles always break at the true retry edge)
  const visited = new Set<string>()
  const onStack = new Set<string>()
  const backEdges = new Set<string>()
  const dfsVisit = (u: string) => {
    visited.add(u)
    onStack.add(u)
    for (const v of rawOut.get(u) ?? []) {
      if (onStack.has(v)) {
        backEdges.add(`${u}->${v}`)
      } else if (!visited.has(v)) {
        dfsVisit(v)
      }
    }
    onStack.delete(u)
  }
  const rootsFirst = [...nodes].sort((a, b) => {
    const da = rawIn.get(a.id) ?? 0
    const db = rawIn.get(b.id) ?? 0
    if ((da === 0) !== (db === 0)) return da === 0 ? -1 : 1
    return (orderIdx.get(a.id) ?? 0) - (orderIdx.get(b.id) ?? 0)
  })
  for (const n of rootsFirst) {
    if (!visited.has(n.id)) dfsVisit(n.id)
  }

  // 2) Build acyclic forward graph & assign longest-path ranks via Kahn topological sort
  const dagOut = new Map<string, string[]>()
  const dagIn = new Map<string, string[]>()
  const inDeg = new Map<string, number>()
  for (const n of nodes) {
    dagOut.set(n.id, [])
    dagIn.set(n.id, [])
    inDeg.set(n.id, 0)
  }
  const seenEdge = new Set<string>()
  for (const e of edges) {
    if (!nodeMap.has(e.from) || !nodeMap.has(e.to) || e.from === e.to) continue
    const key = `${e.from}->${e.to}`
    if (backEdges.has(key) || seenEdge.has(key)) continue
    seenEdge.add(key)
    dagOut.get(e.from)!.push(e.to)
    dagIn.get(e.to)!.push(e.from)
    inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1)
  }

  const rank = new Map<string, number>()
  const queue: string[] = []
  for (const n of nodes) {
    if ((inDeg.get(n.id) ?? 0) === 0) {
      rank.set(n.id, 0)
      queue.push(n.id)
    }
  }
  while (queue.length > 0) {
    const u = queue.shift()!
    const ur = rank.get(u) ?? 0
    for (const v of dagOut.get(u) ?? []) {
      const nextR = Math.max(rank.get(v) ?? 0, ur + 1)
      rank.set(v, nextR)
      const rem = (inDeg.get(v) ?? 1) - 1
      inDeg.set(v, rem)
      if (rem === 0) queue.push(v)
    }
  }
  for (const n of nodes) {
    if (!rank.has(n.id)) rank.set(n.id, 0)
  }

  // Pull pure source roots closer to their earliest child so secondary inputs stay adjacent to merges
  for (const n of nodes) {
    if ((dagIn.get(n.id)?.length ?? 0) === 0) {
      const children = dagOut.get(n.id) ?? []
      if (children.length > 0) {
        const minChildRank = Math.min(...children.map((c) => rank.get(c) ?? 1))
        if (minChildRank > 1) {
          rank.set(n.id, minChildRank - 1)
        }
      }
    }
  }

  // Normalize min rank back to 0
  let minRank = Infinity
  let maxRank = 0
  for (const r of rank.values()) {
    if (r < minRank) minRank = r
  }
  if (!Number.isFinite(minRank)) minRank = 0
  const layers = new Map<number, FlowNode[]>()
  for (const n of nodes) {
    const r = (rank.get(n.id) ?? 0) - minRank
    rank.set(n.id, r)
    if (r > maxRank) maxRank = r
    const bucket = layers.get(r) ?? []
    bucket.push(n)
    layers.set(r, bucket)
  }

  // Initial intra-layer order: preserve existing cross-axis order when available
  const priorCross = (n: FlowNode) => {
    const p = positions?.[n.id]
    if (!p) return Number.POSITIVE_INFINITY
    return horizontal ? p.y : p.x
  }
  for (const bucket of layers.values()) {
    bucket.sort((a, b) => {
      const ca = priorCross(a)
      const cb = priorCross(b)
      if (Number.isFinite(ca) && Number.isFinite(cb) && Math.abs(ca - cb) > 6) {
        return ca - cb
      }
      return (orderIdx.get(a.id) ?? 0) - (orderIdx.get(b.id) ?? 0)
    })
  }

  // 3) 4-pass Sugiyama Barycenter crossing minimization
  const slotOf = new Map<string, number>()
  const refreshSlots = () => {
    for (let r = 0; r <= maxRank; r++) {
      const bucket = layers.get(r) ?? []
      bucket.forEach((n, i) => slotOf.set(n.id, i))
    }
  }
  refreshSlots()

  for (let pass = 0; pass < 4; pass++) {
    const forward = pass % 2 === 0
    const start = forward ? 1 : maxRank - 1
    const end = forward ? maxRank : 0
    const step = forward ? 1 : -1
    for (let r = start; forward ? r <= end : r >= end; r += step) {
      const bucket = layers.get(r)
      if (!bucket || bucket.length <= 1) continue
      const scored = bucket.map((n, curIdx) => {
        const neighbors = forward ? dagIn.get(n.id) ?? [] : dagOut.get(n.id) ?? []
        const neighborSlots = neighbors
          .map((id) => slotOf.get(id))
          .filter((v): v is number => v !== undefined)
        const bary =
          neighborSlots.length > 0
            ? neighborSlots.reduce((s, v) => s + v, 0) / neighborSlots.length
            : curIdx
        return { node: n, bary, curIdx }
      })
      scored.sort((a, b) => {
        if (Math.abs(a.bary - b.bary) > 0.001) return a.bary - b.bary
        return a.curIdx - b.curIdx
      })
      layers.set(
        r,
        scored.map((item) => item.node)
      )
      refreshSlots()
    }
  }

  return { rank, layers, maxRank, dagOut, dagIn }
}

/**
 * Resolves overlap along a 1D cross-axis while keeping nodes close to their desired parent/child
 * centers and strictly preserving their barycenter ordering.
 */
function resolveCrossCollisions(
  items: Array<{ id: string; size: number; desiredCenter: number }>,
  crossGap: number
): Map<string, number> {
  const out = new Map<string, number>()
  if (items.length === 0) return out
  const centers = items.map((it) => it.desiredCenter)
  // Forward push to guarantee minimum clearance
  for (let i = 1; i < items.length; i++) {
    const minCenter = centers[i - 1] + (items[i - 1].size + items[i].size) / 2 + crossGap
    if (centers[i] < minCenter) centers[i] = minCenter
  }
  // Gently re-center the shifted group around the mean of desired centers so branches stay symmetric
  const desiredMean = items.reduce((s, it) => s + it.desiredCenter, 0) / items.length
  const actualMean = centers.reduce((s, c) => s + c, 0) / items.length
  const shift = desiredMean - actualMean
  for (let i = 0; i < items.length; i++) {
    out.set(items[i].id, centers[i] + shift)
  }
  return out
}

/** Lays out a single connected component (or node subset) with variable node sizes & centered alignment. */
function layoutFlowSubset(
  nodes: readonly FlowNode[],
  edges: readonly FlowEdge[],
  direction: FlowDirection,
  sizes: ReadonlyMap<string, { w: number; h: number }>,
  positions: Readonly<Record<string, FlowNodePosition>> | undefined
): { coords: Record<string, FlowNodePosition>; width: number; height: number } {
  const coords: Record<string, FlowNodePosition> = {}
  if (nodes.length === 0) return { coords, width: 0, height: 0 }

  const horizontal = direction === 'LR' || direction === 'RL'
  const reversed = direction === 'RL' || direction === 'BT'
  const { rank, layers, maxRank, dagOut, dagIn } = computeDagRanksAndOrder(
    nodes,
    edges,
    positions,
    horizontal
  )

  // Check whether any edge crossing between adjacent ranks carries a text label (needs slightly wider gutter)
  const labeledBetween = new Set<number>()
  for (const e of edges) {
    if (!e.label || !e.label.trim()) continue
    const rf = rank.get(e.from)
    const rt = rank.get(e.to)
    if (rf === undefined || rt === undefined || rf === rt) continue
    const lo = Math.min(rf, rt)
    const hi = Math.max(rf, rt)
    for (let r = lo; r < hi; r++) labeledBetween.add(r)
  }

  const orderedRanks: number[] = []
  for (let i = 0; i <= maxRank; i++) {
    orderedRanks.push(reversed ? maxRank - i : i)
  }

  // Exact per-layer main-axis span using real node widths/heights
  const layerMainSpan = new Map<number, number>()
  for (let r = 0; r <= maxRank; r++) {
    const bucket = layers.get(r) ?? []
    let maxSpan = horizontal ? 156 : 56
    for (const n of bucket) {
      const sz = sizes.get(n.id) ?? { w: 168, h: 52 }
      maxSpan = Math.max(maxSpan, horizontal ? sz.w : sz.h)
    }
    layerMainSpan.set(r, maxSpan)
  }

  const layerMainStart = new Map<number, number>()
  let mainCursor = 0
  for (let i = 0; i < orderedRanks.length; i++) {
    const r = orderedRanks[i]
    layerMainStart.set(r, mainCursor)
    const span = layerMainSpan.get(r) ?? (horizontal ? 168 : 64)
    const nextRank = orderedRanks[i + 1]
    const pairKey = nextRank !== undefined ? Math.min(r, nextRank) : -1
    const hasLabel = pairKey >= 0 && labeledBetween.has(pairKey)
    const gap = horizontal ? (hasLabel ? 92 : 68) : hasLabel ? 76 : 56
    mainCursor += span + (i < orderedRanks.length - 1 ? gap : 0)
  }

  // Cross-axis placement: initialize each layer evenly, then run 2 parent/child centering sweeps
  const crossGap = horizontal ? 44 : 52
  const crossCenter = new Map<string, number>()

  for (let r = 0; r <= maxRank; r++) {
    const bucket = layers.get(r) ?? []
    let cursor = 0
    const raw: Array<{ id: string; center: number }> = []
    for (const n of bucket) {
      const sz = sizes.get(n.id) ?? { w: 168, h: 52 }
      const dim = horizontal ? sz.h : sz.w
      raw.push({ id: n.id, center: cursor + dim / 2 })
      cursor += dim + crossGap
    }
    const total = Math.max(0, cursor - crossGap)
    for (const item of raw) {
      crossCenter.set(item.id, item.center - total / 2)
    }
  }

  // Two centering passes: align children to parents' midpoint, then center parents over children
  for (let sweep = 0; sweep < 2; sweep++) {
    for (let r = 1; r <= maxRank; r++) {
      const bucket = layers.get(r) ?? []
      if (bucket.length === 0) continue
      const items = bucket.map((n) => {
        const sz = sizes.get(n.id) ?? { w: 168, h: 52 }
        const dim = horizontal ? sz.h : sz.w
        const parents = (dagIn.get(n.id) ?? []).filter((p) => crossCenter.has(p))
        const desired =
          parents.length > 0
            ? parents.reduce((s, p) => s + crossCenter.get(p)!, 0) / parents.length
            : crossCenter.get(n.id) ?? 0
        return { id: n.id, size: dim, desiredCenter: desired }
      })
      const placed = resolveCrossCollisions(items, crossGap)
      for (const [id, c] of placed.entries()) crossCenter.set(id, c)
    }
    for (let r = maxRank - 1; r >= 0; r--) {
      const bucket = layers.get(r) ?? []
      if (bucket.length === 0) continue
      const items = bucket.map((n) => {
        const sz = sizes.get(n.id) ?? { w: 168, h: 52 }
        const dim = horizontal ? sz.h : sz.w
        const children = (dagOut.get(n.id) ?? []).filter((c) => crossCenter.has(c))
        const desired =
          children.length > 0
            ? children.reduce((s, c) => s + crossCenter.get(c)!, 0) / children.length
            : crossCenter.get(n.id) ?? 0
        return { id: n.id, size: dim, desiredCenter: desired }
      })
      const placed = resolveCrossCollisions(items, crossGap)
      for (const [id, c] of placed.entries()) crossCenter.set(id, c)
    }
  }

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const n of nodes) {
    const r = rank.get(n.id) ?? 0
    const sz = sizes.get(n.id) ?? { w: 168, h: 52 }
    const mStart = layerMainStart.get(r) ?? 0
    const mSpan = layerMainSpan.get(r) ?? (horizontal ? sz.w : sz.h)
    const cMid = crossCenter.get(n.id) ?? 0
    const x = horizontal ? mStart + (mSpan - sz.w) / 2 : cMid - sz.w / 2
    const y = horizontal ? cMid - sz.h / 2 : mStart + (mSpan - sz.h) / 2
    coords[n.id] = { x, y }
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x + sz.w)
    maxY = Math.max(maxY, y + sz.h)
  }

  // Normalize subset origin to (0, 0) while keeping exact 1px centerlines (never 16px-quantizing opposite edges into Z-kinks!)
  const originX0 = Math.round(minX)
  const originY0 = Math.round(minY)
  for (const n of nodes) {
    coords[n.id] = {
      x: Math.round(coords[n.id].x - originX0),
      y: Math.round(coords[n.id].y - originY0)
    }
  }
  return {
    coords,
    width: Math.max(0, Math.round(maxX - originX0)),
    height: Math.max(0, Math.round(maxY - originY0))
  }
}

/** Splits a node list into weakly connected components while preserving relative declaration/visual order. */
function splitWeakComponents(
  nodes: readonly FlowNode[],
  edges: readonly FlowEdge[],
  positions: Readonly<Record<string, FlowNodePosition>> | undefined
): FlowNode[][] {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]))
  const adj = new Map<string, string[]>()
  for (const n of nodes) adj.set(n.id, [])
  for (const e of edges) {
    if (!nodeMap.has(e.from) || !nodeMap.has(e.to) || e.from === e.to) continue
    adj.get(e.from)!.push(e.to)
    adj.get(e.to)!.push(e.from)
  }
  const visited = new Set<string>()
  const comps: FlowNode[][] = []
  for (const n of nodes) {
    if (visited.has(n.id)) continue
    const comp: FlowNode[] = []
    const q = [n.id]
    visited.add(n.id)
    while (q.length > 0) {
      const cur = q.shift()!
      comp.push(nodeMap.get(cur)!)
      for (const nxt of adj.get(cur) ?? []) {
        if (!visited.has(nxt)) {
          visited.add(nxt)
          q.push(nxt)
        }
      }
    }
    comps.push(comp)
  }
  if (comps.length > 1 && positions) {
    const score = (c: FlowNode[]) => {
      let best = Number.POSITIVE_INFINITY
      for (const n of c) {
        const p = positions[n.id]
        if (p) best = Math.min(best, p.y + p.x * 0.25)
      }
      return best
    }
    comps.sort((a, b) => score(a) - score(b))
  }
  return comps
}

/**
 * Intelligently tidies members inside a single swimlane while respecting its orientation,
 * internal dividers/section titles, actual node sizes, and branch topology.
 */
export function computeSingleSwimlaneLayout(
  graph: FlowGraph,
  sgId: string,
  measuredSizes?: FlowNodeSizeMap,
  minBodySpan = 0
): Record<string, FlowNodePosition> {
  const result: Record<string, FlowNodePosition> = {}
  const sg = (graph.subgraphs ?? []).find((s) => s.id === sgId)
  if (!sg) return result
  const members = graph.nodes.filter((n) => n.subgraphId === sgId)
  const positions = graph.positions ?? {}
  const prevLane =
    positions[sgId] && positions[sgId].w && positions[sgId].h
      ? positions[sgId]
      : computeSubgraphEnclosingBounds(sg, graph.nodes, positions)
  const isHoriz = sg.laneOrientation === 'horizontal'
  const headerMain = isHoriz ? 44 : 40
  const padMain = 28
  const padCross = 28
  if (members.length === 0) {
    result[sgId] = { ...prevLane }
    return result
  }

  const memberIds = new Set(members.map((m) => m.id))
  const memberEdges = graph.edges.filter((e) => memberIds.has(e.from) && memberIds.has(e.to))
  const sizes = new Map<string, { w: number; h: number }>()
  for (const m of members) {
    sizes.set(m.id, estimateLayoutNodeSize(m, positions, measuredSizes))
  }

  const divs = normalizeLaneDividers(sg.dividers)
  const laneDir: FlowDirection = isHoriz ? 'LR' : 'TD'
  const hasSecTitles = Boolean(sg.sectionTitles && sg.sectionTitles.some((t) => Boolean(t?.trim())))
  const titleOffset = hasSecTitles ? 24 : 0

  if (divs.length > 0) {
    // Compartment-aware layout: keep nodes cleanly inside their phase compartments without overlapping dividers
    const stops = [0, ...divs, 1]
    const secCount = stops.length - 1
    const prevBodyOrigin = isHoriz ? prevLane.x + headerMain : prevLane.y + headerMain
    const prevBodySpan = Math.max(1, (isHoriz ? prevLane.w ?? 560 : prevLane.h ?? 360) - headerMain)
    const { rank, maxRank } = computeDagRanksAndOrder(members, memberEdges, positions, isHoriz)
    const buckets: FlowNode[][] = Array.from({ length: secCount }, () => [])

    for (const m of members) {
      const mp = positions[m.id]
      const sz = sizes.get(m.id)!
      let secIdx = -1
      if (mp) {
        const center = isHoriz ? mp.x + sz.w / 2 : mp.y + sz.h / 2
        const rel = (center - prevBodyOrigin) / prevBodySpan
        if (rel >= -0.05 && rel <= 1.05) {
          for (let i = 0; i < secCount; i++) {
            if (rel <= stops[i + 1] || i === secCount - 1) {
              secIdx = i
              break
            }
          }
        }
      }
      if (secIdx < 0) {
        const r = rank.get(m.id) ?? 0
        secIdx = Math.min(secCount - 1, Math.floor((r / Math.max(1, maxRank + 1)) * secCount))
      }
      buckets[secIdx].push(m)
    }

    const secLayouts = buckets.map((bNodes) => {
      const bIds = new Set(bNodes.map((n) => n.id))
      const bEdges = memberEdges.filter((e) => bIds.has(e.from) && bIds.has(e.to))
      return layoutFlowSubset(bNodes, bEdges, laneDir, sizes, positions)
    })

    // Ensure total body span fits every compartment's width/height comfortably without colliding with dividers
    let requiredBodySpan = prevBodySpan
    let maxCrossSpan = isHoriz ? 120 : 200
    for (let i = 0; i < secCount; i++) {
      const frac = Math.max(0.06, stops[i + 1] - stops[i])
      const lay = secLayouts[i]
      const neededMain = isHoriz
        ? lay.width + padMain * 2
        : lay.height + padMain * 2 + titleOffset
      const neededCross = isHoriz ? lay.height + titleOffset : lay.width
      if (buckets[i].length > 0) {
        requiredBodySpan = Math.max(requiredBodySpan, neededMain / frac)
        maxCrossSpan = Math.max(maxCrossSpan, neededCross)
      }
    }
    const finalBodySpan = snapToGrid(Math.max(isHoriz ? 440 : 320, minBodySpan, requiredBodySpan))
    const finalCross = snapToGrid(Math.max(isHoriz ? 164 : 260, maxCrossSpan + padCross * 2))

    for (let i = 0; i < secCount; i++) {
      const bNodes = buckets[i]
      if (bNodes.length === 0) continue
      const lay = secLayouts[i]
      const segStart = stops[i] * finalBodySpan
      const segSpan = (stops[i + 1] - stops[i]) * finalBodySpan
      for (const n of bNodes) {
        const c = lay.coords[n.id]
        const prev = positions[n.id]
        if (isHoriz) {
          const offsetX = Math.max(padMain, (segSpan - lay.width) / 2)
          const availH = finalCross - padCross * 2 - titleOffset
          const offsetY = padCross + titleOffset + Math.max(0, (availH - lay.height) / 2)
          result[n.id] = {
            x: Math.round(prevLane.x + headerMain + segStart + offsetX + c.x),
            y: Math.round(prevLane.y + offsetY + c.y),
            ...(prev?.w !== undefined ? { w: prev.w } : {}),
            ...(prev?.h !== undefined ? { h: prev.h } : {})
          }
        } else {
          const availH = segSpan - titleOffset
          const offsetY = titleOffset + Math.max(padMain, (availH - lay.height) / 2)
          const availW = finalCross - padCross * 2
          const offsetX = padCross + Math.max(0, (availW - lay.width) / 2)
          result[n.id] = {
            x: Math.round(prevLane.x + offsetX + c.x),
            y: Math.round(prevLane.y + headerMain + segStart + offsetY + c.y),
            ...(prev?.w !== undefined ? { w: prev.w } : {}),
            ...(prev?.h !== undefined ? { h: prev.h } : {})
          }
        }
      }
    }

    result[sgId] = isHoriz
      ? { x: prevLane.x, y: prevLane.y, w: snapToGrid(headerMain + finalBodySpan), h: finalCross }
      : { x: prevLane.x, y: prevLane.y, w: finalCross, h: snapToGrid(headerMain + finalBodySpan) }
    return result
  }

  // Standard (undivided) swimlane: run Sugiyama layout inside the lane cleanly
  const sub = layoutFlowSubset(members, memberEdges, laneDir, sizes, positions)
  const originInnerX = prevLane.x + (isHoriz ? headerMain + padMain : padCross)
  const originInnerY = prevLane.y + (isHoriz ? padCross : headerMain + padMain)
  for (const m of members) {
    const c = sub.coords[m.id]
    const prev = positions[m.id]
    result[m.id] = {
      x: Math.round(originInnerX + c.x),
      y: Math.round(originInnerY + c.y),
      ...(prev?.w !== undefined ? { w: prev.w } : {}),
      ...(prev?.h !== undefined ? { h: prev.h } : {})
    }
  }
  result[sgId] = isHoriz
    ? {
        x: prevLane.x,
        y: prevLane.y,
        w: snapToGrid(Math.max(360, headerMain + padMain * 2 + sub.width)),
        h: snapToGrid(Math.max(156, padCross * 2 + sub.height))
      }
    : {
        x: prevLane.x,
        y: prevLane.y,
        w: snapToGrid(Math.max(240, padCross * 2 + sub.width)),
        h: snapToGrid(Math.max(280, headerMain + padMain * 2 + sub.height))
      }
  return result
}

/**
 * Deterministic, zero-dependency Sugiyama-grade layered auto-layout for FlowGraph.
 * Handles branching, merges, cycles (approval retry loops), variable node sizes,
 * disconnected components, swimlanes with internal dividers, and all 4 directions.
 */
export function computeAutoFlowLayout(
  graph: FlowGraph,
  measuredSizes?: FlowNodeSizeMap
): Record<string, FlowNodePosition> {
  const result: Record<string, FlowNodePosition> = {}
  if (graph.nodes.length === 0 && (graph.subgraphs?.length ?? 0) === 0) return result

  const sizes = new Map<string, { w: number; h: number }>()
  for (const n of graph.nodes) {
    sizes.set(n.id, estimateLayoutNodeSize(n, graph.positions, measuredSizes))
  }

  const horizontal = graph.direction === 'LR' || graph.direction === 'RL'
  const reversed = graph.direction === 'RL' || graph.direction === 'BT'
  const originX = 64
  const originY = 64
  const subgraphs = graph.subgraphs ?? []

  if (subgraphs.length > 0) {
    // Swimlane-aware global Sugiyama layout: cross-lane stages align on the exact same axis,
    // compartment dividers keep clean clearance, and ungrouped nodes sit neatly beside the lane matrix.
    const sgIds = new Set(subgraphs.map((s) => s.id))
    const ungrouped = graph.nodes.filter((n) => !n.subgraphId || !sgIds.has(n.subgraphId))
    const horizCount = subgraphs.filter((s) => s.laneOrientation === 'horizontal').length
    const vertCount = subgraphs.filter((s) => s.laneOrientation === 'vertical').length
    const horizontalBands =
      horizCount > vertCount ? true : vertCount > horizCount ? false : horizontal

    const { rank, maxRank } = computeDagRanksAndOrder(
      graph.nodes,
      graph.edges,
      graph.positions,
      horizontalBands
    )

    // Compute exact per-rank main-axis column/row spans across all grouped nodes
    const groupedNodes = graph.nodes.filter((n) => n.subgraphId && sgIds.has(n.subgraphId))
    const stageMainSpan = new Map<number, number>()
    for (let r = 0; r <= maxRank; r++) {
      let maxDim = horizontalBands ? 160 : 60
      for (const n of groupedNodes) {
        if ((rank.get(n.id) ?? 0) !== r) continue
        const sz = sizes.get(n.id) ?? { w: 168, h: 52 }
        maxDim = Math.max(maxDim, horizontalBands ? sz.w : sz.h)
      }
      stageMainSpan.set(r, maxDim)
    }

    const labeledBetween = new Set<number>()
    for (const e of graph.edges) {
      if (!e.label || !e.label.trim()) continue
      const rf = rank.get(e.from)
      const rt = rank.get(e.to)
      if (rf === undefined || rt === undefined || rf === rt) continue
      for (let r = Math.min(rf, rt); r < Math.max(rf, rt); r++) labeledBetween.add(r)
    }

    const orderedRanks: number[] = []
    for (let i = 0; i <= maxRank; i++) orderedRanks.push(reversed ? maxRank - i : i)

    const stageStart = new Map<number, number>()
    let stageCursor = 0
    for (let i = 0; i < orderedRanks.length; i++) {
      const r = orderedRanks[i]
      stageStart.set(r, stageCursor)
      const span = stageMainSpan.get(r) ?? (horizontalBands ? 168 : 64)
      const nextR = orderedRanks[i + 1]
      const hasLabel = nextR !== undefined && labeledBetween.has(Math.min(r, nextR))
      const gap = horizontalBands ? (hasLabel ? 88 : 64) : hasLabel ? 72 : 56
      stageCursor += span + (i < orderedRanks.length - 1 ? gap : 0)
    }

    const laneHeaderSize = horizontalBands ? 44 : 42
    const padMain = 32
    const padCross = 28
    const crossGap = 40
    const bandGap = 20

    // Precompute each lane's required main span (accounting for internal dividers if any)
    const laneBodySpans: number[] = []
    const globalMinBodySpan = Math.max(horizontalBands ? 420 : 320, stageCursor + padMain * 2)

    const laneCrossSpans: number[] = []
    const laneDraftCoords: Array<Record<string, FlowNodePosition>> = []

    for (const sg of subgraphs) {
      const members = graph.nodes.filter((n) => n.subgraphId === sg.id)
      const divs = normalizeLaneDividers(sg.dividers)
      const hasSecTitles = Boolean(sg.sectionTitles && sg.sectionTitles.some((t) => Boolean(t?.trim())))
      const titleOffset = hasSecTitles ? 24 : 0

      if (divs.length > 0 && members.length > 0) {
        // Respect internal compartment dividers and preserve each member's existing compartment
        const single = computeSingleSwimlaneLayout(
          {
            ...graph,
            subgraphs: (graph.subgraphs ?? []).map((item) =>
              item.id === sg.id
                ? { ...item, laneOrientation: horizontalBands ? 'horizontal' : 'vertical' }
                : item
            )
          },
          sg.id,
          measuredSizes
        )
        const box = single[sg.id]
        const relCoords: Record<string, FlowNodePosition> = {}
        for (const m of members) {
          if (single[m.id]) {
            relCoords[m.id] = {
              x: single[m.id].x - box.x,
              y: single[m.id].y - box.y
            }
          }
        }
        laneDraftCoords.push(relCoords)
        laneBodySpans.push(
          Math.max(
            globalMinBodySpan,
            (horizontalBands ? box.w ?? 480 : box.h ?? 360) - laneHeaderSize
          )
        )
        laneCrossSpans.push(
          Math.max(
            horizontalBands ? 164 : 256,
            horizontalBands ? box.h ?? 180 : box.w ?? 260
          )
        )
        continue
      }

      // Standard global-stage-aligned lane layout
      const rankBuckets = new Map<number, FlowNode[]>()
      let maxCrossRequired = horizontalBands ? 96 : 184
      for (const m of members) {
        const r = rank.get(m.id) ?? 0
        const arr = rankBuckets.get(r) ?? []
        arr.push(m)
        rankBuckets.set(r, arr)
      }
      for (const arr of rankBuckets.values()) {
        // Preserve existing cross-axis order within same rank & lane
        arr.sort((a, b) => {
          const pa = graph.positions?.[a.id]
          const pb = graph.positions?.[b.id]
          if (pa && pb) {
            const diff = horizontalBands ? pa.y - pb.y : pa.x - pb.x
            if (Math.abs(diff) > 6) return diff
          }
          return 0
        })
        let totalCross = 0
        for (const m of arr) {
          const sz = sizes.get(m.id) ?? { w: 168, h: 52 }
          totalCross += horizontalBands ? sz.h : sz.w
        }
        totalCross += Math.max(0, arr.length - 1) * crossGap
        maxCrossRequired = Math.max(maxCrossRequired, totalCross + titleOffset)
      }

      const laneCross = snapToGrid(Math.max(horizontalBands ? 164 : 256, maxCrossRequired + padCross * 2))
      const relCoords: Record<string, FlowNodePosition> = {}
      for (const [r, bucket] of rankBuckets.entries()) {
        const st = stageStart.get(r) ?? 0
        const sp = stageMainSpan.get(r) ?? (horizontalBands ? 168 : 64)
        let totalCross = 0
        for (const m of bucket) {
          const sz = sizes.get(m.id) ?? { w: 168, h: 52 }
          totalCross += horizontalBands ? sz.h : sz.w
        }
        totalCross += Math.max(0, bucket.length - 1) * crossGap
        let crossCur =
          (horizontalBands ? padCross + titleOffset : padCross) +
          Math.max(0, (laneCross - padCross * 2 - (horizontalBands ? titleOffset : 0) - totalCross) / 2)
        for (const m of bucket) {
          const sz = sizes.get(m.id) ?? { w: 168, h: 52 }
          if (horizontalBands) {
            relCoords[m.id] = {
              x: laneHeaderSize + padMain + st + (sp - sz.w) / 2,
              y: crossCur
            }
            crossCur += sz.h + crossGap
          } else {
            relCoords[m.id] = {
              x: crossCur,
              y: laneHeaderSize + padMain + st + (sp - sz.h) / 2
            }
            crossCur += sz.w + crossGap
          }
        }
      }
      laneDraftCoords.push(relCoords)
      laneBodySpans.push(globalMinBodySpan)
      laneCrossSpans.push(laneCross)
    }

    const unifiedSpan = snapToGrid(laneHeaderSize + Math.max(globalMinBodySpan, ...laneBodySpans))
    const finalBodySpan = Math.max(1, unifiedSpan - laneHeaderSize)
    let bandCursor = horizontalBands ? originY : originX

    subgraphs.forEach((sg, idx) => {
      const cross = laneCrossSpans[idx]
      const bx = horizontalBands ? originX : snapToGrid(bandCursor)
      const by = horizontalBands ? snapToGrid(bandCursor) : originY
      const bw = horizontalBands ? unifiedSpan : cross
      const bh = horizontalBands ? cross : unifiedSpan
      result[sg.id] = { x: bx, y: by, w: bw, h: bh }

      const divs = normalizeLaneDividers(sg.dividers)
      const members = graph.nodes.filter((n) => n.subgraphId === sg.id)
      if (divs.length > 0 && members.length > 0) {
        // Re-center divided lane members against the final unified span so every node sits dead-center in its compartment
        const aligned = computeSingleSwimlaneLayout(
          {
            ...graph,
            subgraphs: (graph.subgraphs ?? []).map((item) =>
              item.id === sg.id
                ? { ...item, laneOrientation: horizontalBands ? 'horizontal' : 'vertical' }
                : item
            )
          },
          sg.id,
          measuredSizes,
          finalBodySpan
        )
        const alignedBox = aligned[sg.id]
        for (const m of members) {
          if (aligned[m.id]) {
            result[m.id] = {
              x: Math.round(bx + (aligned[m.id].x - alignedBox.x)),
              y: Math.round(by + (aligned[m.id].y - alignedBox.y))
            }
          }
        }
      } else {
        const rel = laneDraftCoords[idx]
        for (const [nid, p] of Object.entries(rel)) {
          result[nid] = {
            x: Math.round(bx + p.x),
            y: Math.round(by + p.y)
          }
        }
      }
      bandCursor += cross + bandGap
    })

    // Place ungrouped components cleanly outside the swimlane matrix (never wedged ahead of Lane 1)
    if (ungrouped.length > 0) {
      const ungroupedIds = new Set(ungrouped.map((n) => n.id))
      const ungroupedEdges = graph.edges.filter(
        (e) => ungroupedIds.has(e.from) && ungroupedIds.has(e.to)
      )
      const comps = splitWeakComponents(ungrouped, ungroupedEdges, graph.positions)
      let extraCursor = snapToGrid(bandCursor + 36)
      for (const comp of comps) {
        const cIds = new Set(comp.map((n) => n.id))
        const cEdges = ungroupedEdges.filter((e) => cIds.has(e.from) && cIds.has(e.to))
        const lay = layoutFlowSubset(comp, cEdges, graph.direction, sizes, graph.positions)
        const ox = horizontalBands ? originX : extraCursor
        const oy = horizontalBands ? extraCursor : originY
        for (const n of comp) {
          result[n.id] = {
            x: Math.round(ox + lay.coords[n.id].x),
            y: Math.round(oy + lay.coords[n.id].y)
          }
        }
        extraCursor += (horizontalBands ? lay.height : lay.width) + 64
      }
    }

    return result
  }

  // Non-swimlane flow: split weakly connected components cleanly so independent sub-flows never tangle
  const components = splitWeakComponents(graph.nodes, graph.edges, graph.positions)
  let compCrossCursor = horizontal ? originY : originX
  const compGap = 72
  for (const comp of components) {
    const cIds = new Set(comp.map((n) => n.id))
    const cEdges = graph.edges.filter((e) => cIds.has(e.from) && cIds.has(e.to))
    const lay = layoutFlowSubset(comp, cEdges, graph.direction, sizes, graph.positions)
    const ox = horizontal ? originX : snapToGrid(compCrossCursor)
    const oy = horizontal ? snapToGrid(compCrossCursor) : originY
    for (const n of comp) {
      result[n.id] = {
        x: Math.round(ox + lay.coords[n.id].x),
        y: Math.round(oy + lay.coords[n.id].y)
      }
    }
    compCrossCursor += (horizontal ? lay.height : lay.width) + compGap
  }

  return result
}

/** Computes a clean enclosing container rect for a subgraph that does not yet have explicit saved bounds. */
export function computeSubgraphEnclosingBounds(
  sg: FlowSubgraph,
  nodes: readonly FlowNode[],
  positions: Readonly<Record<string, FlowNodePosition>>
): { x: number; y: number; w: number; h: number } {
  const members = nodes.filter((n) => n.subgraphId === sg.id && positions[n.id])
  const isHoriz = sg.laneOrientation === 'horizontal'
  if (members.length === 0) {
    return isHoriz ? { x: 64, y: 64, w: 560, h: 176 } : { x: 64, y: 64, w: 320, h: 280 }
  }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const m of members) {
    const p = positions[m.id]
    const def = getFlowShapeDefaultDimensions(getFlowVisualShapeKey(m))
    const w = p.w ?? def.w
    const h = p.h ?? def.h
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x + w)
    maxY = Math.max(maxY, p.y + h)
  }
  const padLeft = isHoriz ? 64 : 28
  const padTop = isHoriz ? 28 : 56
  const padRight = 28
  const padBottom = 28
  return {
    x: snapToGrid(minX - padLeft),
    y: snapToGrid(minY - padTop),
    w: snapToGrid(Math.max(240, maxX - minX + padLeft + padRight)),
    h: snapToGrid(Math.max(148, maxY - minY + padTop + padBottom))
  }
}
