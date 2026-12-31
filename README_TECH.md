# MarkVault 技术架构与开发指南

[← 返回产品主页 README](./README.md) · [系统架构](#系统架构) · [安全与数据隔离](#核心安全与数据隔离) · [编辑器与流程图](#编辑器流程图与标准-markdown-设计) · [本地 MCP 通道](#本地-mcp-外部-ai-通道架构) · [窗口隔离与跨平台](#多窗口域隔离与跨平台适配) · [内存与插件体系](#内存治理与插件体系) · [开发规范与构建](#开发门禁与本地构建)

本文档面向开发者与贡献者，说明 **MarkVault（v0.3.29）** 的当前技术栈、目录边界、核心子系统设计与工程门禁。

---

## 系统架构

MarkVault 基于 **Electron 45 + React 19 + TypeScript + SQLite (WAL / FTS5)** 构建，采用「**主进程核心编排 + 受控 Preload 桥 + 多窗口渲染层 + 纯 TypeScript 共享域层 + 轻量原生助手**」五层架构：

```mermaid
flowchart TB
  subgraph Renderer["Renderer Layer (React 19 + TypeScript + Tailwind)"]
    MainUI["主工作区 (NavRail / 工作台 / TipTap + CodeMirror / 对照窗格 / 密码文档 / 流程图画布 / AI 中心)"]
    Overlays["桌面独立域 (悬浮球 / 快捷工作台 / 悬浮待办 / 桌面便签 / 标尺 / 截图贴图)"]
    PluginUI["独立插件窗口 (剪贴板 / JSON / 文件搜索 / 磁盘分析 / 50+ 工作台组件)"]
    WebTool["隔离网页视图 (WebContentsView: persist:markvault-web-tools & mv-local-web://)"]
  end

  subgraph Preload["Preload & Custom Protocols (contextIsolation: true, nodeIntegration: false)"]
    API["强类型 window.api IPC 契约 (src/preload/index.ts)"]
    Proto["特权自定义协议 (vault-asset:// · app-bg:// · capture-frame:// · mv-local-web://)"]
  end

  subgraph Main["Main Process (Electron 45 + Node.js + Worker Threads)"]
    Orchestrator["窗口域隔离协调与路由 (index.ts + windowIsolationCoordinator.ts + globalShortcutManager.ts)"]
    DB["SQLite WAL + FTS5 与访问守卫 (core/database.ts + vaultAccess.ts)"]
    Sync["Git 同步流水线 (sync/writeGate.ts + syncWorker.ts + sqliteMerger.ts)"]
    MCP["本地 MCP 外部 AI 桥 (core/mcpBridgeService.ts + mcpStdioShimSource.ts)"]
    AI["统一 AI 平台 (ai/aiGateway.ts + aiIndex/ + aiTools.ts + usageLedger.ts)"]
    Notify["提醒调度与 Webhook 推送 (core/reminderScheduler.ts + webhookService.ts)"]
    Memory["内存治理与外联审计 (core/memoryManager.ts + networkGuard.ts)"]
    PluginSvc["懒加载插件服务与 v2 宿主桥 (plugins/* + diskAnalyzerWorker.ts + fileShelfZipWorker.ts)"]
  end

  subgraph Shared["Shared Pure Domain Layer (src/shared/)"]
    PureLogic["零 DOM/Electron 依赖域逻辑 (noteColors / noteHtml / tableLayout / flowchartCodec / secretDocument / mcpBridge / ai / fastRunners)"]
  end

  subgraph Native["Native Helpers (macOS Swift & Windows PowerShell)"]
    MacNative["macOS: markvault-hotkey-tap / Apple Vision OCR / window-mgr"]
    WinNative["Windows: markvault-ocr.ps1 / markvault-window-mgr.ps1 / 内嵌鼠标热键钩子"]
  end

  MainUI --> API
  Overlays --> API
  PluginUI --> API
  MainUI -.-> Proto
  API --> Orchestrator
  Orchestrator --> DB
  Orchestrator --> Sync
  Orchestrator --> MCP
  Orchestrator --> AI
  Orchestrator --> Notify
  Orchestrator --> Memory
  Orchestrator --> PluginSvc
  Orchestrator --> WebTool
  MCP --> DB
  PluginSvc --> MacNative
  PluginSvc --> WinNative
  Main -.-> PureLogic
  Renderer -.-> PureLogic
```

### 核心技术栈（v0.3.29）

| 层级 | 技术选型 |
| --- | --- |
| 桌面运行时 | Electron `45.6`（Runtime ABI `electron45-sqlite13`） · `electron-vite` `3` · `electron-builder` `26` |
| 渲染与编辑器 | React `19` · TypeScript `5.7` · Tailwind CSS `3.4` · Tiptap `3.35` / ProseMirror · CodeMirror `6` |
| 图表与文档解析 | `@xyflow/react` `13`（流程图画布） · Mermaid `12` · KaTeX `0.19` · `markdown-it` · `docx` · `mammoth` · `xlsx` · `unpdf` · `sanitize-html` |
| 存储与测试 | `better-sqlite3` `13.2`（WAL + FTS5） · Vitest `5.1`（166 个核心测试文件 / 1,200+ 条用例） |

### 目录结构与职责边界

| 目录 / 模块 | 职责与边界 |
| --- | --- |
| `src/main/bootstrap.ts` | 单实例锁校验、热更新覆盖层引导、启动健康看门狗与异常自动回滚 |
| `src/main/index.ts` | 应用入口、4 个自定义协议注册、托盘、各窗口域装配与 IPC 分发 |
| `src/main/core/` | 持久化与系统核心：`database.ts`、`vaultAccess.ts`（密码/加锁隔离守卫）、`sqliteMerger.ts`、`converter.ts`、`mcpBridgeService.ts` + `mcpStdioShimSource.ts`、`windowIsolationCoordinator.ts`、`windowTogglePolicy.ts`、`globalShortcutManager.ts`、`winMouseHookBridge.ts`、`macEventTapBridge.ts`、`memoryManager.ts`、`networkGuard.ts`、`reminderScheduler.ts`、`webhookService.ts`、`fileClipboard.ts`、`systemAppsService.ts`、`updateService.ts` |
| `src/main/ai/` | 统一 AI 网关：`aiGateway.ts`（OpenAI / Responses / Anthropic / Ollama 路由与限流）、`aiIndex/`（本地分块与向量检索）、`aiTools.ts`、`aiHistoryDb.ts`、`usageLedger.ts`、`gitDigest.ts` |
| `src/main/sync/` | Git 同步子系统：`writeGate.ts`（读写互斥闸门）、`pipeline.ts`（二阶段合并）、`workerClient.ts` + `syncWorker.ts`（后台 SQLite 线程）、`scheduler.ts` |
| `src/main/plugins/` | 插件宿主与懒加载服务：`pluginStore.ts`、`pluginRuntimeRegistry.ts`、`pluginSdkBridgeService.ts`、`webToolView.ts` + `webToolFindScripts.ts`、`localHtmlProtocol.ts`、`clipboardHistoryService.ts`、`screenshotService.ts`、`folderSearchService.ts`、`diskAnalyzerService.ts` + `diskAnalyzerWorker.ts`、`fileShelfService.ts` + `fileShelfZipWorker.ts` 等 |
| `src/preload/index.ts` | 唯一渲染通信契约，禁用 `nodeIntegration`，向渲染端暴露强类型 `window.api` |
| `src/renderer/src/ui/` | 统一设计系统组件（`Button`、`IconButton`、`DropdownSelect`、`PortalMenu`、`Sheet`、`PluginSheet`、`PageGuide`、`Toast`、`Switch`、`TagPill` 等） |
| `src/renderer/src/components/` | 业务模块：编辑器与流程图（`editor/`）、首页工作台（`home/`）、密码文档（`SecretDocumentEditor.tsx`）、AI 中心与工具工坊（`ai/`）、桌面悬浮球与小工具（`widget/`）、内置工作台组件（`workbench/`） |
| `src/shared/` | **零 Electron/DOM 依赖的纯 TypeScript 域逻辑**，主进程、渲染端与 Vitest 直接复用（`noteColors.ts`、`noteHtml.ts`、`tableLayout.ts`、`flowchartCodec.ts`、`flowchartSvgRenderer.ts`、`secretDocument.ts`、`mcpBridge.ts`、`floatingOrb.ts`、`webhook.ts` 等） |
| `native/` & `build/mac/` | macOS Swift 原生助手（`hotkey-tap` / `ocr` / `window-mgr`）与 Windows PowerShell 脚本（`ocr.ps1` / `window-mgr.ps1`） |
| `scripts/` | CSS 语义门禁（`check-css.mjs`）、热更新签名构建（`build-hot-update.mjs`）、macOS 固定证书签名与本地安装（`sign-mac-local.mjs`、`install-mac-local.mjs`） |

---

## 核心安全与数据隔离

1. **WriteGate + 三方 SQLite 合并（不丢稿不变量）**
   - 所有本地写入与后台 Git 同步通过 `writeGate.ts` 互斥，避免半写状态与文件锁竞态；
   - 双端同时修改同一篇笔记时，通过 `sqliteMerger.ts` 在 `syncWorker` 线程按笔记主键做三方合并，冲突必保留双方内容并生成带 `conflict_source_id` 的独立冲突副本。
2. **密码文档与加锁笔记双重物理隔离**
   - 密码文档采用独立 `note_kind = 'secret'` 字段，搭配统一访问守卫 `vaultAccess.ts`；
   - 密码文档与未解锁笔记从 SQLite 列表、FTS5 全文检索、本地 AI 向量索引、AI 对话、外部 MCP 接口及剪贴板历史全链路物理隔离；密码字段默认掩码（15s 自动复隐），复制跳过剪贴板历史并在 30s 后清空。
3. **自定义协议与 HTML 消毒边界**
   - `vault-asset://` 严格校验相对路径防穿越，且仅向本地渲染器源（`file://` / `localhost`）开放 `Access-Control-Allow-Origin` 供画布标注与 AI 识图无污染导出；
   - `app-bg://custom/` 仅白名单放行 `custom-bg-*` 图片文件，阻断任意路径读取；
   - `capture-frame://` 为零拷贝截图帧协议，隔离主窗口缩放比例；
   - 笔记渲染与内联颜色严格经 `src/shared/noteHtml.ts`（`sanitizeNoteHtml`）正则校验色值与属性白名单，防止 XSS。
4. **默认离线与凭据加密**
   - 不配置同步与 AI 时零后台外联，全部网络出口受 `networkGuard.ts` 审计；敏感凭据经 Electron `safeStorage` 加密存于用户配置目录，笔记仓库保持纯本地可迁移。

---

## 编辑器、流程图与标准 Markdown 设计

所有编辑增强严格坚持 **100% 标准 Markdown / GFM 落盘、零私有语法污染**：

- **文字与表格配色**（`src/shared/noteColors.ts`、`src/shared/tableLayout.ts`）：
  - 行内前景色/背景色合并输出单个标准 `<span data-mv-color="..." data-mv-bg="..." style="color:...;background-color:...">`，应用内按亮/暗语义 Token 自动适配对比度，外部编辑器按内联样式原生显示；
  - 表格整格底色复用 `<!-- markvault:table {"cellBg":{"r,c":"..."}} -->` 注释元数据，保持标准 GFM 表格且行列增删/排序时自动跟随；
  - 导出 MD / HTML / PDF（`@media print` 强制 `print-color-adjust: exact`）/ Word `.docx`（`TextRun` + `TableCell` shading）/ 富文本复制全链路 1:1 保留。
- **表格生产力与外发**（`blockKeymap.ts`、`tableShare.ts`）：
  - 多格框选（`CellSelection`）实时解析数值与加减算式输出 `Σ` 合计/均值/计数气泡（自动剔除日期、编号与备注长句）；
  - 支持数据行上下移、列左右移、按列智能排序（表头固定首行，末尾 `总计/合计` 行固定底部），全部封装为单步可撤销 ProseMirror Transaction；
  - 悬浮工具栏支持一键写入纯 `<table>` HTML + TSV 双格式（直接粘贴进 Excel / 飞书），或离线 Canvas 按 2x Retina（自适应 8192px 纹理上限）生成高清 PNG 卡片图直发微信，导出后立即清零 Canvas 释放位图显存。
- **双模格式刷、清除格式、图片标注与分屏对照**：
  - 顶部格式栏与选中气泡统一提供清除格式（`Mod+Shift+\`）与格式刷（单击刷一次、双击 `e.detail >= 2` 锁定连续刷、`Esc` 退出；写作模式保留超链接 `href` 并支持刷 `cellBg`，源码模式输出标准 GFM/HTML）；
  - 大纲全模式与标题块手柄支持一键复制本节完整 Markdown（忽略围栏代码块内的 `#`）及章节双链 `[[笔记#章节]]`；
  - 图片支持右下角 `20%–100%` 拖拽缩放及懒加载内置标注弹窗（`ImageAnnotateModal.tsx` + `imageAnnotateCanvas.ts`：矩形框、箭头、边缘防裁切文字、均值马赛克），原图分辨率 PNG 写入 `assets/` 更新 `rawSrc` 支持 `Mod+Z` 撤销；
  - 双笔记左右分屏对照（`NoteReferencePane.tsx`）复用只读 `PreviewPane`，支持章节快跳、代码块复制、流程图/图片放大与双链导航，自动拦截密码与未解锁笔记。
- **可视化流程图 & 泳道图**（`FlowchartCanvasEditor.tsx`、`flowchartCodec.ts`、`flowchartSvgRenderer.ts`）：
  - 基于 `@xyflow/react` 实现 14 种节点形状与横/纵向泳道容器归组联动，与标准 Mermaid 源码双向编解码；
  - 正文采用 1:1 纯 SVG 渲染并缓存大图表高度防止切页跳动；导出 MD / HTML / PDF / Word 时经 `mermaidExportMap.ts` 预渲染 2x 高清 PNG 保证微信与办公软件 1:1 呈现。

---

## 本地 MCP 外部 AI 通道架构

实现位于 `src/main/core/mcpBridgeService.ts`、`src/main/core/mcpStdioShimSource.ts` 与 `src/shared/mcpBridge.ts`：

- **零 Node.js 依赖与热更新兼容**：MCP stdio 桥接脚本直接内嵌于主进程构建产物，应用启动时自动同步写入 `~/.markvault/markvault-mcp.mjs`，客户端配置统一通过应用自身内置运行时启动（`ELECTRON_RUN_AS_NODE=1`），macOS / Windows 用户无需安装系统 Node.js，随 5 MB 热更新自动同步升级。
- **本地安全模型**：HTTP JSON-RPC 仅绑定 `127.0.0.1`，强校验 `Host` 并拒绝携带浏览器 `Origin` 的跨站请求（防 CSRF / DNS Rebinding），采用 256-bit 随机 Bearer Token（`0600` 权限落盘于 `~/.markvault/bridge.json`，刷新密钥后 stdio 桥动态读取无感续期）。
- **权限分级与审计**：支持 `read-only` / `safe-write` / `read-write` 三级权限，默认禁止删除；仅 `read-write` 下可显式开启软删除（移入废纸篓可恢复，同步清理 AI 向量索引，密码与加锁笔记目录递归拦截永不可删）；内置最近 50 条可筛选审计日志。
- **主流客户端安全合并**：一键接入 Antigravity（优先 `~/.gemini/config/mcp_config.json` 并兼容旧路径）、CodeBuddy、WorkBuddy、Cursor、Claude Code、Codex CLI、Trae、Windsurf、VS Code、Claude Desktop，合并 JSON/TOML 时仅增改 `markvault` 条目，不破坏用户原有 MCP 配置。

---

## 多窗口域隔离与跨平台适配

- **窗口域隔离协调器**（`src/main/core/windowIsolationCoordinator.ts`）：
  - 将全部窗口划分为独立域（`main`、`orb`、`orb-menu`、`plugin`、`widget`、`sticky`、`capture`、`ruler`），点击悬浮球、唤起插件或待办提醒绝不连带激活或闪现主窗口。
- **macOS 专项**：
  - 悬浮球与快捷工作台采用原生非激活 `NSPanel`（`type: 'panel'`），避免 `show()`/`blur()` 抢占前台或带出主窗；拖拽使用锚点首帧归位 + 120Hz 跟手跟踪；
  - 文件剪贴板经 `filePathURL` 正确解析 Finder `file:///.file/id=...` 引用；
  - 本地开发重签统一使用固定开发证书 `MarkVault Local Dev`（`scripts/sign-mac-local.mjs`），保留录屏与辅助功能 TCC 权限。
- **Windows 专项**：
  - 全局快捷键（`globalShortcutManager.ts`）新装默认 `Control+Alt` 前缀（避开系统输入法热键，不覆盖老用户配置），启动失败自动 1.5s 延迟重抢；窗口失焦/隐藏强制释放录制锁；
  - 非置顶窗口唤起采用瞬时 `alwaysOnTop` 闪切破除 Win32 Foreground Lock；鼠标侧键/中键钩子脚本内嵌按需落盘（`winMouseHookBridge.ts`）；剪贴板兼容 `FileNameW` / `CF_HDROP` 与 UTF-8；原子写盘遇外部杀软读锁提供安全降级写入（`fsRetry.ts`）。

---

## 内存治理与插件体系

### 1. 三档内存策略（`src/main/core/memoryManager.ts`）

| 策略 | 预警 / 自动裁剪 / 高压 / 临界阈值 | 后台裁剪延迟 | SyncWorker 空闲退出 |
| --- | --- | --- | --- |
| `eco`（省内存） | 320 / 420 / 560 / 720 MB | 25 秒 | 15 秒 |
| `balanced`（均衡 · 默认） | 450 / 620 / 750 / 960 MB | 60 秒 | 45 秒 |
| `performance`（性能优先） | 600 / 850 / 1050 / 1350 MB | 3 分钟 | 90 秒 |

- **历史容量与内存策略解耦**：切换策略绝不裁剪用户已保存的截图或剪贴板历史；
- **插件零空闲成本**：重量级插件服务全部懒加载分包，关闭或内存紧张时由 `pluginRuntimeRegistry.ts` 回收，渲染端缓存经 `registerMemoryCache()` 协同响应 `app:memory-trim`；
- **重计算离主线程**：SQLite 合并（`syncWorker`）、目录打包（`fileShelfZipWorker`）、磁盘分析（`diskAnalyzerWorker`）均在独立 Worker 线程运行；表格与大文本粘贴内置上限与异步进度条防护（`largePasteGuard.ts`）。

### 2. 五类插件体系（`pluginStore.ts` / `workbenchPlugins.ts`）

| 类型 (`kind`) | 运行机制 | 代表能力 |
| --- | --- | --- |
| `builtin-ui` | 独立 React 分包懒加载组件（50+ 款） | 剪贴板历史（批量勾选拼接、单条保序）、JSON 工作台（保序 + 左右双向锚点联动）、截图贴图/OCR、文件搜索、磁盘分析、SQL/API/日志、记账 |
| `transform` | 声明式纯转换流水线 | 文本清洗、SQL IN 转义、格式互转、脱敏 |
| `script` | Boop 兼容隔离 JS 沙箱（`scriptRunner.ts`） | 自定义脚本与社区脚本；高频官方脚本走 `officialBatch1FastRunner.ts` 同步直跑 |
| `web-tool` | 隔离 `WebContentsView` / `mv-local-web://` | 网页与本地 HTML 独立窗；支持右键改名、DOM 级全量 `Cmd/Ctrl+F` 查找、默认即关即释内存 + 按需闪电保活 |
| `ai-tool` | AI 工具工坊生成的表单 / 离线单页工具 | 支持 `.mvext.json` 分享、版本快照与 v2 授权限流宿主桥 |

---

## 开发门禁与本地构建

### 自动化门禁（`npm test` 与 `npm run build` 强制执行）
- **UI 组件与 Token 规范**（`tests/ui-conventions.test.ts` + `scripts/check-css.mjs`）：禁止原生 `<select>` 与裸 `<button>` 拼装常规按钮；禁止硬编码 `#xxxxxx`、`text-white`、`text-[Npx]`、`rounded-[Npx]`、`rounded-2xl`、`z-[N]`、`transition-all`；Lucide 图标统一 `strokeWidth={1.75}` 或 `2`。
- **热更新依赖守卫**（`tests/hot-updater.test.ts`）：`package.json` `dependencies` 仅允许 `better-sqlite3` 与 `unpdf` 两个外部原生/运行时包，其余全部打包进 `out/`；变更 Electron 主版本或原生模块 ABI 必须同步递增 `src/shared/updateConfig.ts` 中的 `CURRENT_RUNTIME_ABI` 并走完整安装包发布。
- **窗口与交互规范**：跨窗口自销毁 IPC 必须先返回响应再用 `setImmediate()` 销毁窗口；重复快捷键绝不关闭被遮挡窗口（详见 [`AGENTS.md`](./AGENTS.md)）。

### 本地开发、测试与发布命令

环境要求：Node.js `>= 22 LTS`、Git（macOS 构建原生助手需安装 Xcode Command Line Tools）。

```bash
npm install               # 安装依赖
npm run dev               # 启动本地开发模式
npm run typecheck         # 主进程 + 渲染进程 TypeScript 严格类型检查
npm test                  # 语义 CSS 门禁 + 全量 Vitest 单测（166 核心套件 / 1,200+ 用例）
npm run build             # 完整生产构建（typecheck + 原生助手 + electron-vite + 产物校验）
npm run install:mac       # macOS 单架构 arm64 构建、固定开发证书签名并安装至 /Applications
npm run build:mac         # 打包 macOS 发行版（arm64 / x64 .dmg）
npm run build:win         # 打包 Windows 发行版（x64 / arm64 setup.exe + 绿色 .zip）
npm run release:hot       # 构建并 Ed25519 签名热更新包（~5.0 MB，Gitee / GitHub 双源清单）
```
