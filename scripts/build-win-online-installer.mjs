#!/usr/bin/env node
/**
 * Compile the lightweight (~300 KB) MarkVault Windows online bootstrapper installer.
 *
 * It downloads the two Gitee 7z store volumes, verifies each part's SHA-256,
 * merges and unpacks the full setup-x64.exe inside an isolated temp directory,
 * verifies the final setup SHA-256, and launches the standard MarkVault wizard
 * (with automatic fallback to the GitHub single-file release if Gitee fails).
 *
 * Usage:
 *   node scripts/build-win-online-installer.mjs --checksums dist/SHA256SUMS.txt
 *   node scripts/build-win-online-installer.mjs --version 0.3.2 \
 *     --part1-sha256 <hex> --part2-sha256 <hex> --setup-sha256 <hex>
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const require = createRequire(import.meta.url)

function parseArgs(argv) {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  const opts = {
    version: pkg.version,
    giteeRepo: process.env.MARKVAULT_GITEE_REPO || 'losertangxuesong/mark-vault',
    githubRepo: process.env.MARKVAULT_GITHUB_REPO || 'loserkl/MarkVault',
    checksums: '',
    part1Sha256: '',
    part2Sha256: '',
    setupSha256: '',
    part1Mb: '75',
    part2Mb: '67',
    out: ''
  }

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${a}`)
      return argv[++i]
    }
    if (a === '--version') opts.version = next().replace(/^v/i, '')
    else if (a === '--gitee-repo') opts.giteeRepo = next()
    else if (a === '--github-repo') opts.githubRepo = next()
    else if (a === '--checksums') opts.checksums = next()
    else if (a === '--part1-sha256') opts.part1Sha256 = next()
    else if (a === '--part2-sha256') opts.part2Sha256 = next()
    else if (a === '--setup-sha256') opts.setupSha256 = next()
    else if (a === '--part1-mb') opts.part1Mb = next()
    else if (a === '--part2-mb') opts.part2Mb = next()
    else if (a === '--out') opts.out = next()
    else throw new Error(`Unknown argument: ${a}`)
  }

  return opts
}

function parseChecksumsFile(filePath, version) {
  const text = fs.readFileSync(filePath, 'utf8')
  const map = new Map()
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const match = line.match(/^([0-9a-fA-F]{64})\s+\*?(.+)$/)
    if (match) {
      map.set(path.basename(match[2].trim()), match[1].toLowerCase())
    }
  }
  const setupName = `MarkVault-${version}-setup-x64.exe`
  return {
    setupSha256: map.get(setupName) || '',
    part1Sha256: map.get(`${setupName}.7z.001`) || '',
    part2Sha256: map.get(`${setupName}.7z.002`) || ''
  }
}

function assertSha256(name, value) {
  if (!/^[0-9a-f]{64}$/i.test(value || '')) {
    throw new Error(`Invalid or missing SHA-256 for ${name}: "${value || ''}"`)
  }
  return value.toLowerCase()
}

function toViProductVersion(version) {
  const parts = version.split('-')[0].split('.').map((n) => Number.parseInt(n, 10) || 0)
  while (parts.length < 4) parts.push(0)
  return parts.slice(0, 4).join('.')
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const version = opts.version
  const tag = `v${version}`
  const setupFilename = `MarkVault-${version}-setup-x64.exe`
  const outFile = path.resolve(ROOT, opts.out || `dist/MarkVault-${version}-online-setup-x64.exe`)

  if (opts.checksums) {
    const parsed = parseChecksumsFile(path.resolve(ROOT, opts.checksums), version)
    if (!opts.setupSha256) opts.setupSha256 = parsed.setupSha256
    if (!opts.part1Sha256) opts.part1Sha256 = parsed.part1Sha256
    if (!opts.part2Sha256) opts.part2Sha256 = parsed.part2Sha256
  }

  const part1Sha256 = assertSha256('part1', opts.part1Sha256)
  const part2Sha256 = assertSha256('part2', opts.part2Sha256)
  const setupSha256 = assertSha256('setup', opts.setupSha256)

  const winTools = require('app-builder-lib/out/toolsets/windows')
  const { convertIcon } = require('app-builder-lib/out/util/iconConverter')
  const { getTemplatePath } = require('app-builder-lib/out/util/pathManager')

  const nsisBin = await winTools.getMakeNsisPath()
  const nsisPluginsRoot = await winTools.getNsisPluginsPath()
  const unicodePluginsDir = path.join(nsisPluginsRoot, 'x86-unicode')
  const ebIncludeDir = path.join(getTemplatePath('nsis'), 'include')

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-online-nsis-'))
  try {
    const iconOutDir = path.join(tmpDir, 'icon')
    fs.mkdirSync(iconOutDir, { recursive: true })
    const iconResult = await convertIcon({
      sources: ['build/icon.png'],
      fallbackSources: [],
      roots: [ROOT],
      format: 'ico',
      outDir: iconOutDir
    })
    if (iconResult.error || !iconResult.icons?.length) {
      throw new Error(`Failed to convert build/icon.png to .ico: ${iconResult.error || 'no icons'}`)
    }
    const iconFile = iconResult.icons[0].file

    const templatePath = path.join(ROOT, 'build', 'online-installer.nsi')
    const templateContent = fs
      .readFileSync(templatePath, 'utf8')
      .replace(/^\uFEFF/, '')
      .replace(/^\s*Unicode\s+true\s*$/gm, '')
    const scriptPath = path.join(tmpDir, 'online-installer.nsi')
    const fullScript = [
      'Unicode true',
      `!addplugindir /x86-unicode "${unicodePluginsDir}"`,
      `!addincludedir "${ebIncludeDir}"`,
      templateContent
    ].join('\n')
    fs.writeFileSync(scriptPath, fullScript, 'utf8')

    fs.mkdirSync(path.dirname(outFile), { recursive: true })

    const giteeBase = `https://gitee.com/${opts.giteeRepo}/releases/download/${tag}`
    const githubBase = `https://github.com/${opts.githubRepo}/releases/download/${tag}`

    const defines = [
      ['VERSION', version],
      ['VI_VERSION', toViProductVersion(version)],
      ['OUT_FILE', outFile],
      ['ICON_FILE', iconFile],
      ['SETUP_FILENAME', setupFilename],
      ['PART1_URL', `${giteeBase}/${setupFilename}.7z.001`],
      ['PART2_URL', `${giteeBase}/${setupFilename}.7z.002`],
      ['GITHUB_SETUP_URL', `${githubBase}/${setupFilename}`],
      ['PART1_SHA256', part1Sha256],
      ['PART2_SHA256', part2Sha256],
      ['SETUP_SHA256', setupSha256],
      ['PART1_MB', String(opts.part1Mb)],
      ['PART2_MB', String(opts.part2Mb)]
    ]

    const sw = process.platform === 'win32' ? '/' : '-'
    const args = [
      `${sw}WX`,
      `${sw}INPUTCHARSET`,
      'UTF8',
      ...defines.map(([k, v]) => `${sw}D${k}=${v}`),
      scriptPath
    ]

    const localeEnv =
      process.platform === 'win32'
        ? {}
        : {
            LANG: process.env.LANG || 'en_US.UTF-8',
            LC_CTYPE: process.platform === 'darwin' ? 'UTF-8' : process.env.LC_CTYPE || 'en_US.UTF-8'
          }

    execFileSync(nsisBin.path, args, {
      stdio: 'inherit',
      env: { ...process.env, ...localeEnv, ...(nsisBin.env || {}) }
    })

    const stat = fs.statSync(outFile)
    if (stat.size <= 0) {
      throw new Error(`Compiled online installer is empty: ${outFile}`)
    }
    const kb = (stat.size / 1024).toFixed(1)
    console.log(`\n[build-win-online-installer] Built ${path.relative(ROOT, outFile)} (${kb} KiB)`)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error('[build-win-online-installer] Error:', err?.message || err)
  process.exit(1)
})
