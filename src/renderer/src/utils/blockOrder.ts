// 用移动前的目标索引计算插入点，并返回独立数组。
export function moveSibling<T>(items: readonly T[], from: number, target: number, after: boolean): T[] {
  if (from === target || from < 0 || target < 0 || from >= items.length || target >= items.length) return [...items]
  const next = [...items]
  const [item] = next.splice(from, 1)
  const insert = target - (from < target ? 1 : 0) + (after ? 1 : 0)
  next.splice(insert, 0, item)
  return next
}
