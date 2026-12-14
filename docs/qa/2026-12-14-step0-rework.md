# MarkVault 第 0 步复审返工验收记录（2026-12-14）

> 对应原执行单与复审返工单（审查基线 `v0.2.3 / da0f9eb` → `ad8b0c1`，上一发布标签 `v0.2.2 / 7e22857`）。既有正常路径记录 [2026-12-14-step0-compat-baseline.md](./2026-12-14-step0-compat-baseline.md) 原样保留，本文补充 A/B/C 三组返工改动、修复前后反例对比、Electron 故障注入验收与完整顺序复验证据。

## 1. 环境与基线信息

| 项 | 实测值 |
| --- | --- |
| 平台与架构 | `darwin arm64`（macOS / Kernel `24.5.0`） |
| Node / Electron | `v22.23.5` / `Electron 45.6.1` |
| 发布基线 | `v0.2.3`（`da0f9eb`） |
| 旧版基线 | `v0.2.2`（`7e22857`） |
| 原第 0 步提交 | `ad8b0c1` |
| 本轮候选提交基线 | `HEAD = 82b4384`（含后续 `e5453a4`、`22ac3ba`、`82b4384` 应用提交）+ 本轮第 0 步返工改动 |
| 本轮改动范围 | 仅修改/新增 `scripts/compat-audit-lib.cjs`、`scripts/test-compat-baseline.cjs`、`scripts/test-compat-faults.cjs`、`tests/compat-baseline.test.ts`、`docs/qa/2026-12-14-step0-rework.md`；未改 `src/`、依赖、数据库结构、迁移、应用配置、打包逻辑或真实用户资料 |
| 全量 `out/` 清单比对 | `v0.2.3`：`307` 文件（清单 `8af92b7b22a8…`，main `13` / preload `1` / renderer `293`）；`v0.2.2`：`304` 文件（`8ff9daa85d1c…`）；候选版：`308` 文件（清单 `d0681893f226…`，main `13` / preload `1` / renderer `294`）；`candidateEqualsRelease = false` |

---

## 2. 分组返工改动汇总

### Group A（A1 严格回退正文/元数据校验 + A2 统一阶段输出与网络隔离校验）
- **A1**：移除并禁用 `compareCompatSnapshots` 中的整行/整表放行白名单（传入旧参数直接抛错）；改为按笔记 ID 精确声明 `expectedNoteUpdates`（`contentSha256`、`contentByteLength`、`revision`、`wordCount`、`assetRefs`、`assetRefCounts`）、`expectedAddedAttachments`（字节 SHA-256、大小、MIME、原名）、`expectedAddedNoteAttachments` 与 `expectedAddedNoteVersions`（限定目标 ID、条数上限、内容摘要）。
- **A1 独立预期与全阶段核对**：从只读母本直接读取原始正文与预设 PNG 字节独立计算预期值（禁止用写后读回值反推预期）；在 `rollback_after_step_a`、`rollback_after_step_b`、`rollback_after_step_c` 及 `rollback_reopen_stability` 四个检查点逐段核对同一演进副本，并在旧版写 B 前校验 A 全文摘要；对照组编辑与崩溃草稿恢复同步收紧。
- **A2**：在 `scripts/compat-audit-lib.cjs` 实现统一父进程校验函数 `validatePhaseResult`，覆盖所有 Electron 阶段（生成、对照组、两次无操作、回退三步、旧库两条路径、草稿恢复与非强制快照探针）。校验输出非空、应检图片路径集合与逐张解码尺寸（`w > 0 && h > 0`）、剪贴板图片读回及磁盘字节 SHA-256、`persist:markvault-web-tools` 分区 Cookie 写入并读回核验、以及强制 `networkAudit`（缺省即失败，不再按 0 放行）。
- **A2 渲染与多会话网络拦截**：除主进程 `net.fetch` 外，在 `session.defaultSession`、`session.fromPartition('persist:markvault-web-tools')` 与 `app.on('session-created')` 上安装链式 `webRequest.onBeforeRequest` 拦截与计数（`sessionExternalBlocks`），并在失败时输出结构化 `FAILED` 报告、返回非零退出码、绝不打印 `PASSED`。

