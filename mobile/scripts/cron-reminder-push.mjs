#!/usr/bin/env node
/**
 * 零服务器 24 小时锁屏提醒推送脚本（可跑在免费 GitHub Actions 定时任务 / 任意机器）。
 * 读取你的 Gitee/GitHub 私有仓库 data/notes.sqlite，检查未来窗口内到期的 reminders，
 * 直接通过 Bark (APNs) 推送到 iPhone 锁屏。
 *
 * 所需环境变量：
 *   MARKVAULT_GIT_REMOTE   例如 https://gitee.com/yourname/your-vault.git
 *   MARKVAULT_GIT_BRANCH   默认 main
 *   MARKVAULT_GIT_TOKEN    个人访问令牌 (PAT)
 *   MARKVAULT_BARK_URL     例如 https://api.day.app/你的Key
 *   LOOKBACK_MINUTES       默认 6（与 cron 频率匹配）
 */
import initSqlJs from 'sql.js'

const remoteUrl = (process.env.MARKVAULT_GIT_REMOTE || '').trim()
const branch = (process.env.MARKVAULT_GIT_BRANCH || 'main').trim() || 'main'
const token = (process.env.MARKVAULT_GIT_TOKEN || '').trim()
const barkUrl = (process.env.MARKVAULT_BARK_URL || '').trim().replace(/\/+$/, '')
const lookbackMin = Math.max(1, Number.parseInt(process.env.LOOKBACK_MINUTES || '6', 10) || 6)

if (!remoteUrl || !token || !barkUrl) {
  console.error('缺少环境变量：请设置 MARKVAULT_GIT_REMOTE、MARKVAULT_GIT_TOKEN 与 MARKVAULT_BARK_URL')
  process.exit(1)
}

const m = /^https?:\/\/(gitee\.com|github\.com)\/([^/\s]+)\/([^/\s?#]+?)(?:\.git)?\/?$/i.exec(remoteUrl)
if (!m) {
  console.error('不支持的仓库地址格式：', remoteUrl)
  process.exit(1)
}

const isGitee = m[1].toLowerCase() === 'gitee.com'
const owner = m[2]
const repo = m[3]
const apiBase = isGitee
  ? `https://gitee.com/api/v5/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  : `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`

async function apiGet(endpoint) {
  const sep = endpoint.includes('?') ? '&' : '?'
  const url = isGitee ? `${apiBase}${endpoint}${sep}access_token=${encodeURIComponent(token)}` : `${apiBase}${endpoint}`
  const headers = isGitee ? {} : { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' }
  const res = await fetch(url, { headers })
  if (!res.ok) throw new Error(`Git API ${res.status}: ${await res.text()}`)
  return res.json()
}

const tree = await apiGet(`/git/trees/${encodeURIComponent(branch)}?recursive=1`)
const entry = (tree.tree || []).find((e) => e.path === 'data/notes.sqlite' && e.type === 'blob')
if (!entry) {
  console.log('未找到 data/notes.sqlite，跳过')
  process.exit(0)
}

const blob = await apiGet(`/git/blobs/${encodeURIComponent(entry.sha)}`)
const bytes = Buffer.from(String(blob.content || '').replace(/\s+/g, ''), 'base64')

const SQL = await initSqlJs()
const db = new SQL.Database(new Uint8Array(bytes))

const now = Date.now()
const windowStart = now - lookbackMin * 60_000
const stmt = db.prepare(
  `SELECT id, title, detail, mode, remind_at, snooze_until, interval_minutes, notified_at
   FROM reminders
   WHERE is_deleted = 0 AND is_done = 0 AND is_paused = 0 AND remind_at IS NOT NULL`
)

const dueItems = []
while (stmt.step()) {
  const row = stmt.getAsObject()
  const eff =
    row.snooze_until && Number(row.snooze_until) > Number(row.remind_at)
      ? Number(row.snooze_until)
      : Number(row.remind_at)
  const lastNotified = Number(row.notified_at || 0)
  if (eff >= windowStart && eff <= now + 60_000 && lastNotified < eff) {
    dueItems.push({ ...row, eff })
  }
}
stmt.free()
db.close()

for (const item of dueItems) {
  const res = await fetch(barkUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({
      title: `⏰ ${item.title}`,
      body: item.detail || 'MarkVault 到期提醒',
      group: 'MarkVault',
      sound: 'minuet',
      level: 'timeSensitive'
    })
  })
  console.log(`已推送提醒「${item.title}」 -> HTTP ${res.status}`)
}

if (dueItems.length === 0) {
  console.log('当前时间窗口内无到期提醒')
}
