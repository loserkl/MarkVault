import { describe, expect, it } from 'vitest'
import {
  DEFAULT_STARTER_FLOWCHART_CODE,
  NON_IT_FLOW_PRESETS,
  parseMermaidFlowchart,
  serializeFlowchartToMermaid
} from '../src/renderer/src/utils/flowchartCodec'

describe('flowchartCodec (visual builder <-> Mermaid round-trip)', () => {
  it('round-trips every built-in non-IT preset cleanly with colors, shapes, and dashed edges', () => {
    for (const preset of NON_IT_FLOW_PRESETS) {
      const mermaid = serializeFlowchartToMermaid(preset.graph)
      const parsed = parseMermaidFlowchart(mermaid)
      expect(parsed, `preset ${preset.id}`).not.toBeNull()
      expect(parsed!.direction).toBe(preset.graph.direction)
      expect(parsed!.nodes).toEqual(preset.graph.nodes)
      expect(parsed!.edges.map(({ from, to, label, dashed }) => ({ from, to, label, dashed }))).toEqual(
        preset.graph.edges.map(({ from, to, label, dashed }) => ({ from, to, label, dashed }))
      )
    }
  })

  it('parses chained Mermaid arrows and legacy unquoted syntax', () => {
    const legacy = 'flowchart LR\n    A["开始"] --> B["处理"] --> C["完成"]'
    const parsed = parseMermaidFlowchart(legacy)
    expect(parsed).not.toBeNull()
    expect(parsed!.nodes.map((n) => n.label)).toEqual(['开始', '处理', '完成'])
    expect(parsed!.edges).toHaveLength(2)
    expect(parsed!.edges[0]).toMatchObject({ from: 'A', to: 'B', label: '' })
    expect(parsed!.edges[1]).toMatchObject({ from: 'B', to: 'C', label: '' })
  })

  it('returns null for non-flowchart diagrams or subgraphs so source mode preserves them safely', () => {
    expect(parseMermaidFlowchart('sequenceDiagram\n  A->>B: Hello')).toBeNull()
    expect(parseMermaidFlowchart('gantt\n  title Plan')).toBeNull()
    expect(parseMermaidFlowchart('flowchart LR\n  subgraph G\n    A --> B\n  end')).toBeNull()
  })

  it('provides a valid starter flowchart code', () => {
    const parsed = parseMermaidFlowchart(DEFAULT_STARTER_FLOWCHART_CODE)
    expect(parsed?.nodes).toHaveLength(3)
    expect(parsed?.edges).toHaveLength(2)
  })
})
