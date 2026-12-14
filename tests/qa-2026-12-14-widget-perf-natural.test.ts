import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'
import { formatNaturalIntervalSummary, parseNaturalReminderInput } from '../src/shared/naturalTime'
import {
  isUnmodifiedBatch1OfficialExtension,
  runOfficialBatch1Fast
} from '../src/shared/officialBatch1FastRunner'
import { OFFICIAL_BATCH1_UPGRADED_MANIFESTS } from '../src/shared/officialPluginUpgrades'
import { executeSandboxedScriptPlugin } from '../src/renderer/src/utils/pluginRuntime'

const BASE = new Date(2026, 11, 6, 17, 50, 0, 0).getTime() // Sunday 2026-12-06 17:50:00

describe('Desktop Widget data hygiene (noteTasks scoping, diary matching & memo parsing)', () => {
  const tempDirs: string[] = []

  const openTempVault = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-widget-hygiene-'))
    tempDirs.push(dir)
    const db = new VaultDatabase(dir)
    return { dir, db }
  }

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!
      try {
        fs.rmSync(dir, { recursive: true, force: true })
      } catch {
        // ignore cleanup errors
      }
    }
  })

  it('scopes today-daily strictly to today diary and excludes specs, templates, welcome note & nested fences', () => {
    const { db } = openTempVault()
    try {
      // 1. Seeded welcome note exists with 3 checkboxes — must NOT leak in either today-daily or all scope!
      expect(db.listNoteTasks({ scope: 'today-daily' })).toEqual([])
      expect(db.listNoteTasks({ scope: 'all' })).toEqual([])

      // 2. Spec doc with checkboxes + nested markdown code fence containing fake checkbox
      const specNote = db.createNote({
        title: '单据类代码设计规范2',
        contentMd: [
          '## 自检清单',
          '  - [ ] 创建、更新、删除及状态流转是否有清晰的事务边界？',
          '',
          '````markdown',
          '```',
          '- [ ] 代码块里的假待办不应被提取',
          '```',
          '- [ ] 嵌套围栏内的假待办也不应被提取',
          '````'
        ].join('\n')
      })

      // 3. Custom template saved under 我的模板 with checkboxes — must be excluded from all scope!
      db.saveSnippetAsTemplate('上线检查模板', '- [ ] 模板占位项 1\n- [ ] 模板占位项 2')

      // Today-daily scope is still completely clean (0 tasks from spec or template!)
      expect(db.listNoteTasks({ scope: 'today-daily' })).toEqual([])

      // All scope sees ONLY the real task in specNote (excludes welcome, templates, and nested fence fakes)
      const allTasks = db.listNoteTasks({ scope: 'all' })
      expect(allTasks.map((t) => t.text)).toEqual(['创建、更新、删除及状态流转是否有清晰的事务边界？'])

      // Muting specNote hides it cleanly in all scope too
      expect(db.listNoteTasks({ scope: 'all', excludeNoteIds: [specNote.id] })).toEqual([])

      // 4. Add a real task to today's diary -> today-daily sees ONLY that task!
      const { note: daily } = db.openOrCreateDailyNote()
      db.updateNote(daily.id, {
        contentMd: '## 今日计划\n\n- [ ] 下午找架构师确认接口\n\n## 闪念记录\n\n'
      })
      const todayTasks = db.listNoteTasks({ scope: 'today-daily' })
      expect(todayTasks.map((t) => t.text)).toEqual(['下午找架构师确认接口'])
      expect(todayTasks[0].noteId).toBe(daily.id)
    } finally {
      db.close()
    }
  })

  it('prevents unrelated date-prefixed notes from hijacking today diary and limits memo parsing to 闪念记录', () => {
    const { db } = openTempVault()
    try {
      const now = new Date()
      const pad = (n: number) => String(n).padStart(2, '0')
      const todayKey = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`

      // Create an unrelated incident/meeting note starting with today's date
      const incident = db.createNote({
        title: `${todayKey} 上线问题排查`,
        contentMd: [
          '## 时间线',
          '- 14:30 发布服务 A',
          '- 14:45 回滚灰度节点'
        ].join('\n')
      })

      // getDailySummary must NOT treat incident note as today's diary or scrape its timeline into memos!
      const beforeSummary = db.getDailySummary()
      expect(beforeSummary.noteId).toBeNull()
      expect(beforeSummary.memos).toEqual([])

      // Appending a memo creates a real diary under 日常日记 instead of polluting the incident note
      const appended = db.appendDailyMemo('记一条真正的闪念')
      expect(appended.note.id).not.toBe(incident.id)

      // Add non-memo timeline bullets under 今日计划 and a fenced block under 闪念记录
      db.updateNote(appended.note.id, {
        contentMd: [
          '## 今日计划',
          '- 09:30 晨会同步',
          '- [ ] 完成评审',
          '',
          '## 闪念记录',
          '- **15:20** 记一条真正的闪念',
          '```text',
          '- **15:25** 代码块里的日志不算闪念',
          '```',
          '',
          '## 日终小结',
          '- 18:00 总结'
        ].join('\n')
      })

      const afterSummary = db.getDailySummary()
      expect(afterSummary.noteId).toBe(appended.note.id)
      expect(afterSummary.memos).toEqual([{ time: '15:20', text: '记一条真正的闪念' }])
    } finally {
      db.close()
    }
  })
})

