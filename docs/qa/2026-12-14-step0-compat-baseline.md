# MarkVault 第 0 步 · 可重复兼容性基线验收记录

> 仅记录合成 ID、差异字段、摘要与计数，不包含任何真实用户资料或原始笔记正文。

## 1. 环境与版本基线

| 项目 | 实测记录 |
| --- | --- |
| 执行时间 | 2026-12-14（UTC `2026-12-14T12:07:11Z`） |
| 平台与架构 | macOS (`darwin` 24.5.0) · `arm64` |
| Node / Electron | Node `v22.23.5` · Electron `45.6.1` |
| 发布基线标签 | `v0.2.3` (`da0f9eb954a2f8a5c488feb11cb61b2145180f4a`) |
| 上一发布标签 | `v0.2.2` (`7e22857`) |
| 候选代码状态 | `HEAD = da0f9eb`，与 `v0.2.3` 源码一致（`src/`、依赖、数据库结构、应用配置与打包逻辑均未改动）；保留原有未跟踪目录 `.idea/` 与 `docs/design/` |
| 独立构建产物摘要 | `v0.2.3`: `main=2b8167074bc4…`, `preload=6b604b9f7d04…`；`v0.2.2`: `main=384ecf696ca1…`, `preload=37a0d02a28cb…`；`candidate`: `main=2b8167074bc4…`, `preload=6b604b9f7d04…`（三者分别构建于独立临时目录的独立 `out/`） |

> **说明**：本轮候选产物与发布基线 `v0.2.3` 完全一致，因此本轮实跑用于证明**隔离多版本构建、样本冻结/克隆、深层按 ID + SHA-256 核对与自检测试本身有效可用**。从第 1 步起，每次修改 `src/` 都必须用包含实际候选改动的产物重跑本基线命令。

## 2. 可重复执行的兼容性基线命令

```sh
node scripts/test-compat-baseline.cjs
```

可选参数：
- `--release-tag=v0.2.3` / `--legacy-tag=v0.2.2`：指定对比基线标签（通过 `git archive` 导出到临时目录独立构建，不切换或清理当前工作区）。
- `--report-json=<path>`：输出仅含合成 ID、差异字段、SHA-256 摘要和计数的 JSON 报告。
- `--keep-temp-on-fail`：失败时保留本轮临时根目录用于定位差异（成功时仅清理本轮创建的临时目录）。
- `--skip-vitest`：仅运行隔离多版本 Electron 对照矩阵，跳过末尾 4 个 Vitest 故障/同步套件。

独立交付文件：
- [compat-audit-lib.cjs](../../scripts/compat-audit-lib.cjs)：路径隔离断言、只读原样本冻结/克隆与路径重写、按 ID 重算原始正文与附件字节 SHA-256 的深度快照与差异比对器。
- [test-compat-baseline.cjs](../../scripts/test-compat-baseline.cjs)：多版本隔离构建（`v0.2.3`、`v0.2.2`、`candidate` 独立 `out/`）与串行 Electron 对照执行器（禁用外部网络、真实剪贴板、系统快捷键、CGEventTap、登录项与真实钥匙串，同步仅使用本地临时裸 Git 仓库）。
- [compat-baseline.test.ts](../../tests/compat-baseline.test.ts)：11 项 Vitest 专项用例，覆盖比对器自检、路径/远端隔离断言、旧表缺列升级、旧搜索库历史迁移、未来 `schema_version` 拒绝、磁盘满（`ENOSPC`）、备份失败、原子替换失败（`EPERM`）与 FTS 索引损坏自愈。

## 3. 合成样本摘要（由真实发布版生成并冻结为只读原样本）

