import sanitizeHtml from 'sanitize-html'

const dimension = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:em|ex|px|%)?$/
const imageBase64DataUrl =
  /^data:image\/(?:png|jpe?g|gif|webp|bmp|avif|tiff|x-icon|svg\+xml)(?:;charset=[a-z0-9._-]+)?;base64,/i
const svgPlainDataUrl = /^data:image\/svg\+xml(?:;charset=[a-z0-9._-]+)?,/i
const UNSAFE_SVG_RE = /<\s*(?:script|foreignobject|iframe|object|embed)\b|\bon[a-z]+\s*=|javascript\s*:/i
const SAFE_LINK_SCHEME_RE = /^(https?:\/\/|mailto:)/i
const VAULT_ASSET_SCHEME_RE = /^vault-asset:/i
const DATA_SCHEME_RE = /^data:/i

export function isSafeImageDataUrl(rawSrc: string): boolean {
  const trimmed = rawSrc.trim()
  if (imageBase64DataUrl.test(trimmed)) {
    const comma = trimmed.indexOf(',')
    if (comma === -1) return false
    const header = trimmed.slice(0, comma).toLowerCase()
    const payload = trimmed.slice(comma + 1).replace(/\s+/g, '')
    if (!payload) return false
    if (header.includes('svg+xml')) {
      try {
        const decoded =
          typeof atob === 'function'
            ? atob(payload.slice(0, 65_536))
            : Buffer.from(payload.slice(0, 65_536), 'base64').toString('utf8')
        if (UNSAFE_SVG_RE.test(decoded)) return false
      } catch {
        return false
      }
    }
    return true
  }
  if (svgPlainDataUrl.test(trimmed)) {
    const comma = trimmed.indexOf(',')
    if (comma === -1) return false
    let decoded = trimmed.slice(comma + 1)
    try {
      decoded = decodeURIComponent(decoded)
    } catch {
      // inspect raw if not percent-encoded
    }
    return decoded.includes('<svg') && !UNSAFE_SVG_RE.test(decoded)
  }
  return false
}

/**
 * Sanitizes raw SVG markup for safe preview inside an isolated `<img src="data:image/svg+xml;base64,...">`.
 * Strips scripts, event handlers, foreignObject, external URLs, and embeds, while preserving full vector art.
 */
