# MarkVault 工程架构、设计规范与协作指南（对内文档）

> 本文档面向项目维护者、贡献者及 AI 编程助手，系统说明 MarkVault 的技术架构、内存管理、扩展性约定、UI/交互设计规范与真机验收流程。对外开源展示说明请见 [`README.md`](./README.md)，本地 macOS 打包与窗口快捷键强制规则同步见 [`AGENTS.md`](./AGENTS.md)。

---

## 1. 系统架构

MarkVault 采用 **Electron 主进程 + 隔离预加载桥 + 多窗口 React 渲染层 + 纯 TypeScript 共享域层 + 轻量原生辅助进程** 的五层解耦架构：

```mermaid
flowchart TB
  subgraph Renderer["Renderer Layer (React 19 + TypeScript + Tailwind)"]
    MainUI["Main Workspace (Home / TipTap Rich / CodeMirror Split / AI / Settings)"]
    WidgetUI["Desktop Floating Widget (Todos / Memos / Focus / Compact Mini Bar)"]
    PluginUI["Standalone Plugin Windows (Independent BrowserWindows)"]
    WebTool["Isolated WebContentsView (persist:markvault-web-tools)"]
  end

  subgraph Preload["Preload Bridge (contextIsolation: true, nodeIntegration: false)"]
    API["Typed window.api IPC Surface (src/preload/index.ts)"]
  end

  subgraph Main["Main Process (Electron + Node.js)"]
    Orchestrator["Window Lifecycle, Shortcuts & IPC Router (src/main/index.ts)"]
    DB["SQLite WAL + FTS5 Store (core/database.ts)"]
    Sync["Git Sync Pipeline (sync/writeGate.ts + syncWorker.ts + sqliteMerger.ts)"]
    Memory["MemoryManager & Policy Profiles (core/memoryManager.ts)"]
    NetGuard["Zero-Telemetry NetworkGuard (core/networkGuard.ts)"]
    PluginSvc["Plugin Services (PluginStore / Screenshot / OCR / Clipboard / FolderSearch / ScriptRunner)"]
  end

  subgraph Shared["Shared Pure Domain Layer (src/shared/)"]
    PureLogic["Types / NaturalTime / ReminderSchedule / NoteHtml / FastRunners / AI Prompt Assembly"]
  end

  subgraph Native["Native Helpers (macOS Swift)"]
    HotkeyTap["markvault-hotkey-tap (CGEventTap)"]
    VisionOCR["markvault-ocr (Apple Vision)"]
  end

  MainUI --> API
  WidgetUI --> API
  PluginUI --> API
  API --> Orchestrator
  Orchestrator --> DB
  Orchestrator --> Sync
  Orchestrator --> Memory
  Orchestrator --> NetGuard
  Orchestrator --> PluginSvc
  Orchestrator --> WebTool
  PluginSvc --> HotkeyTap
  PluginSvc --> VisionOCR
  Main -.-> PureLogic
  Renderer -.-> PureLogic
```

### 1.1 目录结构与职责边界

