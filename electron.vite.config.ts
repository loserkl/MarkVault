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
          index: resolve('src/main/index.ts'),
          syncWorker: resolve('src/main/sync/syncWorker.ts')
        }
      }
    },
    resolve: {
      alias: {
        '@shared': resolve('src/shared')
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
              norm.includes('/node_modules/scheduler/')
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
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@shared': resolve('src/shared')
      }
    },
    plugins: [react(), {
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
              "img-src 'self' vault-asset: capture-frame: data: blob: http: https:",
              "font-src 'self' data:",
              "connect-src 'self' capture-frame:",
              "frame-src https: http://localhost:* http://127.0.0.1:*",
              "base-uri 'none'",
              "form-action 'none'"
            ].join('; ')
          },
          injectTo: 'head-prepend'
        }]
      }
    }]
  }
})
