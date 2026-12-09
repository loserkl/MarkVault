# MarkVault 界面与功能完善方案 v3（给实现者用）

> **给执行 AI 的说明（先读完这一节）**
>
> - 本方案在 **v2 已经落地** 的基础上继续做（图标栏 NavRail、NoteListPanel 分组列表、悬浮格式胶囊、居中文档区）。v2 文档：`docs/design/ui-redesign-v2.md`。
> - 效果图在 `docs/design/v3/`：`main.jpg`（主界面 + 检查器 + 双链预览）、`home.jpg`（首页「今天」）、`palette.jpg`（命令面板）、`settings.jpg`（设置·外观）。**效果图看整体感觉，具体尺寸、颜色、行为以本文为准。**
>   - 效果图里的「NEW」「ACTIVE」角标只是标注，**不要实现**。
>   - `home.jpg` 左侧展示的是「图标栏显示文字标签」的模式（见 K 节外观设置），默认仍然是 56px 纯图标栏。
>   - 效果图里少数中文有 AI 生成的笔画错误，一律以本文的文案为准。
> - 技术栈：Electron + React 18 + TS + Tailwind + Tiptap 3 + CodeMirror 6 + lucide-react。UI 组件优先复用 `src/renderer/src/ui/`（IconButton、PortalMenu、MenuItem、Kbd、DropdownSelect、Sheet、EmptyState、Button、useConfirm）。
> - **本方案的绝大部分功能，现有 IPC 已经能支撑**（见第 4 节对照表）。**不改数据库结构，不改同步逻辑**。主进程只允许第 4.2 节列出的那一处小改动。
> - 每完成一个阶段（第 7 节）都要：`npm run typecheck && npm test` 通过 → 单独提交 → 对照第 8 节对应的验收项自查。
> - 新的纯函数一律放到 `src/renderer/src/utils/`，并在 `tests/` 里补单元测试（参考现有的 `tests/note-groups.test.ts`）。

---

## 0. v3 功能地图

| # | 模块 | 类型 | 主要文件 | 后端支持 |
|---|---|---|---|---|
| A | 设计系统升级（强调色、密度、通用组件） | 增强 | `styles/tokens.css`、`ui/*` | 无需 |
| B | **首页「今天」** | 新功能 | 新建 `components/home/HomeDashboard.tsx` | 已有 IPC |
| C | **命令面板 v2**（语法筛选 + 预览） | 增强 | `QuickSearchModal.tsx` | 已有 IPC |
| D | **右侧检查器**（大纲 / 链接 / 信息 / AI） | 重构 + 新功能 | 新建 `editor/InspectorPanel.tsx` | 已有 IPC |
| E | **笔记列表增强**（密度、悬停操作、多选批量、标签颜色） | 增强 | `NoteListPanel.tsx` | 已有 IPC |
| F | **标签管理**（颜色、重命名、删除、统计） | 新功能 | 新建 `components/TagManagerSheet.tsx` | 已有（`renameTag` 支持传 color） |
| G | 编辑器增强（斜杠菜单 v2、块手柄、写作目标、双链卡片统一） | 增强 | `editor/*` | 无需 |
| H | 标签页增强（拖拽排序、固定、中键关闭、溢出菜单） | 增强 | `NoteTabsBar.tsx` | 无需 |
| I | **专注模式**（沉浸布局 + 番茄钟） | 增强 | `App.tsx`、`EditorFooter.tsx` | 已有 focus timer IPC |
| J | 状态栏 + **同步中心弹层** | 增强 | `EditorFooter.tsx`、`SyncStatusPill.tsx` | 已有 IPC |
| K | **设置 v2**（外观 / 编辑器 / 快捷键） | 重构 | `SettingsModal.tsx` | 无需（存在 localStorage） |
| L | 快捷键速查面板 | 新功能 | 新建 `components/ShortcutSheet.tsx` | 无需 |
| M | 空状态、加载、错误、Toast 统一规范 | 规范 | 全局 | 无需 |
| N | 深色模式与可访问性收尾 | 规范 | 全局 | 无需 |

**明确不做（留到 v4）**：知识图谱、双栏分屏编辑、多窗口、云端协作、数据库表结构变更。

---

## A. 设计系统升级

### A.1 强调色（6 套）

在 `tokens.css` 里用 `[data-accent="xxx"]` 覆盖强调色相关的变量。`<html>` 上的 `data-accent` 由设置页控制，存在 `localStorage['mv:accent']`，默认 `indigo`。

| key | 名称 | `--mv-fill-accent` | `--mv-fill-accent-hover` | `--mv-btn-ink` | 深色模式 accent |
|---|---|---|---|---|---|
| indigo | 靛蓝（默认） | `#474493` | `#353276` | `#3F3D83` | `#8C88E6` |
| ocean | 海蓝 | `#2563A8` | `#1D4F87` | `#22578F` | `#6FA8E8` |
| forest | 森绿 | `#2F7A55` | `#246244` | `#2A6B4B` | `#6CC79A` |
| amber | 琥珀 | `#B06A12` | `#8E550E` | `#9A5D10` | `#E8A955` |
| rose | 玫瑰 | `#B23A62` | `#922F50` | `#9E3457` | `#E9839F` |
| graphite | 石墨 | `#3F4350` | `#2E313B` | `#363944` | `#A9AEBD` |

下面这些派生变量也要一起覆盖：`--mv-fill-accent-soft`（主色 9.5% 透明度）、`--mv-bg-selected`（10%）、`--mv-bg-active-nav`（等于 btn-ink）、`--mv-cm-selection`（20%）、`--mv-cm-active-line`（5%）。**代码里不允许再出现硬编码的 `#474493`**，全部改用 `var(--mv-fill-accent)` 或 Tailwind 的 `accent`。

### A.2 界面密度（3 档）

`<html data-density="comfortable|standard|compact">`，存在 `localStorage['mv:density']`，默认 `standard`。

| 变量 | comfortable | standard | compact |
|---|---|---|---|
| `--mv-row-h`（列表行、菜单项高度） | 34px | 30px | 26px |
| `--mv-card-py`（笔记卡片上下内边距） | 10px | 8px | 5px |
| `--mv-rail-item-size` | 42px | 40px | 36px |
| `--mv-ui-font`（界面正文字号） | 14px | 13px | 12.5px |

### A.3 编辑器排版变量