export function sanitizeSvgMarkup(rawSvg: string): string | null {
  const source = (rawSvg || '').trim()
  const match = source.match(/<svg\b[\s\S]*?<\/svg>/i)
  if (!match) return null
  let svg = match[0]
  // Strip dangerous elements completely
  svg = svg.replace(/<\s*(script|foreignObject|iframe|object|embed|applet)\b[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
  svg = svg.replace(/<\s*(script|foreignObject|iframe|object|embed|applet)\b[^>]*\/?>/gi, '')
  // Strip inline event handlers (onload, onclick, etc.)
  svg = svg.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  // Strip javascript: / data:text/html / external http(s) hrefs & url(...) references
  svg = svg.replace(/\s+(?:xlink:)?href\s*=\s*(?:"(?!#)[^"]*"|'(?!#)[^']*')/gi, '')
  svg = svg.replace(/url\(\s*['"]?\s*(?!#)[^)'"]+['"]?\s*\)/gi, 'none')
  svg = svg.replace(/javascript\s*:/gi, '')
  // Ensure xmlns so browsers decode it cleanly when loaded via <img src="data:image/svg+xml;...">
  if (!/\bxmlns\s*=/i.test(svg.slice(0, svg.indexOf('>') + 1))) {
    svg = svg.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"')
  }
  if (UNSAFE_SVG_RE.test(svg)) return null
  return svg
}

export function svgMarkupToSafeDataUrl(rawSvg: string): string | null {
  const clean = sanitizeSvgMarkup(rawSvg)
  if (!clean) return null
  try {
    if (typeof Buffer !== 'undefined') {
      return `data:image/svg+xml;base64,${Buffer.from(clean, 'utf8').toString('base64')}`
    }
    const bytes = new TextEncoder().encode(clean)
    let bin = ''
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
    return `data:image/svg+xml;base64,${btoa(bin)}`
  } catch {
    return null
  }
}

export function normalizeRelativeVaultAssetPath(rawSrc: string): string | null {
  const trimmed = rawSrc.trim()
  if (!/^(?:\.(?:[\\/]|%5c))?assets(?:[\\/]|%5c)/i.test(trimmed)) {
    return null
  }
  const normalized = trimmed
    .replace(/%5c/gi, '/')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
  return normalized.startsWith('assets/') ? normalized : null
}

export function previewImageSrc(src: string): string {
  const normalized = normalizeRelativeVaultAssetPath(src)
  return normalized ? `vault-asset://vault/${normalized}` : src
}

const ALLOWED_TAGS = [
  ...sanitizeHtml.defaults.allowedTags,
  'details', 'summary', 'img', 'input', 'button', 'mark', 'kbd', 's', 'u', 'sub', 'sup',
  // KaTeX layout, callout icons, and safe AI-generated vector SVG primitives (no script/foreignObject/use).
  'math', 'semantics', 'annotation', 'mrow', 'mi', 'mo', 'mn', 'mtext', 'mspace',
  'mfrac', 'msqrt', 'mroot', 'mstyle', 'mover', 'munder', 'munderover', 'msub', 'msup',
  'msubsup', 'mtable', 'mtr', 'mtd', 'mpadded', 'mphantom', 'menclose',
  'svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
  'text', 'tspan', 'defs', 'lineargradient', 'radialgradient', 'stop', 'clippath',
  'marker', 'title', 'desc'
]

const SVG_COMMON_ATTRS = [
  'id', 'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity',
  'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset',
  'opacity', 'transform', 'clip-path', 'marker-start', 'marker-mid', 'marker-end'
]

const ALLOWED_ATTRIBUTES: sanitizeHtml.IOptions['allowedAttributes'] = {
  '*': ['class', 'title', 'data-source-line'],
  a: ['href', 'target', 'rel', 'data-wikilink'],
  button: ['type', 'data-copy-code'],
  details: ['open'],
  col: ['width'],
  div: ['data-type', 'data-kind', 'data-latex', 'data-summary', 'data-code', 'data-mermaid'],
  h1: ['id', 'data-heading-slug', 'data-toc-heading'],
  h2: ['id', 'data-heading-slug', 'data-toc-heading'],
  h3: ['id', 'data-heading-slug', 'data-toc-heading'],
  h4: ['id', 'data-heading-slug', 'data-toc-heading'],
  h5: ['id', 'data-heading-slug', 'data-toc-heading'],
  h6: ['id', 'data-heading-slug', 'data-toc-heading'],
  img: ['src', 'alt', 'width', 'height', 'data-raw-src', 'data-align', 'loading', 'decoding', 'referrerpolicy'],
  input: ['type', 'checked', 'disabled', 'id', 'data-task-index'],
  label: ['for'],
  li: ['data-type', 'data-checked'],
  ol: ['start'],
  pre: ['data-title'],
  code: ['data-title'],
  span: ['style', 'aria-hidden', 'data-type', 'data-title', 'data-latex', 'data-mv-color', 'data-mv-bg'],
  table: ['style', 'data-mv-table-position'],
  td: ['style', 'align', 'colspan', 'rowspan', 'data-mv-cell-bg'],
  th: ['style', 'align', 'colspan', 'rowspan', 'data-mv-cell-bg'],
  ul: ['data-type'],
  math: ['xmlns', 'display'],
  annotation: ['encoding'],
  mi: ['mathvariant'],
  mo: ['fence', 'stretchy', 'lspace', 'rspace', 'minsize', 'maxsize'],
  mspace: ['width', 'height', 'depth'],
  mpadded: ['width', 'height', 'depth', 'lspace', 'voffset'],
  mtable: ['columnalign', 'columnspacing', 'rowspacing'],
  menclose: ['notation'],
  svg: ['xmlns', 'width', 'height', 'viewbox', 'preserveaspectratio', ...SVG_COMMON_ATTRS],
  g: [...SVG_COMMON_ATTRS],
  path: ['d', ...SVG_COMMON_ATTRS],
  rect: ['x', 'y', 'width', 'height', 'rx', 'ry', ...SVG_COMMON_ATTRS],
  circle: ['cx', 'cy', 'r', ...SVG_COMMON_ATTRS],
  ellipse: ['cx', 'cy', 'rx', 'ry', ...SVG_COMMON_ATTRS],
  line: ['x1', 'y1', 'x2', 'y2', ...SVG_COMMON_ATTRS],
  polyline: ['points', ...SVG_COMMON_ATTRS],
  polygon: ['points', ...SVG_COMMON_ATTRS],
  text: [
    'x', 'y', 'dx', 'dy', 'text-anchor', 'dominant-baseline',
    'font-size', 'font-weight', 'font-family', 'letter-spacing', ...SVG_COMMON_ATTRS
  ],
  tspan: ['x', 'y', 'dx', 'dy', 'font-size', 'font-weight', 'fill'],
  lineargradient: ['id', 'x1', 'y1', 'x2', 'y2', 'gradientunits', 'gradienttransform'],
  radialgradient: ['id', 'cx', 'cy', 'r', 'fx', 'fy', 'gradientunits', 'gradienttransform'],
  stop: ['offset', 'stop-color', 'stop-opacity'],
  clippath: ['id', 'clippathunits'],
  marker: ['id', 'viewbox', 'refx', 'refy', 'markerwidth', 'markerheight', 'orient', 'markerunits']
}

const ALLOWED_STYLES: sanitizeHtml.IOptions['allowedStyles'] = {
  '*': {
    'text-align': [/^(left|center|right|justify)$/],
    height: [dimension],
    width: [dimension],
    'min-width': [dimension],
    top: [dimension],
    'vertical-align': [dimension],
    'margin-left': [dimension],
    'margin-right': [dimension],
    'margin-top': [dimension],
    'margin-bottom': [dimension],
    'padding-left': [dimension],
    'border-bottom-width': [dimension],
    color: [/^(?:#[a-f\d]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|[a-z]+)$/i],
    'background-color': [
      /^(?:#[a-f\d]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|[a-z]+)$/i
    ]
  },
  table: {
    width: [dimension, /^max-content$/],
    'margin-left': [dimension, /^auto$/],
    'margin-right': [dimension, /^auto$/],
    'table-layout': [/^fixed$/]
  }
}

const ALLOWED_SCHEMES = ['http', 'https', 'mailto']
const ALLOWED_SCHEMES_BY_TAG = { img: ['http', 'https', 'data', 'vault-asset'] }

const TRANSFORM_ANCHOR: sanitizeHtml.Transformer = (_tag, attrs) => {
  delete attrs.target
  if (SAFE_LINK_SCHEME_RE.test(attrs.href ?? '')) {
    attrs.target = '_blank'
    attrs.rel = 'noopener noreferrer'
  }
  return { tagName: 'a', attribs: attrs }
}

const TRANSFORM_BUTTON = sanitizeHtml.simpleTransform('button', { type: 'button' })
const TRANSFORM_INPUT = sanitizeHtml.simpleTransform('input', { type: 'checkbox' })

function createImgTransformer(
  vaultPreview: boolean,
  resolveImageSrc?: (src: string) => string | null
): sanitizeHtml.Transformer {
  return (_tag, attrs) => {
    if (attrs['data-align'] && attrs['data-align'] !== 'left' && attrs['data-align'] !== 'center' && attrs['data-align'] !== 'right') {
      delete attrs['data-align']
    }
    if (attrs.loading && attrs.loading !== 'lazy' && attrs.loading !== 'eager') {
      delete attrs.loading
    }
    if (attrs.decoding && attrs.decoding !== 'async' && attrs.decoding !== 'sync' && attrs.decoding !== 'auto') {
      delete attrs.decoding
    }
    if (attrs.referrerpolicy && attrs.referrerpolicy !== 'no-referrer') {
      delete attrs.referrerpolicy
    }
    if (attrs.src) {
      const raw = attrs.src.trim()
      const cleanedRaw = DATA_SCHEME_RE.test(raw) && raw.includes(';base64,')
        ? raw.replace(/\s+/g, '')
        : raw
      const src = resolveImageSrc
        ? resolveImageSrc(cleanedRaw)
        : vaultPreview
          ? previewImageSrc(cleanedRaw)
          : cleanedRaw
      if (
        !src ||
        (VAULT_ASSET_SCHEME_RE.test(src) && (!vaultPreview || !src.startsWith('vault-asset://vault/assets/'))) ||
        (DATA_SCHEME_RE.test(src) && !isSafeImageDataUrl(src))
      ) {
        delete attrs.src
      } else {
        attrs.src = src
      }
    }
    return { tagName: 'img', attribs: attrs }
  }
}

function buildOptions(
  vaultPreview: boolean,
  resolveImageSrc?: (src: string) => string | null
): sanitizeHtml.IOptions {
  return {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: ALLOWED_ATTRIBUTES,
    allowedStyles: ALLOWED_STYLES,
    allowedSchemes: ALLOWED_SCHEMES,
    allowedSchemesByTag: ALLOWED_SCHEMES_BY_TAG,
    allowProtocolRelative: false,
    transformTags: {
      a: TRANSFORM_ANCHOR,
      img: createImgTransformer(vaultPreview, resolveImageSrc),
      button: TRANSFORM_BUTTON,
      input: TRANSFORM_INPUT
    }
  }
}

const DEFAULT_OPTIONS = buildOptions(false)
const VAULT_PREVIEW_OPTIONS = buildOptions(true)

export function sanitizeNoteHtml(
  html: string,
  options?: { vaultPreview?: boolean; resolveImageSrc?: (src: string) => string | null }
): string {
  if (!options || !options.resolveImageSrc) {
    return sanitizeHtml(html, options?.vaultPreview ? VAULT_PREVIEW_OPTIONS : DEFAULT_OPTIONS)
  }
  return sanitizeHtml(html, buildOptions(Boolean(options.vaultPreview), options.resolveImageSrc))
}
