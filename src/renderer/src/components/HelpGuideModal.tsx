// 帮助中心提供可反复查看的入门说明、插件操作和快捷键。
import React, { useId, useLayoutEffect, useState } from 'react'
import {
  BookOpen,
  Braces,
  Camera,
  Code2,
  Database,
  Keyboard,
  ShieldCheck,
  PlusCircle,
  Puzzle,
  Clipboard,
  NotebookPen,
  Terminal,
  Timer,
  Activity,
  FileCode2,
  Globe2,
  Palette,
  Power,
  Zap
} from 'lucide-react'
import type { InstalledPluginRecord } from '@shared/types'
import { shortcut, type ShortcutId } from '../data/shortcuts'
import { getWorkbenchGuideTopics } from '../data/workbenchGuides'
import { useGlobalShortcuts } from './GlobalShortcutsPanel'
import { ShortcutList } from './ShortcutSheet'
import { Button, Kbd, SegmentedControl, Sheet } from '../ui'

export type HelpTab = 'operations' | 'quickstart' | 'plugins' | 'syntax' | 'shortcuts' | 'safety'

interface HelpGuideModalProps {
  open: boolean
  initialTab?: HelpTab
  isMac: boolean
  plugins: readonly InstalledPluginRecord[]
  hasActiveNote: boolean
  onClose: () => void
  onInsertExample: (snippet: string) => void
  onOpenPlugin: (id: string) => void
  onOpenPluginCenter: () => void
  onOpenCreatePlugin?: (mode: 'web-tool' | 'local-html') => void
  onOpenSettings?: (tab?: 'shortcuts' | 'storage') => void
}

const STARTER_SHORTCUTS: readonly { id: ShortcutId; label: string }[] = [
  { id: 'newNote', label: '新建笔记' },
  { id: 'search', label: '搜索笔记或命令' },
  { id: 'plugins', label: '插件中心' },
  { id: 'shortcuts', label: '快捷键速查' }
]

