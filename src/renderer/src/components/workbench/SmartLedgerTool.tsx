import { useEffect, useMemo, useRef, useState } from 'react'
import { Sparkles, Wallet } from 'lucide-react'
import { civilDate } from '@shared/lifeProgress'
import {
  directions,
  initLedger,
  ledgerRemoval,
  type LedgerData,
  type LedgerPatch,
  type Transaction
} from '@shared/smartLedgerTypes'
import { money, cents, parseTransaction } from '@shared/smartLedgerParser'
import { budgetMonths, monthlyReport, totals } from '@shared/smartLedgerStats'
import { importLedger, ledgerCsv } from '@shared/smartLedgerCsv'
import { registerMemoryCache } from '../../utils/cacheRegistry'
import { Button, Checkbox, DateField, DropdownSelect, EmptyState, MenuItem, PortalMenu, SegmentedControl, TextArea, TextField } from '../../ui'
import { downloadLocalFile, WorkbenchLayout, type WorkbenchToolProps } from './WorkbenchLayout'
import { LedgerCharts } from './LedgerCharts'
import { useToolVisible } from './useToolVisible'

const options = (items: readonly string[]) => items.map((value) => ({ value, label: value }))
const initial = initLedger()
function EditRow({
  row,
  meta,
  update
}: {
  row: Transaction
  meta: typeof initial
  update: (next: Transaction) => void
}) {
  const [amount, set] = useState(money(row.amountCents))
  const patch = (value: Partial<Transaction>) => update({ ...row, ...value })
  return (
    <div className="grid grid-cols-3 min-[900px]:grid-cols-6 gap-2">
      <DropdownSelect
        ariaLabel="收支"
        value={row.direction}
        options={options(directions)}
        onChange={(v) => patch({ direction: v as Transaction['direction'] })}
      />
      <TextField
        aria-label="金额"
        error={row.amountCents ? '' : '金额无效'}
        value={amount}
        onChange={(e) => {
          const value = e.target.value
          set(value)
          try {
            patch({ amountCents: cents(value) })
          } catch {
            patch({ amountCents: 0 })
          }
        }}
      />
      <DropdownSelect
        ariaLabel="分类"
        value={row.category}
        options={options(meta.categories)}
        onChange={(category) => patch({ category })}
      />
      <DropdownSelect
        ariaLabel="账户"
        value={row.account}
        options={options([...new Set([row.account, ...meta.accounts])])}
        onChange={(account) => patch({ account })}
      />
      <DateField
        mode="date"
        ariaLabel="交易日期"
        value={row.date}
        onChange={(date) => patch({ date })}
      />
      <TextField
        aria-label="标签"
        placeholder="标签"
        value={row.tags.join(' ')}
        onChange={(e) => patch({ tags: e.target.value.split(/[\s#]/) })}
      />
    </div>
  )
}

export default function SmartLedgerTool(tool: WorkbenchToolProps) {
  const visible = useToolVisible()
  const [data, load] = useState<LedgerData>()
  const [month, setMonth] = useState(() => civilDate(new Date()).slice(0, 7))
  const [view, tab] = useState('流水明细')
  const [range, span] = useState('月度')
  const [start, from] = useState(month + '-01')
  const [end, to] = useState(civilDate(new Date()))
  const [text, input] = useState('')
  const [drafts, draft] = useState<Transaction[]>([])
  const [notice, tell] = useState('')
  const [editing, edit] = useState<Transaction>()
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const [selection, select] = useState<string[]>([])
  const [filters, filter] = useState(['', '', '', ''])
  const [query, search] = useState('')
  const [undo, remember] = useState<LedgerPatch>()
  const [ai, allow] = useState(false)
  const [aiParsing, setAiParsing] = useState(false)
  const [refresh, reload] = useState(0)
  const [busy, wait] = useState(false)
  const [budgetCategory, target] = useState('')
  const [budget, amount] = useState('')
  const [settings, configure] = useState(false)
  const [limit, more] = useState(80)
  const [preview, show] = useState(0)
  const file = useRef<HTMLInputElement>(null)
  const custom = view === '统计分析' && range === '自定义'
  const year = +month.slice(0, 4)
  const first = custom ? Math.min(year, +start.slice(0, 4)) : year
  const last = custom ? Math.max(year, +end.slice(0, 4)) : year
  const meta = data?.meta ?? initial
  const fail = (err: unknown) => tool.onToast(err instanceof Error ? err.message : '记账失败', 'error')
  useEffect(() => {
    if (!visible) return
    let live = true
    if (first >= 1000 && last >= first)
      window.api
        .readLedger(first, last)
        .then((d) => {
          if (live) load(d)
        })
        .catch(fail)
    window.api
      .getAiConfig()
      .then((c) => {
        if (live) allow(c.hasApiKey)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [visible, first, last, refresh])
  useEffect(
    () =>
      registerMemoryCache({
        id: tool.pluginId,
        label: '流水',
        getStats: () => ({ entries: data?.entries.length || 0, approxBytes: (data?.entries.length || 0) * 300 }),
        trim: () => {
          if (!visible) {
            load(undefined)
            remember(undefined)
          }
        }
      }),
    [data, visible]
  )
  const monthRows = useMemo(() => data?.entries.filter((r) => r.date.startsWith(month)) || [], [data, month])
  const t = totals(monthRows)
  const pct = meta.budget ? (t.expense * 100) / meta.budget : 0
  const report = () => monthlyReport(monthRows, month)
  const title = month.replace('-', '年') + '月财务复盘'
  const rows = useMemo(() => {
    const source =
      view === '流水明细' || range === '月度'
        ? monthRows
        : (data?.entries || []).filter((r) =>
            custom ? !!start && !!end && r.date >= start && r.date <= end : +r.date.slice(0, 4) === year
          )
    return source
      .filter(
        (r) =>
          (!filters[0] || r.category === filters[0]) &&
          (!filters[1] || r.account === filters[1]) &&
          (!filters[2] || r.direction === filters[2]) &&
          (!filters[3] || r.tags.includes(filters[3])) &&
          [r.memo, r.category, r.account, ...r.tags, money(r.amountCents)]
            .join(' ')
            .toLowerCase()
            .includes(query.toLowerCase())
      )
      .reverse()
      .sort((a, b) => b.date.localeCompare(a.date))
  }, [data, monthRows, view, range, custom, start, end, year, filters, query])
  const days = new Map<string, Transaction[]>()
  for (const r of rows) {
    if (!days.has(r.date)) days.set(r.date, [])
    days.get(r.date)!.push(r)
  }
  const selected = rows.filter((r) => selection.includes(r.id))
  const active = menu && rows.find((r) => r.id === menu.id)
  const remove = (entries: Transaction[]) => apply(...ledgerRemoval(entries))
  async function apply(change: LedgerPatch, reverse?: LedgerPatch) {
    if (busy || !data) return false
    wait(true)
    try {
      await window.api.applyLedger(change)
      remember(reverse)
      select([])
      edit(undefined)
      reload((n) => n + 1)
      return true
    } catch (e) {
      fail(e)
      return false
    } finally {
      wait(false)
    }
  }
  function parse(value: string) {
    input(value)
    show(0)
    tell('')
    try {
      draft(
        value
          .split(/\r?\n/)
          .filter((s) => s.trim())
          .map((line) => parseTransaction(line, meta))
      )
    } catch {
      draft([])
      tell('每行一笔，请检查日期和金额')
    }
  }
  async function submit() {
    if (!drafts.length || !drafts.every((r) => r.amountCents > 0 && r.date)) return
    const learned = { ...meta.learnedCategoryMap }
    const entries = drafts.map((r) => ({ ...r, tags: r.tags.filter(Boolean) }))
    const lines = text.split(/\r?\n/).filter((s) => s.trim())
    entries.forEach((r, i) => {
      if (
        r.memo &&
        r.memo !== r.direction &&
        lines[i] &&
        !r.fingerprint &&
        parseTransaction(lines[i], meta).category !== r.category
      )
        learned[r.memo] = r.category
    })
    if (
      await apply({ upsert: entries, meta: { ...meta, learnedCategoryMap: learned } }, { remove: entries, meta })
    ) {
      setMonth(entries[0].date.slice(0, 7))
      parse('')
      tool.onToast('已记入 ' + entries.length + ' 笔', 'success')
    }
  }
  useEffect(() => {
    if (!undo || !visible) return
    const key = (e: KeyboardEvent) => {
      if (e.shiftKey || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z') return
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      if (!text && !editing) {
        e.preventDefault()
        void apply(undo)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [undo, visible, text, editing, data, busy])
  async function csv(f?: File) {
    if (!f) return
    try {
      if (f.size > 2 * 1024 * 1024) throw new Error('请将账单拆分至 2 MiB 以内')
      const { parseDelimited } = await import('../../utils/workbenchData')
      const raw = await f.arrayBuffer()
      let decoded = new TextDecoder().decode(raw)
      if (decoded.includes('�')) decoded = new TextDecoder('gb18030').decode(raw)
      const sheet = parseDelimited(decoded, decoded.includes('\t交易') ? '\t' : ',')
      const years = sheet
        .flatMap((row) => row.flatMap((s) => /^\s*((?:19|20)\d{2})[-/]/.exec(s)?.[1] || []))
        .map(Number)
      const existing = years.length ? await window.api.readLedger(Math.min(...years), Math.max(...years)) : data
      const result = importLedger(sheet, meta, existing?.entries)
      input('')
      draft(result.entries)
      show(0)
      tell('映射 ' + result.columns.join(' / ') + ' · 重复或无效 ' + result.skipped + ' 笔')
    } catch (err) {
      fail(err)
    }
  }
  async function send() {
    const ok = await window.api.sendPluginMaterialToAi({
      id: crypto.randomUUID(),
      sourcePluginId: tool.pluginId,
      sourceLabel: '智能记账',
      createdAt: Date.now(),
      taskPreset: 'data-compare-summary',
      instruction: '分析月度消费习惯并给出预算建议',
      items: [{ id: month, label: title, text: report() }]
    })
    if (!ok) throw new Error('无法打开 AI')
  }
  function setBudget() {
    try {
      const v = budget === '0' ? 0 : cents(budget)
      void apply(
        {
          meta: budgetCategory
            ? { ...meta, budgets: { ...meta.budgets, [budgetCategory]: v } }
            : { ...meta, budget: v }
        },
        { meta }
      )
      amount('')
      configure(false)
    } catch (e) {
      fail(e)
    }
  }
  const actions = ['流水明细', '统计分析']
  return (
    <WorkbenchLayout
      {...tool}
      title="智能记账"
      icon={<Wallet size={17} />}
      toolbar={
        <>
          <DateField
            mode="month"
            controlSize="sm"
            ariaLabel="账期"
            className="w-32 shrink-0"
            value={month}
            onChange={(val) => {
              if (val) {
                setMonth(val)
                select([])
              }
            }}
          />
          <SegmentedControl
            size="sm"
            label="记账视图"
            value={view}
            options={actions.map((label) => ({ value: label, label }))}
            onChange={tab}
          />
          <Button size="sm" pressed={settings} onClick={() => configure(!settings)}>预算</Button>
          {undo && <Button size="sm" onClick={() => apply(undo)}>撤销</Button>}
          <input
            hidden
            type="file"
            accept=".csv"
            ref={file}
            onChange={(e) => {
              void csv(e.target.files?.[0])
              e.target.value = ''
            }}
          />
          <Button size="sm" className="ml-auto" onClick={() => file.current?.click()}>
            导入 CSV
          </Button>
          <Button size="sm" onClick={() => downloadLocalFile(new Blob([ledgerCsv(rows)]), month + '.csv')}>导出 CSV</Button>
          <Button
            size="sm"
            onClick={() =>
              window.api
                .backupLedger()
                .then((d) => downloadLocalFile(new Blob([JSON.stringify(d)]), '完整账本.json'))
                .catch(fail)
            }
          >
            备份
          </Button>
        </>
      }
      statusBar={rows.length + ' 笔 · ' + meta.book}
      actions={
        <>
          {ai && (
            <Button title="将本月复盘交给已配置的 AI" onClick={() => send().catch(fail)}>
              请 AI 分析消费习惯
            </Button>
          )}
          <Button onClick={() => tool.onCreateNoteWithText(title, report())}>新建月报</Button>
          <Button disabled={!tool.hasActiveNote} onClick={() => tool.onInsertToNote(report())}>
            插入月报
          </Button>
        </>
      }
    >
      <section
        data-guide-target="ledger-overview"
        className="grid grid-cols-4 rounded-xl bg-elevated border border-separator p-4 gap-3 tabular-nums"
      >
        {[t.expense, t.income, t.balance].map((v, i) => (
          <div key={i}>
            <p className="text-secondary text-caption">{['本月支出', '本月收入', '本月结余'][i]}</p>
            <p className="font-semibold text-title truncate">¥ {money(v)}</p>
          </div>
        ))}
        <div className={pct > 100 ? 'text-danger' : pct >= 80 ? 'text-warning' : 'text-secondary'}>
          <p className="text-caption">
            {meta.budget ? '预算 ' + money(meta.budget) + ' · ' + Math.round(pct) + '%' : '本月未设预算'}
          </p>
          <div className="bg-subtle rounded-full h-2 mt-3 overflow-hidden">
            <div className="h-full bg-current" style={{ width: Math.min(100, pct) + '%' }} />
          </div>
        </div>
      </section>
      {settings && (
        <div className="flex gap-2 items-center">
          <DropdownSelect
            size="sm"
            className="w-40"
            value={budgetCategory}
            options={[{ value: '', label: '月度总预算' }, ...options(meta.categories)]}
            onChange={target}
          />
          <TextField
            controlSize="sm"
            className="w-44"
            placeholder="金额，填 0 取消"
            value={budget}
            onChange={(e) => amount(e.target.value)}
          />
          <Button size="sm" onClick={setBudget}>保存预算</Button>
        </div>
      )}
      <section data-guide-target="ledger-input" className="space-y-2">
        <div className="flex items-center gap-2">
          <TextArea
            data-initial-focus
            rows={1}
            className="flex-1 !min-h-9 resize-y"
            value={text}
            placeholder="昨天打车 68.5 微信 #出差　·　回车记账，Shift + 回车换行"
            onChange={(e) => parse(e.target.value)}
            onKeyDown={(e) => {
              if (!e.nativeEvent.isComposing && e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                if (drafts.length === 1) void submit()
              }
            }}
          />
          {ai && text.trim().length >= 3 && drafts.length === 0 && (
            <Button
              size="md"
              variant="secondary"
              loading={aiParsing}
              icon={<Sparkles className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />}
              onClick={async () => {
                setAiParsing(true)
                try {
                  const today = civilDate(new Date())
                  const res = await window.api?.runAiJob<{
                    type?: 'expense' | 'income'
                    amount?: number
                    category?: string
                    note?: string
                    date?: string
                  }>({
                    capability: 'plugin.ledger-parse',
                    surface: 'plugin:builtin.smart-ledger',
                    tier: 'fast',
                    userPrompt: `请将自然语言记账语句解析为严格 JSON {"type":"expense"|"income","amount":数字,"category":"分类","note":"备注","date":"YYYY-MM-DD"}。当前日期：${today}\n可选分类：${meta.categories.join('、')}\n用户输入：${text.trim()}`
                  })
                  if (!res || !res.ok || !res.data.amount || res.data.amount <= 0) {
                    tool.onToast(res && !res.ok ? res.error : 'AI 未能识别金额', 'error')
                    return
                  }
                  const direction: (typeof directions)[number] = res.data.type === 'income' ? '收入' : '支出'
                  const parsedDate =
                    res.data.date && /^\d{4}-\d{2}-\d{2}$/.test(res.data.date) ? res.data.date : today
                  const cat =
                    res.data.category && meta.categories.includes(res.data.category)
                      ? res.data.category
                      : meta.categories[0] || '其他'
                  draft([
                    {
                      id: crypto.randomUUID(),
                      date: parsedDate,
                      direction,
                      amountCents: Math.round(Number(res.data.amount) * 100),
                      category: cat,
                      account: meta.accounts[0] || '默认账户',
                      memo: res.data.note?.trim() || text.trim(),
                      tags: []
                    }
                  ])
                  tell('AI 已解析为待确认草稿，核对后点击「记一笔」保存')
                } catch (err) {
                  fail(err)
                } finally {
                  setAiParsing(false)
                }
              }}
            >
              AI 解析
            </Button>
          )}
          <Button size="md" variant="primary" disabled={!drafts.length || !data || busy} onClick={submit}>
            {drafts.length > 1 ? '确认 ' + drafts.length + ' 笔' : '记一笔'}
          </Button>
        </div>
        {notice && <p className="text-caption text-secondary">{notice}</p>}
        {drafts.slice(preview, preview + 8).map((r, i) => (
          <div key={r.id} className="space-y-1">
            {drafts.length > 1 && <p className="text-caption text-secondary">{r.memo}</p>}
            <EditRow
              row={r}
              meta={meta}
              update={(next) => draft((d) => d.map((item, j) => (j === i + preview ? next : item)))}
            />
          </div>
        ))}
        {drafts.length > 8 && (
          <div className="flex gap-3">
            <Button disabled={!preview} onClick={() => show(preview - 8)}>
              上页
            </Button>
            <Button disabled={preview + 8 >= drafts.length} onClick={() => show(preview + 8)}>
              下页
            </Button>
          </div>
        )}
      </section>
      <div className="flex gap-2 items-center flex-wrap">
        <TextField
          controlSize="sm"
          type="search"
          value={query}
          onChange={(e) => search(e.target.value)}
          placeholder="搜索流水"
          className="flex-1 min-w-28"
        />
        {[
          meta.categories,
          [...new Set([...meta.accounts, ...monthRows.map((r) => r.account)])],
          directions,
          [...new Set(monthRows.flatMap((r) => r.tags))]
        ].map((items, i) => (
          <DropdownSelect
            key={i}
            className="w-28"
            size="sm"
            value={filters[i]}
            options={[{ value: '', label: '全部' + ['分类', '账户', '收支', '标签'][i] }, ...options(items)]}
            onChange={(v) => filter((f) => f.map((s, j) => (j === i ? v : s)))}
          />
        ))}
        {view === '统计分析' && (
          <DropdownSelect
            className="w-28"
            size="sm"
            value={range}
            options={options(['月度', '年度', '自定义'])}
            onChange={span}
          />
        )}
        {custom && (
          <>
            <DateField mode="date" controlSize="sm" ariaLabel="开始日期" className="w-36 shrink-0" value={start} onChange={from} />
            <DateField mode="date" controlSize="sm" ariaLabel="结束日期" className="w-36 shrink-0" value={end} onChange={to} />
          </>
        )}
      </div>
      {view === '统计分析' ? (
        custom && (!start || !end || end < start) ? (
          <p className="text-center text-secondary">请选择有效的起止日期</p>
        ) : (
          <LedgerCharts
            rows={rows}
            meta={meta}
            daily={range === '月度'}
            custom={custom}
            months={custom ? budgetMonths(start, end) : range === '年度' ? 12 : 1}
          />
        )
      ) : (
        <>
          {!!selected.length && (
            <div className="flex gap-2 items-center">
              <Button variant="danger" onClick={() => remove(selected)}>
                删除 {selected.length} 笔
              </Button>
              <DropdownSelect
                className="w-36"
                placeholder="批量修改分类"
                value=""
                options={options(meta.categories)}
                onChange={(category) =>
                  apply({ upsert: selected.map((r) => ({ ...r, category })) }, { upsert: selected })
                }
              />
            </div>
          )}
          {!rows.length && (
            <div className="my-auto py-8">
              <EmptyState
                compact
                icon={<Wallet size={20} strokeWidth={1.75} />}
                title={query || filters.some(Boolean) ? '没有匹配的流水' : '本月暂无流水记录'}
                description={
                  query || filters.some(Boolean)
                    ? '尝试清空搜索词或切换筛选条件'
                    : '在上方输入框直接输入自然语言，如「昨天打车 68.5 微信 #出差」'
                }
                actions={
                  query || filters.some(Boolean) ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        search('')
                        filter(['', '', '', ''])
                      }}
                    >
                      重置筛选
                    </Button>
                  ) : (
                    <Button size="sm" variant="secondary" onClick={() => parse('午餐 35元 微信')}>
                      试试示例：午餐 35 元
                    </Button>
                  )
                }
              />
            </div>
          )}
          <div className="space-y-1 text-footnote">
            {rows.slice(0, limit).map((r, i) => (
              <div key={r.id}>
                {rows[i - 1]?.date !== r.date && (
                  <div className="flex justify-between py-2 text-secondary">
                    <span>{r.date}</span>
                    <span>日结余 ¥{money(totals(days.get(r.date)!).balance)}</span>
                  </div>
                )}
                {editing?.id === r.id ? (
                  <div className="space-y-2 p-3 rounded-lg bg-elevated">
                    <TextField value={editing.memo} onChange={(e) => edit({ ...editing, memo: e.target.value })} />
                    <EditRow row={editing} meta={meta} update={edit} />
                    <Button onClick={() => edit(undefined)}>取消</Button>
                    <Button
                      disabled={busy || !(editing.amountCents > 0 && Boolean(editing.date))}
                      onClick={() => {
                        const cleanedEditing = {
                          ...editing,
                          tags: editing.tags.map((t) => t.trim()).filter(Boolean)
                        }
                        void apply(
                          {
                            remove: [r],
                            upsert: [cleanedEditing],
                            meta:
                              cleanedEditing.category !== r.category && cleanedEditing.memo
                                ? {
                                    ...meta,
                                    learnedCategoryMap: {
                                      ...meta.learnedCategoryMap,
                                      [cleanedEditing.memo]: cleanedEditing.category
                                    }
                                  }
                                : meta
                          },
                          { upsert: [r], remove: [cleanedEditing], meta }
                        )
                      }}
                    >
                      保存
                    </Button>
                  </div>
                ) : (
                  <div
                    className="flex gap-3 items-center bg-elevated rounded-lg p-2"
                    onContextMenu={(e) => {
                      e.preventDefault()
                      setMenu({ id: r.id, x: e.clientX, y: e.clientY })
                    }}
                  >
                    <Checkbox
                      checked={selection.includes(r.id)}
                      onChange={(e) =>
                        select(e.target.checked ? [...selection, r.id] : selection.filter((id) => id !== r.id))
                      }
                    />
                    <span className="w-16 text-secondary truncate">{r.category}</span>
                    <span className="flex-1 truncate">
                      {r.memo} {r.tags.map((t) => '#' + t).join(' ')}
                    </span>
                    <span className="text-tertiary truncate max-w-28">{r.account}</span>
                    <span className="w-28 text-right font-semibold tabular-nums">
                      {r.direction === '支出' ? '−' : r.direction === '收入' ? '+' : '↔'} ¥{money(r.amountCents)}
                    </span>
                    <Button size="xs" variant="plain" onClick={() => edit(r)}>
                      编辑
                    </Button>
                  </div>
                )}
              </div>
            ))}
            {rows.length > limit && <Button onClick={() => more(limit + 100)}>加载更多</Button>}
          </div>
          <PortalMenu open={!!active} point={menu} onClose={() => setMenu(null)} widthClass="w-40">
            {active && (
              <>
                <MenuItem label="编辑" disabled={busy} onSelect={() => edit(active)} />
                <MenuItem label="删除" danger disabled={busy} onSelect={() => void remove([active])} />
              </>
            )}
          </PortalMenu>
        </>
      )}
    </WorkbenchLayout>
  )
}
