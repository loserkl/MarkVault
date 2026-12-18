import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronRight, Copy, Download, Maximize2 } from 'lucide-react'
import { splitReasoningAndAnswer } from '@shared/aiTextDiff'
import { isMarkdownFenceLanguage } from '@shared/markdownFence'
import { svgMarkupToSafeDataUrl } from '@shared/noteHtml'
import { aiClient } from '../../services/ai/aiClient'
import { Button, CloseButton } from '../../ui'
import { renderMarkdownChunksWithToc } from '../../utils/markdown'
import { getLoadedKatex, loadKatex } from '../../utils/katexLoader'
import { copyTextToClipboard } from '../../utils/clipboardWrite'
import { renderMermaidBlocksInContainer } from '../../utils/mermaidRenderer'

interface AiMarkdownRendererProps {
  text: string
  reasoning?: string
  thinkingMs?: number
  streaming?: boolean
  canInsert?: boolean
  onInsertCode?: (markdownFence: string) => void
  onOpenHtmlAsOfflinePlugin?: (htmlSource: string) => void
  onCopySuccess?: (msg: string) => void
}

type LightboxContent =
  | { kind: 'table'; title: string; rows: string[][] }
  | { kind: 'mermaid'; title: string; svgHtml: string; code: string }
  | { kind: 'image'; title: string; src: string; rawSrc: string; svgCode?: string }
  | null

function decodeEncodedCode(encoded: string): string {
  try {
    return decodeURIComponent(encoded)
  } catch {
    return encoded
  }
}

function looksLikeSvgBlock(lang: string, decoded: string): boolean {
  const cleanLang = lang.trim().toLowerCase()
  if (cleanLang === 'svg') return /<svg\b[\s\S]*?<\/svg>/i.test(decoded)
  if (cleanLang === 'xml' || cleanLang === 'html') {
    const trimmed = decoded.trim()
    return /^<(?:svg|\?xml\b[\s\S]*?<svg)\b/i.test(trimmed) && /<\/svg>\s*$/i.test(trimmed)
  }
  return false
}

async function imageSrcToPngBlob(src: string, scale = 1): Promise<{ blob: Blob; base64: string } | null> {
  try {
    const img = new window.Image()
    img.crossOrigin = 'anonymous'
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('load failed'))
      img.src = src
    })
    const w = Math.max(1, Math.round((img.naturalWidth || img.width || 800) * scale))
    const h = Math.max(1, Math.round((img.naturalHeight || img.height || 600) * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(img, 0, 0, w, h)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    const dataUrl = canvas.toDataURL('image/png')
    canvas.width = canvas.height = 0
    if (!blob) return null
    const comma = dataUrl.indexOf(',')
    return { blob, base64: comma >= 0 ? dataUrl.slice(comma + 1) : '' }
  } catch {
    return null
  }
}

async function copyImageSrcToClipboard(src: string, rawSrc: string): Promise<boolean> {
  let effectiveSrc = src
  let png = await imageSrcToPngBlob(effectiveSrc, effectiveSrc.startsWith('data:image/svg+xml') ? 2 : 1)
  if (!png && /^https?:\/\//i.test(rawSrc)) {
    const loc = await aiClient.localizeImage(rawSrc)
    if (loc.ok) {
      effectiveSrc = loc.relPath ? `vault-asset://vault/${loc.relPath}` : loc.dataUrl || effectiveSrc
      png = await imageSrcToPngBlob(effectiveSrc, 1)
    }
  }
  if (!png) return false
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png.blob })])
      return true
    }
  } catch {
    // Fallback below
  }
  return false
}

