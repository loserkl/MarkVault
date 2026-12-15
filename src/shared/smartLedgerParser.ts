import { civilDate, dayNumber, dayString } from './lifeProgress'
import { expenseCategories, incomeCategories, initLedger, type Transaction } from './smartLedgerTypes'

export function cents(value: string) {
  const match = /^(\d+)(?:\.(\d+))?([kw万千]?)$/i.exec(value.trim().replace(/^[+¥￥]/, ''))
  if (!match) throw new Error('金额格式无效')
  const digits = /[k千]/i.test(match[3]) ? 5 : /[w万]/i.test(match[3]) ? 6 : 2
  const fraction = match[2] || ''
  const amount = Number(match[1] + fraction.padEnd(digits, '0'))
  if (!Number.isSafeInteger(amount) || fraction.length > digits || !amount)
    throw new Error('请输入有效金额，至少一分')
  return amount
}
export function money(n: number) {
  return (n / 100).toFixed(2)
}
const expense = [
  /吃|饭|餐|奶茶|咖啡|外卖|面包|午膳|水果|火锅|早餐/,
  /打车|地铁|公交|滴滴|加油|停车|高铁|出租/,
  /买|衣|淘宝|京东|超市|购物/,
  /房|水电|物业|燃气/,
  /话费|手机|宽带|流量/,
  /药|医院|医疗|挂号/,
  /电影|游戏|娱乐|会员/,
  /书|课|学费|培训/,
  /酒店|机票|旅行|住宿/,
  /红包|礼物|随礼|人情/,
  /健身|球|跑步|运动/
]
const income = [/工资|薪/, /奖金|年终/, /报销/, /理财|分红|利息/]
export function parseTransaction(input: string, meta = initLedger(), today = civilDate(new Date())): Transaction {
  const tags = [...input.matchAll(/#([^\s#]+)/g)].map((m) => m[1])
  let text = input.replace(/#[^\s#]+/g, ' ').trim()
  let date = today
  text = text.replace(
    /(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})月(\d{1,2})日?|上周[一二三四五六日天]|今天|昨天|前天/,
    (raw, y, m, d, mm, dd) => {
      const day = dayNumber(today)
      if (m || mm)
        date = [y || today.slice(0, 4), (m || mm).padStart(2, '0'), (d || dd).padStart(2, '0')].join('-')
      else if (raw.startsWith('上周'))
        date = dayString(
          day - ((((day + 3) % 7) + 7) % 7) - 7 + '一二三四五六日'.indexOf(raw[2].replace('天', '日'))
        )
      else date = dayString(day - ['今天', '昨天', '前天'].indexOf(raw))
      return ' '
    }
  )
  dayNumber(date)
  const match = /[+¥￥]?\d+(?:\.\d+)?[kw万千]?/i.exec(text)
  if (!match) throw new Error('请输入金额')
  const amountCents = cents(match[0])
  const direction = /转给|转账|还信用卡/.test(text)
    ? '转账'
    : /\+|收入|工资|奖金|报销到账|退款|分红|利息/.test(text)
      ? '收入'
      : '支出'
  const account =
    meta.accounts.find((a) => text.includes(a)) ||
    (/wx/i.test(text)
      ? '微信'
      : /zfb/i.test(text)
        ? '支付宝'
        : /招商|银行|招行/.test(text)
          ? '银行卡'
          : meta.accounts[0])
  const memo =
    text
      .replace(match[0], '')
      .replace(account, '')
      .replace(/wx|zfb|收入|支出|招商银行?|招商|招行/gi, '')
      .trim() || direction
  const learned = Object.entries(meta.learnedCategoryMap)
    .filter(([key]) => key && memo.includes(key))
    .sort(([a], [b]) => b.length - a.length)[0]?.[1]
  const category =
    direction === '转账'
      ? '转账'
      : learned ||
        (direction === '收入'
          ? incomeCategories[income.findIndex((r) => r.test(text))] || '其他收入'
          : expenseCategories[expense.findIndex((r) => r.test(text))] || '其他')
  return { id: crypto.randomUUID(), date, amountCents, direction, account, memo, tags, category }
}
