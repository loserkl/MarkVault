// 斜杠菜单用命令元数据匹配名称、缩写和说明。
import React from 'react'
import type { EditorView } from '@codemirror/view'
import {
  Heading1,
  Heading2,
  Heading3,
  CheckSquare,
  Table as TableIcon,
  FileCode,
  MessageSquareQuote,
  Sigma,
  GitFork,
  ChevronsUpDown,
  FileSymlink,
  Image as ImageIcon,
  Calendar,
  Pilcrow,
  Quote,
  List,
  ListOrdered,
  Minus,
  ListTree,
  RefreshCw,
  BookmarkPlus,
  Sparkles,
  Scale,
  BookMarked,
  ListChecks
} from 'lucide-react'

export const WRITING_BLOCK_TEMPLATES = {
  decision: `> [!IMPORTANT] 决策结论\n> 填写明确结论\n\n**依据**：补充背景或权衡理由\n**负责人**：待定 · **复核日期**：待定\n`,
  excerpt: `> 粘贴或输入摘录原文\n\n**来源**：书名 / 文章名\n**批注**：写下自己的理解与启发\n`,
  steps: `1. **步骤一**：填写第一步操作说明\n2. **步骤二**：填写第二步操作说明\n3. **步骤三**：验证结果或收尾\n`
} as const

export type SlashRecipe =
  | 'inline'
  | 'continue'
  | 'summary'
  | 'outline'
  | 'translate'
  | 'table'
  | 'tasks'
  | 'flowchart'
  | 'mindmap'
  | 'critique'
  | 'flashcards'
  | 'brainstorm'
  | 'meeting'
  | 'weekly'

export interface SlashMetadata {
  id: string
  label: string
  desc: string
  keywords: string | readonly string[]
}

const slashGroups = [
  { title: '基础', ids: ['paragraph', 'h1', 'h2', 'h3', 'quote', 'hr'] },
  { title: '列表', ids: ['ul', 'ol', 'todo'] },
  { title: '媒体', ids: ['image', 'table', 'code'] },
  { title: '高级', ids: ['snippet', 'decision', 'excerpt', 'steps', 'callout', 'math', 'mermaid', 'details', 'wikilink', 'date', 'toc', 'toc-update'] },
  {
    title: 'AI',
    ids: [
      'ai-inline',
      'ai-continue',
      'ai-summary',
      'ai-outline',
      'ai-translate',
      'ai-table',
      'ai-tasks',
      'ai-flowchart',
      'ai-mindmap',
      'ai-critique',
      'ai-flashcards',
      'ai-brainstorm',
      'ai-meeting',
      'ai-weekly'
    ]
  }
] as const

const aliases: Record<string, string> = {
  paragraph: 'zw zhengwen text body', h1: 'yjbt bt', h2: 'ejbt bt', h3: 'sjbt bt',
  quote: 'yy yinyong', hr: 'fgx divider', ul: 'wxlb lb', ol: 'yxlb lb',
  todo: 'db dbqd', image: 'tp tupian', table: 'bg biaoge', code: 'dm daima',
  callout: 'ts tskp', math: 'gs sxgs', mermaid: 'lct', details: 'zd zdxqk',
  wikilink: 'sl shuanglian', date: 'rq sj rq sj', toc: 'ml mulu',
  'toc-update': 'gxml gengxinmulu sxml refresh toc 更新目录 刷新目录',
  snippet: 'pd pianduan mb moban snippet template 片段 模板',
  decision: 'jc juece juelun decision adr 决策 结论 评审',
  excerpt: 'zl zhailu shuzhai quote excerpt 摘录 书摘 出处 批注',
  steps: 'bz buzhou liucheng shouce steps guide 步骤 流程 操作 手册',
  'ai-inline': 'ai zn zhineng 行内写作 自由指令',
  'ai-continue': 'ai zn xx xuxie 续写',
  'ai-summary': 'ai zn zy zongjie 摘要 总结',
  'ai-outline': 'ai zn dg dagang 大纲',
  'ai-translate': 'ai zn fy fanyi 翻译',
  'ai-table': 'ai zn bg biaoge 转表格',
  'ai-tasks': 'ai zn tqdb 待办 清单',
  'ai-flowchart': 'ai zn lct liuchengtu 流程图',
  'ai-mindmap': 'ai zn swdt daotu 思维导图',
  'ai-critique': 'ai zn ps pingshen 深度评审 挑刺',
  'ai-flashcards': 'ai zn sk shanka 知识闪卡 记忆卡',
  'ai-brainstorm': 'ai zn tnfb 头脑风暴 创意',
  'ai-meeting': 'ai zn hyjy 会议纪要',
  'ai-weekly': 'ai zn zb zhoubao 周报'
}