async function downloadImageSrc(src: string, rawSrc: string, title: string, forcePng = false): Promise<boolean> {
  const safeName = (title || 'markvault-ai-image')
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '-')
    .replace(/\s+/g, '-')
    .slice(0, 48)
    .replace(/^-+|-+$/g, '') || 'markvault-ai-image'

  if (forcePng || src.startsWith('data:image/svg+xml')) {
    const png = await imageSrcToPngBlob(src, src.startsWith('data:image/svg+xml') ? 2 : 1)
    if (png) {
      const url = URL.createObjectURL(png.blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${safeName}.png`
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      return true
    }
  }

  let effectiveSrc = src
  if (/^https?:\/\//i.test(rawSrc)) {
    const loc = await aiClient.localizeImage(rawSrc)
    if (loc.ok) {
      effectiveSrc = loc.relPath ? `vault-asset://vault/${loc.relPath}` : loc.dataUrl || effectiveSrc
    }
  }
  const png = await imageSrcToPngBlob(effectiveSrc, 1)
  if (png) {
    const url = URL.createObjectURL(png.blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${safeName}.png`
    document.body.appendChild(a)
    a.click()
    a.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    return true
  }
  const a = document.createElement('a')
  a.href = effectiveSrc
  a.download = `${safeName}.png`
  document.body.appendChild(a)
  a.click()
  a.remove()
  return true
}

async function resolveInsertableImageMarkdown(
  src: string,
  rawSrc: string,
  alt: string,
  isSvg = false
): Promise<string> {
  const cleanAlt = (alt || 'AI 生成图片').replace(/[\r\n\[\]()]+/g, ' ').trim().slice(0, 64) || 'AI 生成图片'
  if (rawSrc && /^assets\//i.test(rawSrc)) {
    return `![${cleanAlt}](${rawSrc})`
  }
  if (src.startsWith('vault-asset://vault/assets/')) {
    return `![${cleanAlt}](${src.replace(/^vault-asset:\/\/vault\//i, '')})`
  }
  if (isSvg || src.startsWith('data:image/svg+xml')) {
    const png = await imageSrcToPngBlob(src, 2)
    if (png?.base64 && window.api?.saveAttachmentBuffer) {
      try {
        const att = await window.api.saveAttachmentBuffer(
          png.base64,
          `ai-svg-${Date.now().toString(36)}.png`,
          'image/png'
        )
        if (att?.relPath) return `![${cleanAlt}](${att.relPath})`
      } catch {
        // Fallback below
      }
    }
  }
  const candidate = rawSrc || src
  if (/^(?:https?:\/\/|data:image\/)/i.test(candidate)) {
    const loc = await aiClient.localizeImage(candidate)
    if (loc.ok && loc.relPath) {
      return `![${cleanAlt}](${loc.relPath})`
    }
    if (loc.ok && loc.dataUrl) {
      return `![${cleanAlt}](${loc.dataUrl})`
    }
  }
  return `![${cleanAlt}](${candidate})`
}

function isDarkThemeActive(): boolean {
  return typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
}

function tableElementToMatrix(table: HTMLTableElement): string[][] {
  const rows: string[][] = []
  const trs = table.querySelectorAll('tr')
  trs.forEach((tr) => {
    const cells: string[] = []
    tr.querySelectorAll('th, td').forEach((cell) => {
      cells.push((cell.textContent ?? '').replace(/\s+/g, ' ').trim())
    })
    if (cells.length > 0) rows.push(cells)
  })
  return rows
}

function matrixToMarkdownTable(rows: string[][]): string {
  if (rows.length === 0) return ''
  const colCount = Math.max(...rows.map((r) => r.length))
  const padRow = (r: string[]) =>
    `| ${Array.from({ length: colCount }, (_, i) => (r[i] ?? '').replace(/\|/g, '\\|')).join(' | ')} |`
  const header = padRow(rows[0])
  const sep = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`
  const body = rows.slice(1).map(padRow)
  return [header, sep, ...body].join('\n')
}

function matrixToCsv(rows: string[][]): string {
  const esc = (v: string) => {
    if (/[",\r\n]/.test(v)) return `"${v.replace(/"/g, '""')}"`
    return v
  }
  return '\uFEFF' + rows.map((r) => r.map(esc).join(',')).join('\r\n')
}

function looksLikeStandaloneHtmlTool(lang: string, encodedCode: string): boolean {
  if (!/^html?$/i.test(lang.trim())) return false
  let decoded = ''
  try {
    decoded = decodeURIComponent(encodedCode)
  } catch {
    decoded = encodedCode
  }
  return decoded.length >= 120 && /(?:<!doctype\s+html|<html\b|<script\b|<style\b)/i.test(decoded)
}

/**
 * Memoized chunk container so completed top sections of a long AI response are never
 * re-parsed, DOM-replaced, or re-decorated while the trailing paragraph streams.
 */
const AiMarkdownChunk = React.memo<{
  html: string
  canInsert: boolean
  canOpenOfflinePlugin: boolean
  streaming: boolean
}>(({ html, canInsert, canOpenOfflinePlugin, streaming }) => {
  const chunkRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const el = chunkRef.current
    if (!el) return

    // 1. Decorate code blocks with Insert & HTML-to-Offline-Plugin actions
    const headers = el.querySelectorAll<HTMLElement>('.code-card-header')
    headers.forEach((header) => {
      const copyBtn = header.querySelector<HTMLButtonElement>('.code-copy-btn[data-copy-code]')
      if (!copyBtn) return
      const encoded = copyBtn.getAttribute('data-copy-code') ?? ''
      const lang = header.querySelector('.code-lang')?.textContent?.trim() ?? ''

      let wrap = header.querySelector<HTMLSpanElement>('.mv-ai-code-actions')
      if (!wrap) {
        wrap = document.createElement('span')
        wrap.className = 'mv-ai-code-actions'
        copyBtn.parentNode?.insertBefore(wrap, copyBtn)
        wrap.appendChild(copyBtn)
      }

      const existingHtmlBtn = wrap.querySelector<HTMLButtonElement>('.mv-ai-code-offline-btn')
      const showHtmlBtn =
        !streaming && canOpenOfflinePlugin && looksLikeStandaloneHtmlTool(lang, encoded)
      if (!showHtmlBtn) {
        existingHtmlBtn?.remove()
      } else if (!existingHtmlBtn) {
        const htmlBtn = document.createElement('button')
        htmlBtn.type = 'button'
        htmlBtn.className = 'code-copy-btn mv-ai-code-offline-btn'
        htmlBtn.textContent = '存为 AI 扩展'
        htmlBtn.setAttribute('data-offline-html', encoded)
        wrap.insertBefore(htmlBtn, wrap.firstChild)
      }

      const existingInsert = wrap.querySelector<HTMLButtonElement>('.mv-ai-code-insert-btn')
      if (!canInsert) {
        existingInsert?.remove()
      } else if (!existingInsert) {
        const insertBtn = document.createElement('button')
        insertBtn.type = 'button'
        insertBtn.className = 'code-copy-btn mv-ai-code-insert-btn'
        insertBtn.textContent = '插入'
        insertBtn.setAttribute('data-insert-code', encoded)
        insertBtn.setAttribute('data-insert-lang', lang)
        wrap.insertBefore(insertBtn, copyBtn)
      }

      // 1b. Live visual SVG preview for ```svg``` (or standalone <svg> xml) code cards
      const codeCard = header.closest<HTMLElement>('.code-card')
      if (!streaming && codeCard && encoded) {
        const decoded = decodeEncodedCode(encoded)
        if (looksLikeSvgBlock(lang, decoded)) {
          const safeDataUrl = svgMarkupToSafeDataUrl(decoded)
          if (safeDataUrl && !codeCard.classList.contains('mv-ai-svg-card')) {
            codeCard.classList.add('mv-ai-svg-card')
            codeCard.setAttribute('data-svg-mode', 'preview')
            const langBadge = header.querySelector('.code-lang')
            if (langBadge) langBadge.textContent = 'SVG 矢量图'

            const previewWrap = document.createElement('div')
            previewWrap.className = 'mv-ai-svg-preview'
            const img = document.createElement('img')
            img.src = safeDataUrl
            img.alt = 'SVG 矢量图'
            img.className = 'mv-ai-svg-img'
            img.setAttribute('data-svg-code', encoded)
            previewWrap.appendChild(img)
            header.insertAdjacentElement('afterend', previewWrap)

            const toggleBtn = document.createElement('button')
            toggleBtn.type = 'button'
            toggleBtn.className = 'code-copy-btn mv-ai-svg-toggle-btn'
            toggleBtn.textContent = '看代码'
            wrap.insertBefore(toggleBtn, wrap.firstChild)

            const exportPngBtn = document.createElement('button')
            exportPngBtn.type = 'button'
            exportPngBtn.className = 'code-copy-btn mv-ai-svg-png-btn'
            exportPngBtn.textContent = '导出 PNG'
            exportPngBtn.setAttribute('data-svg-src', safeDataUrl)
            wrap.insertBefore(exportPngBtn, copyBtn)

            const expandSvgBtn = document.createElement('button')
            expandSvgBtn.type = 'button'
            expandSvgBtn.className = 'code-copy-btn mv-ai-svg-expand-btn'
            expandSvgBtn.textContent = '放大'
            expandSvgBtn.setAttribute('data-svg-src', safeDataUrl)
            expandSvgBtn.setAttribute('data-svg-code', encoded)
            wrap.appendChild(expandSvgBtn)

            // Replace raw code insert with crisp PNG image insert into note
            const codeInsert = wrap.querySelector<HTMLButtonElement>('.mv-ai-code-insert-btn')
            if (codeInsert) {
              codeInsert.classList.remove('mv-ai-code-insert-btn')
              codeInsert.classList.add('mv-ai-svg-insert-btn')
              codeInsert.textContent = '插入图片'
              codeInsert.setAttribute('data-svg-src', safeDataUrl)
            }
          }
        }
      }
    })

    // 1c. Decorate rendered <img> tags with tactile AI Image Card, Lightbox, Copy/Download/Insert & proxy error recovery
    const imgs = el.querySelectorAll<HTMLImageElement>('img')
    imgs.forEach((img) => {
      if (img.closest('.mv-ai-svg-preview') || img.closest('.mermaid-block')) return
      const existingCard = img.closest<HTMLElement>('.mv-ai-image-card')
      if (existingCard) {
        const actions = existingCard.querySelector('.mv-ai-code-actions')
        const existingInsert = actions?.querySelector('.mv-ai-img-insert-btn')
        if (!canInsert) {
          existingInsert?.remove()
        } else if (actions && !existingInsert) {
          const insertBtn = document.createElement('button')
          insertBtn.type = 'button'
          insertBtn.className = 'code-copy-btn mv-ai-img-insert-btn'
          insertBtn.textContent = '插入笔记'
          actions.insertBefore(insertBtn, actions.firstChild)
        }
        return
      }

      const parent = img.parentNode
      if (!parent) return
      const rawSrc = img.getAttribute('data-raw-src') || img.getAttribute('src') || ''
      const altText = (img.getAttribute('alt') || '').trim() || 'AI 生成图片'

      const card = document.createElement('div')
      card.className = 'mv-ai-image-card'

      const bar = document.createElement('div')
      bar.className = 'mv-ai-block-bar'

      const titleWrap = document.createElement('span')
      titleWrap.className = 'mv-ai-block-title truncate'
      titleWrap.textContent = altText

      const actions = document.createElement('span')
      actions.className = 'mv-ai-code-actions'

      if (canInsert) {
        const insertBtn = document.createElement('button')
        insertBtn.type = 'button'
        insertBtn.className = 'code-copy-btn mv-ai-img-insert-btn'
        insertBtn.textContent = '插入笔记'
        actions.appendChild(insertBtn)
      }

      const copyImgBtn = document.createElement('button')
      copyImgBtn.type = 'button'
      copyImgBtn.className = 'code-copy-btn mv-ai-img-copy-btn'
      copyImgBtn.textContent = '复制图片'
      actions.appendChild(copyImgBtn)

      const dlBtn = document.createElement('button')
      dlBtn.type = 'button'
      dlBtn.className = 'code-copy-btn mv-ai-img-download-btn'
      dlBtn.textContent = '下载'
      actions.appendChild(dlBtn)

      const expandBtn = document.createElement('button')
      expandBtn.type = 'button'
      expandBtn.className = 'code-copy-btn mv-ai-img-expand-btn'
      expandBtn.textContent = '放大'
      actions.appendChild(expandBtn)

      bar.appendChild(titleWrap)
      bar.appendChild(actions)

      const stage = document.createElement('div')
      stage.className = 'mv-ai-image-stage'
      stage.setAttribute('data-img-state', img.complete && img.naturalWidth > 0 ? 'loaded' : 'loading')

      const fallback = document.createElement('div')
      fallback.className = 'mv-ai-image-fallback'
      fallback.hidden = true

      const msgEl = document.createElement('div')
      msgEl.className = 'mv-ai-image-fallback-msg'
      msgEl.textContent = '图片暂时无法直接加载（可能受防盗链、网络或链接过期影响）'
      fallback.appendChild(msgEl)

      const fbActions = document.createElement('div')
      fbActions.className = 'mv-ai-image-fallback-actions'

      const retryBtn = document.createElement('button')
      retryBtn.type = 'button'
      retryBtn.className = 'code-copy-btn mv-ai-img-retry-btn'
      retryBtn.textContent = '本地代理重试'
      fbActions.appendChild(retryBtn)

      if (/^https?:\/\//i.test(rawSrc)) {
        const openBtn = document.createElement('button')
        openBtn.type = 'button'
        openBtn.className = 'code-copy-btn mv-ai-img-open-btn'
        openBtn.textContent = '浏览器打开'
        openBtn.setAttribute('data-open-url', rawSrc)
        fbActions.appendChild(openBtn)
      }
      fallback.appendChild(fbActions)

      const onLoad = () => {
        stage.setAttribute('data-img-state', 'loaded')
        fallback.hidden = true
        img.hidden = false
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          titleWrap.textContent = `${altText} · ${img.naturalWidth}×${img.naturalHeight}`
        }
      }

      const tryProxyRecover = async () => {
        const targetRaw = img.getAttribute('data-raw-src') || rawSrc
        if (!/^https?:\/\//i.test(targetRaw)) {
          stage.setAttribute('data-img-state', 'error')
          img.hidden = true
          fallback.hidden = false
          return
        }
        stage.setAttribute('data-img-state', 'loading')
        msgEl.textContent = '正在通过本地通道拉取并缓存图片…'
        const loc = await aiClient.localizeImage(targetRaw)
        if (!img.isConnected) return
        if (loc.ok && (loc.relPath || loc.dataUrl)) {
          const nextSrc = loc.relPath ? `vault-asset://vault/${loc.relPath}` : loc.dataUrl!
          if (loc.relPath) img.setAttribute('data-raw-src', loc.relPath)
          img.src = nextSrc
          return
        }
        stage.setAttribute('data-img-state', 'error')
        img.hidden = true
        msgEl.textContent = loc.error || '图片无法加载（链接可能已过期、需登录或处于离线模式）'
        fallback.hidden = false
      }

      const onError = () => {
        if (img.dataset.mvProxyTried !== '1' && /^https?:\/\//i.test(img.getAttribute('data-raw-src') || rawSrc)) {
          img.dataset.mvProxyTried = '1'
          void tryProxyRecover()
          return
        }
        stage.setAttribute('data-img-state', 'error')
        img.hidden = true
        fallback.hidden = false
      }

      img.addEventListener('load', onLoad)
      img.addEventListener('error', onError)
      if (img.complete) {
        if (img.naturalWidth > 0) onLoad()
        else if (img.getAttribute('src')) onError()
      }

      // If img is the sole child of a <p>, replace the <p> cleanly to avoid invalid block-inside-p nesting
      if (
        parent.nodeName === 'P' &&
        parent.parentNode &&
        parent.childNodes.length === 1
      ) {
        parent.parentNode.insertBefore(card, parent)
        parent.parentNode.removeChild(parent)
      } else {
        parent.insertBefore(card, img)
      }
      stage.appendChild(img)
      stage.appendChild(fallback)
      card.appendChild(bar)
      card.appendChild(stage)
    })

    // 2. Decorate tables with scrollable frame + Copy Markdown & Export CSV actions
    if (!streaming) {
      const tables = el.querySelectorAll<HTMLTableElement>('table')
      tables.forEach((table) => {
        if (table.closest('.mv-ai-table-card')) {
          const card = table.closest('.mv-ai-table-card')!
          const actions = card.querySelector('.mv-ai-code-actions')
          const existingInsert = actions?.querySelector('.mv-ai-table-insert-btn')
          if (!canInsert) {
            existingInsert?.remove()
          } else if (actions && !existingInsert) {
            const insertTblBtn = document.createElement('button')
            insertTblBtn.type = 'button'
            insertTblBtn.className = 'code-copy-btn mv-ai-table-insert-btn'
            insertTblBtn.textContent = '插入'
            actions.insertBefore(insertTblBtn, actions.firstChild)
          }
          return
        }
        const parent = table.parentNode
        if (!parent) return
        const card = document.createElement('div')
        card.className = 'mv-ai-table-card'

        const bar = document.createElement('div')
        bar.className = 'mv-ai-block-bar'

        const title = document.createElement('span')
        title.className = 'mv-ai-block-title'
        const rowCount = Math.max(0, table.querySelectorAll('tbody tr').length || table.querySelectorAll('tr').length - 1)
        title.textContent = rowCount > 0 ? `表格 · ${rowCount} 行` : '表格'

        const actions = document.createElement('span')
        actions.className = 'mv-ai-code-actions'

        if (canInsert) {
          const insertTblBtn = document.createElement('button')
          insertTblBtn.type = 'button'
          insertTblBtn.className = 'code-copy-btn mv-ai-table-insert-btn'
          insertTblBtn.textContent = '插入'
          actions.appendChild(insertTblBtn)
        }

        const copyMdBtn = document.createElement('button')
        copyMdBtn.type = 'button'
        copyMdBtn.className = 'code-copy-btn mv-ai-table-copy-btn'
        copyMdBtn.textContent = '复制'
        actions.appendChild(copyMdBtn)

        const csvBtn = document.createElement('button')
        csvBtn.type = 'button'
        csvBtn.className = 'code-copy-btn mv-ai-table-csv-btn'
        csvBtn.textContent = 'CSV'
        actions.appendChild(csvBtn)

        const expandTblBtn = document.createElement('button')
        expandTblBtn.type = 'button'
        expandTblBtn.className = 'code-copy-btn mv-ai-table-expand-btn'
        expandTblBtn.textContent = '放大'
        actions.appendChild(expandTblBtn)

        bar.appendChild(title)
        bar.appendChild(actions)

        const scrollWrap = document.createElement('div')
        scrollWrap.className = 'mv-ai-table-scroll mv-thin-scroll'

        parent.insertBefore(card, table)
        scrollWrap.appendChild(table)
        card.appendChild(bar)
        card.appendChild(scrollWrap)
      })

      // 3. Decorate Mermaid blocks with Chart header + Copy & Insert actions
      const mermaidBlocks = el.querySelectorAll<HTMLElement>('.mermaid-block[data-mermaid]')
      mermaidBlocks.forEach((block) => {
        if (block.closest('.mv-ai-mermaid-card')) {
          const card = block.closest('.mv-ai-mermaid-card')!
          const actions = card.querySelector('.mv-ai-code-actions')
          const existingInsert = actions?.querySelector('.mv-ai-mermaid-insert-btn')
          if (!canInsert) existingInsert?.remove()
          return
        }
        const parent = block.parentNode
        if (!parent) return
        const encoded = block.getAttribute('data-mermaid') ?? ''
        const card = document.createElement('div')
        card.className = 'mv-ai-mermaid-card'

        const bar = document.createElement('div')
        bar.className = 'mv-ai-block-bar'

        const title = document.createElement('span')
        title.className = 'mv-ai-block-title'
        title.textContent = 'Mermaid 图表'

        const actions = document.createElement('span')
        actions.className = 'mv-ai-code-actions'

        if (canInsert) {
          const insertBtn = document.createElement('button')
          insertBtn.type = 'button'
          insertBtn.className = 'code-copy-btn mv-ai-mermaid-insert-btn'
          insertBtn.textContent = '插入笔记'
          insertBtn.setAttribute('data-insert-code', encoded)
          insertBtn.setAttribute('data-insert-lang', 'mermaid')
          actions.appendChild(insertBtn)
        }

        const copyBtn = document.createElement('button')
        copyBtn.type = 'button'
        copyBtn.className = 'code-copy-btn'
        copyBtn.textContent = '复制代码'
        copyBtn.setAttribute('data-copy-code', encoded)
        actions.appendChild(copyBtn)

        const expandBtn = document.createElement('button')
        expandBtn.type = 'button'
        expandBtn.className = 'code-copy-btn mv-ai-mermaid-expand-btn'
        expandBtn.textContent = '放大'
        expandBtn.setAttribute('data-mermaid-code', encoded)
        actions.appendChild(expandBtn)

        bar.appendChild(title)
        bar.appendChild(actions)

        parent.insertBefore(card, block)
        card.appendChild(bar)
        card.appendChild(block)
      })
    }
  }, [html, canInsert, canOpenOfflinePlugin, streaming])

  return <div ref={chunkRef} dangerouslySetInnerHTML={{ __html: html }} />
})
AiMarkdownChunk.displayName = 'AiMarkdownChunk'

