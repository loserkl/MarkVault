import {
  AUTO_TOC_END,
  AUTO_TOC_START,
  createHeadingSlugGenerator,
  extractHeadingsFromMarkdown,
  findAutoTocBlockAtOffset,
  findAutoTocBlocks,
  slugifyHeadingText,
  type AutoTocBlockRange,
  type TocHeading
} from './markdownLight'
import { buildOutlineTree } from './outline'

export {
  AUTO_TOC_END,
  AUTO_TOC_START,
  createHeadingSlugGenerator,
  findAutoTocBlockAtOffset,
  findAutoTocBlocks,
  slugifyHeadingText,
  type AutoTocBlockRange
}

export const AUTO_TOC_DEFAULT_HEADING = '## 目录'

function escapeMarkdownLinkLabel(text: string): string {
  return text.replace(/([[\]])/g, '\\$1')
}

export function extractExistingTocHeadingLine(blockMarkdown: string): string {
  const lines = blockMarkdown.split('\n')
  for (const raw of lines) {
    const trimmed = raw.trim()
    if (!trimmed || trimmed === AUTO_TOC_START || trimmed === AUTO_TOC_END) continue
    if (/^#{1,6}\s+.+$/.test(trimmed)) {
      return trimmed
    }
    break
  }
  return AUTO_TOC_DEFAULT_HEADING
}

/**
 * Generates a hierarchical, in-page-linked Markdown TOC wrapped in roundtrip-safe
 * auto-TOC markers. Uses normalized outline tree depths so skipped heading levels
 * (e.g. H1 -> H3) produce valid nested CommonMark bullet lists rather than code blocks.
 */
export function buildAutoTocMarkdown(
  headings: readonly TocHeading[],
  options?: { headingLine?: string }
): string {
  if (headings.length === 0) return ''
  const slugGen = createHeadingSlugGenerator()
  const tree = buildOutlineTree(headings as TocHeading[])
  const headingLine = options?.headingLine?.trim() || AUTO_TOC_DEFAULT_HEADING

  const listLines = tree.map((node) => {
    const slug = node.heading.slug || slugGen.next(node.heading.text)
    const indent = '  '.repeat(node.depth)
    const label = escapeMarkdownLinkLabel(node.heading.text)
    return `${indent}- [${label}](#${slug})`
  })

  return `${AUTO_TOC_START}\n${headingLine}\n\n${listLines.join('\n')}\n${AUTO_TOC_END}`
}

export type UpdateAutoTocMarkdownResult =
  | {
      status: 'updated'
      markdown: string
      count: number
      range: { from: number; to: number; insert: string }
    }
  | {
      status: 'not-in-toc' | 'no-headings'
      markdown: string
      count: number
    }

/**
 * Updates ONLY the auto-generated TOC block enclosing `cursorOffset`.
 * Hand-written bullet lists and legacy plain TOC lists without auto-TOC markers are never modified.
 */
export function updateAutoTocInMarkdown(
  markdown: string,
  cursorOffset: number
): UpdateAutoTocMarkdownResult {
  const block = findAutoTocBlockAtOffset(markdown, cursorOffset)
  if (!block) {
    return { status: 'not-in-toc', markdown, count: 0 }
  }
  const headings = extractHeadingsFromMarkdown(markdown)
  if (headings.length === 0) {
    return { status: 'no-headings', markdown, count: 0 }
  }
  const existingSlice = markdown.slice(block.startOffset, block.endOffset)
  const headingLine = extractExistingTocHeadingLine(existingSlice)
  const replacement = buildAutoTocMarkdown(headings, { headingLine })
  const nextMarkdown =
    markdown.slice(0, block.startOffset) + replacement + markdown.slice(block.endOffset)
  return {
    status: 'updated',
    markdown: nextMarkdown,
    count: headings.length,
    range: { from: block.startOffset, to: block.endOffset, insert: replacement }
  }
}
