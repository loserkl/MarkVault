# MarkVault 细节打磨方案 v4：统一规范 + 操作体验 + 桌面小工具

> **给执行 AI 的说明（先读完这一节）**
>
> - 本方案在 v2、v3 都已落地的基础上做**细节打磨**，不加新的大功能。前置文档：`docs/design/ui-redesign-v2.md`、`docs/design/ui-redesign-v3.md`。
> - 小工具效果图：`docs/design/v4/widget.jpg`（尺寸、颜色、行为以本文为准）。
> - **原则：先修地基（token 和组件），再批量迁移，最后加守护测试，防止以后再乱。**
> - 每个阶段（第 9 节）完成后：`npm run typecheck && npm test` 通过 → 单独提交 → 对照第 10 节验收。
> - 第 2 节的分析里给出的行号来自 2026-12-07 的代码快照；如果有偏移，按文件内容搜索定位。

---

## 1. 分析结论（为什么要做这一轮）

### 1.1 现状数据

| 维度 | 现状 | 目标 |
|---|---|---|
| 按钮实现方式 | 原生 `<button>` **约 300 处**（占 59%），`<Button>` 约 125 处，`<IconButton>` 约 90 处 | 原生按钮只允许出现在复合列表行里 |
| 语义色加透明度（如 `bg-accent/15`） | **336 处写了但没有生成 CSS**（已核对构建产物 `out/renderer/assets/index-*.css`） | 0 处失效 |
| 自定义字号 `text-[Npx]` | 约 120 处，14 种值 | 0 |
| 自定义圆角 `rounded-[Npx]` | 73 处，11 种值；另有裸写 `rounded`（4px）约 110 处、`rounded-2xl`（16px）29 处 | 只用 token 刻度 |
| 图标线宽 `strokeWidth` | 16 种值（1.5 到 3） | 2 种（1.75 / 2） |
| 按下缩放 `active:scale` | 9 种值 | 2 种 |
| 禁用态透明度 | 5 种（30/35/40/45/50） | 1 种 |
| z-index | TSX 里 21 种、CSS 里 10 种，互相冲突 | 一套刻度 token |
| 动效时长 | 25 种以上（24–820ms） | 3 档 |
| 关闭（X）按钮 | 约 8 种写法 | 1 个组件 |
| 弹窗宽度 | 17 种 | 5 档 |
| 键盘监听 | 19 个 window keydown 监听，判断「有没有弹窗」的写法有 4 种 | 1 个快捷键中心 |
| 桌面小工具 | 1656 行的单体组件，43 个原生按钮，**一个组件库组件都没用**；还有 3 个 P0 bug | 用组件库重做，修掉 bug |

### 1.2 最严重的 6 个问题（P0）

1. **Tailwind 透明度写法整体失效。** `tailwind.config.js` 的颜色写成 `'var(--mv-…)'`，Tailwind 3.4 没法给它加透明度，所以 `bg-accent/15`、`border-separator-strong/90`、`ring-accent/40`、`bg-overlay/75` 这类写法**一条 CSS 都没生成**。后果：
   - 边框退回 Tailwind 默认的浅灰 `#e5e7eb`，深色模式下出现发亮的描边；
   - 焦点环退回默认蓝色，换了强调色也不跟着变；
   - 部分弹窗的遮罩完全透明（ReminderEditorSheet、App.tsx:2740 等）；
   - 次要按钮 `Button secondary` 的边框也受影响。
2. **未定义的类名静默丢失**：`rounded-xs`（9 处）、`shadow-xs`（3 处）、`shadow-floating-bar`（1 处）、`py-0.25`（2 处）。
3. **主按钮颜色分两派**：组件库的 primary 是墨色（ink），但编辑器里的 WikiPrompt、JSON 工具、插件中心、SQL 工具、EditorFooter 用的是实心 accent 蓝。
4. **深色模式下强调色按钮写死白字**（`index.css:929/934/1077`）。深色主题的 accent 是浅色 `#8C88E6`，配白字对比度不够。
5. **桌面小工具专注记录出错**：用 `finishedMins === 5` 来判断是不是休息（`src/main/index.ts:438/453`）。结果是 5 分钟的休息被写进日记，变成「完成 5 分钟专注」；而把专注时长调成 5 分钟时，又会被当成休息。
6. **macOS 上关掉小工具会把主窗口一起藏掉**（`src/main/index.ts:1066-1075` 调了 `mainWindow.hide()`）；另外，小工具每次打开都会先闪一下空状态和浅色主题。

### 1.3 其他问题归类

| 类别 | 主要问题 |
|---|---|
| 按钮 | 尺寸、圆角、内边距各写各的；同一条工具栏里规格不一致（JsonToolModal:1114–1168、EditorFooter:121–256）；`transition-colors` 覆盖了 `transition-all`，导致按下缩放没有过渡（11 处，包括 Button 的 secondary 变体）；标签页关闭按钮只有 16px；87 处用浏览器原生 `title=` 当提示 |
| 表单 | 73 处原生 `<input>`、21 处 `<textarea>`、9 处原生 `<select>`、11 处原生 checkbox；输入框 34px，按钮和下拉框 32px，放在一行对不齐；聚焦样式有 5 种 |
| 浮层 | ReminderEditor、WikiPrompt、Lightbox 是自己手写的弹窗，没有焦点陷阱、关闭后不归还焦点、没有 dialog 语义；遮罩有 5 种；z-index 冲突（确认框被 Reminder 盖住、时间弹层盖住 Tooltip）；菜单行和下拉行规格不同；Toast 没有退出动画 |
| 键盘 | 笔记列表的键盘焦点看不见；**键盘没法打开任何右键菜单**；12 处只在鼠标悬停时出现的操作，键盘聚焦时看不到；标签栏不能用 ←/→ 切换 |
| 快捷键 | `Mod+0`（首页）和菜单里「实际大小」的 `CmdOrCtrl+0` 冲突；有 5 条快捷键没登记到 `shortcuts.ts`；命令面板底部写着「⌘↵ 新标签页」，但实际和回车做的是同一件事 |
| 撤销 | 删除后选中项跳到列表第一条，而不是相邻那条；撤销只恢复笔记，不恢复关掉的标签页和前进后退历史；撤销 toast 会被新的 toast 挤掉；移动笔记、关闭标签页、删除标签不能撤销 |
| 位置记忆 | 切换笔记时滚动位置被重置为 0，在标签页之间来回切会丢掉阅读位置 |
| 一致性 | 同一个操作，有的地方叫「置顶」，有的叫「固定」；菜单图标有 14px 和 16px；多选后右键弹出的还是单条笔记的菜单；新建笔记的几个入口行为不一样；同步中心点了「立即同步」弹层就关了，看不到进度 |
| 插件弹窗 | 6 个插件弹窗各用一套尺寸，却共用同一个「最大化」记忆，切换工具时窗口大小会跳；只有 SQL 工具支持 ⌘↵ |
| 小工具 | 页签、开关、按钮、空状态全是手写的；没有焦点样式；删除提醒不能撤销；保存失败时没有任何提示；迷你条和完整面板切换时会闪；Windows 下圆角外面露出方形底色；专注时每秒查一次数据库 |

