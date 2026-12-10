import React, { useId, useLayoutEffect, useState } from 'react'
import {
  BookOpen,
  Code2,
  ShieldCheck,
  Sparkles,
  PlusCircle,
  FolderOpen,
  Upload,
  GitBranch,
  Puzzle,
  Clipboard,
  NotebookPen,
  Timer,
  Activity,
  Palette
} from 'lucide-react'
import { shortcut } from '../data/shortcuts'
import { ShortcutList } from './ShortcutSheet'
import { Button, formatShortcut, Kbd, SegmentedControl, Sheet } from '../ui'

export type HelpTab = 'operations' | 'quickstart' | 'syntax' | 'shortcuts' | 'safety'

interface HelpGuideModalProps {
  open: boolean
  initialTab?: HelpTab
  isMac: boolean
  hasActiveNote: boolean
  onClose: () => void
  onInsertExample: (snippet: string) => void
  onOpenPlugin?: (id: string) => void
}

const SYNTAX_EXAMPLES = [
  {
    name: '各级标题',
    syntax: '# 一级标题\n## 二级标题\n### 三级标题',
    desc: '右侧检查器会自动生成可点击大纲',
    snippet: '\n## 新章节标题\n\n在这里书写内容…\n'
  },
  {
    name: '加粗、斜体、高亮与代码',
    syntax: '**加粗** · *斜体* · ==高亮== · ~~删除线~~ · `行内代码`',
    desc: '选中文字也会自动弹出格式气泡',
    snippet: '\n这是 **加粗**、*斜体*、==高亮== 和 `行内代码` 示例。\n'
  },
  {
    name: '任务清单',
    syntax: '- [x] 已完成事项\n- [ ] 待完成事项',
    desc: '在预览区可直接点击勾选框切换状态',
    snippet: '\n- [x] 已完成任务\n- [ ] 待完成任务\n'
  },
  {
    name: '表格',
    syntax: '| 列 1 | 列 2 |\n| :--- | :--- |\n| 内容 A | 内容 B |',
    desc: '也可点击工具栏表格按钮可视化填写',
    snippet: '\n| 项目 | 状态 | 备注 |\n| :--- | :---: | :--- |\n| 功能一 | 已完成 | — |\n| 功能二 | 进行中 | 本周完成 |\n'
  },
  {
    name: '提示卡片',
    syntax: '> [!TIP]\n> 重点提示内容',
    desc: '支持 NOTE、TIP、IMPORTANT、WARNING、CAUTION',
    snippet: '\n> [!TIP]\n> 这里是一条提示卡片，适合记录重点提醒。\n'
  },
  {
    name: '代码块',
    syntax: '```ts\nconst hello = "MarkVault"\n```',
    desc: '支持语法高亮与一键复制',
    snippet: '\n```ts\nfunction greet(name: string) {\n  return `Hello, ${name}`\n}\n```\n'
  },
  {
    name: '数学公式',
    syntax: '$$\n\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}\n$$',
    desc: '离线 KaTeX 渲染',
    snippet: '\n$$\n\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}\n$$\n'
  },
  {
    name: 'Mermaid 流程图',
    syntax: '```mermaid\nflowchart LR\n  A["开始"] --> B["完成"]\n```',
    desc: '用纯文本绘制流程图、时序图与架构图',
    snippet: '\n```mermaid\nflowchart LR\n    A["收集资料"] --> B["整理笔记"] --> C["定时同步"]\n```\n'
  },
  {
    name: '双链笔记',
    syntax: '[[笔记标题]]',
    desc: '输入 [[ 联想笔记，改标题自动更新引用',
    snippet: '\n参考 [[欢迎使用 MarkVault]] 查看说明。\n'
  }
]

