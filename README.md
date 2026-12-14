<div align="center">

# MarkVault

**离线优先的跨平台 Markdown 笔记与桌面效率工具箱**

支持 macOS 与 Windows · 数据存在本地 · 可选 Git 多端同步 · 内置百款实用小工具

[![License](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-lightgrey.svg)](https://github.com/loserkl/MarkVault/releases)
[![GitHub Stars](https://img.shields.io/github/stars/loserkl/MarkVault?style=flat&logo=github)](https://github.com/loserkl/MarkVault/stargazers)
[![Gitee Stars](https://gitee.com/losertangxuesong/mark-vault/badge/star.svg?theme=dark)](https://gitee.com/losertangxuesong/mark-vault/stargazers)

[GitHub 仓库](https://github.com/loserkl/MarkVault) · [Gitee 国内镜像](https://gitee.com/losertangxuesong/mark-vault) · [核心功能](#核心功能) · [下载安装](#下载与安装) · [系统架构](#系统架构) · [内存管理](#内存管理与性能约定) · [扩展性设计](#扩展性与插件体系) · [开发规范与协作约定](#开发规范与人机协作约定)

<br>

<img src="./docs/screenshots/01-editor-workspace.png" alt="MarkVault 主写作工作台" width="960" />

</div>

---

## 这是什么？

**MarkVault** 是一款把 **「本地 Markdown 知识库」** 与 **「桌面高频效率工具箱」** 合二为一的轻量桌面软件：

- **数据完全归你所有**：所有笔记、SQLite 索引与附件均存于本地目录，不绑定云账号，断网也能完整使用。
- **多端无损 Git 同步**：绑定自有 Gitee / GitHub / GitLab 私有仓库即可自动同步，基于三方合并机制，多端同时编辑绝不静默丢数据。
- **随手可用的效率工具**：截图贴图、离线 OCR 识字、剪贴板历史、本地文件快搜、桌面悬浮待办（支持自然语言定时）、办公/开发数据处理与隔离式在线 Web 工具，全局快捷键一键呼出并可写回笔记。

---

## 核心功能

### 1. 流畅的 Markdown 写作与无损粘贴
- **三视图随切**：所见即所得（TipTap）、源码/分栏（CodeMirror 6）与专注阅读模式，内置目录大纲、双向链接 `[[笔记]]`、KaTeX 公式与 Mermaid 图表。
- **Word / Excel / WPS / Google Docs 无损粘贴**：直接从 Word、WPS、Excel、Numbers、飞书或网页复制粘贴至正文，自动还原多级嵌套列表、标题、粗斜体/高亮/删除线/行内代码、Excel 合并单元格（`colspan`/`rowspan`）、单元格多行换行、对齐方式与内嵌图片，并自动屏蔽 Office 附带的合成预览图干扰。
- **全格式导入导出 & 毫秒检索**：支持 Markdown、Word（`.docx`/`.doc`）、PDF、Excel、CSV、HTML、TXT 批量导入与多格式导出；SQLite FTS5 全文检索，`Cmd / Ctrl + K` 随时直达。

### 2. 本地存储与多端 Git 同步
- **三方智能合并**：不同设备编辑不同笔记自动无感合并；同一篇笔记发生并发冲突时保留双方正文并生成 `[冲突副本]` 逐行比对，绝不静默覆盖。
- **凭据系统级加密**：Git Token 与 AI API Key 经系统安全存储加密保存（macOS 钥匙串 / Windows DPAPI），绝不落入笔记仓库。

### 3. 内置百款效率工具与桌面悬浮待办
所有工具均支持独立窗口运行、全局快捷键随时呼出，并支持跨工具流转与写回笔记：

| 常用场景 | 代表工具 |
| --- | --- |
| **日常办公与捕获** | 截图与屏幕贴图、离线图片识字（OCR）、剪贴板历史、本地文件快搜、桌面悬浮待办（支持「5 分钟后每隔 1 小时喝水」等自然语言与右键/多选批量管理）、番茄专注 |
| **文档与表格处理** | 文档差异对比、表格数据比对、JSON / CSV / Excel / Markdown 互转、文本批处理与脱敏、富文本转 Markdown |
| **开发辅助** | JSON 工作台、API 调试、SQL 格式化与批量生成、日志分析、正则测试、Cron、二维码、哈希与加解密 |
| **在线 Web 工具** | 隔离式内嵌浏览器窗口，支持自定义在线工具；默认关闭即彻底销毁进程释放内存，支持逐插件按需开启「后台保活」 |

### 4. 隐私安心 & 知识库级 AI 助手
- **默认零后台联网**：无遥测、无统计上报，内置网络访问审计与严格离线模式；敏感笔记支持独立密码锁。
- **按需接入 AI**：自由配置 DeepSeek、OpenAI、Ollama 等兼容接口，支持本地知识库检索增强（RAG）、`@引用笔记`、多模型切换、自定义提示词模板、Diff 对比回写、一键转提醒与应用标签，以及常用工作台工具一键「问 AI」。
- **开机自启与托盘常驻**：支持开机自启、静默最小化到系统托盘，随叫随用不打扰。

---

## 界面预览

| 首页工作台（常用工具 · 最近笔记 · 今日提醒） | 百款插件与工具市场 |
| :---: | :---: |
| ![首页工作台](./docs/screenshots/02-home-workbench.png) | ![插件市场](./docs/screenshots/03-plugin-center.png) |
| **日程与待办分栏工作台（自然语言定时）** | **护眼深色模式** |
| ![日程与待办工作台](./docs/screenshots/04-reminders-workbench.png) | ![深色模式](./docs/screenshots/05-dark-mode.png) |

---

## 下载与安装

前往 [**GitHub Releases（全平台单文件）**](https://github.com/loserkl/MarkVault/releases) 或 [**Gitee Releases（国内加速）**](https://gitee.com/losertangxuesong/mark-vault/releases) 下载最新版：

| 系统与架构 | 推荐下载 | 说明 |
| --- | --- | --- |
| **Windows x64** | `MarkVault-*-setup-x64.exe` | 绝大多数 Intel / AMD 电脑（另有绿色免安装 `win-x64.zip`） |
| **Windows ARM64** | `MarkVault-*-setup-arm64.exe` | Surface Pro X 等 ARM 设备（另有 `win-arm64.zip`） |
| **macOS Apple Silicon** | `MarkVault-*-arm64.dmg` | M1 / M2 / M3 / M4 芯片 |
| **macOS Intel** | `MarkVault-*-x64.dmg` | 旧款 Intel Mac |

> **国内下载提示**：因 Gitee 单附件限制 100 MB，Gitee Release 提供 Windows x64 安装包双分卷（`.7z.001` + `.7z.002`），下载到同一目录后右键 `.001` 解压即可。

<details>
<summary><b>首次打开如遇系统安全提示（点击展开）</b></summary>

- **Windows**：因个人开源项目未购买商业签名，若弹出 SmartScreen 提示，点击 **「更多信息」→「仍要运行」** 即可。
- **macOS**：拖入 `/Applications` 后，如提示「已损坏」或「无法验证开发者」，在终端执行一次：
  ```bash
  xattr -cr /Applications/MarkVault.app
  ```

</details>

### 三步快速上手
1. **选择笔记目录**：首次打开点击 **「一键使用默认目录」**（`文档/MarkVault`），或任选普通文件夹（避开软件安装目录），也可直接拉取已有 Git 仓库恢复。
2. **（可选）多端同步**：在 Gitee / GitHub 新建私有仓库并生成令牌，进入 **设置 → 同步** 填入地址与令牌并测试连接。
3. **常用快捷键**：`Cmd/Ctrl + K`（搜索与命令面板）、`Cmd/Ctrl + N`（新建笔记）、`Cmd/Ctrl + Shift + P`（插件中心）；其余全局快捷键在 **设置 → 快捷键** 自由定制。

### 在线热更新
首次安装后，后续常规版本可通过应用内 **约 4 MB Ed25519 签名热更新** 秒级升级，完全保留本地笔记、配置与快捷键：
- **设置 → 关于与隐私 → 软件更新** → 填入更新源（国内推荐 `https://gitee.com/api/v5/repos/losertangxuesong/mark-vault/releases/latest`，海外可用 `https://api.github.com/repos/loserkl/MarkVault/releases/latest`）→ 点击检查并立即热更新。

---

## 系统架构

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

### 目录结构与职责边界

| 目录 | 职责与边界约束 |
| --- | --- |
| `src/main/bootstrap.ts` | 热更新覆盖层引导与启动入口 |
| `src/main/index.ts` | 窗口编排（主窗 / 桌面小工具 / 独立插件窗 / 提醒浮窗）、IPC 注册与托盘管理 |
| `src/main/core/` | 核心持久化与系统服务：`database.ts`（SQLite WAL + FTS5）、`configStore.ts`、`memoryManager.ts`、`networkGuard.ts`、`globalShortcutManager.ts`、`windowTogglePolicy.ts`、`sqliteMerger.ts`、`converter.ts`、`aiService.ts`、`updateService.ts` |
| `src/main/sync/` | 数据同步子系统：`writeGate.ts`（写锁屏障）、`pipeline.ts`（二阶段合并流水线）、`syncWorker.ts`（独立子进程防阻塞）、`scheduler.ts` |
| `src/main/plugins/` | 插件宿主与系统能力：`pluginStore.ts`、`webToolView.ts`、`scriptRunner.ts`、`screenshotService.ts`、`clipboardHistoryService.ts`、`folderSearchService.ts`、`workbenchService.ts` |
| `src/preload/index.ts` | 唯一受控的渲染通信契约，严格禁用 `nodeIntegration`，自动导出渲染端 `window.api` 类型 |
| `src/renderer/src/ui/` | 统一设计系统原子组件（`Button`、`IconButton`、`DropdownSelect`、`PortalMenu`、`Sheet`、`PluginSheet`、`Toast`、`Switch`、`TagPill` 等） |
| `src/renderer/src/components/` | 业务视图：编辑器（`editor/`）、工作台首页（`home/`）、桌面小工具（`widget/`）、AI 助手（`ai/`）、内置工作台插件（`workbench/`） |
| `src/renderer/src/utils/` | 渲染纯逻辑与工具算法：`officeRichPaste.ts`、`smartTablePaste.ts`、`everydayTools.ts`、`prefs.ts`、`cacheRegistry.ts`、`boundedCache.ts` |
| `src/shared/` | **零 Electron/DOM 依赖的纯 TypeScript 域逻辑**，主进程、渲染进程与 Vitest 单测直接复用 |
| `native/mac/` | macOS 轻量 Swift 原生助手（全局事件拦截与离线 Apple Vision OCR） |
| `scripts/` | 构建校验（`check-css.mjs`）、热更新签名构建（`build-hot-update.mjs`）、macOS 固定证书签名（`sign-mac-local.mjs`）与桌面自动化验证脚本 |
| `tests/` | Vitest 单元测试与契约守门测试（当前 **100 个测试文件 / 653+ 用例**，覆盖同步竞态、数据安全、UI 规范、内存策略、插件沙箱与富文本解析） |

### 核心数据安全不变量
1. **WriteGate + 二阶段三方 SQLite 合并**：写操作与后台同步互斥；拉取远端变更后先合并再推送，同一笔记并发编辑必保留双方内容并生成带 `conflict_source_id` 的冲突副本，严禁静默覆盖。
2. **默认零后台外联**：所有网络请求受 `networkGuard.ts` 审计与严格离线模式约束；仅在用户显式触发同步、AI 对话、检查更新或打开在线 Web 插件时产生外联。
3. **凭据与内容隔离**：敏感凭据经 `safeStorage` 加密存于用户配置目录，笔记仓库保持纯本地 Markdown/SQLite/附件结构，可随时脱离软件迁移。

---

## 内存管理与性能约定

Electron 应用最容易出现「开久了越来越肥、关了窗口进程还在」的问题。MarkVault 在主进程与渲染进程之间建立了**可观测、可分级、可主动释放**的内存治理体系（核心实现见 `src/main/core/memoryManager.ts`、`src/main/index.ts` 与 `src/renderer/src/utils/cacheRegistry.ts`）：

### 1. 三档内存策略（用户可调，默认 `balanced`）

| 策略 | 预警 / 自动裁剪 / 高压 / 临界阈值 | 后台静置裁剪延迟 | SyncWorker 空闲退场 | 适用场景 |
| --- | --- | --- | --- | --- |
| **`eco`（省内存）** | 320 / 420 / 560 / 720 MB | 25 秒 | 15 秒 | 8 GB 内存轻薄本、低占用常驻 |
| **`balanced`（均衡 · 默认）** | 450 / 620 / 750 / 960 MB | 60 秒 | 45 秒 | 绝大多数日常办公与开发 |
| **`performance`（性能优先）** | 600 / 850 / 1050 / 1350 MB | 3 分钟 | 90 秒 | 16 GB+ 大内存、高频切换插件秒开 |

- **历史容量与内存策略解耦**：`HistoryRetentionConfig`（截图历史条数/字节上限、剪贴板历史条数/字符上限）独立持久化，切换内存策略**绝不会静默裁剪用户已有历史数据**。
- **有界缓存 + 联动裁剪**：渲染端大缓存必须通过 `BoundedCache` 与 `registerMemoryCache()` 注册，在后台静置或 OS 内存吃紧时接收主进程 `app:memory-trim` 指令协同释放。

### 2. 独立窗口与在线 Web 进程生命周期
- **插件窗口彼此隔离**：每个独立插件窗口独立运行，不相互顶替；仅对隐藏态的非高频空闲窗口按槽位上限（`MAX_STANDALONE_PLUGIN_WINDOWS`）回收。
- **在线 Web 工具「默认即关即释 + 按需保活」**：
  - 每个内嵌网页（`WebToolView`）会独占一个 Chromium 渲染进程（约 150–400 MB）。因此 **在线 Web 插件绝不做静默预热**。
  - 点击 `×`、`⌘W` 或再次触发快捷键时，**默认立即销毁 `WebToolView` 与宿主窗口**，瞬间清零网页进程内存；登录 Cookie 留在独立持久化分区 `persist:markvault-web-tools`，重开无需反复登录。
  - 对需要全天高频切入的网页（如 ERP/翻译），可在地址栏右侧点亮 **闪电图标（后台保活）**，按插件 ID 持久化记忆；保活期间点 `×` 仅隐藏秒开，随时可点电源图标、按 `⌘⇧W`、在首页卡片右键「彻底关闭网页（释放内存）」或在 **设置 → 内存管理** 一键释放全部在线 Web 进程。

### 3. 主链路性能红线
- **高频纯转换零沙箱开销**：内置官方文本/表格/SQL 转换插件优先走 `src/shared/officialBatch1FastRunner.ts` 同步直跑路径，避免为简单字符串处理反复冷启 Node `vm` 沙箱产生明显延迟。
- **大数据量视图自动降级**：`CodeBlockViewer` 面对超大输出自动切换轻量化纯文本渲染，防止语法高亮 DOM 节点爆炸导致输入卡顿。
- **粘贴与表格保护上限**：表格粘贴与 Office 解析强制校验上限（`≤ 100` 列、`≤ 50,000` 单元格），超限时平滑回退原文本并提示分批处理，绝不卡死主线程。

---

## 扩展性与插件体系

MarkVault 的工具箱并非硬编码堆砌，而是建立在统一的 **Manifest 清单 + 隔离运行时 + 统一写回协议** 之上（见 `src/main/plugins/pluginStore.ts`、`src/shared/types.ts`）：

### 1. 四类插件分层

| 类型 (`kind`) | 运行机制 | 典型用途 | 安全与性能特征 |
| --- | --- | --- | --- |
| **`builtin-ui`** | 独立 React 工作台组件 | 截图贴图、OCR、剪贴板、本地文件搜索、JSON/SQL/API/日志工作台 | 懒加载分包，支持跨插件 Handoff 与「问 AI」 |
| **`transform`** | 声明式步骤流水线 | 去重、SQL IN 转义、格式互转、脱敏清洗 | 零脚本权限，确定性纯转换，毫秒级响应 |
| **`script`** | Boop 兼容 JS 沙箱（`scriptRunner.ts`） | 用户自定义脚本、社区脚本导入 | 隔离沙箱 + 超时中断 + 取消令牌，官方高频脚本走快速直跑通道 |
| **`web-tool`** | 隔离 `WebContentsView`（`webToolView.ts`） | ERP、在线白板、开发文档、常用 SaaS 网页 | 独立 Session 分区、受 `networkGuard` 管控、默认即关即释内存 |

### 2. 扩展约定
- **无痛升级与用户定制并存**：官方插件迭代由 `officialPluginUpgrades.ts` 检测，用户如曾修改官方插件，可选择「保留自定义 / 另存副本 / 替换为新版」，不破坏本地改动。
- **统一输出写回与联动协议**：所有插件共享 `pluginWriteback.ts`（插入光标、替换选区、新建笔记、写回前检查原笔记是否切换或加锁）以及 `PluginHandoffPayload`（如 API 响应一键送入 JSON 工作台、工作台内容一键「问 AI」）。
- **新增功能的选品准入原则**：
  - 优先覆盖 **IT 与非 IT 共同的高频刚需场景**，宁缺毋滥，不塞低频炫技模块。
  - 优先离线本地运行，必须外联的能力需清晰归入 `web-tool` 或可选 AI 配置。
  - 插件市场与工具列表保持克制清爽，去除作者名等干扰性冗余字段。

---

## 开发规范与人机协作约定

以下规范沉淀自项目长期迭代与多轮真机体验打磨，**既是人类开发者的代码准则，也是与 AI（Gemini / Codex / Claude 等）协作开发本仓库的共享契约**（本地自动化规则同步见 [`AGENTS.md`](./AGENTS.md)）。

### 1. 强制代码与 UI 规范（自动化门禁守护）
以下规则由 `tests/ui-conventions.test.ts` 与 `scripts/check-css.mjs` 在每次 `npm test` / `npm run build` 时自动扫描拦截，违规将直接阻断构建：

- **必须复用设计系统原语**（`src/renderer/src/ui/`）：
  - 禁止在业务组件中写原生 `<select>`（统一用 `DropdownSelect`）。
  - 禁止用带 `bg-*` / `rounded-*` 的裸 `<button>` 充当动作按钮（统一用 `Button` / `IconButton` / `FilterChip`；列表复合行需标注 `data-composite-row` 或语义 `role`）。
- **严格使用语义 Token**：
  - 禁止硬编码 `#xxxxxx` 十六进制颜色、`text-white`、`text-[Npx]`、`rounded-[Npx]`、`rounded-2xl`、`z-[N]` 与 `transition-all`（必须具名过渡属性）。
  - 透明度仅允许标准档位（`5/10/15/20/25/30/40/50/60/70/75/80/90/95`），且由 `check-css.mjs` 校验 `color-mix()` 编译正确性。
  - Lucide 图标统一使用 `strokeWidth={1.75}` 或 `2`。
- **纯逻辑下沉与依赖洁癖**：
  - 新算法/解析/调度逻辑优先写成无 Electron 依赖的纯模块（`src/shared/` 或 `src/renderer/src/utils/`），配套直接可跑的 Vitest 单测。
  - `check-css.mjs --built` 会扫描 `out/main` 与 `out/preload`，严禁打包产物在运行时 `require`/`import` 未列入 `package.json` `dependencies` 的依赖。
- **跨窗口自销毁 IPC 规范**：
  - 渲染进程调用关闭/销毁自身窗口的 `ipcMain.handle`（如 `plugin-window:close`、`web-tool:destroy`）时，主进程必须先返回响应再用 `setImmediate(() => destroy...())` 销毁窗口，避免触发 `Render frame was disposed` 竞态报错。

### 2. 人机交互、窗口与审美准则
- **以人类真实意图为准的快捷键与窗口人体工学**（详见 [`AGENTS.md`](./AGENTS.md)）：
  - 窗口被其他应用遮挡时，重复按全局快捷键**必须先前置聚焦，绝不直接关闭**。
  - 独立插件与悬浮小工具仅在「顶层可见（已聚焦或已置顶）**且**鼠标在窗口范围内（含剪贴板 18px 偏移容差）」时，重复按快捷键才关闭；否则重新聚焦或迁移到当前鼠标所在屏幕。
  - 可折叠悬浮窗（如桌面待办迷你条）隐藏前先恢复展开态。
- **审美克制、去 AI 味、低打扰**：
  - **Toast 克制短时**：不频繁弹提示打断心流，能靠就地状态反馈解决的绝不额外弹条。
  - **文案简洁说人话**：杜绝冗长说明与浓重「AI 腔」（如输入框占位符、副标题、按钮与菜单项尽量精炼自然）。
  - **指引只给「看不见的细节」**：一眼可见的按钮不需要引导气泡，仅对右键菜单、拖拽排序、多选管理、快捷键等隐蔽操作给克制的微提示。
  - **记忆常用操作状态**：面板展开/收起、工作台布局、保活开关等状态持久化记忆，避免用户每次重启反复手动调整。
  - **列表操作闭环且美观**：待办/提醒/卡片列表支持悬停轻操作、完整右键菜单与多选批量删除（单删与批删均配一键撤销），平时保持干净留白。
  - **细节手感**：滚动条静置保持细线零抖动、悬停适度加粗便于抓握；悬浮迷你条保持紧凑不遮挡工作区。

### 3. AI 协作开发与真机验收 SOP（高效沟通话术沉淀）
在本项目中使用 AI 编程助手迭代功能、修 Bug 或做体验打磨时，建议直接沿用以下经过多轮实战验证的高效协作原则：

1. **先对齐方案，再动手写码**：
   > 涉及核心交互变更或存在多解取舍（如在线 Web 关闭策略、窗口交互、数据结构调整）时，要求 AI 先分析真实代码现状，给出 2–3 套权衡清晰的简洁方案与首选推荐，确认后再实施。
2. **真机全链路精准走查，不图快、只求准**：
   > 不要满足于纯静态代码审查或单元测试通过——遇到体验优化或大版本收口时，要求 AI 在真实 Electron 环境与真实本地库中逐页、逐功能实际操作并截屏肉眼检查，**从人类使用习惯而非 AI 假设出发**记录体验卡点，先汇总问题清单与优化方案，再逐批修复。
3. **体验自检六问（每次改动前/后过一遍）**：
   - 提示是不是太多、停留太久？
   - 文案和占位符是不是太啰嗦、太 AI 化？
   - 布局有没有错位、截断、拥挤或多余空隙？
   - 用户常用展开/收起或偏好状态记住没有？
   - 高频列表有没有右键菜单、快捷删除、多选批量删除与撤销？
   - 新增窗口/网页/缓存会不会常驻占内存、关不干净？
4. **验证与本地交付闭环**：
   - 每次改动交付前必须完成：`npm run build`（类型检查 + 打包 + CSS/运行时依赖门禁）+ `npm test`（全量单测 100% 通过）+ 关键改动真机实测与截图核验。
   - **macOS 本地迭代固定签名流**（[`AGENTS.md`](./AGENTS.md) 强制规则）：推送 `origin/main` 后自动退出旧进程 → `npm run install:mac`（仅构建单架构 arm64，使用永久 `MarkVault Local Dev` 证书签名，保留系统屏幕录制与辅助功能 TCC 权限）→ `rm -rf dist` 清理产物 → 重启 `/Applications/MarkVault.app` 并验证 `codesign`（无 ad-hoc `cdhash`）与进程存活。

---

## 本地开发、测试与打包

环境要求：Node.js `>= 22 LTS`、Git（macOS 构建原生辅助程序需安装 Xcode Command Line Tools）。

```bash
npm install               # 安装依赖
npm run dev               # 启动本地开发模式
npm run typecheck         # 主进程 + 渲染进程 TypeScript 类型检查
npm test                  # 校验语义 CSS 门禁 + 运行全部 Vitest 单测（100 文件 / 653+ 用例）
npm run build             # 完整生产构建（类型检查 + 原生助手 + Vite 打包 + 产物依赖校验）
npm run install:mac       # macOS 本地单架构 arm64 构建、固定证书签名并安装到 /Applications
npm run build:mac         # 打包 macOS 发行版（.dmg / .zip）
npm run build:win         # 打包 Windows 发行版（setup.exe + 绿色免安装 .zip）
npm run release:hot       # 构建 Ed25519 签名热更新包（约 4 MB）
```

---

## 常见问题

<details>
<summary><b>1. Windows 新建或打开仓库提示 EPERM 权限错误？</b></summary>

通常是目录选在受保护位置（如 `C:\Program Files`、磁盘根目录或软件安装目录内），或被 Windows 受控文件夹访问 / 杀毒软件拦截。请点击欢迎页 **「一键使用默认目录」**（`文档\MarkVault`），或将 `MarkVault.exe` 加入安全软件白名单。

</details>

<details>
<summary><b>2. 升级或热更新会覆盖笔记或清空快捷键吗？</b></summary>

不会。笔记位于你自选的仓库目录，配置、快捷键与插件状态保存在系统用户数据目录，与程序本体完全隔离。

</details>

<details>
<summary><b>3. 多台电脑同时编辑同一篇笔记会丢内容吗？</b></summary>

不会。同步引擎基于三方合并保留双方正文并生成 `[冲突副本]`，应用内可直接逐行对比挑选。

</details>

---

## 开源协议

本项目基于 [**MIT License**](./LICENSE) 开源，欢迎提交 Issue 与 Pull Request。

Copyright © 2026 **Xuesong Tang**