---

## 2. 地基：Token 修复（第 1 阶段，必须最先做）

### 2.1 修复颜色透明度（P0）

把 `tailwind.config.js` 里所有 `'var(--mv-xxx)'` 颜色改成「支持透明度的函数」：

```js
// tailwind.config.js
const withAlpha = (v) => ({ opacityValue }) =>
  opacityValue === undefined || opacityValue === '1'
    ? `var(${v})`
    : `color-mix(in srgb, var(${v}) calc(${opacityValue} * 100%), transparent)`

colors: {
  accent: withAlpha('--mv-fill-accent'),
  'separator-strong': withAlpha('--mv-separator-strong'),
  // …所有语义色都这样改
}
```

- 改完后重新构建，用 grep 核对构建产物里 `.bg-accent\/15`、`.border-separator-strong\/90`、`.ring-accent\/40` 都已经生成。
- 在 `@layer base` 里加一条兜底：`*, ::before, ::after { border-color: var(--mv-separator); }`，避免以后再退回 Tailwind 默认灰。
- 透明度只用 5 的倍数（`/5 /10 /15 /20 /25 /30 /40 /50 /60 /70 /80 /90`）。`bg-sidebar/94` 这种不在刻度里的写法，换成最接近的刻度值。
- 遮罩一律用 `bg-overlay`（这个 token 本身已经带透明度），删掉 `/NN` 后缀。

### 2.2 补上缺失和新增的 token

| token / 配置 | 浅色 | 深色 | 用途 |
|---|---|---|---|
| `borderRadius.xs` | `3px` | — | 修复 `rounded-xs` |
| `boxShadow.xs` | `0 1px 2px rgba(15,23,42,.06)` | `0 1px 2px rgba(0,0,0,.3)` | 修复 `shadow-xs` |
| `boxShadow['floating-bar']` | `var(--mv-shadow-floating-bar)` | 同 | 修复 SelectionBubble |
| `--mv-focus-ring` | `color-mix(in srgb, var(--mv-fill-accent) 45%, transparent)` | 同 | 统一焦点环 |
| `--mv-hairline` | `rgba(15,23,42,.06)` | `rgba(255,255,255,.06)` | 替换 18 处手写的细描边 |
| `--mv-highlight-bg` / `--mv-highlight-text` | `#FFF3B0` / 继承 | `rgba(255,214,10,.22)` / 继承 | 合并 `index.css` 里 3 处重复的高亮色 |
| `--mv-dur-fast` / `--mv-dur-base` / `--mv-dur-slow` | `120ms` / `180ms` / `240ms` | 同 | 统一动效时长 |
| 深色模式主按钮阴影 | — | 用 `color-mix(var(--mv-fill-accent) 36%)` 替换 `tokens.css:168` 写死的蓝色 | 跟随强调色 |

把 `py-0.25` 改成 `py-px`。`index.css:929/934/1077` 里的 `color:#ffffff` 改成 `var(--mv-text-on-accent)`。

### 2.3 统一刻度（以后只能用这些值）

| 类别 | 刻度 | 禁止 |
|---|---|---|
| 字号 | `micro` 10 / `caption` 11 / `footnote` 12 / `body` 13 / `callout` 14 / `headline` 15 / `title` 22 / `display` 28 / `doc-title` 32 / `code` 13（行高 22，等宽字体） | `text-[Npx]`；10.5、11.5、12.5 这类小数一律取整 |
| 控件高度 | `xs` 24 / `sm` 28 / `md` 32 / `lg` 36（lg 只用于空状态和引导页） | `h-[34px]`、`h-[27px]` 等 |
| 圆角 | `xs` 3 / `sm` 5 / `md` 8 / `lg` 10 / `xl` 14 / `full` | `rounded-[Npx]`、裸 `rounded`（改成 `rounded-sm`）、`rounded-2xl`（改成 `rounded-xl`） |
| 圆角用途 | 按钮和输入框 md；菜单项、分段滑块、小徽标 sm；列表行 lg；卡片、弹窗、浮层 xl；标签胶囊 full | |
| 阴影 | `xs` / `card` / `card-hover` / `popover` / `floating-bar` / `modal` | `shadow-[...]` |
| 间距 | 4px 网格：`0.5 1 1.5 2 3 4 5 6 8` | `py-[Npx]`、`px-[Npx]` |
| 动效 | 悬停和颜色 120ms；弹出 180ms；面板 240ms。缓动只用 `--mv-ease-out`（常规）和 `--mv-ease-spring`（弹出） | 直接写 `ease`、其他时长；`transition-all` |
| 禁用 | `disabled:opacity-40 disabled:pointer-events-none`，并且真正设置 `disabled` 属性 | 用 `bg-subtle text-tertiary` 之类的样式模拟禁用 |

### 2.4 z-index 刻度（写进 `tailwind.config.js` 的 `zIndex`，CSS 里用同名变量）

| 名称 | 值 | 用于 |
|---|---|---|
| `z-sticky` | 10 | 吸顶的分组标题、表头 |
| `z-editor-float` | 40 | 格式胶囊、块手柄 |
| `z-editor-popover` | 45 | 斜杠菜单、`[[` 补全、双链预览卡、选中文字气泡 |
| `z-panel` | 50 | 覆盖式抽屉（列表、检查器） |
| `z-modal` | 70 | Sheet |
| `z-modal-nested` | 75 | 弹窗里再打开的弹窗（由层级栈自动计算） |
| `z-confirm` | 80 | 确认框（永远在最上面一层弹窗之上） |
| `z-popover` | 85 | 菜单、下拉、Popover |
| `z-toast` | 90 | Toast、导入进度卡 |
| `z-tooltip` | 100 | Tooltip |

所有 `z-[NN]` 改成上面的名称。

### 2.5 图标统一

新建 `ui/Icon.tsx`，统一封装 lucide 图标：

```tsx
<Icon as={Pin} size="sm" />   // xs 12 / sm 14 / md 16 / lg 20
```

