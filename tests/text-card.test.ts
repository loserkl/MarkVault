import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { extractZipBufferSafely } from '../src/main/core/zipArchive'
import { TextCardZip } from '../src/main/plugins/textCardZip'
import { layoutCard, parseCardBlock } from '../src/shared/textCardLayout'
import { initialCard, cardWidth } from '../src/shared/textCardTemplates'
const measure = (s: string) => Array.from(s).length * 10
it('wraps mixed text, long URLs and emoji without splitting graphemes', () => {
  const text = '中文 MarkVault https://example.com/' + 'a'.repeat(200) + '👩‍💻'.repeat(80)
  const lines = layoutCard({ ...initialCard, text }, measure).flatMap((p) => p.lines)
  expect(lines.every((line) => line.width <= cardWidth - 2 * initialCard.margin)).toBe(true)
  expect(
    lines
      .flatMap((l) => l.runs)
      .map((r) => r.text)
      .join('')
  ).toBe(text)
  expect(lines.some((l) => l.runs[0].text.endsWith('👩'))).toBe(false)
})
it('parses markdown blocks and inline strong', () => {
  expect(parseCardBlock('> **世界**')).toEqual({ kind: 'quote', runs: [{ bold: true, text: '世界' }] })
  expect(parseCardBlock('- 事项').kind).toBe('list')
  expect(parseCardBlock('---').kind).toBe('rule')
})
it('preserves all lines when paginating 3:4', () => {
  const text = Array.from({ length: 175 }, (_, i) => String(i) + '。').join('\n')
  const pages = layoutCard({ ...initialCard, ratio: '3:4', text }, measure)
  expect(pages.length).toBeGreaterThan(5)
  expect(pages.every((p) => p.height === 800)).toBe(true)
  expect(
    pages
      .flatMap((p) => p.lines)
      .map((l) => l.runs[0].text)
      .join('\n')
  ).toBe(text)
})

it('routes attachment writes through the same confirmed insertion channel as text writes', () => {
  const source = fs.readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8')
  const block = source.match(/pluginWriteback\.insertMarkdownWithAttachments\(\{[\s\S]*?\n {6}\}\)/)?.[0]
  expect(block).toMatch(/sendToRenderer:\s*sendConfirmedInsertToMainWindow\b/)
  expect(block).not.toContain('plugin:insert-text')
})

describe('text card ZIP export', () => {
  let root: string
  const png = () => Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a3sAAAAASUVORK5CYII=', 'base64')
  function setup(script: string) {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-card-'))
    const worker = path.join(root, 'worker.cjs')
    fs.writeFileSync(worker, script)
    return { service: new TextCardZip(worker), target: path.join(root, 'export.zip') }
  }
  afterEach(() => {
    if (root) fs.rmSync(root, { recursive: true, force: true })
  })

  it('runs the actual shared worker and preserves page order and byte slices without a prior build', async () => {
    const resolve = createRequire(import.meta.url).resolve
    const { service, target } = setup([
      'const ts = require(' + JSON.stringify(resolve('typescript')) + ')',
      'require.extensions[".ts"] = (mod, file) => mod._compile(ts.transpileModule(',
      '  require("node:fs").readFileSync(file, "utf8"),',
      '  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }',
      ').outputText, file)',
      'require(' + JSON.stringify(resolve('../src/main/plugins/fileShelfZipWorker.ts')) + ')'
    ].join('\n'))
    const page = new Uint8Array(png())
    await service.save([png(), page], target)
    expect(page.byteLength).toBe(0)
    expect(service.active).toBe(false)
    expect(fs.readdirSync(root).sort()).toEqual(['export.zip', 'worker.cjs'])
    const dest = path.join(root, 'extracted')
    expect(extractZipBufferSafely(fs.readFileSync(target), dest)).toEqual(['001.png', '002.png'])
    for (const name of ['001.png', '002.png']) expect(fs.readFileSync(path.join(dest, name))).toEqual(png())
  })

  it('rejects invalid data and oversized exports before starting a worker', async () => {
    const { service, target } = setup('')
    await expect(service.save([], target)).rejects.toThrow('500')
    await expect(service.save(Array(501).fill(png()), target)).rejects.toThrow('500')
    await expect(service.save([new Uint8Array(1024)], target)).rejects.toThrow('PNG')
    const large = new Uint8Array(1024 * 1024)
    large.set(png())
    await expect(service.save(Array(129).fill(large), target)).rejects.toThrow('128 MiB')
    await expect(service.save([png()], 'relative.zip')).rejects.toThrow('路径')
    await expect(service.save([png()], root)).rejects.toThrow('普通文件')
    expect(service.active).toBe(false)
    expect(fs.readdirSync(root)).toEqual(['worker.cjs'])
  })

  const writeTemp = 'const { workerData, parentPort } = require("node:worker_threads");' +
    'require("node:fs").writeFileSync(workerData.tmp, "archive");'
  it('cancels a pending job on disable and refuses concurrent requests', async () => {
    const { service, target } = setup(writeTemp + 'setInterval(() => {}, 1000)')
    const pending = service.save([png()], target)
    expect(service.active).toBe(true)
    await expect(service.save([png()], target)).rejects.toThrow('正在打包')
    service.disable()
    expect(service.active).toBe(false)
    await expect(pending).rejects.toThrow('中止')
    expect(fs.readdirSync(root)).toEqual(['worker.cjs'])
  })

  it('retains the confirmed target and removes partial files when the worker fails', async () => {
    const { service, target } = setup(writeTemp + 'throw new Error("failed")')
    fs.writeFileSync(target, 'original')
    await expect(service.save([png()], target)).rejects.toThrow('failed')
    expect(service.active).toBe(false)
    expect(fs.readFileSync(target, 'utf8')).toBe('original')
    expect(fs.readdirSync(root).sort()).toEqual(['export.zip', 'worker.cjs'])
  })

  it('only replaces an unchanged destination confirmed by the save dialog', async () => {
    const { service, target } = setup(writeTemp + 'parentPort.postMessage({ ok: true })')
    const pending = service.save([png()], target)
    fs.writeFileSync(target, 'arrived during export')
    await expect(pending).rejects.toThrow('已变化')
    const next = service.save([png()], target)
    fs.writeFileSync(target, 'changed')
    await expect(next).rejects.toThrow('已变化')
    expect(fs.readFileSync(target, 'utf8')).toBe('changed')
    await service.save([png()], target)
    expect(fs.readFileSync(target, 'utf8')).toBe('archive')
    expect(fs.readdirSync(root).sort()).toEqual(['export.zip', 'worker.cjs'])
  })
})
