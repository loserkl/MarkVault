# MarkVault

MarkVault 是一款 macOS 和 Windows 上的 Markdown 笔记应用。笔记和附件保存在你选择的本地文件夹里。配置 Git 远程仓库后，可以同步到 Gitee、GitHub 或 GitLab，并在另一台电脑恢复。

作者为 Xuesong Tang。

## 核心特性

- **本地存储与 Git 同步**
  - 编辑时读写 `.local/working.sqlite`，使用 SQLite WAL 模式。`.local/` 只保存在本机。
  - 同步时用 SQLite `VACUUM INTO` 生成快照 `data/notes.sqlite`，与 `assets/` 中的附件一起提交。
  - 多台电脑修改不同笔记时，按 SQLite 记录合并。两边修改同一篇笔记时，保留最新版，并为另一份内容创建 `[冲突副本]`。
  - 可在同步时导出 `.md` 到 `exports/`，便于在 Git 网页端阅读。同步令牌使用 macOS Keychain 或 Windows DPAPI 加密存储。
- **导入与导出**
  - 在首页「导入」选择单个或多个文件、文件夹，也可右键笔记目录，将资料导入指定位置。导入文件夹或 ZIP 时会保留目录结构和引用的图片。
  - 支持 Word、Markdown、PDF、Excel、CSV、TSV、HTML、RTF、TXT、JSON 和 SQL。SQL 文件会存为带语法高亮的代码块。Markdown 支持 YAML Frontmatter。
  - 导入时会跳过目标文件夹中标题和正文都相同的笔记。同名但正文不同的文件会导入为新笔记。
  - 支持导出 Markdown、含附件的 ZIP、Word、PDF 和单文件 HTML。
- **编辑与搜索**
  - 提供写作、源码和阅读视图。可以用大纲跳转标题，在阅读视图勾选待办。
  - 按 `Cmd/Ctrl + V` 粘贴截图，图片会存入 `assets/`，相同图片复用已有文件。
  - 按 `Cmd/Ctrl + K` 搜索中英文笔记。全文索引使用 SQLite FTS5。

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