| 样本 | 生成版本 | 架构版本 | 核心计数与特征 | 关键合成 ID / 摘要 |
| --- | --- | --- | --- | --- |
| `v0.2.3` 主样本 | 真实 `v0.2.3` (`da0f9eb`) | `CURRENT_SCHEMA_VERSION = 1` | 工作库笔记 10（快照库 9，含 1 篇仅工作库未同步笔记）、目录 5（含中文嵌套目录与 `随手记`）、标签 3、附件 2（真实可解码 PNG）、提醒 3（未来周期 / 暂停 / 未到期稍后提醒）、版本历史 10、同步日志 1、本地备份 1、AI 会话 1、剪贴板历史图片 1（含 `clipboard-blobs/` 磁盘文件）、JSON 草稿 1、自定义快捷键与插件排序 + 自定义转换插件、`persist:markvault-web-tools` 分区状态、`localStorage` 偏好 | 同名不同 ID 笔记：`01M9T75J9XV3CAZ8W6EBDEDJCJ` / `01M9T75J9Y0TTV102EE3306SYE`；锁定：`01M9T75JC3RF14VHESJ9V23PZK`；冲突基准/副本：`01M9T75JC5B70CMHEPDBXZNK4G` / `01M9T75JC83D2VQ9P3C5HS5E2T`；永久删除墓碑：`01M9T75JC8NJABRRSCG463QQZ7`；废纸篓：`01M9T75JCBFDF693QVJ8V6QCM8`；仅工作库未同步：`01M9T75JQQEBVNEHGJXN3WQNC7`；配置摘要 `0753eb3aeca0…`；快捷键摘要 `263d3de4f78c…`；插件摘要 `d1a529458d50…`；JSON 草稿摘要 `c6ab62e6a2c3…` |
| `v0.2.2` 旧库样本 | 真实 `v0.2.2` (`7e22857`) | `CURRENT_SCHEMA_VERSION = 1` | 工作库笔记 3（快照库 2，含 1 篇仅工作库未同步笔记）、中文目录、标签、附件 1、周期提醒 1、版本历史 4、同步日志 1、本地备份 1、剪贴板历史图片 1、JSON 草稿 1 | 主笔记：`01M9T75M2MPRDY3SFTX7R84YAY`；仅工作库未同步：`01M9T75MDZPDF2JVY3GH01EQJB`；附件：`01M9T75M2JT6QVYTJX9WR18VKC` |

## 4. 对照场景实跑结果表

| 场景 | 执行版本与路径 | 预期声明差异 | 非预期差异 | 关键核验结论 | 结果 |
| --- | --- | --- | --- | --- | --- |
| **检查自身（变异自检）** | 一次性副本 1：交换两篇同名笔记 `content_md` 并同步改写 `content_hash`/`summary`/`word_count`；一次性副本 2：删除 `assets/` 下附件文件保留 DB 行；另在 Vitest 覆盖同字节长篡改、正文与 `content_hash` 失配及墓碑复活 | 预期检测到差异并判失败（封装为通过测试） | — | 副本 1 在总条数与标题集合完全不变时，精准报出两篇笔记 ID（`01M9T75J9XV3CAZ8W6EBDEDJCJ`、`01M9T75J9Y0TTV102EE3306SYE`）的 `notes.contentSha256`、`notes.contentByteLength`、`notes.assetRefs` 差异；副本 2 精准报出附件 ID（`01M9T75J9TF7T1JS55SZ078CKG`）的 `attachments.diskReadable`、`attachments.diskSha256` 与 `notes.missingAssetRefs` | **通过** |
| **对照组** | 真实 `v0.2.3`：克隆副本 → 无操作打开退出 × 2 → 追加标记编辑 A 退出 → 重开核对 | 无操作 0；编辑 A 声明 1 篇笔记（4 个业务字段变化） | **0** | 确立正常运行时波动基线：无操作重开仅出现 `local.search_fts` 文件时间戳更新（大小 86016 B 不变）；编辑后仅 `workingDb.volatileMeta.data_version` 递增（`36 → 37`，`last_snapshot_version` 保持 `35`）；外联请求计数 = 0 | **通过** |
| **无操作升级** | 候选版打开 `v0.2.3` 克隆副本 → 不做任何编辑 → 退出 → 候选版重开退出 | 0 | **0** | 全部笔记 ID、重算正文 SHA-256、目录/标签/锁定/冲突/废纸篓/提醒/历史/用户配置/`localStorage`/剪贴板图片/`persist:markvault-web-tools` 分区完全一致；仅工作库未同步笔记仍在工作库且未进入快照；永久删除墓碑未复活；渲染层 `vault-asset://` 全部加载成功；运行时波动与对照组一致（仅 `local.search_fts`）；外联请求计数 = 0 | **通过** |
| **可回退写入（单一持续演化副本）** | 候选版在 A 追加 `[CANDIDATE_ROLLBACK_MARKER_A_2026]` + 新 PNG 附件（`01M9T75W2V5H7BEWTVWZNDKNQP`）→ 退出 → `v0.2.3` 打开核对 A 与新旧附件并在 B 追加 `[RELEASE_V023_ROLLBACK_MARKER_B_2026]` → 退出 → 候选版重开核对 | 声明修改 A/B 两篇笔记、新增 1 个附件及其关联（共 12 个声明字段变化） | **0** | 全程使用同一份演化副本、未中途还原；A/B 新增标记各出现 1 次且无串写；`v0.2.3` 与候选版均可通过 `vault-asset://` 正常加载新旧全部 3 张图片且磁盘字节 SHA-256 一致；其余所有记录与用户设置零意外变化；外联请求计数 = 0 | **通过** |
| **旧库升级（`v0.2.2`）** | `v0.2.2` 只读样本分别克隆两份，分别由 `v0.2.3` 与候选版打开退出并交叉比对 | 0 | **0**（相对基线 0、两版本交叉 0） | `note_versions`（4/4/4）与 `sync_logs`（1/1/1）零缺失零重复；仅工作库未同步笔记、附件、提醒与配置兼容结果在 `v0.2.3` 与候选版之间完全一致 | **通过** |
| **崩溃恢复草稿回放（补充实机场景）** | 在独立克隆副本注入 `.local/recovery-drafts.json` → 候选版启动退出 | 声明目标随手记 `01M9T75JA66GHSS1M4E8EP3QV5` 更新 | **0** | 启动时自动将恢复草稿落盘到目标笔记（`revision = 2`）并清空 `recovery-drafts.json`，其余业务记录与配置零意外变化 | **通过** |
| **异常路径与同步保护** | Vitest 4 个套件：`compat-baseline.test.ts`（11）、`sync-race.test.ts`（4）、`architecture-reliability.test.ts`（7）、`p0-data-safety.test.ts`（12） | — | 0 失败（34/34 通过） | 覆盖旧表缺列（缺 `is_locked` 与提醒新列）、旧 `search_fts.sqlite` 含历史无损迁入 `history.sqlite`、未来 `schema_version` 拒绝打开/替换/合并、磁盘满（`ENOSPC`）、备份失败、原子替换失败（`EPERM`）、FTS 损坏自愈、双端并发与冲突副本稳定性 | **通过** |