### Group B（12 项独立存储比对异常 B1–B12 + 同步待快照校验 + 备份轮换与历史细化）
- **同步待快照状态（B6 / B7）**：`captureCompatSnapshot` 完整采集 `data/notes.sqlite` 全业务表（`notes`、`folders`、`tags`、`note_tags`、`attachments`、`note_attachments`、`reminders`、`app_meta`）及 `quick_check`；采集 `workingDb.syncState`（`dataVersion`、`lastSnapshotVersion`、`hasUnsnapshottedChanges`、`workingDiffersFromSnapshot`），强制检验不变量「工作库与快照存在业务差异时 `hasUnsnapshottedChanges` 必须为真」。另在 `test-compat-baseline.cjs` 对回退副本克隆一份独立一次性副本执行真实非强制同步快照探针（`probe_nonforced_snapshot`），验证仅工作库笔记与 A/B 改动实际进入 `data/notes.sqlite`，同时原回退副本保持 0 差异。
- **备份校验与合法 12 份轮换（B4 / B5）**：为每份 `.local/backups/*.sqlite` 计算整文件 SHA-256、业务内容规范摘要与 `mtimeMs`（并在 `copyTreeWritable` 保留时间戳）；禁止现有备份消失或内容被替换，仅当显式声明 `allowNewBackups` 且配置 `backupRotationKeepCount` 且总份数超限时，允许按最旧顺序淘汰溢出份数；删除较新备份仍失败。
- **历史记录按 ID 全字段校验（B8 / B9）**：按行 ID 核对 `note_versions`（`noteId`、`title`、`contentSha256`、`wordCount`、`reason`、`createdAt`）与 `sync_logs`（`status`、`commitHash`、`changedNotes`、`conflictCount`、`messageSha256`、`syncedAt`），并保留重复行检查。
- **用户目录细化（B10 / B11 / B12）**：逐字段比对 `screenshot-config.json`；独立读取并按 ID 比对无仓库 `userData/ai-conversations.json` 与仓库内 `.local/ai-conversations.json`；对合成模拟密文计算 `cipherDigest`、`mockReadable` 与 `decryptedDigest`（不接触系统钥匙串、不输出明文或密文）。

### Group C（真实 API 调试键 + 样本补全 + 全 `out/` 清单哈希 + 独占防覆盖脱敏报告）
- **C1**：将 `TRACKED_LS_KEYS` 与 `seed_v023` 从错误的 `mv:api-workbench:envs:v1` / `variables` 改为应用真实键 `mv:api:envs:v1`（每项含 `rows: [{ id, key, value, enabled }]`）、`mv:api:bookmarks:v1` 和 `mv:api:history:v1`。新增 `validateApiWorkbenchLocalStorage` 并在 `v0.2.3` 与候选版真实打开独立 `builtin.api-client` 窗口验证应用读回（环境名 `SyntheticCompatEnv`、实时预览 `实际请求：http://127.0.0.1:1/get`、历史 `合成历史请求`、收藏 `合成收藏请求`），全程 0 网络请求；单独移除真实键触发失败。
- **C2**：在 `seed_v023` 真实调用 `updateScreenshotConfig`、`captureClipboardImage`（验证会话内截图历史解码，以及重启后按既有会话生命周期归零）、`closeVault -> saveAiConversation -> openVault` 写入并核验无仓库/仓库内 AI 会话隔离、以及 `safeStorage` 模拟凭据读回摘要核验。
- **C3**：实现 `computeBuildManifest(outDir)` 递归遍历整个 `out/` 目录（规范化 POSIX 相对路径并排序），覆盖 main、分块、worker、preload 与全部 renderer 文件；将 `candidateEqualsRelease` 改为比较完整 `manifestSha256`，单测证明仅改 renderer 文件即判定为 `false`。
- **C4**：实现 `assertExclusiveCompatReportTarget`、`writeExclusiveCompatReport`（限定专用 `--report-dir`、`flag: 'wx'` 独占新建，拒绝已有文件与越界/穿越路径）及 `sanitizePublicReport`（去除原始绝对路径、正文、配置值及密文，公开报告仅保留版本、阶段、合成 ID、字段名、计数和摘要）。

