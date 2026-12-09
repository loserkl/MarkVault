# MarkVault 界面布局重设计方案 v2（给实现者用）

> **给执行 AI 的说明**：你要在现有的 MarkVault（Electron + React 18 + TypeScript + Tailwind + Tiptap + CodeMirror + lucide-react）代码库里实现本方案。
> - 目标效果图：`docs/design/ui-redesign-v2-mockup.jpg`
> - 当前界面：`docs/design/ui-current.jpg`
> - **只改布局与视觉，不改业务逻辑**：所有现有功能、回调、快捷键、IPC 调用都要保留并且可以用。
> - 分阶段提交（见第 9 节），每个阶段结束都要能通过 `npm run typecheck` 和 `npm test`。

---

## 1. 设计目标

| 现在的问题 | 改进方向 |
|---|---|
| 左侧导航有 15 个以上的项目（笔记管理、日程、工具混在一起），太长太挤 | 改成 **56px 图标栏**，低频工具收进「工具箱」弹出菜单 |
| 顶部全局标题栏（品牌、搜索、新建笔记）+ 标签页 + 编辑器头部 + 格式栏，**一共 4 行**，占了很多纵向空间 | 去掉全局标题栏；编辑区只留「标签页行 + 头部行」两行，格式栏改成**悬浮胶囊** |
| 编辑头部和格式栏都放了插入按钮（表格、图片、代码块），功能重复 | 插入类按钮统一放到格式胶囊的末尾 |
| 日记标题重复：大标题「2026-12-07 周一」下面，正文又有一个一样的 H1 | 日记模板不再生成重复的 H1 |
| 笔记列表没有分组，扫一眼看不出时间层次 | 按「已固定 / 今天 / 昨天 / 近 7 天 / 更早」分组，顶部加筛选标签 |

设计原则：**内容优先、信息分层、低频功能收起来、保留品牌靛蓝色**。

---

## 2. 整体布局

```
┌──┬──────────────┬──────────────────────────────────────┬──────────┐
│● │ 全部笔记·10 ⚲+│ ‹ › [📄上线SQL] [📄2026-12-07 周一 ×] + │          │  ← 行1：标签页 36px（窗口拖拽区）
│  │ 🔍 搜索… ⌘K  │ [写作|源码|阅读]          ☰大纲 AI✨ 插件▾ ☆ 导出 ⋯│          │  ← 行2：编辑头部 40px
│图│ 全部 日记 …  │        ┌───────── 悬浮格式胶囊 ─────────┐      │  大纲     │
│标│ 📌 已固定     │        └────────────────────────────────┘      │  面板     │
│栏│  …           │            2026-12-07 周一（标题）             │ (可选)    │
│  │ 今天          │            📁日常日记 · 1小时前编辑 · #日记 + 标签│ 220px    │
│56│  …           │            ─────────────────────               │          │
│px│ 昨天          │            正文（最大宽度 720px，居中）         │          │
│  │              │                                                │          │
│⚙ │              ├────────────────────────────────────────────────┤          │
│● │              │ 19 字 · 约 1 分钟阅读           ⏰设提醒 ⤢专注 ✓已保存│          │  ← 状态栏 28px
└──┴──────────────┴──────────────────────────────────────┴──────────┘
 图标栏  笔记列表 300px            编辑区（自适应）                 大纲（可切换）
```