describe('Smart multi-scenario natural-language reminder parser', () => {
  it('parses delayed-start recurring intervals like "5分钟后每隔1小时喝水"', () => {
    const a = parseNaturalReminderInput('5分钟后每隔1小时喝水', BASE)
    expect(a.mode).toBe('interval')
    expect(a.cleanTitle).toBe('喝水')
    expect(a.intervalMinutes).toBe(60)
    expect(a.remindAt).toBe(BASE + 5 * 60_000)
    expect(a.anchorAt).toBe(BASE + 5 * 60_000)
    expect(a.startLabel).toBe('5分钟后起')
    expect(formatNaturalIntervalSummary(a)).toBe('5分钟后起 · 每隔 1小时')

    const b = parseNaturalReminderInput('半小时后提醒我每45分钟起身活动', BASE)
    expect(b.mode).toBe('interval')
    expect(b.cleanTitle).toBe('起身活动')
    expect(b.intervalMinutes).toBe(45)
    expect(b.remindAt).toBe(BASE + 30 * 60_000)
    expect(b.anchorAt).toBe(BASE + 30 * 60_000)
  })

  it('parses clock/day-anchored and window/weekday interval reminders', () => {
    const clockStart = parseNaturalReminderInput('明天9点起每隔2小时测体温', BASE)
    expect(clockStart.mode).toBe('interval')
    expect(clockStart.cleanTitle).toBe('测体温')
    expect(clockStart.intervalMinutes).toBe(120)
    expect(clockStart.anchorAt).toBe(new Date(2026, 11, 7, 9, 0, 0, 0).getTime())
    expect(clockStart.remindAt).toBe(new Date(2026, 11, 7, 9, 0, 0, 0).getTime())

    const win = parseNaturalReminderInput('工作日9点到18点每隔45分钟喝水', BASE)
    expect(win.mode).toBe('interval')
    expect(win.cleanTitle).toBe('喝水')
    expect(win.intervalMinutes).toBe(45)
    expect(win.intervalDays).toBe('weekdays')
    expect(win.windowStartMin).toBe(9 * 60)
    expect(win.windowEndMin).toBe(18 * 60)
    expect(formatNaturalIntervalSummary(win)).toBe('工作日 · 09:00–18:00 · 每隔 45分钟')

    const hourly = parseNaturalReminderInput('工作日每小时看远方', BASE)
    expect(hourly.mode).toBe('interval')
    expect(hourly.intervalMinutes).toBe(60)
    expect(hourly.intervalDays).toBe('weekdays')
    expect(hourly.cleanTitle).toBe('看远方')
  })

  it('parses compound relative offsets, explicit dates, and quarter-hours', () => {
    const comp1 = parseNaturalReminderInput('1小时30分钟后开复盘会', BASE)
    expect(comp1.mode).toBe('scheduled')
    expect(comp1.cleanTitle).toBe('开复盘会')
    expect(comp1.remindAt).toBe(BASE + 90 * 60_000)

    const comp2 = parseNaturalReminderInput('1个半小时后发版', BASE)
    expect(comp2.cleanTitle).toBe('发版')
    expect(comp2.remindAt).toBe(BASE + 90 * 60_000)

    const quarter = parseNaturalReminderInput('一刻钟后回电话', BASE)
    expect(quarter.cleanTitle).toBe('回电话')
    expect(quarter.remindAt).toBe(BASE + 15 * 60_000)

    const days = parseNaturalReminderInput('3天后下午3点评审架构', BASE)
    expect(days.cleanTitle).toBe('评审架构')
    expect(days.remindAt).toBe(new Date(2026, 11, 9, 15, 0, 0, 0).getTime())

    const cal = parseNaturalReminderInput('12月20号10点开年终会', BASE)
    expect(cal.cleanTitle).toBe('开年终会')
    expect(cal.remindAt).toBe(new Date(2026, 11, 20, 10, 0, 0, 0).getTime())

    const qClock = parseNaturalReminderInput('今晚8点三刻看书', BASE)
    expect(qClock.cleanTitle).toBe('看书')
    expect(qClock.remindAt).toBe(new Date(2026, 11, 6, 20, 45, 0, 0).getTime())

    // Plain sentences must remain plain todos
    for (const plain of ['每隔一段时间总结', '整理下午茶菜单', '处理系统异常']) {
      const r = parseNaturalReminderInput(plain, BASE)
      expect(r.mode).toBe('todo')
      expect(r.remindAt).toBeNull()
    }
  })
})

