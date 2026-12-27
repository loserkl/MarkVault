import { describe, expect, it } from 'vitest'
import {
  cloneFlowGraph,
  computeAutoFlowLayout,
  DEFAULT_STARTER_FLOWCHART_CODE,
  NON_IT_FLOW_PRESETS,
  parseMermaidFlowchart,
  preprocessMermaidSource,
  repairPastedFlowchartForRender,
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

  it('parses and round-trips complex pasted Markdown flowcharts with subgraphs, shapes, classes, styles, and multi-links', () => {
    const complex = [
      '```mermaid',
      '%%{init: {"theme": "base"}}%%',
      'flowchart LR',
      '  Client[客户端] --> api-gw["API 网关<br/>Nginx"]:::primary',
      '  subgraph Core[核心服务]',
      '    direction TD',
      '    api-gw ==>|鉴权| auth-svc[[认证子流程]]',
      '    api-gw -.->|异步| order-svc[订单服务]',
      '    subgraph Storage["存储层"]',
      '      db.master[(MySQL 主库)]',
      '      mq((Kafka))',
      '    end',
      '  end',
      '  auth-svc & order-svc --> db.master & mq;',
      '  order-svc <--> io-node[/报表导出/]',
      '  style api-gw fill:#f9f,stroke:#333,stroke-width:2px',
      '  classDef primary fill:#e0f2fe,stroke:#0284c7',
      '  linkStyle 0 stroke:#0284c7,stroke-width:2px',
      '```'
    ].join('\n')

    const parsed = parseMermaidFlowchart(complex)
    expect(parsed).not.toBeNull()
    expect(parsed!.direction).toBe('LR')
    expect(parsed!.preservedHeader).toEqual(['%%{init: {"theme": "base"}}%%'])
    expect(parsed!.subgraphs).toEqual([
      { id: 'Core', title: '核心服务', direction: 'TD' },
      { id: 'Storage', title: '存储层', parentId: 'Core' }
    ])

    // Gateway declared outside Core stays top-level; Auth & Order belong to Core; DB & MQ belong to Storage
    const byId = new Map(parsed!.nodes.map((n) => [n.id, n]))
    expect(byId.get('api-gw')).toMatchObject({
      label: 'API 网关\nNginx',
      shape: 'process',
      className: 'primary',
      customStyle: 'fill:#f9f,stroke:#333,stroke-width:2px'
    })
    expect(byId.get('api-gw')?.subgraphId).toBeUndefined()
    expect(byId.get('auth-svc')).toMatchObject({ shape: 'subroutine', subgraphId: 'Core' })
    expect(byId.get('db.master')).toMatchObject({ shape: 'database', subgraphId: 'Storage' })
    expect(byId.get('mq')).toMatchObject({ shape: 'start', shapeVariant: 'circle', subgraphId: 'Storage' })
    expect(byId.get('io-node')).toMatchObject({ shape: 'io' })

    // A & B --> C & D expands cleanly to 4 edges; thick/dashed/bi edges preserved
    expect(parsed!.edges.some((e) => e.from === 'api-gw' && e.to === 'auth-svc' && e.style === 'thick')).toBe(true)
    expect(parsed!.edges.some((e) => e.from === 'api-gw' && e.to === 'order-svc' && e.dashed === true)).toBe(true)
    expect(parsed!.edges.some((e) => e.from === 'order-svc' && e.to === 'io-node' && e.arrow === 'bi')).toBe(true)
    expect(parsed!.edges.filter((e) => e.to === 'db.master' || e.to === 'mq')).toHaveLength(4)
    expect(parsed!.preservedFooter).toEqual([
      'classDef primary fill:#e0f2fe,stroke:#0284c7',
      'linkStyle 0 stroke:#0284c7,stroke-width:2px'
    ])

    // Serialize back and parse a second time -> lossless idempotent structure
    const serialized = serializeFlowchartToMermaid(parsed!)
    expect(serialized).toContain('subgraph Core["核心服务"]')
    expect(serialized).toContain('subgraph Storage["存储层"]')
    expect(serialized).toContain('api-gw["API 网关<br/>Nginx"]:::primary')
    expect(serialized).toContain('style api-gw fill:#f9f,stroke:#333,stroke-width:2px')
    expect(serialized).toContain('classDef primary fill:#e0f2fe,stroke:#0284c7')

    const reparsed = parseMermaidFlowchart(serialized)
    expect(reparsed).not.toBeNull()
    expect(Object.fromEntries(reparsed!.nodes.map((n) => [n.id, n]))).toEqual(
      Object.fromEntries(parsed!.nodes.map((n) => [n.id, n]))
    )
    expect(reparsed!.subgraphs).toEqual(parsed!.subgraphs)
    expect(reparsed!.edges.length).toBe(parsed!.edges.length)
    expect(serializeFlowchartToMermaid(reparsed!)).toBe(serialized)
  })

  it('supports Mermaid v11 node syntax, YAML frontmatter, and repairs pasted unquoted parentheses for rendering', () => {
    const pasted = [
      '---',
      'title: 登录链路',
      '---',
      'graph TD',
      '  A[用户登录 (SSO)] -->|状态 = 成功 (200)| B@{ shape: cyl, label: "Redis 缓存" }'
    ].join('\n')

    const parsed = parseMermaidFlowchart(pasted)
    expect(parsed).not.toBeNull()
    expect(parsed!.preservedHeader).toEqual(['---', 'title: 登录链路', '---'])
    expect(parsed!.nodes.find((n) => n.id === 'A')?.label).toBe('用户登录 (SSO)')
    expect(parsed!.nodes.find((n) => n.id === 'B')).toMatchObject({
      label: 'Redis 缓存',
      shape: 'database'
    })

    const repaired = repairPastedFlowchartForRender(pasted)
    expect(repaired).not.toBeNull()
    expect(repaired).toContain('A["用户登录 (SSO)"]')
    expect(repaired).toContain('-->|"状态 = 成功 (200)"|')
    expect(preprocessMermaidSource('```mermaid\nflowchart TD\n  A --> B\n```')).toBe('flowchart TD\n  A --> B')
  })

  it('returns null for non-flowchart diagrams so source mode preserves them safely', () => {
    expect(parseMermaidFlowchart('sequenceDiagram\n  A->>B: Hello')).toBeNull()
    expect(parseMermaidFlowchart('gantt\n  title Plan')).toBeNull()
    expect(parseMermaidFlowchart('erDiagram\n  USER ||--o{ ORDER : places')).toBeNull()
    expect(parseMermaidFlowchart('mindmap\n  root((中心))')).toBeNull()
  })

  it('provides a valid starter flowchart code', () => {
    const parsed = parseMermaidFlowchart(DEFAULT_STARTER_FLOWCHART_CODE)
    expect(parsed?.nodes).toHaveLength(3)
    expect(parsed?.edges).toHaveLength(2)
  })

  it('persists and restores canvas node positions cleanly via standard Mermaid %% @mv-pos comment', () => {
    const graph = cloneFlowGraph(NON_IT_FLOW_PRESETS[0].graph)
    // Without positions, no %% @mv-pos line is emitted (backwards compatible)
    expect(serializeFlowchartToMermaid(graph)).not.toContain('@mv-pos')

    graph.positions = {
      N1: { x: 64, y: 128 },
      N2: { x: 320, y: 128 },
      GHOST: { x: 999, y: 999 } // deleted node must be pruned cleanly
    }
    const serialized = serializeFlowchartToMermaid(graph)
    expect(serialized).toContain('  %% @mv-pos N1:64,128 N2:320,128')
    expect(serialized).not.toContain('GHOST')

    const parsed = parseMermaidFlowchart(serialized)
    expect(parsed?.positions).toEqual({
      N1: { x: 64, y: 128 },
      N2: { x: 320, y: 128 }
    })
  })

  it('computes deterministic layered auto-layout across directions and cyclic workflows', () => {
    // Approval preset contains a cycle (N4 -> N2)
    const lr = computeAutoFlowLayout(NON_IT_FLOW_PRESETS[0].graph)
    expect(Object.keys(lr).sort()).toEqual(['N1', 'N2', 'N3', 'N4', 'N5'])
    expect(lr.N1.x).toBeLessThan(lr.N2.x)
    expect(lr.N2.x).toBeLessThan(lr.N3.x)

    // Troubleshoot preset is TD (top-down)
    const td = computeAutoFlowLayout(NON_IT_FLOW_PRESETS[2].graph)
    expect(td.N1.y).toBeLessThan(td.N2.y)
    expect(td.N2.y).toBeLessThan(td.N3.y)
    expect(td.N3.y).toBeLessThan(td.N4.y)
    expect(td.N4.x).not.toBe(td.N5.x)
  })
})
