import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildVaultKnowledgeMaterial,
  extractAiChecklistTasks,
  extractAiSuggestedTags,
  extractVaultRagKeywords
} from '../src/shared/aiOutputActions'
import { buildPluginHandoffAiMaterial } from '../src/shared/aiPromptAssembly'

const root = process.cwd()
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8')

describe('AI output action extractors & Vault RAG helpers', () => {
  it('extracts deduplicated Markdown checklist tasks while ignoring fenced code blocks', () => {
    const md = [
      '## 行动项',
      '- [ ] 明天上午9点前提交 **接口文档**',
      '- [ ] 复核 `order_id` 索引设计',
      '- [x] 已完成的项目不应提取',
      '- [ ] 明天上午9点前提交 接口文档',
      '```markdown',
      '- [ ] 代码块里的示例任务不应提取',
      '```',
      '1. [ ] 5分钟后每隔1小时喝水'
    ].join('\n')

    expect(extractAiChecklistTasks(md)).toEqual([
      '明天上午9点前提交 接口文档',
      '复核 order_id 索引设计',
      '5分钟后每隔1小时喝水'
    ])
  })

  it('extracts suggested tags from explicit label lines & inline #tags without headings or hex colors', () => {
    const md = [
      '# 候选标题一',
      '推荐标签：#架构设计 #数据库、MySQL',
      '颜色 token 为 #3b82f6，另外可附 #性能优化。',
      '```css',
      'color: #abcdef; /* #not-a-tag */',
      '```'
    ].join('\n')

    expect(extractAiSuggestedTags(md)).toEqual(['架构设计', '数据库', 'MySQL', '性能优化'])
  })

  it('extracts clean search keywords for Vault RAG and budgets multi-note context fairly', () => {
    expect(extractVaultRagKeywords('请帮我从知识库里总结一下关于金蝶同步接口有哪些规范？')).toBe('金蝶同步接口 规范')

    const built = buildVaultKnowledgeMaterial(
      [
        { id: '1', title: '架构笔记', contentMd: 'A'.repeat(2000), source: 'manual' },
        { id: '2', title: '接口清单', contentMd: 'B'.repeat(400), source: 'rag' }
      ],
      2200
    )
    expect(built.text).toContain('### 《架构笔记》（手动引用 · 已截取前 1100 字）')
    expect(built.text).toContain('### 《接口清单》（知识库检索）')
    expect(built.truncatedNote).toContain('1 篇引用笔记')
  })

  it('produces privacy-safe pre-send disclosures for newly integrated workbench AI presets', () => {
    const sqlMat = buildPluginHandoffAiMaterial({
      id: 'h1',
      sourcePluginId: 'builtin.sql-workbench',
      sourceLabel: 'SQL 工作台 (MYSQL)',
      taskPreset: 'sql-analyze',
      instruction: '分析 SQL',
      items: [{ id: '1', label: 'SQL 语句', text: 'SELECT * FROM orders' }],
      createdAt: 1
    })
    expect(sqlMat.requestSourceLabel).toBe('SQL 工作台 (MYSQL)')
    expect(sqlMat.preSendDisclosure).toContain('不含本地绝对路径与敏感凭证')
  })
})

describe('Copy hygiene, plugin author removal, FolderSearch layout & AI integrations', () => {
  it('removes verbose labels and plugin author display cleanly', () => {
    const widgetShell = read('src/renderer/src/components/widget/WidgetShell.tsx')
    expect(widgetShell).not.toContain('同步主库')

    const settings = read('src/renderer/src/components/SettingsModal.tsx')
    expect(settings).not.toContain('搜索设置（字号、打字机…）')
    expect(settings).toContain('placeholder="搜索设置"')

    const pluginCenter = read('src/renderer/src/components/PluginCenterModal.tsx')
    expect(pluginCenter).not.toContain('sourceName: manifest.author')
    expect(pluginCenter).not.toContain('v{item.version} · {sourceName}')
  })

  it('streamlines FolderSearch into a 2-row header with Type Select and wires Ask AI across 6 workbench tools', () => {
    const folderSearch = read('src/renderer/src/components/workbench/FolderSearchTool.tsx')
    expect(folderSearch).toContain('ariaLabel="按文件类型筛选"')
    expect(folderSearch).toContain("taskPreset: 'file-analyze'")

    expect(read('src/renderer/src/components/workbench/SqlWorkbenchTool.tsx')).toContain("taskPreset: 'sql-analyze'")
    expect(read('src/renderer/src/components/workbench/LogAnalyzerTool.tsx')).toContain("taskPreset: 'log-diagnose'")
    expect(read('src/renderer/src/components/workbench/ApiClientTool.tsx')).toContain("taskPreset: 'api-analyze'")
    expect(read('src/renderer/src/components/workbench/DataCompareTool.tsx')).toContain("taskPreset: 'data-compare-summary'")
    expect(read('src/renderer/src/components/JsonToolModal.tsx')).toContain("taskPreset: 'json-explain'")

    const aiPanel = read('src/renderer/src/components/AiAssistantPanel.tsx')
    expect(aiPanel).toContain('mv:ai:vaultRag')
    expect(aiPanel).toContain('mv:aiCustomPrompts')
    expect(aiPanel).toContain('handleConvertTasksToReminders')
    expect(aiPanel).toContain('handleApplySuggestedTags')
    expect(aiPanel).toContain("id: 'mermaid'")
    expect(aiPanel).toContain("id: 'title-tags'")
    expect(aiPanel).toContain("id: 'review'")
    expect(aiPanel).toContain("id: 'meeting'")
  })
})