| 目录 / 文件 | 职责与边界约束 |
| --- | --- |
| `src/main/bootstrap.ts` | Ed25519 热更新覆盖层引导与启动入口 |
| `src/main/index.ts` | 窗口编排（主窗 / 桌面小工具 / 独立插件窗 / 提醒浮窗）、IPC 路由与托盘管理 |
| `src/main/core/` | 核心持久化与系统服务：`database.ts`（SQLite WAL + FTS5）、`configStore.ts`、`memoryManager.ts`、`networkGuard.ts`、`globalShortcutManager.ts`、`windowTogglePolicy.ts`、`sqliteMerger.ts`、`converter.ts`、`aiService.ts`、`updateService.ts` |
| `src/main/sync/` | 数据同步子系统：`writeGate.ts`（写锁屏障）、`pipeline.ts`（二阶段合并流水线）、`syncWorker.ts`（独立子进程避免阻塞主线程）、`scheduler.ts` |
| `src/main/plugins/` | 插件宿主与系统能力：`pluginStore.ts`、`webToolView.ts`、`scriptRunner.ts`、`screenshotService.ts`、`clipboardHistoryService.ts`、`folderSearchService.ts`、`workbenchService.ts` |
| `src/preload/index.ts` | 唯一受控的渲染通信契约，严格禁用 `nodeIntegration`，向渲染端暴露强类型 `window.api` |
| `src/renderer/src/ui/` | 设计系统原子原语（`Button`、`IconButton`、`DropdownSelect`、`PortalMenu`、`Sheet`、`PluginSheet`、`Toast`、`Switch`、`TagPill` 等） |
| `src/renderer/src/components/` | 业务视图：编辑器（`editor/`）、工作台首页（`home/`）、桌面小工具（`widget/`）、AI 助手（`ai/`）、内置工作台插件（`workbench/`） |
| `src/renderer/src/utils/` | 渲染纯逻辑与工具算法：`officeRichPaste.ts`、`smartTablePaste.ts`、`everydayTools.ts`、`prefs.ts`、`cacheRegistry.ts`、`boundedCache.ts` |
| `src/shared/` | **零 Electron / DOM 依赖的纯 TypeScript 域逻辑**，主进程、渲染进程与 Vitest 单测直接复用 |
| `native/mac/` | macOS 轻量 Swift 原生助手（`CGEventTap` 全局快捷键拦截与离线 Apple Vision OCR） |
| `scripts/` | 样式与运行时依赖门禁（`check-css.mjs`）、热更新打包（`build-hot-update.mjs`）、macOS 固定证书签名（`sign-mac-local.mjs`）、桌面端回归脚本 |
| `tests/` | Vitest 单元测试与契约守门测试（100+ 文件 / 650+ 用例，覆盖同步竞态、数据安全、UI 规范、内存策略、插件沙箱与剪贴板解析） |

### 1.2 核心数据安全不变量
1. **WriteGate + 二阶段三方 SQLite 合并**：本地写操作与后台 Git 同步严格互斥；拉取远端变更后先做三方实体合并再推送，同一笔记并发冲突必须保留双方正文并生成带 `conflict_source_id` 的 `[冲突副本]`，**严禁静默覆盖**。
2. **默认零后台外联**：全部网络流量受 `networkGuard.ts` 审计与严格离线模式约束；仅在用户显式触发同步、AI 对话、检查更新或打开在线 Web 工具时才允许外联。
3. **凭据与仓库彻底隔离**：Git Token 与 AI API Key 经 `safeStorage`（macOS 钥匙串 / Windows DPAPI）加密存于系统用户数据目录，绝不写入笔记仓库。

---

## 2. 内存管理与性能约定

针对 Electron 应用长期驻留易膨胀的问题，项目在主进程与渲染进程间建立了**可观测、可分级、可主动释放**的内存治理体系（核心代码：`src/main/core/memoryManager.ts`、`src/main/index.ts`、`src/renderer/src/utils/cacheRegistry.ts`）：

### 2.1 三档内存策略（用户可调，默认 `balanced`）

| 策略 | 预警 / 自动裁剪 / 高压 / 临界阈值 | 后台静置裁剪延迟 | SyncWorker 空闲退场 | 适用场景 |
| --- | --- | --- | --- | --- |
| **`eco`（省内存）** | 320 / 420 / 560 / 720 MB | 25 秒 | 15 秒 | 8 GB 内存轻薄本、低占用常驻 |
| **`balanced`（均衡 · 默认）** | 450 / 620 / 750 / 960 MB | 60 秒 | 45 秒 | 绝大多数日常办公与开发 |
| **`performance`（性能优先）** | 600 / 850 / 1050 / 1350 MB | 3 分钟 | 90 秒 | 16 GB+ 大内存、高频工具秒开 |

- **历史保留与内存策略解耦**：`HistoryRetentionConfig`（截图历史上限与剪贴板历史上限）独立持久化，切换内存策略**绝不能静默清空或缩减用户已有历史记录**。
- **有界缓存 + 联动裁剪**：渲染端任何可能随使用时长增长的缓存，必须基于 `BoundedCache` 并通过 `registerMemoryCache()` 注册，响应主进程 `app:memory-trim` 指令协同释放。

