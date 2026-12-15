import { dayNumber } from './lifeProgress'
import { money, parseTransaction, cents } from './smartLedgerParser'
import { directions, type LedgerMeta, type Transaction } from './smartLedgerTypes'

const exportColumns = ['交易时间', '收/支', '金额', '账户', '分类', '商户', '标签', '单号']

export function ledgerCsv(rows: Transaction[]) {
  const quote = (s: string) => '"' + s.replace(/^[=+@-]/, "'$&").replace(/"/g, '""') + '"'
  return (
    '\ufeff' +
    [
      exportColumns,
      ...rows.map((r) => [
        r.date,
        r.direction,
        money(r.amountCents),
        r.account,
        r.category,
        r.memo,
        r.tags.join(' '),
        r.fingerprint || r.id
      ])
    ]
      .map((row) => row.map(quote).join(','))
      .join('\r\n')
  )
}
export function importLedger(rows: string[][], meta: LedgerMeta, existing: Transaction[] = []) {
  const i = rows.findIndex((row) => row.some((c) => /时间|日期/.test(c)) && row.some((c) => /金额/.test(c)))
  if (i < 0) throw new Error('未找到时间和金额列')
  const headers = rows[i].map((s) => s.trim())
  // MarkVault's 单号 is already a stable identity (bank fingerprint or manual entry ID).
  const ownExport = headers.length === exportColumns.length && exportColumns.every((name, j) => headers[j] === name)
  const col = (r: RegExp) => headers.findIndex((c) => r.test(c))
  const map = {
    time: col(/交易时间|创建时间|日期|付款时间/),
    amount: col(/金额/),
    merchant: col(/交易对方|商户|商品名称|备注/),
    order: col(/^交易(订单)?号|^单号|交易单号/),
    direction: col(/收.?支|类型$/),
    account: col(/支付方式|收.?付款方式|账户/),
    category: col(/^分类$/),
    tags: col(/标签/)
  }
  const seen = new Set<string>()
  for (const entry of existing) {
    if (entry.fingerprint) seen.add(entry.fingerprint)
    if (ownExport) seen.add(entry.id)
  }
  const entries: Transaction[] = []
  let skipped = 0
  for (const row of rows.slice(i + 1)) {
    try {
      const value = (k: keyof typeof map) => (row[map[k]] || '').trim()
      const time = value('time')
      const date = time.slice(0, 10).replaceAll('/', '-')
      dayNumber(date)
      const dir = row[col(/^收.?支/)]?.trim() || value('direction')
      if (/不计|中性|退款关闭/.test(dir)) throw new Error()
      const amount = cents(value('amount').replace(/[,¥￥+-]/g, ''))
      const memo = value('merchant') || '账单'
      const order = value('order')
      const combined = [time, amount, order || memo].join('|')
      const fingerprint = ownExport && order ? order : combined
      // Older versions wrapped the exported identity in another date/amount prefix.
      if (seen.has(fingerprint) || seen.has(combined)) throw new Error()
      const tx = parseTransaction((dir === '收入' ? '+' : '') + money(amount) + ' ' + memo, meta, date)
      seen.add(fingerprint)
      entries.push({
        ...tx,
        date,
        amountCents: amount,
        direction: directions.find((d) => d === dir) || tx.direction,
        memo,
        fingerprint,
        category: value('category') || tx.category,
        account: value('account') || tx.account,
        tags: value('tags').split(/\s+/).filter(Boolean)
      })
    } catch {
      skipped++
    }
  }
  return {
    entries,
    skipped,
    columns: Object.values(map)
      .filter((i) => i >= 0)
      .map((i) => headers[i])
  }
}
