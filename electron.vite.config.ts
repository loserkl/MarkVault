import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      minify: 'esbuild',
      rollupOptions: {
        input: {
          bootstrap: resolve('src/main/bootstrap.ts'),
          index: resolve('src/main/index.ts'),
          syncWorker: resolve('src/main/sync/syncWorker.ts'),
          smartLedgerService: resolve('src/main/plugins/smartLedgerService.ts'),
          universalBoxService: resolve('src/main/plugins/universalBoxService.ts'),
          fileShelfService: resolve('src/main/plugins/fileShelfService.ts'),
          stickyNotesService: resolve('src/main/plugins/stickyNotesService.ts'),
          screenRulerService: resolve('src/main/plugins/screenRulerService.ts'),
          windowManagerService: resolve('src/main/plugins/windowManagerService.ts'),
          keepAwakeService: resolve('src/main/plugins/keepAwakeService.ts'),
          fileShelfZipWorker: resolve('src/main/plugins/fileShelfZipWorker.ts'),
          diskAnalyzerWorker: resolve('src/main/plugins/diskAnalyzerWorker.ts')
        }
      }
    },
    resolve: {
      alias: {
        '@shared': resolve('src/shared'),
        // Use Node CJS build of fflate (pulled in by docx) so Rollup emits clean CJS without ESM worker URL shims
        fflate: resolve('node_modules/fflate/lib/node.cjs'),
        // Use CJS build of turndown so Rollup bundles @mixmark-io/domino instead of leaving an unbundled require() in turndown.es.js
        turndown: resolve('node_modules/turndown/lib/turndown.cjs.js')
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      minify: 'esbuild'
    },
    resolve: {
      alias: {
        '@shared': resolve('src/shared')
      }
    }
  },
  renderer: {
    build: {
      minify: 'esbuild',
      rollupOptions: {
        output: {
          manualChunks(id) {
            const norm = id.replace(/\\/g, '/')
            if (
              norm.includes('commonjsHelpers') ||
              norm.includes('/node_modules/react/') ||
              norm.includes('/node_modules/react-dom/') ||
              norm.includes('/node_modules/scheduler/') ||
              // Decouple tiny shared keymap/DOM helpers from vendor-tiptap so Split-mode (CodeMirror)
              // never force-loads the 474 KB Tiptap chunk just to read 3 KB of w3c-keyname.
              norm.includes('/node_modules/w3c-keyname/') ||
              norm.includes('/node_modules/crelt/') ||
              norm.includes('/node_modules/style-mod/')
            ) {
              return 'vendor-react'
            }
            if (norm.includes('/node_modules/@tiptap/') || norm.includes('/node_modules/prosemirror-')) {
              return 'vendor-tiptap'
            }
            if (norm.includes('/node_modules/lowlight/') || norm.includes('/node_modules/highlight.js/')) {
              return 'vendor-highlight'
            }
            if (norm.includes('/node_modules/@codemirror/') || norm.includes('/node_modules/@lezer/')) {
              return 'vendor-codemirror'
            }
            if (norm.includes('/node_modules/katex/')) {
              return 'vendor-katex'
            }
            if (
              norm.includes('/node_modules/markdown-it/') ||
              norm.includes('/node_modules/markdown-it-task-lists/') ||
              norm.includes('/node_modules/sanitize-html/')
            ) {
              return 'vendor-markdown'
            }
            return undefined
          }
        }
      }
    },
    resolve: {
      dedupe: ['katex', 'highlight.js'],
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@shared': resolve('src/shared'),
        // Deduplicate katex and highlight.js so nested dependency copies are never double-bundled
        katex: resolve('node_modules/katex'),
        'highlight.js': resolve('node_modules/highlight.js')
      }
    },
    plugins: [
      react(),
      {
        name: 'markvault-katex-woff2-only',
        apply: 'build',
        enforce: 'pre',
        transform(code, id) {
          // Electron Chromium natively supports woff2; strip 40 legacy .woff/.ttf fallback fonts (~800 KB)
          const cleanId = id.split('?', 1)[0].replace(/\\/g, '/')
          if (cleanId.endsWith('/katex/dist/katex.min.css')) {
            return code
              .replace(/,url\([^)]+\.woff\)\s*format\(["']woff["']\)/g, '')
              .replace(/,url\([^)]+\.ttf\)\s*format\(["']truetype["']\)/g, '')
          }
          return null
        }
      },
      {
        name: 'markvault-renderer-csp',
        apply: 'build',
        transformIndexHtml() {
          return [{
            tag: 'meta',
            attrs: {
              'http-equiv': 'Content-Security-Policy',
              content: [
                "default-src 'none'",
                "script-src 'self'",
                "style-src 'self' 'unsafe-inline'",
                "img-src 'self' vault-asset: app-bg: capture-frame: data: blob: http: https:",
                "font-src 'self' data:",
                "connect-src 'self' capture-frame:",
                "frame-src mv-offline-app: https: http:",
                "base-uri 'none'",
                "form-action 'none'"
              ].join('; ')
            },
            injectTo: 'head-prepend'
          }]
        }
      }
    ]
  }
})