| 设置项 | localStorage key | 取值 | 作用的变量 |
|---|---|---|---|
| 正文宽度 | `mv:docWidth` | `narrow` 640 / `standard` 720 / `wide` 880 / `full` 100%（左右各留 48px） | `--mv-doc-max-width` |
| 正文字号 | `mv:fontSize`（已存在，沿用） | 13–20px | 沿用 |
| 正文字体 | `mv:fontStyle`（已存在，沿用） | 系统 / 衬线 / 等宽 | 沿用 |
| 行高 | `mv:lineHeight` | 1.6 / 1.75 / 1.9 | `--mv-doc-line-height` |
| 段落间距 | `mv:paraSpacing` | 紧凑 0.5em / 标准 0.9em / 宽松 1.3em | `--mv-doc-para-gap` |

### A.4 通用组件（新建或统一，放在 `ui/`）

| 组件 | 规格 |
|---|---|
| `Card` | `bg-elevated`，1px `--mv-separator`，圆角 14px，阴影 `shadow-card`；可选 `header`（标题 13px/600 + 右侧操作区）；内边距 16px |
| `Segmented` | 外框 `bg-subtle`、圆角 8px、内边距 2px；选中项白底（深色模式 `bg-elevated`）+ `shadow-card`；高度 sm=24 / md=28；支持键盘左右切换；**统一替换**现在各处手写的分段控件 |
| `TagPill` | 高 18px，圆角 5px，字号 11px；左侧 6px 圆点用 `tag.color`；背景是 `color-mix(in srgb, var(--tag-color) 12%, transparent)`；可选关闭 × |
| `Tooltip` | 延迟 400ms，`bg-hud text-hud-text`，圆角 6px，字号 12px，可带 `Kbd`；统一所有 `title=` 原生提示（至少覆盖图标栏、头部、格式胶囊、状态栏） |
| `Skeleton` | `bg-subtle` + 1.2s 闪光动画；`prefers-reduced-motion` 时不闪 |
| `EmptyState`（已有，统一用法） | 48px 线性图标（`text-tertiary`）+ 标题 15px/600 + 说明 13px + 最多 2 个按钮 |
| `Toast`（统一现有 toast） | 右下角堆叠，最多 3 条；类型 success/info/warning/error；可带「撤销」按钮；默认 4s，带撤销的 6s；鼠标悬停时暂停计时 |
| `Popover` | 基于 PortalMenu 的定位能力，`bg-popover`、圆角 12px、`shadow-popover`；Esc 和点击外部关闭；焦点放进弹层，关闭后还给触发元素 |

### A.5 标签色板（8 色）

`slate #64748B`、`red #E5484D`、`orange #F76B15`、`amber #FFB224`、`green #30A46C`、`teal #12A594`、`blue #3E63DD`、`purple #8E4EC6`。

新标签默认按 `hash(name) % 8` 分配一个颜色（只用于显示）；用户手动设置后通过 `renameTag(id, name, color)` 持久化。`tag.color` 为空或不在色板里时，也按 hash 显示。写成纯函数 `utils/tagColor.ts` 里的 `resolveTagColor(tag)`，并补测试。

---

## B. 首页「今天」

效果图：`docs/design/v3/home.jpg`

### B.1 入口与路由

- 图标栏最上面（仓库头像下方）新增「首页」按钮，图标 `House`，快捷键 `Mod+0`。
- 新增一个 App 级状态 `mainView: 'editor' | 'home'`，存在 `localStorage['mv:mainView']`。
  - 点「首页」→ `home`；在任何地方打开笔记 → 自动切回 `editor`。
  - **没有打开任何笔记时**（原来显示「选择一篇笔记」的地方）一律显示首页。
- 首页模式下笔记列表照常显示（可以收起）；首页内容区最大宽度 1040px，居中，上下内边距 40px，左右 48px。

### B.2 布局

```
早上好，Tang                                    [+ 新建笔记] [打开今日日记]
2026年12月7日 周一 · 已连续写作 12 天 🔥

┌──── 今日日记 ────────────────┐ ┌──── 提醒 · 2 ──────────────────┐
│ [记一条闪念…   ↵ 追加到日记]  │ │ ○ 18:00 日终复盘  [已到期] [稍后▾]│
│ 09:12 想到一个点子…           │ │ ○ 明天 10:00 周会准备    [稍后▾]│
│ 10:40 …                      │ │ + 新建提醒                      │
└──────────────────────────────┘ └────────────────────────────────┘
┌──── 待办 · 5 ────────────────┐ ┌──── 写作统计 ──────────────────┐
│ ☐ 整理上线 SQL 脚本  ·SQL笔记 │ │ ▦▦▦ 热力图（近 16 周）          │
│ ☐ 回复周报评论      ·周报     │ │ 本周 3,420 字 · 12 篇 · 最长 21 天│
└──────────────────────────────┘ └────────────────────────────────┘
最近编辑                                                    查看全部 →
[卡片][卡片][卡片][卡片]
已固定   [上线需要准备的SQL] [快速开始] …
```

- 两栏卡片：`grid-template-columns: 1fr 1fr; gap: 16px`；内容区宽度 < 760px 时变成单栏。
- 问候语：5–11 点「早上好」、11–13 点「中午好」、13–18 点「下午好」、18–24 点「晚上好」、0–5 点「夜深了」。称呼取 `localStorage['mv:nickname']`（设置 → 通用里可以填），没填时只显示问候语。字号 28px/700。
- 副标题：日期 + `currentStreak`（来自 `getVaultInsights()`）。streak = 0 时显示「今天开始写点什么吧」。

### B.3 各卡片的数据与交互

