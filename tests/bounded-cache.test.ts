// 验证字节和条数两种上限，以及覆写条目后的逐出顺序。
import { expect, it } from 'vitest'
import { BoundedCache } from '../src/renderer/src/utils/boundedCache'

it('evicts least recently used entries by bytes and count, including replacements', () => {
  const cache = new BoundedCache<string, string>(2, 10)
  cache.set('a', 'first', 5)
  cache.set('b', 'second', 5)
  expect(cache.get('a')).toBe('first')
  cache.set('c', 'third', 5)
  expect(cache.get('b')).toBeUndefined()
  cache.set('a', 'larger', 8)
  expect(cache.get('c')).toBeUndefined()
  expect(cache.get('a')).toBe('larger')
  cache.set('large', 'oversized', 11)
  expect(cache.get('large')).toBeUndefined()
  cache.clear()
  expect(cache.get('a')).toBeUndefined()
  cache.set('new', 'new', 10)
  expect(cache.get('new')).toBe('new')
})