### 2.2 独立窗口与在线 Web 进程生命周期
- **独立插件窗口隔离**：每个独立插件拥有独立窗口互不顶替；仅回收隐藏态且非保活、非高频的空闲窗口槽位（受 `MAX_STANDALONE_PLUGIN_WINDOWS` 约束）。
- **在线 Web 工具「禁止静默预热 + 默认即关即释 + 按需保活」**：
  - 每个 `WebToolView`（`WebContentsView`）会独占一个 Chromium 渲染进程（约 150–400 MB）。因此 **严禁对 `kind === 'web-tool'` 插件做频繁列表预热或悬停预热**。
  - 点击 `×`、`⌘W` 或再次触发同插件快捷键时，**默认立即销毁 `WebToolView` 与宿主窗口**，瞬间清零网页进程内存；登录 Cookie 保留在持久化分区 `persist:markvault-web-tools`，重开无需重新登录。
  - 高频网页（如 ERP/翻译）支持在地址栏点亮 **闪电图标（后台保活）**，按插件 ID 持久化到 `configStore.webToolKeepAliveIds`；保活期间点 `×` 仅隐藏秒开，并显式暴露 **电源图标 / `⌘⇧W` / 首页与插件中心右键「彻底关闭网页（释放内存）」 / 内存管理页「关闭在线 Web（N）」** 四条随时释放通道。

### 2.3 主链路性能红线
- **高频纯转换零沙箱延迟**：官方高频转换插件（如 Excel 转 SQL INSERT、文本清洗、格式互转）走 `src/shared/officialBatch1FastRunner.ts` 同步直跑通道，避免为纯字符串转换冷启 Node `vm` 沙箱产生明显卡顿。
- **大数据量视图自动降级**：`CodeBlockViewer` 面对超大输出自动切换轻量纯文本渲染模式，防止高亮 DOM 膨胀拖垮交互。
- **解析与粘贴上限保护**：表格与 Office 剪贴板解析强制保护上限（`≤ 100` 列、`≤ 50,000` 单元格），超限时平滑回退原文本并提示分批粘贴。

---

## 3. 扩展性与插件体系约定

### 3.1 四类插件分层模型

| 类型 (`kind`) | 运行载体 | 典型用途 | 安全与性能约定 |
| --- | --- | --- | --- |
| **`builtin-ui`** | 独立懒加载 React 工作台组件 | 截图贴图、OCR、剪贴板、本地文件搜索、JSON/SQL/API/日志工作台 | 按需拆包，支持跨插件 Handoff 与一键「问 AI」 |
| **`transform`** | 声明式步骤流水线 | 去重、SQL IN 转义、格式互转、脱敏清洗 | 零脚本权限，纯函数确定性转换 |
| **`script`** | Boop 兼容 JS 沙箱（`scriptRunner.ts`） | 自定义脚本与社区脚本 | 沙箱隔离 + 超时中断 + 取消令牌；官方高频脚本走快速直跑通道 |
| **`web-tool`** | 隔离 `WebContentsView`（`webToolView.ts`） | ERP、白板、开发手册、常用在线工具 | 独立 Session、受 `networkGuard` 管控、默认即关即释内存 |

### 3.2 扩展与选品约定
- **升级冲突隔离**：官方插件升级由 `officialPluginUpgrades.ts` 检测，若用户修改过官方插件，必须提供「保留自定义 / 另存副本 / 替换为新版」选择，绝不静默覆盖用户定制。
- **统一写回与流转协议**：所有插件复用 `pluginWriteback.ts`（写回前校验目标笔记是否切换、删除或加锁）和 `PluginHandoffPayload`（跨工具直通与「问 AI」）。
- **富文本与 Office 粘贴统一管线**（`src/renderer/src/utils/officeRichPaste.ts`）：
  - 统一处理剪贴板优先级（区分纯截图与 Excel/Word 附带的合成 `image/png` 预览图）、IDE/原始 Markdown 源码识别（VS Code / Antigravity / IntelliJ `<pre>` / 聊天原始 `.md` 直接走 Markdown 解析，非 Markdown 代码保持代码块）、Word 嵌套 `MsoListParagraph` 重建、Google Docs 假粗体解包、Excel `colspan`/`rowspan` 二维网格展开与 1×1 单格解包，以及内嵌 `data:image` 自动保存至 `assets/`。
  - 所见即所得与源码/分栏编辑器共享同一套解析契约，保证往返一致。
