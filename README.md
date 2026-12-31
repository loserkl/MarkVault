<div align="center">

# MarkVault

本地 Markdown 笔记软件，顺带内置了一套平时写代码、办公常用的桌面小工具。

支持 macOS / Windows · 笔记存成自己电脑上的本地文件夹 · 不登录账号离线可用 · 小版本支持 5 MB 热更新

[![Release](https://img.shields.io/badge/Release-v0.3.29-2563eb.svg)](#下载安装)
[![Hot Update](https://img.shields.io/badge/Hot%20Update-5.00%20MB-10b981.svg)](#下载安装)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-lightgrey.svg)](#下载安装)
[![GitHub Stars](https://img.shields.io/github/stars/loserkl/MarkVault?style=flat&logo=github)](https://github.com/loserkl/MarkVault/stargazers)
[![Gitee Stars](https://gitee.com/losertangxuesong/mark-vault/badge/star.svg?theme=dark)](https://gitee.com/losertangxuesong/mark-vault/stargazers)

**[下载安装](#下载安装)** · [主要功能](#主要功能) · [界面截图](#界面截图) · [常见问题](#常见问题) · [技术文档](./README_TECH.md)

<br>

<img src="./docs/screenshots/01-editor-workspace.png" alt="MarkVault 写作界面" width="960" />

</div>

---

## 主要功能

- **纯本地 Markdown 笔记**：打开电脑里的任意文件夹就能当笔记库，不绑定云账号。保存的是标准 Markdown 语法，支持写作 / 源码分屏 / 阅读三种视图，以及选中侧栏目录直接 `Cmd/Ctrl+V` 粘贴导入 `.md`、Word、PDF、HTML 或 ZIP。
- **常用的写作和表格顺手功能**：可以给文字和表格单元格标颜色（导出 Word / PDF / HTML 原样保留）；支持格式刷、清除格式、代码块折叠、章节整节复制与双链；表格框选几个数字自动算合计均值，支持行列移动和按列排序，也能直接复制粘贴进 Excel / 飞书，或者转成高清图发微信；图片支持拖拽调大小、直接画框打马赛克；右键任意笔记可以放在右侧对照着写。
- **内置流程图画布**：点开「画布设计」直接拖节点、画泳道图，和 Mermaid 源码双向同步，导出 PDF / Word / Markdown 时自动转成高清图，发微信或别的软件打开不会乱。
- **本地 MCP 接口（给 AI 工具读写笔记）**：不需要额外装 Node.js，一键接入 Cursor、Claude Code、Antigravity、CodeBuddy、WorkBuddy 等 10 款常见 AI 工具，对话时可以直接把总结写进指定目录，密码文档和加锁笔记默认彻底隔离。
- **平时常用的桌面小工具**：贴边桌面悬浮球（点一下展开快捷工作台，不弹主窗口）、剪贴板历史（左侧勾选多条按分隔符拼接合并）、JSON 格式化与左右联动节点树、区域截图贴图与离线 OCR、全盘文件搜索、磁盘空间清理、网页/本地 HTML 独立窗口、密码文档、日程提醒（可推飞书/钉钉/企微）等。
- **私有 Git 同步 & 5 MB 热更新**：多台电脑之间填上自己的 Gitee 或 GitHub 私有仓库即可自动同步，两边同时改同一篇会保留冲突副本不丢稿；后续发小版本在设置里直接拉 5 MB 补丁，不用每次重下大安装包。

---

## 界面截图

### 1. 笔记着色、表格框选求和与一键外发
文字前景色/背景色、表格单元格底色、多格框选自动算合计（`Σ`）、行列移动排序、复制表格到 Excel / 飞书或转图发微信，以及格式刷和代码折叠。

<div align="center">
  <img src="./docs/screenshots/16-rich-table-and-colors.png" alt="文字表格着色与框选求和" width="940" />
</div>

### 2. 双笔记左右分屏对照
在目录或标签页右键选择「在右侧对照查看」，左边改笔记、右边对照看架构图或接口字段，右侧支持章节跳转，点流程图或图片也能直接放大看。

<div align="center">
  <img src="./docs/screenshots/17-dual-note-reference.png" alt="双笔记左右对照查看" width="940" />
</div>

### 3. AI 外部通道（本地 MCP）
在设置里打开开关即可一键写入主流 AI 工具配置，无需安装 Node.js；可单独控制只读/写入/删除权限并查看最近调用记录。

<div align="center">
  <img src="./docs/screenshots/15-mcp-ai-channel.png" alt="AI 外部通道 MCP 设置" width="940" />
</div>

### 4. 更多界面与内置工具

| 首页工作台<br><sub>常用工具、最近编辑的笔记和待办提醒都在一页里</sub> | 流程图与泳道图画布<br><sub>拖拽节点和泳道分组，和 Mermaid 源码实时同步</sub> |
| :---: | :---: |
| ![首页工作台](./docs/screenshots/02-home-workbench.png) | ![流程图画布](./docs/screenshots/13-flowchart-canvas.png) |

| 自定义软件背景图<br><sub>支持上传壁纸并调节透明度和磨砂模糊度（示例壁纸：[浅色丝绸](./docs/wallpapers/frosted-silk-light.jpg) · [深色极光](./docs/wallpapers/obsidian-aurora-dark.jpg)）</sub> | 深色主题（搭配磨砂背景）<br><sub>内置浅色、深色、纯黑白等多套主题，叠上暗色壁纸也保持文字清晰</sub> |
| :---: | :---: |
| ![自定义背景](./docs/screenshots/14-custom-background.png) | ![深色主题](./docs/screenshots/05-dark-mode.png) |

| 桌面悬浮球与快捷工作台<br><sub>平时贴在屏幕边缘，单击展开搜索笔记、提醒、插件和本机软件</sub> | 密码文档<br><sub>专门放服务器、数据库和账号密钥，默认打码且对 AI 不可见</sub> |
| :---: | :---: |
| ![桌面悬浮球](./docs/screenshots/11-floating-orb.png) | ![密码文档](./docs/screenshots/12-secret-document.png) |

| 剪贴板历史（批量勾选合并）<br><sub>勾选几条按指定换行符一次拼好复制或贴回，单条复制不打乱顺序</sub> | JSON 工具（左右联动）<br><sub>保留原本的字段顺序，左右滚动联动，支持格式化、对比和查路径</sub> |
| :---: | :---: |
| ![剪贴板批量勾选](./docs/screenshots/18-clipboard-batch-select.png) | ![JSON 工具](./docs/screenshots/19-json-workbench-sync.png) |

| 工具市场<br><sub>内置 100+ 离线小工具，也支持把网页和本地 HTML 加成独立窗口</sub> | 网页 / 本地 HTML 独立窗口<br><sub>把常用后台、文档或本地页面收成独立窗口，支持改名和页内搜索</sub> |
| :---: | :---: |
| ![工具市场](./docs/screenshots/03-plugin-center.png) | ![网页独立窗](./docs/screenshots/10-web-html-tool.png) |

| 本地文件搜索<br><sub>全局快捷键搜电脑里的文件，按空格直接预览</sub> | 磁盘空间分析<br><sub>按体积列出文件夹和缓存占用，方便排查大文件</sub> |
| :---: | :---: |
| ![文件搜索](./docs/screenshots/08-folder-search.png) | ![磁盘空间分析](./docs/screenshots/07-disk-analyzer.png) |

| 日程与待办提醒<br><sub>直接输入“明早 9 点开会”这类口语就能定时，可推送到飞书/钉钉/企微</sub> | 可选内置 AI<br><sub>不填 Key 完全不联网；接入自己的模型后可查笔记、看用量，还能对话生成小工具</sub> |
| :---: | :---: |
| ![日程提醒](./docs/screenshots/04-reminders-workbench.png) | ![内置 AI](./docs/screenshots/06-ai-hub.png) |

<div align="center">
  <img src="./docs/screenshots/09-ai-builder.png" alt="对话生成离线小工具" width="760" />
  <br><sub><b>对话生成小工具</b>：描述你想要的小功能，预览没问题后直接装进工作台离线用</sub>
</div>

---

## 下载安装

- **已经装过旧版本**：打开 MarkVault →「设置 → 关于与隐私 → 软件更新」，直接拉取 `v0.3.29`（约 `5.00 MB` 热更新，不用重装）。
- **第一次安装**：下载下面对应系统的基础安装包（`v0.3.23`），装好打开后在设置里点一下热更新就能升到 `v0.3.29`。

| 平台 | 国内下载（Gitee） | 单文件下载（GitHub） |
| --- | --- | --- |
| **Windows x64（安装版，推荐）** | [卷 1 (.001 · 75M)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-setup-x64.exe.7z.001) · [卷 2 (.002 · 28M)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-setup-x64.exe.7z.002) | [setup-x64.exe (103M)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-setup-x64.exe) |
| **Windows x64（绿色免安装）** | [卷 1 (.001 · 75M)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-win-x64.zip.7z.001) · [卷 2 (.002 · 67M)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-win-x64.zip.7z.002) | [win-x64.zip (142M)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-win-x64.zip) |
| **Windows ARM64** | [卷 1 (.001 · 75M)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-setup-arm64.exe.7z.001) · [卷 2 (.002 · 23M)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-setup-arm64.exe.7z.002) | [setup-arm64.exe (98M)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-setup-arm64.exe) · [win-arm64.zip (139M)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-win-arm64.zip) |
| **macOS M 系列（M1–M4）** | **[arm64.dmg (91M 单文件)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-arm64.dmg)** | [arm64.dmg (91M)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-arm64.dmg) |
| **macOS Intel** | [卷 1 (.001 · 75M)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-x64.dmg.7z.001) · [卷 2 (.002 · 27M)](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.23/MarkVault-0.3.23-x64.dmg.7z.002) | [x64.dmg (102M)](https://github.com/loserkl/MarkVault/releases/download/v0.3.23/MarkVault-0.3.23-x64.dmg) |

> Gitee 单个文件限制 100M，超出部分切成了 `.7z.001` 和 `.7z.002` 两卷，下载到同一个文件夹里右键 `.001` 解压即可。 · [Gitee 发行版 v0.3.29](https://gitee.com/losertangxuesong/mark-vault/releases/tag/v0.3.29) · [GitHub Releases v0.3.29](https://github.com/loserkl/MarkVault/releases/tag/v0.3.29)

<details>
<summary><b>首次打开提示安全拦截怎么办？</b></summary>

- **Windows**：弹出 SmartScreen 时点「更多信息」→「仍要运行」。
- **macOS**：提示无法验证开发者或已损坏时，在终端跑一次 `xattr -cr /Applications/MarkVault.app` 即可。

</details>

---

## 常见问题

- **常用快捷键**：`Cmd/Ctrl+K` 全局搜索 · `Cmd/Ctrl+Shift+P` 打开工具市场 · `Cmd/Ctrl+Shift+\` 清除格式 · 选中文件夹按 `Cmd/Ctrl+V` 导入文件。
- **升级会丢笔记吗？** 不会，笔记和配置都存在你自己的本地目录里，小版本直接热更新不用重装。
- **Windows 选目录报权限错误（EPERM）？** 不要选 `C:\Program Files` 或软件安装目录，直接点「一键使用默认目录」即可。

---

MIT License © 2026 **Xuesong Tang** · [开发与技术架构文档 →](./README_TECH.md)
