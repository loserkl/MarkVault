// Match both macOS release architectures while keeping a single app resource.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'darwin') process.exit(0)

const script = fileURLToPath(import.meta.url)
const root = path.resolve(path.dirname(script), '..')
const source = path.join(root, 'native/macos/markvault-window-mgr.swift')
const output = path.join(root, 'build/mac/markvault-window-mgr')
const existing = fs.statSync(output, { throwIfNoEntry: false })
if (existing?.size && existing.mtimeMs >= Math.max(fs.statSync(source).mtimeMs, fs.statSync(script).mtimeMs)) {
  process.exit(0)
}
fs.mkdirSync(path.dirname(output), { recursive: true })
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'markvault-window-mgr-'))
try {
  const products = ['arm64', 'x86_64'].map(arch => {
    const product = path.join(temp, arch)
    execFileSync('swiftc', [
      '-O', '-module-cache-path', path.join(temp, 'cache'), '-target', arch + '-apple-macos12.0',
      '-framework', 'AppKit', '-framework', 'ApplicationServices', source, '-o', product
    ], { stdio: 'inherit' })
    return product
  })
  execFileSync('lipo', ['-create', ...products, '-output', output], { stdio: 'inherit' })
  fs.chmodSync(output, 0o755)
} finally {
  fs.rmSync(temp, { recursive: true, force: true })
}
