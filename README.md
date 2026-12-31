<div align="center">

# MarkVault

**本地 Markdown 笔记 · 可视化流程图 · AI 外部通道 (MCP) · 桌面悬浮球 · 100+ 效率工具箱**

macOS / Windows 原生体验 · 笔记存在自己电脑 · 零账号纯本地可用 · 5 MB 秒级热更新

[![Release](https://img.shields.io/badge/Release-v0.3.29-2563eb.svg)](#下载安装)
[![Hot Update](https://img.shields.io/badge/Hot%20Update-5.00%20MB-10b981.svg)](#下载安装)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-lightgrey.svg)](#下载安装)
[![GitHub Stars](https://img.shields.io/github/stars/loserkl/MarkVault?style=flat&logo=github)](https://github.com/loserkl/MarkVault/stargazers)
[![Gitee Stars](https://gitee.com/losertangxuesong/mark-vault/badge/star.svg?theme=dark)](https://gitee.com/losertangxuesong/mark-vault/stargazers)

**[立即下载](#下载安装)** · [核心能力](#核心能力总览) · [写作与表格](#高效写作与表格增强) · [AI 外部通道](#ai-外部通道本地-mcp) · [流程图设计](#可视化流程图--泳道图) · [桌面悬浮球](#桌面悬浮球--快捷工作台) · [密码文档](#密码文档隐私安全隔离) · [效率工具箱](#100-效率工具箱) · [常见问题](#常用入口--常见问题) · [技术文档](./README_TECH.md)

<br>

<img src="./docs/screenshots/01-editor-workspace.png" alt="MarkVault 写作工作区与内置流程图" width="960" />

</div>

---

## 核心能力总览

| 模块 | 一句话亮点 |
| --- | --- |
| **本地笔记写作** | 文件夹即仓库；写作 / 分屏 / 阅读多视图，支持文字表格配色、格式刷、图片标注打码、双笔记左右对照与 `Cmd/Ctrl+V` 粘贴导入 |
| **表格增强与外发** | Word / Excel / 飞书无损粘贴；框选多格实时求和/均值，支持行/列拖拽调整与智能排序，一键复制发 Excel/飞书或高清图片发微信 |
| **可视化流程图** | 拖拽画布与横/纵向泳道图，与 Mermaid 双向同步；正文 1:1 渲染，导出 PDF / Word / Markdown 自动转高清图 |
| **AI 外部通道 (MCP)** | 免装 Node.js，一键接入 Cursor / Claude Code / Antigravity 等 10 款 AI 工具直接读写笔记，分级权限与日志审计 |
| **桌面悬浮球** | 轻巧常驻桌面边缘，单击秒开快捷工作台，一键直达笔记、待办、插件与本机应用，绝不误弹主窗 |
| **100+ 效率工具箱** | 剪贴板批量勾选拼接、JSON 左右联动、截图贴图与 OCR、全盘文件搜索、磁盘清理、网页独立窗口 |
| **密码与隐私隔离** | Apple 密码风格管理账号密钥；本地 AI 与外部 MCP 双重物理隔离，支持整篇加锁、自动清空剪贴板与脱敏导出 |
| **Git 同步 & 提醒 AI** | 私有 Gitee / GitHub 自动同步（冲突留副本不丢稿）；自然语言提醒推送飞书/钉钉/企微；可选内置大模型查笔记、做小工具 |

---

## 高效写作与表格增强

严格遵循 **100% 标准 Markdown 语法**，不绑定任何私有格式，用完即走：

- **文字/表格配色 & 双模格式刷**：自由设置文字前景色、背景色与表格单元格底色（导出 Word / PDF / HTML 1:1 保留）；顶部栏与选中气泡提供格式刷（单击刷一次、双击锁定连续刷）和一键清除格式。
- **表格实时汇总 & 一键外发**：鼠标框选多格自动计算合计与均值；支持行上下移、列左右移与智能排序（自动固定表头和末尾「总计」行）；一键复制为 Excel / 飞书原生表格，或生成 2x 高清卡片图直接发微信。
- **图片二次标注 & 无级缩放**：图片右下角拖拽自由调整比例；内置标注弹窗支持矩形框、箭头、文字和马赛克打码，保存后支持一步撤销。
- **双笔记左右对照 & 章节复用**：侧栏或标签页右键「在右侧对照查看」，实现左写右看、章节快跳与流程图放大；大纲和标题手柄支持一键复制整节 Markdown 或章节双链 `[[笔记#章节]]`；长代码块可一键折叠预览。
- **极速粘贴导入**：选中侧栏文件夹直接 `Cmd/Ctrl+V`，一键导入 `.md`、Word、PDF、HTML、ZIP 或整个目录。

---

## AI 外部通道（本地 MCP）

在「设置 → AI 外部通道」开启服务，无需安装 Node.js，一键接入 **Antigravity、Cursor、Claude Code、Codex CLI、CodeBuddy、WorkBuddy、Windsurf、Trae、VS Code、Claude Desktop** 等 10 款主流 AI 工具：

- **对话直接归档**：在 AI 对话中自由指定目录读写笔记，或按天自动合并每日总结，告别手动复制整理。
- **安全可控**：仅监听本机回环地址，提供「只读 / 安全写入 / 完整读写」三级权限与可选软删除；**密码文档与加锁笔记物理隔离**，所有调用均可在审计日志中追溯。

---

## 自定义通透背景

在「设置 → 外观」自由上传壁纸作为软件背景，支持调节显示强度与磨砂模糊度，搭配浅色 / 深色 / 曜黑主题，通透护眼。

<div align="center">
  <img src="./docs/screenshots/14-custom-background.png" alt="自定义软件背景与通透磨砂外观" width="900" />
</div>

---

## 可视化流程图 & 泳道图

点开「画布设计」即可拖拽编排流程图与跨部门泳道图，内置 14 套常用模板；与 Mermaid 源码实时双向同步，支持 AI 一句话生成或改图；导出为 PDF / HTML / Word / Markdown 时自动转为高清图片，发微信与办公软件打开不裂图。

<div align="center">
  <img src="./docs/screenshots/13-flowchart-canvas.png" alt="可视化流程图与泳道图画布" width="960" />
</div>

---

## 桌面悬浮球 & 快捷工作台

常驻桌面边缘不打扰，支持透明度、尺寸调节与贴边自动隐藏；左键单击瞬开快捷工作台，整合笔记、待办、常用插件与系统应用，支持搜索直达、拖拽排序与全局快捷键呼出。

<div align="center">
  <img src="./docs/screenshots/11-floating-orb.png" alt="桌面悬浮球与快捷工作台" width="900" />
</div>

---

## 密码文档（隐私安全隔离）

Apple 密码风格主从分栏管理网址、服务器、数据库与 API Key；底层隔离本地 AI 与外部 MCP，默认掩码、复制自动跳过历史并在 30s 后清空，支持整篇加锁与脱敏导出。

<div align="center">
  <img src="./docs/screenshots/12-secret-document.png" alt="密码文档与 AI 隔离" width="900" />
</div>

---

## 100+ 效率工具箱

支持工作台置顶、自定义分组、键盘与鼠标侧键/中键全局呼出，macOS / Windows 双端适配：

| 分类 | 核心工具 |
| --- | --- |
| **剪贴板与文本** | **剪贴板历史**（批量勾选按分隔符拼接 · 单条复制保序不打乱）、中文排版润色、文本脱敏、二维码、快捷键翻译 |
| **开发与接口** | **JSON 工作台**（保留键序 · 左右双向联动滚动 · 对比提取）、SQL 工作台、HTTP 调试、正则、JWT、Cron、命令库 |
| **截图与桌面** | 区域截图与标注、屏幕置顶贴图、截图美化、长图拼接、离线 OCR 识字、屏幕量尺、桌面便签、窗口分屏、防休眠 |
| **数据与办公** | 文档/表格 Diff 对比、数据格式互转、表格清洗、清单核对、智能记账、全能暂存箱、文件中转站 |
| **系统与文件** | **本地文件搜索**（全局秒搜/空格预览）、**磁盘空间分析**（定位大文件清理）、**Wi-Fi 密码查看**、文件哈希、强密码生成 |

| 首页工作台 | 工具市场（100+ 工具 · 支持网页/HTML） |
| :---: | :---: |
| ![工作台](./docs/screenshots/02-home-workbench.png) | ![工具市场](./docs/screenshots/03-plugin-center.png) |

---

## 文件搜索 · 磁盘清理 · 网页独立窗口

| 本地文件搜索（空格直接预览） | 磁盘空间分析（可视化清理大文件） |
| :---: | :---: |
| ![文件搜索](./docs/screenshots/08-folder-search.png) | ![磁盘空间分析](./docs/screenshots/07-disk-analyzer.png) |

可将后台系统、在线文档或本地 HTML 收成独立桌面窗口，支持右键改名、自动记住登录与 `Cmd/Ctrl+F` 页内查找；普通网页关闭即释放内存，高频网页可常驻秒开。

<div align="center">
  <img src="./docs/screenshots/10-web-html-tool.png" alt="网页与本地 HTML 独立窗口" width="880" />
</div>

---

## 日程提醒 · 多主题 · 可选内置 AI

支持自然语言设提醒并推送至飞书 / 钉钉 / 企业微信；不填密钥默认纯本地零联网运行，接入 DeepSeek / OpenAI / Claude / 本地 Ollama 后可查笔记问答、统计用量费用，并用一句话生成离线小工具。

| 日程与待办推送 | 深色 / 曜黑与通透主题 |
| :---: | :---: |
| ![日程与待办](./docs/screenshots/04-reminders-workbench.png) | ![深色模式](./docs/screenshots/05-dark-mode.png) |

| AI 知识库问答与费用统计 | 对话生成离线小工具 |
| :---: | :---: |
| ![AI 页面](./docs/screenshots/06-ai-hub.png) | ![AI 做小工具](./docs/screenshots/09-ai-builder.png) |

---

## 下载安装

> **最新版本：`v0.3.29`（仅 5.00 MB 签名热更新）**
>
> - **已有用户（推荐）**：打开 MarkVault →「设置 → 关于与隐私 → 软件更新」直接热更新至 `v0.3.29`，无需重下大安装包。
> - **首次安装**：先下载下方基础安装包（`v0.3.23`，无需克隆源码），安装后在应用内一键热更新到最新版即可。

| 系统平台 | 适合设备 | 国内高速：Gitee 码云 | 单文件直链：GitHub Releases |
| --- | --- | --- | --- |
| **Windows x64（安装版，推荐）** | 主流 Windows 10/11 | [卷 1 (.001 · 75 MB)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-setup-x64.exe.7z.001) · [卷 2 (.002 · 28 MB)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-setup-x64.exe.7z.002) | [setup-x64.exe (103 MB)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-setup-x64.exe) |
| **Windows x64（绿色免安装）** | 解压即用 / 便携 | [卷 1 (.001 · 75 MB)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-win-x64.zip.7z.001) · [卷 2 (.002 · 67 MB)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-win-x64.zip.7z.002) | [win-x64.zip (142 MB)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-win-x64.zip) |
| **Windows ARM64** | 骁龙本 / Surface | [卷 1 (.001 · 75 MB)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-setup-arm64.exe.7z.001) · [卷 2 (.002 · 23 MB)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-setup-arm64.exe.7z.002) | [setup-arm64.exe (98 MB)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-setup-arm64.exe) · [win-arm64.zip (139 MB)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-win-arm64.zip) |
| **macOS Apple Silicon** | M1 / M2 / M3 / M4 | **[arm64.dmg (91 MB 单文件)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-arm64.dmg)** | [arm64.dmg (91 MB)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-arm64.dmg) |
| **macOS Intel** | Intel Mac | [卷 1 (.001 · 75 MB)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-x64.dmg.7z.001) · [卷 2 (.002 · 27 MB)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-x64.dmg.7z.002) | [x64.dmg (102 MB)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-x64.dmg) |

> **Gitee 分卷说明**：超过 100 MB 的安装包已切分为 `.7z.001` 与 `.7z.002`，下载到同一目录后右键 `.001` 解压即可（macOS M 系列为单文件直下）。

发行版详情：[Gitee v0.3.29](https://gitee.com/losertangxuesong/mark-vault/releases/tag/v0.3.29) · [GitHub v0.3.29](https://github.com/loserkl/MarkVault/releases/tag/v0.3.29) · [安装包归档 v0.3.23](https://github.com/loserkl/MarkVault/releases/tag/v0.3.23)

<details>
<summary><b>首次打开提示安全拦截？</b></summary>

- **Windows**：SmartScreen 弹窗点「更多信息」→「仍要运行」。
- **macOS**：终端执行一次 `xattr -cr /Applications/MarkVault.app` 即可正常打开。

</details>

---

## 常用入口 & 常见问题

- **常用快捷键**：`Cmd/Ctrl+K` 全局搜索 · `Cmd/Ctrl+Shift+P` 工具市场 · `Cmd/Ctrl+Shift+\` 清除格式 · 选中文件夹按 `Cmd/Ctrl+V` 粘贴导入
- **设置入口**：悬浮球 `通用` · 背景图 `外观` · 多端同步 `同步` · 推送 `提醒与通知` · 模型 `AI 模型` · MCP `AI 外部通道`
- **升级会丢数据吗？** 不会，所有笔记、密码文档与配置均保存在本地，小版本直接走 ~5 MB 热更新无需重装。
- **Windows 选目录报 EPERM？** 避开 `C:\Program Files` 或安装目录，点击「一键使用默认目录」。

---

MIT License © 2026 **Xuesong Tang** · [技术架构与开发指南 →](./README_TECH.md)
