<div align="center">

# MarkVault

**装在电脑里的本地 Markdown 笔记 · 桌面悬浮球 · 100+ 效率工具箱**

macOS & Windows 原生体验 · 笔记存在自己电脑 · 绑定 Git 多端同步 · 零账号纯本地可用

[![License](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-lightgrey.svg)](https://github.com/loserkl/MarkVault/releases)
[![GitHub Stars](https://img.shields.io/github/stars/loserkl/MarkVault?style=flat&logo=github)](https://github.com/loserkl/MarkVault/stargazers)
[![Gitee Stars](https://gitee.com/losertangxuesong/mark-vault/badge/star.svg?theme=dark)](https://gitee.com/losertangxuesong/mark-vault/stargazers)

[核心亮点](#核心亮点) · [桌面悬浮球](#1-桌面悬浮球随手呼出的快捷工作台) · [密码文档](#2-密码文档--ai-硬隔离) · [下载安装](#下载和安装) · [常见问题](#常见问题) · [技术文档](./README_TECH.md)

<br>

<img src="./docs/screenshots/01-editor-workspace.png" alt="MarkVault 写笔记界面" width="960" />

</div>

---

## 核心亮点

### 1. 桌面悬浮球：随手呼出的快捷工作台
不用反复切窗口，一颗轻巧的猫头鹰小图标常驻桌面边缘，把笔记、提醒、插件和常用软件收到一起：

- **可大可小、可透可藏**：**32–72px** 自由调大小，**20%–100%** 自由调透明度；拖到屏幕左右边缘自动半贴边隐藏，鼠标移近即刻滑出，内置始终置顶防遮挡保护。
- **状态一眼看清**：外圈实时显示**专注倒计时进度环**，右上角红点提示**到期提醒数量**。
- **单击展开快捷工作台**：集中管理 **MarkVault、待办提醒、常用插件、本机系统应用**（自动提取高清应用图标）；搜索回车直达，所有图标均支持**跨组自由拖动排序**，面板支持 **8 向自由缩放并记忆尺寸**。
- **右键直控、效率翻倍**：右键任意图标可直接置顶、移除或**绑定全局快捷键**；底栏内置新建提醒、截图、专注计时与贴边/置顶开关；双击悬浮球呼出主窗口，右键悬浮球快速切换尺寸与透明度。

<div align="center">
  <img src="./docs/screenshots/11-floating-orb.png" alt="MarkVault 桌面悬浮球与快捷工作台" width="860" />
</div>

---

### 2. 密码文档 & AI 硬隔离
专门为服务器、数据库、Wi-Fi 和账号信息设计的加密感视图，放心存在本地笔记库里：

- **主从分栏、清晰好找**：按服务集中管理网址、账号、密码、2FA 密钥与私密备注，支持自定义字段、强密码生成与强度评估。
- **不会被 AI 读取**：密码文档从底层严格隔离，**绝不进入 AI 问答与检索上下文**；同时支持整篇笔记加密码锁。
- **防泄漏细节到位**：密码默认掩码（查看 **15 秒自动隐藏**）；复制密码时**自动跳过剪贴板历史并在 30 秒后清空**；支持一键导出**脱敏副本**方便安全分享。

<div align="center">
  <img src="./docs/screenshots/12-secret-document.png" alt="MarkVault 密码文档与脱敏保护" width="900" />
</div>

---

### 3. 100+ 开箱即用小工具 & 全局鼠标快捷键
- **全局鼠标快捷键**：除了常规键盘热键，还支持将任意插件或常用操作绑定到**鼠标中键、侧键 1 / 侧键 2**（macOS 与 Windows 双端可用；Windows 仅在启用时按需加载，平时零占用）。
- **高频桌面工具一站配齐**：**截图贴图、截图美化、离线 OCR 识字、剪贴板历史（置顶/速贴/敏感跳过）、桌面便签、Wi-Fi 密码一键查看、文件中转站（拖拽暂存打包）、窗口分屏、防休眠、屏幕量尺、智能记账**，以及 JSON、SQL IN、接口调试、数据/文件对比等 100+ 工具。
- **首页工作台自由编排**：常用工具置顶、自定义分组、拖动排序、右键设快捷键，点开即用。

| 首页工作台（常用工具 · 最近笔记 · 今日提醒） | 工具市场（100+ 内置工具 · 支持网页与本地 HTML） |
| :---: | :---: |
| ![首页工作台](./docs/screenshots/02-home-workbench.png) | ![工具市场](./docs/screenshots/03-plugin-center.png) |

---

### 4. 本地 Markdown 笔记 + Git 多端无损同步
- **数据完全归你**：选一个本地文件夹就能用，无需注册账号，断网正常写作。
- **粘贴不乱格式**：支持写作 / 源码 / 阅读三视图；从 **Word、Excel、WPS、飞书** 直接复制粘贴，表格、图片和排版完整保留，也支持批量导入 Word、PDF、Excel。
- **多电脑自动同步**：绑定自己的 Gitee 或 GitHub 私有仓库即可自动同步；两台电脑同时改动同一篇时保留双方副本供对比，绝不静默覆盖丢稿。

---

### 5. 本地文件搜索 & 磁盘空间分析
- **极速文件搜索**：按名字或路径秒搜全盘文件，全局快捷键呼出，空格直接预览内容。
- **磁盘空间分析**：可视化定位占空间的大目录与大文件，加入清理清单安全删除，自动保护系统关键目录。

| 本地文件搜索（快速检索、直接预览） | 磁盘空间分析（定位大文件、安全清理） |
| :---: | :---: |
| ![本地文件搜索](./docs/screenshots/08-folder-search.png) | ![磁盘空间分析](./docs/screenshots/07-disk-analyzer.png) |

---

### 6. 把常用网页与本地 HTML 变成独立桌面窗口
- 将公司后台、ERP、在线文档、白板或本地 HTML 小工具收进独立窗口，随时置顶对照，不用在几十个浏览器标签里翻找。
- 自动记忆登录状态；普通网页关闭即释放内存不卡顿，高频网页可开启后台常驻秒开。

<div align="center">
  <img src="./docs/screenshots/10-web-html-tool.png" alt="在线网页与本地 HTML 独立窗口" width="880" />
</div>

---

### 7. 一句话设提醒 · 飞书/钉钉/企业微信推送 · 深色模式
- **自然语言定时**：输入「明早 9 点开会」「每隔 45 分钟喝水」自动识别时间与周期，桌面悬浮待办条与悬浮球红点实时同步。
- **多渠道消息推送**：支持对接**飞书、钉钉、企业微信**群机器人，重要提醒不错过。
- **浅色 / 深色双主题**：自适应系统或手动切换，长时间写作不刺眼。

| 日程与待办（自然语言提醒 · 多渠道推送） | 深色模式 |
| :---: | :---: |
| ![日程与待办](./docs/screenshots/04-reminders-workbench.png) | ![深色模式](./docs/screenshots/05-dark-mode.png) |

---

### 8. 可选 AI 助手：查笔记、说句话做小工具
- **默认零联网**：不填密钥就是纯粹的本地软件。
- **查笔记、算费用**：接入自己的 DeepSeek、OpenAI、Claude 或本地 Ollama 后，可直接提问并检索笔记整理内容（加锁笔记与密码文档严格隔离），实时统计调用费用。
- **对话生成小工具**：用大白话描述需求（如项目报价计算、表格处理），AI 生成可离线运行的工具，右侧实时试用，一键装入工作台或导出分享给同事。

| AI 页面（笔记问答 · 用量费用统计） | 用 AI 做小工具（说需求、实时预览、一键安装） |
| :---: | :---: |
| ![AI 页面](./docs/screenshots/06-ai-hub.png) | ![用 AI 做小工具](./docs/screenshots/09-ai-builder.png) |

---

## 下载和安装

当前最新版本 **`v0.3.17`**（装好后后续小版本可在应用内一键热更新，笔记、设置与快捷键自动保留）：

| 电脑系统 | 直接下载（GitHub） | 国内下载（Gitee） | 适合谁 |
| --- | --- | --- | --- |
| **Windows 普通电脑（x64）** | [**安装版 setup-x64.exe**（103 MB）](https://github.com/loserkl/MarkVault/releases/download/v0.3.17/MarkVault-0.3.17-setup-x64.exe)<br>[免安装版 win-x64.zip（142 MB）](https://github.com/loserkl/MarkVault/releases/download/v0.3.17/MarkVault-0.3.17-win-x64.zip) | 见 GitHub | 绝大多数 Windows 电脑（推荐安装版） |
| **Windows ARM 电脑** | [**安装版 setup-arm64.exe**（97 MB）](https://github.com/loserkl/MarkVault/releases/download/v0.3.17/MarkVault-0.3.17-setup-arm64.exe)<br>[免安装版 win-arm64.zip（139 MB）](https://github.com/loserkl/MarkVault/releases/download/v0.3.17/MarkVault-0.3.17-win-arm64.zip) | 见 GitHub | Surface Pro X 等 ARM 芯片电脑 |
| **苹果电脑（M1–M4 芯片）** | [**MarkVault-0.3.17-arm64.dmg**（91 MB）](https://github.com/loserkl/MarkVault/releases/download/v0.3.17/MarkVault-0.3.17-arm64.dmg) | 见 GitHub | 2020 年后的新款 Mac |
| **苹果电脑（Intel 芯片）** | [**MarkVault-0.3.17-x64.dmg**（101 MB）](https://github.com/loserkl/MarkVault/releases/download/v0.3.17/MarkVault-0.3.17-x64.dmg) | 见 GitHub | 旧款 Intel Mac |

> **说明**：
> - 如需使用 `v0.3.17` 新增的**全局鼠标中键 / 侧键快捷键**，请下载上方对应系统的完整安装包覆盖安装。
> - **国内热更新正常直连 Gitee**：打开软件 → **设置 → 关于与隐私 → 软件更新** → 检查更新，约 4.77 MB 秒级升级。
> - **历史版本与 SHA-256 校验码**：[GitHub Releases](https://github.com/loserkl/MarkVault/releases) · [Gitee Releases](https://gitee.com/losertangxuesong/mark-vault/releases)

<details>
<summary><b>第一次打开如果电脑提示安全拦截怎么办？（点这里看）</b></summary>

- **Windows**：个人开源软件未购买商业签名证书，若弹出拦截框，点 **「更多信息」→「仍要运行」** 即可。
- **macOS**：拖入「应用程序」后，若提示「已损坏」或「无法验证开发者」，打开终端执行一次：
  ```bash
  xattr -cr /Applications/MarkVault.app
  ```

</details>

---

## 怎么开始用

1. **选择笔记目录**：首次打开点击 **「一键使用默认目录」** 即可，也可自选普通文件夹（避免 `C:\Program Files` 或安装目录）。
2. **按需开启悬浮球、同步与 AI**：
   - 悬浮球：**设置 → 通用 → 桌面悬浮球**（开启后随时调大小、透明度与贴边隐藏）
   - 多端同步：**设置 → 同步**（绑定自己的 Gitee / GitHub 私有仓库）
   - 提醒推送：**设置 → 提醒与通知**（可选填飞书 / 钉钉 / 企业微信 Webhook）
   - AI 助手：**设置 → AI 模型**（可选填 API 密钥）
3. **常用快捷键**：`Cmd/Ctrl + K` 搜笔记与命令，`Cmd/Ctrl + Shift + P` 打开工具市场，`Alt + Shift + A` 截图贴图。

---

## 常见问题

<details>
<summary><b>Windows 选目录提示 EPERM 权限错误？</b></summary>

通常是因为选了 `C:\Program Files`、磁盘根目录或软件安装目录，直接点 **「一键使用默认目录」** 即可。

</details>

<details>
<summary><b>覆盖安装或热更新会丢失笔记、密码文档与快捷键吗？</b></summary>

不会。笔记与密码文档保存在你自选的本地目录中，快捷键与设置保存在系统用户目录中，升级完全保留。

</details>

<details>
<summary><b>不绑 Git、不配 AI 能完整使用吗？</b></summary>

完全可以。笔记、密码文档、悬浮球与 100+ 内置小工具均为纯本地功能，断网也能正常使用。

</details>

---

## 给开发者

想了解技术架构、目录结构、内存控制、插件机制或本地编译打包，请查看：

👉 **[`README_TECH.md` — 技术架构与开发指南](./README_TECH.md)**

---

## 开源协议

本项目基于 [**MIT License**](./LICENSE) 开源，欢迎提 Issue 和反馈。

Copyright © 2026 **Xuesong Tang**
