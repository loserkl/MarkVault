<div align="center">

# MarkVault

**离线优先的跨平台 Markdown 笔记、桌面效率工具箱与本地 AI 工作台**

支持 macOS 与 Windows · 数据存在本地 · Git 多端无损同步 · 100+ 实用工具

[![License](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-lightgrey.svg)](https://github.com/loserkl/MarkVault/releases)
[![GitHub Stars](https://img.shields.io/github/stars/loserkl/MarkVault?style=flat&logo=github)](https://github.com/loserkl/MarkVault/stargazers)
[![Gitee Stars](https://gitee.com/losertangxuesong/mark-vault/badge/star.svg?theme=dark)](https://gitee.com/losertangxuesong/mark-vault/stargazers)

[功能介绍](#功能介绍) · [下载安装](#下载与安装) · [快速上手](#三步上手) · [常见问题](#常见问题) · [技术与开发文档](./README_TECH.md)

<br>

<img src="./docs/screenshots/01-editor-workspace.png" alt="MarkVault 主写作工作台" width="960" />

</div>

---

## 功能介绍

### 1. 本地 Markdown 写作 & 无损多端同步
- **离线秒开，数据归你所有**：所有笔记、图片和索引存在本地文件夹，不绑定云账号，支持敏感笔记独立密码锁。
- **三视图与无损粘贴**：写作（所见即所得）/ 源码分栏 / 阅读一键切换，支持双链 `[[笔记]]`、公式与流程图；直接从 **Word / Excel / WPS / 飞书** 复制粘贴，自动保留排版、合并单元格与图片，并支持多格式批量导入导出。
- **Git 三方无损同步**：绑定自己的 Gitee / GitHub / GitLab 私有仓库自动同步，多台电脑同时修改同一篇笔记会保留冲突副本逐行比对，绝不静默丢内容。

---

### 2. 首页工作台 & 百款效率工具
- **随叫随用的桌面工具箱**：常用工具置顶在首页工作台，支持自定义分类、拖拽排序、右键一键绑定全局快捷键，在任意软件里随时呼出。
- **内置 100+ 实用工具**：涵盖 **截图贴图与美化、离线 OCR 识字、剪贴板历史、桌面便签、窗口分屏、防休眠、智能记账、万能收纳盒、文件中转站、屏幕标尺**，以及 JSON / SQL / API / 日志 / 文档比对等办公与研发高频工具。

| 首页工作台（置顶工具 · 最近笔记 · 今日提醒） | 插件市场（100+ 官方工具 · 在线 Web / 本地 HTML） |
| :---: | :---: |
| ![首页工作台](./docs/screenshots/02-home-workbench.png) | ![插件市场](./docs/screenshots/03-plugin-center.png) |

---

### 3. 本地文件快搜 & 磁盘空间分析
- **文件搜索**：按文件名或目录路径跨盘符极速查找，支持全局快捷键呼出、按文件类型筛选、空格直接预览内容、一键定位目录或复制路径。
- **磁盘空间分析**：用 **旭日图 / 矩形树图 / 分类排行** 直观定位大文件与冗余缓存，内置系统目录保护与安全回收篮批量清理。

| 本地文件快搜（跨盘毫秒检索与预览） | 磁盘空间分析（旭日图与安全清理） |
| :---: | :---: |
| ![本地文件快搜](./docs/screenshots/08-folder-search.png) | ![磁盘空间分析](./docs/screenshots/07-disk-analyzer.png) |

---

### 4. 在线 Web 与本地 HTML 工具窗
- **网页变独立桌面应用**：可以把公司 ERP、工单系统、在线文档、翻译、白板或 **本地离线 HTML 单页工具** 接入为独立窗口，不混在几十个浏览器标签里，支持置顶参考和全局热键直达。
- **记住登录态，关窗即清内存**：登录 Cookie 持久保留无需反复登录；默认关窗即彻底释放网页进程内存，对高频使用的网页支持一键开启 **「后台保活」** 实现秒开。

<div align="center">
  <img src="./docs/screenshots/10-web-html-tool.png" alt="在线 Web 与本地 HTML 独立工具窗" width="880" />
</div>

---

### 5. AI 中心 & AI 扩展工坊（对话做离线小工具）
- **完全可选，默认零联网**：未配置 AI 时零后台外联，所有核心功能离线可用；按需填入 OpenAI / DeepSeek / Anthropic 或本地 Ollama 即可开启。
- **统一 AI 中心**：集中管理笔记与插件对话、本地知识库问答（自动避开加锁笔记）和 Token 用量账本，写操作均以确认卡片呈现，不擅自改数据。
- **对话式 AI 扩展工坊**：用大白话描述需求，AI 直接生成 **100% 离线运行的桌面小工具**（如报价计算器、表单核对器），右侧实时预览并自动修复报错，一键安装到工作台或导出分享给同事。

| 统一 AI 中心（对话 · 知识库问答 · Token 账本） | AI 扩展工坊（自然语言对话生成离线小工具） |
| :---: | :---: |
| ![统一 AI 中心](./docs/screenshots/06-ai-hub.png) | ![AI 扩展工坊](./docs/screenshots/09-ai-builder.png) |

---

### 6. 自然语言日程提醒 & 护眼深色模式
- **一句话设提醒**：直接输入「明早 9 点开会」「每隔 45 分钟喝水」自动识别时间与循环，搭配桌面悬浮待办小工具与浅色陶瓷 / 深空暗黑双主题。

| 日程与待办工作台（自然语言定时） | 护眼深色模式 |
| :---: | :---: |
| ![日程与待办工作台](./docs/screenshots/04-reminders-workbench.png) | ![护眼深色模式](./docs/screenshots/05-dark-mode.png) |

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

1. **打开笔记目录**：首次启动点击 **「一键使用默认目录」**（`文档/MarkVault`），或选任意普通文件夹（避开软件安装目录），也可直接从已有 Git 仓库恢复。
2. **按需开启同步 / AI**：在 **设置 → 同步** 填私有仓库地址与令牌即可多端同步；在 **设置 → AI 模型** 填自有密钥或本地 Ollama 即可开启 AI 中心与扩展工坊。
3. **快捷键与一键更新**：`Cmd/Ctrl + K` 全局搜索，`Cmd/Ctrl + Shift + P` 插件中心，更多工具可在首页卡片右键一键绑全局热键；后续小版本可在 **设置 → 关于与隐私 → 软件更新** 一键热更新（约 4.6 MB，保留笔记与快捷键）。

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
