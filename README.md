# MarkVault

本地优先、跨平台（macOS & Windows）的 Markdown 笔记软件。  
所有笔记数据与图片统一存放在你指定的**单一本地仓库文件夹**内，以 **SQLite (`data/notes.sqlite`)** 作为核心主库定时同步至 **Gitee / GitHub / GitLab**，换电脑只需拉取 Git 仓库即可无缝恢复。

## 核心特性

- **单一文件夹自包含 + SQLite 同步至 Git**
  - 日常编辑读写 `.local/working.sqlite`（WAL 模式，毫秒级响应，不入 Git）；
  - 定时同步时通过 SQLite `VACUUM INTO` 生成事务级一致、无碎片、无 WAL 残留的快照 `data/notes.sqlite` 与 `assets/` 图片一起提交推送；
  - 内置 **应用级 SQLite 三路行级自动合并引擎**：多台电脑离线修改不同笔记 100% 自动无损合并；同时修改同一篇笔记时保留最新版并自动创建 `[冲突副本]`，永不丢数据；
  - 可选开启同步时额外镜像导出纯文本 `.md` 至 `exports/`，方便在 Gitee/GitHub 网页端直接浏览。
- **Word & Markdown 导入导出**
  - 导入 Word (`.docx` / `.doc`)：自动转换为 GFM Markdown，并提取嵌入图片存入 `assets/` 重写为跨平台 POSIX 相对路径（macOS 原生利用 `textutil` 兼容老旧 `.doc`；Windows 自动探测 LibreOffice / Word COM）；
  - 导入文件夹：递归识别 Word、Markdown、PDF、Excel/CSV/TSV、HTML、RTF、TXT、JSON，保留文档的子目录结构及引用图片，自动跳过不支持的文件和仅包含此类文件的目录；Markdown 支持解析 YAML Frontmatter；
  - 多格式导出：支持导出 Markdown（含图片 / `.zip` 打包）、Word (`.docx`)、PDF（Chromium 原生高清排版）、单文件 HTML（图片 Base64 内联）。
- **高效编辑与检索体验**
  - 源码 / 分屏实时预览 / 纯阅读三模式切换 + 点击式文档大纲（TOC）+ 预览区直接勾选任务清单；
  - 截图 `Cmd/Ctrl + V` 自动去重存入 `assets/` 并插入链接；
  - 独立本地 SQLite `FTS5` (`trigram`) 全文搜索引擎，支持 `Cmd/Ctrl + K` 中英文毫秒级模糊检索；
  - 凭据加密走操作系统原生存储（macOS Keychain / Windows DPAPI），绝不将 Token 写入 `.git/config`。

## 仓库目录结构（你本地的笔记文件夹）

```text
MyNoteVault/
├── .git/                    # Git 版本控制
├── .gitignore               # 自动忽略 .local/ 运行态缓存
├── data/
│   └── notes.sqlite         # 【入 Git】VACUUM INTO 一致性主库快照
├── assets/                  # 【入 Git】图片与附件（SHA-256 去重）
├── exports/                 # 【可选入 Git】镜像导出的可读 Markdown
└── .local/                  # 【仅本机】working.sqlite + search_fts.sqlite (FTS5 + 同步日志)
```

## 开发与打包命令

### 1. 安装依赖

```bash
npm install
```

### 2. 本地启动开发模式

```bash
npm run dev
```

### 3. 运行自动化测试（含真实 Git 同步与双机 SQLite 冲突自动合并测试）

```bash
npm test
```

### 4. 构建安装包

- **macOS (`.dmg` + `.zip`)**：
  ```bash
  npm run build:mac
  ```

#### Windows 本机打包

在 64 位 Windows 上安装 Node.js 22 LTS 和 Git for Windows，打开 PowerShell，进入包含 `package.json` 的项目目录后执行：

```powershell
npm.cmd ci
npm.cmd test
npm.cmd run build:win
```

`dist/` 下会生成 Windows x64 和 ARM64 的安装包与便携版。Intel 或 AMD 电脑选择 `x64`，Windows on ARM 电脑选择 `arm64`。

- `MarkVault-<版本>-setup-<架构>.exe` 是安装包，可选安装目录并创建桌面快捷方式。
- `MarkVault-<版本>-portable-<架构>.exe` 双击即可运行，笔记仍存放在你选择的仓库目录。

只打包一个架构可以运行 `npm.cmd run build:win -- nsis portable --x64` 或 `npm.cmd run build:win -- nsis portable --arm64`。Git 同步使用 Git for Windows。旧版 `.doc` 导入需要桌面版 Microsoft Word 或 LibreOffice。

#### 从 macOS 获取 Windows 安装包

将代码推到 GitHub 后，在 **Actions → Build macOS & Windows → Run workflow** 手动运行。构建完成后，从对应运行的 **Artifacts** 下载 `markvault-win`。推送 `v*` 版本标签也会触发构建。仓库中的 GitHub Actions 工作流可参考 [`build.yml`](.github/workflows/build.yml)。