---

## 3. 存储比对器 12 项独立反例（B1–B12）修复前后结果

可重复执行命令：
```sh
node scripts/run-tests.mjs tests/compat-baseline.test.ts
```

| 编号 | 单独注入的异常 | 修复前（`ad8b0c1`） | 修复后 | 识别到的对象与字段 |
| --- | --- | --- | --- | --- |
| B01 | A 正常追加时截断旧原文，保留新图与标记并由 DB 重算哈希 | 漏检（`ok=true`） | **拦截（`ok=false`）** | `notes.contentSha256`（目标笔记 A ID） |
| B02 | 正常追加后仅删除新图对应的 `note_attachments` 行 | 漏检（`ok=true`） | **拦截（`ok=false`）** | `noteAttachments.__presence`（`noteA::attNew`） |
| B03 | 正常追加后将 A 的 `is_pinned` 改为 0 | 漏检（`ok=true`） | **拦截（`ok=false`）** | `notes.isPinned`（目标笔记 A ID） |
| B04 | 将唯一的旧本地备份移出 `.local/backups/` | 漏检（`ok=true`） | **拦截（`ok=false`）** | `local.backups.__presence`（原备份文件名） |
| B05 | 同名替换为通过 `quick_check` 但缺少提醒的备份 | 漏检（`ok=true`） | **拦截（`ok=false`）** | `local.backups.contentDigest`（原备份文件名） |
| B06 | 仅清空 `data/notes.sqlite` 中的合成提醒（工作库正常） | 漏检（`ok=true`） | **拦截（`ok=false`）** | `snapshotDb.reminders.__presence`（具体提醒 ID） |
| B07 | 工作库仍有未同步笔记，将 `last_snapshot_version` 改为等于 `data_version` | 漏检（`ok=true`） | **拦截（`ok=false`）** | `workingDb.syncState`（`lastSnapshotVersion` / 不变量） |
| B08 | 仅篡改已有 `note_versions.title` | 漏检（`ok=true`） | **拦截（`ok=false`）** | `history.noteVersions.title`（指定版本 ID） |
| B09 | 仅篡改已有 `sync_logs.conflict_count` | 漏检（`ok=true`） | **拦截（`ok=false`）** | `history.syncLogs.conflictCount`（指定日志 ID） |
| B10 | 翻转 `screenshot-config.json` 的 `hideMainWindow` | 漏检（`ok=true`） | **拦截（`ok=false`）** | `userData.screenshotConfig.hideMainWindow` |
| B11 | 清空无仓库 `userData/ai-conversations.json` 中的合成会话 | 漏检（`ok=true`） | **拦截（`ok=false`）** | `userData.vaultlessAiConversations.__presence` |
| B12 | 将合成 AI 配置非空模拟密文 A 替换为不同非空模拟密文 B | 漏检（`ok=true`） | **拦截（`ok=false`）** | `userData.config.aiProfiles`（密文与解密摘要变化） |
| 补充 | 合法新增备份与超 12 份最旧轮换 vs 非法删除较新备份 | 未覆盖 | **合法通过 / 非法拦截** | `local.backups.__presence`（拒绝删较新备份） |

---

## 4. Electron 故障注入反例验收（全部仅作用于本轮隔离合成副本）

默认正常流程 `node scripts/test-compat-baseline.cjs` 不含任何故障注入；反例仅通过显式参数或独立反例脚本触发。