## 5. 全套验收命令实跑证据

按执行单顺序在同一候选代码上串行执行，均于本次实跑完成：

| 命令 | 结果 | 关键统计 |
| --- | --- | --- |
| `node --version` | 通过 | `v22.23.5` |
| `git diff --check` | 通过 | 退出码 0，无格式/空白告警 |
| `npm test` | 通过 | `check-css.mjs` 通过；Vitest **101 个测试文件、666 项全部通过**（含新增 11 项 `tests/compat-baseline.test.ts`） |
| `npm run build` | 通过 | `typecheck:node`、`typecheck:web`、原生助手校验、`electron-vite build`、`check-css.mjs --built` 全部通过 |
| `npm run test:desktop:note-save` | 通过 | Rich + Split + CJK IME 0ms 切换 + 完整重开全部通过 |
| `npm run test:desktop:directory` | 通过 | 113 篇笔记目录树、键盘焦点与独立目录菜单通过 |
| `node scripts/test-compat-baseline.cjs` | 通过 | 6 类对照场景 + 崩溃恢复草稿回放 + 4 个兼容性 Vitest 套件（34 项）全部通过 |

## 6. 已有观察、未覆盖项与边界

1. **候选产物同源边界**：当前候选源码与 `v0.2.3` 一致，本轮仅验证检查工具、隔离构建与对照基线可用；第 1 步及后续每轮改动 `src/` 后必须重新执行 `node scripts/test-compat-baseline.cjs` 获取真实差异与回退证据。
2. **已有非阻塞启动日志（单列不豁免）**：在空仓库首次初始化阶段（`seed_v023`），窗口渲染早于 `openVault` 完成时会打印两次 `Error occurred in handler for 'notes:list': 尚未打开笔记仓库`，随后 `openVault` 正常完成且无数据影响；第 0 步不修改 `src/`，仅如实记录。
3. **正常产品行为说明（由对照组验证）**：`.local/recovery-drafts.json` 为待自动回放的崩溃恢复队列，应用正常启动时会将其内容自动应用到目标笔记并清空队列；因此在主样本中保留持久化草稿（`json-workbench-draft.json`、`localStorage` 插件草稿、`随手记`）用于无操作对照，并单独用独立克隆副本验证 `.local/recovery-drafts.json` 启动自动回放。
4. **未覆盖项**：Windows 真机平台（将在第 6 步覆盖）、打包安装态的热更新引导回退（`src/main/bootstrap.ts`，将在第 6 步覆盖）、真实系统全局快捷键/辅助功能权限、真实剪贴板与真实外部网络（第 0 步按隔离要求以合成替身与离线阻断替代）。
