<div align="center">

# MarkVault

**本地 Markdown 笔记 · AI 外部通道（MCP） · 可视化流程图设计 · 自定义通透背景 · 桌面悬浮球 · 100+ 效率工具箱**

macOS / Windows 原生体验 · 笔记存在自己电脑 · 零账号纯本地可用 · 5 MB 签名热更新

[![Release](https://img.shields.io/badge/Release-v0.3.28-2563eb.svg)](#下载安装)
[![Hot Update](https://img.shields.io/badge/Hot%20Update-4.96%20MB-10b981.svg)](#下载安装)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-lightgrey.svg)](#下载安装)
[![GitHub Stars](https://img.shields.io/github/stars/loserkl/MarkVault?style=flat&logo=github)](https://github.com/loserkl/MarkVault/stargazers)
[![Gitee Stars](https://gitee.com/losertangxuesong/mark-vault/badge/star.svg?theme=dark)](https://gitee.com/losertangxuesong/mark-vault/stargazers)

**[立即下载安装](#下载安装)** · [核心能力](#核心能力总览) · [AI 外部通道 (MCP)](#ai-外部通道本地-mcp--一键接入主流-ai-工具) · [自定义背景](#自定义软件背景--通透磨砂外观) · [流程图设计](#可视化流程图--泳道图设计) · [桌面悬浮球](#桌面悬浮球--快捷工作台) · [密码文档](#密码文档ai-硬隔离--安全脱敏) · [工具箱](#100-效率工具箱) · [常见问题](#常用入口--常见问题) · [技术文档](./README_TECH.md)

<br>

<img src="./docs/screenshots/01-editor-workspace.png" alt="MarkVault 自定义通透背景写作工作区与内置 1:1 泳道图" width="960" />

</div>

---

## 核心能力总览

| 模块 | 核心亮点 |
| --- | --- |
| **本地笔记与快贴导入** | 本地文件夹即仓库，零云端绑定；写作 / 分屏 / 源码 / 阅读视图，**Word / Excel / WPS / 飞书无损粘贴**（表格默认居中）；侧边栏选中文件夹或笔记右键直接 **`Cmd/Ctrl+V` 一键导入 `.md` / Word / PDF / HTML / ZIP 与整个目录**；双链、多标签、KaTeX 公式、SQLite FTS5 毫秒级检索、整篇加锁与**自定义软件背景图** |
| **AI 外部通道（本地 MCP）** | 零 Node.js 依赖，一键接入 **Antigravity / Cursor / Claude Code / Codex CLI / CodeBuddy / WorkBuddy / Windsurf / Trae / VS Code / Claude Desktop** 等 10 款主流 AI 工具；对话中自由指定目录读写笔记、按天自动合并每日总结；三级权限与可选软删除、**密码与加锁笔记物理隔离**、可视化调用审计日志 |
| **可视化流程图 & 泳道图** | 拖拽式工作流画布（默认抓手平移不误缩放）；**横/纵向泳道容器**（拖入自动归组联动、支持泳道分割线）、**14 种专业节点形状**、自定义边框配色与**连线流转动效**；与 **Mermaid 源码双向同步**，正文 **1:1 纯 SVG 精准渲染**，导出 PDF / HTML / Word / Markdown 自动转为 1:1 高清图片 |
| **桌面悬浮球 & 独立窗口** | `32–72px` 尺寸 / `20%–100%` 透明 / 贴边半隐藏；**首帧归位 + 120Hz 零延迟跟手拖拽**；主窗、浮球、工作台、插件与待办彻底解耦隔离（单击绝不闪现或带出主窗）；快捷工作台整合笔记、提醒、插件与**本机系统应用真实图标** |
| **剪贴板 & 开发者高频工具** | **剪贴板历史**支持左侧居中顺序批量勾选、顶部工具栏一键配置拼接分隔符（默认换两行空一行）与合并复制/粘贴回原应用，且**单条复制保留原顺序不置顶打乱**；**JSON 插件**支持严格保留源码键序与左右双向锚点联动滚动；内置 **100+ 离线效率工具** |
| **密码文档与隐私安全** | Apple 密码风格主从分栏管理网址 / 服务器 / 数据库 / API Key；**本地 AI 与外部 MCP 双重硬隔离**；默认掩码 15s 隐藏、复制跳过剪贴板历史 30s 清空、强密码生成、一键导出脱敏副本 |
| **Git 多端同步 & 签名热更新** | 绑定私有 Gitee / GitHub 自动同步，三路合并双端同改**保留冲突副本不丢稿**；支持离线写作、断网秒开；内置 **Ed25519 签名热更新**（仅约 5 MB 秒级升级，支持 Gitee / GitHub 双源，无需反复下载大安装包） |
| **提醒推送与可选内置 AI** | 自然语言设提醒（「明早 9 点开会」「每 45 分钟喝水」）、桌面悬浮待办条、**飞书 / 钉钉 / 企业微信**机器人推送；可选接入 DeepSeek / OpenAI / Claude / 本地 Ollama，支持查笔记问答、费用统计与**对话生成离线小工具** |

---

## AI 外部通道（本地 MCP · 一键接入主流 AI 工具）

不用再把和 AI 聊完的方案手动复制整理成文档——在「设置 → AI 外部通道」开启本地 MCP 服务后，你日常使用的 AI 编程与对话工具可以直接读写你的 MarkVault 知识库：

- **10 款主流客户端一键接入**：支持 **Antigravity、Cursor、Claude Code、Codex CLI、CodeBuddy、WorkBuddy、Windsurf、Trae、VS Code、Claude Desktop**，自动安全合并配置文件（只增改自身条目，绝不破坏原有 MCP 服务）；复用应用内置运行时，**无需额外安装 Node.js**，支持热更新自动同步。
- **自由指定目录 & 自动日报归档**：在任意对话里直接说“写到 MarkVault 的某目录”或“查一下历史排查笔记”，支持按目录按天自动追加合并每日总结，告别零散碎文档。
- **本地回环 + 分级权限 + 审计日志**：仅监听本机 `127.0.0.1` 并配 256-bit 随机令牌与跨站拦截；提供「只读 / 安全写入 / 完整读写」三级权限与可选软删除开关（移入废纸篓 100% 可恢复），**密码文档与加锁笔记全链路物理隔离永不可访问**；内置可筛选、可统计的最近 50 条调用日志，AI 动了哪篇笔记一目了然。

---

## 自定义软件背景 · 通透磨砂外观

在「设置 → 外观」自由上传或替换任意 PNG / JPG / WebP 壁纸作为整个软件的背景（一键「恢复默认」即可回到纯净主题底色），支持精细调节**背景显示强度**与**柔和磨砂模糊度**。侧边栏、目录树、多标签栏、弹窗与代码块自动呈现轻盈通透的毛玻璃层次，搭配多套浅色 / 深色 / 曜黑主题，并针对滚动与大文档切页做零闪烁稳态优化，好看且长时间写作依然清晰护眼。

<div align="center">
  <img src="./docs/screenshots/14-custom-background.png" alt="自定义软件背景图与显示强度、磨砂模糊实时调节" width="900" />
</div>

---

## 可视化流程图 & 泳道图设计

在笔记内点击「画布设计」即可打开轻量级可视化工作流设计器，彻底告别纯手写代码调排版的烦恼：

- **丰富图形与泳道分组**：支持 **14 种专业节点形状**（胶囊起止、矩形、菱形判断、圆柱数据库、子流程、平行四边形、六边形、梯形、文档等）、自定义配色与实线/虚线/加粗边框；支持**横/纵向泳道容器**与**泳道分割线**，节点拖入自动归组、移动泳道联动内部成员，内置「跨部门泳道图」等 **14 套常用模板**。
- **顺手画布与流转动效**：默认抓手平移（双指/滚轮移动画布不误缩放，仅 `⌘/Ctrl + 滚轮` 或双指捏合缩放）；支持折线 / 曲线 / 直线连线、一键自动整理、**连线流转动效**与流程拓扑演示。
- **AI 生成 · 源码同步 · 全格式高清导出**：画布与标准 **Mermaid 源码实时双向同步**，可让 AI 一句话生成或改图；笔记正文采用**纯 SVG 1:1 精准渲染**（含大图表高度缓存，切换笔记平滑不跳动），导出为 **PDF / HTML / Word / Markdown** 时自动转为 1:1 高清图片，微信与办公软件打开不裂图。

<div align="center">
  <img src="./docs/screenshots/13-flowchart-canvas.png" alt="可视化流程图与跨部门泳道图设计画布" width="960" />
</div>

---

## 桌面悬浮球 & 快捷工作台

常驻桌面边缘不打扰工作，`32–72px` / `20%–100%` 透明 / 贴边自动半隐藏；拖拽采用**按下锚点首帧归位 + 120Hz 跟手跟踪**，零延迟不漂移；与笔记主窗口、插件弹窗彻底隔离，**左键单击只瞬开工作台、绝不闪现或带出主窗口**。工作台聚合 **MarkVault、待办提醒、常用插件与系统应用**（真实图标），支持搜索直达、跨组拖拽排序、8 向记忆缩放、右键置顶或绑定全局快捷键，单次 `Esc` 即可收起。

<div align="center">
  <img src="./docs/screenshots/11-floating-orb.png" alt="桌面悬浮球与快捷工作台" width="900" />
</div>

---

## 密码文档（AI 硬隔离 · 安全脱敏）

Apple 密码风格主从分栏，集中管理网址、账号、密码、2FA 密钥、自定义字段与私密备注；从底层**同时隔离本地 AI 与外部 MCP 通道**，默认掩码（查看 15s 自动隐藏），复制时**自动跳过剪贴板历史并在 30s 后清空**，支持整篇加锁与导出脱敏副本。

<div align="center">
  <img src="./docs/screenshots/12-secret-document.png" alt="密码文档与 AI 隔离" width="900" />
</div>

---

## 100+ 效率工具箱

支持工作台置顶、自定义分组、拖拽排序、在线 Web 工具右键改名、键盘与**鼠标中键/侧键**全局呼出，macOS / Windows 双端深度适配：

| 分类 | 代表工具与亮点 |
| --- | --- |
| **剪贴板与文本** | **剪贴板历史**（左侧顺序批量勾选 · 顶部配置拼接分隔符默认换两行 · 单条复制保序不置顶 · 敏感隔离）、中文排版规范化、字数统计、文本脱敏、Markdown 提取、文本卡片、二维码生成/识别、色彩工具、快捷键翻译 |
| **开发与接口** | **JSON 工作台**（严格保留源码键序 · 左右双向精准锚点联动滚动 · 格式化/对比/提取）、SQL IN 转义与 SQL 工作台、HTTP 接口调试、正则实验室、JWT 解析、Cron 表达式、日志分析、UUID/Mock 生成、代码片段、命令库 |
| **截图与桌面** | 框选截图与标注（箭头/序号/马赛克/模糊/取色）、置顶贴图（缩放/旋转/穿透/会话自愈）、截图美化、长图拼接、离线 OCR 识字、屏幕量尺、桌面便签、窗口分屏、防休眠 |
| **数据与办公** | 文档/表格 Diff 对比与回写、数据格式互转、表格粘贴清洗、清单核对、智能记账与图表、金额大小写/税额换算、全能暂存箱、文件中转站（拖拽打包） |
| **系统与文件** | **本地文件搜索**（全盘秒搜/空格预览）、**磁盘空间分析**（可视化定位/安全清理）、**Wi-Fi 密码查看**（macOS / Windows 直取）、文件哈希校验、强密码生成 |

| 首页工作台（常用工具 · 最近笔记 · 今日提醒） | 工具市场（100+ 内置工具 · 支持网页/HTML） |
| :---: | :---: |
| ![工作台](./docs/screenshots/02-home-workbench.png) | ![工具市场](./docs/screenshots/03-plugin-center.png) |

---

## 文件搜索 · 磁盘清理 · 网页独立窗口

| 本地文件搜索（全局呼出 · 空格直接预览） | 磁盘空间分析（定位大文件 · 避开系统目录） |
| :---: | :---: |
| ![文件搜索](./docs/screenshots/08-folder-search.png) | ![磁盘空间分析](./docs/screenshots/07-disk-analyzer.png) |

将公司后台、ERP、在线文档或本地 HTML 小页面收成独立桌面窗口，支持右键自定义名称、自动记住登录状态，并支持页面内 `Cmd/Ctrl+F` 精准查找定位；普通网页关闭即释放内存，高频网页可开启常驻秒开。

<div align="center">
  <img src="./docs/screenshots/10-web-html-tool.png" alt="网页与本地 HTML 独立窗口" width="880" />
</div>

---

## 日程提醒推送 · 个性化外观 · 可选内置 AI

| 日程与待办（自然语言 · 飞书/钉钉/企业微信推送） | 浅色 / 深色 / 曜黑多主题 · 自定义软件背景图 |
| :---: | :---: |
| ![日程与待办](./docs/screenshots/04-reminders-workbench.png) | ![深色模式](./docs/screenshots/05-dark-mode.png) |

不填密钥默认**零联网纯本地运行**；接入 DeepSeek / OpenAI / Claude / 本地 Ollama 后，支持翻笔记问答（自动隔离密码与加锁笔记）、用量费用统计，以及用一句话生成可离线运行的自定义小工具并导出分享。

| AI 助手（笔记问答 · 用量费用统计） | 对话生成小工具（实时预览 · 一键安装） |
| :---: | :---: |
| ![AI 页面](./docs/screenshots/06-ai-hub.png) | ![AI 做小工具](./docs/screenshots/09-ai-builder.png) |

---

## 下载安装

> **最新版本：`v0.3.28`（仅 4.96 MB Ed25519 签名热更新）**
>
> - **已有用户（推荐，无需重下大包）**：打开 MarkVault →「设置 → 关于与隐私 → 软件更新」直接拉取 `v0.3.28` 签名热更新包，数秒完成升级。
> - **首次安装用户**：先下载下方基础跨平台安装包（`v0.3.23`，**无需点击仓库右上角的「克隆/下载源码」**），安装打开后在应用内一键热更新至 `v0.3.28` 即可享受全部最新功能。

| 系统平台 | 适合设备 | 国内高速：Gitee 码云直连 | 单文件直链：GitHub Releases |
| --- | --- | --- | --- |
| **Windows x64（安装版，推荐）** | 主流 Windows 10/11 电脑 | [卷 1 (.001 · 75 MB)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-setup-x64.exe.7z.001) · [卷 2 (.002 · 28 MB)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-setup-x64.exe.7z.002) | [MarkVault-0.3.23-setup-x64.exe (103 MB)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-setup-x64.exe) |
| **Windows x64（绿色免安装）** | 解压即用 / U 盘便携 | [卷 1 (.001 · 75 MB)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-win-x64.zip.7z.001) · [卷 2 (.002 · 67 MB)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-win-x64.zip.7z.002) | [MarkVault-0.3.23-win-x64.zip (142 MB)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-win-x64.zip) |
| **Windows ARM64** | Surface Pro X / 骁龙本 | [卷 1 (.001 · 75 MB)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-setup-arm64.exe.7z.001) · [卷 2 (.002 · 23 MB)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-setup-arm64.exe.7z.002) | [setup-arm64.exe (98 MB)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-setup-arm64.exe) · [win-arm64.zip (139 MB)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-win-arm64.zip) |
| **macOS Apple Silicon** | M1 / M2 / M3 / M4 Mac | **[MarkVault-0.3.23-arm64.dmg (91 MB 单文件)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-arm64.dmg)** | [MarkVault-0.3.23-arm64.dmg (91 MB)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-arm64.dmg) |
| **macOS Intel** | Intel 芯片 Mac | [卷 1 (.001 · 75 MB)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-x64.dmg.7z.001) · [卷 2 (.002 · 27 MB)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-x64.dmg.7z.002) | [MarkVault-0.3.23-x64.dmg (102 MB)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-x64.dmg) |

> **Gitee 分卷使用说明**：由于 Gitee 限制单个附件不超过 100 MB，超过 100 MB 的安装包已无损切分为 `.7z.001` 与 `.7z.002` 两卷。将两卷下载到**同一个文件夹**，右键 `.001` 解压即可还原原始安装包（支持 7-Zip / Bandizip / WinRAR / 360压缩 / macOS The Unarchiver 或 Keka）。**macOS M1–M4 为单文件直下，无需解压分卷。**

最新热更新与发行版详情：[Gitee 发行版 v0.3.28](https://gitee.com/losertangxuesong/mark-vault/releases/tag/v0.3.28) · [GitHub Releases v0.3.28](https://github.com/loserkl/MarkVault/releases/tag/v0.3.28) · [完整安装包归档 v0.3.23](https://github.com/loserkl/MarkVault/releases/tag/v0.3.23)

<details>
<summary><b>首次打开提示安全拦截？</b></summary>

- **Windows**：SmartScreen 提示时点「更多信息」→「仍要运行」。
- **macOS**：若提示已损坏或无法验证开发者，在终端执行一次 `xattr -cr /Applications/MarkVault.app` 即可正常打开。

</details>

---

## 常用入口 & 常见问题

- **常用快捷键**：`Cmd/Ctrl + K` 全局搜索 · `Cmd/Ctrl + Shift + P` 工具市场 · `Alt + Shift + A` 截图贴图 · 选中文件夹按 `Cmd/Ctrl + V` 快速导入文件
- **功能开关**：悬浮球 `设置 → 通用` · 自定义背景图 `设置 → 外观` · 多端同步 `设置 → 同步` · 飞书/钉钉/企微推送 `设置 → 提醒与通知` · AI 模型 `设置 → AI 模型` · MCP 接入 `设置 → AI 外部通道`
- **升级会丢数据吗？** 不会，笔记、密码文档、剪贴板历史与设置均保留在本地目录；小版本升级直接走 ~5 MB 热更新无需重装。
- **Windows 选目录报 EPERM？** 避开 `C:\Program Files` 或安装目录，点击「一键使用默认目录」。

---

MIT License © 2026 **Xuesong Tang** · [技术架构与开发指南 →](./README_TECH.md)
