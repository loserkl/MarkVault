import { ledgerPalette as colors } from '@shared/smartLedgerPalette'
import { money } from '@shared/smartLedgerParser'
import { budgetRanking, totals } from '@shared/smartLedgerStats'
import type { LedgerMeta, Transaction } from '@shared/smartLedgerTypes'

export function LedgerCharts({ rows, meta, daily, months, custom }: {
  rows: Transaction[]
  meta: LedgerMeta
  daily: boolean
  months: number
  custom: boolean
}) {
  const t = totals(rows)
  const ranking = budgetRanking(t.groups, meta.budgets, months)
  let offset = 0
  const buckets = new Map<string, Transaction[]>()
  for (const row of rows) {
    const key = row.date.slice(0, daily ? 10 : 7)
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key)!.push(row)
  }
  const bars = [...buckets.keys()].sort().map((key) => ({ key, ...totals(buckets.get(key)!) }))
  const max = Math.max(1, ...bars.flatMap((t) => [t.expense, t.income]))
  return (
    <section className="rounded-xl border border-separator bg-elevated p-4 space-y-4">
      <div className="grid min-[760px]:grid-cols-[180px_1fr] gap-6 items-center">
        <svg viewBox="0 0 180 180" className="w-full max-w-[180px] justify-self-center" aria-label="支出分类占比">
          {t.groups.map(([key, value], i) => {
            const fraction = (value / t.expense) * 100
            const start = offset
            offset += fraction
            return (
              <circle
                key={key}
                cx={90}
                cy={90}
                r={68}
                fill="none"
                pathLength={100}
                stroke={colors[i % colors.length]}
                strokeWidth="24"
                transform="rotate(-90 90 90)"
                strokeDasharray={fraction + ' ' + (100 - fraction)}
                strokeDashoffset={-start}
              >
                <title>{key + ' ' + money(value)}</title>
              </circle>
            )
          })}
          <text x={90} y={84} textAnchor="middle" className="fill-current text-caption">
            总支出
          </text>
          <text x={90} y={104} textAnchor="middle" className="fill-current text-body font-semibold">
            {money(t.expense)}
          </text>
        </svg>
        <div className="min-w-0 space-y-2 tabular-nums">
          <div className="text-caption text-secondary">
            分类预算达成排行 · {custom ? '不足整月按当月天数折算' : daily ? '月度预算' : '全年按 12 个月计算'}
          </div>
          {ranking.map(({ key, value, colorIndex, budget, ratio }) => (
            <div key={key} className="grid grid-cols-[1fr_auto_60px_120px] gap-3 items-center">
              <span className="truncate" title={key} style={{ color: colors[colorIndex % colors.length] }}>● {key}</span>
              <span>¥{money(value)}</span>
              <span className="text-right">{((value * 100) / t.expense).toFixed(1)}%</span>
              <span
                title={budget ? '期间预算 ¥' + money(budget) : undefined}
                className={'text-right ' + (ratio === null || ratio < 0.8 ? 'text-secondary' : ratio > 1 ? 'text-danger' : 'text-warning')}
              >
                {ratio === null ? '未设分类预算' : '预算 ' + Math.round(100 * ratio) + '%'}
              </span>
            </div>
          ))}
        </div>
      </div>
      <div>
        {daily ? '每日' : '每月'}收支　<span style={{ color: colors[0] }}>● 支出</span>　
        <span style={{ color: colors[1] }}>● 收入</span>
      </div>
      <div className="overflow-x-auto">
        <svg width="100%" height="148" style={{ minWidth: bars.length * 56 }}>
          {bars.map((b, i) => (
            <svg
              key={b.key}
              x={(i * 100) / bars.length + '%'}
              width={100 / bars.length + '%'}
              height="148"
              viewBox="0 0 54 148"
            >
              {[b.expense, b.income].map((n, j) => (
                <rect
                  key={j}
                  x={12 + j * 16}
                  y={124 - (n / max) * 115}
                  width="14"
                  height={(n / max) * 115}
                  rx="3"
                  fill={colors[j]}
                >
                  <title>{b.key + ' ¥' + money(n)}</title>
                </rect>
              ))}
              <text x="27" y="142" textAnchor="middle" className="fill-current text-caption">
                {daily ? b.key.slice(5) : b.key}
              </text>
            </svg>
          ))}
        </svg>
      </div>
    </section>
  )
}