- 线宽：默认 1.75；12px 及以下的小图标、勾选类图标用 2。只允许这两种值。
- 位置规范：IconButton 内部的图标 xs 档 14px、sm/md 档 16px；菜单项 14px；图标栏 18px（保持 v2 的规定）；行内元信息 12px。
- 不用一次性改完全部图标：新代码必须用 `Icon`；旧代码迁移时把 `strokeWidth` 改成 1.75 或 2 即可（第 8 节的守护测试会检查）。

---

## 3. 按钮体系（第 2 阶段）

### 3.1 `Button`（改造 `ui/Button.tsx`）

**尺寸**

| size | 高度 | 内边距 | 字号 | 图标 | 加载中的转圈 | 用途 |
|---|---|---|---|---|---|---|
| `xs` | 24 | `px-2` | caption 11 / 500 | 12 | 12 | 行内操作、状态栏、小标签、编辑器内的弹层 |
| `sm` | 28 | `px-2.5` | footnote 12 / 500 | 14 | 14 | 工具栏、弹出层、横幅（**默认值**） |
| `md` | 32 | `px-3.5` | body 13 / 500 | 16 | 16 | 弹窗底部、表单提交 |
| `lg` | 36 | `px-5` | body 13 / 600 | 16 | 16 | 只用于空状态和引导页 |

**变体**

| variant | 默认 | 悬停 | 用途 |
|---|---|---|---|
| `primary` | `bg-ink text-on-ink` + `mv-btn-primary` 光泽 | `bg-ink-hover` | 主操作（**每个区域最多一个**） |
| `secondary` | 透明底 + `border border-separator-strong` + `text-primary` | `bg-subtle` | 次要操作 |
| `plain` | 透明底 + `text-secondary` | `bg-subtle text-primary` | 工具栏里的文字按钮 |
| `danger` | 透明底 + `text-danger` | `bg-danger-soft` | 删除这类文字按钮 |
| `destructive` | `bg-danger text-white` | `bg-danger-hover` | 只用在确认删除的弹窗里 |
| `link`（新增） | `text-accent`，没有内边距，高度自适应 | `underline underline-offset-2` | 「查看全部」「重试」「历史版本」这类链接 |

**状态（所有按钮共用）**

- 过渡：`transition-[color,background-color,border-color,box-shadow,transform,opacity] duration-[var(--mv-dur-fast)] ease-[var(--mv-ease-out)]`。**删掉各变体里的 `transition-colors`**（它会覆盖 transform 过渡）。
- 按下：文字按钮 `active:scale-[0.97]`，图标按钮 `active:scale-[0.92]`；`prefers-reduced-motion` 时不缩放（在**根级**对所有 `button` 生效，不能只作用于 `.mv-workspace` 里面）。
- 焦点：`focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mv-focus-ring)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--mv-bg-window)]`。**删除 `.mv-keyboard-focus` 和 ring 叠在一起出现的两层焦点框**，只保留 ring 这一种。
- `pressed`（新增属性）：`bg-accent-soft text-accent`，同时设置 `aria-pressed`。用于开关型按钮，比如专注模式里的「段落聚焦」「打字机滚动」。
- `loading`：转圈图标替换原来图标的位置，按钮宽度保持不变（`min-width` 记住初始宽度），设置 `aria-busy`，期间不能点击。
- 禁用：见 2.3。

### 3.2 `IconButton`（改造 `ui/IconButton.tsx`）

| size | 点击区 | 图标 | 用途 |
|---|---|---|---|
| `xs` | 24 | 14 | 列表行内、卡片内、编辑器弹层、标签页行 |
| `sm` | 28 | 16 | 头部、工具栏、弹窗头部（**默认值**） |
| `md` | 32 | 16 | 首页和空状态里的大图标按钮 |

- 圆角 `rounded-md`；悬停 `bg-subtle text-primary`；`active` 状态是 `bg-accent-soft text-accent`（**去掉 `ring-1`**）；`danger` 状态悬停时是 `bg-danger-soft text-danger`。
- 必须传 `label`（用作 Tooltip 和 `aria-label`）；有快捷键的必须传 `shortcut`。
- 删除 `workspace.css:95/1047/1071/1129` 里用元素选择器强行改 IconButton 尺寸的覆盖样式，改成传 `size`。

### 3.3 新增的专用按钮组件

| 组件 | 规格 | 替换哪些地方 |
|---|---|---|
| `CloseButton` | `IconButton size="sm"`，X 图标 16px，线宽 1.75，提示「关闭」+ `Esc`；悬停用中性色，**不变红** | Sheet、ReminderEditor、FloatingAlertBanner、Toast、QuickSearch、Settings、Inspector、Lightbox、DesktopWidget（约 10 处） |
| `TabCloseButton` | 点击区 20px，X 12px，线宽 2，`rounded-sm`；不悬停时隐藏，当前标签页常显；有未保存改动时显示 6px 圆点，悬停变回 X | NoteTabsBar、JsonToolModal 的标签页 |
| `FilterChip` | 高 24，`px-2.5`，`rounded-full`，caption 11 / 500；未选中 `text-secondary`、悬停 `bg-subtle`；选中 `bg-ink text-on-ink`；可带数量 | 笔记列表的快速筛选、命令面板的筛选行、AI 面板的快捷标签、DailyHub 和 Insights 里的小标签 |
| `ToolbarGroup` | 容器：`flex items-center gap-0.5`；组与组之间 1×16px 的 `bg-separator` 竖线，左右留 4px | FormatBar、SelectionBubble、编辑器头部、代码块头部、图片浮动条、查找栏 |

### 3.4 什么场景用什么按钮

| 场景 | 用法 |
|---|---|
| 弹窗底部 | `Button md`：[secondary 取消] [primary 确定]，右对齐；说明文字放左侧（`mr-auto`） |
| 确认删除 | [secondary 取消（默认聚焦）] [destructive 删除] |
| 头部和工具栏 | `IconButton sm`；需要文字时用 `Button sm plain` |
| 列表行、卡片内 | `IconButton xs`，悬停或键盘聚焦时出现 |
| 状态栏 | `Button xs plain` |
| 横幅（提醒、冲突等） | `Button sm secondary` + `Button sm primary` |
| 空状态 | `Button lg primary`，最多一个，可以加一个 `Button lg secondary` |
| 编辑器里的弹层（公式、Mermaid、WikiPrompt、表格） | `Button sm`；主按钮也必须用 primary（**不能用 accent 蓝**） |
| 链接型操作 | `Button link` |
| 选中、开关状态 | `SegmentedControl` / `FilterChip` / `Button pressed`；**实心 accent 只用于复选框、进度条、开关** |

---

## 4. 表单控件与浮层（第 3 阶段）

### 4.1 输入类控件

