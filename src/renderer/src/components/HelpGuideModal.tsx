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
    desc: '左侧文档目录面板会自动生成可点击大纲',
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

const SHORTCUT_GROUPS: Array<{ title: string; items: Array<[string, string]> }> = [
  {
    title: '全局与效率',
    items: [
      ['新建笔记', 'Mod+N'],
      ['全库搜索 / 命令面板', 'Mod+K'],
      ['AI 写作助手', 'Mod+J'],
      ['打开今日日记', 'Mod+Shift+D'],
      ['日程与定时提醒', 'Mod+Shift+T'],
      ['呼出 / 收起桌面小工具', 'Alt+Shift+Space'],
      ['立即同步到 Git', 'Mod+Shift+S'],
      ['偏好设置', 'Mod+,'],
      ['快捷键与使用指南', 'Mod+/']
    ]
  },
  {
    title: '视图、标签与导航',
    items: [
      ['写作视图（所见即所得）', 'Mod+1'],
      ['源码分栏视图', 'Mod+2'],
      ['纯净阅读视图', 'Mod+3'],
      ['专注模式（隐藏 / 显示侧边栏）', 'Mod+\\'],
      ['后退到上一篇笔记', 'Mod+['],
      ['前进到下一篇笔记', 'Mod+]'],
      ['切换上一个 / 下一个标签', 'Ctrl+Tab'],
      ['关闭当前标签', 'Mod+W']
    ]
  },
  {
    title: '写作与编辑',
    items: [
      ['页内查找', 'Mod+F'],
      ['页内查找并替换', 'Mod+Alt+F'],
      ['加粗', 'Mod+B'],
      ['斜体', 'Mod+I'],
      ['行内代码', 'Mod+E'],
      ['插入代码块', 'Mod+Shift+C'],
      ['插入 / 编辑超链接', 'Mod+Shift+K'],
      ['高亮文字', 'Mod+Shift+H'],
      ['删除线', 'Mod+Shift+X'],
      ['插入待办清单', 'Mod+L'],
      ['上移当前段落 / 列表项', 'Alt+↑'],
      ['下移当前段落 / 列表项', 'Alt+↓']
    ]
  }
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
                title="所见即所得 + 选中 AI 辅助"
                desc="选中正文弹出格式与 AI 气泡，可一键润色、精简、翻译并直接替换选中段落；输入 / 插入块，截图直接粘贴。"
              />
              <GuideCard
                icon={<Upload className="w-4 h-4 text-secondary" strokeWidth={1.75} />}
                title="全格式导入与排版导出"
                desc="将 Word、Excel、PDF、HTML、Markdown 或整个文件夹 / ZIP 拖入窗口即可导入；支持导出 PDF、Word、HTML 与公众号富文本。"
              />
              <GuideCard
                icon={<GitBranch className="w-4 h-4 text-secondary" strokeWidth={1.75} />}
                title="多端同步与日常助手"
                desc="支持绑定 Gitee / GitHub 自动同步，内置今日日记、跨笔记待办汇总、写作热力图与桌面悬浮小工具。"
              />
            </div>

            <div className="p-4 rounded-lg bg-sidebar border border-separator space-y-2 text-primary">
              <div className="text-body font-semibold">高频提效技巧</div>
              <ul className="list-disc pl-5 space-y-1 text-secondary">
                <li>按命令面板（⌘K / Ctrl+K）可直接多词搜笔记、搜标签、执行命令，或直接回车新建同名笔记。</li>
                <li>侧边栏支持目录树一键定位当前笔记、右键文件夹管理、拖拽移动笔记，以及标签下拉联想与重命名。</li>
                <li>写作视图按查找快捷键可展开「替换」栏并支持大小写匹配与原子撤销（⌘Z）；点击右上角星标可一键收藏。</li>
                <li>点击右上角「⋯ → 历史版本」可随时对比并恢复最近 50 份本地编辑快照。</li>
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
          <div className="space-y-4">
            <div className="flex items-center gap-1.5 text-secondary text-caption">
              <Keyboard className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>全局、导航与编辑器常用快捷键</span>
            </div>
            {SHORTCUT_GROUPS.map((group) => (
              <div key={group.title} className="space-y-2">
                <div className="text-caption font-semibold text-tertiary uppercase tracking-wider">
                  {group.title}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {group.items.map(([label, keys]) => (
                    <div
                      key={`${group.title}:${label}`}
                      className="px-3 py-2 rounded-md bg-list border border-separator flex items-center justify-between gap-2"
                    >
                      <span className="text-body text-primary truncate">{label}</span>
                      <Kbd keys={keys} isMac={isMac} />
                    </div>
                  ))}
                </div>
              </div>
            ))}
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
