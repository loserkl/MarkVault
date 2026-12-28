/**
 * Inline-CSS rich HTML formatter for copying notes into WeChat Official Accounts,
 * Feishu Docs, Apple Mail, Word, or Notion where `<style>` blocks are stripped.
 *
 * SECURITY: Always run `sanitizeNoteHtml()` BEFORE calling `buildStyledPublishHtml()`.
 * This function only appends hardcoded, trusted visual styles to semantic HTML tags.
 */

import type { PublishTheme } from './types'

export type { PublishTheme } from './types'

interface ThemePalette {
  fontFamily: string
  headingFont: string
  textColor: string
  mutedColor: string
  accent: string
  accentSoft: string
  borderColor: string
  codeBg: string
  codeText: string
  preBg: string
  preText: string
  tableHeaderBg: string
  markBg: string
}

const PALETTES: Record<PublishTheme, ThemePalette> = {
  apple: {
    fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
    headingFont: "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'PingFang SC', sans-serif",
    textColor: '#1d1d1f',
    mutedColor: '#6e6e73',
    accent: '#007aff',
    accentSoft: '#f0f7ff',
    borderColor: '#e5e5ea',
    codeBg: '#f5f5f7',
    codeText: '#c7254e',
    preBg: '#f5f5f7',
    preText: '#1d1d1f',
    tableHeaderBg: '#f5f5f7',
    markBg: '#fff3a3'
  },
  wechat: {
    fontFamily: "-apple-system-font, BlinkMacSystemFont, 'Helvetica Neue', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', 'Microsoft YaHei', Arial, sans-serif",
    headingFont: "-apple-system-font, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif",
    textColor: '#2c2c2c',
    mutedColor: '#757575',
    accent: '#07c160',
    accentSoft: '#f2fbf6',
    borderColor: '#e6e8eb',
    codeBg: '#f4f6f8',
    codeText: '#d63200',
    preBg: '#282c34',
    preText: '#abb2bf',
    tableHeaderBg: '#f6f8fa',
    markBg: '#fef08a'
  },
  editorial: {
    fontFamily: "Georgia, 'Songti SC', 'Noto Serif SC', 'Times New Roman', serif",
    headingFont: "Georgia, 'Songti SC', 'Noto Serif SC', serif",
    textColor: '#2b2620',
    mutedColor: '#786e63',
    accent: '#9a4f2c',
    accentSoft: '#faf5ef',
    borderColor: '#e5ddd3',
    codeBg: '#f5efe6',
    codeText: '#8c3b20',
    preBg: '#f7f3ec',
    preText: '#2b2620',
    tableHeaderBg: '#f4eee6',
    markBg: '#fde68a'
  }
}

function escapeHtmlText(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * Append/merge an inline style rule onto every opening tag of `tagName` without
 * clobbering existing inline styles (such as `text-align: center` on table cells).
 */
function styleTag(html: string, tagName: string, style: string): string {
  const re = new RegExp(`<(${tagName})(\\s[^>]*)?>`, 'gi')
  return html.replace(re, (_full, tag: string, rawAttrs?: string) => {
    const attrs = rawAttrs || ''
    if (/\sstyle\s*=/i.test(attrs)) {
      const merged = attrs.replace(/\sstyle\s*=\s*"([^"]*)"/i, (_m, existing: string) => {
        const cleanExisting = existing.trim().replace(/;$/, '')
        return ` style="${style};${cleanExisting}"`
      })
      return `<${tag}${merged}>`
    }
    return `<${tag}${attrs} style="${style}">`
  })
}