| 组件 | 规格 |
|---|---|
| `TextField`（改造） | 高度 md 32（**从 34 改成 32**）、sm 28；`px-3`（sm 用 `px-2.5`）；`rounded-md`；`bg-window` + `border-separator-strong`；聚焦 `border-accent` + `ring-[3px] ring-accent/20`；出错 `border-danger` + `ring-danger/20`，下方提示用 caption + `text-danger`；placeholder 一律 `text-tertiary` |
| `TextArea`（新增） | 规格同 TextField，`min-h-16 py-2`，可选自动增高（`autoGrow`） |
| `SearchField`（新增） | TextField + 左侧 14px 搜索图标（`pl-8`）+ 有内容时右侧显示 `IconButton xs` 清除按钮 + 可选 `Kbd` 提示；Esc 清空 |
| `DropdownSelect`（沿用） | 高度和 TextField 对齐；选项补上 `focus:bg-subtle` 键盘焦点样式；选项行和菜单行共用 `.mv-menu-row` |
| `Checkbox`（新增） | 16×16，`rounded-xs`；选中时 `bg-accent` + `text-on-accent` 的勾（线宽 2.5）；支持 indeterminate 半选；有焦点环；勾选时 120ms 缩放动画 |
| `Switch`（沿用） | 20×36；补上 `role="switch"` 和 `aria-checked` |
| `SegmentedControl`（沿用） | 轨道 `rounded-md`；滑块和选项 `rounded-sm`（替换 `rounded-[7px]` / `rounded-[6px]`）；md 高 28、sm 高 24 |
| `Slider`（新增） | 轨道高 4px，`bg-separator-strong`，已填充部分 `bg-accent`；拇指 14px 白色 + `shadow-card`；支持方向键调整 |

**要全部替换掉的原生控件：**

- 9 处原生 `<select>`（SqlEscape 5 处、PluginCenter、TagManager、WorkspacePreferences）→ `DropdownSelect`；
- 11 处原生 checkbox（SqlEscape、JsonTool、DevToolbox、HomeDashboard 等）→ `Checkbox`；
- 2 处原生 range → `Slider`；
- 原生 `<input>` 和 `<textarea>` 中**表单性质**的 → `TextField` / `TextArea` / `SearchField`。编辑器内部的输入框（表格单元格、公式源码这类）可以保留原生写法，但要套用同样的 class。

### 4.2 弹窗（统一用 `Sheet`）

**宽度只用 5 档：**

| 档 | 宽度 | 用于 |
|---|---|---|
| `sm` | 400 | 确认框、提醒编辑、WikiPrompt、重命名 |
| `md` | 560 | 表格生成器、标签管理之外的小表单 |
| `lg` | 720 | 快捷键速查、版本历史、帮助 |
| `xl` | 960 | 设置、模板库、冲突对比 |
| `workbench` | `min(1120px, 92vw)` × `84vh` | 所有插件工具（**新增 `PluginSheet` 预设**） |

**结构：**

- 头部 52px，`px-5`：左边是 28px 图标块（Sheet 统一设置线宽和颜色，调用方只传图标本身）+ `headline` 标题 + 可选 `caption` 副标题；右边依次是 headerExtra → 最大化 → `CloseButton`。
- 底部必须用 `footer` 插槽：`px-5 py-3`，chrome 背景，顶部 1px 分隔线，`justify-end gap-2`。
- 外观：圆角 `xl`（14px，**不要用 16px**）；遮罩统一 `.mv-overlay`（`bg-overlay` + `backdrop-blur-[2px]`）；**嵌套弹层的遮罩透明**，避免叠出两层暗色。
- 行为：Esc 只关最上面一层；点遮罩关闭（插件工作台不关，只轻推提示）；Tab 焦点陷阱；关闭后焦点还给原来的元素。
- 确认框：`role="alertdialog"` + `aria-labelledby` + `aria-describedby`，默认聚焦「取消」，层级 `z-confirm`。

**要改成 Sheet 的自写弹窗：**

| 组件 | 现状 | 改法 |
|---|---|---|
| ReminderEditorSheet（含时间弹层） | 自己写的 `fixed inset-0`，没有焦点陷阱 | `Sheet sm`；时间弹层改成 `Popover` |
| WikiPrompt（RichMarkdownEditor:2534–2644） | 没有 dialog 语义，主按钮是 accent 蓝 | `Sheet sm hideHeader`，关闭时调用 `editor.focus()` |
| Lightbox（MarkdownEditor:1211） | 没有 dialog 语义，Esc 没判断输入法组合输入 | `Sheet` 全屏变体（`variant="lightbox"`） |

**插件弹窗：** JsonTool、SqlEscape、DevToolbox、Transform、WebTool、PluginCenter 全部改用 `PluginSheet`，每个插件**各自记住**最大化状态（key 为 `mv:pluginMax:<pluginId>`）；主操作统一绑定 `⌘↵`，工具内查找统一 `⌘F`；内部文字只用 token 字号。

### 4.3 菜单、Popover、Toast、Tooltip

- **菜单容器**（PortalMenu、DropdownSelect 共用）：`rounded-lg`、`p-1`、`bg-popover` + `border-separator-strong` + `shadow-popover`，层级 `z-popover`。
- **菜单行 `.mv-menu-row`**：高 `var(--mv-row-h)`、`rounded-md`、`px-2.5`、`text-footnote`；左边 14px 图标，右边 `Kbd` 快捷键；悬停和键盘焦点都用 `bg-subtle`；选中项 `text-accent` + 右侧勾；危险项 `text-danger hover:bg-danger-soft`。
- **菜单键盘**：打开时焦点放到第一项；支持 ↑↓、Home/End、首字母跳转；关闭后焦点还给触发元素（或原来那一行）。
- **Toast**：
  - 操作按钮用 `Button xs plain`，关闭用 `CloseButton`；
  - 有退出动画（180ms 淡出加下移）；
  - **带撤销的 toast 不会被新 toast 挤掉**（挤掉的是最早的普通 toast），统一显示 6s，鼠标悬停时暂停计时；
  - 同样内容的 toast 在 2s 内只显示一次。
- **Tooltip**：`text-footnote`（替换 `text-[12px]`）、`rounded-sm`、`px-2 py-1`，延迟 400ms，层级 `z-tooltip`。

---

## 5. 操作体验（第 5 阶段）

### 5.1 快捷键中心