| 区域 | 宽度 | 背景 token | 说明 |
|---|---|---|---|
| 图标栏 NavRail | 固定 56px | `--mv-bg-sidebar` | 始终显示；macOS 下顶部给红绿灯留 52px 拖拽区 |
| 笔记列表 NoteListPanel | 默认 300px，可拖动 260–380px | `--mv-bg-list` | `Mod+\` 收起/展开（沿用现在的 `sidebarOpen`） |
| 编辑区 | `flex-1`，最小 480px | `--mv-bg-window` | 正文最大宽度 720px，居中 |
| 大纲面板 | 220px（可拖动 200–280px） | `--mv-bg-window`，左边框 1px `--mv-separator` | 沿用 `showOutline` |

**全局标题栏 `<header class="mv-app-header">` 整体删除**，里面的功能这样迁移：

| 原来的位置 | 新位置 |
|---|---|
| 品牌 logo + MarkVault 字样 | 图标栏顶部的 logo 图标（不显示文字，悬停提示「MarkVault」） |
| 收起侧边栏按钮 | 笔记列表标题旁边，以及标签页行最左侧（列表收起时显示） |
| 全局搜索框 `⌘K` | 笔记列表顶部搜索框的右侧 `⌘K` 徽标，点击后打开现有的 QuickSearchModal；快捷键不变 |
| 「新建笔记」主按钮 | 笔记列表标题右侧的 `+` 主色方形按钮（32×32，`bg-ink`，圆角 8px）；`Mod+N` 不变 |

窗口拖拽区：图标栏顶部 52px、笔记列表标题区、标签页行的空白处都加 `titlebar-drag`，所有可交互元素加 `titlebar-no-drag`。Windows 平台不需要给红绿灯留空，图标栏顶部改成 12px 内边距。

---

## 3. 图标栏 NavRail（新组件）

新建 `src/renderer/src/components/NavRail.tsx`。

### 3.1 结构（从上到下）

| # | 图标（lucide） | 提示文字 | 行为 | 激活条件 |
|---|---|---|---|---|
| — | 红绿灯留空（仅 macOS） | — | 拖拽区 | — |
| 1 | `NotebookPen`（品牌，`mv-brand-mark` 样式，32×32） | MarkVault | 无（或打开「关于」） | — |
| 2 | 仓库头像：首字母方块 32×32，`bg-ink` 白字 | 当前仓库：{name} | 点击弹出菜单：切换仓库 `onSwitchVault`、在 Finder 中打开 `onOpenVaultInOs` | — |
| 分隔线 | | | | |
| 3 | `LibraryBig` | 全部笔记 | `onSelectNav({type:'all'})` | `selection.type==='all'` |
| 4 | `FolderTree` | 文件目录 | `onSelectNav({type:'tree'})` | `tree` 或 `folder` |
| 5 | `Star` | 收藏夹 | `onSelectNav({type:'favorites'})` | `favorites` |
| 6 | `Tags` | 标签 | 弹出现有的「按标签筛选」菜单（复用 UnifiedSidebar 里的标签菜单内容），选中后 `onSelectNav({type:'tag',tagId})` | `tag` |
| 分隔线 | | | | |
| 7 | `CalendarDays` | 今日日记 (⌘⇧D) | `onOpenDailyNote` | — |
| 8 | `Bell` | 日程提醒 | `onOpenDailyHub`；右上角徽标显示 `dueReminderCount \|\| pendingReminderCount`，有到期项时用 danger 色 | — |
| 9 | `CheckSquare` | 笔记待办 | `onOpenTasks` | — |
| 10 | `Activity` | 写作统计 | `onOpenInsights` | — |
| 分隔线 | | | | |
| 11 | `LayoutGrid` | 工具箱 | 弹出菜单（见 3.2） | 菜单打开时 |
| — | `flex-1` 空白 | | | |
| 12 | `AlertTriangle`（只在 `stats.conflictCount>0` 时显示，danger 色 + 数字徽标） | 同步冲突 | `onSelectNav({type:'conflicts'})` | `conflicts` |
| 13 | `Trash2` | 废纸篓 | `onSelectNav({type:'trash'})` | `trash` |
| 14 | `CircleHelp` | 使用指南 | `onOpenHelp` | — |
| 15 | `Settings` | 偏好设置 | `onOpenSettings('general', false)` | — |
| 16 | 同步状态圆点 8px | 悬停显示同步状态文案 | 点击打开现有 SyncStatusPill 的弹层（立即同步 / 继续同步 / 同步日志） | — |

同步圆点颜色：已同步 → `success`；有未同步的改动 → `warning`；出错或暂停 → `danger`；同步中 → `accent` 并带脉冲动画。

### 3.2 「工具箱」弹出菜单（用现有的 `PortalMenu` / `MenuItem`）

```
新建与导入
  📑 笔记模板          → onOpenTemplates
  ⬆ 导入文件…          → onImportAny
  📂 导入文件夹…        → onImportFolder
  🗜 导入 ZIP…          → onImportZipFolder（存在时显示）