- **功能选品准入标准**：
  - 优先沉淀 **同时覆盖 IT 与非 IT 场景的高频刚需功能**，拒绝低频炫技堆砌。
  - 默认离线本地优先；市场卡片保持清爽简洁，不展示作者名等无关干扰字段。

---

## 4. UI 设计原则与强制开发规范

### 4.1 自动化代码与样式门禁（构建与单测强制拦截）
以下规则由 `tests/ui-conventions.test.ts` 与 `scripts/check-css.mjs` 强制守门：

1. **必须使用共享 UI 原语**（`src/renderer/src/ui/`）：
   - 禁止裸写 `<select>` → 统一使用 `DropdownSelect`。
   - 禁止用带 `bg-*` / `rounded-*` 的原生 `<button>` 做动作按钮 → 统一使用 `Button` / `IconButton` / `FilterChip`；列表复合行需显式标注 `data-composite-row` 或语义 `role`。
2. **严格使用语义 Token**：
   - 禁止硬编码 `#xxxxxx` 十六进制色值、`text-white`、`text-[Npx]`、`rounded-[Npx]`、`rounded-2xl`、`z-[N]` 与 `transition-all`（必须具名过渡属性）。
   - 透明度仅允许标准档位（`5/10/15/20/25/30/40/50/60/70/75/80/90/95`），由 `check-css.mjs` 验证 `color-mix()` 编译结果。
   - 图标描边统一 `strokeWidth={1.75}` 或 `2`。
3. **纯域逻辑下沉 & 打包依赖校验**：
   - 纯算法/规则优先落到 `src/shared/` 或独立无副作用 `utils/`，确保无 Electron 也可跑毫秒级 Vitest 单测。
   - `check-css.mjs --built` 扫描 `out/main` 与 `out/preload`，禁止生产包运行时依赖未声明在 `package.json` `dependencies` 中的包。
4. **跨窗口自销毁 IPC 防竞态**：
   - 当渲染进程通过 `ipcRenderer.invoke` 请求销毁自身窗口（如 `plugin-window:close`、`web-tool:destroy`）或在 `before-input-event` 内触发销毁时，主进程必须先完成返回或通过 `setImmediate(() => destroyStandalonePluginWindow(...))` 延后一个 tick 销毁，避免 `Render frame was disposed` 或 Chromium 输入路由重入异常。

### 4.2 设计审美与体验原则（实战打磨沉淀）
- **审美克制、去 AI 味、低打扰**：
  - **Toast 克制短时**：拒绝提示过多、停留过长；常规操作靠就地视觉反馈完成，不打断用户心流。
  - **文案精炼说人话**：去除冗长解释与浓重「AI 腔」（输入框占位符、副标题、空状态与菜单项力求自然简短）。
  - **指引只给隐蔽交互**：一眼直观可见的控件不加冗余气泡指引；仅对右键菜单、拖拽排序、多选管理、快捷键等隐蔽交互给出克制的微提示。
  - **状态记忆**：用户常用的展开/收起（首页工作台、侧栏、插件面板、AI 面板、桌面小工具、保活开关）必须持久化记忆，避免每次重新操作。
  - **高频列表操作闭环**：待办/提醒/插件卡片等高频列表同时具备「悬停轻操作 + 完整右键菜单 + 多选批量操作（支持 `⌘/Ctrl+点`、`Shift+连选`）+ 一键撤销」，平时保持视觉干净留白。
  - **细节手感**：滚动条静置细线零布局抖动、悬停适度加粗便于抓握（`.mv-thin-scroll`：`3px → 5px → 9px`）；桌面迷你条保持紧凑（`308 × 36`）不遮挡主工作区。