export const HelpGuideModal: React.FC<HelpGuideModalProps> = ({
  open,
  initialTab = 'quickstart',
  isMac,
  hasActiveNote,
  onClose,
  onInsertExample,
  onOpenPlugin
}) => {
  const [tab, setTab] = useState<HelpTab>(initialTab)
  const panelId = useId()

  const selectTabFromPanel = (nextTab: HelpTab) => {
    setTab(nextTab)
    document.getElementById(`${panelId}-${nextTab}`)?.focus()
  }

  useLayoutEffect(() => {
    if (open) setTab(initialTab)
  }, [open, initialTab])

  return (
    <Sheet
      open={open}
      title="使用指南与快捷键"
      icon={<BookOpen className="w-4 h-4" strokeWidth={1.75} />}
      size="lg"
      heightClass="h-[min(660px,84vh)]"
      onClose={onClose}
    >
      <div className="px-5 py-3 bg-sidebar border-b border-separator flex items-center overflow-x-auto mv-thin-scroll">
        <SegmentedControl<HelpTab>
          label="帮助分类"
          panelId={panelId}
          value={tab}
          onChange={setTab}
          options={[
            { value: 'operations', label: '操作指引' },
            { value: 'quickstart', label: '快速上手' },
            { value: 'syntax', label: 'Markdown 语法' },
            { value: 'shortcuts', label: '快捷键' },
            { value: 'safety', label: '同步与数据安全' }
          ]}
        />
      </div>

      <div key={tab} id={panelId} role="tabpanel" aria-labelledby={`${panelId}-${tab}`} tabIndex={0}
        className="mv-keyboard-focus flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 text-footnote leading-relaxed bg-window mv-thin-scroll">
        {tab === 'operations' && (
          <OperationGuide isMac={isMac} onSelectTab={selectTabFromPanel} onOpenExample={onOpenPlugin ? () => {
            onClose()
            onOpenPlugin('builtin.json-workbench')
          } : undefined} />
        )}
        {tab === 'quickstart' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-body font-semibold text-primary">快速上手</h2>
              <Button size="sm" onClick={() => selectTabFromPanel('operations')}>查看操作指引</Button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <GuideCard
                icon={<FolderOpen className="w-4 h-4 text-secondary" strokeWidth={1.75} />}
                title="本地优先存储"
                desc="笔记与图片存于本地文件夹，无需账号，随时备份"
              />
              <GuideCard
                icon={<Sparkles className="w-4 h-4 text-secondary" strokeWidth={1.75} />}
                title="富文本写作与 AI"
                desc="选中弹出排版与 AI 气泡，输入 / 快捷插块"
              />
              <GuideCard
                icon={<Upload className="w-4 h-4 text-secondary" strokeWidth={1.75} />}
                title="多格式导入导出"
                desc="拖入 Word、PDF、Markdown 即可导入，支持导出多种格式"
              />
              <GuideCard
                icon={<GitBranch className="w-4 h-4 text-secondary" strokeWidth={1.75} />}
                title="Git 同步与日常工具"
                desc="支持 Git 自动同步，内置日记、待办与桌面小工具"
              />
            </div>

            <div className="p-4 rounded-lg bg-sidebar border border-separator space-y-2 text-primary">
              <div className="text-body font-semibold">实用技巧</div>
              <ul className="list-disc pl-5 space-y-1 text-secondary">
                <li>按 {formatShortcut('Mod+K', isMac)} 快速搜索笔记、标签或命令</li>
                <li>侧栏支持目录定位、拖拽整理与标签管理</li>
                <li>支持文内查找替换、收藏与密码加锁保护私密笔记</li>
                <li>右上角「历史版本」可恢复近 50 份本地快照</li>
              </ul>
            </div>
          </div>
        )}

        {tab === 'syntax' && (
          <div className="space-y-2.5">
            {SYNTAX_EXAMPLES.map((item) => (
              <div
                key={item.name}
                className="p-3 rounded-lg border border-separator bg-list flex items-start justify-between gap-4"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="text-body font-semibold text-primary flex items-center gap-1.5">
                    <Code2 className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                    <span>{item.name}</span>
                  </div>
                  <pre className="p-2 rounded-sm bg-window border border-separator font-mono text-caption text-accent overflow-x-auto whitespace-pre-wrap select-text">
                    {item.syntax}
                  </pre>
                  <div className="text-caption text-secondary">{item.desc}</div>
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!hasActiveNote}
                  icon={<PlusCircle className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  onClick={() => {
                    onInsertExample(item.snippet)
                    onClose()
                  }}
                >
                  插入试用
                </Button>
              </div>
            ))}
          </div>
        )}

        {tab === 'shortcuts' && <ShortcutList searchable />}

        {tab === 'safety' && (
          <div className="p-4 rounded-lg bg-list border border-separator space-y-3 text-primary">
            <div className="text-body font-semibold flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-success" strokeWidth={1.75} />
              <span>本地优先与多端同步保护</span>
            </div>
            <ol className="list-decimal pl-5 space-y-2 text-secondary">
              <li>本地实时保存，后台同步不阻塞写作</li>
              <li>同步期间可继续编辑，自动合并防丢失</li>
              <li>替换前校验完整性，保留近 12 份自动备份</li>
              <li>多端并发编辑时保留冲突副本，可随时对比合并</li>
            </ol>
          </div>
        )}
      </div>
    </Sheet>
  )
}

const GuideCard: React.FC<{ icon: React.ReactNode; title: string; desc: string }> = ({
  icon,
  title,
  desc
}) => (
  <div className="p-4 rounded-lg bg-list border border-separator space-y-1.5">
    <div className="flex items-center gap-2">
      {icon}
      <div className="text-body font-semibold text-primary">{title}</div>
    </div>
    <p className="text-footnote text-secondary leading-relaxed">{desc}</p>
  </div>
)

