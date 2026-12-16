# MarkVault 技术架构与开发指南

[← 返回产品主页 README](./README.md) · [系统架构](#系统架构) · [内存与性能](#内存管理与性能约定) · [插件与扩展体系](#扩展性与插件体系) · [开发与协作规范](#开发规范与人机协作约定) · [本地构建](#本地开发测试与打包)

本文档面向开发者与开源贡献者，说明 **MarkVault** 的技术架构、目录边界、内存治理、插件扩展协议及工程协作门禁。

---

## 系统架构

MarkVault 采用 **Electron 主进程 + 隔离预加载桥 + 多窗口 React 渲染层 + 纯 TypeScript 共享域层 + 跨平台轻量原生助手** 的五层解耦架构：

```mermaid
flowchart TB
  subgraph Renderer["Renderer Layer (React 19 + TypeScript + Tailwind)"]
    MainUI["Main Workspace (NavRail / Home Studio / TipTap & CodeMirror / AI Hub / Settings)"]
    WidgetUI["Desktop Overlays (Floating Widget / Sticky Notes / Screen Ruler / Capture)"]
    PluginUI["Standalone Plugin Windows & Offline AI Extension Studio"]
    WebTool["Isolated WebContentsView (persist:markvault-web-tools & local HTML)"]
  end

  subgraph Preload["Preload Bridge (contextIsolation: true, nodeIntegration: false)"]
    API["Typed window.api IPC Surface (src/preload/index.ts)"]
  end

  subgraph Main["Main Process (Electron + Node.js + Worker Threads)"]
    Orchestrator["Window Lifecycle, Shortcuts & IPC Router (src/main/index.ts)"]
    DB["SQLite WAL + FTS5 Store (core/database.ts)"]
    Sync["Git Sync Pipeline (sync/writeGate.ts + syncWorker.ts + sqliteMerger.ts)"]
    AI["Unified AI Platform (ai/aiGateway.ts + aiIndex/ + aiTools.ts + usageLedger.ts)"]
    Memory["MemoryManager & NetworkGuard (core/memoryManager.ts + networkGuard.ts)"]
    PluginSvc["Lazy Plugin Services & v2 SDK Bridge (plugins/* + diskAnalyzerWorker.ts)"]
  end

  subgraph Shared["Shared Pure Domain Layer (src/shared/)"]
    PureLogic["Types / AI Prompts & Routing / NaturalTime / FastRunners / Disk & Ledger Engines"]
  end

  subgraph Native["Native Helpers (macOS Swift & Windows PowerShell)"]
    MacNative["macOS: hotkey-tap / Apple Vision OCR / window-mgr"]
    WinNative["Windows: markvault-ocr.ps1 / markvault-window-mgr.ps1"]
  end

  MainUI --> API
  WidgetUI --> API
  PluginUI --> API
  API --> Orchestrator
  Orchestrator --> DB
  Orchestrator --> Sync
  Orchestrator --> AI
  Orchestrator --> Memory
  Orchestrator --> PluginSvc
  Orchestrator --> WebTool
  PluginSvc --> MacNative
  PluginSvc --> WinNative
  Main -.-> PureLogic
  Renderer -.-> PureLogic
```

### 目录结构与职责边界

| 目录 / 模块 | 职责与边界约束 |
| --- | --- |
| `src/main/bootstrap.ts` | 单实例锁前置校验、热更新覆盖层引导、启动健康看门狗与同步回滚兜底 |
| `src/main/index.ts` | 窗口生命周期编排（主窗 / 悬浮小工具 / 独立插件窗 / 桌面便签 / 提醒浮窗）、IPC 注册与托盘管理 |
| `src/main/core/` | 核心持久化与系统服务：`database.ts`（SQLite WAL + FTS5）、`configStore.ts`、`memoryManager.ts`、`networkGuard.ts`、`globalShortcutManager.ts`、`windowTogglePolicy.ts`、`sqliteMerger.ts`、`converter.ts`、`updateService.ts` |
| `src/main/ai/` | 统一 AI 平台核心：`aiGateway.ts`（OpenAI Chat / Responses / Anthropic / Ollama 多协议网关与并发限流）、`aiIndex/`（本地向量分块与混合检索）、`aiTools.ts`（安全 Agent 工具集）、`aiHistoryDb.ts`、`usageLedger.ts`（Token 账本）、`gitDigest.ts` |
| `src/main/sync/` | 数据同步子系统：`writeGate.ts`（写锁屏障）、`pipeline.ts`（二阶段合并流水线）、`workerClient.ts` + `syncWorker.ts`（后台 SQLite 线程，兼容热更新路径引导）、`scheduler.ts` |
| `src/main/plugins/` | 插件宿主、懒加载独立服务与安全能力桥：`pluginStore.ts`、`pluginRuntimeRegistry.ts`、`pluginSdkBridgeService.ts`（v2 宿主安全桥）、`webToolView.ts`、`localHtmlProtocol.ts`、`diskAnalyzerService.ts` + `diskAnalyzerWorker.ts`、`screenshotService.ts`、`clipboardHistoryService.ts`、`folderSearchService.ts` 等 |
| `src/preload/index.ts` | 唯一受控渲染通信契约，严格禁用 `nodeIntegration`，自动导出渲染端 `window.api` 类型 |
| `src/renderer/src/ui/` | 统一设计系统原子组件（`Button`、`IconButton`、`DropdownSelect`、`PortalMenu`、`Sheet`、`PluginSheet`、`PageGuide`、`Toast`、`Switch`、`TagPill` 等） |
| `src/renderer/src/components/` | 业务视图：编辑器（`editor/`）、首页工作台（`home/`）、AI 中心与扩展工坊（`ai/`）、桌面小工具（`widget/`）、53 款内置工作台工具（`workbench/`） |
| `src/shared/` | **零 Electron/DOM 依赖的纯 TypeScript 域逻辑**（`ai/`、`workbenchPlugins.ts`、`diskAnalyzer.ts`、`smartLedger*`、`windowManagerLayout.ts`、`naturalTime.ts` 等），主进程、渲染端与 Vitest 直接复用 |
| `native/` & `build/mac/` | 跨平台原生助手：macOS Swift（`hotkey-tap` / `ocr` / `window-mgr`）与 Windows PowerShell（`ocr.ps1` / `window-mgr.ps1`） |
| `scripts/` | 构建与质量门禁（`check-css.mjs`）、热更新签名构建（`build-hot-update.mjs`）、macOS 固定证书签名（`sign-mac-local.mjs`）与桌面自动化验证脚本 |
| `tests/` | Vitest 单元测试与契约门禁（当前 **151 个测试文件 / 1,059 条用例**，覆盖数据安全、同步竞态、热更新与依赖守卫、AI 隐私与 Agent 流程、磁盘分析、零空闲成本与 UI 规范） |

### 核心数据安全不变量
1. **WriteGate + 二阶段三方 SQLite 合并**：写操作与后台同步互斥；并发冲突必保留双方内容并生成带 `conflict_source_id` 的冲突副本，严禁静默覆盖。
2. **默认零后台外联**：全部网络出口受 `networkGuard.ts` 审计与严格离线模式约束；AI 请求与 SDK 桥默认自动脱敏敏感凭据，并屏蔽 `.env` / 密钥文件与加锁笔记。
3. **凭据与内容隔离**：敏感凭据经 `safeStorage` 加密存于用户配置目录，笔记仓库保持纯本地结构，可随时脱离软件迁移。

---

## 内存管理与性能约定

MarkVault 在主进程、后台 Worker 与渲染进程之间建立了**可观测、可分级、可主动释放**的内存治理体系（核心实现见 `src/main/core/memoryManager.ts`、`src/main/plugins/pluginRuntimeRegistry.ts` 与 `src/renderer/src/utils/cacheRegistry.ts`）：

### 1. 三档内存策略（默认 `balanced`）

| 策略 | 预警 / 自动裁剪 / 高压 / 临界阈值 | 后台静置裁剪延迟 | SyncWorker 空闲退场 | 适用场景 |
| --- | --- | --- | --- | --- |
| **`eco`（省内存）** | 320 / 420 / 560 / 720 MB | 25 秒 | 15 秒 | 8 GB 内存轻薄本、低占用常驻 |
| **`balanced`（均衡 · 默认）** | 450 / 620 / 750 / 960 MB | 60 秒 | 45 秒 | 绝大多数日常办公与开发 |
| **`performance`（性能优先）** | 600 / 850 / 1050 / 1350 MB | 3 分钟 | 90 秒 | 16 GB+ 大内存、高频切换插件秒开 |

- **历史容量与内存策略解耦**：截图与剪贴板历史上限独立持久化，切换内存策略**绝不静默裁剪用户已有历史数据**。
- **插件零空闲成本（Zero Idle Cost）**：重量级插件服务（记账、收纳盒、中转站、桌面便签、标尺、窗口管理、防休眠、磁盘分析）全部独立分包、首次打开才加载，停用或内存紧张时由 `pluginRuntimeRegistry` 统一卸载释放。
- **有界缓存联动裁剪**：渲染端大缓存统一接入 `BoundedCache` 与 `registerMemoryCache()`，响应主进程 `app:memory-trim` 协同释放。

### 2. 独立窗口与在线 Web 进程生命周期
- **独立插件窗彼此隔离**：多插件可并行打开，不相互顶替；仅对隐藏态的非高频空闲窗口按槽位上限回收。
- **在线 Web 工具「默认即关即释 + 按需保活」**：
  - 不做静默预热；关闭窗口（`×` / `⌘W` / 重复快捷键）默认立即销毁 `WebToolView` 进程释放 150–400 MB 内存，登录 Cookie 保存在独立持久化分区 `persist:markvault-web-tools`。
  - 高频网页可按插件 ID 点亮地址栏 **闪电图标（后台保活）**，保活期间关闭仅隐藏秒开，随时可在工具栏、首页卡片右键或 **设置 → 数据与备份 → 内存管理** 一键释放全部在线 Web 进程。

### 3. 主链路性能红线
- **重计算离主线程**：SQLite 快照/三方合并（`syncWorker`）、大目录 ZIP 打包（`fileShelfZipWorker`）、全盘空间扫描（`diskAnalyzerWorker`）均在独立 Worker 线程执行，保证编辑输入零卡顿。
- **高频转换零沙箱开销**：内置官方文本/表格/SQL 转换优先走 `src/shared/officialBatch1FastRunner.ts` 同步直跑路径，避免反复冷启沙箱。
- **大文本与表格保护上限**：表格粘贴与 Office 解析强制校验上限（`≤ 100` 列、`≤ 50,000` 单元格），超限时平滑回退并提示分批处理；超大代码块自动切换轻量纯文本渲染。

---

## 扩展性与插件体系

MarkVault 的插件能力建立在统一的 **Manifest 清单 + 隔离运行时 + 统一写回协议** 之上（见 `src/main/plugins/pluginStore.ts`、`src/shared/types.ts`）：

### 五类插件分层

| 类型 (`kind`) | 运行机制 | 典型用途 | 安全与性能特征 |
| --- | --- | --- | --- |
| **`builtin-ui`** | 独立 React 工作台组件（53 款） | 磁盘分析、截图贴图/美化、OCR、剪贴板、文件搜索、智能记账、窗口管理、JSON/SQL/API/日志 | 独立分包懒加载，零空闲常驻，支持跨插件 Handoff 与「问 AI」 |
| **`transform`** | 声明式步骤流水线 | 去重、SQL IN 转义、格式互转、脱敏清洗 | 零脚本权限，确定性纯转换，毫秒级响应 |
| **`script`** | Boop 兼容 JS 沙箱（`scriptRunner.ts`） | 用户自定义脚本、社区脚本导入 | 隔离沙箱 + 超时中断 + 取消令牌，官方高频脚本走快速直跑通道 |
| **`web-tool`** | 隔离 `WebContentsView` / 本地 HTML 协议 | ERP、在线白板、文档站、本地离线单页应用 | 独立 Session 分区、受 `networkGuard` 管控、默认即关即释内存 |
| **`ai-tool`** | AI 扩展工坊生成的智能表单 / 离线 HTML 工具 | 自定义团队流程、表单转换、本地离线业务小工具 | 支持 `.mvext.json` 导入导出、版本快照、v2 授权限流宿主桥（自动脱敏与路径保护） |

- **无痛升级与自定义共存**：官方插件升级由 `officialPluginUpgrades.ts` 检测，若用户修改过官方插件，可选择「保留自定义 / 另存副本 / 替换为新版」。
- **统一写回与流转**：所有插件共享 `pluginWriteback.ts`（插入光标、替换选区、新建笔记，写回前自动校验原笔记是否切换或加锁）以及 `PluginHandoffPayload`。

---

## 开发规范与人机协作约定

以下规范沉淀自项目多轮真机打磨，**既是人类开发者的工程准则，也是与 AI（Gemini / Codex / Claude 等）协作开发本仓库的共享契约**（本地自动化流同步见 [`AGENTS.md`](./AGENTS.md)）：

### 1. 强制代码、热更新与 UI 门禁（自动化拦截）
由 `tests/ui-conventions.test.ts`、`tests/hot-updater.test.ts` 与 `scripts/check-css.mjs` 在每次 `npm test` / `npm run build` 自动校验：

- **统一复用设计系统原语**（`src/renderer/src/ui/`）：禁止原生 `<select>`（用 `DropdownSelect`）、禁止用裸 `<button>` 拼装常规按钮（用 `Button` / `IconButton` / `FilterChip`；列表复合行需标注 `data-composite-row` 或语义 `role`）。
- **严格使用语义 Token**：禁止硬编码 `#xxxxxx`、`text-white`、`text-[Npx]`、`rounded-[Npx]`、`rounded-2xl`、`z-[N]` 与 `transition-all`；透明度仅允许标准档位并校验 `color-mix()` 编译结果；Lucide 图标统一 `strokeWidth={1.75}` 或 `2`。
- **热更新运行时依赖守卫**：`package.json` `dependencies` 仅保留 `better-sqlite3` 与 `unpdf` 两个外部包（其余均打包进产物）；主进程 Worker 与 ESM 动态导入必须走热更新路径兜底，新增外部依赖必须走完整安装包发版并升级 `CURRENT_RUNTIME_ABI`。
- **跨窗口自销毁 IPC 规范**：渲染端触发销毁自身窗口的 `ipcMain.handle` 时，主进程必须先返回响应再用 `setImmediate()` 销毁，避免 `Render frame was disposed` 竞态错误。

### 2. 人机交互、窗口与审美准则
- **以真实意图为准的快捷键与窗口人体工学**（详见 [`AGENTS.md`](./AGENTS.md)）：被遮挡窗口重复按快捷键先置顶聚焦绝不直接关闭；独立插件与悬浮小工具仅在「顶层可见且鼠标位于窗口内（含剪贴板偏移容差）」时重复快捷键才关闭；可折叠悬浮窗隐藏前先恢复展开态。
- **审美克制、去 AI 味、低打扰**：Toast 克制短时，优先就地反馈；文案简洁自然；交互导览（`PageGuide`）只提示右键、拖拽、快捷键等隐蔽细节；记忆用户面板/布局偏好；高频列表配悬停轻操作、完整右键菜单与多选批删撤销。

### 3. AI 协作与交付闭环
1. **先对齐方案，再写代码**：涉及核心交互或架构取舍时，先基于真实代码给出 2–3 套权衡方案与推荐项，确认后实施。
2. **真机全链路走查**：大改或发版前必须在真实 Electron 环境与真实本地库中逐页实测并截屏核验，以真实使用手感为准。
3. **验证与本地交付**：改动交付前必须通过 `npm run build` + `npm test`；macOS 推送 `origin/main` 后按 [`AGENTS.md`](./AGENTS.md) 自动执行单架构 arm64 重建、固定证书签名、清理 `dist/` 与重启校验。

---

## 本地开发、测试与打包

环境要求：Node.js `>= 22 LTS`、Git（macOS 构建原生助手需安装 Xcode Command Line Tools）。

```bash
npm install               # 安装依赖
npm run dev               # 启动本地开发模式
npm run typecheck         # 主进程 + 渲染进程 TypeScript 类型检查
npm test                  # 校验语义 CSS 门禁 + 运行全部 Vitest 单测（151 文件 / 1,059 用例）
npm run build             # 完整生产构建（类型检查 + 原生助手 + Vite 打包 + 产物依赖校验）
npm run install:mac       # macOS 本地单架构 arm64 构建、固定证书签名并安装到 /Applications
npm run build:mac         # 打包 macOS 发行版（.dmg / .zip）
npm run build:win         # 打包 Windows 发行版（setup.exe + 绿色免安装 .zip）
npm run release:hot       # 构建 Ed25519 签名热更新包（约 4.6 MB）
```
