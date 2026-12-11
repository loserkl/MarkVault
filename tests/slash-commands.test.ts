// 覆盖多种搜索键，最近用过的命令只出现一次。
import { expect, it } from 'vitest'
import { groupSlashCommands, matchSlashCommand } from '../src/renderer/src/components/editor/slashCommands'

const commands = [
  { id: 'table', label: '表格', desc: '创建表格', keywords: ['table', 'grid'] },
  { id: 'code', label: '代码块', desc: '代码高亮', keywords: ['code'] },
  { id: 'h2', label: '二级标题', desc: '小节', keywords: ['heading'] }
]

it('matches Chinese initials, aliases, descriptions and combined words', () => {
  expect(matchSlashCommand('bg', commands[0])).toBe(true)
  expect(matchSlashCommand('table', commands[0])).toBe(true)
  expect(matchSlashCommand('dm', commands[1])).toBe(true)
  expect(matchSlashCommand('heading 标题', commands[2])).toBe(true)
  expect(matchSlashCommand('bg', commands[1])).toBe(false)
})

it('groups recently used commands without duplicates', () => {
  const groups = groupSlashCommands(commands, '', ['code', 'table'])
  expect(groups[0].title).toBe('最近使用')
  expect(groups.flatMap((group) => group.commands.map((cmd) => cmd.id))).toEqual(['code', 'table', 'h2'])
  expect(groupSlashCommands(commands, 'bg', ['code']).flatMap((group) => group.commands).map((cmd) => cmd.id)).toEqual(['table'])
})
