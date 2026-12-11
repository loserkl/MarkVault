// 分别编译 arm64 和 x86_64，再合成通用 OCR 程序。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
if (process.platform !== 'darwin') process.exit(0)

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = path.join(root, 'native/macos/markvault-ocr.swift')
const output = path.join(root, 'build/mac/markvault-ocr')
if (fs.existsSync(output) && fs.statSync(output).mtimeMs >= fs.statSync(source).mtimeMs) process.exit(0)
fs.mkdirSync(path.dirname(output), { recursive: true })
const targets = ['arm64', 'x86_64']
const products = targets.map(arch => output + '.' + arch)
const moduleCache = fs.mkdtempSync(path.join(os.tmpdir(), 'markvault-ocr-build-'))
try {
  for (const [index, arch] of targets.entries()) {
    execFileSync('swiftc', ['-O', '-module-cache-path', moduleCache, '-target', arch + '-apple-macos12.0', '-framework', 'Vision', '-framework', 'ImageIO', source, '-o', products[index]], { stdio: 'inherit' })
  }
  execFileSync('lipo', ['-create', ...products, '-output', output], { stdio: 'inherit' })
  fs.chmodSync(output, 0o755)
} finally {
  for (const product of products) fs.rmSync(product, { force: true })
  fs.rmSync(moduleCache, { recursive: true, force: true })
}
