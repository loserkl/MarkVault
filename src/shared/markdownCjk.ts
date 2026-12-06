import type MarkdownIt from 'markdown-it'

function isCjkChar(code: number): boolean {
  return (
    (code >= 0x2e80 && code <= 0x9fff) ||
    (code >= 0xac00 && code <= 0xd7af) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xffef)
  )
}

function isCjkPunct(code: number): boolean {
  return (
    (code >= 0x2000 && code <= 0x206f) || // General punctuation (“ ” ‘ ’ — …)
    (code >= 0x3000 && code <= 0x303f) || // CJK symbols & punctuation (。 、 「 」 《 》 【 】)
    (code >= 0xff01 && code <= 0xff0f) || // Fullwidth ！＂＃＄％＆＇（）＊＋，－．／
    (code >= 0xff1a && code <= 0xff20) || // Fullwidth ：；＜＝＞？＠
    (code >= 0xff3b && code <= 0xff40) || // Fullwidth ［＼］＾＿｀
    (code >= 0xff5b && code <= 0xff65) // Fullwidth ｛｜｝～
  )
}

/**
 * CJK-friendly emphasis/strikethrough flanking plugin for markdown-it.
 *
 * Standard CommonMark treats CJK characters next to punctuation (e.g. `**测试：**内容`
 * or `请使用**“微信登录”**功能`) as non-flanking because CJK prose has no spaces between words.
 * This plugin extends `scanDelims` on the specific MarkdownIt instance ONLY for `*` and `~`
 * delimiters when adjacent to CJK characters/punctuation, leaving `_` identifiers and ASCII
 * math (`2 * 3 * 4`) strictly untouched.
 */
export function cjkFriendlyEmphasisPlugin(md: MarkdownIt): void {
  const BaseState = md.inline.State
  const origScanDelims = BaseState.prototype.scanDelims

  class CjkStateInline extends BaseState {
    override scanDelims(start: number, canSplitWord: boolean) {
      const res = origScanDelims.call(this, start, canSplitWord)
      if (!canSplitWord) return res

      const marker = this.src.charCodeAt(start)
      if (marker !== 0x2a && marker !== 0x7e) return res // only `*` and `~`
      if (res.can_open && res.can_close) return res

      const max = this.posMax
      const end = start + res.length
      const lastChar = start > 0 ? this.src.charCodeAt(start - 1) : 0x20
      const nextChar = end < max ? this.src.charCodeAt(end) : 0x20
      const isLastWs = md.utils.isWhiteSpace(lastChar)
      const isNextWs = md.utils.isWhiteSpace(nextChar)

      if (!res.can_open && !isNextWs && (isCjkChar(lastChar) || isCjkPunct(nextChar))) {
        res.can_open = true
      }
      if (!res.can_close && !isLastWs && (isCjkChar(nextChar) || isCjkPunct(lastChar))) {
        res.can_close = true
      }
      return res
    }
  }

  md.inline.State = CjkStateInline
}