function OperationGuide({ isMac, onSelectTab, onOpenExample }: {
  isMac: boolean
  onSelectTab: (tab: HelpTab) => void
  onOpenExample?: () => void
}) {
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h2 className="text-title font-semibold text-primary">从首页开始</h2>
        <p className="text-secondary">插件无需建库即可使用；需要沉淀与同步笔记时，再打开本地仓库。</p>
        {onOpenExample && <Button variant="primary" size="sm" className="mt-2" onClick={onOpenExample}>打开 JSON 工具</Button>}
      </div>

      <GuideSection icon={<Puzzle size={16} strokeWidth={1.75} />} title="查找并打开插件"
        action={<Button size="xs" variant="plain" onClick={() => onSelectTab('shortcuts')}>查看快捷键</Button>}>
        <ol className="list-decimal space-y-1.5 pl-5">
          <li>首页「插件工作台」支持直接启动 JSON、SQL、数据转换等工具，未建库也可独立运行。</li>
          <li>输入名称、简称或关键词筛选，按 <Kbd keys="Enter" isMac={isMac} /> 打开首项，<Kbd keys="↓" isMac={isMac} /> 切换结果，<Kbd keys="Esc" isMac={isMac} /> 清空。</li>
          <li>在「插件中心」启用、安装扩展，或将高频工具加入「已固定」分组。</li>
          <li>JSON 工具支持 <Kbd keys="Mod+F" isMac={isMac} /> 源码查找与 <code>$.路径</code> 节点检索，<Kbd keys="Enter" isMac={isMac} /> / <Kbd keys="Shift+Enter" isMac={isMac} /> 前后跳转。</li>
        </ol>
      </GuideSection>

      <GuideSection icon={<Clipboard size={16} strokeWidth={1.75} />} title="处理与保存插件结果">
        <ol className="list-decimal space-y-1.5 pl-5">
          <li>粘贴内容执行处理后，可直接微调输出，一键复制或下载为本地文件。</li>
          <li>已打开仓库时，支持「另存笔记」或「插入当前笔记」；标题栏右侧可快速切换其他插件。</li>
        </ol>
      </GuideSection>

      <GuideSection icon={<NotebookPen size={16} strokeWidth={1.75} />} title="创建仓库、写笔记与导入资料"
        action={<Button size="xs" variant="plain" onClick={() => onSelectTab('syntax')}>查看 Markdown 示例</Button>}>
        <ol className="list-decimal space-y-1.5 pl-5">
          <li>选择本地目录创建仓库，或通过「从 Git 仓库恢复」拉取已有笔记库。</li>
          <li>按 <Kbd keys={shortcut('newNote')} isMac={isMac} /> 新建笔记，顶部切换写作、源码与阅读视图；按 <Kbd keys={shortcut('search')} isMac={isMac} /> 全局检索或调出命令。</li>
          <li>支持拖拽导入 Markdown、Word（.docx）、PDF、Excel、HTML、TXT 与文件夹，自动保留目录层级。</li>
        </ol>
      </GuideSection>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <GuideSection icon={<Timer size={16} strokeWidth={1.75} />} title="桌面小工具">
          <p>从首页或系统托盘呼出，随手勾选待办、记录闪念或开启番茄计时；关闭窗口不影响后台计时。</p>
        </GuideSection>
        <GuideSection icon={<Activity size={16} strokeWidth={1.75} />} title="查看与释放内存">
          <p>在「设置 → 数据与备份」或可视化管理中心查看进程占用，也可从命令面板或托盘一键释放内存。</p>
        </GuideSection>
      </div>

      <GuideSection icon={<Palette size={16} strokeWidth={1.75} />} title="设置工作区外观"
        action={<Button size="xs" variant="plain" onClick={() => onSelectTab('safety')}>查看同步与备份</Button>}>
        <p>在「设置 → 外观」切换浅色、深色、纯黑白或跟随系统，并可指定启动时默认进入首页或最近笔记。</p>
      </GuideSection>
      {!isMac && <p className="border-t border-separator px-1 pt-3 text-caption text-secondary">Windows 提示：导入旧版 .doc 需安装 Word 或 LibreOffice；若离线 OCR 缺少语种，可在系统「时间和语言」中添加对应语言包。</p>}
    </div>
  )
}

function GuideSection({ icon, title, action, children }: {
  icon: React.ReactNode
  title: string
  action?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section className="rounded-lg border border-separator bg-list p-3.5 sm:p-4">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-body font-semibold text-primary">
          <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">{icon}</span>
          {title}
        </h3>
        {action}
      </div>
      <div className="text-secondary">{children}</div>
    </section>
  )
}
