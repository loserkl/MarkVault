export function readingMinutes(wordCount: number): number {
  return Math.max(1, Math.ceil(wordCount / 350))
}
