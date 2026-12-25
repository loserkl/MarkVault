<div align="center">

# MarkVault

**本地 Markdown 笔记 · 桌面悬浮球 · 100+ 效率工具**

macOS / Windows · 数据存本地 · Git 多端同步 · 零账号开箱即用

[![License](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-lightgrey.svg)](https://github.com/loserkl/MarkVault/releases)
[![GitHub Stars](https://img.shields.io/github/stars/loserkl/MarkVault?style=flat&logo=github)](https://github.com/loserkl/MarkVault/stargazers)
[![Gitee Stars](https://gitee.com/losertangxuesong/mark-vault/badge/star.svg?theme=dark)](https://gitee.com/losertangxuesong/mark-vault/stargazers)

[下载安装](#下载安装) · [功能一览](#功能一览) · [常见问题](#常见问题) · [技术文档](./README_TECH.md)

<br>

<img src="./docs/screenshots/01-editor-workspace.png" alt="MarkVault 写作工作区" width="960" />

</div>

---

## 功能一览

### 桌面悬浮球 & 快捷工作台
常驻桌面边缘，`32–72px` / `20%–100%` 透明 / 贴边半隐藏；外圈专注进度环 + 到期红点。单击展开 **MarkVault、待办提醒、常用插件与系统应用**（真实图标），支持跨组拖动排序、8 向缩放记忆尺寸、右键绑定全局快捷键。

<div align="center">
  <img src="./docs/screenshots/11-floating-orb.png" alt="桌面悬浮球与快捷工作台" width="900" />
</div>

### 密码文档（AI 隔离 · 安全脱敏）
主从分栏管理服务器、数据库、Wi-Fi 与 API Key，**从底层隔离不被 AI 读取**。默认掩码（查看 15s 自动隐藏），复制自动跳过剪贴板历史并在 30s 后清空，支持整篇加锁与一键导出脱敏副本。

<div align="center">
  <img src="./docs/screenshots/12-secret-document.png" alt="密码文档与 AI 隔离" width="900" />
</div>

### 100+ 效率工具 & 全局鼠标快捷键
支持 **鼠标中键 / 侧键 1 / 侧键 2** 全局触发（Windows 按需加载，平时零占用）。内置截图贴图、离线 OCR、剪贴板历史、Wi-Fi 密码查看、桌面便签、文件中转站、窗口分屏、防休眠、屏幕量尺、JSON、SQL IN、接口调试与数据对比。

| 工作台 | 工具市场（100+ 工具 · 网页/HTML） |
| :---: | :---: |
| ![工作台](./docs/screenshots/02-home-workbench.png) | ![工具市场](./docs/screenshots/03-plugin-center.png) |

| 本地文件搜索（全局呼出 · 空格预览） | 磁盘空间分析（定位大文件 · 安全清理） |
| :---: | :---: |
| ![文件搜索](./docs/screenshots/08-folder-search.png) | ![磁盘空间分析](./docs/screenshots/07-disk-analyzer.png) |

| 网页 / 本地 HTML 独立置顶窗口 | 日程提醒（支持飞书 / 钉钉 / 企业微信推送） |
| :---: | :---: |
| ![网页独立窗口](./docs/screenshots/10-web-html-tool.png) | ![日程与待办](./docs/screenshots/04-reminders-workbench.png) |

| 深色模式 | 可选 AI 助手（问答 · 对话做工具） |
| :---: | :---: |
| ![深色模式](./docs/screenshots/05-dark-mode.png) | ![AI 做小工具](./docs/screenshots/09-ai-builder.png) |

> **写作与同步**：本地文件夹即仓库，Word / Excel / WPS / 飞书无损粘贴；绑定私有 Gitee / GitHub 自动同步，冲突保留双方副本不丢稿；不配 AI 与 Git 默认纯本地离线使用。

---

## 下载安装

当前最新完整安装包：**`v0.3.17`**（装好后应用内可一键热更新至最新 `v0.3.18`）：

| 系统 | GitHub 单文件下载 | 备注 |
| --- | --- | --- |
| **Windows x64** | [安装版 setup-x64.exe](https://github.com/loserkl/MarkVault/releases/download/v0.3.17/MarkVault-0.3.17-setup-x64.exe) · [免安装 zip](https://github.com/loserkl/MarkVault/releases/download/v0.3.17/MarkVault-0.3.17-win-x64.zip) | 主流 Windows 电脑 |
| **Windows arm64** | [安装版 setup-arm64.exe](https://github.com/loserkl/MarkVault/releases/download/v0.3.17/MarkVault-0.3.17-setup-arm64.exe) · [免安装 zip](https://github.com/loserkl/MarkVault/releases/download/v0.3.17/MarkVault-0.3.17-win-arm64.zip) | Surface Pro X 等 |
| **macOS Apple Silicon** | [MarkVault-0.3.17-arm64.dmg](https://github.com/loserkl/MarkVault/releases/download/v0.3.17/MarkVault-0.3.17-arm64.dmg) | M1–M4 Mac |
| **macOS Intel** | [MarkVault-0.3.17-x64.dmg](https://github.com/loserkl/MarkVault/releases/download/v0.3.17/MarkVault-0.3.17-x64.dmg) | Intel Mac |

国内热更新直连 Gitee · 全部版本与校验码：[GitHub Releases](https://github.com/loserkl/MarkVault/releases) · [Gitee Releases](https://gitee.com/losertangxuesong/mark-vault/releases)

<details>
<summary><b>首次打开提示安全拦截？</b></summary>

- **Windows**：点「更多信息」→「仍要运行」。
- **macOS**：终端执行一次 `xattr -cr /Applications/MarkVault.app`。

</details>

---

## 常用快捷键 & 常见问题

- **常用热键**：`Cmd/Ctrl + K` 全局搜索 · `Cmd/Ctrl + Shift + P` 工具市场 · `Alt + Shift + A` 截图贴图
- **悬浮球开启**：`设置 → 通用 → 桌面悬浮球`
- **覆盖升级会丢数据吗？** 不会，笔记、密码文档与设置均保留在本地目录。
- **Windows 选目录报 EPERM？** 避开 `C:\Program Files` 或安装目录，点击「一键使用默认目录」。

---

MIT License © 2026 **Xuesong Tang** · [技术架构与开发指南 →](./README_TECH.md)