- **人机窗口与快捷键人体工学**（同步见 [`AGENTS.md`](./AGENTS.md)）：
  - 窗口被其他应用遮挡时，重复按全局快捷键**必须先前置聚焦，绝不直接关闭**。
  - 独立插件与桌面悬浮小工具仅在「顶层可见（已聚焦或已置顶）**且**鼠标在窗口范围内（含剪贴板 18px 偏移容差）」时，重复按快捷键才关闭；否则重新聚焦或定位到鼠标当前屏幕。
  - 可折叠悬浮窗（如迷你条）隐藏前先展开。

---

## 5. AI 协作开发与真机验收 SOP

以下工作法沉淀自项目多轮迭代实践，建议人类开发者与 AI 助手共同严格执行：

### 5.1 四步协作闭环
1. **复杂交互先对齐方案，再动手写码**：
   - 涉及核心交互取舍（如在线 Web 关闭策略、窗口焦点流转、数据结构演进）时，先查清真实代码现状，给出 2–3 套利弊清晰的简洁方案与首选推荐，确认后再实施。
2. **真机全链路精准走查，不图快、只求准**：
   - 不要仅靠静态审查或单元测试就判定体验达标；遇到大块改动或版本收口时，在真实 Electron 环境与真实本地库中逐页、逐功能实际操作并截屏肉眼核验。
   - 始终站在**真实人类操作习惯**而非 AI 假设去发现痛点；先集中记录体验问题出报告，再按优先级分批优化。
3. **体验自检六问（每次改动前/后复核）**：
   - 提示是不是太多、停留太久？
   - 占位符与说明文案是不是太啰嗦、太 AI 化？
   - 布局有没有错位、截断、拥挤或多余留白？
   - 用户的展开/收起、保活等常用状态记住没有？
   - 高频列表有没有右键菜单、快捷删除、多选批量删除与一键撤销？
   - 新增窗口/网页/缓存会不会常驻占内存、关不干净？
4. **交付验证与 macOS 本地固定签名重装**：
   - 每次交付前必须满足：`npm run build` 零报错 + `npm test` 100% 通过 + 关键界面真机运行及截图核验。
   - 推送至 `origin/main` 后，按 [`AGENTS.md`](./AGENTS.md) 强制规则自动执行 macOS 本地单架构固定证书重装流：退出旧进程 → `npm run install:mac`（永久 `MarkVault Local Dev` 证书签名，保留系统屏幕录制与辅助功能 TCC 权限）→ `rm -rf dist` → 启动 `/Applications/MarkVault.app` → 校验 `codesign -d --requirements -`（无 ad-hoc `cdhash`）与进程存活。

---

## 6. 本地开发、测试与发布命令

环境要求：Node.js `>= 22 LTS`、Git（macOS 构建 Swift 原生辅助程序需安装 Xcode Command Line Tools）。

```bash
npm install                   # 安装依赖
npm run dev                   # 启动本地开发模式
npm run typecheck             # 主进程 + 渲染进程 TypeScript 类型检查
npm test                      # 校验 CSS 门禁 + 运行全部 Vitest 单测
npm run build                 # 完整生产构建（类型检查 + 原生助手 + Vite 打包 + 依赖门禁）
npm run install:mac           # macOS 本地单架构 arm64 构建、固定证书签名并安装到 /Applications
npm run build:mac             # 打包 macOS 发行版（.dmg / .zip）
npm run build:win             # 打包 Windows 发行版（setup.exe + 绿色免安装 .zip）
npm run release:hot           # 构建 Ed25519 签名热更新包（约 4 MB）
npm run test:desktop:directory # 桌面目录访问回归脚本
npm run test:desktop:note-save # 桌面笔记保存回归脚本
npm run test:desktop:shortcuts # 桌面全局快捷键回归脚本
```