export const slashHints: Record<string, string> = {
  h1: '#', h2: '##', h3: '###', quote: '>', hr: '---', ul: '-', ol: '1.',
  todo: '- [ ]', code: '```', image: '![]()', wikilink: '[[ ]]', math: '$$', toc: '/目录', 'toc-update': '/更新目录', snippet: '/片段',
  decision: '/决策', excerpt: '/摘录', steps: '/步骤'
}

export function matchSlashCommand(query: string, command: SlashMetadata): boolean {
  const lower = query.trim().toLocaleLowerCase()
  if (!lower) return true
  const values = [command.label, command.desc, ...(typeof command.keywords === 'string' ? command.keywords.split(/\s+/) : command.keywords), aliases[command.id] ?? '']
  return lower.split(/\s+/).every((word) => values.some((value) => value.toLocaleLowerCase().includes(word)))
}

export function groupSlashCommands<T extends SlashMetadata>(commands: T[], query: string, recent: readonly string[]): Array<{ title: string; commands: T[] }> {
  const matching = commands.filter((command) => matchSlashCommand(query, command))
  const groups: Array<{ title: string; commands: T[] }> = []
  const used = new Set<string>()
  if (!query.trim()) {
    const items = recent.slice(0, 3).map((id) => matching.find((command) => command.id === id)).filter((command): command is T => !!command)
    if (items.length) groups.push({ title: '最近使用', commands: items })
    items.forEach((command) => used.add(command.id))
  }
  for (const group of slashGroups) {
    const items = group.ids.map((id) => matching.find((command) => command.id === id && !used.has(id))).filter((command): command is T => !!command)
    if (items.length) groups.push({ title: group.title, commands: items })
    items.forEach((command) => used.add(command.id))
  }
  const remaining = matching.filter((command) => !used.has(command.id))
  if (remaining.length) groups.push({ title: '其他', commands: remaining })
  return groups
}

export interface SlashCommandItem extends SlashMetadata {
  id: string
  label: string
  icon: React.FC<{ className?: string; strokeWidth?: number }>
  action: (view: EditorView, from: number, to: number) => void
}

