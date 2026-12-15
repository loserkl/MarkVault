export type GitDigestPeriod = 'today' | 'afternoon' | 'yesterday' | 'week'

export interface GitDigest {
  period: GitDigestPeriod
  startAt: number
  endAt: number
  repositoryCount: number
  activeRepositoryCount: number
  /** Unique development commits, excluding merge and automatic sync commits. */
  commitCount: number
  mergeCount: number
  syncCount: number
  /** File changes summed per commit, not distinct paths. */
  changedFiles: number
  additions: number
  deletions: number
  warnings: string[]
  markdown: string
}

/** Local calendar boundaries, including the previous noon for sessions crossing midnight. */
export function gitDigestRange(period: GitDigestPeriod, now = Date.now()) {
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  let endAt = now
  switch (period) {
    case 'today':
      break
    case 'afternoon':
      start.setHours(12)
      if (start.getTime() > now) start.setDate(start.getDate() - 1)
      break
    case 'yesterday':
      endAt = start.getTime() - 1
      start.setDate(start.getDate() - 1)
      break
    case 'week':
      start.setDate(start.getDate() - ((start.getDay() + 6) % 7))
      break
    default:
      throw new Error('无效的 Git 统计时间范围')
  }
  return { startAt: start.getTime(), endAt }
}
