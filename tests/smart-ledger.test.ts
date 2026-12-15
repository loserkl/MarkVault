import { expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SmartLedgerService } from '../src/main/plugins/smartLedgerService'
import { parseTransaction } from '../src/shared/smartLedgerParser'
import { budgetMonths, budgetRanking, monthlyReport, totals } from '../src/shared/smartLedgerStats'
import { initLedger, ledgerRemoval } from '../src/shared/smartLedgerTypes'
import { importLedger, ledgerCsv } from '../src/shared/smartLedgerCsv'
import { parseDelimited } from '../src/renderer/src/utils/workbenchData'

it.each([
  ['35', 3500],
  ['35.8', 3580],
  ['¥88.5', 8850],
  ['工资 +15000', 1500000],
  ['奖金 2k', 200000],
  ['收入1.5w', 1500000],
  ['转账 2000', 200000],
  ['退款 0.01', 1],
  ['现金买书 20', 2000],
  ['还信用卡 300', 30000],
  ['3月5日餐饮 12', 1200],
  ['前天买菜15', 1500],
  ['上周五外卖 18', 1800],
  ['报销到账80', 8000],
  ['分红 150', 15000],
  ['转给朋友 80', 8000],
  ['微信 1.2万', 1200000],
  ['2026-12-01 2.5千', 250000],
  ['今天礼物 88', 8800],
  ['wx 50 #出差', 5000],
  ['zfb 55.45', 5545],
  ['昨天打车 68.5 微信 #出差', 6850]
] as const)('parses %s', (line, n) => expect(parseTransaction(line).amountCents).toBe(n))
it('learns, recognizes dates and directions, sums integer cents and reports', () => {
  const meta = initLedger()
  meta.learnedCategoryMap['打车'] = '旅行'
  expect(parseTransaction('昨天打车 68.5 微信 #出差', meta, '2026-01-01')).toMatchObject({
    category: '旅行',
    date: '2025-12-31',
    account: '微信',
    tags: ['出差']
  })
  expect(parseTransaction('上周五工资 3k', meta, '2026-12-15')).toMatchObject({
    date: '2026-12-11',
    direction: '收入'
  })
  const rows = ['0.1', '0.2', '转账 500'].map((t) => parseTransaction(t, meta, '2026-01-01'))
  expect(totals(rows).expense).toBe(30)
  expect(monthlyReport(rows, '2026-01')).toContain('0.30')
})
it('isolates shards and deduplicates CSV imports across reloads', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-'))
  try {
    const store = new SmartLedgerService(dir)
    const row = ['2025-01-01 12:45', '¥20.3', '午餐', '支出']
    const data = importLedger([['交易时间', '金额(元)', '交易对方', '收/支'], row, row], initLedger())
    expect(data.skipped).toBe(1)
    store.apply({ upsert: [...data.entries, parseTransaction('2026-01-01 1')] })
    store.unload()
    expect(store.bytes()).toBe(0)
    store.apply({ upsert: data.entries })
    expect(store.read(2025).entries).toHaveLength(1)
    expect(totals(store.read(2025, 2026).entries).expense).toBe(2130)
    expect(store.backup().entries).toHaveLength(2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('round-trips manual entries and bank imports without changing their deduplication keys', () => {
  const meta = initLedger()
  const bank = [
    ['交易时间', '交易单号', '金额(元)', '交易对方', '收/支'],
    ['2026-02-01 08:25:00', 'abc', '10.3', '咖啡', '支出'],
    ['2026-02-01 08:25:00', 'def', '10.3', '咖啡', '支出']
  ]
  const original = [
    parseTransaction('2026-02-01 咖啡 10.3'),
    parseTransaction('2026-02-01 咖啡 10.3'),
    ...importLedger(bank, meta).entries
  ]
  const sheet = parseDelimited(ledgerCsv(original))
  expect(importLedger(sheet, meta, original)).toMatchObject({ skipped: 4, entries: [] })
  const restored = importLedger(sheet, meta).entries
  expect(restored).toHaveLength(4)
  expect(ledgerCsv(restored)).toBe(ledgerCsv(original))
  expect(importLedger(bank, meta, restored)).toMatchObject({ skipped: 2, entries: [] })
  expect(importLedger(sheet, meta, restored)).toMatchObject({ skipped: 4, entries: [] })
  const legacy = { ...restored[0], fingerprint: '2026-02-01|1030|' + original[0].id }
  expect(importLedger(sheet, meta, [legacy]).skipped).toBe(1)
})

it('deletes only the targeted transaction and restores all fields on undo', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-'))
  try {
    const store = new SmartLedgerService(dir)
    const target = { ...parseTransaction('2026-02-01 咖啡 10.3 #出差'), fingerprint: 'bank-ref' }
    const other = parseTransaction('2026-02-01 咖啡 10.3 #出差')
    store.apply({ upsert: [target, other] })
    const [remove, undo] = ledgerRemoval([target])
    store.apply(remove)
    expect(store.read(2026).entries).toEqual([other])
    store.apply(undo)
    store.unload()
    expect(store.read(2026).entries).toEqual([other, target])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('ranks expenses by budget usage, preserving donut colors and the expense ordering of unbudgeted groups', () => {
  const groups: [string, number][] = [['住房', 20000], ['餐饮', 16000], ['交通', 12000], ['其他', 100]]
  const ranking = budgetRanking(groups, { 餐饮: 8000, 交通: 3000, 其他: 0 }, 2)
  expect(ranking.map((r) => [r.key, r.ratio, r.colorIndex])).toEqual([
    ['交通', 2, 2], ['餐饮', 1, 1], ['住房', null, 0], ['其他', null, 3]
  ])
  expect(groups[0][0]).toBe('住房')
  expect(budgetRanking(groups, { 餐饮: 8000 }, 12)[0].budget).toBe(96000)
})

it('includes empty months and prorates endpoints using civil calendar days across years and leap days', () => {
  expect(budgetMonths('2026-01-01', '2026-12-31')).toBe(12)
  expect(budgetMonths('2025-12-01', '2026-02-28')).toBe(3)
  expect(budgetMonths('2024-02-29', '2024-02-29')).toBeCloseTo(1 / 29)
  expect(budgetMonths('2023-12-31', '2024-02-14')).toBeCloseTo(1 / 31 + 1 + 14 / 29)
  expect(budgetMonths('2026-12-01', '2026-11-30')).toBe(0)
  const months = budgetMonths('2026-04-01', '2026-04-15')
  expect(budgetRanking([['餐饮', 151]], { 餐饮: 301 }, months)[0]).toMatchObject({ budget: 151, ratio: 1 })
})
