<div align="center">

# MarkVault

**装在电脑里的本地 Markdown 笔记 + 常用效率小工具**

支持 macOS 和 Windows · 笔记存在自己电脑 · 绑定 Git 多台电脑同步 · 内置 100+ 实用小工具

[![License](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-lightgrey.svg)](https://github.com/loserkl/MarkVault/releases)
[![GitHub Stars](https://img.shields.io/github/stars/loserkl/MarkVault?style=flat&logo=github)](https://github.com/loserkl/MarkVault/stargazers)
[![Gitee Stars](https://gitee.com/losertangxuesong/mark-vault/badge/star.svg?theme=dark)](https://gitee.com/losertangxuesong/mark-vault/stargazers)

[它能做什么](#它能做什么) · [下载安装](#下载和安装) · [怎么开始用](#怎么开始用) · [常见问题](#常见问题) · [技术与开发说明](./README_TECH.md)

<br>

<img src="./docs/screenshots/01-editor-workspace.png" alt="MarkVault 写笔记界面" width="960" />

</div>

---

## 它能做什么

### 1. 写笔记、管资料，多台电脑自动同步
- **文件存在你自己电脑里**：选一个本地文件夹就能用，不用注册账号，断网也能写，重要笔记可以加密码锁。
- **粘贴不乱格式**：写文档可以切换写作、源码和阅读视图；直接从 **Word、Excel、WPS、飞书** 复制粘贴进来，表格、图片和排版都能保留，也支持把 Word、PDF、Excel 批量导入成笔记。
- **公司和家里电脑同步**：在设置里绑一个自己的 Gitee 或 GitHub 私有仓库，就会自动同步；就算两台电脑同时改了同一篇，也会把两份都留下来让你对比，不会把内容覆盖丢掉。

---

### 2. 打开就能用的 100+ 桌面小工具
- **把常用工具摆在首页**：平时常用的工具可以固定在首页，自己分组、拖动排序，右键就能设一个全局快捷键，在任何软件里按一下就能呼出来。
- **办公和开发都能用**：自带 **截图贴图、截图美化、图片识字（OCR）、剪贴板历史、桌面便签、窗口分屏、防休眠、记账、文件中转站、屏幕量尺**，还有 JSON、SQL、接口调试、文档对比等 100 多个工具，装完就能用。

| 首页工作台（常用工具 · 最近笔记 · 今日提醒） | 工具市场（100+ 内置工具 · 支持加网页和本地 HTML） |
| :---: | :---: |
| ![首页工作台](./docs/screenshots/02-home-workbench.png) | ![工具市场](./docs/screenshots/03-plugin-center.png) |

---

### 3. 找本地文件 & 清理电脑空间
- **文件搜索**：按名字或路径快速找整个电脑里的文件和文件夹，全局快捷键随时呼出，按空格就能直接看内容，不用一层层翻文件夹。
- **磁盘空间分析**：电脑空间不够时，扫一下就能用图表看出是哪个文件夹、哪个大文件占了空间，选好后放进清理清单再删，还会自动避开系统关键目录。

| 本地文件搜索（快速找文件、直接预览） | 磁盘空间分析（找出大文件、安全清理） |
| :---: | :---: |
| ![本地文件搜索](./docs/screenshots/08-folder-search.png) | ![磁盘空间分析](./docs/screenshots/07-disk-analyzer.png) |

---

### 4. 把常用网页和本地 HTML 变成独立小窗口
- **不用在几十个浏览器标签里翻找**：可以把公司后台、ERP、在线文档、翻译、白板，或者自己存的 **本地 HTML 小页面** 加进来，点一下就是独立桌面窗口，还能置顶对照看。
- **不占内存、不用反复登录**：登录状态会自动记住；普通网页关掉窗口就彻底清掉内存，不会越用越卡；每天反复要看的网页点一下右上角保持后台，下次打开秒进。

<div align="center">
  <img src="./docs/screenshots/10-web-html-tool.png" alt="在线网页与本地 HTML 独立窗口" width="880" />
</div>

---

### 5. 可选的 AI 助手：查笔记、说句话做小工具
- **不用 AI 也能完整用**：默认不联网，不填密钥就完全当纯本地软件用。
- **帮你查笔记、算费用**：在设置里填上自己的 DeepSeek、OpenAI、Claude 或本地 Ollama 后，可以在 AI 页面里直接提问、让它翻你的笔记整理内容（加锁笔记不会给它看），也能看每次花了多少费用。
- **说句话就能做自己的小工具**：想要什么小工具（比如算项目报价、整理表格），直接用大白话告诉 AI，它会自动写好一个能离线用的小工具，右边当场试用，满意就点一下装到首页，还能导出发给同事一起用。

| AI 页面（翻笔记问答 · 查看用量费用） | 用 AI 自己做小工具（说需求、实时看效果、一键安装） |
| :---: | :---: |
| ![AI 页面](./docs/screenshots/06-ai-hub.png) | ![用 AI 做小工具](./docs/screenshots/09-ai-builder.png) |

---

### 6. 一句话设提醒 & 深色模式
- **打字就能定时**：直接输入「明早 9 点开会」「每隔 45 分钟喝水」就会自动设好提醒，还能开一个桌面悬浮待办条挂在边上；软件自带浅色和深色两套界面，晚上看也不刺眼。

| 日程与待办（输入一句话自动设提醒） | 深色模式 |
| :---: | :---: |
| ![日程与待办](./docs/screenshots/04-reminders-workbench.png) | ![深色模式](./docs/screenshots/05-dark-mode.png) |

---

## 下载和安装

按你的电脑系统直接点下面链接即可下载（当前完整安装包 `v0.3.2`，装好后后续小版本可在应用内一键热更新）：

| 电脑系统 | 直接下载（GitHub） | 国内下载（Gitee） | 适合谁 |
| --- | --- | --- | --- |
| **Windows 普通电脑（x64）** | [**安装版 setup-x64.exe**（142 MB）](https://github.com/loserkl/MarkVault/releases/download/v0.3.2/MarkVault-0.3.2-setup-x64.exe)<br>[免安装版 win-x64.zip（142 MB）](https://github.com/loserkl/MarkVault/releases/download/v0.3.2/MarkVault-0.3.2-win-x64.zip) | [**一键在线安装版**（436 KB，自动下载合并）](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.2/MarkVault-0.3.2-online-setup-x64.exe)<br><sub>手动分卷：[分卷 1（75 MB）](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.2/MarkVault-0.3.2-setup-x64.exe.7z.001) + [分卷 2（67 MB）](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.2/MarkVault-0.3.2-setup-x64.exe.7z.002)</sub> | 绝大多数 Windows 电脑（国内推荐点「一键在线安装版」） |
| **Windows ARM 电脑** | [**安装版 setup-arm64.exe**（140 MB）](https://github.com/loserkl/MarkVault/releases/download/v0.3.2/MarkVault-0.3.2-setup-arm64.exe)<br>[免安装版 win-arm64.zip（139 MB）](https://github.com/loserkl/MarkVault/releases/download/v0.3.2/MarkVault-0.3.2-win-arm64.zip) | — | Surface Pro X 等 ARM 芯片电脑 |
| **苹果电脑（M1–M4 芯片）** | [**MarkVault-0.3.2-arm64.dmg**（91 MB）](https://github.com/loserkl/MarkVault/releases/download/v0.3.2/MarkVault-0.3.2-arm64.dmg) | [**直接下载**（91 MB）](https://gitee.com/losertangxuesong/mark-vault/releases/download/v0.3.2/MarkVault-0.3.2-arm64.dmg) | 2020 年后的新款 Mac |
| **苹果电脑（Intel 芯片）** | [**MarkVault-0.3.2-x64.dmg**（101 MB）](https://github.com/loserkl/MarkVault/releases/download/v0.3.2/MarkVault-0.3.2-x64.dmg) | — | 旧款 Intel Mac |

> **说明**：
> - **国内一键安装（推荐）**：Windows 点击 **「一键在线安装版」** 下载 436 KB 引导程序，双击后会自动从 Gitee 拉取、校验 SHA-256 并自动合并启动安装（无需装解压软件；国内节点异常时自动切换 GitHub 备用通道）；苹果 M 芯片版为 91 MB 单文件直接下载。
> - **离线手动分卷用法**：如需提前下载离线拷贝，把「分卷 1」和「分卷 2」放到同一文件夹，右键 `.001` 文件用 7-Zip / WinRAR / Bandizip 解压即可。
> - **后续一键热更新**：装好后打开软件 → **设置 → 关于与隐私 → 软件更新** → 点检查更新，几秒即可自动升级（约 4.6 MB），以后不用反复下载大安装包。
> - **查看全部版本和校验码**：[GitHub Releases](https://github.com/loserkl/MarkVault/releases) · [Gitee Releases](https://gitee.com/losertangxuesong/mark-vault/releases)

<details>
<summary><b>第一次打开如果电脑提示安全拦截怎么办？（点这里看）</b></summary>

- **Windows**：个人开源软件没买商业证书，如果弹出蓝色提醒框，点 **「更多信息」→「仍要运行」** 就行。
- **macOS**：拖进「应用程序」后，如果提示「已损坏」或「无法验证开发者」，打开终端贴进去运行一次：
  ```bash
  xattr -cr /Applications/MarkVault.app
  ```

</details>

---

## 怎么开始用

1. **选一个存笔记的文件夹**：第一次打开点 **「一键使用默认目录」** 就行，也可以自己选一个普通文件夹（别选软件安装目录），之前用过 Git 同步的可以直接从仓库拉回来。
2. **需要同步或 AI 再去设置里填**：多台电脑同步去 **设置 → 同步** 填仓库地址和令牌；要用 AI 去 **设置 → AI 模型** 填自己的接口密钥。
3. **常用快捷键和升级**：`Cmd/Ctrl + K` 搜笔记和命令，`Cmd/Ctrl + Shift + P` 打开工具市场；以后发小版本不用重新下安装包，去 **设置 → 关于与隐私 → 软件更新** 点一下就能几秒更新完，不会动你的笔记和快捷键。

---

## 常见问题

<details>
<summary><b>Windows 选目录时提示 EPERM 权限错误？</b></summary>

一般是因为选了 `C:\Program Files`、磁盘根目录或者软件自己的安装目录，直接点 **「一键使用默认目录」** 就好。

</details>

<details>
<summary><b>更新软件会把原来的笔记和快捷键清空吗？</b></summary>

不会。笔记存在你自己选的文件夹里，快捷键和设置存在系统用户目录里，更新软件不会动它们。

</details>

<details>
<summary><b>不绑 Git、也不配 AI 能正常用吗？</b></summary>

完全可以。所有写笔记和 100 多个内置小工具都是纯本地的，断网也能正常用。

</details>

---

## 给开发者

如果你关心技术架构、代码目录、内存控制、插件机制或想自己编译打包，请看另一份文档：

👉 **[`README_TECH.md` — 技术架构与开发指南](./README_TECH.md)**

---

## 开源协议

本项目基于 [**MIT License**](./LICENSE) 开源，欢迎提建议和反馈。

Copyright © 2026 **Xuesong Tang**
