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
          manualChunks: {
            'vendor-tiptap': [
              '@tiptap/core',
              '@tiptap/react',
              '@tiptap/starter-kit',
              '@tiptap/pm/state',
              '@tiptap/pm/view',
              '@tiptap/pm/model',
              '@tiptap/extension-highlight',
              '@tiptap/extension-image',
              '@tiptap/extension-table',
              '@tiptap/extension-task-list',
              '@tiptap/extension-task-item'
            ],
            'vendor-codemirror': [
              '@codemirror/state',
              '@codemirror/view',
              '@codemirror/commands',
              '@codemirror/search',
              '@codemirror/lang-markdown',
              '@codemirror/language'
            ],
            'vendor-katex': ['katex'],
            'vendor-markdown': ['markdown-it', 'markdown-it-task-lists', 'sanitize-html']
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
