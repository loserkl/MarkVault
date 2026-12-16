<div align="center">

# MarkVault

**离线优先的跨平台 Markdown 知识库、桌面效率工作台与本地 AI 工作室**

支持 macOS 与 Windows · 数据本地掌控 · 无损 Git 多端同步 · 100+ 实用工具 · 可选本地/云端 AI 与扩展工坊

[![License](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-lightgrey.svg)](https://github.com/loserkl/MarkVault/releases)
[![GitHub Stars](https://img.shields.io/github/stars/loserkl/MarkVault?style=flat&logo=github)](https://github.com/loserkl/MarkVault/stargazers)
[![Gitee Stars](https://gitee.com/losertangxuesong/mark-vault/badge/star.svg?theme=dark)](https://gitee.com/losertangxuesong/mark-vault/stargazers)

[GitHub 仓库](https://github.com/loserkl/MarkVault) · [Gitee 国内镜像](https://gitee.com/losertangxuesong/mark-vault) · [工作区布局](#界面布局与工作区一览) · [核心功能](#核心功能) · [下载安装](#下载与安装) · [系统架构](#系统架构) · [插件与扩展](#扩展性与插件体系) · [开发与协作规范](#开发规范与人机协作约定)

<br>

<img src="./docs/screenshots/01-editor-workspace.png" alt="MarkVault 主写作工作台" width="960" />

</div>

---

## 为什么选择 MarkVault？

**MarkVault** 将 **「本地 Markdown 知识库」**、**「高频桌面效率工具箱」** 与 **「可控的本地化 AI 工作台」** 融为一体，既能断网秒开写作，也能随手呼出百款桌面小工具处理日常工作：

- **数据完全归你所有**：笔记、SQLite WAL/FTS5 索引与附件均保存在本地文件夹，不绑定任何云账号，断网亦可全功能使用；支持多库随时切换与独立笔记密码锁。
- **三方无损 Git 同步**：绑定自有 Gitee / GitHub / GitLab 私有仓库即可自动同步；不同笔记无感合并，同篇并发冲突必保留双方正文并生成 `[冲突副本]` 逐行比对，绝不静默丢数据。
- **百款随手可用的桌面工具**：53 款独立 UI 工作台 + 51 款高频转换/脚本工具，覆盖截图贴图与美化、离线 OCR、磁盘空间分析、剪贴板历史、多盘文件快搜、桌面便签、悬浮待办、窗口分屏、防休眠、智能记账与开发办公处理；支持全局快捷键一键呼出并写回笔记。
- **可控的 AI 平台与扩展工坊**：零遥测、默认不外联；按需接入 OpenAI / Anthropic / DeepSeek / Ollama 等接口后，即可使用统一 **AI 中心**、知识库混合检索（RAG）、待确认安全 Agent 操作、Token 用量账本，以及用自然语言直接构建离线小工具的 **AI 扩展工坊**。

---

## 界面布局与工作区一览

MarkVault 采用 **「左侧三段式导航栏 + 宽幅内容工作区 + 按需呼出多窗口」** 的轻量桌面布局，浅色陶瓷质感与护眼深色模式均经过完整视觉打磨：

| 区域 | 布局结构与核心作用 |
| --- | --- |
| **左侧导航栏（`NavRail`）** | 支持图标/文字展开与一键收起，顶部快捷切换本地仓库；清晰分为三段：**笔记管理**（首页 / 全部笔记 / 文件目录 / 收藏夹 / 标签筛选）、**日常记录**（今日日记 / 日程提醒）、**AI 与插件**（AI 中心 / 插件中心 / 动态排名的 4 个高频工具）；底部为同步冲突、废纸篓与设置入口。 |
| **首页工作台（`Home`）** | 顶部全局检索与新建入口 → **置顶插件工作台**（两行紧凑网格、自定义分类、拖拽排序、右键固定/设快捷键/彻底关闭后台网页，并内置交互式 `PageGuide` 聚光灯导览）→ **最近编辑与今日待办分栏**（支持自然语言一行录入定时/循环提醒）→ 可按需展开的写作热力图与今日概览。 |
| **三视图写作工作区** | 支持 **写作（所见即所得） / 源码分栏 / 阅读** 一键切换，默认宽幅正文；左侧为可收起目录/笔记列表，右侧支持 **大纲与双链检查器** 及 **极简 AI 侧边栏**（支持拖入笔记上下文、选中文字呼出 Inline AI 与 Diff 对比回写）。 |
| **AI 中心（`AiHub`）** | 独立一级页面，整合 **统一对话中心**（笔记对话 / 插件问 AI / 工坊会话一键续聊）、**Token 与费用账本**（全宽 Bento 仪表盘）、**AI 扩展与知识库索引管理** 三大视图。 |
| **桌面多窗口与悬浮层** | 常用插件支持独立窗口并行打开；另有 **桌面悬浮待办小工具**（可折叠迷你条）、**多窗彩色桌面便签**、**全局屏幕标尺**、**截图与贴屏层** 及 **隔离式在线 Web / 本地 HTML 窗**。 |
| **设置中心（10 个分组）** | 内置关键词实时检索设置项，分为 **工作台**（通用 / 外观 / 编辑器 / 快捷键 / 提醒与通知）、**连接**（同步 / AI 模型）、**维护**（数据与备份 / 工具与导入 / 关于与隐私）。 |

---

## 核心功能

### 1. 流畅写作、知识管理与无损粘贴
- **三视图与块级体验**：TipTap 富文本（斜杠命令 `/`、块级拖拽手柄、任务清单、折叠块）、CodeMirror 6 源码分栏与沉浸阅读模式；内置双链 `[[笔记]]`、目录大纲折叠、KaTeX 数学公式、Mermaid 与非 IT 友好可视化流程图。
- **Office / WPS / 飞书无损粘贴**：从 Word、WPS、Excel、Numbers、Google Docs、飞书或网页复制粘贴至正文，自动还原多级列表、标题、粗斜体/高亮/行内代码、Excel 合并单元格（`colspan`/`rowspan`）、单元格换行、对齐方式与内嵌图片，并自动过滤 Office 附带的合成预览图干扰。
- **全格式导入导出 & 毫秒检索**：支持 Markdown、Word（`.docx`/`.doc`）、PDF、Excel、CSV、HTML、TXT 批量导入与多格式导出；SQLite FTS5 全文检索，按 `Cmd / Ctrl + K` 随时直达笔记、标签、目录与命令。
- **自然语言日程与桌面待办**：直接输入「5 分钟后每隔 1 小时喝水」「工作日 9 点到 18 点每 45 分钟」自动识别时间与循环，支持右键菜单、多选批量管理与一键撤销。

### 2. 统一 AI 平台与对话式扩展工坊（按需启用）
- **多协议与五档模型路由**：兼容 OpenAI Chat / Responses API、Anthropic Messages、DeepSeek 及 Ollama 本地模型；支持 **主力对话 / 快速模型 / 深度推理 / 多模态识图 / 向量模型** 五档路由，输入框直控思考深度（Reasoning Effort）与写作风格。
- **知识库混合 RAG 与安全 Agent**：本地分块向量索引 + 全文混合检索，自动附带引用来源并严格排除加锁笔记与敏感凭据；支持个人记忆编辑、Git 提交摘要、每日复盘与周报；Agent 只读查询自动完成，涉及新建/追加笔记、打标签、建提醒等写操作全部以 **操作确认卡片** 呈现，确认前绝不改动数据。
- **AI 扩展工坊（离线小工具生成器）**：用自然语言对话即可生成离线 HTML/JS 桌面小工具或 AI 提示词插件，支持实时预览、运行错误自动检测与修复循环、版本快照回滚及 `.mvext.json` 导出分享；通过 **v2 安全宿主能力桥** 可在用户授权下安全调用目录搜索、截图、本地 OCR 与脱敏剪贴板。
- **Token 与成本账本**：本地按月滚动记录调用日志（`.local/ai-usage-YYYY-MM.jsonl`），结合内置主流模型价格表与本地估算回退，直观掌握各模型与场景的消耗情况。

### 3. 100+ 离线效率工具与原生系统集成
所有工具均支持独立窗口运行、全量注册至全局快捷键设置，并支持跨工具流转（Handoff）、一键「问 AI」与写回笔记：

| 场景分类 | 代表工具（53 款独立 UI 工作台 + 51 款官方转换/脚本工具） |
| --- | --- |
| **系统与桌面效率** | **磁盘空间分析**（旭日图 / 矩形树图 / 安全回收篮清理）、**窗口管理**（跨屏分屏排布与布局快照复原）、**文件搜索**（多盘符极速查找）、**防止休眠**（定时与电池保护）、**屏幕标尺**（像素测距/边缘吸附/放大镜取色）、**Wi-Fi 密码查看**（调用系统原生通道） |
| **捕获、收纳与记录** | **截图与贴图**（选区/窗口吸附、标注、贴屏）、**截图美化**（渐变背景/圆角阴影/窗口外壳）、**离线 OCR 识字**、**剪贴板历史**、**万能收纳盒**、**文件中转站**（跨应用暂存与原生拖出/ZIP 打包）、**桌面便签**（多窗彩色置顶/透明度/转存笔记）、**文字卡片**（金句/代码高清分页图） |
| **办公、生活与文档** | **智能记账**（自然语言记账与预算统计）、**番茄专注**、**人生进度条**、**文档对比**（Word / Markdown 逐行比对）、**数据比对**、**表格快贴**、**富文本转 MD**、**文本脱敏**、**中文排版与简繁**、**清单核对**、**金额与税率**、**流程图工具**、**截图拼接**、**图片压缩工坊** |
| **研发与数据处理** | **JSON 工具 / 批量取值 / 转代码**（Java/TS/Go/DDL）、**API 接口调试**、**SQL 工作台 / IN 转义**、**日志分析**、**万能数据转换**（JSON/YAML/XML/Excel）、**正则实验室**、**Cron 表达式**、**JWT 解析**、**密码与加解密**、**文件校验**、**命令收藏夹**、**网络与链接**、**编号与批量造数** |
| **在线 Web 与本地 HTML** | 隔离式内嵌浏览器窗口，支持接入任意网址或本地 HTML 单页应用；默认关闭即彻底销毁进程释放内存，支持逐插件按需开启「后台保活」。 |

### 4. 隐私安心与本地优先保障
- **默认零后台联网**：无遥测、无埋点上报，内置网络访问审计日志与严格离线模式；Git Token 与 AI API Key 经系统安全存储加密保存（macOS 钥匙串 / Windows DPAPI），绝不写入笔记仓库。
- **开机自启与托盘常驻**：支持开机自启、静默最小化至系统托盘，零打扰随叫随用。

---

## 界面预览

| 首页工作台（置顶工具 · 最近笔记 · 今日提醒） | 统一 AI 中心（对话 · Token 账本 · 扩展工坊） |
| :---: | :---: |
| ![首页工作台](./docs/screenshots/02-home-workbench.png) | ![AI 中心](./docs/screenshots/06-ai-hub.png) |
| **百款插件与工具市场（含在线 Web / 本地 HTML）** | **磁盘空间分析（旭日图 / 矩形树图 / 安全清理）** |
| ![插件市场](./docs/screenshots/03-plugin-center.png) | ![磁盘空间分析](./docs/screenshots/07-disk-analyzer.png) |
| **日程与待办分栏工作台（自然语言定时）** | **护眼深色模式（Obsidian 暗黑主题）** |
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

- **Windows**：个人开源项目未购买商业代码签名，若弹出 SmartScreen 提示，点击 **「更多信息」→「仍要运行」** 即可。
- **macOS**：拖入 `/Applications` 后，如提示「已损坏」或「无法验证开发者」，在终端执行一次：
  ```bash
  xattr -cr /Applications/MarkVault.app
  ```

</details>

### 三步快速上手
1. **选择笔记目录**：首次打开点击 **「一键使用默认目录」**（`文档/MarkVault`），或任选普通文件夹（避开软件安装目录），也可直接拉取已有 Git 仓库恢复。
2. **（可选）多端同步与 AI**：在 **设置 → 同步** 绑定私有 Git 仓库；在 **设置 → AI 模型** 配置自有 API Key 或本地 Ollama 即可开启 AI 中心与扩展工坊。
3. **高频快捷键**：`Cmd/Ctrl + K`（全库搜索与命令面板）、`Cmd/Ctrl + N`（新建笔记）、`Cmd/Ctrl + Shift + P`（插件中心）；其余全局快捷键均可在 **设置 → 快捷键** 或首页卡片右键直接绑定。

### 在线热更新
首次安装后，后续常规版本可通过应用内 **约 4 MB Ed25519 签名热更新** 秒级升级，完全保留本地笔记、配置与快捷键：
- **设置 → 关于与隐私 → 软件更新** → 填入更新源（国内推荐 `https://gitee.com/api/v5/repos/losertangxuesong/mark-vault/releases/latest`，海外可用 `https://api.github.com/repos/loserkl/MarkVault/releases/latest`）→ 检查更新并一键热更新重启（内置启动自检与失败自动回滚保护）。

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
| `src/main/ai/` | 统一 AI 平台核心：`aiGateway.ts`（OpenAI / Responses / Anthropic / Ollama 多协议网关与并发限流）、`aiIndex/`（本地向量分块与混合检索）、`aiTools.ts`（安全 Agent 工具集）、`aiHistoryDb.ts`、`usageLedger.ts`（Token 账本）、`gitDigest.ts` |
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

MarkVault 在主进程、后台 Worker 与渲染进程之间建立了**可观测、可分级、可主动释放**的内存治理体系（见 `src/main/core/memoryManager.ts`、`src/main/plugins/pluginRuntimeRegistry.ts` 与 `src/renderer/src/utils/cacheRegistry.ts`）：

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
npm run release:hot       # 构建 Ed25519 签名热更新包（约 4 MB）
```

---

## 常见问题

<details>
<summary><b>1. Windows 新建或打开仓库提示 EPERM 权限错误？</b></summary>

通常是目录选在受保护位置（如 `C:\Program Files`、磁盘根目录或软件安装目录内），或被 Windows 受控文件夹访问 / 安全软件拦截。请点击欢迎页 **「一键使用默认目录」**（`文档\MarkVault`），或将 `MarkVault.exe` 加入安全软件白名单。

</details>

<details>
<summary><b>2. 升级或热更新会覆盖笔记或清空快捷键吗？</b></summary>

不会。笔记位于你自选的仓库目录，配置、快捷键、AI 档案与插件状态保存在系统用户数据目录，与程序本体完全隔离。

</details>

<details>
<summary><b>3. 多台电脑同时编辑同一篇笔记会丢内容吗？</b></summary>

不会。同步引擎基于三方合并保留双方正文并生成 `[冲突副本]`，应用内可直接逐行对比挑选。

</details>

<details>
<summary><b>4. 不配置 AI 也能正常使用吗？</b></summary>

完全可以。AI 能力为纯可选模块，未配置接口时零后台外联，所有笔记写作、Git 同步与离线效率工具均可完整使用。

</details>

---

## 开源协议

本项目基于 [**MIT License**](./LICENSE) 开源，欢迎提交 Issue 与 Pull Request。

Copyright © 2026 **Xuesong Tang**
