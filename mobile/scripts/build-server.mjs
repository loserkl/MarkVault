import esbuild from 'esbuild'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')

await esbuild.build({
  entryPoints: [path.resolve(root, 'server/index.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: path.resolve(root, 'dist/server/index.mjs'),
  external: ['better-sqlite3', 'web-push', 'qrcode'],
  sourcemap: true,
  banner: {
    js: `import { createRequire as __mvCreateRequire } from 'node:module';\nconst require = __mvCreateRequire(import.meta.url);`
  },
  alias: {
    '@shared': path.resolve(root, '../src/shared'),
    '@core': path.resolve(root, '../src/main/core'),
    '@sync': path.resolve(root, '../src/main/sync')
  }
})

console.log('[markvault-mobile] Server bundle built -> dist/server/index.mjs')
