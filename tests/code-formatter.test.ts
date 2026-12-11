// 检查格式化对字符串、注释和循环语句的保护。
import { describe, expect, it } from 'vitest'
import { formatCode } from '../src/renderer/src/components/editor/codeFormatter'

describe('Built-in Multi-Language Code Formatter', () => {
  it('formats valid JSON cleanly and reports helpful error on invalid JSON', () => {
    const res = formatCode('{"name":"MarkVault","items":[1,2,3]}', 'json')
    expect(res.error).toBeUndefined()
    expect(res.changed).toBe(true)
    expect(res.formatted).toBe('{\n  "name": "MarkVault",\n  "items": [\n    1,\n    2,\n    3\n  ]\n}')

    const bad = formatCode('{"broken": }', 'json')
    expect(bad.error).toContain('JSON 语法有误')
    expect(bad.changed).toBe(false)
  })

  it('formats SQL cleanly while uppercasing keywords and protecting strings & comments', () => {
    const raw =
      "select id, name, 'select from where' as txt from users left join orders on users.id = orders.user_id where users.active = 1 and orders.amount > 100 order by id desc limit 20;"
    const res = formatCode(raw, 'sql')
    expect(res.changed).toBe(true)
    expect(res.formatted).toContain('SELECT')
    expect(res.formatted).toContain("\nFROM users")
    expect(res.formatted).toContain('\nLEFT JOIN orders')
    expect(res.formatted).toContain('\nWHERE users.active = 1')
    expect(res.formatted).toContain('\n  AND orders.amount > 100')
    expect(res.formatted).toContain("'select from where'")
  })

  it('formats cramped TypeScript/JavaScript & Java blocks safely without mutating strings or for-loops', () => {
    const raw =
      'function sum(n: number){let total=0;for(let i=0;i<n;i++){total+=i;}return "a;b{c}";}'
    const res = formatCode(raw, 'ts')
    expect(res.changed).toBe(true)
    expect(res.formatted).toContain('function sum(n: number) {')
    expect(res.formatted).toContain('  for(let i=0;i<n;i++) {')
    expect(res.formatted).toContain('  return "a;b{c}";')
  })

  it('handles whitespace-only code safely without returning an error', () => {
    const res = formatCode('   \n  ', 'text')
    expect(res.error).toBeUndefined()
    expect(res.formatted).toBe('')
  })

  it('formats nested HTML/XML cleanly', () => {
    const raw = '<div><header><h1>Title</h1></header><main><p>Hello</p></main></div>'
    const res = formatCode(raw, 'html')
    expect(res.changed).toBe(true)
    expect(res.formatted).toContain('  <header>\n    <h1>Title</h1>\n  </header>')
  })
})
