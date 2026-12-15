export const directions = ['支出', '收入', '转账'] as const
export interface Transaction {
  id: string
  date: string
  direction: (typeof directions)[number]
  amountCents: number
  account: string
  category: string
  tags: string[]
  memo: string
  fingerprint?: string
}
export const expenseCategories = [
  '餐饮',
  '交通',
  '购物',
  '住房',
  '通信',
  '医疗',
  '娱乐',
  '教育',
  '旅行',
  '人情',
  '运动',
  '其他'
]
export const incomeCategories = ['工资', '奖金', '报销', '理财', '其他收入']
export const categories = [...expenseCategories, ...incomeCategories, '转账']
export const initLedger = () => ({
  book: '日常账本',
  accounts: ['微信', '支付宝', '现金', '银行卡', '信用卡'],
  categories,
  budget: 0,
  budgets: {} as Record<string, number>,
  learnedCategoryMap: {} as Record<string, string>
})
export type LedgerMeta = ReturnType<typeof initLedger>
export interface LedgerPatch {
  upsert?: Transaction[]
  remove?: { id: string; date: string }[]
  meta?: LedgerMeta
}

export function ledgerRemoval(rows: Transaction[]): [change: LedgerPatch, undo: LedgerPatch] {
  return [{ remove: rows.map(({ id, date }) => ({ id, date })) }, { upsert: rows }]
}

export interface LedgerData {
  meta: LedgerMeta
  entries: Transaction[]
}