| 卡片 | 数据来源 | 交互 | 空状态 |
|---|---|---|---|
| 今日日记 | `getDailySummary()` → `memos`、`noteId` | 输入框回车 → `appendDailyMemo(text)` → 刷新列表 + toast「已追加到今日日记」；标题点击 → `openOrCreateDailyNote()`；最多显示 5 条，倒序 | 「今天还没有闪念，写下第一条吧」 |
| 提醒 | `listReminders()`，筛选未完成的，按 `remindAt` 升序，取前 5 条 | 圆圈 → `toggleReminderDone`（带撤销 toast）；「稍后」下拉：10 分钟 / 1 小时 / 今晚 20:00 / 明天 9:00 → `snoozeReminder`；行点击 → 打开现有的 `ReminderEditorSheet`；「+ 新建提醒」也打开它；已到期的显示红色「已到期」胶囊 | 「没有待处理的提醒 ✓」 |
| 待办 | `listNoteTasks()`，筛选 `!checked`，按 `updatedAt` 倒序，取前 6 条 | 勾选 → `toggleNoteTaskLine(noteId, lineIndex)`（乐观更新，失败回滚并提示）；右侧灰色笔记名点击 → 打开该笔记；标题旁「全部」→ 打开现有的待办汇总 | 「所有待办都完成了 🎉」 |
| 写作统计 | `getVaultInsights()` → `heatmap`、`wordsThisWeek`、`notesThisWeek`、`longestStreak` | 热力图格子悬停 Tooltip「12月3日 · 820 字」；点击卡片 → 打开现有的 `VaultInsightsModal` | 没有数据时热力图全灰 |
| 最近编辑 | `listNotes({ sortBy: 'updated_at', sortDir: 'desc' })` 取前 8 条 | 4 列网格（窄屏 2 列）；卡片显示标题、2 行摘要、TagPill、相对时间；点击打开；「查看全部」→ 切到全部笔记 | 隐藏整个区块 |
| 已固定 | `listNotes` 结果里 `isPinned` 的 | 胶囊列表，点击打开 | 隐藏整个区块 |

- 首页数据 **每次进入首页时刷新**，另外订阅 `onRemindersChanged`、`onVaultReloaded`，并在笔记保存后节流（2s）刷新。
- 首次加载时每张卡片显示 Skeleton（3 行），不要出现整页空白闪烁。
- 热力图写成纯组件 `components/home/Heatmap.tsx`：16 周 × 7 天，格子 11px、间距 3px，按字数分 5 档颜色（`accent` 透明度依次 0.08 / 0.25 / 0.45 / 0.7 / 1）；分档函数 `utils/heatmapLevel.ts`，补测试。

---

## C. 命令面板 v2（`QuickSearchModal.tsx` 增强）

效果图：`docs/design/v3/palette.jpg`

### C.1 布局

- 宽 760px（窗口宽 < 900px 时取 `90vw`），高 480px，圆角 14px，`shadow-modal`，遮罩用 `--mv-bg-overlay`。
- 结构：输入框（52px）→ 筛选标签行（32px）→ 主体（左边结果列表占 55%，右边预览占 45%，中间 1px 分隔线）→ 底部按键提示栏（32px）。
- 窗口宽 < 900px 时**隐藏预览栏**，结果列表占满宽度。

### C.2 查询语法

写成纯函数 `utils/paletteQuery.ts` 里的 `parsePaletteQuery(raw)`，并补测试：

| 语法 | 含义 | 例子 |
|---|---|---|
| `>` 开头 | 只搜命令 | `> 导出` |
| `#标签名` | 必须带这个标签（可以写多个，AND 关系） | `上线 #SQL` |
| `/文件夹名` | 文件夹名称包含该文本（含子文件夹） | `/日常 周报` |
| `is:pinned` / `is:fav` / `is:task` | 已固定 / 已收藏 / 含未完成待办 | `is:pinned` |
| 其余文字 | 全文关键词 | |

返回值：`{ text: string; tags: string[]; folder: string | null; flags: Set<'pinned'|'fav'|'task'>; commandOnly: boolean }`。

识别出来的语法片段在输入框里渲染成内嵌的 TagPill（实现方式：输入框后面叠一层高亮层，或者在输入框左侧显示 chips；按 Backspace 删除最后一个 chip）。

### C.3 搜索逻辑

1. `text` 不为空 → `searchNotes(text)`（FTS），结果再在前端按 tags / folder / flags 过滤。
2. `text` 为空但有筛选条件 → 在已加载的 `notes` 上过滤；如果当前列表不是「全部」视图，就调用 `listNotes({})` 拿全量数据。
3. 输入框完全为空 → 显示「最近打开」（最近 8 条，存在 `localStorage['mv:recentNotes']`，打开笔记时记录）+「常用命令」（最近使用的 5 个命令，存在 `localStorage['mv:recentCommands']`）。
4. 筛选标签行「全部 · 笔记 · 命令 · 标签 · 文件夹」：选「标签」时列出匹配的标签（点击 → 跳到该标签视图）；选「文件夹」时列出匹配的文件夹（点击 → 跳到文件夹）。
5. 输入停止 120ms 后再搜；后到的旧请求结果要丢弃（用序号判断）。

### C.4 结果行

- 笔记行：`FileText` 图标 + 标题（命中的文字用 `<mark>` 高亮：背景 `accent-soft`、文字 `accent`）+ 第二行 `snippet`（12px，`text-tertiary`，命中文字同样高亮）+ 右侧显示文件夹路径和相对时间。
- 命令行：图标 + 名称 + 右侧 `Kbd` 快捷键。
- 分组标题（笔记 / 命令 / 标签 / 文件夹）用 11px/600 `text-tertiary`。
- 没有任何匹配时：显示「新建笔记『{text}』 ↵」这一行，回车 → 用该标题新建笔记。

### C.5 预览栏

- 选中笔记行后等 150ms，调用 `getNote(id)`，用现有的 `utils/markdown.ts` 渲染前 3000 个字符（必须经过 sanitize），套用 `prose` 样式，字号缩小到 13px。
- 顶部显示标题 16px/700 + 元信息（文件夹 · 相对时间 · TagPill）。
- 正文里第一个命中的关键词自动滚动到可见区域。
- 选中命令行时，预览栏显示命令的说明文字和快捷键。

### C.6 键盘

`↑↓` 选择 · `↵` 打开 · `⌘↵` 在新标签页打开 · `⇥` 焦点在列表和预览之间切换（预览可以滚动）· `Esc` 有输入时先清空，没输入时关闭 · `⌘⌫` 清空输入。底部提示栏把这些全部列出来。

---

## D. 右侧检查器 InspectorPanel

效果图：`docs/design/v3/main.jpg`（右侧面板）

### D.1 整合

把现在右侧分开的 **OutlinePanel（大纲 + 反向链接）** 和 **AiAssistantPanel** 合并成一个带标签页的检查器：

```
[ 大纲 | 链接 | 信息 | AI ]      ← Segmented sm，吸顶
────────────────────────
  当前标签页的内容（可滚动）
```

