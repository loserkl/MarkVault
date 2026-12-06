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
  Calendar
} from 'lucide-react'

export interface SlashCommandItem {
  id: string
  label: string
  keywords: string
  desc: string
  icon: React.FC<{ className?: string; strokeWidth?: number }>
  action: (view: EditorView, from: number, to: number) => void
}

export function createSlashCommands(callbacks: {
  onOpenTableModal: () => void
  onPickImage: (from: number, to: number) => void
}): SlashCommandItem[] {
  return [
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
      label: 'Mermaid 流程图',
      keywords: 'mermaid diagram chart flowchart 流程图 图表',
      desc: '流程图、时序图与架构图',
      icon: GitFork,
      action: (v, f, t) => {
        const tpl = '```mermaid\nflowchart LR\n    A["开始"] --> B["完成"]\n```'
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
