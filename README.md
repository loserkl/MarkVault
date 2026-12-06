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
  - 导入 Markdown：支持单文件与整个文件夹递归导入，保留子目录结构、解析 YAML Frontmatter，并自动迁入本地图片；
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
- **Windows (`.exe` 安装包 + 绿色便携版)**（在 Windows 环境执行，或通过 `.github/workflows/build.yml` 在 GitHub Actions 自动同时产出 macOS + Windows 安装包）：
  ```bash
  npm run build:win
  ```
