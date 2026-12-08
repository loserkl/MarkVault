import { spawn } from 'child_process'
import { createRequire } from 'module'
import path from 'path'

const require = createRequire(import.meta.url)
const env = { ...process.env }
// Ensure Electron GUI launches properly even when started from an Electron-based IDE terminal
delete env.ELECTRON_RUN_AS_NODE

const cliPackage = require.resolve('electron-vite/package.json')
const cli = path.resolve(path.dirname(cliPackage), require(cliPackage).bin['electron-vite'])

const child = spawn(process.execPath, [cli, 'dev', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env
})

child.on('error', (error) => {
  console.error(error.message)
  process.exitCode = 1
})
child.on('exit', (code) => {
  process.exit(code ?? 0)
})
