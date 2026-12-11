// 按每分钟 350 字估算，短笔记至少显示 1 分钟。
export function readingMinutes(wordCount: number): number {
  return Math.max(1, Math.ceil(wordCount / 350))
}