- 新建 `hooks/useHotkeys.ts`：**全局只注册一个** keydown 监听，命令从 `data/shortcuts.ts` 读取。每条记录格式为 `{ id, keys, scope: 'global'|'editor'|'list'|'tabs'|'modal'|'plugin', when?, run }`。
- 统一用一个 `isModalOpen()` 判断（读取 Sheet 的层级栈）：有弹窗打开时只响应 `scope='modal'` 的快捷键。
- 把 App.tsx 里分散的 5 个监听（L315/362/656/1625/2112）都迁进来。
- **修冲突**：`Mod+0` 留给「首页」；主进程菜单里「实际大小」改成 `Mod+Shift+0`（需要改 `src/main/index.ts:1501`，显式写 accelerator）。
- **补登记**：`Mod+Shift+J/E/U`、`Mod+Shift+M`、插件快捷键、SQL 工具的 `Mod+↵`。插件快捷键**只保留一个触发来源**（主进程菜单或渲染进程，二选一，建议用渲染进程）。
- 有快捷键的 IconButton、MenuItem、命令面板条目必须显示快捷键（都从 `shortcuts.ts` 读，不要手写）。
- 命令面板的 `⌘↵`：实现「在新标签页打开」（打开但不替换当前标签页）。

### 5.2 键盘与焦点

| 位置 | 改进 |
|---|---|
| 笔记列表 | 容器 `role="listbox"` + `aria-activedescendant`，行 `role="option"` + `aria-selected`；**键盘光标所在行要看得见**（`data-kb-cursor` 时显示 2px `accent` 内描边）；删掉容器上的 `focus:outline-none` |
| 右键菜单 | 列表行、标签页、文件夹树都支持 `Shift+F10` 和 ContextMenu 键打开右键菜单 |
| 悬停才出现的操作（12 处） | 一律补上 `group-focus-within:opacity-100 focus-visible:opacity-100` |
| 标签栏 | 只有当前标签页 `tabIndex=0`（roving tabindex）；←/→ 切换，Delete 关闭；后退、前进、新建按钮换成 `IconButton xs` 并带快捷键提示 |
| 首页 | 热力图格子改成 `button`（可以聚焦，Tooltip 跟随焦点）；链接统一用 `Button link` |
| 焦点去向 | 关闭弹窗后回到触发元素；新建笔记后聚焦标题并全选；删除后焦点留在列表 |

### 5.3 删除、撤销和确认（统一规则）

| 操作 | 确认框 | 撤销 |
|---|---|---|
| 移到废纸篓（单条、批量、Backspace、右键、检查器） | **不弹** | toast 6s「已移到废纸篓 · 撤销」 |
| 移动笔记到文件夹（单条、批量、拖拽） | 不弹 | toast「已移动到『xx』 · 撤销」 |
| 关闭标签页 | 不弹 | `Mod+Shift+T` 重新打开最近关闭的标签页（最多记 10 个） |
| 删除标签 | 不弹 | toast「已删除标签 · 撤销」（撤销 = 重建标签并重新关联原来的笔记） |
| 删除文件夹 | 弹（因为会连带笔记） | toast 撤销（恢复文件夹和里面的笔记） |
| 彻底删除、清空废纸篓 | 弹，默认聚焦「取消」 | 无 |

- **检查器里的「移到废纸篓」改成不弹确认**（和其他入口一致）。
- **删除后选中相邻的笔记**：优先下一条，没有就选上一条（按当前可见的排序顺序）；焦点留在列表。
- **撤销要恢复现场**：笔记本身 + 之前打开的标签页（位置不变）+ 前进后退历史 + 选中状态。
- **焦点在列表时，`Mod+Z` 撤销最近一次可撤销的操作**（编辑器里的 `Mod+Z` 仍然是撤销文本修改）。
- 写一个 `utils/undoStack.ts`（最多 20 条，每条带 `label`、`undo()`、`expiresAt`），toast 上的「撤销」和 `Mod+Z` 共用；补单元测试。

> ⚠️ 这里的 `Mod+Shift+T` 和现有的「模板库」快捷键冲突，见 5.11。

### 5.4 记住位置

- 每篇笔记记住 `{ scrollTop, selection }`：用 LRU 缓存最近 50 篇（`utils/noteViewState.ts`），切换标签页、前进后退、从列表重新打开时恢复。
- **修 `RichMarkdownEditor.tsx:1038-1050` 切换笔记时把滚动强制归零的问题**；只有新建的笔记才滚到顶部。
- 笔记列表**每个视图**（全部、某文件夹、某标签……）记住 scrollTop，切回来时恢复。
- 检查器每个标签页记住滚动位置。

### 5.5 右键菜单统一

所有笔记相关的右键菜单（列表行、标签页、检查器的「更多」、编辑器头部的 `⋯`）用同一个构建函数 `buildNoteMenu(note, context)`，结构固定为：

```
打开 / 在新标签页打开 ⌘↵
────
固定 P      收藏 S
────
复制双链   创建副本   存为模板
────
移动到… ▸（可搜索的 Popover，不再把所有文件夹平铺在菜单里）
设提醒…
────
移到废纸篓 ⌫（danger）
```

- 措辞统一：全部叫「固定」，不再出现「置顶」。
- 菜单图标统一 14px，快捷键从 `shortcuts.ts` 读取并显示在右侧。
- **右键点在已多选的行上时，弹出批量菜单**（移动 / 加标签 / 固定 / 收藏 / 删除，标题写「已选 N 篇」）。
- 文件夹菜单、标签页菜单也按「打开 → 状态 → 复制 → 移动 → 危险」的顺序整理。

### 5.6 新建笔记统一

所有新建入口（`+` 按钮、`Mod+N`、首页、命令面板兜底、从模板、AI 另存、创建副本、`[[` 新建）都走同一个 `createAndOpen(options)`：

- 新建到当前上下文（当前文件夹或标签视图会自动带上标签）；
- 打开后聚焦标题并全选（创建副本时标题带「副本」后缀）；
- 失败时 toast 提示错误，并且不切换当前笔记；
- 以下情况弹 toast 并带「打开所在位置」：从模板新建、AI 另存、新建到了当前视图看不到的位置。

### 5.7 同步中心

- 点「立即同步」后**弹层不关**：按钮显示 `loading`，完成后显示结果（✓ 推送 2 条 / 已是最新 / 失败原因 + 重试）。
- `handleSyncNow`（App.tsx:726-743）补上 try/catch；手动同步遇到 noop（没有改动）时提示「已是最新」。
- 同步状态的颜色和小工具、图标栏圆点保持一致（v2 第 3.1 节的规则）。

### 5.8 专注模式

- 进入时屏幕中上方显示 2s 提示条「已进入专注模式 · Esc 退出 · 鼠标移到顶部显示工具栏」（每次启动应用只提示一次）。
- 顶部悬浮条里的「段落聚焦」「打字机滚动」改用 `Button sm pressed`；「退出专注」按钮带快捷键提示。