const PLUGIN_GUIDES = [
  {
    id: 'builtin.json-workbench',
    title: 'JSON 工具',
    icon: Braces,
    shortcutId: 'json',
    description: '粘贴 JSON 后可格式化、压缩，或在节点树中用 $.路径查找字段。'
  },
  {
    id: 'builtin.sql-escape',
    title: 'SQL IN 转义',
    icon: Database,
    shortcutId: 'sql',
    description: '粘贴表格中的一列数据，生成 SQL IN 列表。数据量大时可以分批输出。'
  },
  {
    id: 'builtin.clipboard-history',
    title: '剪贴板历史',
    icon: Clipboard,
    description: '开启监听后可搜索复制过的文字和图片，固定常用内容并再次粘贴。'
  },
  {
    id: 'builtin.screenshot-pin',
    title: '截图与贴图',
    icon: Camera,
    description: '框选一个区域，标注后复制，或把截图贴到桌面方便对照。',
    action: '开始截图'
  },
  {
    id: 'builtin.dev-toolbox',
    title: '开发工具箱',
    icon: Terminal,
    shortcutId: 'toolbox',
    description: '查询时间戳，做 URL 或 Base64 编解码，测试正则表达式与对比文本。'
  }
] satisfies readonly {
  id: string
  title: string
  icon: typeof Braces
  description: string
  shortcutId?: ShortcutId
  action?: string
}[]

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
    desc: '支持语法高亮，可复制代码',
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
  plugins,
  hasActiveNote,
  onClose,
  onInsertExample,
  onOpenPlugin,
  onOpenPluginCenter,
  onOpenCreatePlugin,
  onOpenSettings
}) => {
  const [tab, setTab] = useState<HelpTab>(initialTab)
  const [globalShortcuts, setGlobalShortcuts] = useGlobalShortcuts(open && tab === 'shortcuts')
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
            { value: 'plugins', label: '插件指南' },
            { value: 'syntax', label: 'Markdown 语法' },
            { value: 'shortcuts', label: '快捷键' },
            { value: 'safety', label: '同步与数据安全' }
          ]}
        />
      </div>

      <div key={tab} id={panelId} role="tabpanel" aria-labelledby={`${panelId}-${tab}`} tabIndex={0}
        className="mv-keyboard-focus flex-1 min-h-0 overflow-y-auto overscroll-y-contain p-4 sm:p-5 text-footnote leading-relaxed bg-window mv-thin-scroll">
        {tab === 'operations' && (
          <OperationGuide
            isMac={isMac}
            onSelectTab={selectTabFromPanel}
            onOpenCreatePlugin={onOpenCreatePlugin ? (mode) => {
              onClose()
              onOpenCreatePlugin(mode)
            } : undefined}
            onOpenSettings={onOpenSettings ? (settingsTab) => {
              onClose()
              onOpenSettings(settingsTab)
            } : undefined}
          />
        )}
        {tab === 'quickstart' && <QuickStartGuide isMac={isMac} onSelectTab={selectTabFromPanel} />}
        {tab === 'plugins' && (
          <PluginGuide
            plugins={plugins}
            isMac={isMac}
            onSelectTab={selectTabFromPanel}
            onOpenPlugin={(id) => {
              onClose()
              onOpenPlugin(id)
            }}
            onOpenPluginCenter={() => {
              onClose()
              onOpenPluginCenter()
            }}
            onOpenCreatePlugin={onOpenCreatePlugin ? (mode) => {
              onClose()
              onOpenCreatePlugin(mode)
            } : undefined}
            onOpenSettings={onOpenSettings ? (settingsTab) => {
              onClose()
              onOpenSettings(settingsTab)
            } : undefined}
          />
        )}

        {tab === 'syntax' && (
          <div className="space-y-2.5">
            {SYNTAX_EXAMPLES.map((item) => (
              <div
                key={item.name}
                className="p-3.5 rounded-xl border border-separator bg-sidebar flex items-start justify-between gap-4"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="text-body font-semibold text-primary flex items-center gap-1.5">
                    <Code2 className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                    <span>{item.name}</span>
                  </div>
                  <pre className="p-2.5 rounded-md bg-window border border-separator font-mono text-caption text-primary overflow-x-auto whitespace-pre-wrap select-text">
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
                  插入示例
                </Button>
              </div>
            ))}
          </div>
        )}

        {tab === 'shortcuts' && (
          <ShortcutList searchable globalShortcuts={globalShortcuts} onGlobalShortcutsChange={setGlobalShortcuts} />
        )}

        {tab === 'safety' && (
          <div className="p-4 rounded-xl bg-sidebar border border-separator space-y-3 text-primary">
            <div className="text-body font-semibold flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-success" strokeWidth={1.75} />
              <span>保存、同步与备份</span>
            </div>
            <ol className="list-decimal pl-5 space-y-2 text-secondary">
              <li>笔记和附件保存在本地仓库，写作时自动保存。</li>
              <li>需要多端同步时，在「设置 → 同步」填写远程仓库信息，测试连接并保存，再执行一次「立即同步」。</li>
              <li>同步产生冲突时，在侧栏查看冲突副本并对比合并。换设备可在欢迎页从 Git 仓库恢复。</li>
              <li>在「设置 → 数据与备份」创建备份或恢复已有快照。备份整个笔记库时，也要保留仓库里的附件。</li>
            </ol>
          </div>
        )}
      </div>
    </Sheet>
  )
}

function QuickStartGuide({ isMac, onSelectTab }: {
  isMac: boolean
  onSelectTab: (tab: HelpTab) => void
}) {
  return (
    <div className="space-y-3">
      <GuideSection icon={<Puzzle size={16} strokeWidth={1.75} />} title="从首页打开插件"
        action={<Button size="xs" variant="plain" onClick={() => onSelectTab('plugins')}>浏览插件指南</Button>}>
        <p>点击插件卡片，或搜索后按 <Kbd keys="Enter" isMac={isMac} /> 打开首项。欢迎页也能使用插件。</p>
      </GuideSection>
      <GuideSection icon={<NotebookPen size={16} strokeWidth={1.75} />} title="打开笔记库"
        action={<Button size="xs" variant="plain" onClick={() => onSelectTab('operations')}>查看操作指引</Button>}>
        <p>选择本地文件夹。笔记与附件会自动保存，可从「最近编辑」继续写。</p>
      </GuideSection>
      <GuideSection icon={<Keyboard size={16} strokeWidth={1.75} />} title="常用快捷键"
        action={<Button size="xs" variant="plain" onClick={() => onSelectTab('shortcuts')}>查看完整快捷键</Button>}>
        <dl className="grid gap-x-5 gap-y-1 sm:grid-cols-2">
          {STARTER_SHORTCUTS.map(({ id, label }) => (
            <div key={id} className="flex min-h-7 items-center justify-between gap-3">
              <dt>{label}</dt>
              <dd className="shrink-0"><Kbd keys={shortcut(id)} isMac={isMac} /></dd>
            </div>
          ))}
        </dl>
      </GuideSection>
    </div>
  )
}

