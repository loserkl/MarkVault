import React, { useState } from 'react'
import {
  X,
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

interface HelpGuideModalProps {
  open: boolean
  isMac: boolean
  hasActiveNote: boolean
  onClose: () => void
  onInsertExample: (snippet: string) => void
}

type HelpTab = 'quickstart' | 'syntax' | 'shortcuts' | 'safety'

const SYNTAX_EXAMPLES = [
  {
    name: '各级标题',
    syntax: '# 一级标题\n## 二级标题\n### 三级标题',
    desc: '井号 + 空格，右侧大纲会自动生成可点击目录',
    snippet: '\n## 新章节标题\n\n在这里书写内容...\n'
  },
  {
    name: '文字加粗 / 斜体 / 高亮 / 删除线',
    syntax: '**加粗** · *斜体* · ==荧光高亮== · ~~删除线~~ · `行内代码`',
    desc: '也可直接选中文本后点击工具栏按钮或使用快捷键',
    snippet: '\n这是 **加粗**、*斜体*、==重点高亮== 和 `行内代码` 示例。\n'
  },
  {
    name: '可勾选任务清单',
    syntax: '- [x] 已完成事项\n- [ ] 待完成事项',
    desc: '在右侧预览区可以直接用鼠标点击勾选框切换状态！',
    snippet: '\n- [x] 已完成任务\n- [ ] 待完成任务\n'
  },
  {
    name: '标准表格（推荐用可视化编辑器）',
    syntax: '| 列1 | 列2 |\n| :--- | :--- |\n| 内容A | 内容B |',
    desc: '新手无需手敲竖线，直接点击工具栏「表格」按钮可视化填格插入！',
    snippet: '\n| 项目 | 状态 | 备注 |\n| :--- | :---: | :--- |\n| 功能一 | 已完成 | — |\n| 功能二 | 进行中 | 本周交付 |\n'
  },
  {
    name: '彩色提示框 (Callout)',
    syntax: '> [!TIP]\n> 这里是一条醒目的提示卡片\n（支持 NOTE / TIP / IMPORTANT / WARNING / CAUTION）',
    desc: '用于突出注意事项、经验技巧与重要结论',
    snippet: '\n> [!TIP]\n> 这里是一条醒目的彩色提示卡片，适合记录重点提醒！\n'
  },
  {
    name: '代码块与语法高亮',
    syntax: '```ts\nconst hello = "MarkVault"\n```',
    desc: '预览区自带语言标签与一键复制按钮',
    snippet: '\n```ts\nfunction greet(name: string) {\n  return `Hello, ${name}!`\n}\n```\n'
  },
  {
    name: 'LaTeX 数学公式',
    syntax: '行内：$E = mc^2$\n块级：\n$$\n\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}\n$$',
    desc: '内置离线 KaTeX 渲染，不依赖任何外网',
    snippet: '\n$$\n\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}\n$$\n'
  },
  {
    name: 'Mermaid 流程图 / 时序图',
    syntax: '```mermaid\nflowchart LR\n  A["开始"] --> B["执行"] --> C["完成"]\n```',
    desc: '用纯文本画出高颜值流程图、架构图、时序图与甘特图',
    snippet: '\n```mermaid\nflowchart LR\n    A["收集资料"] --> B["整理笔记"] --> C["Git 定时同步"]\n```\n'
  },
  {
    name: '折叠详情块（收纳长内容）',
    syntax: '<details>\n<summary>点击展开详细说明</summary>\n\n隐藏的详细内容...\n</details>',
    desc: '适合收纳较长的报错日志、参考资料或复盘问答',
    snippet: '\n<details>\n<summary>点击展开详细内容</summary>\n\n这里可以放折叠起来的补充说明或长日志。\n\n</details>\n'
  },
  {
    name: '双链笔记（知识关联）',
    syntax: '参考 [[另一篇笔记标题]] 查看详情',
    desc: '点击预览区中的双链胶囊可直接跳转（不存在则自动新建），右侧大纲自动显示反向链接',
    snippet: '\n参考 [[欢迎使用 MarkVault]] 查看快速入门。\n'
  }
]

export const HelpGuideModal: React.FC<HelpGuideModalProps> = ({
  open,
  isMac,
  hasActiveNote,
  onClose,
  onInsertExample
}) => {
  const [tab, setTab] = useState<HelpTab>('quickstart')
  if (!open) return null

  const mod = isMac ? '⌘' : 'Ctrl'

  const tabBtn = (id: HelpTab, label: string, Icon: React.FC<{ className?: string }>) => (
    <button
      onClick={() => setTab(id)}
      className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
        tab === id
          ? 'bg-[#007AFF] text-white shadow-sm'
          : 'text-[#515154] dark:text-[#d1d1d6] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
      }`}
    >
      <Icon className="w-3.5 h-3.5" />
      <span>{label}</span>
    </button>
  )

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[60] bg-black/45 backdrop-blur-[3px] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl h-[640px] max-h-[88vh] bg-white dark:bg-[#1c1c1e] rounded-2xl shadow-2xl border border-black/[0.08] dark:border-white/[0.1] flex flex-col overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-[#007AFF]" />
            <h3 className="text-sm font-semibold text-[#1d1d1f] dark:text-white">
              MarkVault 新手操作指南与语法速查
            </h3>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-2.5 bg-slate-50/80 dark:bg-slate-950/50 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2 flex-wrap">
          {tabBtn('quickstart', '3 分钟上手', Sparkles)}
          {tabBtn('syntax', 'Markdown 语法速查 (一键试用)', Code2)}
          {tabBtn('shortcuts', '快捷键大全', Keyboard)}
          {tabBtn('safety', '数据安全与防丢原理', ShieldCheck)}
        </div>

        <div className="flex-1 overflow-y-auto p-5 text-xs leading-relaxed">
          {tab === 'quickstart' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <StepCard
                  step="第 1 步"
                  title="所有笔记都在一个本地文件夹"
                  icon={FolderOpen}
                  color="text-[#007AFF]"
                  desc="你的 SQLite 数据库 (data/notes.sqlite) 和图片附件 (assets/) 全部保存在你选择的本地仓库文件夹中。不绑定云账号、完全本地私有、随时可以拷走或上传 Git。"
                />
                <StepCard
                  step="第 2 步"
                  title="零门槛写作：选中即格式化 + 表格 + 斜杠"
                  icon={Sparkles}
                  color="text-[#007AFF]"
                  desc="不用死记 Markdown 语法！选中文字会自动浮出快捷格式条；点顶部 Aa 可开关格式栏；点表格图标像 Excel 一样填格；输入 / 呼出插入菜单；截图直接粘贴自动存图。"
                />
                <StepCard
                  step="第 3 步"
                  title="万能导入导出，打通办公文档"
                  icon={Upload}
                  color="text-[#34C759]"
                  desc="直接把 Word (.docx/.doc)、Excel (.xlsx/.xls/.csv)、PDF、HTML、RTF 或 Markdown 文件夹拖进窗口，自动转为笔记并提取图片；点右上角「分享」图标可导出 MD / Word / PDF / HTML / CSV。"
                />
                <StepCard
                  step="第 4 步"
                  title="绑定 Gitee / GitHub，换电脑无忧"
                  icon={GitBranch}
                  color="text-[#FF9F0A]"
                  desc="点左下角齿轮「设置 → Git 定时同步」，填入 Gitee/GitHub 仓库和私人令牌。后台定时同步 SQLite 和图片；换新电脑（Mac 或 Windows）只需选「从 Git 恢复」即可秒级找回全部笔记！"
                />
              </div>

              <div className="p-4 rounded-xl bg-[#007AFF]/[0.07] dark:bg-[#0A84FF]/15 border border-[#007AFF]/20 dark:border-[#0A84FF]/25 space-y-1.5 text-[#1d1d1f] dark:text-[#e5e5ea]">
                <div className="font-semibold text-[#0055b3] dark:text-[#64b5ff]">
                  常用上手小技巧
                </div>
                <ul className="list-disc pl-5 space-y-1">
                  <li>
                    <strong>整理分类</strong>：可以直接用鼠标将中间列表里的笔记<strong>拖拽到左侧任意文件夹</strong>中移动，或在笔记列表项上<strong>右键</strong>进行置顶、收藏、移动和创建副本。
                  </li>
                  <li>
                    <strong>调节布局</strong>：把鼠标移到三栏分割线上可以自由拖拽调整宽度；按 <code>{mod} + \</code> 一键进入沉浸专注模式。
                  </li>
                  <li>
                    <strong>改错了不怕</strong>：点击编辑器右上角 <strong>「⋯ → 历史版本时光机」</strong>，随时查看并恢复任意历史时间点的笔记内容。
                  </li>
                </ul>
              </div>
            </div>
          )}

          {tab === 'syntax' && (
            <div className="space-y-2.5">
              <div className="text-slate-500 dark:text-slate-400 mb-3">
                点击任意卡片右侧的 <strong>「插入试用」</strong>，即可把对应语法示例直接插入当前打开的笔记中，立即在右侧预览效果：
              </div>
              {SYNTAX_EXAMPLES.map((item) => (
                <div
                  key={item.name}
                  className="p-3.5 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 flex items-start justify-between gap-4"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="font-semibold text-slate-800 dark:text-slate-100">
                      {item.name}
                    </div>
                    <pre className="p-2 rounded-lg bg-white dark:bg-[#2c2c2e] border border-black/[0.08] dark:border-white/[0.1] font-mono text-[11.5px] text-[#0066cc] dark:text-[#64b5ff] overflow-x-auto whitespace-pre-wrap select-text">
                      {item.syntax}
                    </pre>
                    <div className="text-[11px] text-[#6e6e73] dark:text-[#98989d]">
                      {item.desc}
                    </div>
                  </div>
                  <button
                    disabled={!hasActiveNote}
                    onClick={() => {
                      onInsertExample(item.snippet)
                      onClose()
                    }}
                    title={hasActiveNote ? '直接插入到当前笔记末尾' : '请先打开一篇笔记'}
                    className="shrink-0 px-2.5 py-1.5 rounded-lg bg-[#007AFF] hover:bg-[#0066d6] disabled:opacity-40 text-white font-medium flex items-center gap-1"
                  >
                    <PlusCircle className="w-3.5 h-3.5" />
                    插入试用
                  </button>
                </div>
              ))}
            </div>
          )}

          {tab === 'shortcuts' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {[
                ['新建空白笔记', `${mod} + N`],
                ['全文快速搜索 (SQLite FTS5)', `${mod} + K`],
                ['文内查找与替换', `${mod} + F`],
                ['专注 / 禅模式（隐藏侧栏）', `${mod} + \\`],
                ['立即同步 SQLite 到 Git', `${mod} + Shift + S`],
                ['呼出斜杠命令菜单', '输入 /'],
                ['加粗选中文本', `${mod} + B`],
                ['斜体选中文本', `${mod} + I`],
                ['行内代码', `${mod} + E`],
                ['荧光高亮 (==文本==)', `${mod} + Shift + H`],
                ['删除线', `${mod} + Shift + X`],
                ['插入任务待办 (- [ ])', `${mod} + L`],
                ['粘贴截图并自动存图', `${mod} + V`],
                ['撤销 / 重做', `${mod} + Z / ${mod} + Shift + Z`]
              ].map(([label, key]) => (
                <div
                  key={label}
                  className="px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2"
                >
                  <span className="text-slate-700 dark:text-slate-300">{label}</span>
                  <kbd className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                    {key}
                  </kbd>
                </div>
              ))}
            </div>
          )}

          {tab === 'safety' && (
            <div className="space-y-3 text-slate-700 dark:text-slate-300">
              <div className="p-4 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900/60 space-y-2">
                <div className="font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4" />
                  MarkVault 五重防损坏与防丢机制
                </div>
                <ol className="list-decimal pl-5 space-y-1.5">
                  <li>
                    <strong>写入与同步库物理隔离</strong>：平时打字操作 <code>.local/working.sqlite</code>（WAL 事务模式），同步时通过 <code>VACUUM INTO</code> 生成全新快照，<strong>先通过完整 <code>PRAGMA integrity_check</code> 校验才会原子替换</strong> <code>data/notes.sqlite</code>，绝不覆盖出坏文件。
                  </li>
                  <li>
                    <strong>启动自检与断电自愈</strong>：每次打开软件自动检查数据库健康状态；若电脑异常断电导致工作库异常，自动隔离原文件并从健康快照或本地备份中秒级恢复。
                  </li>
                  <li>
                    <strong>12 份自动滚动本地备份</strong>：软件自动在 <code>.local/backups/</code> 留存最近 12 份经过完整性校验的 SQLite 备份，随时可在「设置 → SQLite 与数据安全」一键恢复或导出独立备份文件。
                  </li>
                  <li>
                    <strong>单篇笔记历史版本时光机</strong>：每篇笔记自动留存最近 50 个历史版本，误删整段文字也能一键恢复（恢复前还会自动保护当前版本）。
                  </li>
                  <li>
                    <strong>多电脑并发自动合并</strong>：两台电脑同时改不同笔记 100% 自动合并；同时改同一篇笔记保留最新版并额外生成 <code>[冲突副本]</code>，绝不静默丢一个字。
                  </li>
                </ol>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

const StepCard: React.FC<{
  step: string
  title: string
  desc: string
  color: string
  icon: React.FC<{ className?: string }>
}> = ({ step, title, desc, color, icon: Icon }) => (
  <div className="p-4 rounded-xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 space-y-2">
    <div className="flex items-center justify-between">
      <span className="text-[10.5px] font-semibold px-2 py-0.5 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-500">
        {step}
      </span>
      <Icon className={`w-4 h-4 ${color}`} />
    </div>
    <div className="text-[13px] font-semibold text-slate-800 dark:text-slate-100">{title}</div>
    <p className="text-[11.5px] text-slate-500 dark:text-slate-400 leading-relaxed">{desc}</p>
  </div>
)
