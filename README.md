<div align="center">

# MarkVault

**离线优先的跨平台 Markdown 笔记、桌面效率工具箱与本地 AI 工作台**

支持 macOS 与 Windows · 数据存在本地 · Git 多端同步 · 内置 100+ 实用工具

[![License](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-lightgrey.svg)](https://github.com/loserkl/MarkVault/releases)
[![GitHub Stars](https://img.shields.io/github/stars/loserkl/MarkVault?style=flat&logo=github)](https://github.com/loserkl/MarkVault/stargazers)
[![Gitee Stars](https://gitee.com/losertangxuesong/mark-vault/badge/star.svg?theme=dark)](https://gitee.com/losertangxuesong/mark-vault/stargazers)

[下载安装](#下载与安装) · [界面预览](#界面预览) · [快速上手](#三步上手) · [技术与开发文档](./README_TECH.md) · [GitHub](https://github.com/loserkl/MarkVault) · [Gitee](https://gitee.com/losertangxuesong/mark-vault)

<br>

<img src="./docs/screenshots/01-editor-workspace.png" alt="MarkVault 主写作工作台" width="960" />

</div>

---

## 核心亮点

- **本地 Markdown 笔记**：数据全部保存在本地文件夹，断网秒开；支持 **写作 / 源码分栏 / 阅读** 三视图、双链 `[[笔记]]`、公式图表、笔记密码锁，以及 **Word / Excel / WPS / 飞书无损粘贴** 与多格式导入导出。
- **多端无损 Git 同步**：绑定自己的 Gitee / GitHub / GitLab 私有仓库即可自动同步；多台电脑同时编辑同一篇笔记会保留冲突副本逐行比对，绝不静默丢数据。
- **本地文件快搜 & 磁盘分析**：支持按文件名/路径跨盘符极速搜索本地文件与目录（全局快捷键随时呼出、预览或直达文件夹）；内置 **磁盘空间分析**（旭日图 / 矩形树图）一眼找出占空间大文件并安全清理。
- **百款随手可用的桌面工具**：内置 **截图贴图与美化、离线 OCR 识字、剪贴板历史、桌面便签、悬浮待办（支持自然语言定时）、窗口分屏、防休眠、智能记账、万能收纳盒、文件中转站** 及 JSON / SQL / API / 日志 / 文档比对等常用工具，独立窗口运行、全局热键随叫随用。
- **在线 Web 与本地 HTML 工具**：可将任意常用网页（如公司 ERP、在线文档、翻译、白板）或本地离线 HTML 页面接入为独立桌面窗口，记住登录态不反复登录；默认关窗即彻底释放内存，高频网页支持一键开启「后台保活」实现秒开。
- **AI 中心与 AI 扩展（对话做工具）**：默认零后台联网，不配 AI 也能完整使用；按需接入 OpenAI / DeepSeek / Anthropic / Ollama 后，除了知识库问答与 Token 用量账本，还能 **直接用自然语言对话生成可离线运行的桌面小工具**，支持实时预览、自动修复与导出分享给他人安装。

---

## 界面预览

| 首页工作台（常用工具 · 最近笔记 · 今日提醒） | 统一 AI 中心（对话 · 用量账本 · 扩展工坊） |
| :---: | :---: |
| ![首页工作台](./docs/screenshots/02-home-workbench.png) | ![AI 中心](./docs/screenshots/06-ai-hub.png) |
| **百款插件市场（含在线 Web / 本地 HTML）** | **磁盘空间分析（旭日图 / 矩形树图 / 安全清理）** |
| ![插件市场](./docs/screenshots/03-plugin-center.png) | ![磁盘空间分析](./docs/screenshots/07-disk-analyzer.png) |
| **日程与待办工作台（自然语言定时）** | **护眼深色模式** |
| ![日程与待办工作台](./docs/screenshots/04-reminders-workbench.png) | ![深色模式](./docs/screenshots/05-dark-mode.png) |

---

## 下载与安装

前往 [**GitHub Releases（全平台单文件）**](https://github.com/loserkl/MarkVault/releases) 或 [**Gitee Releases（国内加速）**](https://gitee.com/losertangxuesong/mark-vault/releases) 下载最新版：

| 系统 | 推荐文件 | 说明 |
| --- | --- | --- |
| **Windows x64** | `MarkVault-*-setup-x64.exe` | 绝大多数电脑（另有免安装 `win-x64.zip`） |
| **Windows ARM64** | `MarkVault-*-setup-arm64.exe` | ARM 电脑（另有免安装 `win-arm64.zip`） |
| **macOS（M 芯片）** | `MarkVault-*-arm64.dmg` | M1 / M2 / M3 / M4 |
| **macOS（Intel）** | `MarkVault-*-x64.dmg` | 旧款 Intel Mac |

> **国内下载提示**：因 Gitee 单文件限制 100 MB，Gitee 提供 Windows x64 双分卷（`.7z.001` + `.7z.002`），下载到同一目录右键 `.001` 解压即可安装。

<details>
<summary><b>首次打开遇到系统安全拦截怎么办？（点击展开）</b></summary>

- **Windows**：个人开源软件未购商业签名，SmartScreen 提示时点 **「更多信息」→「仍要运行」**。
- **macOS**：拖入「应用程序」后若提示「已损坏」或无法验证，在终端执行一次：
  ```bash
  xattr -cr /Applications/MarkVault.app
  ```

</details>

---

## 三步上手

1. **打开笔记目录**：首次启动点击 **「一键使用默认目录」**（`文档/MarkVault`），或选择任意普通文件夹（避开软件安装目录），也可直接从已有 Git 仓库恢复。
2. **按需开启同步 / AI**：在 **设置 → 同步** 填私有仓库地址与令牌即可多端同步；在 **设置 → AI 模型** 填自有密钥或本地 Ollama 即可开启 AI 功能。
3. **常用快捷键与更新**：`Cmd/Ctrl + K` 全局搜索，`Cmd/Ctrl + Shift + P` 插件中心，更多工具可在首页卡片右键一键绑全局热键；后续小版本可在 **设置 → 关于与隐私 → 软件更新** 一键热更新（约 4.6 MB，不丢笔记和配置）。

---

## 常见问题

<details>
<summary><b>Windows 打开目录提示 EPERM 权限错误？</b></summary>

通常是选在了 `C:\Program Files`、磁盘根目录或软件安装目录内，点击 **「一键使用默认目录」**（`文档\MarkVault`）即可解决。

</details>

<details>
<summary><b>升级或热更新会影响原有笔记和快捷键吗？</b></summary>

不会。笔记、配置与快捷键均与程序本体隔离存放，升级后自动保留。

</details>

<details>
<summary><b>不配置 AI 或 Git 同步可以离线使用吗？</b></summary>

完全可以。所有笔记写作与 100+ 离线效率工具均可在断网环境下完整使用，默认零后台联网。

</details>

---

## 技术架构与开发

系统架构图、目录职责、内存治理策略、插件扩展协议、开发门禁规范与本地打包命令已单独整理至：

👉 **[`README_TECH.md` — 技术架构与开发指南](./README_TECH.md)**

---

## 开源协议

基于 [**MIT License**](./LICENSE) 开源，欢迎提交 Issue 与 Pull Request。

Copyright © 2026 **Xuesong Tang**