### 5.9 拖拽反馈

- 拖到收起的文件夹上停留 600ms 后自动展开。
- 多选拖拽时用 `setDragImage` 显示一个小卡片「N 篇笔记」。
- 拖到列表上下边缘 40px 内时自动滚动。
- 放下的目标高亮：`bg-accent-soft` + 1px `accent` 虚线描边。
- 拖拽中按 Esc 取消。

### 5.10 首页细节

- 标题 `text-[28px]` 改成 `text-display`。
- 加载失败时**只显示横幅**（「加载失败 · 重试」），不再同时弹 toast。
- 待办列表用 `Checkbox` 组件；卡片右上角的 IconButton 带上快捷键提示。

### 5.11 快捷键冲突的处理

`Mod+Shift+T` 目前是「模板库」。改为：`Mod+Shift+T` = 重新打开刚关闭的标签页（和浏览器习惯一致），「模板库」改为 `Mod+Alt+T`。两处都要同步更新 `shortcuts.ts`、命令面板、帮助文档和快捷键速查。

---

## 6. 桌面小工具重做（第 6 阶段）

效果图：`docs/design/v4/widget.jpg`

### 6.1 先修 bug（P0）

| 问题 | 位置 | 修法 |
|---|---|---|
| 5 分钟休息被记成专注，5 分钟的专注又被当成休息 | `src/main/index.ts:438/453`；DesktopWidget:1272/1323 | 在 `FocusTimerState` 里加 `kind: 'focus' \| 'break'`，开始计时时写入。提示文案和是否写日志都只看 `kind`；**只有 `kind==='focus'` 才写日记** |
| macOS 上关小工具会把主窗口藏掉 | `src/main/index.ts:1066-1075` | 删掉 `mainWindow.hide()`。只有当小工具是当前唯一可见的窗口时，才调用 `app.hide()` |
| 每次打开都闪空状态和浅色主题 | DesktopWidget:96/145-157/1037-1043；main:1076 | ① 主题通过 URL query（`?theme=dark&accent=indigo`）或 preload 同步注入，首帧就是正确主题；② 加 `loading` 状态，用 Skeleton 占位；③ 关闭时只 `hide()`，空闲 5 分钟后才 `destroy()` |

### 6.2 再修体验问题（P1）

| 问题 | 修法 |
|---|---|
| 专注时每秒查一次数据库（托盘刷新菜单） | 托盘每秒只调用 `setTitle`；角标数量缓存起来，有变化时才重建菜单 |
| 渲染端有两个 1s 定时器，过期的提醒也一直按秒刷新 | 合并成一个 ticker：有专注计时或 24 小时内**未过期**的提醒时 1s 一跳，否则 60s；过期的提醒不参与秒级刷新。`ReminderCardRow` 加 `React.memo` |
| 迷你条和完整面板切换时会闪 | 先等 `setWidgetCompact` 返回（窗口尺寸已经调整好），再切换布局；切换期间内容做 120ms 淡出淡入。Windows 上不依赖 `setBounds` 动画 |
| Windows 下圆角外面露出方形底色 | Windows 上窗口设 `transparent: true` + `backgroundColor: '#00000000'`；如果透明窗口有兼容问题，就让内容去掉外圆角、交给系统窗口。底色从应用主题推导，不读系统主题 |
| 删除提醒没有撤销；「稍后」在请求完成前就提示成功 | 删除后 toast「已删除 · 撤销」；所有操作都 `await` 完成后再提示，失败显示 error 样式 |
| 新建提醒、保存闪念失败时没有提示；加载数据时吞掉异常 | 都加 try/catch 和错误提示；列表加载失败显示「加载失败 · 重试」 |
| 全局快捷键注册失败也不提示 | 检查 `globalShortcut.register()` 的返回值，结果放进 `WidgetState.shortcutOk`；注册失败时在设置里提示「快捷键被占用」，并允许改成别的组合 |
| 拔掉显示器后窗口可能跑到屏幕外 | 监听 `screen` 的 `display-removed` / `display-metrics-changed`，把窗口挪回可见区域 |
| 专注时长上限不一致（±按钮最多 120，主进程允许 180） | 统一为 180 |
| 计时进行中点「重置」没有确认 | 运行中点「重置」时，按钮变成「再点一次确认」（2s 内有效） |
| 暂停后迷你条上看不到专注状态 | 暂停时也显示「⏸ 12:34」和继续按钮 |
| 「已完成 (N)」统计的是全部历史，和今日进度条对不上 | 只列今天完成的；历史记录放到「查看全部」里 |

### 6.3 窗口的三种形态

| 形态 | 尺寸 | 内容 |
|---|---|---|
| 迷你条 | 288×44，`rounded-xl` | 左侧状态点 + 一行状态（优先级：专注中 > 有到期提醒 > 下一条提醒 > 待办数）；右侧最多 3 个 `IconButton xs`（专注开始/暂停、展开、关闭）；双击展开；整条可以拖动 |
| 面板 | 默认 380×560，最小 340×420，最大 480×760 | 见 6.4 |
| 托盘弹层 | 和面板一样 | 从托盘图标打开时贴在图标下方，**窗口失焦时自动隐藏**（类似 macOS 菜单栏应用）；置顶开启时不自动隐藏 |

### 6.4 面板布局（从上到下）

1. **顶栏 44px（可拖动）**：日期（headline 15）+ 到期数量的红色 `TagPill`；右侧 4 个 `IconButton sm`：置顶（开启时 active）、设置、缩成迷你条、`CloseButton`。
2. **`SegmentedControl md fullWidth`**：「待办 · 闪念 · 专注」；专注运行中时，第三项显示剩余时间（`tabular-nums`）。
3. **待办页**：
   - 输入卡片（`Card`，内边距 10px）：输入框占位「明天下午3点 提交周报」；识别出的时间显示成 `accent-soft` 胶囊（点击可改，× 可以取消识别）；右下角 [`Button sm plain` 详情] [`Button sm primary` 添加]；回车添加，`Mod+↵` 打开详情。
   - 列表按「已到期 / 今天 / 明天 / 以后」分组（组标题 caption 11/600 `text-tertiary`）；每行 `rounded-lg`、内边距 `10px 12px`、左边是 `Checkbox` 样式的圆形勾选；时间状态：已到期 `danger` 胶囊，5 分钟内到期 `warning` 胶囊「还剩 N 分钟」，其他是灰色时间；悬停或键盘聚焦时出现 3 个 `IconButton xs`（稍后 ▾ / 编辑 / 删除）。
   - 底部：今日进度条（高 4px）+「今日完成 2/5」。