export function buildStyledPublishHtml(
  sanitizedHtml: string,
  theme: PublishTheme = 'apple',
  title?: string
): string {
  const p = PALETTES[theme] || PALETTES.apple
  let out = sanitizedHtml

  // Strip interactive copy buttons injected for app preview (not useful in WeChat/Docs)
  out = out.replace(/<button\b[^>]*class="[^"]*code-copy-btn[^"]*"[^>]*>[\s\S]*?<\/button>/gi, '')

  out = styleTag(
    out,
    'h1',
    `font-family:${p.headingFont};font-size:24px;font-weight:700;line-height:1.35;color:${p.textColor};margin:24px 0 12px;padding-bottom:6px;border-bottom:1px solid ${p.borderColor}`
  )
  out = styleTag(
    out,
    'h2',
    `font-family:${p.headingFont};font-size:20px;font-weight:700;line-height:1.4;color:${p.textColor};margin:22px 0 10px;padding-left:10px;border-left:3.5px solid ${p.accent}`
  )
  out = styleTag(
    out,
    'h3',
    `font-family:${p.headingFont};font-size:17px;font-weight:600;line-height:1.45;color:${p.textColor};margin:18px 0 8px`
  )
  out = styleTag(
    out,
    'h4',
    `font-family:${p.headingFont};font-size:15.5px;font-weight:600;line-height:1.5;color:${p.textColor};margin:16px 0 6px`
  )
  out = styleTag(out, 'p', `margin:10px 0;line-height:1.8;color:${p.textColor}`)
  out = styleTag(
    out,
    'blockquote',
    `margin:14px 0;padding:10px 14px;border-left:3.5px solid ${p.accent};background:${p.accentSoft};color:${p.mutedColor};border-radius:0 6px 6px 0`
  )
  out = styleTag(out, 'ul', 'margin:10px 0;padding-left:22px;line-height:1.8')
  out = styleTag(out, 'ol', 'margin:10px 0;padding-left:22px;line-height:1.8')
  out = styleTag(out, 'li', `margin:4px 0;color:${p.textColor}`)
  out = styleTag(
    out,
    'pre',
    `margin:14px 0;padding:14px 16px;background:${p.preBg};color:${p.preText};border-radius:8px;overflow-x:auto;font-family:Menlo,Monaco,Consolas,monospace;font-size:13px;line-height:1.65;border:1px solid ${p.borderColor}`
  )
  // Style inline code (then override code inside pre so pre code stays transparent)
  out = styleTag(
    out,
    'code',
    `font-family:Menlo,Monaco,Consolas,monospace;font-size:0.88em;background:${p.codeBg};color:${p.codeText};padding:2px 5px;border-radius:4px`
  )
  out = out.replace(
    /(<pre\b[^>]*>\s*<code\b[^>]*?)style="[^"]*"/gi,
    `$1style="font-family:Menlo,Monaco,Consolas,monospace;font-size:13px;background:transparent;color:${p.preText};padding:0;border-radius:0"`
  )
  out = styleTag(
    out,
    'table',
    `width:100%;border-collapse:collapse;margin:16px 0;font-size:14px;border:1px solid ${p.borderColor}`
  )
  out = styleTag(
    out,
    'th',
    `padding:8px 12px;background:${p.tableHeaderBg};border:1px solid ${p.borderColor};font-weight:600;color:${p.textColor};text-align:center;vertical-align:middle`
  )
  out = styleTag(
    out,
    'td',
    `padding:8px 12px;border:1px solid ${p.borderColor};color:${p.textColor};text-align:center;vertical-align:middle`
  )
  out = styleTag(
    out,
    'hr',
    `border:none;border-top:1px solid ${p.borderColor};margin:20px 0`
  )
  out = styleTag(out, 'a', `color:${p.accent};text-decoration:underline`)
  out = styleTag(out, 'strong', `font-weight:700;color:${p.textColor}`)
  out = styleTag(out, 'mark', `background:${p.markBg};color:${p.textColor};padding:0 3px;border-radius:3px`)
  out = styleTag(
    out,
    'img',
    'max-width:100%;height:auto;border-radius:8px;display:block;margin:12px auto'
  )

  const titleHtml = title?.trim()
    ? `<h1 style="font-family:${p.headingFont};font-size:26px;font-weight:700;line-height:1.3;color:${p.textColor};margin:0 0 16px">${escapeHtmlText(title.trim())}</h1>`
    : ''

  return `<section style="font-family:${p.fontFamily};font-size:15px;line-height:1.8;color:${p.textColor};letter-spacing:0.01em;word-break:break-word">${titleHtml}${out}</section>`
}
