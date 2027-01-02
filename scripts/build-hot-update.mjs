#!/usr/bin/env node
/**
 * Build, zip, Ed25519-sign, and optionally publish a ~4 MB MarkVault hot-update bundle.
 *
 * Usage:
 *   npm run release:hot -- --version 0.2.1 --notes "修复若干问题，优化编辑器体验"
 *   npm run release:hot -- --skip-build --notes "测试打包"
 *   GITEE_TOKEN=xxxx npm run release:hot -- --version 0.2.1 --notes "新功能上线" --publish
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const OUT_DIR = path.join(ROOT, 'out')
const RELEASE_DIR = path.join(ROOT, 'release-hot')
const PACKAGE_JSON_PATH = path.join(ROOT, 'package.json')
const UPDATE_CONFIG_PATH = path.join(ROOT, 'src/shared/updateConfig.ts')
const DEFAULT_KEY_PATH = path.join(os.homedir(), '.markvault-release', 'update-private.pem')

// CRC-32 lookup table (IEEE 802.3)
const CRC_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  }
  CRC_TABLE[i] = c >>> 0
}

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function createZipBuffer(entries) {
  const localParts = []
  const centralParts = []
  let offset = 0

  for (const entry of entries) {
    const name = entry.name.replace(/\\/g, '/').replace(/^\/+/, '')
    const nameBuf = Buffer.from(name, 'utf8')
    const rawData = entry.data
    const compressed = zlib.deflateRawSync(rawData, { level: 9 })
    const useDeflate = compressed.length < rawData.length
    const method = useDeflate ? 8 : 0
    const body = useDeflate ? compressed : rawData
    const crc = crc32(rawData)

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(20, 4)
    localHeader.writeUInt16LE(0x0800, 6)
    localHeader.writeUInt16LE(method, 8)
    localHeader.writeUInt16LE(0, 10)
    localHeader.writeUInt16LE(0, 12)
    localHeader.writeUInt32LE(crc, 14)
    localHeader.writeUInt32LE(body.length, 18)
    localHeader.writeUInt32LE(rawData.length, 22)
    localHeader.writeUInt16LE(nameBuf.length, 26)
    localHeader.writeUInt16LE(0, 28)
    localParts.push(localHeader, nameBuf, body)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE(20, 4)
    centralHeader.writeUInt16LE(20, 6)
    centralHeader.writeUInt16LE(0x0800, 8)
    centralHeader.writeUInt16LE(method, 10)
    centralHeader.writeUInt16LE(0, 12)
    centralHeader.writeUInt16LE(0, 14)
    centralHeader.writeUInt32LE(crc, 16)
    centralHeader.writeUInt32LE(body.length, 20)
    centralHeader.writeUInt32LE(rawData.length, 24)
    centralHeader.writeUInt16LE(nameBuf.length, 28)
    centralHeader.writeUInt16LE(0, 30)
    centralHeader.writeUInt16LE(0, 32)
    centralHeader.writeUInt16LE(0, 34)
    centralHeader.writeUInt16LE(0, 36)
    centralHeader.writeUInt32LE(0, 38)
    centralHeader.writeUInt32LE(offset, 42)
    centralParts.push(centralHeader, nameBuf)

    offset += localHeader.length + nameBuf.length + body.length
  }

  const centralDirSize = centralParts.reduce((sum, b) => sum + b.length, 0)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralDirSize, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, ...centralParts, eocd])
}

function parseArgs(argv) {
  const args = {
    version: '',
    notes: '',
    notesFile: '',
    key: process.env.MARKVAULT_UPDATE_PRIVATE_KEY || DEFAULT_KEY_PATH,
    repo: process.env.MARKVAULT_GITEE_REPO || 'losertangxuesong/mark-vault',
    baseUrl: '',
    skipBuild: false,
    publish: false
  }
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]
    if (token === '--version' && argv[i + 1]) args.version = argv[++i]
    else if (token === '--notes' && argv[i + 1]) args.notes = argv[++i]
    else if (token === '--notes-file' && argv[i + 1]) args.notesFile = argv[++i]
    else if (token === '--key' && argv[i + 1]) args.key = argv[++i]
    else if (token === '--repo' && argv[i + 1]) args.repo = argv[++i]
    else if (token === '--base-url' && argv[i + 1]) args.baseUrl = argv[++i]
    else if (token === '--skip-build') args.skipBuild = true
    else if (token === '--publish') args.publish = true
    else if (token === '-h' || token === '--help') {
      console.log(`MarkVault 热更新打包与签名脚本

用法:
  npm run release:hot -- [选项]

选项:
  --version <x.y.z>    指定发版版本号（会自动更新 package.json；留空则使用当前版本）
  --notes "<说明>"     更新日志（在设置页更新提示中展示）
  --notes-file <路径>  从文件读取多行更新日志
  --key <路径>         Ed25519 私钥路径（默认 ~/.markvault-release/update-private.pem）
  --base-url <URL>     自定义热更新包下载目录前缀（默认 Gitee Releases）
  --repo <owner/repo>  Gitee 仓库（默认 losertangxuesong/mark-vault）
  --skip-build         跳过 npm run build，直接打包现有 out/
  --publish            使用环境变量 GITEE_TOKEN 自动发布至 Gitee Releases
`)
      process.exit(0)
    }
  }
  return args
}

function normalizeSemver(raw) {
  return String(raw || '').trim().replace(/^v/i, '')
}

function readUpdateConfigConstants() {
  const src = fs.readFileSync(UPDATE_CONFIG_PATH, 'utf8')
  const abiMatch = src.match(/CURRENT_RUNTIME_ABI\s*=\s*['"]([^'"]+)['"]/)
  const pubKeyMatch = src.match(/UPDATE_PUBLIC_KEY_PEM\s*=\s*`([\s\S]*?)`/)
  const manifestNameMatch = src.match(/UPDATE_MANIFEST_FILENAME\s*=\s*['"]([^'"]+)['"]/)
  if (!abiMatch || !pubKeyMatch || !manifestNameMatch) {
    throw new Error(`无法从 ${UPDATE_CONFIG_PATH} 解析运行时 ABI 或公钥`)
  }
  return {
    runtimeAbi: abiMatch[1],
    publicKeyPem: pubKeyMatch[1].trim(),
    manifestFilename: manifestNameMatch[1]
  }
}

function walkOutEntries(baseDir, subDirs) {
  const entries = []
  const walk = (dir) => {
    const dirents = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    for (const d of dirents) {
      if (d.name === '.DS_Store') continue
      const full = path.join(dir, d.name)
      if (d.isDirectory()) {
        walk(full)
      } else if (d.isFile()) {
        const rel = path.relative(baseDir, full).replace(/\\/g, '/')
        entries.push({ name: rel, data: fs.readFileSync(full) })
      }
    }
  }
  for (const sub of subDirs) {
    const target = path.join(baseDir, sub)
    if (!fs.existsSync(target)) {
      throw new Error(`构建产物目录缺失: ${target}`)
    }
    walk(target)
  }
  return entries
}

function buildSignaturePayload({ version, runtimeAbi, fileName, sha256, sizeBytes }) {
  return [
    'markvault-hot-update-v1',
    normalizeSemver(version),
    runtimeAbi.trim(),
    fileName.trim(),
    sha256.trim().toLowerCase(),
    String(sizeBytes)
  ].join('\n')
}

function formatMiB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`
}

async function publishToGitee({ repo, version, notes, zipPath, manifestPath }) {
  const token = (process.env.GITEE_TOKEN || '').trim()
  if (!token) {
    throw new Error('使用 --publish 需要先设置环境变量 GITEE_TOKEN（Gitee 私人令牌）')
  }
  const [owner, repoName] = repo.split('/')
  if (!owner || !repoName) {
    throw new Error(`无效的 Gitee 仓库格式: ${repo}（应为 owner/repo）`)
  }

  const tagName = `v${version}`
  const apiBase = `https://gitee.com/api/v5/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}`

  // 1. Check if release already exists for tag
  let releaseId = null
  const existingRes = await fetch(
    `${apiBase}/releases/tags/${encodeURIComponent(tagName)}?access_token=${encodeURIComponent(token)}`
  )
  if (existingRes.ok) {
    const existing = await existingRes.json()
    releaseId = existing.id
    console.log(`↻ 发现已有 Gitee Release ${tagName} (id=${releaseId})，将更新并覆盖附件…`)
  } else {
    const createRes = await fetch(`${apiBase}/releases`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        access_token: token,
        tag_name: tagName,
        name: `MarkVault ${tagName}`,
        body: notes || `MarkVault ${tagName} 热更新版本`,
        target_commitish: 'main',
        prerelease: false
      })
    })
    if (!createRes.ok) {
      const detail = await createRes.text()
      throw new Error(`创建 Gitee Release 失败 (HTTP ${createRes.status}): ${detail}`)
    }
    const created = await createRes.json()
    releaseId = created.id
    console.log(`✓ 已创建 Gitee Release ${tagName} (id=${releaseId})`)
  }

  // 2. Remove previous assets with the same name (if re-publishing)
  const attachListRes = await fetch(
    `${apiBase}/releases/${releaseId}/attach_files?access_token=${encodeURIComponent(token)}&page=1&per_page=100`
  )
  const existingFiles = attachListRes.ok ? await attachListRes.json() : []

  const uploadFile = async (filePath) => {
    const fileName = path.basename(filePath)
    if (Array.isArray(existingFiles)) {
      for (const item of existingFiles) {
        if (item?.name === fileName && item?.id) {
          await fetch(
            `${apiBase}/releases/${releaseId}/attach_files/${item.id}?access_token=${encodeURIComponent(token)}`,
            { method: 'DELETE' }
          )
        }
      }
    }
    const form = new FormData()
    form.append('access_token', token)
    form.append('file', new Blob([fs.readFileSync(filePath)]), fileName)
    const uploadRes = await fetch(`${apiBase}/releases/${releaseId}/attach_files`, {
      method: 'POST',
      body: form
    })
    if (!uploadRes.ok) {
      const detail = await uploadRes.text()
      throw new Error(`上传附件 ${fileName} 失败 (HTTP ${uploadRes.status}): ${detail}`)
    }
    console.log(`✓ 已上传附件: ${fileName}`)
  }

  await uploadFile(zipPath)
  await uploadFile(manifestPath)
  console.log(`\n🎉 已发布至 Gitee Releases: https://gitee.com/${repo}/releases/tag/${tagName}`)
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const { runtimeAbi, publicKeyPem, manifestFilename } = readUpdateConfigConstants()

  // 1. Resolve / optionally bump package.json version
  const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON_PATH, 'utf8'))
  let version = normalizeSemver(args.version || pkg.version)
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`无效的版本号: ${version}（示例: 0.2.1）`)
  }
  if (args.version && normalizeSemver(pkg.version) !== version) {
    pkg.version = version
    fs.writeFileSync(PACKAGE_JSON_PATH, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8')
    console.log(`✓ 已将 package.json 版本号更新为 ${version}`)
  }

  // 2. Resolve private key
  const keyPath = path.resolve(args.key)
  if (!fs.existsSync(keyPath)) {
    throw new Error(
      `找不到热更新签名私钥: ${keyPath}\n请检查 ~/.markvault-release/update-private.pem 或通过 --key / MARKVAULT_UPDATE_PRIVATE_KEY 指定`
    )
  }
  const privateKeyPem = fs.readFileSync(keyPath, 'utf8')

  // 3. Build app bundles unless --skip-build
  if (!args.skipBuild) {
    console.log('▶ 正在执行 npm run build…')
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm'
    const res = spawnSync(npmCmd, ['run', 'build'], {
      cwd: ROOT,
      stdio: 'inherit',
      shell: process.platform === 'win32'
    })
    if (res.status !== 0) {
      throw new Error(`npm run build 失败 (exit ${res.status})`)
    }
  }

  // 4. Pack out/{main,preload,renderer} into a clean ZIP
  const entries = walkOutEntries(OUT_DIR, ['main', 'preload', 'renderer'])
  const entryNames = new Set(entries.map((e) => e.name))
  for (const required of ['main/index.js', 'main/syncWorker.js', 'preload/index.js', 'renderer/index.html']) {
    if (!entryNames.has(required)) {
      throw new Error(`构建产物缺少关键入口文件: out/${required}`)
    }
  }

  const fileName = `markvault-hot-${version}.zip`
  const zipBuffer = createZipBuffer(entries)
  const sha256 = crypto.createHash('sha256').update(zipBuffer).digest('hex')
  const sizeBytes = zipBuffer.length

  // 5. Sign canonical payload with Ed25519 and immediately self-verify against embedded public key
  const payload = buildSignaturePayload({ version, runtimeAbi, fileName, sha256, sizeBytes })
  const signature = crypto.sign(null, Buffer.from(payload, 'utf8'), privateKeyPem).toString('base64')
  const verified = crypto.verify(
    null,
    Buffer.from(payload, 'utf8'),
    publicKeyPem,
    Buffer.from(signature, 'base64')
  )
  if (!verified) {
    throw new Error('Ed25519 私钥与 src/shared/updateConfig.ts 中内置公钥不匹配，已中止打包！')
  }

  // 6. Resolve release notes
  let notes = args.notes
  if (!notes && args.notesFile) {
    notes = fs.readFileSync(path.resolve(args.notesFile), 'utf8').trim()
  }
  if (!notes) {
    try {
      notes = execFileSync('git', ['log', '-1', '--pretty=%s'], { cwd: ROOT, encoding: 'utf8' }).trim()
    } catch {
      notes = '体验优化与问题修复'
    }
  }

  const releasePageUrl = `https://gitee.com/${args.repo}/releases`
  const baseUrl = (args.baseUrl || `https://gitee.com/${args.repo}/releases/download/v${version}`).replace(
    /\/+$/,
    ''
  )

  const manifest = {
    schemaVersion: 1,
    version,
    runtimeAbi,
    publishedAt: new Date().toISOString(),
    notes,
    bundle: {
      fileName,
      url: `${baseUrl}/${fileName}`,
      sha256,
      sizeBytes,
      signature
    },
    fullDownloads: {
      releasePageUrl
    }
  }

  fs.mkdirSync(RELEASE_DIR, { recursive: true })
  const zipPath = path.join(RELEASE_DIR, fileName)
  const manifestPath = path.join(RELEASE_DIR, manifestFilename)
  fs.writeFileSync(zipPath, zipBuffer)
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')

  console.log('\n══════════════════════════════════════════════════')
  console.log(`✅ MarkVault v${version} 热更新包已生成并完成签名自检`)
  console.log(`   Runtime ABI : ${runtimeAbi}`)
  console.log(`   文件数量    : ${entries.length} 个`)
  console.log(`   热更新包    : ${path.relative(ROOT, zipPath)} (${formatMiB(sizeBytes)})`)
  console.log(`   清单文件    : ${path.relative(ROOT, manifestPath)}`)
  console.log(`   SHA-256     : ${sha256}`)
  console.log('══════════════════════════════════════════════════')

  if (args.publish) {
    await publishToGitee({ repo: args.repo, version, notes, zipPath, manifestPath })
  } else {
    console.log('\n下一步发版方式（任选其一）：')
    console.log(`  1. 自动发布: GITEE_TOKEN=<你的令牌> npm run release:hot -- --skip-build --publish`)
    console.log(`  2. 手动上传: 在 ${releasePageUrl} 新建标签 v${version}，上传上述 2 个文件即可。`)
  }
}

main().catch((err) => {
  console.error(`\n❌ 热更新打包失败: ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})
