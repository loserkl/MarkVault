import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = process.cwd()
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8')

describe('Reminder right-click menu, hover delete & multi-select batch management', () => {
  it('wires right-click context menu, multi-select & batch delete with undo in Desktop Widget', () => {
    const row = read('src/renderer/src/components/widget/ReminderRow.tsx')
    const todos = read('src/renderer/src/components/widget/WidgetTodos.tsx')

    expect(row).toContain('onContextMenu')
    expect(row).toContain('selectionMode')
    expect(row).toContain('onToggleSelect')
    expect(row).toContain('border-accent/60 bg-accent-soft/50')

    expect(todos).toContain('handleBatchDelete')
    expect(todos).toContain('handleBatchComplete')
    expect(todos).toContain('restoreReminder')
    expect(todos).toContain('label="多选管理"')
    expect(todos).toContain('noteTaskMenu')
  })

  it('wires right-click context menu, hover delete & multi-select batch delete in Home Workbench', () => {
    const home = read('src/renderer/src/components/home/HomeDashboard.tsx')
    const homeCss = read('src/renderer/src/components/home/HomeDashboard.css')

    expect(home).toContain('deleteReminder')
    expect(home).toContain('handleBatchDeleteHomeReminders')
    expect(home).toContain('handleBatchCompleteHomeReminders')
    expect(home).toContain('setReminderMenu')
    expect(home).toContain('label="多选管理"')
    expect(home).toContain('restoreReminder')
    expect(homeCss).toContain('.mv-home-reminder-row.is-selected')
  })

  it('wires right-click context menu & multi-select batch delete in DailyHubModal', () => {
    const hub = read('src/renderer/src/components/DailyHubModal.tsx')

    expect(hub).toContain('setContextMenu')
    expect(hub).toContain('handleBatchDelete')
    expect(hub).toContain('handleBatchComplete')
    expect(hub).toContain('label="多选管理"')
  })
})