- 宽度 260px，可以拖动调整到 220–420px（AI 标签页下默认 360px），宽度存在 `localStorage['mv:inspectorWidth']`；当前标签页存在 `mv:inspectorTab`；开关状态沿用 `mv:showOutline` 并重命名为 `mv:showInspector`（读取时兼容旧 key）。
- 开关方式：头部的「检查器」按钮（图标 `PanelRight`）、`Mod+Alt+I`；`Mod+J` 打开检查器并切到 AI 标签；头部原来的「大纲」按钮去掉，改成检查器按钮。
- 窗口宽 < 1100px 时以覆盖式抽屉打开（沿用 v2 规则）。

### D.2 大纲标签页

沿用现有 OutlinePanel 的大纲部分，并增加：
- H2/H3 左侧有折叠三角，可以折叠子级；
- 当前章节高亮（左侧 2px 竖线，`accent`）；
- 顶部右侧有「全部折叠 / 展开」按钮；
- 没有标题时显示空状态「添加 ## 标题后，这里会生成大纲」。

### D.3 链接标签页（新）

- **反向链接**（沿用 `backlinks` 数据）：卡片列表，显示笔记标题 + 引用处上下文（摘要 1 行）+ 相对时间，点击打开。
- **出链**（新）：用 `utils/wikiLinks.ts` 里的 `extractWikiLinks(contentMd)` 解析 `[[标题]]` 和 `[[标题|别名]]`，去重，并跳过代码块里的内容（需要补测试）。每一项用 `previewNoteByTitle` 判断目标是否存在（复用 richExtensions 里已有的 15s 缓存，把缓存函数提到 `utils/wikiPreviewCache.ts` 里共用）：
  - 存在 → 显示标题，点击打开；
  - 不存在 → 灰色斜体并显示「未创建」，点击 → `openOrCreateNoteByTitle` 新建。