插件
  {pinnedPlugins 列表，图标用 renderSidebarPluginIcon} → onOpenPlugin(id)
  🧩 插件中心           → onOpenPluginCenter
其他
  🖼 桌面小工具         → onToggleWidget
```

菜单出现在图标右侧（`placement: right-start`，偏移 8px），宽 220px。

### 3.3 视觉规格

- 按钮 40×40，图标 18px，`strokeWidth={1.75}`，图标颜色 `text-secondary`
- 悬停：`bg-subtle-hover`，圆角 10px
- 激活：背景 `--mv-fill-accent-soft`，图标用 `accent` 色，左边缘贴一条 3×20px 的指示条（`bg-accent`，圆角 2px，位置 `left: -8px`）
- 按钮间距 4px，分组之间是 24px 宽、1px 高的 `--mv-separator` 分隔线，上下各留 8px
- 徽标：最小 16×16，字号 10px，位置 `top: 4px; right: 4px`，普通用 `bg-accent`，危险用 `bg-danger`
- 每个按钮都要有 `aria-label` 和 Tooltip（提示在右侧，带快捷键），沿用现有 `IconButton` 的 `label` / `shortcut` 属性

---

## 4. 笔记列表 NoteListPanel

把 `UnifiedSidebar.tsx` 里的「列表部分」拆到 `src/renderer/src/components/NoteListPanel.tsx`。**`UnifiedSidebar` 保留成外层容器，渲染 `<NavRail/> + <NoteListPanel/>`，对外的 props 接口不变**，这样 `App.tsx` 基本不用动。

> 注意：图标栏必须一直显示，所以 `App.tsx` 里 `sidebarOpen=false` 时只能收起 NoteListPanel，不能收起 NavRail。可以把 NavRail 提到 `mv-sidebar-shell` 外面单独渲染，也可以给 UnifiedSidebar 加一个 `listVisible` 属性，选改动更小的做法。

### 4.1 头部（高 52px，拖拽区）

```
全部笔记 · 10                         [⚲ 筛选/排序] [+]
```

- 标题：`activeListTitle`，用 `text-headline`（15px/600），后面接 `· {notes.length}`，数字用 `text-tertiary`
- `⚲` 是 IconButton（`SlidersHorizontal`），打开现有的「排序方式」菜单，并加一项「定位当前笔记」（原来的 `Crosshair` 功能）
- `+`：主色按钮，`onCreateNote(currentFolderId)`；右键弹出「新建笔记 / 从模板新建 / 新建文件夹」
- 在「文件目录」视图下，头部右侧另外显示「新建根文件夹」「全部折叠/展开」按钮（沿用现有功能）

### 4.2 搜索框（高 34px，左右各 12px 外边距）

- 左侧 `Search` 图标，占位文字「搜索笔记、标签…」
- 输入内容时绑定 `filterText` / `onFilterTextChange`（**过滤当前列表**，保持现有行为）
- 右侧是 `⌘K` 徽标按钮（`Kbd` 组件），点击打开全库搜索 QuickSearchModal（需要从 App 透传一个 `onOpenGlobalSearch` 回调）
- 样式：`bg-subtle`，圆角 8px，聚焦时 1px `accent` 描边 + 3px `accent-soft` 光晕

### 4.3 快速筛选标签（高 28px，可横向滚动）

`全部 · 已固定 · {常用标签 1} · {常用标签 2} · {常用标签 3}`

- 常用标签：取 `tags` 里关联笔记数最多的前 3 个（效果图里是「日记」「周报」）
- 纯前端过滤：在当前 `notes` 结果上再过滤，**不新增 IPC**；切换导航后重置成「全部」
- 激活样式：`bg-ink text-on-ink`，圆角 999px，内边距 `4px 10px`，字号 12px；未激活：`text-secondary`，悬停 `bg-subtle-hover`
- 在废纸篓、冲突、文件目录视图下隐藏这一行

### 4.4 列表分组

只有排序方式是 `updated_at` / `created_at` 时才分组（按标题排序时不分组）。

| 分组 | 规则 |
|---|---|
| 📌 已固定 | `note.isPinned`（不管时间，始终在最上面） |
| 今天 | 本地日期 = 今天 |
| 昨天 | 本地日期 = 昨天 |
| 近 7 天 | 2–7 天前 |
| 更早 | 其他 |

- 分组标题：`text-caption`（11px）、`font-semibold`、`text-tertiary`，内边距 `12px 16px 4px`，滚动时**吸顶**（`position: sticky; top: 0`，背景 `--mv-bg-list`）
- 空分组不显示
- 分组逻辑写成纯函数 `groupNotesByDate(notes, now)`，放在 `src/renderer/src/utils/noteGroups.ts`，并补单元测试

### 4.5 笔记卡片

```
┌──────────────────────────────────────┐
│ 2026-12-07 周一               1小时前 │  ← 标题 13px/600 text-primary，单行省略；时间 11px text-tertiary
│ 今日计划 整理上线 SQL 脚本…            │  ← 预览 12px text-secondary，单行省略
│ [📁 日常日记] [#日记]                  │  ← 胶囊 11px，bg-subtle，圆角 5px，高 18px；没有就不显示
└──────────────────────────────────────┘
```

- 卡片内边距 `8px 12px`，左右外边距 8px，圆角 10px，卡片间距 2px
- 悬停：`bg-subtle-hover`
- **选中**：背景 `--mv-bg-selected`，左侧有一条 3px 宽的 `accent` 竖条（卡片内部，上下各留 8px），标题颜色改成 `accent`
- 没有正文的笔记（比如「插件」「无标题笔记」）只显示标题一行，卡片高度自动收缩
- 已固定的笔记标题前加 12px 的 `Pin` 图标（`accent` 色）
- 右键菜单、拖拽移动到文件夹、键盘上下键选择等现有交互**全部保留**

---

## 5. 编辑区

### 5.1 行 1：标签页 NoteTabsBar（高 36px）

改的是现有的 `NoteTabsBar.tsx`：

- 左侧：列表收起时显示「展开列表」按钮，然后是 `‹ ›` 前进/后退
- 标签页：高 28px，最大宽度 200px，圆角 `8px 8px 0 0`。激活的标签页背景 `--mv-bg-window`，并和下面的头部行连成一片（底部不画分隔线）；未激活的透明，文字 `text-tertiary`
- 标签页前面是 `FileText` 14px 图标；关闭按钮 `×` 只在悬停或激活时显示
- 最后是 `+` 新建按钮
- 整行背景 `--mv-bg-chrome`，底部 1px `--mv-separator`；空白处是窗口拖拽区

### 5.2 行 2：编辑头部 EditorHeader（高 40px）

改的是现有的 `editor/EditorHeader.tsx`：

```
[写作 | 源码 | 阅读]                       [☰ 大纲] [AI ✨] [插件 ▾] │ [☆] [导出] [⋯]
```

- **左侧**：只放分段控件「写作 / 源码 / 阅读」（沿用 `viewMode`），高 28px，外框 `bg-subtle`，选中项是白底 + `shadow-card`
- **去掉**头部里的「Aa 格式插入」、插入表格、插入图片、插入代码块按钮，这些都挪到格式胶囊里（见 5.3）
- **右侧**按顺序：
  - `大纲`（图标 + 文字，开启时 `accent-soft` 背景、`accent` 文字）→ `onToggleOutline`
  - `AI ✨` → `onToggleAiPanel`（`Mod+J`）
  - `插件 ▾` → `PluginToolbarMenu`
  - 1px 竖分隔线
  - `☆` 收藏（已收藏时实心 + warning 色）
  - `导出` → 现有的导出与分享菜单
  - `⋯` → 现有的更多操作菜单（「展开/收起格式栏」开关挪到这里）
- 按钮高 28px，图标 16px，按钮间距 4px

### 5.3 悬浮格式胶囊 FormatBar

- 位置：在编辑滚动容器里 `position: sticky; top: 8px`，水平居中，`z-index` 高于正文
- 外观：`bg-elevated`，1px `--mv-separator`，圆角 12px，阴影 `--mv-shadow-floating-bar`，内边距 `4px 6px`，高 36px
- 按钮 28×28，图标 16px，圆角 6px；激活状态（比如光标处是 H1、加粗）用 `accent-soft` 背景 + `accent` 色
- 分组，组与组之间用 1px × 16px 的竖分隔线隔开：
  1. 撤销 · 重做
  2. H1 · H2 · H3
  3. 加粗 · 斜体 · 下划线 · 高亮 · 删除线 · 行内代码
  4. 引用 · 无序列表 · 有序列表 · 任务列表
  5. 表格（`onOpenTableModal`）· 图片（`onPickImage`）· 代码块 · `+` 插入更多（打开原来「插入更多内容块」菜单：提示卡片、公式、Mermaid、折叠块、分割线、链接、双链、日期时间、TOC）
- 滚动行为：往下滚 > 120px 时胶囊缩小到 90% 透明度；往上滚或鼠标移到编辑区顶部 48px 内时恢复。动画 160ms，曲线用 `--mv-ease-out`
- 「阅读」模式、废纸篓里的笔记不显示（保持 `showFormatBar && viewMode !== 'preview' && !note.isDeleted`）
- 编辑区宽度 < 640px 时，第 5 组折叠成一个 `⋯` 按钮

### 5.4 文档区

- 正文容器 `max-width: 720px; margin: 0 auto; padding: 32px 48px 120px`
- **标题**：`text-doc-title` 调整为 32px/40px/700，`letter-spacing: -0.02em`，正文里只出现这一次
- **元信息行**（标题下方 12px）：`📁 日常日记 ▾` · `1 小时前编辑` · `#日记 ×` · `+ 标签`，统一 12px，`text-tertiary`，标签是胶囊样式
- 元信息行下面一条 1px `--mv-separator` 分隔线，下方留 24px 再开始正文
- **去掉重复标题**：修改 `src/renderer/src/data/templates.ts` 里 `id: 'daily'` 的模板（以及创建今日日记的代码），让正文**不要**以和标题一样的 `# {{date}}` 开头，直接从「## 今日计划」开始
  - **不要**去改用户已有笔记的内容；不用写数据迁移
- 正文排版：段落 15px/1.75；H2 20px/600，上边距 28px；任务列表复选框 16px、圆角 4px，勾选后是 `accent` 色

### 5.5 大纲面板 OutlinePanel（右侧）

- 宽 220px，内边距 `20px 16px`
- 标题「大纲」13px/600
- 条目 13px，`text-secondary`，行高 28px，H3 缩进 12px；**当前章节**左侧有 2px `accent` 竖线 + `accent` 文字
- 底部放一张信息卡：`字数 19 · 约 1 分钟阅读`，`bg-subtle`，圆角 8px，内边距 `8px 10px`，12px
- 反向链接（如果现在有）放在大纲下面，标题叫「反向链接」
- 窗口宽度 < 1100px 时，打开大纲改成覆盖式抽屉（盖在正文上方，带阴影），不挤压正文

### 5.6 状态栏 EditorFooter（高 28px）

- 左：`19 字 · 约 1 分钟阅读`
- 右：`⏰ 设提醒` · `⤢ 专注` · 保存状态（`✓ 已保存` / `保存中…` / `⚠ 保存失败，重试`）
- 11px，`text-tertiary`，顶部 1px `--mv-separator`，背景和编辑区一样

---

## 6. 设计 Token（`styles/tokens.css`）

沿用现有 token，**新增**下面几个（浅色和深色主题都要加）：

```css
/* 浅色 */
--mv-rail-width: 56px;
--mv-rail-item-size: 40px;
--mv-rail-indicator: var(--mv-fill-accent);
--mv-list-width-default: 300px;
--mv-doc-max-width: 720px;
--mv-format-bar-radius: 12px;
--mv-tab-height: 36px;
--mv-editor-header-height: 40px;
--mv-statusbar-height: 28px;
```

深色主题：图标栏背景用比列表深一档的颜色；激活态用 `rgba(140,136,230,0.16)` 背景，图标颜色 `#B9B6FF`。不要硬编码颜色，统一走 `var(--mv-*)`，并在 `tailwind.config.js` 里注册需要的别名。

参考色板（来自现有 token）：主色 `#474493`，按钮墨色 `#3F3D83`，窗口 `#FDFCF9`，侧栏 `#F2EFE8`，列表 `#F7F5F0`。

---

## 7. 响应式与快捷键

| 窗口宽度 | 行为 |
|---|---|
| ≥ 1280px | 全部显示（图标栏 + 列表 + 编辑区 + 大纲） |
| 1100–1279px | 大纲改成覆盖式抽屉 |
| 860–1099px | 列表默认宽度变成 260px |
| < 860px | 列表自动收起，可以用 `Mod+\` 临时以覆盖方式弹出，选中笔记后自动收回 |

快捷键全部保持不变：`Mod+K` 全局搜索、`Mod+N` 新建、`Mod+\` 收起/展开列表、`Mod+J` AI、`Mod+Shift+D` 今日日记等。图标栏额外支持 `Mod+1…4` 切换「全部 / 目录 / 收藏 / 标签」（可选，不能和现有快捷键冲突）。

---

## 8. 动效

- 列表收起/展开：宽度 + 透明度过渡，220ms，`--mv-ease-apple`（沿用 `mv-sidebar-shell`）
- 图标栏激活指示条：切换时 `transform: translateY` 平滑移动，180ms
- 卡片悬停、选中：背景色过渡 120ms
- 遵守 `prefers-reduced-motion`：开启时关闭所有位移动画

---

## 9. 实施步骤（建议每步单独提交）

1. **Token 与骨架**：新增 token；新建 `NavRail.tsx`；`UnifiedSidebar` 拆成 `NavRail + NoteListPanel`；删除全局 header 并迁移搜索和新建入口。→ 检查：所有导航入口都能点、徽标正确、`Mod+\` 只收起列表。
2. **笔记列表**：搜索框、筛选标签、`groupNotesByDate` 分组（含单元测试）、新卡片样式。→ 检查：右键菜单、拖拽、键盘导航、废纸篓和冲突视图都正常。
3. **编辑头部与格式胶囊**：精简 EditorHeader；格式栏改成悬浮胶囊，插入按钮挪进去。→ 检查：三种视图模式、表格/图片/代码块插入、插件菜单、导出菜单都正常。
4. **文档区与大纲**：标题、元信息行样式；日记模板去掉重复 H1；大纲面板和字数卡片；状态栏。
5. **深色模式与响应式**：两套主题对比检查；按第 7 节的断点测试；`prefers-reduced-motion`。
6. **回归测试**：`npm run typecheck && npm test` 全部通过；`npm run dev` 手动走一遍第 10 节的清单。

---

## 10. 验收清单

- [ ] 界面和 `ui-redesign-v2-mockup.jpg` 整体一致：图标栏 56px、列表分组、两行编辑头部、悬浮格式胶囊、居中正文、右侧大纲
- [ ] 原侧边栏的每个入口（全部笔记、文件目录、收藏夹、标签、废纸篓、同步冲突、今日日记、日程提醒、笔记待办、写作统计、笔记模板、导入、插件中心、置顶插件、桌面小工具、偏好设置、使用指南、切换仓库、同步）在新界面里都能找到并且能用
- [ ] 新建的今日日记，正文里没有重复的日期 H1
- [ ] 文件目录视图下，文件夹树的新建、重命名、删除、拖拽导入都正常
- [ ] macOS 红绿灯不和任何元素重叠；窗口拖拽区正常；Windows 下布局正常
- [ ] 浅色和深色主题都没有硬编码颜色、没有对比度问题
- [ ] 输入时侧边栏不会重新渲染（保持现在 `React.memo` + 稳定回调的优化）
- [ ] `npm run typecheck`、`npm test` 通过，没有新增 console 报错

---

## 11. 不要做的事

- 不要改 main 进程、preload、数据库结构和同步逻辑
- 不要删除任何功能，只能「挪位置 / 收进菜单」
- 不要引入新的 UI 库，继续用现有的 `ui/`（IconButton、PortalMenu、MenuItem、Kbd、DropdownSelect、Sheet）和 lucide-react
- 不要批量改写用户已有笔记的内容
