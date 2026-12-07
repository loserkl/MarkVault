import sanitizeHtml from 'sanitize-html'

const dimension = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:em|ex|px|%)?$/
const imageDataUrl = /^data:image\/(?:png|jpeg|gif|webp|bmp|avif|tiff|x-icon|svg\+xml);base64,/i

export function previewImageSrc(src: string): string {
  const relative = src.trim().replace(/^\.\//, '')
  return relative.startsWith('assets/') ? `vault-asset://vault/${relative}` : src
}

export function sanitizeNoteHtml(
  html: string,
  options: { vaultPreview?: boolean; resolveImageSrc?: (src: string) => string | null } = {}
): string {
  return sanitizeHtml(html, {
    allowedTags: [
      ...sanitizeHtml.defaults.allowedTags,
      'details', 'summary', 'img', 'input', 'button', 'mark', 'kbd', 's', 'u', 'sub', 'sup',
      // KaTeX layout and accessibility markup.
      'math', 'semantics', 'annotation', 'mrow', 'mi', 'mo', 'mn', 'mtext', 'mspace',
      'mfrac', 'msqrt', 'mroot', 'mstyle', 'mover', 'munder', 'munderover', 'msub', 'msup',
      'msubsup', 'mtable', 'mtr', 'mtd', 'mpadded', 'mphantom', 'menclose', 'svg', 'path'
    ],
    allowedAttributes: {
      '*': ['class', 'title', 'data-source-line'],
      a: ['href', 'target', 'rel', 'data-wikilink'],
      button: ['type', 'data-copy-code'],
      details: ['open'],
      col: ['width'],
      div: ['data-type', 'data-kind', 'data-latex', 'data-summary', 'data-code', 'data-mermaid'],
      h1: ['id'],
      h2: ['id'],
      h3: ['id'],
      h4: ['id'],
      h5: ['id'],
      h6: ['id'],
      img: ['src', 'alt', 'width', 'height', 'data-raw-src', 'data-align'],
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
    },
    allowedStyles: {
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
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesByTag: { img: ['http', 'https', 'data', 'vault-asset'] },
    allowProtocolRelative: false,
    transformTags: {
      a: (_tag, attrs) => {
        delete attrs.target
        if (/^(https?:\/\/|mailto:)/i.test(attrs.href ?? '')) {
          attrs.target = '_blank'
          attrs.rel = 'noopener noreferrer'
        }
        return { tagName: 'a', attribs: attrs }
      },
      img: (_tag, attrs) => {
        if (!['left', 'center', 'right'].includes(attrs['data-align'] || '')) delete attrs['data-align']
        if (attrs.src) {
          const raw = attrs.src.trim()
          const src = options.resolveImageSrc
            ? options.resolveImageSrc(raw)
            : options.vaultPreview ? previewImageSrc(raw) : raw
          if (
            !src ||
            (/^vault-asset:/i.test(src) && (!options.vaultPreview || !src.startsWith('vault-asset://vault/assets/'))) ||
            (/^data:/i.test(src) && !imageDataUrl.test(src))
          ) {
            delete attrs.src
          } else {
            attrs.src = src
          }
        }
        return { tagName: 'img', attribs: attrs }
      },
      button: sanitizeHtml.simpleTransform('button', { type: 'button' }),
      input: sanitizeHtml.simpleTransform('input', { type: 'checkbox' })
    }
  })
}
