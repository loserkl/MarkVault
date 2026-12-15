import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { gitDigestRange, type GitDigest, type GitDigestPeriod } from '../../shared/ai/gitDigest'
import { redactSensitiveForAi } from '../../shared/ai/hosts'

const run = promisify(execFile)
const MAX_REPOS = 32
const MAX_COMMITS = 200
const MAX_DETAILS = 100
const MAX_DEPTH = 3
const SKIP = new Set(['node_modules', 'dist', 'target', 'build', 'vendor', 'Pods', '__pycache__'])

interface Commit {
  hash: string
  at: number
  title: string
  kind: 'work' | 'merge' | 'sync'
  files: number
  added: number
  removed: number
}

function cleanLabel(text: string): string {
  const safe = redactSensitiveForAi(text).text.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim()
  return safe.length > 180 ? safe.slice(0, 179) + '…' : safe
}

function markdownText(text: string): string {
  return text.replace(/[\\\x60*_[\]<>|~]/g, '\\$&')
}

async function discoverRepositories(roots: string[], warnings: string[], deadline: number) {
  const repos = new Set<string>()
  const visited = new Set<string>()
  const queue: { dir: string; depth: number }[] = []
  if (roots.length > MAX_REPOS) warnings.push(`只检查所选的前 ${MAX_REPOS} 个目录。`)
  for (const input of roots.slice(0, MAX_REPOS)) {
    if (typeof input !== 'string' || !path.isAbsolute(input) || /^[\\/]{2}/.test(input)) {
      warnings.push('已跳过无效或非本地目录。')
      continue
    }
    try {
      queue.push({ dir: await fs.realpath(input), depth: 0 })
    } catch {
      warnings.push(`无法访问目录 ${cleanLabel(path.basename(input))}。`)
    }
  }

  let entries = 0
  for (const { dir, depth } of queue) {
    if (visited.has(dir)) continue
    if (repos.size >= MAX_REPOS || visited.size >= 500 || Date.now() >= deadline) {
      warnings.push('达到仓库、目录数量或时间上限，部分目录未扫描。')
      break
    }
    visited.add(dir)
    try {
      const marker = await fs.lstat(path.join(dir, '.git')).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== 'ENOENT') throw err
        return null
      })
      if (marker) {
        if (marker.isDirectory() || marker.isFile()) repos.add(dir)
        else warnings.push(`已跳过非常规 Git 目录 ${cleanLabel(path.basename(dir))}。`)
        continue
      }
      if (depth === MAX_DEPTH) continue
      // Never follow child symlinks, or search above a user-selected directory.
      for await (const child of await fs.opendir(dir)) {
        if (++entries > 12_000 || Date.now() >= deadline) {
          warnings.push('扫描达到上限，部分子目录未检查。')
          return [...repos]
        }
        if (child.isDirectory() && !child.name.startsWith('.') && !SKIP.has(child.name)) {
          queue.push({ dir: path.join(dir, child.name), depth: depth + 1 })
        }
      }
    } catch {
      warnings.push(`无法读取目录 ${cleanLabel(path.basename(dir))}。`)
    }
  }
  return [...repos]
}

async function git(cwd: string, args: string[], deadline: number) {
  const remaining = deadline - Date.now()
  if (remaining <= 0) throw new Error('timeout')
  // Ignore inherited repository overrides and prevent lazy fetching in partial clones.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)))
  const { stdout } = await run('git', [
    '--no-pager', '--no-optional-locks', '--no-replace-objects', '--git-dir=.git', '--work-tree=.',
    '-c', 'core.fsmonitor=false', '-c', 'log.showSignature=false', '-c', 'protocol.allow=never',
    ...args
  ], {
    cwd, windowsHide: true, timeout: Math.min(5000, remaining), maxBuffer: 1024 * 1024,
    env: { ...env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' }
  })
  return stdout
}

async function readRepository(dir: string, startAt: number, endAt: number, deadline: number) {
  const email = (await git(dir, ['config', '--get', 'user.email'], deadline).catch((err) => {
    if (err.code === 1) throw new Error('email')
    throw err
  })).trim()
  if (!email || /[<>\r\n\t]/.test(email)) throw new Error('email')
  // %ct uses commit time, %ae is the original author. No patches, filenames or commit bodies.
  const log = await git(dir, [
    'log', '--exclude=refs/stash', '--exclude=refs/notes/*', '--all',
    `--since=@${Math.floor(startAt / 1000)}`, `--until=@${Math.floor(endAt / 1000)}`,
    '--fixed-strings', '--regexp-ignore-case', `--author=<${email}>`, `--max-count=${MAX_COMMITS + 1}`,
    '--no-textconv', '--no-ext-diff', '--no-color', '--no-decorate', '--no-notes',
    '--format=%x00%H%x09%ct%x09%ae%x09%P%x09%s', '--shortstat', '--'
  ], deadline)
  const records = log.split('\0').slice(1)
  const commits: Commit[] = []
  for (const record of records.slice(0, MAX_COMMITS)) {
    const [header, ...stats] = record.split('\n')
    const [hash, time, author, parents, ...subject] = header.split('\t')
    if (author?.toLowerCase() !== email.toLowerCase()) continue
    const title = subject.join(' ').trim()
    const summary = stats.join(' ')
    const sync = /^sync(?:\([^)]+\))?:\s*(?:merged edits during pull\s+)?\d{4}-\d\d-\d\d\b/i.test(title)
    commits.push({
      hash, at: Number(time) * 1000, title: cleanLabel(title) || '无标题提交',
      kind: parents.includes(' ') ? 'merge' : sync ? 'sync' : 'work',
      files: Number(summary.match(/(\d+) files? changed/)?.[1] ?? 0),
      added: Number(summary.match(/(\d+) insertions?/)?.[1] ?? 0),
      removed: Number(summary.match(/(\d+) deletions?/)?.[1] ?? 0)
    })
  }
  return { commits, truncated: records.length > MAX_COMMITS }
}