- 两个分组的标题都带数量；都为空时显示空状态「输入 [[ 可以链接到其他笔记」。

### D.4 信息标签页（新）

属性列表：左边标签 12px `text-tertiary`，固定宽 72px；右边值 13px `text-primary`；行高 32px。

| 属性 | 来源 | 可编辑 |
|---|---|---|
| 创建时间 | `note.createdAt`（`YYYY-MM-DD HH:mm`） | 否 |
| 修改时间 | `note.updatedAt`（相对时间，悬停显示完整时间） | 否 |
| 设备 | `note.updatedBy` | 否 |
| 字数 / 阅读时间 | 和状态栏用同一个计算函数 | 否 |
| 版本 | `note.revision` + 「历史版本」链接 → 打开现有的 `VersionHistoryModal` | — |
| 文件夹 | `DropdownSelect` → 复用 `onChangeFolder` | 是 |
| 标签 | TagPill 列表 + 「+ 添加」（复用 `onAddTag` / `onRemoveTag`，自动补全已有标签） | 是 |
| 提醒 | `listReminders()` 中 `noteId === note.id` 的项：显示时间和标题，可以勾选完成；「+ 为此笔记设提醒」→ 复用 `onOpenNoteReminder` | 是 |
| 写作目标 | 见 G.3 | 是 |
| 固定 / 收藏 | 两个开关，复用 `onTogglePin` / `onToggleFavorite` | 是 |

底部放危险操作区：「创建副本」「存为模板」「移到废纸篓」（用文字按钮，「移到废纸篓」用 danger 色，要二次确认）。

### D.5 AI 标签页

直接嵌入现有的 `AiAssistantPanel`（**不要重写它的逻辑**）。只做容器调整：去掉它自己的外层标题栏和关闭按钮，交给检查器统一管理；快捷操作（提炼摘要、润色文采、提取待办等）改成 2 列按钮网格放在顶部。

---

## E. 笔记列表增强（`NoteListPanel.tsx`）

效果图：`docs/design/v3/main.jpg`（中间列）

### E.1 显示模式（3 种）

存在 `localStorage['mv:listMode']`，可以在筛选 ⚲ 菜单里切换，也可以在设置 → 外观里切换。

| 模式 | 内容 | 行高（standard 密度） |
|---|---|---|
| 卡片（默认） | 标题 + 摘要 1 行 + 文件夹 / TagPill | 自适应，约 64px |
| 紧凑 | 标题 + 右侧时间，下方只显示标签色点（6px 圆点，最多 3 个） | 44px |
| 仅标题 | 单行标题 + 右侧时间 | 30px |

### E.2 悬停快捷操作

卡片悬停时，右上角的时间文字淡出，换成 3 个 24×24 的图标按钮：`Pin`（固定 / 取消固定）、`Star`（收藏）、`MoreHorizontal`（打开现有右键菜单）。按钮要 `stopPropagation`，不能触发打开笔记。已固定、已收藏的状态图标在不悬停时也显示（12px，`accent` / `warning` 色）。

### E.3 多选与批量操作（新）

- `Mod+点击` 切换选中，`Shift+点击` 连续选中，`Mod+A`（焦点在列表时）全选当前列表；`Esc` 取消多选。
- 选中 ≥ 2 条时：列表底部浮起批量操作栏（高 44px，`bg-elevated`，圆角 12px，`shadow-popover`，左右各留 8px 外边距）：
  ```
  已选 3 篇   [📁 移动到…] [# 加标签…] [📌 固定] [☆ 收藏] [🗑 删除]   [×]
  ```
  - 移动 → 文件夹选择菜单 → 逐条调用 `onMoveNoteToFolder`；
  - 加标签 → 标签选择 / 新建弹层 → 逐条调用 `createAndAttachTag`；
  - 固定、收藏：选中的笔记里只要有一条未固定（或未收藏），就全部设为固定（或收藏），否则全部取消；
  - 删除 → 确认框「将 3 篇笔记移到废纸篓？」→ 逐条删除 → 一个 toast 带「撤销」（撤销 = 逐条 `restoreNote`）。
  - 批量操作按顺序执行，执行期间按钮显示 loading；最后统一调用一次 `refreshVaultLists()`；部分失败时 toast 提示「成功 2 篇，失败 1 篇」。
- 多选状态下，编辑区继续显示最后一次单选的笔记，不跟着切换。
- 拖拽多选的笔记到文件夹（文件目录视图），会一起移动。
- 多选的状态管理写成纯函数 `utils/multiSelect.ts`（toggle / range / all），并补测试。

### E.4 其他

- 卡片上的标签一律换成 `TagPill`（带颜色）。
- 首次加载、切换视图时，列表显示 6 条 Skeleton 卡片。
- 空状态（按当前视图区分）：

  | 视图 | 空状态文案 |
  |---|---|
  | 全部 | 「还没有笔记」+ 按钮「新建笔记」「从模板创建」 |
  | 收藏 | 「收藏的笔记会出现在这里」 |
  | 标签 | 「没有带 #xxx 标签的笔记」 |
  | 搜索无结果 | 「没有找到『xxx』」+ 按钮「在全库搜索 ⌘K」 |
  | 废纸篓 | 「废纸篓是空的」 |
- 废纸篓视图：每张卡片显示「x 天前删除」，悬停时显示「恢复」「彻底删除」按钮；头部有「清空废纸篓」（沿用现有功能）。
- 键盘（焦点在列表时）：`↑↓` 移动、`↵` 打开并聚焦编辑器、`Space` 打开但焦点留在列表、`⌫` 移到废纸篓（带撤销）、`P` 固定、`S` 收藏。

---

## F. 标签管理（新）

- 入口：图标栏「标签」弹出菜单的底部加一项「管理标签…」；命令面板里加命令「管理标签」。
- 用 `Sheet` 组件（右侧滑出，宽 420px）：
  ```
  标签管理                                     [×]
  [🔍 搜索标签]                    排序：使用次数 ▾
  ● 日记          12 篇    [颜色▾] [✎] [🗑]
  ● 周报           4 篇    …
  ── 未使用的标签（2） ──                [全部删除]
  ```
- 颜色：点击色点 → 弹出 8 色色板（A.5）→ `renameTag(id, name, color)`。
- 重命名：原地变成输入框，回车保存，Esc 取消；如果和已有标签重名，提示「已存在同名标签」。
- 删除：确认框「删除标签不会删除笔记，确定吗？」→ `deleteTag`。
- 点击行（不点按钮的地方）→ 关闭 Sheet，切到该标签的视图。
- 改完后全局刷新 `tags`，列表、编辑区、检查器里的颜色要立即更新。

---

## G. 编辑器增强

### G.1 斜杠菜单 v2（`SlashMenu.tsx` + `slashCommands.ts`）

- 菜单尺寸 320 × 最高 380px，圆角 12px，`shadow-popover`。
- 分组显示（组标题 11px/600 `text-tertiary`）：
  - **最近使用**：最多 3 个，存在 `localStorage['mv:recentSlash']`；
  - **基础**：正文、H1、H2、H3、引用、分割线；
  - **列表**：无序列表、有序列表、待办清单；
  - **媒体**：图片、表格、代码块；
  - **高级**：提示卡片、数学公式、Mermaid、折叠详情块、双链笔记、当前日期时间、目录 TOC；
  - **AI**：续写、总结上文、提取待办（调用现有 AI 能力，打开检查器的 AI 标签页并自动执行）。
- 每一项：32×32 图标方块（`bg-subtle`，圆角 8px）+ 名称 13px/500 + 一行说明 11px `text-tertiary` + 右侧 Markdown 快捷写法提示（比如 `##`、`- [ ]`、```` ``` ````）。
- 输入时支持拼音首字母和英文别名匹配（例如 `bg` → 表格，`table` → 表格，`dm` → 代码块）：给每个命令加 `keywords: string[]` 字段，匹配函数写在 `slashCommands.ts` 里，并补测试。
- 没有匹配结果时显示「没有匹配的命令」，此时按 Esc 关闭菜单，按回车按普通文本插入。

### G.2 块手柄（Tiptap）

- 鼠标悬停在正文的块级节点（段落、标题、列表项、引用、代码块、表格、图片）上时，块左侧 -28px 处出现 `⋮⋮` 手柄（16×20，`text-tertiary`，悬停时 `bg-subtle-hover`）和 `+` 按钮。
  - `+` → 在下一行插入空段落，并打开斜杠菜单；
  - 拖动 `⋮⋮` → 拖拽调整块的位置（优先用官方的 `@tiptap/extension-drag-handle-react`，版本要和现有 Tiptap 3.x 一致；如果和现有的 `blockKeymap` / `activeBlockFocus` 冲突，就退回到「点击手柄弹出菜单」）；
  - 点击 `⋮⋮` → 块菜单：转换为（正文 / H1–H3 / 引用 / 列表 / 待办）、复制块、复制块链接（预留，可以先不做）、上移、下移、删除。
- 源码模式、阅读模式不显示手柄；正在输入时（最近 800ms 内有按键）隐藏，避免干扰。
- 快捷键：`Mod+Shift+↑/↓` 上移 / 下移当前块（如果 `blockKeymap` 里已经有，就保持一致）。

### G.3 写作目标

- 在检查器的信息标签页里设置：输入框「目标字数」，留空表示没有目标；存在 `localStorage['mv:goal:<noteId>']`。这个设置只保存在本机、不同步，要在 UI 上用一行小字说明。
- 设置了目标后：
  - 信息标签页显示进度条（高 4px，圆角，`accent`）+「186 / 500 字 · 37%」；
  - 状态栏字数旁边显示一个迷你环形进度（12px）；
  - 首次达到 100% 时 toast「🎉 达成今日写作目标」（每篇笔记只提示一次）。

### G.4 统一视觉

- **双链悬停卡片**（已有，在 richExtensions 里）：统一成 `Popover` 样式，宽 320px；内容依次为标题 15px/600 + 文件夹 · 时间 + 3 行摘要 + 底部提示「↵ 打开 · ⌘点击 在新标签页打开」。笔记不存在时显示「笔记不存在 · 点击创建」。
- **`[[` 自动补全**（已有）：样式和命令面板的结果行一致，最后一项固定是「+ 新建『xxx』」。
- **代码块**（已有）：头部高 32px，左边是语言下拉，右边是「复制」（成功后图标变成 ✓ 1.5s）和「换行」开关；圆角 10px。
- **图片**（已有宽度预设和标题）：选中时显示浮动条「小 / 中 / 大 / 原始 · 对齐 · 标题 · 在访达中显示 · 删除」，样式和格式胶囊一致。
- **选中文字气泡**（SelectionBubble）：样式和格式胶囊一致（圆角 12px、按钮 28px、分组竖线），AI 按钮放在最右边并用 `accent` 色。
- **任务列表**：勾选时有 120ms 缩放动画；已完成的文字显示删除线 + `text-tertiary`。

---

## H. 标签页增强（`NoteTabsBar.tsx`）

| 功能 | 规格 |
|---|---|
| 拖拽排序 | 原生 HTML5 拖拽；拖动中的标签页半透明，插入位置显示 2px `accent` 竖线；顺序存在 `localStorage['mv:tabOrder']` |
| 固定标签页 | 右键菜单「固定标签页」；固定后只显示图标（宽 36px），排在最左边，没有关闭按钮，「关闭其他」时不会被关掉；存在 `mv:pinnedTabs` |
| 中键关闭 | `onAuxClick` 且 `button === 1` 时关闭 |
| 未保存提示 | 有未保存的改动时，关闭按钮的位置显示 6px 圆点（悬停时变回 ×） |
| 溢出处理 | 标签页太多放不下时，最右边出现 `ChevronDown` 按钮，列出全部标签页（可以搜索）；当前标签页自动滚动到可见区域 |
| 双击空白处 | 新建笔记 |
| 快捷键 | `Ctrl+Tab` 沿用；新增 `Mod+Shift+[` / `Mod+Shift+]` 切换到左边 / 右边的标签页；`Mod+W` 关闭当前标签页（**要在主进程的菜单里确认 `Mod+W` 不会关闭窗口；如果冲突，就只在渲染进程拦截，并且在没有标签页时不响应**） |

---

## I. 专注模式

现在状态栏的「专注」只是收起侧栏。v3 把它升级成真正的沉浸模式，并和已有的番茄钟（`getFocusState` / `startFocusTimer` / `pauseFocusTimer` / `resetFocusTimer` / `onFocusStateChanged`）打通。

### I.1 沉浸布局

- 进入方式：状态栏「专注」按钮、命令面板、`Mod+Shift+Enter`。退出：`Esc`（编辑器里没有打开的弹层时）或者同一个快捷键。
- 进入后：图标栏、笔记列表、检查器、标签页行全部隐藏（宽度和透明度过渡 240ms）；编辑头部和格式胶囊变成**自动隐藏**（鼠标移到窗口顶部 56px 内时淡入）；状态栏只保留字数和番茄钟。
- 可选「段落聚焦」：只有当前段落是正常颜色，其他段落 35% 透明度（复用现有的 `paragraphFocus`）；「打字机滚动」同样复用现有的 `typewriterMode`。这两个开关放在专注模式顶部的悬浮条里。
- 进入时记住之前的布局（列表 / 检查器是否打开），退出后恢复原样。
- 原来 `Mod+\` 的行为保持不变（只收起列表），不要和专注模式混在一起。

### I.2 番茄钟

- 状态栏右侧显示番茄钟胶囊：空闲时是「🍅 开始专注」；运行时是「🍅 24:12」（`accent-soft` 背景）；休息时是「☕ 04:30」（`success-soft` 背景）。
- 点击胶囊弹出 Popover：大号倒计时、开始 / 暂停 / 重置按钮、时长预设（25/5、50/10、自定义 → `updateFocusConfig`），以及今天完成的番茄数。
- 状态以主进程为准，通过 `onFocusStateChanged` 订阅（和桌面小工具保持同步）。

---

## J. 状态栏与同步中心

### J.1 状态栏布局（28px）

```
186 字 · 约 1 分钟阅读 · ◔ 37%        [🍅 24:12] [● 已同步 · 2 分钟前] [✓ 已保存]
```

- 字数：有选中文字时显示「已选 42 字 / 共 186 字」。
- 保存状态：`保存中…`（spinner）/ `✓ 已保存` / `⚠ 保存失败 · 重试`（danger 色，可以点击）。

### J.2 同步中心弹层

点击状态栏的同步项，或者图标栏底部的同步圆点，都弹出同一个 Popover（宽 320px）：

```
● 已同步                               [立即同步 ⌘⇧S]
上次同步：今天 03:58 · 远程：gitee.com/xxx/notes
本机待同步：3 条改动
──────────────
最近记录
✓ 03:58 推送成功（2 条）
✓ 03:30 拉取并合并 1 条
⚠ 昨天 22:10 网络超时，已自动重试
──────────────
[暂停同步]  [同步日志]  [同步设置]
```

- 数据来源：`getSyncStatus()` + `onSyncStatusChanged` + `listSyncLogs()`（取 5 条）；按钮分别调用 `syncNow`、`pauseSync` / `resumeSync`、打开现有的同步日志、`openSettings('sync')`。
- 有冲突时顶部显示 danger 横条「有 2 个同步冲突 · 去处理」→ 切到冲突视图。
- **现有 SyncStatusPill 的逻辑保持不变**，这里只是换一个展示壳；没有配置 Git 时显示「尚未配置同步 · 去设置」。

---

## K. 设置 v2（`SettingsModal.tsx` 重构布局）

效果图：`docs/design/v3/settings.jpg`

- 尺寸 900×620（不超过窗口的 90%），左侧导航 200px（图标 + 文字，选中项 `accent-soft`）+ 右侧内容区（可滚动，内边距 32px）。
- 导航项：**通用 · 外观 · 编辑器 · AI 模型 · 同步 · 提醒与通知 · 快捷键 · 数据与备份 · 关于**。
  - 新增的分区：外观（拆出来并扩充）、编辑器、提醒与通知（从现在的通用分区里拆出来）、快捷键。
  - 现有的设置项**只挪位置，不删除**；`openSettings(tab)` 的参数要兼容旧值。
- 每个设置项的统一格式：左边是名称 13px/500 + 说明 12px `text-tertiary`，右边是控件；设置项之间用 1px 分隔线；同一组设置放在一个 `Card` 里。
- **所有设置立即生效**，不需要「保存」按钮；底部用一行小字写「更改会立即生效」。

| 分区 | 设置项 |
|---|---|
| 通用 | 称呼（首页问候用）、设备名称（`setDeviceName`）、启动时打开（首页 / 上次的笔记）、默认新建位置（当前文件夹 / 根目录）、语言（预留，先禁用） |
| 外观 | 主题（3 张缩略图卡片：跟随系统 / 浅色 / 深色 → `setTheme`）、强调色（6 个色圆，选中的带 ✓ 和外圈）、界面密度（Segmented）、列表显示模式（Segmented + 小预览图）、图标栏显示文字标签（开关，默认关；开启后图标栏变成 180px 宽、带文字的侧栏）、**右侧实时预览卡**（一张缩小的笔记示例，跟着设置实时变化） |
| 编辑器 | 正文字体、正文字号（滑块 13–20）、行高、段落间距、正文宽度、默认视图（写作 / 源码 / 阅读）、显示格式胶囊、拼写检查、Tab 缩进 2/4 空格、自动配对括号、粘贴时自动中英排版、打字机滚动、段落聚焦 |
| 快捷键 | 只读列表，分组为「全局 / 编辑器 / 列表 / 标签页」，每行显示 名称 + `Kbd`；顶部有搜索框；底部注明「自定义快捷键将在后续版本支持」 |

不在上表里的分区（AI 模型、同步、提醒与通知、数据与备份、关于）：沿用现有内容，只套用新的 Card 和设置项样式。

---

## L. 快捷键速查面板

- `Mod+/`（现在打开「快捷键与使用指南」）→ 改成先打开 `ShortcutSheet`：居中弹层，宽 720px，3 列网格分组展示所有快捷键；右上角放「完整使用指南 →」，点击打开现有的 HelpGuideModal。
- 快捷键数据统一定义在 `src/renderer/src/data/shortcuts.ts`（`{ id, label, keys, group }`），设置页的快捷键分区、命令面板、Tooltip 都从这里读，**保证只有一个数据来源**。

---

## M. 状态反馈规范

| 场景 | 规范 |
|---|---|
| 加载 < 200ms | 什么都不显示（避免闪一下） |
| 加载 ≥ 200ms | 显示 Skeleton（列表、首页卡片、检查器）或 spinner（按钮内） |
| 成功 | 轻操作（固定、收藏）不弹 toast，只更新 UI；破坏性操作（删除、批量）弹 toast + 撤销 |
| 失败 | toast error，文案格式为「操作 + 失败原因 + 下一步」，例如「移动失败：目标文件夹不存在，请刷新后重试」 |
| 乐观更新 | 勾选待办、固定、收藏、切换标签颜色先更新 UI，失败后回滚并提示 |
| 危险操作 | 用 `useConfirm`，确认按钮 danger 色，默认焦点放在「取消」上 |

---

## N. 深色模式与可访问性

- A 节新增的所有 token 都要提供深色值；首页卡片在深色模式下用 `bg-elevated` + 1px `rgba(255,255,255,0.06)` 边框，不用阴影。
- 热力图在深色模式下底色用 `rgba(255,255,255,0.06)`。
- 所有图标按钮都要有 `aria-label`；Popover、Sheet 打开时把焦点限制在内部；`:focus-visible` 统一显示 2px `accent` 外框，偏移 2px。
- 文字对比度：`text-tertiary` 相对背景 ≥ 4.5:1（深色模式要逐项检查）。
- `prefers-reduced-motion`：关闭所有位移和缩放动画，只保留透明度变化。

---

## 4. 数据与接口对照

### 4.1 用到的已有 IPC（全部已经在 `preload/index.ts` 里）

| 模块 | 接口 |
|---|---|
| 首页 | `getDailySummary` `appendDailyMemo` `openOrCreateDailyNote` `listReminders` `toggleReminderDone` `snoozeReminder` `listNoteTasks` `toggleNoteTaskLine` `getVaultInsights` `listNotes` |
| 命令面板 | `searchNotes` `listNotes` `getNote` `createNote` |
| 检查器 | `getBacklinks` `previewNoteByTitle` `openOrCreateNoteByTitle` `listNoteVersions` `listReminders` `updateNote` `createAndAttachTag` `detachTag` |
| 列表批量 | `updateNote`（固定、收藏、移动）`createAndAttachTag` `deleteNote` `restoreNote` |
| 标签管理 | `listTags` `renameTag(id, name, color)` `deleteTag` |
| 专注 | `getFocusState` `startFocusTimer` `pauseFocusTimer` `resetFocusTimer` `updateFocusConfig` `onFocusStateChanged` |
| 同步中心 | `getSyncStatus` `onSyncStatusChanged` `listSyncLogs` `syncNow` `pauseSync` `resumeSync` |
| 设置 | `setTheme` `setDeviceName` |

### 4.2 主进程唯一允许的改动

- 只有在 `Mod+W` 和应用菜单的「关闭窗口」冲突时，才允许修改主进程的菜单定义（把关闭窗口改成 `Mod+Shift+W`，或者在有标签页时把事件转发给渲染进程）。除此之外 **不改主进程**。

### 4.3 新增的 localStorage key（统一放在 `utils/prefs.ts` 里读写，带类型和默认值）

`mv:accent` `mv:density` `mv:docWidth` `mv:lineHeight` `mv:paraSpacing` `mv:nickname` `mv:mainView` `mv:listMode` `mv:inspectorWidth` `mv:inspectorTab` `mv:showInspector` `mv:recentNotes` `mv:recentCommands` `mv:recentSlash` `mv:tabOrder` `mv:pinnedTabs` `mv:goal:<noteId>` `mv:startupView` `mv:railLabels`

### 4.4 新增的纯函数（每个都要有单元测试）

| 文件 | 函数 |
|---|---|
| `utils/tagColor.ts` | `resolveTagColor(tag)`、`TAG_PALETTE` |
| `utils/paletteQuery.ts` | `parsePaletteQuery(raw)`、`matchNoteFilters(note, parsed, folders)` |
| `utils/wikiLinks.ts` | `extractWikiLinks(md)`（跳过代码块、去重、支持别名） |
| `utils/heatmapLevel.ts` | `heatmapLevel(count, max)` |
| `utils/multiSelect.ts` | `toggle` / `range` / `selectAll` / `clear` |
| `utils/greeting.ts` | `greetingFor(date)` |
| `editor/slashCommands.ts` | `matchSlashCommand(query, cmd)`（含拼音首字母和别名） |

---

## 5. 快捷键总表

| 快捷键 | 功能 | 状态 |
|---|---|---|
| `Mod+K` | 命令面板 | 已有 |
| `Mod+N` | 新建笔记 | 已有 |
| `Mod+,` | 偏好设置 | 已有 |
| `Mod+J` | 检查器 · AI | 已有（改为打开检查器的 AI 标签页） |
| `Mod+\` | 收起 / 展开笔记列表 | 已有 |
| `Mod+1/2/3` | 写作 / 源码 / 阅读 | 已有 |
| `Mod+/` | 快捷键速查 | 已有（改为打开 ShortcutSheet） |
| `Mod+Shift+D` | 今日日记 | 已有 |
| `Mod+Shift+S` | 立即同步 | 已有 |
| `Mod+Shift+T` | 模板库 | 已有 |
| `Mod+Shift+P` | 插件中心 | 已有 |
| `Mod+[` / `Mod+]` | 后退 / 前进 | 已有 |
| `Ctrl+Tab` | 切换标签页 | 已有 |
| `Mod+0` | 首页 | **新增** |
| `Mod+Alt+I` | 显示 / 隐藏检查器 | **新增** |
| `Mod+Shift+Enter` | 专注模式 | **新增** |
| `Mod+Shift+[` / `]` | 切换到左边 / 右边的标签页 | **新增** |
| `Mod+W` | 关闭当前标签页 | **新增**（见 4.2） |
| `Mod+Shift+↑/↓` | 上移 / 下移块 | **新增**（如果已有就保持一致） |

新增快捷键都要写进 `data/shortcuts.ts`；在编辑器内部要确认不会和 Tiptap / CodeMirror 的键位冲突。

---

## 6. 视觉细节速查

| 元素 | 值 |
|---|---|
| 卡片圆角 / 弹层圆角 / 按钮圆角 | 14 / 12 / 8px |
| 图标尺寸（图标栏 / 头部 / 菜单） | 18 / 16 / 16px，`strokeWidth 1.75` |
| 页面主标题 / 文档标题 / 区块标题 | 28px/700 · 32px/700 · 13px/600 |
| 动效时长（悬停 / 面板 / 弹层） | 120 / 220–240 / 160ms |
| 缓动曲线 | 面板用 `--mv-ease-apple`，弹层用 `--mv-ease-out` |
| 遮罩 | `--mv-bg-overlay` + `backdrop-filter: blur(2px)` |

---

## 7. 实施顺序（每个阶段单独提交）

1. **基础**：`utils/prefs.ts`；强调色、密度、排版 token；`Card` / `Segmented` / `TagPill` / `Tooltip` / `Skeleton` / `Popover` / `Toast` 组件；`data/shortcuts.ts`；`tagColor`。→ 全局替换硬编码的主色。
2. **设置 v2 + 快捷键速查**：先把设置做出来，后面的阶段可以直接在设置里切换、验证效果。
3. **笔记列表增强 + 标签管理**：显示模式、悬停操作、多选批量、TagPill、空状态、Skeleton、键盘操作、TagManagerSheet。
4. **检查器**：合并大纲和 AI；新增链接、信息标签页；`wikiLinks` 工具函数。
5. **首页「今天」**：Heatmap、各卡片、路由和启动时打开的视图。
6. **命令面板 v2**：`paletteQuery`、预览栏、最近记录、新建兜底。
7. **编辑器增强**：斜杠菜单 v2 → 写作目标 → 统一视觉 → 块手柄（最后做，风险最高）。
8. **标签页增强 + 专注模式 + 同步中心**。
9. **收尾**：深色模式逐屏检查、可访问性、`prefers-reduced-motion`、性能检查（输入时 React Profiler 中侧栏和列表不重渲染）、`npm run typecheck && npm test`、`npm run build`。

---

## 8. 验收清单

**A 设计系统**
- [ ] 切换 6 种强调色后，图标栏激活态、按钮、选中卡片、链接、编辑器选区、热力图都跟着变；代码里搜不到硬编码的 `#474493`
- [ ] 3 档密度切换后，列表和菜单的行高变化正确，没有文字被截断

**B 首页**
- [ ] 没有打开笔记 / 点首页 / `Mod+0` 都显示首页；打开任意笔记后自动回到编辑器
- [ ] 闪念回车后追加到今日日记，日记里能看到这条内容
- [ ] 提醒完成、稍后和待办勾选都会实时反映到 DailyHub、桌面小工具和对应笔记里
- [ ] 热力图数据和 VaultInsightsModal 一致

**C 命令面板**
- [ ] `上线 #SQL`、`/日常`、`is:pinned`、`> 导出` 这 4 种查询的结果都正确
- [ ] 预览栏 150ms 内显示内容，快速上下切换时不会显示错乱的旧内容
- [ ] 没有结果时回车可以用输入的文字作为标题新建笔记

**D 检查器**
- [ ] 4 个标签页都能用；`Mod+J` 直接打开 AI 标签页；宽度和当前标签页重启后还在
- [ ] 出链能正确区分「存在 / 未创建」；点击「未创建」会新建笔记
- [ ] 在信息标签页修改文件夹、标签、固定、收藏后，列表同步更新

**E 列表 / F 标签**
- [ ] 3 种显示模式都正常；悬停操作不会误触打开笔记
- [ ] 多选后的移动、加标签、固定、收藏、删除和撤销都正确；部分失败时有提示
- [ ] 标签颜色修改后全局生效，并且同步到其他设备后颜色一致

**G 编辑器**
- [ ] 斜杠菜单支持分组、最近使用、拼音首字母匹配（`bg` → 表格）
- [ ] 块手柄可以拖动排序，不会破坏 Markdown 往返转换（`markdown-bridge` 测试通过）
- [ ] 写作目标进度条、状态栏环形进度、达成提示都正常

**H 标签页 / I 专注 / J 同步**
- [ ] 标签页的拖拽排序、固定、中键关闭、溢出菜单都正常；`Mod+W` 不会误关窗口
- [ ] 专注模式进入和退出时布局能完整恢复；番茄钟和桌面小工具同步
- [ ] 同步中心显示状态、日志和冲突入口，各个按钮都能用

**K/L/M/N**
- [ ] 设置的 9 个分区里，原有设置项一个都没丢；所有设置立即生效
- [ ] `Mod+/` 显示快捷键速查，内容和 `data/shortcuts.ts` 一致
- [ ] 深色模式逐屏检查没有问题；只用键盘可以完成新建、搜索、打开、批量删除、撤销
- [ ] `npm run typecheck`、`npm test`、`npm run build` 全部通过

---

## 9. 不要做的事

- 不改数据库结构和同步合并逻辑，不新增 IPC（4.2 的情况除外）
- 不重写 `AiAssistantPanel`、`RichMarkdownEditor` 的核心逻辑，只做容器和样式调整
- 不删除任何现有功能或设置项
- 不引入新的 UI 框架或状态管理库（块手柄可以用官方 Tiptap 扩展）
- 不批量修改用户已有笔记的内容
