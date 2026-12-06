import { spawn } from 'child_process'
import path from 'path'

const env = { ...process.env }
// Ensure Electron GUI launches properly even when started from an Electron-based IDE terminal
delete env.ELECTRON_RUN_AS_NODE

const bin = path.resolve(
  process.cwd(),
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'electron-vite.cmd' : 'electron-vite'
)

const child = spawn(bin, ['dev', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env,
  shell: process.platform === 'win32'
})

child.on('exit', (code) => {
  process.exit(code ?? 0)
})
