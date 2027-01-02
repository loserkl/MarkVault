#!/usr/bin/env node
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'

const scriptFile = fileURLToPath(import.meta.url)
const __dirname = path.dirname(scriptFile)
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

// Skip recompile when binary is already newer than both source and this build script
const existing = fs.statSync(outBin, { throwIfNoEntry: false })
if (
  existing?.size &&
  existing.mtimeMs >= Math.max(fs.statSync(srcFile).mtimeMs, fs.statSync(scriptFile).mtimeMs)
) {
  console.log(`[hotkey-helper] Up to date: ${path.relative(root, outBin)}`)
  process.exit(0)
}

console.log('[hotkey-helper] Compiling universal (arm64 + x86_64) macOS CGEventTap helper...')
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'markvault-hotkey-tap-'))
try {
  const products = ['arm64', 'x86_64'].map((arch) => {
    const product = path.join(tempDir, arch)
    execFileSync(
      'swiftc',
      [
        '-O',
        '-module-cache-path',
        path.join(tempDir, 'cache'),
        '-target',
        `${arch}-apple-macos12.0`,
        '-framework',
        'AppKit',
        '-framework',
        'CoreGraphics',
        '-framework',
        'ApplicationServices',
        srcFile,
        '-o',
        product
      ],
      { stdio: 'inherit' }
    )
    return product
  })
  execFileSync('lipo', ['-create', ...products, '-output', outBin], { stdio: 'inherit' })
  fs.chmodSync(outBin, 0o755)
  console.log(`[hotkey-helper] Built universal binary: ${path.relative(root, outBin)}`)
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true })
}
