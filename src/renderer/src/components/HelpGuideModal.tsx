import React, { useEffect, useState } from 'react'
import {
  BookOpen,
  Code2,
  Keyboard,
  ShieldCheck,
  Sparkles,
  PlusCircle,
  FolderOpen,
  Upload,
  GitBranch
} from 'lucide-react'
import { Button, Kbd, SegmentedControl, Sheet } from '../ui'

export type HelpTab = 'quickstart' | 'syntax' | 'shortcuts' | 'safety'

interface HelpGuideModalProps {
  open: boolean
  initialTab?: HelpTab
  isMac: boolean
  hasActiveNote: boolean
  onClose: () => void
  onInsertExample: (snippet: string) => void
}

const SYNTAX_EXAMPLES = [
  {
    name: '各级标题',
    syntax: '# 一级标题\n## 二级标题\n### 三级标题',
    desc: '右侧大纲会自动生成可点击目录',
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
    syntax: '输入 [[ 自动联想，悬停预览，改标题自动同步',
    desc: '输入 [[ 触发笔记联想，悬停双链胶囊预览摘要，重命名笔记自动更新全库引用',
    snippet: '\n参考 [[欢迎使用 MarkVault]] 查看说明。\n'
  }
]

const SHORTCUT_ITEMS = [
  ['新建笔记', 'Mod+N'],
  ['全库搜索 / 命令面板', 'Mod+K'],
  ['AI 写作助手', 'Mod+J'],
  ['查找与替换', 'Mod+F'],
  ['切换写作视图', 'Mod+1'],
  ['切换双栏视图', 'Mod+2'],
  ['切换阅读视图', 'Mod+3'],
  ['专注模式', 'Mod+\\'],
  ['上移当前段落 / 列表项', 'Alt+↑'],
  ['下移当前段落 / 列表项', 'Alt+↓'],
  ['立即同步', 'Mod+Shift+S'],
  ['偏好设置', 'Mod+,'],
  ['快捷键说明', 'Mod+/'],
  ['加粗', 'Mod+B'],
  ['斜体', 'Mod+I'],
  ['行内代码', 'Mod+E'],
  ['高亮', 'Mod+Shift+H'],
  ['删除线', 'Mod+Shift+X'],
  ['插入待办', 'Mod+L']
]

export const HelpGuideModal: React.FC<HelpGuideModalProps> = ({
  open,
  initialTab = 'quickstart',
  isMac,
  hasActiveNote,
  onClose,
  onInsertExample
}) => {
  const [tab, setTab] = useState<HelpTab>(initialTab)

  useEffect(() => {
    if (open) setTab(initialTab)
  }, [open, initialTab])

  return (
    <Sheet
      open={open}
      title="使用指南与快捷键"
      icon={<BookOpen className="w-4 h-4" strokeWidth={1.75} />}
      widthClass="max-w-3xl"
      heightClass="h-[620px] max-h-[86vh]"
      onClose={onClose}
    >
      <div className="px-5 py-3 bg-sidebar border-b border-separator flex items-center">
        <SegmentedControl<HelpTab>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'quickstart', label: '快速上手' },
            { value: 'syntax', label: 'Markdown 语法' },
            { value: 'shortcuts', label: '快捷键' },
            { value: 'safety', label: '同步与数据安全' }
          ]}
        />
      </div>

      <div className="flex-1 overflow-y-auto p-5 text-footnote leading-relaxed bg-window">
        {tab === 'quickstart' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <GuideCard
                icon={<FolderOpen className="w-4 h-4 text-secondary" strokeWidth={1.75} />}
                title="所有笔记保存在本地文件夹"
                desc="笔记存入 data/notes.sqlite，图片保存在 assets/，不依赖云账号，随时可备份或迁移。"
              />
              <GuideCard
                icon={<Sparkles className="w-4 h-4 text-secondary" strokeWidth={1.75} />}
                title="直观写作"
                desc="选中文字弹出格式气泡，点击顶部 Aa 展开格式栏，输入 / 插入内容块，截图直接粘贴。"
              />
              <GuideCard
                icon={<Upload className="w-4 h-4 text-secondary" strokeWidth={1.75} />}
                title="导入与导出"
                desc="将 Word、Excel、PDF、HTML、Markdown 或整个文件夹 / ZIP 压缩包拖入窗口即可导入；右上角分享菜单支持多种格式导出。"
              />
              <GuideCard
                icon={<GitBranch className="w-4 h-4 text-secondary" strokeWidth={1.75} />}
                title="多端同步"
                desc="点击左下角同步状态或偏好设置绑定 Gitee / GitHub，后台定时备份并在多台电脑间合并更新。"
              />
            </div>

            <div className="p-4 rounded-lg bg-sidebar border border-separator space-y-2 text-primary">
              <div className="text-body font-semibold">常用操作</div>
              <ul className="list-disc pl-5 space-y-1 text-secondary">
                <li>将笔记列表中的项目拖拽到左侧文件夹即可移动分类，右键卡片可置顶、收藏或创建副本。</li>
                <li>笔记列表支持方向键切换、回车进入编辑、Delete 移到废纸篓（支持一键撤销）。</li>
                <li>点击编辑器右上角「⋯ → 历史版本」可随时查看并恢复之前的编辑快照。</li>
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

        {tab === 'shortcuts' && (
          <div className="space-y-3">
            <div className="flex items-center gap-1.5 text-secondary text-caption">
              <Keyboard className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>全局与编辑器常用快捷键</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {SHORTCUT_ITEMS.map(([label, keys]) => (
                <div
                  key={label}
                  className="px-3 py-2 rounded-md bg-list border border-separator flex items-center justify-between gap-2"
                >
                  <span className="text-body text-primary">{label}</span>
                  <Kbd keys={keys} isMac={isMac} />
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'safety' && (
          <div className="p-4 rounded-lg bg-list border border-separator space-y-3 text-primary">
            <div className="text-body font-semibold flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-success" strokeWidth={1.75} />
              <span>本地优先与多端同步保护</span>
            </div>
            <ol className="list-decimal pl-5 space-y-2 text-secondary">
              <li>日常编辑直接写入本地 WAL 模式 SQLite，快照与合并在后台线程执行，不阻塞写作。</li>
              <li>同步拉取远端更新时使用写入闸门与二次合并机制，同步期间继续输入的内容不会丢失。</li>
              <li>每份快照与合并结果在替换前均经过 SQLite 完整性校验，并在 .local/backups/ 保留最近 12 份自动备份。</li>
              <li>多台电脑同时修改同一篇笔记时，保留最新版并自动生成冲突副本，可在冲突对比视图中自由选择。</li>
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
