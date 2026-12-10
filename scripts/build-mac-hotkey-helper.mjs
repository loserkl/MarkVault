#!/usr/bin/env node
import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')

if (process.platform !== 'darwin') {
  console.log('[hotkey-helper] Non-macOS platform detected; skipping macOS CGEventTap helper build.')
  process.exit(0)
}

const srcFile = path.join(root, 'native', 'macos', 'markvault-hotkey-tap.swift')
const outDir = path.join(root, 'build', 'mac')
const outBin = path.join(outDir, 'markvault-hotkey-tap')

if (!fs.existsSync(srcFile)) {
  console.error(`[hotkey-helper] Missing Swift source: ${srcFile}`)
  process.exit(1)
}

fs.mkdirSync(outDir, { recursive: true })

// Skip recompile when binary is already newer than source
if (fs.existsSync(outBin)) {
  const srcStat = fs.statSync(srcFile)
  const binStat = fs.statSync(outBin)
  if (binStat.mtimeMs >= srcStat.mtimeMs && binStat.size > 0) {
    console.log(`[hotkey-helper] Up to date: ${path.relative(root, outBin)}`)
    process.exit(0)
  }
}

console.log('[hotkey-helper] Compiling macOS CGEventTap helper with swiftc...')
execFileSync(
  'swiftc',
  [
    '-O',
    '-framework',
    'AppKit',
    '-framework',
    'CoreGraphics',
    '-framework',
    'ApplicationServices',
    srcFile,
    '-o',
    outBin
  ],
  { stdio: 'inherit' }
)
fs.chmodSync(outBin, 0o755)
console.log(`[hotkey-helper] Built: ${path.relative(root, outBin)}`)
