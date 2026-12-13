import sanitizeHtml from 'sanitize-html'

const dimension = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:em|ex|px|%)?$/
const imageDataUrl = /^data:image\/(?:png|jpe?g|gif|webp|bmp|avif|tiff|x-icon|svg\+xml);base64,/i
const SAFE_LINK_SCHEME_RE = /^(https?:\/\/|mailto:)/i
const VAULT_ASSET_SCHEME_RE = /^vault-asset:/i
const DATA_SCHEME_RE = /^data:/i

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
  // KaTeX layout and accessibility markup.
  'math', 'semantics', 'annotation', 'mrow', 'mi', 'mo', 'mn', 'mtext', 'mspace',
  'mfrac', 'msqrt', 'mroot', 'mstyle', 'mover', 'munder', 'munderover', 'msub', 'msup',
  'msubsup', 'mtable', 'mtr', 'mtd', 'mpadded', 'mphantom', 'menclose', 'svg', 'path'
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
  img: ['src', 'alt', 'width', 'height', 'data-raw-src', 'data-align', 'loading', 'decoding'],
  input: ['type', 'checked', 'disabled', 'id', 'data-task-index'],
  label: ['for'],
  li: ['data-type', 'data-checked'],
  ol: ['start'],
  span: ['style', 'aria-hidden', 'data-type', 'data-title', 'data-latex'],
  table: ['style', 'data-mv-table-position'],
  td: ['style', 'align', 'colspan', 'rowspan'],
  th: ['style', 'align', 'colspan', 'rowspan'],
  ul: ['data-type'],
  math: ['xmlns', 'display'],
  annotation: ['encoding'],
  mi: ['mathvariant'],
  mo: ['fence', 'stretchy', 'lspace', 'rspace', 'minsize', 'maxsize'],
  mspace: ['width', 'height', 'depth'],
  mpadded: ['width', 'height', 'depth', 'lspace', 'voffset'],
  mtable: ['columnalign', 'columnspacing', 'rowspacing'],
  menclose: ['notation'],
  svg: ['xmlns', 'width', 'height', 'viewbox', 'preserveaspectratio'],
  path: ['d', 'fill']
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
    color: [/^(?:#[a-f\d]{3,8}|[a-z]+)$/i]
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
    if (attrs.src) {
      const raw = attrs.src.trim()
      const src = resolveImageSrc
        ? resolveImageSrc(raw)
        : vaultPreview
          ? previewImageSrc(raw)
          : raw
      if (
        !src ||
        (VAULT_ASSET_SCHEME_RE.test(src) && (!vaultPreview || !src.startsWith('vault-asset://vault/assets/'))) ||
        (DATA_SCHEME_RE.test(src) && !imageDataUrl.test(src))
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