export function createSlashCommands(callbacks: {
  onOpenTableModal: () => void
  onPickImage: (from: number, to: number) => void
  onOpenSnippetPicker?: () => void
  onInsertToc?: (from: number, to: number) => void
  onUpdateToc?: (from: number, to: number) => void
  onAiRecipe?: (recipe: SlashRecipe) => void
}): SlashCommandItem[] {
  const simple = (id: string, label: string, keywords: string, desc: string, icon: SlashCommandItem['icon'], text: string): SlashCommandItem => ({
    id, label, keywords, desc, icon,
    action: (view, from, to) => view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length } })
  })
  return [
    simple('paragraph', '正文', 'paragraph text', '普通文本段落', Pilcrow, ''),
    simple('quote', '引用块', 'quote 引用', '引用段落', Quote, '> '),
    simple('hr', '分割线', 'divider', '插入水平分割线', Minus, '---\n'),
    simple('ul', '无序列表', 'bullet list', '项目符号列表', List, '- '),
    simple('ol', '有序列表', 'ordered list', '数字编号列表', ListOrdered, '1. '),
    ...(callbacks.onOpenSnippetPicker
      ? [
          {
            id: 'snippet',
            label: '插入片段',
            keywords: 'snippet template pianduan 片段 模板 常用段落',
            desc: '搜索内置与我的模板并插入光标处',
            icon: BookmarkPlus,
            action: (view: EditorView, from: number, to: number) => {
              view.dispatch({
                changes: { from, to, insert: '' },
                selection: { anchor: from }
              })
              callbacks.onOpenSnippetPicker?.()
            }
          }
        ]
      : []),
    {
      id: 'toc',
      label: '目录 TOC',
      keywords: 'toc 目录 插入目录',
      desc: '生成可跳转、可更新的分级目录',
      icon: ListTree,
      action: (view, from, to) => {
        if (callbacks.onInsertToc) {
          callbacks.onInsertToc(from, to)
          return
        }
        view.dispatch({ changes: { from, to, insert: '' }, selection: { anchor: from } })
      }
    },
    ...(callbacks.onUpdateToc
      ? [
          {
            id: 'toc-update',
            label: '更新目录',
            keywords: 'toc update 更新目录 刷新目录',
            desc: '更新光标所在的自动生成目录',
            icon: RefreshCw,
            action: (_view: EditorView, from: number, to: number) => {
              callbacks.onUpdateToc?.(from, to)
            }
          }
        ]
      : []),
    ...(callbacks.onAiRecipe ? ([
      { id: 'inline', label: 'AI 行内写作', desc: '在光标处唤出自由 AI 指令条' },
      { id: 'continue', label: 'AI 续写', desc: '顺着前文自然续写下一段' },
      { id: 'summary', label: 'AI 总结上文', desc: '提炼一句话总览与核心要点' },
      { id: 'outline', label: 'AI 生成大纲', desc: '梳理层级结构框架' },
      { id: 'translate', label: 'AI 翻译', desc: '中英信达互译' },
      { id: 'table', label: 'AI 转表格', desc: '把零散要点整理为 Markdown 表格' },
      { id: 'tasks', label: 'AI 提取待办', desc: '提取可一键转提醒的待办清单' },
      { id: 'flowchart', label: 'AI 生成流程图', desc: '一句话生成可视化流程图' },
      { id: 'mindmap', label: 'AI 生成思维导图', desc: '提炼层级结构为 Mermaid 导图' },
      { id: 'critique', label: 'AI 深度批判评审', desc: '找出逻辑漏洞与可执行改进建议' },
      { id: 'flashcards', label: 'AI 知识闪卡', desc: '转为 Q&A 记忆闪卡与自测题' },
      { id: 'brainstorm', label: 'AI 头脑风暴', desc: '发散 8–10 个多维度创意方案' },
      { id: 'meeting', label: 'AI 会议纪要', desc: '整理结论、要点与行动项' },
      { id: 'weekly', label: 'AI 写周报', desc: '汇总本周完成、推进中与下周计划' }
    ] as const).map(({ id, label, desc }): SlashCommandItem => ({
      id: `ai-${id}`, label, keywords: 'ai 智能', desc, icon: Sparkles,
      action: (view, from, to) => {
        view.dispatch({ changes: { from, to, insert: '' } })
        callbacks.onAiRecipe?.(id)
      }
    })) : []),
    {
      id: 'h1',
      label: '一级标题',
      keywords: 'h1 heading 标题',
      desc: '大号章节标题',
      icon: Heading1,
      action: (v, f, t) =>
        v.dispatch({ changes: { from: f, to: t, insert: '# ' }, selection: { anchor: f + 2 } })
    },
    {
      id: 'h2',
      label: '二级标题',
      keywords: 'h2 heading 标题',
      desc: '中号小节标题',
      icon: Heading2,
      action: (v, f, t) =>
        v.dispatch({ changes: { from: f, to: t, insert: '## ' }, selection: { anchor: f + 3 } })
    },
    {
      id: 'h3',
      label: '三级标题',
      keywords: 'h3 heading 标题',
      desc: '小号子标题',
      icon: Heading3,
      action: (v, f, t) =>
        v.dispatch({ changes: { from: f, to: t, insert: '### ' }, selection: { anchor: f + 4 } })
    },
    {
      id: 'todo',
      label: '待办清单',
      keywords: 'todo task checkbox 待办 清单',
      desc: '预览区可直接勾选',
      icon: CheckSquare,
      action: (v, f, t) =>
        v.dispatch({
          changes: { from: f, to: t, insert: '- [ ] ' },
          selection: { anchor: f + 6 }
        })
    },
    {
      id: 'table',
      label: '可视化表格',
      keywords: 'table grid 表格',
      desc: '填写单元格生成表格',
      icon: TableIcon,
      action: (v, f, t) => {
        v.dispatch({ changes: { from: f, to: t, insert: '' } })
        callbacks.onOpenTableModal()
      }
    },
    {
      id: 'code',
      label: '代码块',
      keywords: 'code fence 代码',
      desc: '语法高亮与一键复制',
      icon: FileCode,
      action: (v, f, t) => {
        const tpl = '```ts\n\n```'
        v.dispatch({ changes: { from: f, to: t, insert: tpl }, selection: { anchor: f + 6 } })
      }
    },
    {
      id: 'callout',
      label: '提示卡片',
      keywords: 'callout tip note warning 提示 警示',
      desc: '突出重点说明与提醒',
      icon: MessageSquareQuote,
      action: (v, f, t) => {
        const tpl = '> [!TIP]\n> 输入重点提示'
        v.dispatch({
          changes: { from: f, to: t, insert: tpl },
          selection: { anchor: f + 11, head: f + tpl.length }
        })
      }
    },
    {
      id: 'decision',
      label: '决策卡',
      keywords: 'decision adr jc juece 决策 结论 评审',
      desc: '记录结论、依据、负责人与复核日期',
      icon: Scale,
      action: (v, f, t) => {
        const tpl = WRITING_BLOCK_TEMPLATES.decision
        const target = '填写明确结论'
        const idx = tpl.indexOf(target)
        v.dispatch({
          changes: { from: f, to: t, insert: tpl },
          selection: { anchor: f + idx, head: f + idx + target.length }
        })
      }
    },
    {
      id: 'excerpt',
      label: '摘录卡',
      keywords: 'excerpt quote zl zhailu 摘录 书摘 批注 出处',
      desc: '保存原文引用、来源出处与个人批注',
      icon: BookMarked,
      action: (v, f, t) => {
        const tpl = WRITING_BLOCK_TEMPLATES.excerpt
        const target = '粘贴或输入摘录原文'
        const idx = tpl.indexOf(target)
        v.dispatch({
          changes: { from: f, to: t, insert: tpl },
          selection: { anchor: f + idx, head: f + idx + target.length }
        })
      }
    },
    {
      id: 'steps',
      label: '操作步骤',
      keywords: 'steps guide bz buzhou 步骤 流程 操作 手册',
      desc: '插入带编号的步骤列表，支持图片与代码',
      icon: ListChecks,
      action: (v, f, t) => {
        const tpl = WRITING_BLOCK_TEMPLATES.steps
        const target = '填写第一步操作说明'
        const idx = tpl.indexOf(target)
        v.dispatch({
          changes: { from: f, to: t, insert: tpl },
          selection: { anchor: f + idx, head: f + idx + target.length }
        })
      }
    },
    {
      id: 'math',
      label: '数学公式',
      keywords: 'math latex katex formula 公式',
      desc: 'KaTeX 离线公式渲染',
      icon: Sigma,
      action: (v, f, t) => {
        const tpl = '$$\nE = mc^2\n$$'
        v.dispatch({
          changes: { from: f, to: t, insert: tpl },
          selection: { anchor: f + 3, head: f + 11 }
        })
      }
    },
    {
      id: 'mermaid',
      label: '流程图',
      keywords: 'mermaid diagram chart flowchart 流程图 图表',
      desc: '可视化流程图、分支审批与架构图',
      icon: GitFork,
      action: (v, f, t) => {
        const tpl =
          '```mermaid\nflowchart LR\n  N1(["开始"])\n  N2["处理步骤"]\n  N3(["完成"])\n  N1 --> N2\n  N2 --> N3\n  style N1 fill:#EFF6FF,stroke:#60A5FA,color:#1E3A8A\n  style N3 fill:#ECFDF5,stroke:#34D399,color:#065F46\n```'
        v.dispatch({ changes: { from: f, to: t, insert: tpl }, selection: { anchor: f + tpl.length } })
      }
    },
    {
      id: 'details',
      label: '折叠详情块',
      keywords: 'details collapse toggle 折叠 收纳',
      desc: '收纳补充说明或长文本',
      icon: ChevronsUpDown,
      action: (v, f, t) => {
        const tpl = '<details>\n<summary>点击展开详情</summary>\n\n在这里输入内容…\n\n</details>'
        v.dispatch({ changes: { from: f, to: t, insert: tpl }, selection: { anchor: f + 39 } })
      }
    },
    {
      id: 'wikilink',
      label: '双链笔记',
      keywords: 'wikilink link 双链 关联',
      desc: '[[关联笔记标题]]',
      icon: FileSymlink,
      action: (v, f, t) => {
        const tpl = '[[笔记标题]]'
        v.dispatch({
          changes: { from: f, to: t, insert: tpl },
          selection: { anchor: f + 2, head: f + 6 }
        })
      }
    },
    {
      id: 'image',
      label: '插入图片',
      keywords: 'image picture img 图片',
      desc: '保存至本地 assets 目录',
      icon: ImageIcon,
      action: (_v, f, t) => {
        callbacks.onPickImage(f, t)
      }
    },
    {
      id: 'date',
      label: '当前日期时间',
      keywords: 'date time today now 日期 时间',
      desc: '插入此刻时间戳',
      icon: Calendar,
      action: (v, f, t) => {
        const d = new Date()
        const pad = (n: number) => String(n).padStart(2, '0')
        const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
        v.dispatch({
          changes: { from: f, to: t, insert: stamp },
          selection: { anchor: f + stamp.length }
        })
      }
    }
  ]
}