function PluginGuide({ plugins, isMac, onSelectTab, onOpenPlugin, onOpenPluginCenter, onOpenCreatePlugin, onOpenSettings }: {
  plugins: readonly InstalledPluginRecord[]
  isMac: boolean
  onSelectTab: (tab: HelpTab) => void
  onOpenPlugin: (id: string) => void
  onOpenPluginCenter: () => void
  onOpenCreatePlugin?: (mode: 'web-tool' | 'local-html') => void
  onOpenSettings?: (tab?: 'shortcuts' | 'storage') => void
}) {
  const coreTopics = getWorkbenchGuideTopics(isMac)
  const shortcutTopics = coreTopics.filter((t) => t.id === 'right-click-shortcut' || t.id === 'shortcut-toggle')
  const webHtmlTopics = coreTopics.filter((t) => t.id === 'custom-web' || t.id === 'local-html')
  const processTopic = coreTopics.find((t) => t.id === 'background-process')

  return (
    <div className="space-y-3">
      <GuideSection
        icon={<Zap size={16} strokeWidth={1.75} />}
        title="右键设快捷键与呼出 / 取消规则"
        action={
          <div className="flex items-center gap-1.5">
            {onOpenSettings && (
              <Button size="xs" variant="secondary" onClick={() => onOpenSettings('shortcuts')}>
                快捷键设置
              </Button>
            )}
            <Button size="xs" variant="plain" onClick={() => onSelectTab('shortcuts')}>
              查看绑定
            </Button>
          </div>
        }
      >
        <div className="space-y-2.5">
          {shortcutTopics.map((topic) => (
            <div key={topic.id} className="space-y-1">
              <div className="text-caption font-semibold text-primary">{topic.title}</div>
              <ol className="list-decimal space-y-1 pl-5">
                {topic.steps.map((step, index) => (
                  <li key={index}>{step}</li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      </GuideSection>

      <GuideSection
        icon={<Globe2 size={16} strokeWidth={1.75} />}
        title="自定义在线 Web 与本地 HTML 接入"
        action={
          onOpenCreatePlugin ? (
            <div className="flex items-center gap-1.5">
              <Button size="xs" variant="secondary" icon={<Globe2 size={12} strokeWidth={1.75} />} onClick={() => onOpenCreatePlugin('web-tool')}>
                接入在线 Web
              </Button>
              <Button size="xs" variant="secondary" icon={<FileCode2 size={12} strokeWidth={1.75} />} onClick={() => onOpenCreatePlugin('local-html')}>
                接入本地 HTML
              </Button>
            </div>
          ) : (
            <Button size="xs" variant="secondary" onClick={onOpenPluginCenter}>去插件中心接入</Button>
          )
        }
      >
        <div className="space-y-2.5">
          {webHtmlTopics.map((topic) => (
            <div key={topic.id} className="space-y-1">
              <div className="text-caption font-semibold text-primary">{topic.title}</div>
              <ol className="list-decimal space-y-1 pl-5">
                {topic.steps.map((step, index) => (
                  <li key={index}>{step}</li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      </GuideSection>

      {processTopic && (
        <GuideSection
          icon={<Power size={16} strokeWidth={1.75} />}
          title={processTopic.title}
          action={
            onOpenSettings ? (
              <Button size="xs" variant="secondary" onClick={() => onOpenSettings('storage')}>
                打开内存管理
              </Button>
            ) : undefined
          }
        >
          <ol className="list-decimal space-y-1.5 pl-5">
            {processTopic.steps.map((step, index) => (
              <li key={index}>{step}</li>
            ))}
          </ol>
        </GuideSection>
      )}

      {PLUGIN_GUIDES.map((item) => (
        <GuideSection key={item.id} icon={<item.icon size={16} strokeWidth={1.75} />} title={item.title}
          action={plugins.some(({ manifest, enabled }) => manifest.id === item.id && enabled)
            ? <Button size="xs" variant="plain" onClick={() => onOpenPlugin(item.id)}>{item.action ?? '打开工具'}</Button>
            : undefined}>
          <p>{item.description}</p>
          {item.shortcutId && <p className="mt-1">应用内 <Kbd keys={shortcut(item.shortcutId)} isMac={isMac} /></p>}
        </GuideSection>
      ))}
      <GuideSection icon={<Keyboard size={16} strokeWidth={1.75} />} title="在其他应用中呼出工具"
        action={<Button size="xs" variant="plain" onClick={() => onSelectTab('shortcuts')}>查看全局快捷键</Button>}>
        <p>截图、剪贴板历史以及任意已设快捷键的插件均支持全局呼出。可随时查看当前绑定、修改按键或检查是否注册成功。</p>
      </GuideSection>
    </div>
  )
}

function OperationGuide({ isMac, onSelectTab, onOpenCreatePlugin, onOpenSettings }: {
  isMac: boolean
  onSelectTab: (tab: HelpTab) => void
  onOpenCreatePlugin?: (mode: 'web-tool' | 'local-html') => void
  onOpenSettings?: (tab?: 'shortcuts' | 'storage') => void
}) {
  const coreTopics = getWorkbenchGuideTopics(isMac)
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h2 className="text-title font-semibold text-primary">从工作台开始</h2>
        <p className="text-secondary">工作台聚合了高频效率插件、最近编辑的笔记与今日提醒，并支持右键快捷键、Web/HTML 扩展与后台进程管控。</p>
      </div>

      <GuideSection icon={<Puzzle size={16} strokeWidth={1.75} />} title="工作台核心进阶操作"
        action={
          <div className="flex flex-wrap items-center gap-1.5">
            {onOpenCreatePlugin && (
              <>
                <Button size="xs" variant="secondary" onClick={() => onOpenCreatePlugin('web-tool')}>接入在线 Web</Button>
                <Button size="xs" variant="secondary" onClick={() => onOpenCreatePlugin('local-html')}>接入本地 HTML</Button>
              </>
            )}
            <Button size="xs" variant="plain" onClick={() => onSelectTab('plugins')}>查看详情</Button>
          </div>
        }>
        <ol className="list-decimal space-y-1.5 pl-5">
          {coreTopics.map((topic) => (
            <li key={topic.id}>
              <span className="font-medium text-primary">{topic.shortLabel}：</span>
              {topic.steps[0]}
            </li>
          ))}
        </ol>
      </GuideSection>

      <GuideSection icon={<Clipboard size={16} strokeWidth={1.75} />} title="整理、分享和恢复笔记">
        <ol className="list-decimal space-y-1.5 pl-5">
          <li>在侧栏用文件夹和标签整理笔记，正文输入 <code>[[</code> 可链接到其他笔记。</li>
          <li>右键单篇笔记、多选后的笔记列表、文件夹、顶部标签页或首页笔记卡片，选择「复制 MD 文件」，即可直接粘贴到微信、飞书、访达或文件资源管理器发给别人。</li>
          <li>误删的笔记可到废纸篓恢复，改错的正文可通过「历史版本」对比并恢复。</li>
        </ol>
      </GuideSection>

      <GuideSection icon={<NotebookPen size={16} strokeWidth={1.75} />} title="写作与导入"
        action={<Button size="xs" variant="plain" onClick={() => onSelectTab('syntax')}>查看 Markdown 示例</Button>}>
        <ol className="list-decimal space-y-1.5 pl-5">
          <li>选择本地目录创建仓库，或通过「从 Git 仓库恢复」拉取已有笔记库。</li>
          <li>按 <Kbd keys={shortcut('newNote')} isMac={isMac} /> 新建笔记，顶部切换写作、源码与阅读视图；按 <Kbd keys={shortcut('search')} isMac={isMac} /> 全局检索或调出命令。</li>
          <li>选中文字可快速排版，输入 <Kbd keys="/" isMac={isMac} /> 可插入标题、表格和待办等内容。</li>
          <li>在首页或目录右键菜单导入文件，也可拖入。文件夹保留层级，SQL 存为代码块。标题与正文完全相同的笔记会自动去重并忽略导入。</li>
        </ol>
      </GuideSection>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <GuideSection icon={<Timer size={16} strokeWidth={1.75} />} title="桌面小工具">
          <p>从「设置 → 工具」或托盘打开小工具，可勾选待办、记录闪念或开始计时。关掉窗口后，计时仍会继续。</p>
        </GuideSection>
        <GuideSection
          icon={<Activity size={16} strokeWidth={1.75} />}
          title="后台插件进程与内存管理"
          action={onOpenSettings ? <Button size="xs" variant="plain" onClick={() => onOpenSettings('storage')}>去设置</Button> : undefined}
        >
          <p>在「设置 → 数据与备份 → 内存管理」可一键关闭后台在线 Web、点「清理缓存」结束空闲后台插件进程，或切换「省内存」策略与查看进程读数。</p>
        </GuideSection>
      </div>

      <GuideSection icon={<Palette size={16} strokeWidth={1.75} />} title="设置工作区外观"
        action={<Button size="xs" variant="plain" onClick={() => onSelectTab('safety')}>查看同步与备份</Button>}>
        <p>在「设置 → 外观」切换主题并调整配色，在「通用」选择启动时进入首页或编辑器。</p>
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
