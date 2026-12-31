# MarkVault 系统架构与核心工程设计

[← 返回产品主页 README](./README.md) · [架构不变量](#工程规模与架构不变量) · [系统总架构](#五层进程隔离与系统总架构) · [存储与安全隔离](#存储引擎与隐私隔离架构) · [热更新与 MCP 桥](#签名热更新与本地-mcp-桥) · [窗口隔离与热键引擎](#多窗口域隔离与跨平台键鼠热键引擎) · [编辑器与数据表示](#标准-markdown-数据表示与双引擎编辑器) · [内存与插件运行时](#内存治理状态机与插件运行时) · [工程门禁与构建](#工程门禁与构建发布)

> 本文档面向核心开发者与架构评审者，聚焦 **MarkVault（v0.3.29）** 的进程边界、数据一致性模型、纵深安全防线、热更新引导链、原生 OS 交互机制与工程约束，重点阐述关键设计的 **Why & How**。

---

## 工程规模与架构不变量

### 代码库与运行时量化指标（v0.3.29）

| 维度 | 量化指标 | 工程说明 |
| --- | --- | --- |
| **代码规模** | `518` 个 TS/TSX 文件 · `~280K` LOC | 主进程、渲染端、零依赖共享域严格分层 |
| **跨进程契约** | `521` 个强类型 Preload API · `4` 个特权协议 | `contextIsolation: true` + `nodeIntegration: false`，渲染端零 Node 原语暴露 |
| **存储模型** | `13` 张 SQLite 表（WAL + 增量 FTS5） | 笔记正文 100% 标准 Markdown/GFM 落盘，零私有语法绑定 |
| **离主线程并发** | `3` 个独立 `worker_threads` | SQLite 三方合并、全盘磁盘分析、流式归档压缩全部离主线程 |
| **跨平台原生层** | `3` 个 macOS Swift 二进制 + `3` 个 Win32/PS1 助手 | 接管系统级键鼠热键、离线 OCR 与跨应用窗口排布 |
| **运行时依赖预算** | **严格 `2` 个外部依赖**（`better-sqlite3`, `unpdf`） | 其余依赖全量打入 `out/`，确保 `~5 MB` 覆盖层热更新与 ABI 可控 |
| **自动化验证** | `166` 套核心 Vitest 套件 + 实机 Electron 回归脚本 | 覆盖 CSS 语义门禁、热更新 ABI 守卫、合并一致性与窗口隔离状态机 |

### 六条架构级硬不变量（Architectural Invariants）

1. **Zero-Loss（不丢稿不变量）**：所有本地写盘、粘贴导入、MCP 写入与后台 Git 拉推强制经 `WriteGate` 串行互斥；双端并发修改同一篇笔记时，按主键三方合并绝不覆盖静默丢弃，必生成带 `conflict_source_id` 的独立冲突副本。
2. **Zero-Leak（隐私物理隔离不变量）**：密码文档（`note_kind = 'secret'`）与未解锁笔记从 FTS5 索引、AI 本地向量库、AI 对话、本地 MCP 通道、剪贴板历史、双笔记对照窗六条数据平面同时拦截；全部凭据仅由 OS Keychain（`safeStorage`）存于 `userData`，永不进入可同步的笔记仓库。
3. **100% Standard Markdown Round-Trip（标准语法不变量）**：文字配色、表格单元格底色、框选排版、流程图源码均以标准 GFM / 安全内联 HTML / 注释元数据落盘，用任意外部编辑器打开均完整可读且无私有语法垃圾。
4. **Domain-Isolated Window Ergonomics（窗口域隔离不变量）**：主窗口与桌面悬浮球、快捷工作台、待办小工具、独立插件窗彻底解耦；在任何外部软件中单击悬浮球或按全局热键呼出小工具，绝不连带激活或闪现主窗口。
5. **Bounded Memory & Zero Idle Tax（有界内存不变量）**：50+ 内置工具全量按需懒加载、Worker 线程空闲自动退出、RSS 压力按三档阈值自动裁剪，且内存策略切换绝不删减用户的剪贴板或截图历史数据。
6. **Cryptographically Verified 5 MB Hot-Patching（自愈热更不变量）**：热更新包严格校验 `CURRENT_RUNTIME_ABI` + Ed25519 非对称签名 + SHA-256；覆盖层启动受 3 次崩溃看门狗保护，任意异常同步原子回退内置基线。

---

## 五层进程隔离与系统总架构

MarkVault 基于 **Electron 45.6（Runtime ABI `electron45-sqlite13`）+ React 19 + TypeScript 5.7 + SQLite WAL/FTS5**，按「信任边界」和「阻塞隔离」划分为五层：

<div align="center">
  <img src="./docs/architecture/01-system-topology.png" alt="MarkVault 五层进程隔离与系统总架构" width="960" />
</div>

### 关键分层边界与源码映射

| 层级 | 核心目录 / 模块 | 职责与隔离约束 |
| --- | --- | --- |
| **引导层** | `src/main/bootstrap.ts` | 最薄入口（95 行）：优先抢占单实例锁 → 校验 `CURRENT_RUNTIME_ABI` → 注入 `NODE_PATH` → 引导签名热补丁或同步回退内置 `index.js` |
| **协议与桥接边界** | `src/preload/index.ts` + `src/main/index.ts` | 暴露 521 个强类型 IPC 方法；注册 4 个受控自定义协议：<br>• `vault-asset://`：相对路径防穿越，仅对本地源（`file://` / `localhost`）开放 CORS 供画布标注与 AI 识图无污染导出<br>• `app-bg://custom/`：严格白名单放行 `custom-bg-*` 壁纸文件，阻断任意路径读取<br>• `capture-frame://`：内存零拷贝冻结截图帧，隔离主窗口缩放比例<br>• `mv-local-web://`：注入离线 CSP 承载本地 HTML 工具，与主应用存储隔离 |
| **主进程核心域** | `src/main/core/` | `database.ts`（SQLite WAL/FTS5）、`vaultAccess.ts`（目录合法性与系统受保护路径拦截）、`sqliteMerger.ts`、`converter.ts`、`mcpBridgeService.ts` + `mcpStdioShimSource.ts`、`windowIsolationCoordinator.ts`、`windowTogglePolicy.ts`、`globalShortcutManager.ts`、`macEventTapBridge.ts`、`winMouseHookBridge.ts`、`memoryManager.ts`、`networkGuard.ts`、`hotUpdateState.ts`、`updateService.ts`、`reminderScheduler.ts`、`webhookService.ts`、`fsRetry.ts` |
| **同步与 AI 子系统** | `src/main/sync/`<br>`src/main/ai/` | 同步：`writeGate.ts`、`pipeline.ts`、`scheduler.ts`、`workerClient.ts`、`syncWorker.ts`、`errors.ts`<br>AI：`aiGateway.ts`（OpenAI / Responses / Anthropic / Ollama 统一路由与限流）、`aiIndex/`（本地分块与向量检索）、`aiTools.ts`、`aiHistoryDb.ts`、`usageLedger.ts`、`gitDigest.ts` |
| **插件宿主与 Worker** | `src/main/plugins/` | `pluginStore.ts`、`pluginRuntimeRegistry.ts`、`pluginSdkBridgeService.ts`、`webToolView.ts` + `webToolFindScripts.ts`、`clipboardHistoryService.ts` + `clipboardPrivacy.ts`、`screenshotService.ts`、`folderSearchService.ts`、`diskAnalyzerService.ts` + `diskAnalyzerWorker.ts`、`fileShelfService.ts` + `fileShelfZipWorker.ts` |
| **共享纯域层** | `src/shared/` | **零 Electron / 零 DOM 依赖**的纯 TypeScript 业务逻辑（`noteColors.ts`、`noteHtml.ts`、`tableLayout.ts`、`flowchartCodec.ts`、`flowchartSvgRenderer.ts`、`secretDocument.ts`、`mcpBridge.ts`、`floatingOrb.ts`、`updateConfig.ts`），主进程、渲染端与 Vitest 直接共享 |
| **原生 OS 助手层** | `native/macos/*.swift`<br>`native/windows/*.ps1` | macOS：`markvault-hotkey-tap`（CGEventTap）、`markvault-ocr`（Apple Vision）、`markvault-window-mgr`（AXUIElement）<br>Windows：内嵌按需落盘的 `WH_MOUSE_LL` 鼠标钩子、`markvault-ocr.ps1`、`markvault-window-mgr.ps1` |

---

## 存储引擎与隐私隔离架构

<div align="center">
  <img src="./docs/architecture/02-storage-sync-isolation.png" alt="WriteGate 零丢稿三方合并流水线与六维隐私物理隔离墙" width="960" />
</div>

### 1. SQLite WAL + 异步增量 FTS5 设计
- **Schema 构成**（`src/main/core/schema.ts`）：13 张核心表，涵盖实体表（`folders`、`notes`、`tags`、`note_tags`、`attachments`、`note_attachments`、`reminders`、`note_versions`、`sync_logs`、`app_meta`）与全文检索表（`fts_pending_updates`、`notes_fts`、`note_fts_map`）。
- **为什么采用异步 FTS5 队列**：在 5 万字长文档连续键入场景下，同步维护 FTS5 倒排索引会产生可感知的主线程抖动。MarkVault 在写入事务中仅插入轻量的 `fts_pending_updates` 脏标记，再由后台批量合入 `notes_fts`，兼顾毫秒级全库检索与零掉帧编辑手感。

### 2. WriteGate 串行闸门与加固 Git 同步流水线
- **读写互斥**（`src/main/sync/writeGate.ts`）：编辑器自动保存、`Cmd/Ctrl+V` 文件批量导入、外部 MCP 写入、以及定时 Git 拉推全部排队进入同一个异步互斥闸门，从根源消除 SQLite 半写状态与并发锁冲突。
- **Git 子进程安全加固**（`src/main/sync/pipeline.ts`）：每次调用系统 Git 强制附加防御参数：
  - `-c core.hooksPath=/dev/null`（Windows 为 `NUL`）—— 阻断恶意仓库中的自定义 Hook 代码执行；
  - `-c core.fsmonitor=false` 与 `-c protocol.ext.allow=never` —— 阻断 `fsmonitor` / `ext::` 命令注入面；
  - `-c core.longpaths=true` 与 `-c core.autocrlf=false` —— 规避 Windows 260 字符路径截断与换行符抖动。
- **离主线程三方合并**（`syncWorker.ts` + `sqliteMerger.ts`）：在独立 Worker 线程按笔记主键对 Base / Local / Remote 三份库快照执行字段级与正文级合并；同篇并发编辑保留双方完整内容并生成带 `conflict_source_id` 的独立冲突副本，经 `verifySqliteFile` 完整性校验和 `fsRetry.ts`（兼容 Windows 杀软读锁退避）原子替换回写。
- **目录合法性守卫**（`vaultAccess.ts`）：前置拒绝 `C:\Windows`、`Program Files`、磁盘根目录及 MarkVault 自身安装目录，防止 Windows 权限拦截（`EPERM`）与覆盖更新误删笔记。

### 3. 六维隐私隔离墙与外联熔断审计
- **受保护域隔离**：密码文档（`note_kind = 'secret'`，默认掩码 15 秒自动复隐）与整篇加锁笔记在 FTS5 索引、`aiIndex` 向量切块、AI 工具调用、本地 MCP 通道、剪贴板历史监控（敏感源跳过落盘并在 30 秒后自动清空剪贴板）以及 `NoteReferencePane` 分屏对照六条通路统一硬拦截。
- **外联治理与凭据分离**（`networkGuard.ts`）：不配置同步与 AI 时零后台网络请求；开启「严格离线模式」后在应用层与 `webRequest` 双重熔断一切非回环请求；外联审计环缓冲（250 条）自动擦除 URL Query、API Key 及飞书/钉钉/企微 Webhook Token；所有密钥经 Electron `safeStorage` 加密落盘 `userData`。

---

## 签名热更新与本地 MCP 桥

<div align="center">
  <img src="./docs/architecture/03-hot-update-and-mcp.png" alt="5 MB Ed25519 签名热更新引导链与零依赖本地 MCP 安全桥" width="960" />
</div>

### 1. 覆盖层热更新引导链（为什么只需 5 MB 而无需重装 100 MB）
Electron 发行包 95% 的体积来自 Chromium、Node.js 与原生二进制，日常迭代变更集中在 `out/`（Main / Preload / Renderer / Worker JS 产物，压缩后约 `5.0 MB`）。MarkVault 通过两阶段引导机制实现安全增量热更：
- **离线签名与双源分发**（`scripts/build-hot-update.mjs`）：打包 `out/` 计算 SHA-256，使用本地离线 Ed25519 私钥签署清单 `markvault-update.json`（内含 `version`、`runtimeAbi`、`sha256`、`sizeBytes`），同时发布至 Gitee 与 GitHub Releases。
- **ABI 门禁与硬依赖约束**（`src/shared/updateConfig.ts` + `tests/hot-updater.test.ts`）：
  - `package.json` `dependencies` 严格锁定为 `['better-sqlite3', 'unpdf']` 两个包（自动化测试强拦截任何新增外部依赖）；
  - 变更 Electron 主版本或原生模块 ABI 时递增 `CURRENT_RUNTIME_ABI`（当前 `electron45-sqlite13`），老客户端检测到 ABI 不匹配自动切换为引导下载完整安装包。
- **启动看门狗与无感回滚**（`src/main/bootstrap.ts` + `hotUpdateState.ts`）：
  - **关键时序**：`app.requestSingleInstanceLock()` 必须早于 `resolveBootTarget()` 执行，防止 Windows 重启交接或误双击导致副实例递增 `pendingAttempts` 触发误回滚；
  - 校验通过后注入 `app.asar.unpacked/node_modules` 至 `NODE_PATH`（自动继承到主进程与全部 `worker_threads`），动态加载覆盖层入口；
  - 若同步抛出异常或连续 `3` 次启动未能到达就绪信号，自动将该版本写入 `failedVersions` 并原子回退至 `lastGoodVersion` 或内置 `app.asar`。

### 2. 零 Node.js 依赖本地 MCP 安全通道
实现位于 `src/main/core/mcpBridgeService.ts` 与 `src/main/core/mcpStdioShimSource.ts`：
- **消除系统环境依赖**：MCP stdio 桥接脚本以源码字符串内嵌于主进程构建产物，应用启动时同步写出 `~/.markvault/markvault-mcp.mjs`；写入客户端配置时统一指定 MarkVault 自身可执行文件 + `ELECTRON_RUN_AS_NODE=1`，Windows / macOS 用户零 Node.js 环境开箱即用，且随 5 MB 热更新同步升级。
- **防 DNS Rebinding 与 CSRF 纵深防线**：本地 HTTP JSON-RPC 服务仅绑定 `127.0.0.1` 随机端口，强制校验 `Host` 必须为合法 loopback 地址，直接拒绝携带浏览器 `Origin` 请求头的跨站调用；鉴权采用 256-bit 随机 Bearer Token（`0600` 权限落盘 `~/.markvault/bridge.json`，支持密钥轮换后 stdio 桥动态重载续期）。
- **权限分级与客户端安全合并**：暴露目录、检索、读写、每日总结归并、待办提醒等 12 个原生工具，支持 `read-only` / `safe-write` / `read-write` 三级权限，默认禁删（开启软删除后仅移入废纸篓并同步清理向量索引，密码/加锁目录递归阻断）；一键接入 Antigravity（优先 `~/.gemini/config/mcp_config.json` 并兼容旧路径）、CodeBuddy、WorkBuddy、Cursor、Claude Code、Codex CLI、Trae、Windsurf、VS Code、Claude Desktop，合并 JSON/TOML 仅触达 `markvault` 键位。

---

## 多窗口域隔离与跨平台键鼠热键引擎

<div align="center">
  <img src="./docs/architecture/04-window-domains-and-hotkeys.png" alt="多窗口域隔离状态机与跨平台全局键盘鼠标热键引擎" width="960" />
</div>

### 1. 为什么常规 Electron 悬浮窗会闪现主窗口，以及 MarkVault 的解法
在 macOS AppKit 中，只要调用 `win.show()` / `app.focus()` 激活 `NSApp`，系统会自动把同一进程下所有未隐藏的普通 `NSWindow` 一起提至前台——这就是桌面悬浮球点击时“主笔记窗口突然闪一下又消失”的根因。
- **八域隔离协调器**（`src/main/core/windowIsolationCoordinator.ts`）：将窗口拆分为 `main` 与 7 个独立辅助域（`orb`、`orb-menu`、`widget`、`plugin`、`sticky`、`capture`、`ruler`），由纯函数决策状态机 `decideIndependentRevealAction` / `decideMainWindowRevealAction` 统一编排：
  - **macOS `orb` / `orb-menu`**：采用原生 `ElectronNSPanel`（`type: 'panel'`，携带 `NSWindowStyleMaskNonactivatingPanel`），打开快捷工作台仅 `makeKeyAndOrderFront` 而不激活 `NSApp`，主窗与当前外部软件零扰动；
  - **macOS 独立插件与待办**：呼出前若外部应用在前台，先记录外部应用 PID、隐藏未聚焦主窗并收纳被遮挡的非置顶插件，再以全屏/跨 Space 安全位置呈现目标窗，关闭时自动将焦点归还外部应用；
  - **Windows 前台焦点锁破除**：非置顶辅助窗后台呼出采用瞬时 `alwaysOnTop` 闪切绕过 Win32 Foreground Lock，随后立即恢复普通层级；
  - **人因二次快捷键切换**（`windowTogglePolicy.ts`）：重复按下热键时，若窗口被其他应用遮挡绝不关闭而是先置顶聚焦；对剪贴板、悬浮工具等仅在「可见置顶且鼠标位于窗口有效区（兼容 18px 偏移）」时收起，否则迁移到光标所在的当前屏幕。

### 2. 统一键盘 + 鼠标全局快捷键引擎
实现位于 `src/main/core/globalShortcutManager.ts`、`macEventTapBridge.ts`、`winMouseHookBridge.ts`：
- **键盘与鼠标统一抽象**：一套规范化器同时处理键盘组合（支持 5 套全局前缀一键批量切换：macOS 默认 `Alt+Shift`，Windows 新装默认 `Control+Alt` 避开 Win32 `Alt+Shift` 切换输入法及常见软件冲突）与鼠标按键（`MouseMiddle`、`Mouse4`、`Mouse5` 及 `Mod + Mouse`），所有内置功能与已启用插件共享同一套键位注册与冲突检测表。
- **双平台原生捕获**：
  - **macOS**：进程外编译的 Swift 原生助手 `markvault-hotkey-tap` 挂载系统级 `CGEventTap`，高优先级同时拦截键盘热键与鼠标中/侧键，绕过 IDE 与第三方工具抢占；支持 TCC 辅助功能状态探测与一键「重新抢占」。
  - **Windows**：键盘热键走 Electron `RegisterHotKey`（启动注册失败自动 1.5s 延迟重抢，应对开机竞态），鼠标中键/侧键由内嵌按需落盘的 `WH_MOUSE_LL` 低级钩子（`winMouseHookBridge.ts`）捕获。
- **零死锁录制锁**：进入设置页录制新快捷键或按键拦截诊断时暂停 OS 热键监听；窗口失焦、隐藏或关闭时强制释放暂停锁，杜绝异常退出导致的热键永久失效。

---

## 标准 Markdown 数据表示与双引擎编辑器

MarkVault 在不破坏标准 Markdown 生态的前提下，实现了接近现代文档工具的排版与表格能力：

| 能力 | 落盘表示（100% 标准兼容） | 工程实现要点 |
| --- | --- | --- |
| **文字前景色 / 背景色** | 合并单个 `<span data-mv-color="..." data-mv-bg="..." style="color:...;background-color:...">` | 应用内按亮/暗语义 Token 自动保证对比度，外部编辑器按内联样式原生显示；经 `sanitizeNoteHtml` 正则白名单防 XSS |
| **表格整格底色与排版** | `<!-- markvault:table {"cellBg":{"r,c":"..."}} -->` 紧邻标准 GFM 表格 | 行列增删、上下/左右移、按列智能排序（固定首行表头 + 末行合计）全部封装为单步可撤销 ProseMirror Transaction，单元格颜色元数据同步重映射 |
| **表格计算与双通道外发** | 内存态多格 `CellSelection` 实时求值（自动过滤日期/编号/长句） | 悬浮工具栏一键写入纯 `<table>` HTML + TSV（无损粘贴 Excel / 飞书），或离线 Canvas 按 2x Retina（限 8192px 纹理上限）导出高清 PNG 卡片直发微信并立即清零 Canvas 释放显存 |
| **格式刷 / 图片标注 / 对照** | 标注后按原图分辨率 PNG 写入 `assets/` 并替换 `rawSrc`（支持 `Mod+Z`） | 双模格式刷（单击单次 / 双击锁定连续刷 / `Esc` 退出，保留超链接 `href`）；图片标注支持矩形/箭头/边缘防裁切文字/均值马赛克；双笔记分屏复用只读 `PreviewPane` |
| **流程图 & 泳道图画布** | 标准 Mermaid 代码块（含节点与泳道定义） | `@xyflow/react` 14 种节点形状 + 横/纵向泳道容器归组联动，经 `flowchartCodec.ts` 与 Mermaid 源码双向同步；正文 1:1 纯 SVG 渲染（`flowchartSvgRenderer.ts`），导出 MD/HTML/PDF/Word 经 `mermaidExportMap.ts` 预渲染 2x PNG |

---

## 内存治理状态机与插件运行时

### 1. 三档 RSS 压力治理（`src/main/core/memoryManager.ts`）

| 策略档位 | 预警 / 自动裁剪 / 高压 / 临界阈值 | 后台静默裁剪延迟 | `SyncWorker` 空闲回收 |
| --- | --- | --- | --- |
| `eco`（省内存） | `320 / 420 / 560 / 720 MB` | `25 s` | `15 s` |
| `balanced`（均衡 · 默认） | `450 / 620 / 750 / 960 MB` | `60 s` | `45 s` |
| `performance`（性能优先） | `600 / 850 / 1050 / 1350 MB` | `3 min` | `90 s` |

- **历史容量与内存策略严格解耦**：切换内存档位只控制进程常驻缓存与后台回收节奏，绝不裁剪用户的剪贴板或截图历史记录；
- **跨进程协同裁剪**：渲染端大缓存统一接入 `registerMemoryCache()` 响应 `app:memory-trim`；重量级插件服务由 `pluginRuntimeRegistry.ts` 懒加载注册并在关闭或高压时回收；大文本/超大表格粘贴由 `largePasteGuard.ts` 做分片上限与异步进度防护。

### 2. 五类插件执行模型（`pluginStore.ts` / `workbenchPlugins.ts`）

| 插件类型 (`kind`) | 执行隔离与生命周期 | 典型实例 |
| --- | --- | --- |
| `builtin-ui` | 独立 React 分包懒加载独立窗（50+ 款），关闭即释 | 剪贴板历史（多选分隔符合并、单条复制保序）、JSON 工作台（保序 + 左右锚点双向滚动联动）、文件搜索（文件名/搜内容 + 空格预览）、截图贴图/OCR、磁盘分析 |
| `transform` | 零副作用声明式纯函数管线 | 文本清洗、SQL IN 转义、编解码、字段脱敏 |
| `script` | Boop 兼容隔离 JS 沙箱（`scriptRunner.ts`），高频内置脚本走 `officialBatch1FastRunner.ts` 同步直跑 | 社区转换脚本、自定义格式化脚本 |
| `web-tool` | 独立 Session `WebContentsView`（`persist:markvault-web-tools`）或 `mv-local-web://` | 外部后台/文档与本地 HTML 独立窗；支持右键改名、DOM 级全量 `Cmd/Ctrl+F`、默认即关即释 + 按需闪电保活 |
| `ai-tool` | AI 工具工坊生成的可导出单页应用（`.mvext.json`） | 受 v2 能力授权与限流桥（`pluginSdkBridgeService.ts`）管控，支持版本快照回滚 |

---

## 工程门禁与构建发布

### 自动化工程门禁（CI / `npm test` / `npm run build` 强校验）
- **语义 CSS 与 UI 组件规范**（`scripts/check-css.mjs` + `tests/ui-conventions.test.ts`）：禁止硬编码 `#xxxxxx`、`text-white`、`text-[Npx]`、`rounded-[Npx]`、`rounded-2xl`、`z-[N]`、`transition-all`；禁止原生 `<select>` 与裸 `<button>` 拼装常规控件；Lucide 图标统一 `strokeWidth={1.75}` 或 `2`。
- **热更新依赖与 ABI 守卫**（`tests/hot-updater.test.ts`）：校验 `package.json` 生产依赖白名单（仅 `better-sqlite3`、`unpdf`）与打包产物完整性，防止意外引入未随热更新分发的外部包。
- **跨窗口 IPC 安全规约**：窗口自销毁类 IPC 必须先返回 Promise 响应，再通过 `setImmediate()` 异步执行 `win.destroy()`，杜绝渲染端调用方悬挂或竞态报错。
- **实机兼容性与性能回归**：除 `166` 套 Vitest 单元/集成测试外，`scripts/test-compat-baseline.cjs`、`test-compat-faults.cjs`、`test-desktop-shortcuts.cjs`、`test-desktop-tuning.cjs` 提供真实 Electron 进程级兼容性与故障注入验证。
- **macOS 固定证书开发签名**（`scripts/sign-mac-local.mjs`）：本地开发重打包统一使用固定证书 `MarkVault Local Dev` 签名，消除 ad-hoc `cdhash` 变动导致的系统录屏与辅助功能 TCC 权限丢失。

### 本地开发与发布命令

环境要求：Node.js `>= 22 LTS`、Git（macOS 构建原生 Swift 助手需 Xcode Command Line Tools）。

```bash
npm install               # 安装依赖
npm run dev               # 启动本地开发模式
npm run typecheck         # 主进程 + 渲染进程 TypeScript 严格类型检查
npm test                  # CSS 语义门禁 + 全量 166 套 Vitest 单元测试
npm run build             # 生产全量构建（typecheck + 原生助手 + electron-vite + 产物校验）
npm run install:mac       # macOS 单架构 arm64 构建、固定开发证书签名并安装到 /Applications
npm run build:mac         # 打包 macOS 发行版（arm64 / x64 .dmg）
npm run build:win         # 打包 Windows 发行版（x64 / arm64 setup.exe + 绿色 .zip）
npm run release:hot       # 构建并 Ed25519 签名 ~5 MB 热更新包（Gitee / GitHub 双源清单）
```
