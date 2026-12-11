// 请求草稿应保留原始查询串和重复键，解析错误能定位到输入行。
import { describe, expect, it } from 'vitest'
import { resolveWorkbenchRequest, type ApiRequestDraft } from '../src/renderer/src/utils/apiWorkbenchRequest'

const draft: ApiRequestDraft = {
  method: 'GET', url: '{{base}}/search?name=A%20B#section', query: '', headers: '', body: ''
}

describe('API workbench request draft', () => {
  it('appends encoded, repeated parameters without rewriting the original query', () => {
    const result = resolveWorkbenchRequest({ ...draft, query: 'tag = {{term}}\r\ntag = a&b\nempty=' }, 'base = https://example.test\nterm = 一个')
    expect(result.url).toBe('https://example.test/search?name=A%20B&tag=%E4%B8%80%E4%B8%AA&tag=a%26b&empty=#section')
  })

  it('ignores an inactive request body on GET and still resolves it on POST', () => {
    const request = { ...draft, url: 'https://example.test', body: '{"value":"{{payload}}"}' }
    expect(resolveWorkbenchRequest(request, '').body).toBe('')
    expect(() => resolveWorkbenchRequest({ ...request, method: 'POST' }, '')).toThrow('未设置环境变量 payload')
    expect(resolveWorkbenchRequest({ ...request, method: 'POST' }, 'payload = ready').body).toBe('{"value":"ready"}')
  })

  it('reports the field and line for malformed input', () => {
    expect(() => resolveWorkbenchRequest({ ...draft, url: 'https://example.test', headers: 'Accept: text/plain\n invalid ' }, '')).toThrow('请求头第 2 行')
  })
})
