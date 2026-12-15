import { money } from './smartLedgerParser'
import type { LedgerMeta, Transaction } from './smartLedgerTypes'
export function totals(entries: Transaction[]) {
  let expense = 0,
    income = 0
  const groups = new Map<string, number>()
  for (const row of entries) {
    if (row.direction === '收入') income += row.amountCents
    if (row.direction !== '支出') continue
    expense += row.amountCents
    groups.set(row.category, (groups.get(row.category) || 0) + row.amountCents)
  }
  if (!Number.isSafeInteger(expense) || !Number.isSafeInteger(income)) throw new Error('金额合计超出精度范围')
  return { expense, income, balance: income - expense, groups: [...groups].sort((a, b) => b[1] - a[1]) }
}

// Count full calendar months even when they contain no transactions. For a partial
// month include both endpoints and use the actual number of days in that month.
export function budgetMonths(start: string, end: string) {
  if (!start || !end || end < start) return 0
  const [y1, m1, d1] = start.split('-').map(Number)
  const [y2, m2, d2] = end.split('-').map(Number)
  const distance = (y2 - y1) * 12 + m2 - m1
  const firstDays = new Date(Date.UTC(y1, m1, 0)).getUTCDate()
  if (!distance) return (d2 - d1 + 1) / firstDays
  const lastDays = new Date(Date.UTC(y2, m2, 0)).getUTCDate()
  return distance - 1 + (firstDays - d1 + 1) / firstDays + d2 / lastDays
}

export function budgetRanking(groups: [string, number][], budgets: LedgerMeta['budgets'], months: number) {
  return groups
    .map(([key, value], colorIndex) => {
      const budget = budgets[key] > 0 && months > 0 ? Math.max(1, Math.round(budgets[key] * months)) : 0
      return { key, value, colorIndex, budget, ratio: budget ? value / budget : null }
    })
    .sort((a, b) => (b.ratio ?? -1) - (a.ratio ?? -1))
}

export function monthlyReport(entries: Transaction[], month: string) {
  const rows = entries.filter((e) => e.date.startsWith(month))
  const t = totals(rows)
  const lines = [
    '## ' + month.replace('-', '年') + '月财务复盘',
    '',
    '| 收入 | 支出 | 结余 |',
    '| ---: | ---: | ---: |',
    '| ' + [t.income, t.expense, t.balance].map(money).join(' | ') + ' |',
    '',
    '### 支出分类 Top 5',
    ...t.groups.slice(0, 5).map(([c, n]) => '- ' + c + ' · ¥' + money(n)),
    '',
    '### 大额支出'
  ]
  return lines
    .concat(
      rows
        .filter((r) => r.direction === '支出')
        .sort((a, b) => b.amountCents - a.amountCents)
        .slice(0, 5)
        .map((r) => '- ' + r.date + ' ' + r.memo.replace(/[\r\n]+/g, ' ') + ' · ¥' + money(r.amountCents))
    )
    .join('\n')
}
