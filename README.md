<div align="center">

# MarkVault

纯本地 Markdown 笔记软件，内置一套写代码、办公常用的离线小工具。

macOS / Windows · 笔记存本地文件夹 · 不登录离线可用 · 4.88 MB 签名热更新

[![Release](https://img.shields.io/badge/Release-v0.3.31-2563eb.svg)](#下载安装)
[![Hot Update](https://img.shields.io/badge/Hot%20Update-4.88%20MB-10b981.svg)](#下载安装)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-lightgrey.svg)](#下载安装)
[![GitHub Stars](https://img.shields.io/github/stars/loserkl/MarkVault?style=flat&logo=github)](https://github.com/loserkl/MarkVault/stargazers)
[![Gitee Stars](https://gitee.com/losertangxuesong/mark-vault/badge/star.svg?theme=dark)](https://gitee.com/losertangxuesong/mark-vault/stargazers)

**[下载安装](#下载安装)** · [核心亮点](#核心亮点) · [界面一览](#界面一览) · [全局快捷键](#全局快捷键) · [常见问题](#常见问题) · [技术文档](./README_TECH.md)

<br>

<img src="./docs/screenshots/01-editor-workspace.png" alt="MarkVault 写作界面" width="960" />

</div>

---

## 核心亮点

- **纯本地 Markdown & 1:1 写作阅读**：打开任意本地文件夹即可使用，保存标准 Markdown；写作 / 源码 / 阅读三种视图，阅读模式与写作效果 1:1 一致；格式工具栏融入顶栏中间不遮挡正文（支持正文 / H1–H4 标题下拉、超链接与流程图直达、撤销重做可用态与常用片段），侧栏支持拖拽排序与 `Cmd/Ctrl+V` 粘贴导入。
- **表格、着色、分屏对照与流程图**：支持文字与表格单元格着色（导出原样保留）、框选数值自动算合计均值、行列移动排序、复制表格到 Excel/飞书或转图发微信；双笔记左右分屏对照；内置 Mermaid 流程图与泳道图画布双向同步。
- **精修宽屏设置 & 全局键鼠快捷键**：设置中心铺满宽屏并重新排布，快捷键页支持范围筛选、折叠高级选项与 3 列应用内速查；支持绑定**鼠标中键 / 侧键 1 / 侧键 2**，日程提醒支持自然语言创建与飞书 / 钉钉 / 企微推送。
- **本地 MCP 服务**：免装 Node.js，3 列网格一键接入 Cursor、Claude Code、Codex、Antigravity 等 10 款主流 AI 工具，支持细粒度权限控制与隐私笔记隔离。
- **精选 42 款内置离线工具**：截图贴屏与离线 OCR、剪贴板历史（批量合并）、JSON 工具、文件快速搜索、磁盘分析、桌面悬浮球、网页/本地 HTML 独立窗与密码文档等，按需启用。
- **清晰背景适配 & 签名热更新**：支持自定义软件背景图（实时预览调节透明与模糊），浮层菜单与悬浮工具条清晰不透底；绑定自己的 Gitee / GitHub 私有仓库多端同步，小版本走 Ed25519 签名热更新补丁，免重下大安装包。

---

## 界面一览

| 首页工作台<br><sub>统计与目录 50/50 分布，最近编辑、今日闪念与待办一屏掌握</sub> | 文字着色与表格求和<br><sub>单元格着色、框选自动算合计（`Σ`）、单行悬浮工具栏</sub> |
| :---: | :---: |
| ![首页工作台](./docs/screenshots/02-home-workbench.png) | ![表格着色与框选求和](./docs/screenshots/16-rich-table-and-colors.png) |

| 双笔记左右对照<br><sub>左边写作、右边对照架构图或参数，免来回切标签</sub> | 深色主题与自定义壁纸<br><sub>支持上传壁纸调节透明与模糊（示例：[浅色丝绸](./docs/wallpapers/frosted-silk-light.jpg) · [深色极光](./docs/wallpapers/obsidian-aurora-dark.jpg)）</sub> |
| :---: | :---: |
| ![双笔记左右对照](./docs/screenshots/17-dual-note-reference.png) | ![深色主题](./docs/screenshots/05-dark-mode.png) |

| MCP 服务（本地接口）<br><sub>3 列网格一键接入 10 款主流 AI 工具，隐私文档默认彻底隔离</sub> | 流程图与泳道图画布<br><sub>拖拽编辑节点与泳道分组，与 Mermaid 源码双向同步</sub> |
| :---: | :---: |
| ![MCP 服务](./docs/screenshots/15-mcp-ai-channel.png) | ![流程图画布](./docs/screenshots/13-flowchart-canvas.png) |

| 插件市场（42 款精选）<br><sub>精简保留高频实用工具，支持添加网页与本地 HTML 独立窗</sub> | 日程提醒与通知<br><sub>自然语言创建待办/定时间隔提醒，支持多渠道 Webhook 推送</sub> |
| :---: | :---: |
| ![插件市场](./docs/screenshots/03-plugin-center.png) | ![日程提醒](./docs/screenshots/04-reminders-workbench.png) |

<details>
<summary><b>查看更多内置工具截图</b></summary>
<br>

| 文件快速搜索<br><sub>按文件名或内容即时检索，空格直接预览</sub> | 桌面悬浮球<br><sub>贴边常驻，单击展开快捷工作台</sub> |
| :---: | :---: |
| ![文件快速搜索](./docs/screenshots/08-folder-search.png) | ![桌面悬浮球](./docs/screenshots/11-floating-orb.png) |

| 密码文档<br><sub>默认打码，对 AI 与 MCP 彻底不可见</sub> | 剪贴板历史（批量合并）<br><sub>勾选多条按指定分隔符拼接复制或贴回</sub> |
| :---: | :---: |
| ![密码文档](./docs/screenshots/12-secret-document.png) | ![剪贴板批量勾选](./docs/screenshots/18-clipboard-batch-select.png) |

| JSON 工具（左右联动）<br><sub>保留字段顺序，左右滚动联动与路径查找</sub> | 网页 / 本地 HTML 独立窗<br><sub>多标签管理常用后台、文档与本地工具页面</sub> |
| :---: | :---: |
| ![JSON 工具](./docs/screenshots/19-json-workbench-sync.png) | ![网页独立窗](./docs/screenshots/10-web-html-tool.png) |

</details>

---

## 全局快捷键

在「设置 → 快捷键」点击右侧键帽即可录制，**同时支持键盘组合键与鼠标中键 / 侧键 1 / 侧键 2**；顶部支持按范围筛选与搜索，高级选项默认折叠，下方提供 3 列系统热键卡、2 列插件热键卡与 3 列应用内快捷键速查。

<div align="center">
  <img src="./docs/screenshots/20-global-shortcuts.png" alt="全局键盘与鼠标侧键快捷键设置" width="900" />
</div>

<br>

| 场景 | 默认快捷键（macOS / Windows） | 说明 |
| --- | --- | --- |
| **区域截图与贴屏** | `Option+Shift+A` / `Ctrl+Alt+A` | 截图、标注、贴屏与离线 OCR |
| **剪贴板历史** | `Option+Shift+C` / `Ctrl+Alt+C` | 可改绑 `鼠标侧键1` |
| **桌面待办小工具** | `Option+Shift+Space` / `Ctrl+Alt+Space` | 呼出或收起悬浮待办与番茄钟 |
| **搜笔记 / 新建笔记** | `+K` / `+N` | 任意软件一键唤出搜索或新建 |
| **独立开发工具** | `+J`（JSON）/ `+E`（SQL）/ `+U`（工具箱） | 独立窗口弹出；任意插件可自定键位或 `鼠标侧键2` |

---

## 下载安装

- **已安装旧版本**：打开「设置 → 关于与隐私 → 软件更新」，直接拉取 `v0.3.31`（`4.88 MB` 热更新，免重装）。
- **首次安装**：先下载对应系统的基础安装包（`v0.3.23`），打开后在设置里点一下热更新即可升到 `v0.3.31`。

| 平台 | 国内下载（Gitee） | 单文件下载（GitHub） |
| --- | --- | --- |
| **Windows x64（安装版，推荐）** | [卷 1 (.001 · 75M)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-setup-x64.exe.7z.001) · [卷 2 (.002 · 28M)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-setup-x64.exe.7z.002) | [setup-x64.exe (103M)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-setup-x64.exe) |
| **Windows x64（绿色免安装）** | [卷 1 (.001 · 75M)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-win-x64.zip.7z.001) · [卷 2 (.002 · 67M)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-win-x64.zip.7z.002) | [win-x64.zip (142M)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-win-x64.zip) |
| **Windows ARM64** | [卷 1 (.001 · 75M)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-setup-arm64.exe.7z.001) · [卷 2 (.002 · 23M)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-setup-arm64.exe.7z.002) | [setup-arm64.exe (98M)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-setup-arm64.exe) · [win-arm64.zip (139M)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-win-arm64.zip) |
| **macOS M 系列（M1–M4）** | **[arm64.dmg (91M 单文件)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-arm64.dmg)** | [arm64.dmg (91M)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-arm64.dmg) |
| **macOS Intel** | [卷 1 (.001 · 75M)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-x64.dmg.7z.001) · [卷 2 (.002 · 27M)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-x64.dmg.7z.002) | [x64.dmg (102M)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-x64.dmg) |

> Gitee 单文件限 100M，分卷下载到同一目录后右键 `.001` 解压即可。 · [Gitee v0.3.31](https://gitee.com/losertangxuesong/mark-vault/releases/tag/v0.3.31) · [GitHub v0.3.31](https://github.com/loserkl/MarkVault/releases/tag/v0.3.31)

<details>
<summary><b>首次打开提示安全拦截？</b></summary>

- **Windows**：SmartScreen 弹窗点击「更多信息」→「仍要运行」。
- **macOS**：终端执行一次 `xattr -cr /Applications/MarkVault.app`。

</details>

---

## 常见问题

- **macOS 鼠标侧键或全局热键无响应？** 在「系统设置 → 隐私与安全性 → 辅助功能」勾选 MarkVault，回到设置页「高级选项」点「刷新注册」。
- **升级会丢笔记吗？** 不会，笔记保存在本地文件夹，热更新仅替换程序脚本。
- **Windows 选目录报 EPERM？** 避开 `C:\Program Files`，点击「一键使用默认目录」即可。

---

MIT License © 2026 **Xuesong Tang** · [开发与技术架构文档 →](./README_TECH.md)
