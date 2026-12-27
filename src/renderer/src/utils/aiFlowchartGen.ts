import {
  FLOW_NODE_COLOR_META,
  FLOW_NODE_SHAPE_META,
  serializeFlowchartToMermaid,
  type FlowDirection,
  type FlowEdge,
  type FlowGraph,
  type FlowNode,
  type FlowNodeColor,
  type FlowNodeShape
} from './flowchartCodec'
import { AI_PROMPTS_ZH } from '../../../shared/ai/prompts'
import { aiClient } from '../services/ai/aiClient'

const VALID_SHAPES = new Set<string>(FLOW_NODE_SHAPE_META.map((s) => s.value))
const VALID_COLORS = new Set<string>(FLOW_NODE_COLOR_META.map((c) => c.value))

/**
 * Validates raw JSON produced by an AI model into a clean, safe `FlowGraph`
 * and compiles it into canonical Mermaid source compatible with FlowchartCanvasEditor.
 */
export function parseAiFlowchartJson(
  raw: Record<string, unknown>
): { ok: true; graph: FlowGraph; mermaid: string } | { ok: false; error: string } {
  const dirRaw = String(raw.direction ?? 'LR').toUpperCase()
  const direction: FlowDirection = dirRaw === 'TD' || dirRaw === 'TB' ? 'TD' : 'LR'

  if (!Array.isArray(raw.nodes) || raw.nodes.length === 0) {
    return { ok: false, error: '流程图缺少有效的 nodes 节点数组' }
  }

  const nodes: FlowNode[] = []
  const seenIds = new Set<string>()
  const idMap = new Map<string, string>()

  for (let i = 0; i < Math.min(raw.nodes.length, 24); i++) {
    const item = raw.nodes[i]
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: `第 ${i + 1} 个节点格式无效` }
    }
    const obj = item as Record<string, unknown>
    const origId = String(obj.id ?? '').trim()
    const rawId = origId.replace(/[^A-Za-z0-9_]/g, '')
    let id = rawId && /^[A-Za-z]/.test(rawId) ? rawId : `N${i + 1}`
    if (seenIds.has(id)) {
      let suffix = 2
      while (seenIds.has(`${id}_${suffix}`)) suffix++
      id = `${id}_${suffix}`
    }
    const label = String(obj.label ?? '').trim().slice(0, 60)
    if (!label) {
      return { ok: false, error: `节点 ${id} 缺少文字标签` }
    }
    const shapeRaw = String(obj.shape ?? 'process')
    const shape: FlowNodeShape = VALID_SHAPES.has(shapeRaw) ? (shapeRaw as FlowNodeShape) : 'process'
    const colorRaw = String(obj.color ?? 'default')
    const color: FlowNodeColor = VALID_COLORS.has(colorRaw) ? (colorRaw as FlowNodeColor) : 'default'
    seenIds.add(id)
    if (origId && !idMap.has(origId)) idMap.set(origId, id)
    if (rawId && !idMap.has(rawId)) idMap.set(rawId, id)
    idMap.set(id, id)
    nodes.push({ id, label, shape, color })
  }

  if (nodes.length === 0) {
    return { ok: false, error: '未解析到任何有效节点' }
  }

  const rawEdges = Array.isArray(raw.edges) ? raw.edges : []
  const edges: FlowEdge[] = []
  for (let i = 0; i < Math.min(rawEdges.length, 48); i++) {
    const item = rawEdges[i]
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const obj = item as Record<string, unknown>
    const rawFrom = String(obj.from ?? '').trim()
    const rawTo = String(obj.to ?? '').trim()
    const from = idMap.get(rawFrom) ?? idMap.get(rawFrom.replace(/[^A-Za-z0-9_]/g, '')) ?? rawFrom
    const to = idMap.get(rawTo) ?? idMap.get(rawTo.replace(/[^A-Za-z0-9_]/g, '')) ?? rawTo
    if (!seenIds.has(from) || !seenIds.has(to) || from === to) continue
    edges.push({
      id: `E${edges.length + 1}`,
      from,
      to,
      label: String(obj.label ?? '').trim().slice(0, 28),
      dashed: Boolean(obj.dashed)
    })
  }

  // If AI omitted edges for a linear list of nodes, connect sequentially so graph is immediately useful
  if (edges.length === 0 && nodes.length >= 2) {
    for (let i = 0; i < nodes.length - 1; i++) {
      edges.push({ id: `E${i + 1}`, from: nodes[i].id, to: nodes[i + 1].id, label: '' })
    }
  }

  const graph: FlowGraph = { direction, nodes, edges }
  const mermaid = serializeFlowchartToMermaid(graph)
  return { ok: true, graph, mermaid }
}

export async function generateAiFlowchartFromText(
  description: string,
  surface = 'flowchart-builder'
): Promise<{ ok: true; graph: FlowGraph; mermaid: string } | { ok: false; error: string }> {
  const clean = description.trim()
  if (!clean) return { ok: false, error: '请先输入流程描述' }

  const res = await aiClient.runJob<Record<string, unknown>>({
    capability: 'write.flowchart',
    surface,
    tier: 'main',
    userPrompt: `${AI_PROMPTS_ZH['write.flowchart-json']}\n\n用户描述：${clean}`
  })
  if (!res.ok) {
    return { ok: false, error: res.error }
  }
  return parseAiFlowchartJson(res.data)
}
