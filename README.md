<div align="center">

# MarkVault

**离线优先的跨平台 Markdown 笔记与桌面效率工具箱**

支持 macOS 与 Windows · 数据存在本地 · 可选 Git 多端同步 · 内置百款实用小工具

[![License](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-lightgrey.svg)](https://github.com/loserkl/MarkVault/releases)
[![GitHub Stars](https://img.shields.io/github/stars/loserkl/MarkVault?style=flat&logo=github)](https://github.com/loserkl/MarkVault/stargazers)
[![Gitee Stars](https://gitee.com/losertangxuesong/mark-vault/badge/star.svg?theme=dark)](https://gitee.com/losertangxuesong/mark-vault/stargazers)

[GitHub 仓库](https://github.com/loserkl/MarkVault) · [Gitee 国内镜像](https://gitee.com/losertangxuesong/mark-vault) · [界面预览](#界面预览) · [下载安装](#下载与安装) · [快速上手](#三步快速上手) · [在线更新](#如何更新) · [常见问题](#常见问题)

<br>

<img src="./docs/screenshots/01-editor-workspace.png" alt="MarkVault 主写作工作台" width="960" />

</div>

---

## 这是什么？

**MarkVault** 是一款把 **「Markdown 知识库」** 和 **「日常效率工具箱」** 合二为一的桌面软件：

- **数据完全归你所有**：所有笔记与图片直接保存在本地文件夹，不绑定云账号，断网也能正常使用。
- **多台电脑轻松同步**：需要同步时，绑定自己的 Gitee / GitHub / GitLab 私有仓库即可自动同步，多端同时修改也不丢数据。
- **随手可用的效率工具**：不用再装一堆零散小软件——截图贴图、离线识字（OCR）、剪贴板历史、快速搜本地文件、桌面悬浮待办、开发/办公数据处理，都在快捷键里一键呼出。

---

## 核心功能

### 1. 舒适好用的笔记写作
- **三种视图随切**：支持所见即所得、Markdown 源码与专注阅读模式，内置目录大纲、双向链接 `[[笔记]]`、公式与 Mermaid 图表。
- **全格式导入导出**：可直接导入 Markdown、Word（`.docx`/`.doc`）、PDF、Excel、CSV、HTML、TXT 等文件或整个文件夹；支持导出 Markdown、Word、PDF、单页 HTML 与附件包。
- **毫秒级全文搜索**：支持中英文关键词瞬间定位，`Cmd / Ctrl + K` 随时直达。

### 2. 本地存储与多端 Git 同步
- **不丢数据的智能合并**：不同设备编辑不同笔记会自动合并；同一篇笔记发生冲突时，保留双方内容并生成 `[冲突副本]` 供对比挑选，绝不静默覆盖。
- **凭据安全保存**：Git 令牌与 AI 密钥由系统安全存储加密保存（macOS 钥匙串 / Windows DPAPI），不会写入笔记仓库。

### 3. 内置百款效率工具
所有工具均支持独立窗口运行、全局快捷键随时呼出，并可将结果一键写回笔记：

| 常用场景 | 代表工具 |
| --- | --- |
| **日常办公与捕获** | 截图与屏幕贴图、离线图片识字（OCR）、剪贴板历史、本地文件快搜、桌面悬浮待办、番茄专注 |
| **文档与表格处理** | 文档差异对比、表格数据比对、JSON / CSV / Excel / Markdown 互转、文本批处理与脱敏 |
| **开发辅助** | JSON 工作台、API 调试、SQL 格式化与批量生成、日志分析、正则测试、Cron、二维码、哈希与加解密 |

### 4. 隐私安心 & 可选 AI 助手
- **默认零后台联网**：无遥测、无统计上报，内置网络访问审计与严格离线模式；敏感笔记支持单独加密码锁。
- **按需接入 AI**：可自由配置 DeepSeek、OpenAI、Ollama 等兼容接口，支持多模型切换、对话记录保存及 Diff 对比回写。
- **开机自启与托盘常驻**：支持开机自启、静默启动到系统托盘，随叫随用不打扰。

---

## 界面预览

| 首页工作台（常用工具 · 最近笔记 · 今日提醒） | 百款插件与工具市场 |
| :---: | :---: |
| ![首页工作台](./docs/screenshots/02-home-workbench.png) | ![插件市场](./docs/screenshots/03-plugin-center.png) |
| **日程与待办分栏工作台（自然语言定时）** | **护眼深色模式** |
| ![日程与待办工作台](./docs/screenshots/04-reminders-workbench.png) | ![深色模式](./docs/screenshots/05-dark-mode.png) |

---

## 下载与安装

前往 [**GitHub Releases（全平台单文件）**](https://github.com/loserkl/MarkVault/releases) 或 [**Gitee Releases（国内加速）**](https://gitee.com/losertangxuesong/mark-vault/releases) 下载最新版：

| 系统与电脑类型 | 推荐下载 | 说明 |
| --- | --- | --- |
| **Windows 普通电脑（x64）** | `MarkVault-*-setup-x64.exe` | 绝大多数 Intel / AMD 电脑选这个（另有绿色免安装 `win-x64.zip`） |
| **Windows ARM 电脑** | `MarkVault-*-setup-arm64.exe` | Surface Pro X 等 ARM 设备（另有 `win-arm64.zip`） |
| **macOS（M1 / M2 / M3 / M4）** | `MarkVault-*-arm64.dmg` | Apple Silicon 芯片 |
| **macOS（Intel 芯片）** | `MarkVault-*-x64.dmg` | 旧款 Intel Mac |

> **国内下载提示**：因 Gitee 限制单个附件不超过 100 MB，Gitee 页面提供 **Windows x64 安装包双分卷**（`.7z.001` + `.7z.002`），两个文件下到同一目录后右键 `.001` 解压即可安装。

<details>
<summary><b>首次打开如遇系统安全提示（点击展开）</b></summary>

- **Windows**：因个人开源项目未购买商业签名，若弹出 SmartScreen 提示「Windows 已保护你的电脑」，点击 **「更多信息」→「仍要运行」** 即可。
- **macOS**：将应用拖入 `/Applications` 后，若提示「已损坏」或「无法验证开发者」，在终端执行一次：
  ```bash
  xattr -cr /Applications/MarkVault.app
  ```

</details>

---

## 三步快速上手

1. **选择笔记目录**：首次打开点击 **「一键使用默认目录」**（`文档/MarkVault`），或任选一个普通文件夹（请勿选在软件安装目录内）；也可直接输入已有 Git 仓库恢复笔记。
2. **（可选）开启多端同步**：在 Gitee / GitHub 新建一个私有仓库并生成令牌，打开 **设置 → 同步** 填入地址与令牌，测试连接通过即可自动同步。
3. **记住 3 个常用快捷键**：
   - `Cmd / Ctrl + K`：全局搜索与命令面板
   - `Cmd / Ctrl + N`：新建笔记
   - `Cmd / Ctrl + Shift + P`：打开工具与插件中心
   - 更多全局快捷键（截图、贴图、剪贴板、桌面待办）可在 **设置 → 快捷键** 自由定制；开机自启在 **设置 → 通用 → 启动与托盘** 开启。

---

## 如何更新

安装好一次后，后续升级直接走应用内 **约 4 MB 热更新**，秒级完成，**不会影响你的笔记和快捷键设置**：

1. 打开 **设置 → 关于与隐私 → 软件更新**；
2. 更新源填入（二选一，国内推荐 Gitee）：
   - **Gitee（国内推荐）**：`https://gitee.com/api/v5/repos/losertangxuesong/mark-vault/releases/latest`
   - **GitHub（海外）**：`https://api.github.com/repos/loserkl/MarkVault/releases/latest`
3. 点击 **「检查更新」→「立即热更新并重启」** 即可。

---

## 常见问题

<details>
<summary><b>1. Windows 新建或打开仓库提示 EPERM 权限错误？</b></summary>

通常是目录选在受保护位置（如 `C:\Program Files`、磁盘根目录或软件安装目录内），或被 Windows 受控文件夹访问 / 杀毒软件拦截。请点击欢迎页 **「一键使用默认目录」**（`文档\MarkVault`），或将 `MarkVault.exe` 加入安全软件白名单。

</details>

<details>
<summary><b>2. 以后升级会覆盖我的笔记或清空快捷键吗？</b></summary>

不会。笔记保存在你自己的仓库目录，配置与快捷键保存在系统用户数据目录，升级与热更新均与程序本体隔离，升级后完全保留。

</details>

<details>
<summary><b>3. 多台电脑同时编辑同一篇笔记会丢内容吗？</b></summary>

不会。系统会自动保留双方内容并生成 `[冲突副本]`，你可以在应用内逐行对比后选择保留版本。

</details>

---

<details>
<summary><b>🛠 开发者：本地运行、测试与打包命令</b></summary>

环境要求：Node.js `>= 22 LTS`、Git（macOS 构建辅助程序需要 Xcode Command Line Tools）。

```bash
npm install          # 安装依赖
npm run dev          # 本地开发模式
npm run typecheck    # 类型检查
npm test             # 全量测试（含 Git 同步与数据安全）
npm run build        # 构建生产产物
npm run build:mac    # 打包 macOS (.dmg / .zip)
npm run build:win    # 打包 Windows (setup.exe + 绿色 .zip)
```

</details>

## 开源协议

本项目基于 [**MIT License**](./LICENSE) 开源，欢迎提交 Issue 与 Pull Request。

Copyright © 2026 **Xuesong Tang**