可重复执行全部 7 项 Electron 故障注入命令：
```sh
node scripts/test-compat-faults.cjs
```
单独运行某一项示例：
```sh
node scripts/test-compat-baseline.cjs --skip-vitest --inject-fault=a1-truncate-and-unpin
node scripts/test-compat-baseline.cjs --skip-vitest --inject-fault=a2-noop1-bad-asset
node scripts/test-compat-baseline.cjs --skip-vitest --inject-fault=a2-noop2-bad-clipboard
node scripts/test-compat-baseline.cjs --skip-vitest --inject-fault=a2-legacy-bad-asset
node scripts/test-compat-baseline.cjs --skip-vitest --inject-fault=a2-missing-phase-output
node scripts/test-compat-baseline.cjs --skip-vitest --inject-fault=a2-simulated-network-event
node scripts/test-compat-baseline.cjs --skip-vitest --inject-fault=c1-remove-api-envs
```

| 故障名 | 对应缺陷 | 修复前（`ad8b0c1`） | 失败阶段（`phase`） | 版本（`build`） | 匿名 ID | 失败字段（`field`） | 退出码 | 是否禁止 `PASSED` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `a1-truncate-and-unpin` | A1 回退截断原文并取消置顶 | 退出码 `0`（误判通过） | `rollback_after_step_a` | `candidate` | `01M9TCM50BKHQYY4NX84CCP2FF` | `notes.contentSha256` | `1` | 是 |
| `a2-noop1-bad-asset` | A2 仅第一次无操作图片路径异常/失败 | 退出码 `0`（误判通过） | `exp_noop_1` | `candidate` | `exp_noop_1` | `assetPaths` | `1` | 是 |
| `a2-noop2-bad-clipboard` | A2 仅第二次无操作剪贴板图片读回失败 | 退出码 `0`（误判通过） | `exp_noop_2` | `candidate` | `1797255753805-3lifes` | `clipboardImageReadback` | `1` | 是 |
| `a2-legacy-bad-asset` | A2 旧库升级路径图片失败 | 退出码 `0`（误判通过） | `legacy_via_candidate` | `candidate` | `legacy_via_candidate` | `assetPaths` | `1` | 是 |
| `a2-missing-phase-output` | A2 阶段输出缺失 | 未拦截 | `exp_noop_1` | `candidate` | `exp_noop_1` | `phaseOutput` | `1` | 是 |
| `a2-simulated-network-event` | A2 渲染会话模拟外联事件（无真实外发） | 未拦截 | `exp_noop_1` | `candidate` | `exp_noop_1` | `networkExternal` | `1` | 是 |
| `c1-remove-api-envs` | C1 单独移除真实键 `mv:api:envs:v1` | 未检查真实键 | `exp_noop_1` | `candidate` | `mv:api:envs:v1` | `apiWorkbenchStorage` | `1` | 是 |

---

## 5. 正常路径升级、回退与对照结果（`node scripts/test-compat-baseline.cjs`）

