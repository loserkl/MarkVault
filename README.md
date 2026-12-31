<div align="center">

# MarkVault

**本地 Markdown 笔记 · 表格与流程图 · AI 外部通道 (MCP) · 桌面悬浮球 · 100+ 工具箱**

macOS / Windows 原生体验 · 笔记存在自己电脑 · 零账号离线可用 · 5 MB 秒级热更新

[![Release](https://img.shields.io/badge/Release-v0.3.29-2563eb.svg)](#下载安装)
[![Hot Update](https://img.shields.io/badge/Hot%20Update-5.00%20MB-10b981.svg)](#下载安装)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-lightgrey.svg)](#下载安装)
[![GitHub Stars](https://img.shields.io/github/stars/loserkl/MarkVault?style=flat&logo=github)](https://github.com/loserkl/MarkVault/stargazers)
[![Gitee Stars](https://gitee.com/losertangxuesong/mark-vault/badge/star.svg?theme=dark)](https://gitee.com/losertangxuesong/mark-vault/stargazers)

**[立即下载](#下载安装)** · [核心一览](#核心一览) · [写作与表格](#写作与表格增强) · [AI 通道](#ai-外部通道本地-mcp) · [流程图与外观](#流程图与个性外观) · [效率工具](#桌面悬浮球与效率工具) · [常见问题](#常见问题) · [技术文档](./README_TECH.md)

<br>

<img src="./docs/screenshots/01-editor-workspace.png" alt="MarkVault 写作工作区" width="960" />

</div>

---

## 核心一览

| 模块 | 一句话说明 |
| --- | --- |
| **本地笔记** | 文件夹即仓库，100% 标准 Markdown；支持文字/表格配色、格式刷、图片标注打码、代码折叠与双笔记左右对照 |
| **表格增强** | 框选多格实时求和/均值，支持行/列移动与智能排序，一键复制发 Excel/飞书或 2x 高清图发微信 |
| **流程图画布** | 拖拽画布与泳道图，Mermaid 双向同步；导出 PDF / Word / Markdown 自动转高清图 |
| **AI 外部通道** | 免装 Node.js，一键接入 Cursor / Claude Code / Antigravity 等 10 款 AI 工具读写笔记，密码笔记物理隔离 |
| **桌面悬浮球** | 贴边常驻，单击秒开工作台直达笔记、待办、插件与本机应用，独立窗口不误弹主窗 |
| **100+ 工具箱** | 剪贴板批量勾选拼接、JSON 左右联动、截图贴图 OCR、全盘搜文件、磁盘清理、网页独立窗 |
| **安全与同步** | 密码文档 AI 隔离与脱敏导出；私有 Gitee / GitHub 自动同步，飞书/钉钉/企微日程推送 |

---

## 写作与表格增强

### 文字表格配色 · 框选求和 · 一键外发 & 格式刷
支持文字前景色/背景色与表格单元格底色（全格式导出 1:1 保留）；框选多格实时汇总，支持行列移动、智能排序、一键复制发 Excel/飞书或生成高清图发微信，并配备单击/双击连续格式刷、清除格式、图片二次标注打码与章节整节复制。

<div align="center">
  <img src="./docs/screenshots/16-rich-table-and-colors.png" alt="文字表格配色与框选实时汇总" width="920" />
</div>

### 双笔记左右分屏对照（左写右看）
侧栏或标签页右键「在右侧对照查看」，左侧专注写作、右侧随时切章节或点击流程图/图片放大查看，无需来回切页；侧栏选中目录按 `Cmd/Ctrl+V` 可直接粘贴导入 MD / Word / PDF / ZIP。

<div align="center">
  <img src="./docs/screenshots/17-dual-note-reference.png" alt="双笔记左右分屏对照" width="920" />
</div>

---

## AI 外部通道（本地 MCP）

免装 Node.js，一键接入 **Antigravity、Cursor、Claude Code、CodeBuddy、WorkBuddy、Codex CLI** 等 10 款主流 AI 工具，对话中直接指定目录读写笔记与合并每日总结；支持三级权限、可选软删除与调用日志追溯，密码与加锁笔记物理隔离。

<div align="center">
  <img src="./docs/screenshots/15-mcp-ai-channel.png" alt="AI 外部通道 MCP 设置与一键接入" width="920" />
</div>

---

## 流程图与个性外观

| 可视化流程图 & 泳道图<br><sub>拖拽编排与 Mermaid 双向同步，内置 14 套模板，导出全格式自动转高清图</sub> | 自定义通透背景 & 多主题<br><sub>自由上传壁纸，支持调节透明度与磨砂模糊，通透护眼</sub> |
| :---: | :---: |
| ![流程图画布](./docs/screenshots/13-flowchart-canvas.png) | ![自定义背景](./docs/screenshots/14-custom-background.png) |

---

## 桌面悬浮球与效率工具

| 桌面悬浮球 & 快捷工作台<br><sub>贴边常驻，单击秒开工作台直达笔记、待办、插件与本机应用</sub> | 密码文档（隐私硬隔离）<br><sub>Apple 密码风格管理密钥，本地与外部 AI 双重隔离、30s 自动清剪贴板</sub> |
| :---: | :---: |
| ![桌面悬浮球](./docs/screenshots/11-floating-orb.png) | ![密码文档](./docs/screenshots/12-secret-document.png) |

| 剪贴板历史 · 批量勾选拼接<br><sub>左侧顺序勾选、自定义分隔符（默认换两行）合并复制，单条复制保序不打乱</sub> | JSON 工作台 · 左右双向联动<br><sub>严格保留源码键序，左右精准联动滚动，支持格式化、对比与路径提取</sub> |
| :---: | :---: |
| ![剪贴板批量勾选](./docs/screenshots/18-clipboard-batch-select.png) | ![JSON 左右联动](./docs/screenshots/19-json-workbench-sync.png) |

| 首页工作台<br><sub>常用工具、最近笔记、今日待办一屏直达</sub> | 100+ 离线工具市场<br><sub>涵盖文本、开发、截图贴图、OCR、记账等，支持导入网页与本地 HTML</sub> |
| :---: | :---: |
| ![工作台](./docs/screenshots/02-home-workbench.png) | ![工具市场](./docs/screenshots/03-plugin-center.png) |

| 本地文件搜索<br><sub>全局快捷键秒搜本机文件，空格直接预览</sub> | 磁盘空间分析<br><sub>可视化定位大文件与缓存目录，安全释放空间</sub> |
| :---: | :---: |
| ![文件搜索](./docs/screenshots/08-folder-search.png) | ![磁盘空间分析](./docs/screenshots/07-disk-analyzer.png) |

| 网页 / 本地 HTML 独立窗<br><sub>将后台、文档收成独立桌面窗，支持右键改名与页内查找</sub> | 自然语言日程提醒<br><sub>说一句自动解析定时，支持飞书 / 钉钉 / 企业微信推送</sub> |
| :---: | :---: |
| ![网页独立窗](./docs/screenshots/10-web-html-tool.png) | ![日程与待办](./docs/screenshots/04-reminders-workbench.png) |

| 深色 / 曜黑护眼主题<br><sub>多套主题与自定义壁纸自由切换，暗光下同样清晰</sub> | 可选内置 AI · 知识库问答与造工具<br><sub>接入 DeepSeek / OpenAI / Claude / Ollama 查笔记、统计费用、一句话做小工具</sub> |
| :---: | :---: |
| ![深色模式](./docs/screenshots/05-dark-mode.png) | ![AI 助手](./docs/screenshots/06-ai-hub.png) |

<div align="center">
  <img src="./docs/screenshots/09-ai-builder.png" alt="一句话对话生成离线小工具" width="760" />
  <br><sub><b>对话生成离线小工具</b>：输入需求实时预览、一键安装到工作台并可导出分享</sub>
</div>

---

## 下载安装

- **已有用户（推荐）**：打开 MarkVault →「设置 → 关于与隐私 → 软件更新」拉取 `v0.3.29`（仅 `5.00 MB` 热更新，无需重装）。
- **首次安装**：下载下方基础安装包（`v0.3.23`），打开后在应用内一键热更新到最新版。

| 平台 | 国内高速：Gitee 码云 | 单文件直链：GitHub |
| --- | --- | --- |
| **Windows x64（安装版，推荐）** | [卷 1 (.001 · 75M)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-setup-x64.exe.7z.001) · [卷 2 (.002 · 28M)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-setup-x64.exe.7z.002) | [setup-x64.exe (103M)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-setup-x64.exe) |
| **Windows x64（绿色版）** | [卷 1 (.001 · 75M)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-win-x64.zip.7z.001) · [卷 2 (.002 · 67M)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-win-x64.zip.7z.002) | [win-x64.zip (142M)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-win-x64.zip) |
| **Windows ARM64** | [卷 1 (.001 · 75M)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-setup-arm64.exe.7z.001) · [卷 2 (.002 · 23M)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-setup-arm64.exe.7z.002) | [setup-arm64.exe (98M)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-setup-arm64.exe) · [win-arm64.zip (139M)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-win-arm64.zip) |
| **macOS Apple Silicon (M1–M4)** | **[arm64.dmg (91M 单文件)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-arm64.dmg)** | [arm64.dmg (91M)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-arm64.dmg) |
| **macOS Intel** | [卷 1 (.001 · 75M)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-x64.dmg.7z.001) · [卷 2 (.002 · 27M)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-x64.dmg.7z.002) | [x64.dmg (102M)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-x64.dmg) |

> Gitee 超过 100M 的安装包已分为 `.7z.001` / `.7z.002` 两卷，放同一文件夹右键 `.001` 解压即可。 · [Gitee v0.3.29](https://gitee.com/losertangxuesong/mark-vault/releases/tag/v0.3.29) · [GitHub v0.3.29](https://github.com/loserkl/MarkVault/releases/tag/v0.3.29)

<details>
<summary><b>首次打开提示安全拦截？</b></summary>

- **Windows**：SmartScreen 点「更多信息」→「仍要运行」。
- **macOS**：终端执行 `xattr -cr /Applications/MarkVault.app` 即可。

</details>

---

## 常见问题

- **常用快捷键**：`Cmd/Ctrl+K` 全局搜索 · `Cmd/Ctrl+Shift+P` 工具市场 · `Cmd/Ctrl+Shift+\` 清除格式 · 选中文件夹 `Cmd/Ctrl+V` 导入文件
- **升级会丢数据吗？** 不会，笔记与配置均保存在本地，小版本直接走 ~5 MB 热更新。
- **Windows 选目录报 EPERM？** 避开 `C:\Program Files`，点「一键使用默认目录」。

---

MIT License © 2026 **Xuesong Tang** · [技术架构与开发指南 →](./README_TECH.md)