function timeLabel(at: number) {
  const date = new Date(at)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export async function collectGitDigest(roots: string[], period: GitDigestPeriod): Promise<GitDigest> {
  if (!Array.isArray(roots) || !roots.length) throw new Error('请先选择本地 Git 仓库或项目目录')
  const { startAt, endAt } = gitDigestRange(period)
  const deadline = Date.now() + 20_000
  const warnings: string[] = []
  const dirs = await discoverRepositories(roots, warnings, deadline)
  if (!dirs.length) warnings.push(`所选目录及其 ${MAX_DEPTH} 层子目录内未发现 Git 仓库。`)
  const digest: GitDigest = {
    period, startAt, endAt, repositoryCount: dirs.length, activeRepositoryCount: 0,
    commitCount: 0, syncCount: 0, mergeCount: 0, changedFiles: 0, additions: 0, deletions: 0,
    markdown: '', warnings
  }
  const seen = new Set<string>()
  const names = new Map<string, number>()
  const details: string[] = []
  let shown = 0
  // Keep memory and Git process count bounded. Process results in selection order for stable de-duplication.
  for (let i = 0; i < dirs.length; i += 4) {
    const batch = dirs.slice(i, i + 4)
    const results = await Promise.allSettled(batch.map((dir) => readRepository(dir, startAt, endAt, deadline)))
    for (const [index, result] of results.entries()) {
      const base = cleanLabel(path.basename(batch[index]))
      const n = (names.get(base) ?? 0) + 1
      names.set(base, n)
      const name = n > 1 ? `${base}（${n}）` : base
      if (result.status === 'rejected') {
        const err = result.reason
        const reason = err.code === 'ENOENT' ? '未找到 Git'
          : err.message === 'email' ? '未配置有效的 user.email'
          : err.killed || err.message === 'timeout' ? '读取超时'
          : '无法读取本地提交记录或输出超限'
        warnings.push(`${name} 已跳过，${reason}。`)
        continue
      }
      if (result.value.truncated) warnings.push(`${name} 仅统计了最近 ${MAX_COMMITS} 条本人提交。`)
      const work: Commit[] = []
      for (const commit of result.value.commits) {
        if (seen.has(commit.hash)) continue
        seen.add(commit.hash)
        if (commit.kind === 'sync') digest.syncCount++
        else if (commit.kind === 'merge') digest.mergeCount++
        else {
          digest.commitCount++
          digest.changedFiles += commit.files
          digest.additions += commit.added
          digest.deletions += commit.removed
          work.push(commit)
        }
      }
      if (!work.length) continue
      digest.activeRepositoryCount++
      if (shown >= MAX_DETAILS) continue
      details.push(`## ${markdownText(name)}（${work.length} 次）`, '')
      for (const commit of work.sort((a, b) => a.at - b.at)) {
        if (shown >= MAX_DETAILS) break
        details.push(`- ${timeLabel(commit.at).slice(5)} \`${commit.hash.slice(0, 8)}\` ${markdownText(commit.title)}（${commit.files} 个文件，+${commit.added} / -${commit.removed}）`)
        shown++
      }
      details.push('')
    }
  }
  if (digest.commitCount > shown) warnings.push(`明细仅展示 ${shown} 条，汇总包含所有已统计提交。`)
  digest.markdown = [
    period === 'week' ? '# Git 提交周报' : '# Git 提交日报', '',
    `${timeLabel(startAt)} 至 ${timeLabel(endAt)}（本机时间）`, '',
    `共发现 ${dirs.length} 个仓库，${digest.activeRepositoryCount} 个仓库有开发提交，合计 **${digest.commitCount} 次**。`,
    `文件变更共 ${digest.changedFiles} 次，新增 ${digest.additions} 行，删除 ${digest.deletions} 行。`,
    `另有自动同步 ${digest.syncCount} 次、合并 ${digest.mergeCount} 次，均不计入开发统计。`, '',
    ...details,
    ...(warnings.length ? ['## 统计提示', '', ...warnings.map((w) => `- ${markdownText(w)}`), ''] : []),
    '> 按各仓库当前 Git 邮箱匹配作者，以提交时间为准。本地可见记录按完整提交哈希去重，文件数按每次提交累计。'
  ].join('\n')
  return digest
}
