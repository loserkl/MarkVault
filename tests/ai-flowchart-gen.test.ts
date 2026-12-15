import { describe, expect, it } from 'vitest'
import { parseAiFlowchartJson } from '../src/renderer/src/utils/aiFlowchartGen'
import { parseMermaidFlowchart } from '../src/renderer/src/utils/flowchartCodec'

describe('AI One-Sentence Flowchart JSON -> FlowGraph -> Mermaid round-trip', () => {
  it('converts valid AI JSON into Mermaid compatible with FlowchartVisualBuilder', () => {
    const res = parseAiFlowchartJson({
      direction: 'LR',
      nodes: [
        { id: 'N1', label: '提交请假', shape: 'start', color: 'blue' },
        { id: 'N2', label: '主管审批', shape: 'decision', color: 'amber' },
        { id: 'N3', label: '超过3天找总监', shape: 'process', color: 'green' },
        { id: 'N4', label: '退回修改', shape: 'note', color: 'rose' }
      ],
      edges: [
        { from: 'N1', to: 'N2', label: '' },
        { from: 'N2', to: 'N3', label: '通过' },
        { from: 'N2', to: 'N4', label: '驳回', dashed: true },
        { from: 'N2', to: 'NON_EXISTENT', label: 'ignored' }
      ]
    })

    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.graph.nodes).toHaveLength(4)
      expect(res.graph.edges).toHaveLength(3) // dangling edge rejected
      const reparsed = parseMermaidFlowchart(res.mermaid)
      expect(reparsed).not.toBeNull()
      expect(reparsed?.direction).toBe('LR')
      expect(reparsed?.nodes.map((n) => n.label)).toEqual([
        '提交请假',
        '主管审批',
        '超过3天找总监',
        '退回修改'
      ])
    }
  })

  it('rejects empty or invalid node structures cleanly', () => {
    expect(parseAiFlowchartJson({ direction: 'LR', nodes: [], edges: [] }).ok).toBe(false)
    expect(
      parseAiFlowchartJson({ direction: 'LR', nodes: [{ id: 'N1', label: '   ' }], edges: [] }).ok
    ).toBe(false)
  })
})
