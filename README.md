<div align="center">

# MarkVault

**本地优先的跨平台 Markdown 知识库、三路 Git 同步与百款桌面效率工具工作台**

[![License](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-lightgrey.svg)](https://github.com/loserkl/MarkVault/releases)
[![Electron](https://img.shields.io/badge/Electron-45-47848F.svg)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB.svg)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6.svg)](https://www.typescriptlang.org/)
[![GitHub Stars](https://img.shields.io/github/stars/loserkl/MarkVault?style=flat&logo=github)](https://github.com/loserkl/MarkVault/stargazers)
[![Gitee Stars](https://gitee.com/losertangxuesong/mark-vault/badge/star.svg?theme=dark)](https://gitee.com/losertangxuesong/mark-vault/stargazers)

**仓库镜像**：[GitHub](https://github.com/loserkl/MarkVault) · [Gitee（码云，国内加速）](https://gitee.com/losertangxuesong/mark-vault)

[功能亮点](#-核心特性) · [下载安装](#-下载与安装) · [快速上手](#-快速上手) · [升级与热更新](#-应用更新与热更新) · [常见问题](#-常见问题排查-faq) · [本地开发](#-开发测试与打包)

</div>

---

## 📖 项目简介

**MarkVault** 是一款面向开发者与知识工作者的**本地优先（Local-First）**桌面笔记与效率工作台，支持 **macOS（Apple Silicon / Intel）** 与 **Windows（x64 / ARM64）**。

所有笔记、附件与索引均保存在你本机可控的仓库目录中，不绑定任何中心化云服务；需要多设备同步时，直接通过 **Git（Gitee / GitHub / GitLab / 自建 Git）** 完成 SQLite 记录级三路合并与冲突安全保留。同时内置 **100 款实用插件与独立窗口工具**（截图贴图、离线 OCR、剪贴板历史、JSON/SQL/日志/正则工作台、数据比对、桌面悬浮小组件等），让你在一个应用内完成记录、整理与日常研发/办公处理。

---

## ✨ 核心特性

### 1. 本地优先存储与 SQLite 三路 Git 同步
- **高性能本地引擎**：编辑时读写 `.local/working.sqlite`（SQLite WAL 模式），全文检索基于 **SQLite FTS5**（中英文毫秒级搜索，支持 `Cmd/Ctrl + K` 全局检索）。
- **一致性快照入库**：同步时通过 `VACUUM INTO` 生成干净的 `data/notes.sqlite` 快照，连同内容寻址去重（SHA-256）后的 `assets/` 附件推送至 Git 仓库。
- **记录级三路合并**：多台设备编辑不同笔记时自动无感合并；同时修改同一篇笔记时保留最新版本并为另一端自动创建 `[冲突副本]`，**零静默覆盖、零数据丢失**。
- **可读 Markdown 镜像**：可选在同步时自动导出 `.md` 文件至 `exports/`，便于直接在 Gitee / GitHub 网页端浏览。
- **系统级凭据加密**：Git Token 与 AI API Key 使用 **macOS Keychain** / **Windows DPAPI** 安全加密存储，绝不以明文写入仓库。

### 2. 现代 Markdown 写作与全格式导入导出
- **多视图写作**：支持「写作（所见即所得）/ 源码 / 阅读」三种模式，提供标题大纲导航、双链 `[[WikiLink]]`、KaTeX 数学公式、Mermaid 图表、代码高亮与阅读态勾选待办。
- **全能导入**：支持单个/批量文件、完整目录及 ZIP 压缩包导入（保留目录层级与内嵌图片），覆盖 **Markdown、Word（.docx/.doc）、PDF、Excel、CSV/TSV、HTML、RTF、TXT、JSON、SQL**，并内置智能去重。
- **多格式导出**：一键导出标准 Markdown、含附件 ZIP、Word（`.docx`）、PDF 与单文件精美 HTML。

### 3. 百款插件与独立效率工作台
MarkVault 内置并支持扩展 **100 款工具**（41 款原生内置工具 + 35 款官方本地扩展 + 23 款精选网页工具 + 自定义网页/脚本插件），所有工具均可作为独立窗口通过全局快捷键呼出，并支持将处理结果一键原子回写到当前笔记：

| 分类 | 代表工具 |
| --- | --- |
| **捕获与桌面效率** | 区域/窗口截图与置顶贴图、离线图片 OCR、剪贴板历史、本地文件夹检索、桌面悬浮待办小组件、番茄专注、随手记 |
| **研发与数据工程** | JSON 工作台/提取、API 调试客户端、SQL 格式化与批量生成、SQL IN 列转义、日志分析与事件摘录、正则实验室、Cron 表达式、JWT 离线解析、代码模型生成、常用命令库 |
| **文档与表格处理** | 文档差异对比（支持按块回写与 AI 总结）、多 Sheet 表格/数据比对、万能数据转换（JSON/YAML/XML/CSV/Excel/MD）、表格快贴、清单核对、中文排版规范、文本脱敏、文本批处理 |
| **图形、计算与安全** | Mermaid 流程图画布、图片压缩与水印、拼图工具、二维码生成与识别、配色与 WCAG 对比度检测、草稿计算器、金额与税率汇总、文件哈希校验、AES-256-GCM 离线加解密与强密码 |

### 4. 隐私安全与零遥测架构
- **默认零后台联网**：不收集任何遥测、埋点或使用统计；应用内置**网络访问审计面板**与**严格离线模式**，任何外部请求（Git 同步、AI 接口、更新检查）均需用户显式配置并可随时审计。
- **私密笔记密码锁**：支持对敏感笔记独立加锁、内容脱敏保护与空闲/锁屏自动重锁。
- **开机自启动与系统托盘**：支持 macOS / Windows（含安装版与便携版）开机自启动、静默启动到托盘及关闭窗口最小化到托盘。

### 5. 可选 AI 写作与工具联动
- 兼容 **DeepSeek、OpenAI、OpenRouter、SiliconFlow、Ollama** 等 OpenAI 协议接口。
- 支持基于当前笔记上下文的问答/改写，以及从 **OCR 识别结果、文档差异对比** 等工具一键转交 AI 生成结构化总结或待办清单。

---

## 🏗 架构与仓库目录结构

```mermaid
flowchart LR
  UI["React 19 渲染层 / 独立插件窗口 / 桌面小组件"] -->|IPC 受控桥接| Main["Electron 主进程"]
  Main --> WorkDB[".local/working.sqlite (WAL)"]
  Main --> SearchDB[".local/search_fts.sqlite (FTS5)"]
  Main --> WriteGate["WriteGate 写入协调器"]
  WriteGate -->|VACUUM INTO| Snap["data/notes.sqlite"]
  WriteGate --> Assets["assets/ (SHA-256 去重附件)"]
  Snap --> Git["三路 SQLite 合并 & Git 同步"]
  Assets --> Git
  Git <--> Remote["Gitee / GitHub / GitLab"]
```

你的本地笔记仓库结构清晰、完全自主可控：

```text
MyNoteVault/
├── .git/                    # Git 版本历史
├── .gitignore               # 自动忽略 .local/ 本机运行态缓存
├── data/
│   └── notes.sqlite         # 【入 Git】VACUUM INTO 一致性主库快照
├── assets/                  # 【入 Git】图片与附件（SHA-256 内容寻址去重）
├── exports/                 # 【可选入 Git】镜像导出的可读 Markdown
└── .local/                  # 【仅本机】working.sqlite + search_fts.sqlite + backups/
```

---

## 📦 下载与安装

前往 [**GitHub Releases**](https://github.com/loserkl/MarkVault/releases) 或 [**Gitee Releases（国内加速）**](https://gitee.com/losertangxuesong/mark-vault/releases) 下载对应系统的安装包：

### Windows（Windows 10 / 11）

| 处理器架构 | 安装版（推荐，支持菜单与桌面快捷方式） | 便携版（免安装，双击即用） |
| --- | --- | --- |
| **x64（绝大多数 Intel / AMD 电脑）** | `MarkVault-<版本>-setup-x64.exe` | `MarkVault-<版本>-portable-x64.exe` |
| **ARM64（Surface Pro X 等 ARM 电脑）** | `MarkVault-<版本>-setup-arm64.exe` | `MarkVault-<版本>-portable-arm64.exe` |

> **安装注意**：
> - 开源个人构建包暂未购买商业 EV 代码签名证书，首次运行若弹出 Windows SmartScreen「Windows 已保护你的电脑」，点击 **「更多信息」→「仍要运行」** 即可。
> - 安装目录建议使用普通路径（如默认路径或 `D:\Apps\MarkVault`）；**请勿将笔记仓库直接建在软件安装目录内**。

### macOS（macOS 13+）

| 芯片架构 | 安装包 |
| --- | --- |
| **Apple Silicon（M1 / M2 / M3 / M4）** | `MarkVault-<版本>-arm64.dmg` |
| **Intel 芯片** | `MarkVault-<版本>-x64.dmg` |

> **macOS 首次打开提示「已损坏」或「无法验证开发者」**：因未经过 Apple 公证，将应用拖入 `/Applications` 后在终端执行一次以下命令清除隔离属性即可正常打开：
> ```bash
> xattr -cr /Applications/MarkVault.app
> ```

---

## 🚀 快速上手

### 1. 初始化或恢复笔记仓库
1. 首次启动 MarkVault 后，选择以下任一方式开始：
   - **一键使用默认目录**（最推荐）：自动在系统个人文档目录下创建 `文档/MarkVault` 仓库，避免目录权限问题；
   - **创建或打开本地仓库**：任选一个你有读写权限的普通文件夹；
   - **从 Git 仓库恢复**：输入已有远程仓库地址与私人令牌，一键拉取全部笔记与附件。
2. 即使暂未打开仓库，也可直接在首页使用内置百款效率插件。

### 2. 配置多设备 Git 同步（以 Gitee 为例）
1. 在 Gitee 新建一个**私有仓库**（建议空仓库）。
2. 在 Gitee 账号设置中生成 **私人令牌（Personal Access Token）**，勾选 `projects` 权限。
3. 打开 MarkVault **设置 → 同步**：
   - 填写仓库 HTTPS 地址（如 `https://gitee.com/你的用户名/my-notes.git`）；
   - 认证方式选择 **HTTPS + Token**，填入用户名与私人令牌；
   - 点击 **「测试连接」** 通过后保存，即可享受编辑防抖自动同步与退出同步。

> **前置依赖**：使用 Git 同步需本机已安装 Git（Windows 请安装 [Git for Windows](https://git-scm.com/download/win)，macOS 系统自带或通过 Xcode Command Line Tools 安装）。

### 3. 开启开机自启动与系统托盘
- 打开 **设置 → 通用 → 启动与托盘**：
  - 开启 **「开机自动启动」**（支持 macOS、Windows 安装版及 Windows 便携版）；
  - 可按需开启 **「开机自启时静默到托盘」**，登录系统后常驻菜单栏/系统托盘不打扰桌面；
  - Windows 用户可在此控制 **「关闭主窗口时最小化到托盘」**。

### 4. 常用全局与编辑快捷键

| 功能 | macOS | Windows |
| --- | --- | --- |
| 全局全文搜索 / 命令面板 | `Cmd + K` | `Ctrl + K` |
| 新建笔记 | `Cmd + N` | `Ctrl + N` |
| 打开插件中心 | `Cmd + Shift + P` | `Ctrl + Shift + P` |
| 呼出/隐藏桌面悬浮小组件 | 可在设置自定义 | 可在设置自定义 |
| 区域截图 / 贴图 / 剪贴板历史 | 可在「设置 → 快捷键」自定义 | 可在「设置 → 快捷键」自定义 |
| 快捷键速查表 | `Cmd + /` | `Ctrl + /` |

---

## 🔄 应用更新与热更新

MarkVault 兼顾**隐私可控**与**极速升级**，支持两种升级方式，均**完整保留你的笔记仓库与应用配置**：

### 方式一：应用内热更新（约 4 MB，秒级完成，推荐日常升级）
MarkVault 默认关闭自动联网检查；当你想启用在线热更新时：
1. 打开 **设置 → 关于与隐私 → 应用更新**；
2. 在更新源链接填入官方 Gitee Releases 接口地址并保存：
   ```text
   https://gitee.com/api/v5/repos/losertangxuesong/mark-vault/releases/latest
   ```
3. 可按需开启 **「启动时自动检查更新」**，之后点击 **「检查更新」→「下载并应用热更新」→「立即重启」** 即可。
4. **安全保障**：所有热更新包均经过 **Ed25519 数字签名 + SHA-256 哈希校验**；若新包启动异常，下次启动会自动安全回滚至内置版本。

### 方式二：全量安装包覆盖升级（跨 Electron / 原生模块大版本时使用）
- **Windows 安装版**：直接下载最新 `MarkVault-<版本>-setup-<架构>.exe` 双击覆盖安装即可，安装程序会自动关闭托盘旧进程，不会删除 `%APPDATA%\MarkVault` 配置与本地笔记仓库。
- **Windows 便携版**：右键托盘退出旧版后，直接用新 `.exe` 替换旧文件即可（若开启了开机自启动且修改了文件路径/文件名，请在设置中重新开关一次「开机自动启动」）。
- **macOS**：退出应用后，打开新版 `.dmg` 将 `MarkVault.app` 覆盖拖入 `/Applications` 即可。

---

## ❓ 常见问题排查 (FAQ)

<details>
<summary><b>Q1: Windows 打开或新建仓库报错 <code>EPERM: operation not permitted</code> 怎么办？</b></summary>

通常由以下两种原因导致：
1. **安全软件或 Windows 受控文件夹访问拦截**：打开「Windows 安全中心 → 病毒和威胁防护 → 勒索软件防护 → 允许应用通过受控文件夹访问」，或打开 360 / 火绒，将 `MarkVault.exe` 加入白名单。
2. **目录受保护或选成了软件安装目录**：请勿选择 `C:\Program Files`、磁盘根目录或 MarkVault 软件安装文件夹；建议直接点击欢迎页的 **「一键使用默认目录」**（`文档\MarkVault`）或在 D 盘单独新建普通文件夹（如 `D:\MyNotes`）。

</details>

<details>
<summary><b>Q2: Windows 覆盖安装时提示「MarkVault 无法关闭」或文件被占用？</b></summary>

- 新版安装包已内置专用进程关闭钩子，会自动优雅退出并清理托盘驻留进程。
- 若你是从早期旧版本升级，请先在 Windows 右下角系统托盘右键 MarkVault 图标选择 **「退出 MarkVault」**，再运行新版安装程序。

</details>

<details>
<summary><b>Q3: 同步出现冲突会丢笔记吗？</b></summary>

不会。MarkVault 使用 SQLite 主键级三路合并：修改不同笔记自动合并；若双端在离线期间修改了同一篇笔记，保留时间较新的版本，同时将另一端完整内容保存为独立 `[冲突副本]`，你可以在应用内「冲突对比」视图逐行比对并选择保留版本。

</details>

<details>
<summary><b>Q4: 旧版 <code>.doc</code> 文件导入失败？</b></summary>

现代 `.docx` 文件由内置纯 JS 引擎离线解析，无需额外软件；若需导入传统二进制 `.doc` 文件，本机需安装桌面版 Microsoft Word 或 LibreOffice 以辅助转换。

</details>

---

## 🛠 开发、测试与打包

### 环境要求
- **Node.js** `>= 22 LTS`
- **Git**（用于运行同步测试）
- macOS 打包辅助程序需要 Xcode Command Line Tools（`swiftc`）

### 常用命令

```bash
# 1. 安装依赖
npm install

# 2. 启动本地热重载开发模式
npm run dev

# 3. 类型检查
npm run typecheck

# 4. 运行全量自动化测试（89 个测试套件 / 588 项用例，含真实 Git 双机三路合并与数据安全测试）
npm test

# 5. 构建生产产物
npm run build
```

### 多平台打包与发布

```bash
# 打包 macOS (.dmg + .zip, arm64 & x64)
npm run build:mac

# 打包 Windows 安装包与便携版 (x64 & arm64)
npm run build:win

# 仅打包单个 Windows 架构示例
npx electron-builder --publish never --win nsis portable --x64

# 构建、Ed25519 签名并发布 ~4 MB 热更新包至 Gitee Releases（维护者使用）
GITEE_TOKEN=<你的Gitee私人令牌> npm run release:hot -- --version 0.2.1 --notes "更新说明" --publish
```

> 仓库亦内置 GitHub Actions 跨平台自动构建与 Windows 安装/升级/便携版冒烟测试工作流，详见 [`.github/workflows/build.yml`](.github/workflows/build.yml)。

---

## 🤝 参与贡献

欢迎提交 Issue 反馈问题、提出功能建议或直接发起 Pull Request！

1. Fork 本仓库并创建特性分支：`git checkout -b feat/your-feature`
2. 遵循现有 TypeScript 严格模式与 UI 语义色规范（不硬编码十六进制颜色）
3. 提交前确保通过全量检查：
   ```bash
   npm run typecheck && npm test
   ```
4. 发起 Pull Request，清晰描述改动背景、影响范围与验证结果。

---

## 📄 开源协议

本项目基于 [**MIT License**](./LICENSE) 开源，你可以自由使用、修改与分发，只需保留原作者版权声明。

Copyright © 2026 **Xuesong Tang**
