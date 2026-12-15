import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { collectGitDigest } from '../src/main/ai/gitDigest'
import { gitDigestRange } from '../src/shared/ai/gitDigest'

const now = new Date(2026, 11, 16, 0, 15).getTime()
const noon = new Date(2026, 11, 15, 12).getTime()
const midnight = new Date(2026, 11, 16).getTime()
const dirs: string[] = []

function tmp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-git-digest-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function createRepo(dir: string, email: string) {
  fs.mkdirSync(dir, { recursive: true })
  const git = (args: string[], at = noon) => {
    const date = new Date(at).toISOString()
    return execFileSync('git', ['-c', `core.hooksPath=${os.devNull}`, ...args], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull,
        GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date, GIT_TERMINAL_PROMPT: '0'
      }
    }).trim()
  }
  git(['init', '-q'])
  git(['symbolic-ref', 'HEAD', 'refs/heads/main'])
  git(['config', 'user.name', 'Digest Test'])
  git(['config', 'user.email', email])
  return git
}

describe('Local Git digest', () => {
  it('uses local calendar boundaries including midnight and the start of Monday', () => {
    expect(gitDigestRange('afternoon', now)).toEqual({ startAt: noon, endAt: now })
    expect(gitDigestRange('afternoon', noon).startAt).toBe(noon)
    expect(gitDigestRange('today', now)).toEqual({ startAt: midnight, endAt: now })
    expect(gitDigestRange('yesterday', now)).toEqual({
      startAt: new Date(2026, 11, 15).getTime(), endAt: midnight - 1
    })
    expect(gitDigestRange('week', now).startAt).toBe(new Date(2026, 11, 14).getTime())
    expect(gitDigestRange('week', new Date(2027, 0, 3).getTime()).startAt).toBe(new Date(2026, 11, 28).getTime())
  })

  it('counts exact author emails, stats and local branches, excluding syncs, merges and duplicates', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const root = tmp()
    const dir = path.join(root, 'my project $(echo test)')
    const git = createRepo(dir, 'dev+work@example.invalid')
    git(['commit', '--allow-empty', '-qm', '午前记录'], noon - 1000)
    fs.writeFileSync(path.join(dir, 'private-name.txt'), 'private source code\nline 2\n')
    git(['add', '.'])
    git(['commit', '-qm', '功能一', '-m', 'private commit body'])
    const first = git(['rev-parse', 'HEAD'])
    git(['checkout', '-qb', 'feature'])
    fs.writeFileSync(path.join(dir, 'private-name.txt'), 'line 2\n')
    git(['commit', '-qam', '修复格式'], noon + 1000)
    git(['checkout', '-q', 'main'])
    git(['commit', '--allow-empty', '-qm', '别人的提交', '--author=Test <xdev+work@example.invalid>'], noon + 2000)
    git(['merge', '--no-ff', '-qm', '合并记录', 'feature'], noon + 3000)
    git(['commit', '--allow-empty', '-qm', 'sync(Mac): 2026-12-15 10:00:00'], noon + 4000)
    git(['commit', '--allow-empty', '-qm', '次日工作'], midnight)
    git(['commit', '--allow-empty', '-qm', '未来记录'], now + 1000)
    fs.cpSync(dir, path.join(root, 'copy'), { recursive: true })
    const second = createRepo(path.join(root, 'other'), 'other@example.invalid')
    second(['commit', '--allow-empty', '-qm', '其他仓库'], midnight)
    const status = git(['status', '--porcelain'])
    const digest = await collectGitDigest([dir, root, dir], 'afternoon')
    expect(digest).toMatchObject({
      repositoryCount: 3, activeRepositoryCount: 2, commitCount: 4, mergeCount: 1, syncCount: 1,
      changedFiles: 2, additions: 2, deletions: 1, warnings: []
    })
    expect(digest.markdown).toContain(first.slice(0, 8))
    expect(digest.markdown).toContain('12-15 12:00')
    expect(digest.markdown).toContain('其他仓库')
    expect(digest.markdown).not.toMatch(/private|example\.invalid|午前记录|别人的提交|未来记录|合并记录/)
    expect(git(['status', '--porcelain'])).toBe(status)
    expect((await collectGitDigest([dir], 'yesterday')).commitCount).toBe(3)
    expect((await collectGitDigest([dir], 'today')).commitCount).toBe(1)
    expect((await collectGitDigest([dir], 'week')).markdown).toMatch(/^# Git 提交周报/)
  })

  it('reports skipped roots without exposing paths, secrets or unsafe Markdown', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const root = tmp()
    const git = createRepo(path.join(root, 'repo'), 'me@example.invalid')
    git(['commit', '--allow-empty', '-qm', '![x](https://test.invalid) password=' + 'fixture'.repeat(2)])
    createRepo(path.join(root, 'empty-email'), '')
    const nested = path.join(root, 'a', 'b', 'c', 'd')
    createRepo(nested, 'me@example.invalid')(['commit', '--allow-empty', '-qm', '深层仓库'])
    const digest = await collectGitDigest([root, path.join(root, 'missing')], 'afternoon')
    expect(digest.commitCount).toBe(1)
    expect(digest.warnings).toHaveLength(2)
    expect(digest.markdown).toContain('已脱敏')
    expect(digest.markdown).not.toContain(root)
    expect(digest.markdown).not.toMatch(/fixture|!\[x\]|深层仓库/)
    await expect(collectGitDigest([], 'today')).rejects.toThrow('选择')
  })
})