4. **闪念页**：多行输入框 `TextArea autoGrow`；回车追加到今日日记，`Shift+↵` 换行；下面倒序列出今天的闪念（时间 + 文本），悬停显示 复制 / 在日记中打开。
5. **专注页**：
   - 中间是环形进度（直径 168px，线宽 8，`accent`）+ 数字（`text-display`，`tabular-nums`）+ 状态文字（「专注中 · 第 3 个番茄」/「休息中」/「已暂停」）；
   - 按钮：[secondary 重置] [primary 开始/暂停] [secondary 跳过]；
   - 时长预设 `SegmentedControl sm`：25/5 · 50/10 · 自定义；
   - 今日统计卡：「今日专注 75 分钟 · 3 个番茄」；
   - `Switch`：「结束后写入今日日记」。
6. **删掉常驻的快捷键底栏**，快捷键说明放进设置和空状态。
7. **空状态**用 `EmptyState`：待办「今天没有待办 ✓」+ 一个主按钮；闪念「记下第一条闪念」。「测试弹窗通知」按钮只放在设置里。
8. **设置**（齿轮打开，在面板内滑入）：通知开关（用 `Switch`）、全局快捷键、默认打开的页签、失焦自动隐藏、开机启动（如果已有）。

### 6.5 小工具的键盘操作

| 快捷键 | 功能 |
|---|---|
| `Alt+Shift+Space`（全局，沿用） | 显示 / 隐藏小工具 |
| `Mod+1/2/3` | 切换页签（沿用） |
| `Mod+N` | 聚焦待办输入框 |
| `Space`（焦点不在输入框时） | 专注 开始 / 暂停 |
| `Mod+Shift+M` | 切换迷你条 |
| `Mod+Shift+P` | 切换置顶 |
| `Esc` | 按顺序：关闭弹层 → 关闭设置 → 输入框失焦 → 隐藏窗口 |

### 6.6 组件化

把 `DesktopWidget.tsx` 拆成 `components/widget/` 目录：`WidgetShell`、`WidgetMiniBar`、`WidgetTodos`、`WidgetMemos`、`WidgetFocus`、`WidgetSettings`、`ReminderRow`。每个文件不超过 400 行。小工具入口（`main.tsx` 里的分支）也要包上 `ToastProvider` 和 `TooltipProvider`（如果有），并且读取 `mv:accent` / `mv:density`，和主窗口保持一致。

### 6.7 主进程改动清单（只允许这些）

1. `FocusTimerState.kind`，以及据此判断提示文案和日志的逻辑；
2. 关闭小工具时去掉 `mainWindow.hide()`；关闭改成 `hide()` + 5 分钟空闲后销毁；
3. 托盘计时只调用 `setTitle`，角标数量缓存；
4. 全局快捷键注册结果写进 `WidgetState`；
5. 监听显示器变化，把窗口挪回可见区域；
6. Windows 上透明窗口，以及按应用主题设置底色；
7. 专注时长上限统一为 180；
8. 托盘弹层模式下失焦自动隐藏；
9. 菜单「实际大小」改成 `Mod+Shift+0`（见 5.1）。

需要新增的测试：`kind` 的判断逻辑（专注 5 分钟、休息 5 分钟、专注 25 分钟各一个用例），放进现有的 `tests/` 里。

---

## 7. 文件迁移清单（按工作量排序）

| 文件 | 主要工作 |
|---|---|
| `DesktopWidget.tsx` | 按第 6 节拆分重做（43 个原生按钮全部替换） |
| `JsonToolModal.tsx` | 30 个原生按钮；手写分段 → SegmentedControl；查找栏 → ToolbarGroup + IconButton xs；`text-[11px]` 19 处；标签页关闭 → TabCloseButton；改用 PluginSheet |
| `RichMarkdownEditor.tsx` | 28 个原生按钮（查找栏、编辑器内弹层）；WikiPrompt → Sheet；主按钮改 primary |
| `richExtensions.tsx` | 25 个原生按钮（代码块头部、公式、Mermaid、图片浮动条、折叠块）→ Button sm/xs、IconButton xs、ToolbarGroup |
| `TemplateModal.tsx` | 74 处透明度写法（修完 config 后自动生效，需要逐处检查视觉）；`rounded-xs` |
| `PluginCenterModal.tsx` | 19 处自定义圆角；原生 select；分段 → SegmentedControl；主按钮改 primary |
| `AiAssistantPanel.tsx` | 17 个原生按钮；快捷标签 → FilterChip；`shadow-xs` / `rounded-xs` |
| `SmartTimePicker.tsx` | 14 个原生按钮；`text-[19px]` → title/headline；分段 → SegmentedControl |
| `ReminderEditorSheet.tsx` | 改成 Sheet；底部按钮 → Button md；时间弹层 → Popover |
| `EditorFooter.tsx` | 全部换成 Button xs plain；删掉实心 accent |
| `NoteListPanel.tsx` | listbox 语义 + 键盘光标；悬停操作的焦点兜底；右键菜单 → buildNoteMenu；拖拽反馈 |
| `NoteTabsBar.tsx` | roving tabindex；TabCloseButton；IconButton xs |
| `SqlEscapePluginModal` / `DevToolboxPluginModal` / `WebToolPluginModal` / `TransformPluginRunnerModal` | PluginSheet；原生 select、checkbox → 组件；⌘↵ |
| `HomeDashboard.tsx` | Checkbox、Button link、`text-display`、热力图改成 button |
| `FloatingAlertBanner` / `Toast` / `Tooltip` / `QuickSearchModal` / `SettingsModal` / `InspectorPanel` / `DailyHubModal` / `VaultInsightsModal` | CloseButton、FilterChip、token 字号 |
| `index.css` / `workspace.css` / `tokens.css` | `tokens.css` 第 312 行以后的组件样式挪到 `styles/components.css`，动效挪到 `styles/motion.css`；合并重复的 `.mv-tree-item`、`.mv-rich-scroll` 和勾选动画（统一 120ms）；删掉强改 IconButton 尺寸的覆盖样式 |

---

## 8. 守护：防止以后再乱（第 8 阶段，必做）

新增 `tests/ui-conventions.test.ts`，扫描 `src/renderer/src/**/*.tsx`（`ui/` 目录可以例外），出现下面的写法就让测试失败，并输出文件和行号：