export const AiMarkdownRenderer: React.FC<AiMarkdownRendererProps> = React.memo(
  ({
    text,
    reasoning = '',
    thinkingMs,
    streaming = false,
    canInsert = false,
    onInsertCode,
    onOpenHtmlAsOfflinePlugin,
    onCopySuccess
  }) => {
    const containerRef = useRef<HTMLDivElement | null>(null)
    const [katexTick, setKatexTick] = useState(() => (getLoadedKatex() ? 1 : 0))
    const [thinkExpanded, setThinkExpanded] = useState<boolean | null>(null)
    const [copiedThink, setCopiedThink] = useState(false)
    const [lightbox, setLightbox] = useState<LightboxContent>(null)
    const thinkStartRef = useRef<number | null>(null)
    const [liveThinkMs, setLiveThinkMs] = useState(0)

    const parsed = useMemo(
      () => splitReasoningAndAnswer(text, reasoning, streaming),
      [text, reasoning, streaming]
    )

    useEffect(() => {
      if (parsed.thinkingInProgress) {
        if (thinkStartRef.current === null) {
          thinkStartRef.current = Date.now()
        }
        const timer = window.setInterval(() => {
          if (thinkStartRef.current !== null) {
            setLiveThinkMs(Date.now() - thinkStartRef.current)
          }
        }, 200)
        return () => window.clearInterval(timer)
      }
      if (thinkStartRef.current !== null) {
        setLiveThinkMs(Date.now() - thinkStartRef.current)
        thinkStartRef.current = null
      }
      return undefined
    }, [parsed.thinkingInProgress])

    useEffect(() => {
      if (!lightbox) return
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          setLightbox(null)
        }
      }
      window.addEventListener('keydown', onKey, true)
      return () => window.removeEventListener('keydown', onKey, true)
    }, [lightbox])

    // Throttle markdown re-compilation to ~50ms during active streaming for silky cadence without DOM thrash
    const [throttledAnswer, setThrottledAnswer] = useState(() => parsed.answer)
    const lastRenderAtRef = useRef(0)
    useEffect(() => {
      if (!streaming || !parsed.answer || parsed.answer.length < throttledAnswer.length) {
        lastRenderAtRef.current = performance.now()
        setThrottledAnswer(parsed.answer)
        return
      }
      const now = performance.now()
      const elapsed = now - lastRenderAtRef.current
      if (elapsed >= 50) {
        lastRenderAtRef.current = now
        setThrottledAnswer(parsed.answer)
        return
      }
      const timer = window.setTimeout(() => {
        lastRenderAtRef.current = performance.now()
        setThrottledAnswer(parsed.answer)
      }, 50 - elapsed)
      return () => window.clearTimeout(timer)
    }, [parsed.answer, streaming, throttledAnswer.length])

    const effectiveAnswer = streaming ? throttledAnswer : parsed.answer

    // Keep thinking collapsed by default (with a live single-line preview while thinking)
    // to eliminate the abrupt 240px upward jump when the first answer token arrives.
    const effectiveThinkOpen = thinkExpanded === true
    const liveThinkExcerpt = useMemo(() => {
      if (!parsed.thinkingInProgress || !parsed.reasoning) return ''
      const lines = parsed.reasoning
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
      return lines[lines.length - 1] ?? ''
    }, [parsed.reasoning, parsed.thinkingInProgress])

    const compiled = useMemo(() => {
      void katexTick
      if (!effectiveAnswer.trim()) {
        return {
          chunks: [] as Array<{ key: string; html: string }>,
          hasMermaid: false,
          hasMath: false,
          versionKey: ''
        }
      }
      return renderMarkdownChunksWithToc(effectiveAnswer, {
        streaming,
        cacheable: !streaming
      })
    }, [effectiveAnswer, katexTick, streaming])

    // Lazy-load KaTeX when math expressions appear
    useEffect(() => {
      if (!compiled.hasMath || getLoadedKatex()) return
      let alive = true
      void loadKatex()
        .then(() => {
          if (alive) setKatexTick((n) => n + 1)
        })
        .catch(() => undefined)
      return () => {
        alive = false
      }
    }, [compiled.hasMath])

    // Render Mermaid diagrams after streaming finishes
    useEffect(() => {
      if (streaming || !compiled.hasMermaid) return
      const el = containerRef.current
      if (!el) return
      const controller = new AbortController()
      void renderMermaidBlocksInContainer(el, isDarkThemeActive(), controller.signal)
      return () => {
        controller.abort()
      }
    }, [compiled.hasMermaid, compiled.versionKey, streaming])

    const hasContent = compiled.chunks.length > 0
    const showInsertButton = Boolean(canInsert && onInsertCode && !streaming)
    const canOpenOfflinePlugin = Boolean(onOpenHtmlAsOfflinePlugin)

    const handleContentClick = (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null
      if (!target) return

      const offlineBtn = target.closest<HTMLButtonElement>('.mv-ai-code-offline-btn')
      if (offlineBtn && onOpenHtmlAsOfflinePlugin) {
        e.preventDefault()
        e.stopPropagation()
        const rawEncoded = offlineBtn.getAttribute('data-offline-html') ?? ''
        const decoded = decodeEncodedCode(rawEncoded)
        if (decoded.trim()) onOpenHtmlAsOfflinePlugin(decoded)
        return
      }

      // SVG Visual Card actions (Toggle Preview/Code, Export PNG, Insert as PNG, Expand Lightbox)
      const svgToggleBtn = target.closest<HTMLButtonElement>('.mv-ai-svg-toggle-btn')
      if (svgToggleBtn) {
        e.preventDefault()
        e.stopPropagation()
        const card = svgToggleBtn.closest<HTMLElement>('.mv-ai-svg-card')
        if (card) {
          const nextMode = card.getAttribute('data-svg-mode') === 'code' ? 'preview' : 'code'
          card.setAttribute('data-svg-mode', nextMode)
          svgToggleBtn.textContent = nextMode === 'code' ? '看预览' : '看代码'
        }
        return
      }

      const svgPngBtn = target.closest<HTMLButtonElement>('.mv-ai-svg-png-btn')
      if (svgPngBtn) {
        e.preventDefault()
        e.stopPropagation()
        const svgSrc = svgPngBtn.getAttribute('data-svg-src') ?? ''
        if (svgSrc) {
          void downloadImageSrc(svgSrc, svgSrc, 'markvault-svg', true).then((ok) => {
            if (ok) onCopySuccess?.('已导出高清 PNG 图片')
          })
        }
        return
      }

      const svgInsertBtn = target.closest<HTMLButtonElement>('.mv-ai-svg-insert-btn')
      if (svgInsertBtn && onInsertCode) {
        e.preventDefault()
        e.stopPropagation()
        const svgSrc = svgInsertBtn.getAttribute('data-svg-src') ?? ''
        if (svgSrc) {
          svgInsertBtn.disabled = true
          svgInsertBtn.textContent = '保存中…'
          void resolveInsertableImageMarkdown(svgSrc, svgSrc, 'AI 矢量插画', true).then((md) => {
            onInsertCode(md)
            if (svgInsertBtn.isConnected) {
              svgInsertBtn.disabled = false
              svgInsertBtn.textContent = '已插入'
              svgInsertBtn.classList.add('copied')
              window.setTimeout(() => {
                if (svgInsertBtn.isConnected) {
                  svgInsertBtn.textContent = '插入图片'
                  svgInsertBtn.classList.remove('copied')
                }
              }, 1400)
            }
          })
        }
        return
      }

      const svgExpandBtn = target.closest<HTMLButtonElement>('.mv-ai-svg-expand-btn')
      if (svgExpandBtn) {
        e.preventDefault()
        e.stopPropagation()
        const svgSrc = svgExpandBtn.getAttribute('data-svg-src') ?? ''
        const svgCode = decodeEncodedCode(svgExpandBtn.getAttribute('data-svg-code') ?? '')
        if (svgSrc) {
          setLightbox({
            kind: 'image',
            title: 'SVG 矢量图预览',
            src: svgSrc,
            rawSrc: svgSrc,
            svgCode
          })
        }
        return
      }

      const svgPreviewImg = target.closest<HTMLImageElement>('img.mv-ai-svg-img')
      if (svgPreviewImg) {
        e.preventDefault()
        e.stopPropagation()
        const svgCode = decodeEncodedCode(svgPreviewImg.getAttribute('data-svg-code') ?? '')
        setLightbox({
          kind: 'image',
          title: 'SVG 矢量图预览',
          src: svgPreviewImg.src,
          rawSrc: svgPreviewImg.src,
          svgCode
        })
        return
      }

      // AI Image Card actions (Insert, Copy Image, Download, Expand Lightbox, Retry Proxy, Open URL)
      const imgInsertBtn = target.closest<HTMLButtonElement>('.mv-ai-img-insert-btn')
      if (imgInsertBtn && onInsertCode) {
        e.preventDefault()
        e.stopPropagation()
        const img = imgInsertBtn.closest('.mv-ai-image-card')?.querySelector<HTMLImageElement>('img')
        if (img) {
          const rawSrc = img.getAttribute('data-raw-src') || img.src
          const alt = img.getAttribute('alt') || 'AI 生成图片'
          imgInsertBtn.disabled = true
          imgInsertBtn.textContent = '保存中…'
          void resolveInsertableImageMarkdown(img.src, rawSrc, alt).then((md) => {
            onInsertCode(md)
            if (imgInsertBtn.isConnected) {
              imgInsertBtn.disabled = false
              imgInsertBtn.textContent = '已插入'
              imgInsertBtn.classList.add('copied')
              window.setTimeout(() => {
                if (imgInsertBtn.isConnected) {
                  imgInsertBtn.textContent = '插入笔记'
                  imgInsertBtn.classList.remove('copied')
                }
              }, 1400)
            }
          })
        }
        return
      }

      const imgCopyBtn = target.closest<HTMLButtonElement>('.mv-ai-img-copy-btn')
      if (imgCopyBtn) {
        e.preventDefault()
        e.stopPropagation()
        const img = imgCopyBtn.closest('.mv-ai-image-card')?.querySelector<HTMLImageElement>('img')
        if (img) {
          const rawSrc = img.getAttribute('data-raw-src') || img.src
          void copyImageSrcToClipboard(img.src, rawSrc).then((ok) => {
            if (!ok) {
              onCopySuccess?.('复制图片失败，可尝试点击「下载」')
              return
            }
            imgCopyBtn.textContent = '已复制'
            imgCopyBtn.classList.add('copied')
            onCopySuccess?.('已复制图片到剪贴板')
            window.setTimeout(() => {
              if (imgCopyBtn.isConnected) {
                imgCopyBtn.textContent = '复制图片'
                imgCopyBtn.classList.remove('copied')
              }
            }, 1400)
          })
        }
        return
      }

      const imgDlBtn = target.closest<HTMLButtonElement>('.mv-ai-img-download-btn')
      if (imgDlBtn) {
        e.preventDefault()
        e.stopPropagation()
        const img = imgDlBtn.closest('.mv-ai-image-card')?.querySelector<HTMLImageElement>('img')
        if (img) {
          const rawSrc = img.getAttribute('data-raw-src') || img.src
          void downloadImageSrc(img.src, rawSrc, img.getAttribute('alt') || 'ai-image').then((ok) => {
            if (ok) onCopySuccess?.('已开始下载图片')
          })
        }
        return
      }

      const imgRetryBtn = target.closest<HTMLButtonElement>('.mv-ai-img-retry-btn')
      if (imgRetryBtn) {
        e.preventDefault()
        e.stopPropagation()
        const card = imgRetryBtn.closest<HTMLElement>('.mv-ai-image-card')
        const img = card?.querySelector<HTMLImageElement>('img')
        const stage = card?.querySelector<HTMLElement>('.mv-ai-image-stage')
        const fallback = card?.querySelector<HTMLElement>('.mv-ai-image-fallback')
        const msgEl = card?.querySelector<HTMLElement>('.mv-ai-image-fallback-msg')
        if (img && stage) {
          const rawSrc = img.getAttribute('data-raw-src') || img.getAttribute('src') || ''
          imgRetryBtn.disabled = true
          imgRetryBtn.textContent = '拉取中…'
          stage.setAttribute('data-img-state', 'loading')
          void aiClient.localizeImage(rawSrc).then((loc) => {
            if (!img.isConnected) return
            imgRetryBtn.disabled = false
            imgRetryBtn.textContent = '本地代理重试'
            if (loc.ok && (loc.relPath || loc.dataUrl)) {
              const nextSrc = loc.relPath ? `vault-asset://vault/${loc.relPath}` : loc.dataUrl!
              if (loc.relPath) img.setAttribute('data-raw-src', loc.relPath)
              img.hidden = false
              if (fallback) fallback.hidden = true
              img.src = nextSrc
              onCopySuccess?.('图片已通过本地通道缓存并加载')
            } else {
              stage.setAttribute('data-img-state', 'error')
              if (msgEl) msgEl.textContent = loc.error || '拉取失败，请检查网络或图片链接是否有效'
              if (fallback) fallback.hidden = false
            }
          })
        }
        return
      }

      const imgOpenBtn = target.closest<HTMLButtonElement>('.mv-ai-img-open-btn')
      if (imgOpenBtn) {
        e.preventDefault()
        e.stopPropagation()
        const openUrl = imgOpenBtn.getAttribute('data-open-url') || ''
        if (/^https?:\/\//i.test(openUrl)) {
          window.open(openUrl, '_blank', 'noopener,noreferrer')
        }
        return
      }

      const imgExpandBtn = target.closest<HTMLButtonElement>('.mv-ai-img-expand-btn')
      if (imgExpandBtn) {
        e.preventDefault()
        e.stopPropagation()
        const img = imgExpandBtn.closest('.mv-ai-image-card')?.querySelector<HTMLImageElement>('img')
        if (img && img.src) {
          setLightbox({
            kind: 'image',
            title: img.getAttribute('alt') || 'AI 图片预览',
            src: img.src,
            rawSrc: img.getAttribute('data-raw-src') || img.src
          })
        }
        return
      }

      const clickedImg = target.closest<HTMLImageElement>('.mv-ai-image-card img')
      if (clickedImg && clickedImg.src && !clickedImg.hidden) {
        e.preventDefault()
        e.stopPropagation()
        setLightbox({
          kind: 'image',
          title: clickedImg.getAttribute('alt') || 'AI 图片预览',
          src: clickedImg.src,
          rawSrc: clickedImg.getAttribute('data-raw-src') || clickedImg.src
        })
        return
      }

      const tableInsertBtn = target.closest<HTMLButtonElement>('.mv-ai-table-insert-btn')
      if (tableInsertBtn && onInsertCode) {
        e.preventDefault()
        e.stopPropagation()
        const table = tableInsertBtn.closest('.mv-ai-table-card')?.querySelector('table')
        if (table) {
          const md = matrixToMarkdownTable(tableElementToMatrix(table))
          if (md) onInsertCode(md)
        }
        return
      }

      const tableCopyBtn = target.closest<HTMLButtonElement>('.mv-ai-table-copy-btn')
      if (tableCopyBtn) {
        e.preventDefault()
        e.stopPropagation()
        const table = tableCopyBtn.closest('.mv-ai-table-card')?.querySelector('table')
        if (table) {
          const md = matrixToMarkdownTable(tableElementToMatrix(table))
          if (md) {
            void copyTextToClipboard(md).then((ok) => {
              if (!ok) return
              tableCopyBtn.textContent = '已复制'
              tableCopyBtn.classList.add('copied')
              onCopySuccess?.('已复制 Markdown 表格')
              window.setTimeout(() => {
                if (tableCopyBtn.isConnected) {
                  tableCopyBtn.textContent = '复制'
                  tableCopyBtn.classList.remove('copied')
                }
              }, 1400)
            })
          }
        }
        return
      }

      const tableCsvBtn = target.closest<HTMLButtonElement>('.mv-ai-table-csv-btn')
      if (tableCsvBtn) {
        e.preventDefault()
        e.stopPropagation()
        const table = tableCsvBtn.closest('.mv-ai-table-card')?.querySelector('table')
        if (table) {
          const csv = matrixToCsv(tableElementToMatrix(table))
          const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
          const url = URL.createObjectURL(blob)
          const a = document.createElement('a')
          a.href = url
          a.download = `markvault-table-${Date.now()}.csv`
          document.body.appendChild(a)
          a.click()
          a.remove()
          window.setTimeout(() => URL.revokeObjectURL(url), 1000)
          onCopySuccess?.('已导出 CSV 表格')
        }
        return
      }

      const tableExpandBtn = target.closest<HTMLButtonElement>('.mv-ai-table-expand-btn')
      if (tableExpandBtn) {
        e.preventDefault()
        e.stopPropagation()
        const card = tableExpandBtn.closest('.mv-ai-table-card')
        const table = card?.querySelector('table')
        if (table) {
          const rows = tableElementToMatrix(table)
          if (rows.length > 0) {
            const title = card?.querySelector('.mv-ai-block-title')?.textContent?.trim() || '表格预览'
            setLightbox({ kind: 'table', title, rows })
          }
        }
        return
      }

      const mermaidExpandBtn = target.closest<HTMLButtonElement>('.mv-ai-mermaid-expand-btn')
      if (mermaidExpandBtn) {
        e.preventDefault()
        e.stopPropagation()
        const card = mermaidExpandBtn.closest('.mv-ai-mermaid-card')
        const svg = card?.querySelector('.mermaid-block svg')
        const rawEncoded = mermaidExpandBtn.getAttribute('data-mermaid-code') ?? ''
        let code = ''
        try {
          code = decodeURIComponent(rawEncoded)
        } catch {
          code = rawEncoded
        }
        if (svg) {
          setLightbox({
            kind: 'mermaid',
            title: 'Mermaid 图表全屏预览',
            svgHtml: svg.outerHTML,
            code
          })
        }
        return
      }

      const insertBtn = target.closest<HTMLButtonElement>(
        '.mv-ai-code-insert-btn, .mv-ai-mermaid-insert-btn'
      )
      if (insertBtn && onInsertCode) {
        e.preventDefault()
        e.stopPropagation()
        const rawEncoded = insertBtn.getAttribute('data-insert-code') ?? ''
        const lang = insertBtn.getAttribute('data-insert-lang') ?? ''
        let code = ''
        try {
          code = decodeURIComponent(rawEncoded)
        } catch {
          code = rawEncoded
        }
        if (isMarkdownFenceLanguage(lang)) {
          onInsertCode(code.replace(/\n$/, ''))
        } else {
          const fenceLang = lang && lang !== 'text' ? lang : ''
          onInsertCode(`\`\`\`${fenceLang}\n${code.replace(/\n$/, '')}\n\`\`\``)
        }
        return
      }

      const copyBtn = target.closest<HTMLButtonElement>('.code-copy-btn[data-copy-code]')
      if (copyBtn) {
        e.preventDefault()
        e.stopPropagation()
        const rawEncoded = copyBtn.getAttribute('data-copy-code') ?? ''
        let code = ''
        try {
          code = decodeURIComponent(rawEncoded)
        } catch {
          code = rawEncoded
        }
        void copyTextToClipboard(code).then((ok) => {
          if (!ok) return
          const prev = copyBtn.textContent
          copyBtn.textContent = '已复制'
          copyBtn.classList.add('copied')
          onCopySuccess?.('已复制代码块')
          window.setTimeout(() => {
            if (copyBtn.isConnected) {
              copyBtn.textContent = prev || '复制'
              copyBtn.classList.remove('copied')
            }
          }, 1400)
        })
        return
      }

      const link = target.closest<HTMLAnchorElement>('a[href]')
      if (link) {
        const href = link.getAttribute('href') || ''
        if (/^https?:\/\//i.test(href)) {
          e.preventDefault()
          window.open(href, '_blank', 'noopener,noreferrer')
        }
      }
    }

    const effectiveThinkMs = thinkingMs && thinkingMs > 0 ? thinkingMs : liveThinkMs
    const thinkSecLabel =
      effectiveThinkMs >= 100 ? `${(effectiveThinkMs / 1000).toFixed(1)}s` : ''

    return (
      <div className="space-y-2 select-text">
        {parsed.reasoning && (
          <div>
            <div className="group flex items-center justify-between gap-1.5">
              <button
                type="button"
                onClick={() => setThinkExpanded(!effectiveThinkOpen)}
                aria-expanded={effectiveThinkOpen}
                className="flex-1 min-w-0 flex items-center gap-1.5 py-0.5 text-caption text-tertiary hover:text-primary transition-colors text-left"
              >
                {parsed.thinkingInProgress ? (
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-accent mv-pulse-dot shrink-0"
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-tertiary/50 shrink-0"
                  />
                )}
                <span className="font-medium text-secondary shrink-0 tabular-nums">
                  {parsed.thinkingInProgress
                    ? `正在思考${thinkSecLabel ? ` · ${thinkSecLabel}` : ''}`
                    : `已思考 ${thinkSecLabel || '片刻'} · ${parsed.reasoning.length.toLocaleString()} 字`}
                </span>
                {parsed.thinkingInProgress && !effectiveThinkOpen && liveThinkExcerpt && (
                  <span className="min-w-0 flex-1 truncate text-micro text-tertiary">
                    — {liveThinkExcerpt}
                  </span>
                )}
                <ChevronRight
                  className="mv-chevron w-3 h-3 text-tertiary shrink-0"
                  data-open={effectiveThinkOpen ? 'true' : undefined}
                  strokeWidth={1.75}
                />
              </button>
              {!parsed.thinkingInProgress && (
                <button
                  type="button"
                  data-composite-row
                  aria-label="复制思考过程"
                  title="复制思考过程"
                  onClick={() => {
                    void copyTextToClipboard(parsed.reasoning).then((ok) => {
                      if (!ok) return
                      setCopiedThink(true)
                      onCopySuccess?.('已复制思考过程')
                      window.setTimeout(() => setCopiedThink(false), 1400)
                    })
                  }}
                  className="p-1 rounded-md text-tertiary hover:text-primary opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-[opacity,color] shrink-0"
                >
                  {copiedThink ? (
                    <Check className="w-3 h-3 text-success" strokeWidth={2} />
                  ) : (
                    <Copy className="w-3 h-3" strokeWidth={1.75} />
                  )}
                </button>
              )}
            </div>
            <div className="mv-accordion" data-open={effectiveThinkOpen ? 'true' : 'false'}>
              <div className="mv-accordion-inner">
                <div className="mt-1 border-l-2 border-hairline ml-1 pl-3 py-1 text-caption text-tertiary leading-relaxed whitespace-pre-wrap break-words max-h-60 overflow-y-auto mv-thin-scroll font-sans">
                  {parsed.reasoning}
                </div>
              </div>
            </div>
          </div>
        )}

        {hasContent ? (
          <div
            ref={containerRef}
            onClick={handleContentClick}
            className={`markdown-preview mv-ai-markdown text-body text-primary break-words ${
              streaming ? 'mv-ai-streaming' : ''
            }`}
          >
            {compiled.chunks.map((chunk) => (
              <AiMarkdownChunk
                key={chunk.key}
                html={chunk.html}
                canInsert={showInsertButton}
                canOpenOfflinePlugin={canOpenOfflinePlugin}
                streaming={streaming}
              />
            ))}
          </div>
        ) : streaming ? (
          !parsed.reasoning && (
            <div className="flex items-center gap-2 text-caption text-tertiary py-1">
              <span className="w-1.5 h-1.5 rounded-full bg-accent mv-pulse-dot" />
              <span>正在思考与构思…</span>
            </div>
          )
        ) : null}

        {lightbox &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label={lightbox.title}
              className="fixed inset-0 z-modal bg-overlay flex items-center justify-center p-6 mv-backdrop-in"
              onClick={() => setLightbox(null)}
            >
              <div
                className="mv-sheen w-full max-w-[min(1040px,90vw)] max-h-[86vh] rounded-xl border border-separator bg-window shadow-modal flex flex-col overflow-hidden mv-sheet-in"
                onClick={(e) => e.stopPropagation()}
              >
              <div className="shrink-0 px-4 py-2.5 border-b border-hairline bg-chrome flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Maximize2 className="w-4 h-4 text-accent shrink-0" strokeWidth={1.75} />
                  <span className="text-callout font-semibold text-primary truncate">
                    {lightbox.title}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {lightbox.kind === 'image' ? (
                    <>
                      <Button
                        size="xs"
                        variant="secondary"
                        icon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
                        onClick={() => {
                          void copyImageSrcToClipboard(lightbox.src, lightbox.rawSrc).then((ok) => {
                            onCopySuccess?.(ok ? '已复制图片到剪贴板' : '复制图片失败，可点击下载')
                          })
                        }}
                      >
                        复制图片
                      </Button>
                      <Button
                        size="xs"
                        variant="secondary"
                        icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
                        onClick={() => {
                          void downloadImageSrc(
                            lightbox.src,
                            lightbox.rawSrc,
                            lightbox.title,
                            Boolean(lightbox.svgCode)
                          ).then((ok) => {
                            if (ok) onCopySuccess?.('已导出图片')
                          })
                        }}
                      >
                        {lightbox.svgCode ? '导出 PNG' : '下载图片'}
                      </Button>
                      {lightbox.svgCode && (
                        <Button
                          size="xs"
                          variant="plain"
                          onClick={() => {
                            void copyTextToClipboard(lightbox.svgCode!).then((ok) => {
                              if (ok) onCopySuccess?.('已复制 SVG 代码')
                            })
                          }}
                        >
                          复制 SVG
                        </Button>
                      )}
                      {canInsert && onInsertCode && (
                        <Button
                          size="xs"
                          variant="primary"
                          onClick={() => {
                            void resolveInsertableImageMarkdown(
                              lightbox.src,
                              lightbox.rawSrc,
                              lightbox.title,
                              Boolean(lightbox.svgCode)
                            ).then((md) => {
                              onInsertCode(md)
                              setLightbox(null)
                            })
                          }}
                        >
                          插入笔记
                        </Button>
                      )}
                    </>
                  ) : lightbox.kind === 'table' ? (
                    <>
                      <Button
                        size="xs"
                        variant="secondary"
                        icon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
                        onClick={() => {
                          const md = matrixToMarkdownTable(lightbox.rows)
                          if (md) {
                            void copyTextToClipboard(md).then((ok) => {
                              if (ok) onCopySuccess?.('已复制 Markdown 表格')
                            })
                          }
                        }}
                      >
                        复制 Markdown
                      </Button>
                      <Button
                        size="xs"
                        variant="secondary"
                        icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
                        onClick={() => {
                          const csv = matrixToCsv(lightbox.rows)
                          const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
                          const url = URL.createObjectURL(blob)
                          const a = document.createElement('a')
                          a.href = url
                          a.download = `markvault-table-${Date.now()}.csv`
                          document.body.appendChild(a)
                          a.click()
                          a.remove()
                          window.setTimeout(() => URL.revokeObjectURL(url), 1000)
                          onCopySuccess?.('已导出 CSV 表格')
                        }}
                      >
                        导出 CSV
                      </Button>
                      {canInsert && onInsertCode && (
                        <Button
                          size="xs"
                          variant="primary"
                          onClick={() => {
                            const md = matrixToMarkdownTable(lightbox.rows)
                            if (md) onInsertCode(md)
                            setLightbox(null)
                          }}
                        >
                          插入笔记
                        </Button>
                      )}
                    </>
                  ) : (
                    <>
                      {lightbox.code && (
                        <Button
                          size="xs"
                          variant="secondary"
                          icon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
                          onClick={() => {
                            void copyTextToClipboard(lightbox.code).then((ok) => {
                              if (ok) onCopySuccess?.('已复制 Mermaid 代码')
                            })
                          }}
                        >
                          复制代码
                        </Button>
                      )}
                      {canInsert && onInsertCode && lightbox.code && (
                        <Button
                          size="xs"
                          variant="primary"
                          onClick={() => {
                            onInsertCode(`\`\`\`mermaid\n${lightbox.code.replace(/\n$/, '')}\n\`\`\``)
                            setLightbox(null)
                          }}
                        >
                          插入笔记
                        </Button>
                      )}
                    </>
                  )}
                  <CloseButton size="xs" label="关闭预览" onClick={() => setLightbox(null)} />
                </div>
              </div>
              <div className="flex-1 min-h-0 overflow-auto mv-thin-scroll p-5 bg-window">
                {lightbox.kind === 'image' ? (
                  <div className="flex items-center justify-center min-h-full">
                    <img
                      src={lightbox.src}
                      alt={lightbox.title}
                      referrerPolicy="no-referrer"
                      className="max-w-full max-h-[74vh] object-contain rounded-lg border border-hairline shadow-sm bg-window"
                    />
                  </div>
                ) : lightbox.kind === 'table' ? (
                  <table className="w-full border-collapse text-body text-primary">
                    <thead>
                      <tr>
                        {(lightbox.rows[0] ?? []).map((cell, ci) => (
                          <th
                            key={ci}
                            className="sticky top-0 z-10 text-left font-semibold text-secondary bg-chrome px-3 py-2 border-b border-separator whitespace-nowrap"
                          >
                            {cell}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {lightbox.rows.slice(1).map((row, ri) => (
                        <tr key={ri} className="hover:bg-subtle/50">
                          {row.map((cell, ci) => (
                            <td key={ci} className="px-3 py-2 border-b border-hairline align-top">
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <div
                    className="mv-ai-lightbox-mermaid flex items-center justify-center min-h-full"
                    dangerouslySetInnerHTML={{ __html: lightbox.svgHtml }}
                  />
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
      </div>
    )
  }
)
AiMarkdownRenderer.displayName = 'AiMarkdownRenderer'
