// 用 Electron 的 Node 运行测试，保持原生 SQLite 模块的 ABI 一致。
import { spawn } from 'child_process'
import { createRequire } from 'module'
import path from 'path'

const require = createRequire(import.meta.url)
const electronPath = require('electron')
const vitestEntry = path.resolve(process.cwd(), 'node_modules/vitest/vitest.mjs')

const child = spawn(electronPath, [vitestEntry, 'run', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1'
  }
})

child.on('exit', (code) => {
  process.exit(code ?? 1)
})
