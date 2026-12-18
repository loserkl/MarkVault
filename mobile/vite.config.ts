import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  base: './',
  root: path.resolve(__dirname, 'web'),
  publicDir: path.resolve(__dirname, 'web/public'),
  plugins: [react()],
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, '../src/shared')
    }
  },
  build: {
    outDir: path.resolve(__dirname, 'dist/web'),
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'lucide-react'],
          markdown: ['markdown-it', 'sanitize-html'],
          highlight: ['highlight.js'],
          katex: ['katex'],
          sqlite: ['sql.js']
        }
      }
    }
  },
  server: {
    host: '0.0.0.0',
    port: 5178,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3789',
        changeOrigin: true
      }
    }
  }
})