| 场景 | 实测结果 | 关键核验点 |
| --- | --- | --- |
| 自检（同名互换正文 + 缺失附件） | **通过** | 总数相同仍精准定位双 ID（`notes.contentSha256`、`contentByteLength`、`assetRefs`、`assetRefCounts`）与缺失附件 ID（`attachments.diskReadable`、`diskSha256`） |
| 对照组（`v0.2.3` 两次无操作 + 编辑重开） | **通过** | 无操作意外差异 `0`；编辑预期差异 `4`、意外差异 `0`（仅允许 `workingDb.volatileMeta` 与 `local.search_fts` 运行变化）；`ApiClientTool` 读回正常、截图会话生命周期正常、模拟凭据读回正常、外联 `0` |
| 无操作升级（候选版开 `v0.2.3` 样本两次） | **通过** | 意外差异 `0`；仅工作库笔记保留；永久删除墓碑未复活；两次图片与剪贴板图片读回均正常；分区 Cookie 完整；真实 `mv:api:envs/bookmarks/history:v1` 与 `ApiClientTool` 应用读回均通过；截图配置保留且重启会话历史为 `0`；仓库内与无仓库 AI 会话均完整保留；模拟密文可读且摘要一致；外联 `0` |
| 可回退写入（候选写 A+新图 → `v0.2.3` 核对 A 写 B → 候选重开） | **通过** | 4 个检查点（`after_step_a` / `after_step_b` / `after_step_c` / `reopen_stability`）全部通过；预期差异 `13`、意外差异 `0`；A 完整正文 `217B / rev=2`、B `150B / rev=2` 无写串；新旧图双版本均可解码；一次性克隆副本非强制同步快照探针通过（仅工作库笔记及 A/B 改动进入 `data/notes.sqlite`、`hasUnsnapshottedChanges` 归为 `false`、原回退副本 0 变化）；外联 `0` |
| 旧库 `v0.2.2` 升级对照（`v0.2.3` vs 候选版） | **通过** | 双版本意外差异均为 `0`，交叉分歧 `0`；`note_versions=4`、`sync_logs=1` 无缺失无重复 |
| 崩溃恢复草稿（`.local/recovery-drafts.json`） | **通过** | 候选版启动自动恢复全文（`rev=2`）、清空草稿队列，意外差异 `0` |
| 集成 Vitest 套件（4 个文件） | **通过** | `compat-baseline.test.ts`（29）+ `p0-data-safety.test.ts`（12）+ `architecture-reliability.test.ts`（7）+ `sync-race.test.ts`（4）= **52/52 通过** |

---

## 6. 顺序验收命令实跑记录

全部在同一候选代码（`HEAD = 82b4384` + 本轮第 0 步返工修改）上按顺序串行执行：

| 顺序 | 命令 | 结果 |
| --- | --- | --- |
| 1 | `node --version` | `v22.23.5` |
| 2 | `git diff --check` | 通过（退出码 `0`） |
| 3 | `node scripts/run-tests.mjs tests/compat-baseline.test.ts` | **1 文件 / 29 项通过**（含 B01–B12、备份轮换、C1/C3/C4 及 CLI 防覆盖检验） |
| 4 | `npm test` | **103 文件 / 698 项通过**（含 CSS 语义色校验） |
| 5 | `npm run build` | 通过（typecheck + hotkey/ocr helper + electron-vite build + `--built` CSS 校验） |
| 6 | `npm run test:desktop:note-save` | 通过（Rich + Split + CJK IME 立即切笔记 + 重开） |
| 7 | `npm run test:desktop:directory` | 通过（113 篇笔记、键盘焦点、独立目录菜单） |
| 8 | `node scripts/test-compat-baseline.cjs` | 通过（全场景 + 4 个集成 Vitest 套件 52/52，0 意外差异，0 外部网络请求） |
| 9 | `node scripts/test-compat-faults.cjs` | 通过（7/7 Electron 故障注入全部返回退出码 `1` 且无 `PASSED`） |

---

## 7. 未覆盖项与边界说明

- **未实测平台与打包产物**：本轮仅在 `macOS arm64` 开发运行环境实测，未覆盖 Windows 平台、已签名正式安装包、以及 `bootstrap.ts` 热更新真实加载与失败回退（均按原执行单归入第 6 步）。
- **未执行 `test:desktop:shortcuts`**：本轮未修改快捷键、焦点或窗口策略，保持不触碰系统快捷键。
- **工作区既有未跟踪文件**：`.idea/` 与 `docs/design/` 为工作区原有内容，已原样保留未改动。
- **下一步结论**：A/B/C 三组返工问题均已由修复前后证据与可重跑自动化检验闭环，正常路径 0 意外差异，所有预期故障均被精准拦截。本轮止步于第 0 步返工交付，未启动第 1 步。