| 规则 | 正则（示意） |
|---|---|
| 禁止自定义字号 | `/\btext-\[\d+(\.\d+)?px\]/` |
| 禁止自定义圆角 | `/\brounded(-[a-z]+)?-\[\d+px\]/`、`/\brounded(?=[\s"'\`])/`（裸写 `rounded`） |
| 禁止 `rounded-2xl` | `/\brounded-2xl\b/` |
| 禁止自定义 z-index | `/\bz-\[\d+\]/` |
| 禁止 TSX 里写 hex 颜色 | `/#[0-9a-fA-F]{6}\b/`（标签色板文件 `tagColor.ts` 例外） |
| 线宽只能是 1.75 或 2 | `/strokeWidth=\{(?!1\.75\}|2\})/` |
| 禁止 `transition-all` | `/\btransition-all\b/` |
| 禁止 `text-white`（深色底上的文字） | `/\btext-white\b/`（destructive 按钮在 `ui/` 里，不受影响） |
| 原生 button 不能带视觉样式 | 匹配 `<button` 且 `className` 里含 `bg-` 或 `rounded-`，不在 `ui/` 目录、也不在白名单（复合列表行）里 |
| 透明度只能用标准刻度 | `/\/(\d+)\b/` 捕获到的数字必须在 `{5,10,15,20,25,30,40,50,60,70,75,80,90,95}` 里 |
| 禁止原生 select | `/<select\b/` |

- 测试里放一个白名单数组，迁移期间可以临时豁免；**第 9 阶段结束时白名单必须为空**（复合列表行那条除外）。
- 另外加一个构建后的检查脚本 `scripts/check-css.mjs`：在构建产物里确认 `.bg-accent\/15`、`.border-separator-strong\/90` 存在，防止透明度写法再次失效；接进 `npm test`。

---

## 9. 实施顺序（每个阶段单独提交）

1. **Token 地基**：2.1–2.5（修颜色透明度、补缺失的类、z-index、时长、焦点环、`Icon` 组件）。→ 构建后检查透明度类已经生成；浅色、深色各截一张图对比，确认边框和遮罩恢复正常。
2. **按钮体系**：Button / IconButton 改造，新增 CloseButton、TabCloseButton、FilterChip、ToolbarGroup。
3. **表单与浮层**：TextField 改成 32px；新增 TextArea、SearchField、Checkbox、Slider；Sheet 5 档宽度、footer 插槽、alertdialog；PluginSheet；菜单行统一；Toast 和 Tooltip。
4. **批量迁移**：按第 7 节的清单逐个文件替换（建议每 2–3 个文件提交一次）。
5. **操作体验**：5.1 快捷键中心 → 5.2 键盘 → 5.3 撤销 → 5.4 记住位置 → 5.5 右键菜单 → 5.6–5.11。
6. **桌面小工具**：先 6.1（P0）→ 6.2 → 6.3–6.6 组件化重做。
7. **CSS 分层整理**：拆出 components.css 和 motion.css，合并重复规则。
8. **守护测试**：第 8 节；清空白名单。
9. **回归**：`npm run typecheck && npm test && npm run build`；按第 10 节逐条手动检查；6 种强调色 × 浅色/深色各看一遍主界面和小工具。

---

## 10. 验收清单

**地基**
- [ ] 构建产物里能找到 `.bg-accent\/15`、`.border-separator-strong\/90`、`.ring-accent\/40`；深色模式下没有发亮的浅灰描边；所有弹窗的遮罩都会变暗
- [ ] 切换任意强调色后，焦点环也跟着变色
- [ ] 代码里搜不到 `rounded-xs` 失效、`shadow-xs` 失效、`text-[Npx]`、`z-[NN]`、`transition-all`

**按钮与控件**
- [ ] 全应用只有一种主按钮颜色（ink）；实心 accent 只出现在复选框、进度条、开关上
- [ ] 所有关闭按钮外观一致（28px、16px 的 X、悬停不变红），并且都有「关闭 Esc」提示
- [ ] 同一条工具栏里的按钮高度、圆角、字号一致；输入框、下拉框、按钮放在同一行时上下对齐（都是 32px 或都是 28px）
- [ ] 按 Tab 遍历主界面：每个可以聚焦的元素都只有一个清楚的焦点环；悬停才出现的操作在键盘聚焦时也会出现
- [ ] 按钮按下有缩放过渡，不会「跳」一下；开启「减少动态效果」后不缩放（包括弹窗里和小工具里的按钮）

**浮层**
- [ ] ReminderEditor、WikiPrompt、Lightbox 都有焦点陷阱，Esc 关闭后焦点回到原来的位置
- [ ] 在提醒弹窗里触发确认框时，确认框在最上层；Tooltip 不会被任何弹层盖住
- [ ] 切换不同插件工具时，窗口大小不跳；每个工具的 `⌘↵` 都执行主操作

**体验**
- [ ] `Mod+0` 回首页，不会触发缩放复位；弹窗打开时全局快捷键不会穿透到背景
- [ ] 快捷键速查面板里能看到所有实际生效的快捷键（包括插件和小工具）
- [ ] 只用键盘可以完成：在列表里移动 → 打开右键菜单（Shift+F10）→ 固定 → 移到废纸篓 → `Mod+Z` 撤销
- [ ] 删除当前笔记后选中相邻的那条；撤销后笔记、标签页、前进后退历史都恢复
- [ ] 在 A、B 两篇笔记之间来回切换，滚动位置和光标都能保留
- [ ] 所有地方都叫「固定」，不再出现「置顶」；多选后右键弹出批量菜单
- [ ] 同步中心点「立即同步」后弹层不关，能看到进度和结果；没有改动时提示「已是最新」

**小工具**
- [ ] 5 分钟的休息结束后不写日记；5 分钟的专注结束后正常写日记，提示文案也正确
- [ ] macOS 上从全局快捷键打开小工具，再关掉，主窗口不会消失
- [ ] 打开小工具时首帧就是正确的主题和强调色，不闪空状态
- [ ] 迷你条和面板切换不闪；Windows 下圆角外没有方形底色
- [ ] 删除提醒可以撤销；操作失败有错误提示
- [ ] 专注期间 CPU 占用明显下降（托盘不再每秒查数据库）
- [ ] 小工具所有按钮、页签、开关都来自组件库，外观和主窗口一致

**守护**
- [ ] `tests/ui-conventions.test.ts` 通过，白名单为空（复合列表行除外）
- [ ] `npm run typecheck`、`npm test`、`npm run build` 全部通过

---

## 11. 不要做的事

- 不加新的大功能，不改数据库结构和同步合并逻辑
- 主进程只能做 6.7 列出的改动
- 不重写 AiAssistantPanel、RichMarkdownEditor 的核心逻辑，只替换里面的按钮、弹层和样式
- 不删除任何现有功能，只统一外观和行为
- 不引入新的 UI 库