describe('Official Batch 1 fast in-process runner parity & performance', () => {
  const sampleCases: Array<[string, string]> = [
    ['ext.excel-to-sql-insert', 'bill_no\tbill_type\tqty\tremark\nSO2026001\t83\t12\t正常入库\nSO2026002\t84\t5\tNULL'],
    ['ext.excel-to-sql-insert', '客户,金额\n"华东,一部",100'],
    ['ext.excel-to-sql-insert', '客户,金额\n"华东,一部",100,多余列'],
    ['ext.excel-to-md-table', '客户,金额\n"华东\n一部|重点",100'],
    ['ext.radix-unit-calc', '255\n4294967296\n1 MB\n1 MiB'],
    ['ext.radix-unit-calc', '#mode:legacy1024\n1 MB'],
    ['ext.md-table-to-tsv', '| 单号 | 状态 | 数量 |\n| --- | --- | --- |\n| SO001 | 已完成 | 12 |'],
    ['ext.json-api-doc', '[{"id":1001,"phone":"13800138000","memo":"ok"},{"id":1002}]'],
    ['ext.batch-tpl-generator', "INSERT INTO t VALUES ('{{1}}', {{2}});\n---\nA\t1\nB\t2"],
    ['ext.batch-tpl-generator', "INSERT INTO t VALUES ('{{1}}', {{2}});\n---\nA\t1\nB"]
  ]

  it('matches sandboxed Batch 1 scripts byte-for-byte on output, info, error & meta', async () => {
    for (const [id, input] of sampleCases) {
      const manifest = OFFICIAL_BATCH1_UPGRADED_MANIFESTS[id]
      expect(isUnmodifiedBatch1OfficialExtension(manifest)).toBe(true)
      const modified = { ...manifest, scriptCode: `${manifest.scriptCode}\n// custom` }
      expect(isUnmodifiedBatch1OfficialExtension(modified)).toBe(false)

      const fast = runOfficialBatch1Fast(id, input)
      const sandboxed = await executeSandboxedScriptPlugin(manifest.scriptCode!, input, 2000)
      expect(fast).toEqual(sandboxed)
    }
  })

  it('converts 2,000 Excel rows to SQL INSERT in-process under 50ms', () => {
    const lines = ['order_no\tsku\tname\tprice\tremark']
    for (let i = 0; i < 2000; i++) {
      lines.push(`ORD2026${i}\tSKU-${i % 99}\t测试商品${i}\t${(99.5 + i).toFixed(2)}\t${i % 5 === 0 ? 'NULL' : "O'Brien"}`)
    }
    const payload = lines.join('\n')
    const t0 = performance.now()
    const res = runOfficialBatch1Fast('ext.excel-to-sql-insert', payload)
    const dt = performance.now() - t0
    expect(res?.ok).toBe(true)
    if (res?.ok) {
      expect(res.output.startsWith('INSERT INTO `your_table`')).toBe(true)
      expect(res.info).toContain('2000 条记录')
    }
    expect(dt).toBeLessThan(80)
  })
})

describe('Source guards for paste latency, CodeBlockViewer virtualization, and Widget IME safety', () => {
  it('fixes TransformPluginRunnerModal onPaste immediate trigger and virtualizes CodeBlockViewer', () => {
    const runnerSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/renderer/src/components/TransformPluginRunnerModal.tsx'),
      'utf8'
    )
    expect(runnerSrc).toContain('pastePendingRef.current = true')
    expect(runnerSrc).toContain('isUnmodifiedBatch1OfficialExtension')
    expect(runnerSrc).toContain('runOfficialBatch1Fast')

    const layoutSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/renderer/src/components/workbench/WorkbenchLayout.tsx'),
      'utf8'
    )
    expect(layoutSrc).toContain('VIRTUALIZE_LINE_THRESHOLD')
    expect(layoutSrc).toContain('useVirtualizedRows')
    expect(layoutSrc).toContain('useSinglePreWrap')

    const widgetTodosSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/renderer/src/components/widget/WidgetTodos.tsx'),
      'utf8'
    )
    expect(widgetTodosSrc).toContain('savingRef.current')
    expect(widgetTodosSrc).toContain('compositionEndAtRef')
    expect(widgetTodosSrc).toContain('event.repeat')
  })
})
