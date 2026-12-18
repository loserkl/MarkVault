# MarkVault iPhone 伴侣（零服务器直连 Git + 可选伴侣服务）

专为 **iPhone** 打造的 MarkVault 移动端 PWA：**免苹果开发者账号（\$0/年）、免 Xcode、永不 7 天过期**，支持 **两种运行模式**：

1. **零服务器直连 Git 模式（默认推荐 · Mac 关机也能随时 5G 用）**：
   - 纯前端静态托管到 **GitHub Pages / Cloudflare Pages / Vercel**（免费自带 HTTPS）。
   - iPhone 浏览器内置 **WASM SQLite (`sql.js`) + IndexedDB 离线库**，直接通过 HTTPS 读写你的 **Gitee / GitHub 笔记仓库**（`data/notes.sqlite` 与 `assets/`），并在手机端运行与桌面端完全一致的 **三方 SQLite 行级合并**（并发修改保留冲突副本，绝不覆盖）。
   - 令牌仅保存在你 iPhone 浏览器本地，不经过任何中转服务器。
2. **可选伴侣服务端模式（适合 NAS / 云服务器 / 局域网）**：
   - 启动 `mobile/dist/server/index.mjs`（Node.js + `better-sqlite3`），支持 24 小时后台定时同步、iOS 16.4+ 原生 PWA Web Push 锁屏推送、Bark 推送、`.ics` 在线日历订阅与 iPhone 快捷指令 Webhook。

---

## 方式 A：零服务器免费托管到外网（Mac 关机、5G 随时用）

### 1. 一键部署到 GitHub Pages（已内置工作流）
仓库已包含 [`.github/workflows/deploy-mobile-pwa.yml`](../.github/workflows/deploy-mobile-pwa.yml)：
1. 将包含 `mobile/` 的代码推送到你的 GitHub 仓库（`main` 分支）。
2. 在 GitHub 仓库进入 **Settings → Pages → Build and deployment → Source**，选择 **GitHub Actions**。
3. 工作流会自动构建并在 1 分钟内发布到 `https://<你的GitHub用户名>.github.io/<仓库名>/`（自带永久 HTTPS）。

> 也可以免费部署到 **Cloudflare Pages**（国内 5G 访问更快）：连接 GitHub 仓库后设置 Root directory 为 `mobile`、Build command 为 `npm run build:web`、Output directory 为 `dist/web`。

### 2. 在 iPhone 上使用
1. 用 **iPhone Safari** 打开你的 HTTPS 地址。
2. 填入你的 **Gitee / GitHub 笔记仓库地址**（如 `https://gitee.com/你的账号/你的笔记库.git`）、分支 `main` 与 **个人访问令牌（PAT）** → 点「连接并同步笔记库」。
3. 点 Safari 底部 **分享 → 添加到主屏幕**，桌面出现独立 **MarkVault** 图标，全屏运行、支持断网离线阅读与编辑，切回前台或按设定的分钟数自动同步！

### 3. 零服务器模式下的锁屏提醒通知
- **方案 1（零配置）**：在手机「设置 → iPhone 提醒通知」点 **「导出到 iPhone 日历」**，一键将待办提醒导入 iOS 原生日历响铃。
- **方案 2（24 小时免费 Bark 推送）**：手机装免费的 **Bark**，用 [`mobile/scripts/cron-reminder-push.mjs`](./scripts/cron-reminder-push.mjs) 配合免费 GitHub Actions 定时任务每 5 分钟扫描到期提醒推送到 iPhone 锁屏。

---

## 方式 B：Mac / 云服务器运行伴侣服务端

```bash
cd mobile
npm install
npm run build
npm start
```

或使用 Docker 一键部署到云服务器 / NAS：
```bash
cd mobile
docker compose up -d
```
