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

**[下载安装](#下载安装)** · [主要功能](#主要功能) · [快捷键与提醒](#快捷键与提醒) · [界面截图](#界面截图) · [常见问题](#常见问题) · [技术文档](./README_TECH.md)

<br>

<img src="./docs/screenshots/01-editor-workspace.png" alt="MarkVault 写作界面" width="960" />

</div>

---

## 主要功能

- **纯本地 Markdown 笔记**：打开电脑里的任意文件夹就能当笔记库，不绑定云账号。保存的是标准 Markdown 语法，支持写作 / 源码分屏 / 阅读三种视图，以及选中侧栏目录直接 `Cmd/Ctrl+V` 粘贴导入 `.md`、Word、PDF、HTML 或 ZIP。
- **常用的写作和表格顺手功能**：可以给文字和表格单元格标颜色（导出 Word / PDF / HTML 原样保留）；支持格式刷、清除格式、代码块折叠、章节整节复制与双链；表格框选几个数字自动算合计均值，支持行列移动和按列排序，也能直接复制粘贴进 Excel / 飞书，或者转成高清图发微信；图片支持拖拽调大小、直接画框打马赛克；右键任意笔记可以放在右侧对照着写。
- **内置流程图画布**：点开「画布设计」直接拖节点、画泳道图，和 Mermaid 源码双向同步，导出 PDF / Word / Markdown 时自动转成高清图，发微信或别的软件打开不会乱。
- **全局键盘 / 鼠标快捷键**：在任意软件里随时呼出截图、剪贴板、文件搜索、待办浮窗或任意插件；除了键盘组合键，也支持直接绑定**鼠标中键**和**鼠标侧键 1 / 侧键 2**（可搭配修饰键）。
- **本地 MCP 接口（给 AI 工具读写笔记）**：不需要额外装 Node.js，一键接入 Cursor、Claude Code、Antigravity、CodeBuddy、WorkBuddy 等 10 款常见 AI 工具，对话时可以直接把总结写进指定目录，密码文档和加锁笔记默认彻底隔离。
- **平时常用的桌面小工具**：贴边桌面悬浮球（单击展开快捷工作台，不弹主窗口）、剪贴板历史（支持批量勾选按分隔符合并）、JSON 工具（左右联动）、区域截图贴图与离线 OCR、全盘文件快速搜索、日程提醒与飞书/钉钉/企微推送、磁盘空间清理、网页/本地 HTML 独立窗口、密码文档等。
- **私有 Git 同步 & 5 MB 热更新**：多台电脑之间填上自己的 Gitee 或 GitHub 私有仓库即可自动同步，两边同时改同一篇会保留冲突副本不丢稿；后续发小版本在设置里直接拉 5 MB 补丁，不用每次重下大安装包。

---

## 快捷键与提醒

### 1. 全局键盘 & 鼠标快捷键

MarkVault 后台常驻时，在任何软件界面都能直接按热键呼出功能或独立插件窗口，不需要切回主程序：

- **支持键盘快捷键，也支持鼠标快捷键**：在「设置 → 快捷键」里点一下右侧键帽即可录制，除了常见键盘组合，也可以直接按**鼠标中键**、**鼠标侧键 1 / 侧键 2**（或 `Cmd/Ctrl/Alt/Shift + 鼠标键`），macOS 和 Windows 均可用。比如把侧键 1 绑给剪贴板历史、侧键 2 绑给文件搜索，单手就能用。
- **一键切换全局前缀 & 冲突排查**：macOS 默认前缀为 `Option+Shift`（支持开启 `CGEventTap` 最高优先级避免被拦截），Windows 默认前缀为 `Ctrl+Alt`（避开系统输入法切换与常见软件冲突）；在设置页可一键整体替换前缀，也内置了实时按键检测与「重新抢占」。
- **任意插件都能单独设热键**：在工作台或插件中心右键任意工具（包括文件搜索、翻译、网页独立窗等）就能绑定自己的全局键盘或鼠标快捷键。

<div align="center">
  <img src="./docs/screenshots/20-global-shortcuts.png" alt="全局键盘与鼠标侧键快捷键设置" width="940" />
</div>

<br>

| 场景 | 默认快捷键（macOS / Windows） | 说明 |
| --- | --- | --- |
| **全局 · 区域截图与贴屏** | `Option+Shift+A` / `Ctrl+Alt+A` | 任意界面截图、标注、贴屏或 OCR 取字 |
| **全局 · 剪贴板历史** | `Option+Shift+C` / `Ctrl+Alt+C` | 呼出历史记录（也可改绑 `鼠标侧键1`） |
| **全局 · 桌面待办小工具** | `Option+Shift+Space` / `Ctrl+Alt+Space` | 呼出或收起悬浮待办、闪念与番茄钟 |
| **全局 · 搜笔记 / 新建笔记** | `Option+Shift+K` / `N` · `Ctrl+Alt+K` / `N` | 从其他软件一键打开全库搜索或新建一篇笔记 |
| **全局 · 独立开发工具** | `+J`（JSON）/ `+E`（SQL）/ `+U`（工具箱） | 独立窗口弹出，不打断当前窗口；文件搜索等插件可自定键位或 `鼠标侧键2` |
| **应用内 · 搜索与工具** | `Cmd/Ctrl+K` · `Cmd/Ctrl+Shift+P` · `Cmd/Ctrl+/` | 全库搜索与命令面板、打开工具市场、查看快捷键速查表 |
| **应用内 · 写作与导入** | `Cmd/Ctrl+1/2/3` · `Cmd/Ctrl+Shift+\` · `Cmd/Ctrl+V` | 切换写作/源码/阅读视图、清除格式、选中文件夹粘贴导入文件 |

### 2. 文件快速搜索 & 日程提醒通知

| 文件快速搜索<br><sub>支持全局热键 / 鼠标侧键呼出；可在全系统、笔记库、桌面、下载、文档或自定义固定目录里按<b>文件名</b>或<b>搜内容</b>即时查找，按空格直接预览，回车定位或打开</sub> | 日程提醒与多渠道通知<br><sub>直接输入“明早 9 点开会 / 每隔 45 分钟喝水”即可创建；支持工作日生效时段、不抢焦点的桌面悬浮提醒、桌面小工具，以及<b>飞书 / 钉钉 / 企业微信</b>机器人 Webhook 自动推送</sub> |
| :---: | :---: |
| ![文件快速搜索](./docs/screenshots/08-folder-search.png) | ![日程提醒与通知](./docs/screenshots/04-reminders-workbench.png) |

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

| 磁盘空间分析<br><sub>按体积列出文件夹和缓存占用，方便排查大文件</sub> | 可选内置 AI<br><sub>不填 Key 完全不联网；接入自己的模型后可查笔记、看用量，还能对话生成小工具</sub> |
| :---: | :---: |
| ![磁盘空间分析](./docs/screenshots/07-disk-analyzer.png) | ![内置 AI](./docs/screenshots/06-ai-hub.png) |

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

- **macOS 鼠标侧键或全局热键没反应？** 在系统「隐私与安全性 → 辅助功能」里勾选 MarkVault，再回到「设置 → 快捷键」点一下「重新检测 / 重新抢占」即可。
- **升级会丢笔记吗？** 不会，笔记和配置都存在你自己的本地目录里，小版本直接热更新不用重装。
- **Windows 选目录报权限错误（EPERM）？** 不要选 `C:\Program Files` 或软件安装目录，直接点「一键使用默认目录」即可。

---

MIT License © 2026 **Xuesong Tang** · [开发与技术架构文档 →](./README_TECH.md)
