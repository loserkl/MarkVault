import crypto from 'node:crypto'
import fs from 'node:fs'
import Module from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildUpdateSignaturePayload,
  compareSemver,
  normalizeSemver,
  type AppUpdateManifest
} from '../src/shared/updateTypes'
import { createZipBuffer, extractZipBufferSafely } from '../src/main/core/zipArchive'
import {
  getBundleDir,
  installVerifiedHotBundle,
  markHotBundleHealthy,
  readHotUpdateState,
  recordHotBootFailure,
  resolveBootTarget,
  rollbackToBuiltin
} from '../src/main/core/hotUpdateState'
import { HotUpdateService, type UpdateHttpFetcher } from '../src/main/core/updateService'
import { ConfigStore } from '../src/main/core/configStore'
import { resolveUnpdfEntryPath } from '../src/main/core/converter'

const tmpDirs: string[] = []

function makeTmpDir(prefix = 'mv-hot-upd-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tmpDirs.push(dir)
  return dir
}

function generateTestKeyPair(): { privateKeyPem: string; publicKeyPem: string } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519')
  return {
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString()
  }
}

function makeSignedHotBundle(params: {
  version: string
  runtimeAbi: string
  privateKeyPem: string
  fileName?: string
  extraEntries?: Array<{ name: string; data: Buffer }>
  omitRequired?: string
}): {
  fileName: string
  zipBuffer: Buffer
  sha256: string
  sizeBytes: number
  signature: string
} {
  const fileName = params.fileName ?? `markvault-hot-${params.version}.zip`
  const entries = [
    { name: 'main/index.js', data: Buffer.from(`module.exports = { ver: "${params.version}" }\n`) },
    { name: 'main/syncWorker.js', data: Buffer.from('// sync worker\n') },
    { name: 'preload/index.js', data: Buffer.from('// preload\n') },
    { name: 'renderer/index.html', data: Buffer.from('<!doctype html><html><body>MarkVault</body></html>') },
    ...(params.extraEntries ?? [])
  ].filter((e) => e.name !== params.omitRequired)

  const zipBuffer = createZipBuffer(entries)
  const sha256 = crypto.createHash('sha256').update(zipBuffer).digest('hex')
  const sizeBytes = zipBuffer.length
  const payload = buildUpdateSignaturePayload({
    version: params.version,
    runtimeAbi: params.runtimeAbi,
    fileName,
    sha256,
    sizeBytes
  })
  const signature = crypto.sign(null, Buffer.from(payload, 'utf8'), params.privateKeyPem).toString('base64')
  return { fileName, zipBuffer, sha256, sizeBytes, signature }
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('Semver & Signature Payload', () => {
  it('normalizes and compares semver including prereleases', () => {
    expect(normalizeSemver('v0.2.1')).toBe('0.2.1')
    expect(compareSemver('0.2.1', '0.2.0')).toBeGreaterThan(0)
    expect(compareSemver('0.2.0', '0.2.0')).toBe(0)
    expect(compareSemver('0.2.0-beta.1', '0.2.0')).toBeLessThan(0)
    expect(compareSemver('0.10.0', '0.2.9')).toBeGreaterThan(0)
    expect(compareSemver('1.0.0', '0.9.9')).toBeGreaterThan(0)
  })

  it('keeps build-hot-update.mjs signature payload aligned with runtime buildUpdateSignaturePayload', () => {
    const scriptSrc = fs.readFileSync(path.resolve(__dirname, '../scripts/build-hot-update.mjs'), 'utf8')
    const match = scriptSrc.match(/function buildSignaturePayload[\s\S]*?\n\}/)
    expect(match).toBeTruthy()
    const fn = new Function(
      'normalizeSemver',
      `${match![0]}; return buildSignaturePayload;`
    )(normalizeSemver) as typeof buildUpdateSignaturePayload
    const sample = {
      version: 'v0.2.1',
      runtimeAbi: 'electron45-sqlite13',
      fileName: 'markvault-hot-0.2.1.zip',
      sha256: 'ABCDEF0123456789',
      sizeBytes: 4209309
    }
    expect(fn(sample)).toBe(buildUpdateSignaturePayload(sample))
  })
})

describe('Pure Node ZIP Archive (Hardened)', () => {
  it('round-trips nested directories, UTF-8 names, and binary data', () => {
    const dest = makeTmpDir('mv-zip-')
    const binary = crypto.randomBytes(8192)
    const repeated = Buffer.from('MarkVault 本地优先笔记 '.repeat(200), 'utf8')
    const zip = createZipBuffer([
      { name: 'main/index.js', data: repeated },
      { name: 'renderer/assets/数据.bin', data: binary }
    ])
    const extracted = extractZipBufferSafely(zip, dest)
    expect(extracted).toEqual(['main/index.js', 'renderer/assets/数据.bin'])
    expect(fs.readFileSync(path.join(dest, 'main/index.js'))).toEqual(repeated)
    expect(fs.readFileSync(path.join(dest, 'renderer/assets/数据.bin'))).toEqual(binary)
  })

  it('rejects CRC-32 corruption', () => {
    const dest = makeTmpDir('mv-zip-crc-')
    const zip = Buffer.from(
      createZipBuffer([{ name: 'main/index.js', data: Buffer.from('console.log("ok")') }])
    )
    // Flip a byte inside the stored/compressed payload right after the local header (30 + 13 = 43)
    zip[43] ^= 0xff
    expect(() => extractZipBufferSafely(zip, dest)).toThrow()
  })

  it('rejects Zip-Slip traversal and absolute paths', () => {
    const dest = makeTmpDir('mv-zip-slip-')
    // Manually craft a zip buffer whose central/local entry name contains ../evil.js
    const base = createZipBuffer([{ name: 'aa/bb.txt', data: Buffer.from('hi') }])
    const patched = Buffer.from(base)
    let idx = patched.indexOf('aa/bb.txt')
    while (idx !== -1) {
      Buffer.from('../ev.txt').copy(patched, idx)
      idx = patched.indexOf('aa/bb.txt', idx + 9)
    }
    expect(() => extractZipBufferSafely(patched, dest)).toThrow(/Path traversal/)
  })

  it('rejects symlink entries in central directory external attributes', () => {
    const dest = makeTmpDir('mv-zip-sym-')
    const zip = Buffer.from(createZipBuffer([{ name: 'main/link.js', data: Buffer.from('/etc/passwd') }]))
    const cdSig = Buffer.from([0x50, 0x4b, 0x01, 0x02])
    const cdOffset = zip.indexOf(cdSig)
    expect(cdOffset).toBeGreaterThan(0)
    // Set Unix symlink mode 0o120777 in upper 16 bits of external attributes (offset + 38)
    zip.writeUInt32LE((0o120777 << 16) >>> 0, cdOffset + 38)
    expect(() => extractZipBufferSafely(zip, dest)).toThrow(/符号链接/)
  })
})

describe('Hot Bundle State & Crash-Loop Rollback Watchdog', () => {
  const ABI = 'electron45-sqlite13'

  it('installs verified bundle, boots it, marks healthy, and prunes old superseded bundles', () => {
    const updatesDir = makeTmpDir('mv-state-')
    const keys = generateTestKeyPair()

    // Install v0.2.1
    const b1 = makeSignedHotBundle({ version: '0.2.1', runtimeAbi: ABI, privateKeyPem: keys.privateKeyPem })
    installVerifiedHotBundle({
      updatesDir,
      zipBuffer: b1.zipBuffer,
      version: '0.2.1',
      runtimeAbi: ABI,
      expectedRuntimeAbi: ABI,
      fileName: b1.fileName,
      expectedSha256: b1.sha256,
      expectedSizeBytes: b1.sizeBytes,
      signatureBase64: b1.signature,
      currentVersion: '0.2.0',
      publicKeyPem: keys.publicKeyPem
    })
    const boot1 = resolveBootTarget({ updatesDir, builtinVersion: '0.2.0', runtimeAbi: ABI })
    expect(boot1.mode).toBe('hot-bundle')
    expect(boot1.version).toBe('0.2.1')
    markHotBundleHealthy(updatesDir, '0.2.1')

    // Install v0.2.2 -> healthy
    const b2 = makeSignedHotBundle({ version: '0.2.2', runtimeAbi: ABI, privateKeyPem: keys.privateKeyPem })
    installVerifiedHotBundle({
      updatesDir,
      zipBuffer: b2.zipBuffer,
      version: '0.2.2',
      runtimeAbi: ABI,
      expectedRuntimeAbi: ABI,
      fileName: b2.fileName,
      expectedSha256: b2.sha256,
      expectedSizeBytes: b2.sizeBytes,
      signatureBase64: b2.signature,
      currentVersion: '0.2.1',
      publicKeyPem: keys.publicKeyPem
    })
    resolveBootTarget({ updatesDir, builtinVersion: '0.2.0', runtimeAbi: ABI })
    markHotBundleHealthy(updatesDir, '0.2.2')

    // Install v0.2.3 -> healthy should prune v0.2.1 while keeping v0.2.3 + lastGood v0.2.2
    const b3 = makeSignedHotBundle({ version: '0.2.3', runtimeAbi: ABI, privateKeyPem: keys.privateKeyPem })
    installVerifiedHotBundle({
      updatesDir,
      zipBuffer: b3.zipBuffer,
      version: '0.2.3',
      runtimeAbi: ABI,
      expectedRuntimeAbi: ABI,
      fileName: b3.fileName,
      expectedSha256: b3.sha256,
      expectedSizeBytes: b3.sizeBytes,
      signatureBase64: b3.signature,
      currentVersion: '0.2.2',
      publicKeyPem: keys.publicKeyPem
    })
    resolveBootTarget({ updatesDir, builtinVersion: '0.2.0', runtimeAbi: ABI })
    markHotBundleHealthy(updatesDir, '0.2.3')

    expect(fs.existsSync(getBundleDir(updatesDir, '0.2.3'))).toBe(true)
    expect(fs.existsSync(getBundleDir(updatesDir, '0.2.2'))).toBe(true)
    expect(fs.existsSync(getBundleDir(updatesDir, '0.2.1'))).toBe(false)
  })

  it('rejects tampered bytes, forged signature, mismatched ABI, or incomplete bundle', () => {
    const updatesDir = makeTmpDir('mv-reject-')
    const keys = generateTestKeyPair()
    const wrongKeys = generateTestKeyPair()

    const valid = makeSignedHotBundle({ version: '0.2.1', runtimeAbi: ABI, privateKeyPem: keys.privateKeyPem })

    // 1. Tampered ZIP byte
    const tampered = Buffer.from(valid.zipBuffer)
    tampered[tampered.length - 1] ^= 0x01
    expect(() =>
      installVerifiedHotBundle({
        updatesDir,
        zipBuffer: tampered,
        version: '0.2.1',
        runtimeAbi: ABI,
        expectedRuntimeAbi: ABI,
        fileName: valid.fileName,
        expectedSha256: valid.sha256,
        expectedSizeBytes: valid.sizeBytes,
        signatureBase64: valid.signature,
        currentVersion: '0.2.0',
        publicKeyPem: keys.publicKeyPem
      })
    ).toThrow(/SHA-256/)

    // 2. Wrong signing key
    const forged = makeSignedHotBundle({
      version: '0.2.1',
      runtimeAbi: ABI,
      privateKeyPem: wrongKeys.privateKeyPem
    })
    expect(() =>
      installVerifiedHotBundle({
        updatesDir,
        zipBuffer: forged.zipBuffer,
        version: '0.2.1',
        runtimeAbi: ABI,
        expectedRuntimeAbi: ABI,
        fileName: forged.fileName,
        expectedSha256: forged.sha256,
        expectedSizeBytes: forged.sizeBytes,
        signatureBase64: forged.signature,
        currentVersion: '0.2.0',
        publicKeyPem: keys.publicKeyPem
      })
    ).toThrow(/签名校验失败/)

    // 3. Runtime ABI mismatch
    expect(() =>
      installVerifiedHotBundle({
        updatesDir,
        zipBuffer: valid.zipBuffer,
        version: '0.2.1',
        runtimeAbi: 'electron46-sqlite14',
        expectedRuntimeAbi: ABI,
        fileName: valid.fileName,
        expectedSha256: valid.sha256,
        expectedSizeBytes: valid.sizeBytes,
        signatureBase64: valid.signature,
        currentVersion: '0.2.0',
        publicKeyPem: keys.publicKeyPem
      })
    ).toThrow(/运行环境不兼容/)

    // 4. Missing required entry file (syncWorker.js)
    const missingWorker = makeSignedHotBundle({
      version: '0.2.1',
      runtimeAbi: ABI,
      privateKeyPem: keys.privateKeyPem,
      omitRequired: 'main/syncWorker.js'
    })
    expect(() =>
      installVerifiedHotBundle({
        updatesDir,
        zipBuffer: missingWorker.zipBuffer,
        version: '0.2.1',
        runtimeAbi: ABI,
        expectedRuntimeAbi: ABI,
        fileName: missingWorker.fileName,
        expectedSha256: missingWorker.sha256,
        expectedSizeBytes: missingWorker.sizeBytes,
        signatureBase64: missingWorker.signature,
        currentVersion: '0.2.0',
        publicKeyPem: keys.publicKeyPem
      })
    ).toThrow(/缺少必需运行文件/)
  })

  it('auto-rolls back to lastGood hot bundle after 2 unconfirmed crash loops', () => {
    const updatesDir = makeTmpDir('mv-watchdog-')
    const keys = generateTestKeyPair()

    // Establish v0.2.1 as healthy lastGood
    const good = makeSignedHotBundle({ version: '0.2.1', runtimeAbi: ABI, privateKeyPem: keys.privateKeyPem })
    installVerifiedHotBundle({
      updatesDir,
      zipBuffer: good.zipBuffer,
      version: '0.2.1',
      runtimeAbi: ABI,
      expectedRuntimeAbi: ABI,
      fileName: good.fileName,
      expectedSha256: good.sha256,
      expectedSizeBytes: good.sizeBytes,
      signatureBase64: good.signature,
      currentVersion: '0.2.0',
      publicKeyPem: keys.publicKeyPem
    })
    expect(resolveBootTarget({ updatesDir, builtinVersion: '0.2.0', runtimeAbi: ABI }).version).toBe('0.2.1')
    markHotBundleHealthy(updatesDir, '0.2.1')

    // Install broken v0.2.2 that crashes before markHotBundleHealthy()
    const bad = makeSignedHotBundle({ version: '0.2.2', runtimeAbi: ABI, privateKeyPem: keys.privateKeyPem })
    installVerifiedHotBundle({
      updatesDir,
      zipBuffer: bad.zipBuffer,
      version: '0.2.2',
      runtimeAbi: ABI,
      expectedRuntimeAbi: ABI,
      fileName: bad.fileName,
      expectedSha256: bad.sha256,
      expectedSizeBytes: bad.sizeBytes,
      signatureBase64: bad.signature,
      currentVersion: '0.2.1',
      publicKeyPem: keys.publicKeyPem
    })

    // Attempts 1, 2 & 3 crash before healthy confirmation
    expect(resolveBootTarget({ updatesDir, builtinVersion: '0.2.0', runtimeAbi: ABI }).version).toBe('0.2.2')
    expect(resolveBootTarget({ updatesDir, builtinVersion: '0.2.0', runtimeAbi: ABI }).version).toBe('0.2.2')
    expect(resolveBootTarget({ updatesDir, builtinVersion: '0.2.0', runtimeAbi: ABI }).version).toBe('0.2.2')

    // Attempt 4: Watchdog triggers auto-rollback to lastGood v0.2.1, blacklists v0.2.2, and logs diagnostic!
    const recovered = resolveBootTarget({ updatesDir, builtinVersion: '0.2.0', runtimeAbi: ABI })
    expect(recovered.mode).toBe('hot-bundle')
    expect(recovered.version).toBe('0.2.1')
    expect(recovered.rolledBackFrom).toBe('0.2.2')
    expect(readHotUpdateState(updatesDir).failedVersions).toContain('0.2.2')
    const diagPath = path.join(updatesDir, 'last-boot-error.log')
    expect(fs.existsSync(diagPath)).toBe(true)
    expect(fs.readFileSync(diagPath, 'utf8')).toContain('pendingAttempts=3')
    markHotBundleHealthy(updatesDir, '0.2.1')
    expect(fs.existsSync(diagPath)).toBe(false)
  })

  it('reverts immediately on synchronous boot failure, manual rollback, or full installer upgrade', () => {
    const updatesDir = makeTmpDir('mv-fallback-')
    const keys = generateTestKeyPair()

    const b1 = makeSignedHotBundle({ version: '0.2.1', runtimeAbi: ABI, privateKeyPem: keys.privateKeyPem })
    installVerifiedHotBundle({
      updatesDir,
      zipBuffer: b1.zipBuffer,
      version: '0.2.1',
      runtimeAbi: ABI,
      expectedRuntimeAbi: ABI,
      fileName: b1.fileName,
      expectedSha256: b1.sha256,
      expectedSizeBytes: b1.sizeBytes,
      signatureBase64: b1.signature,
      currentVersion: '0.2.0',
      publicKeyPem: keys.publicKeyPem
    })

    // Synchronous throw during require(mainEntryPath)
    recordHotBootFailure(updatesDir, '0.2.1', '0.2.0', ABI)
    const afterCrash = resolveBootTarget({ updatesDir, builtinVersion: '0.2.0', runtimeAbi: ABI })
    expect(afterCrash.mode).toBe('builtin')
    expect(readHotUpdateState(updatesDir).failedVersions).toContain('0.2.1')

    // Re-install v0.2.2 and test full-installer upgrade to v0.3.0
    const b2 = makeSignedHotBundle({ version: '0.2.2', runtimeAbi: ABI, privateKeyPem: keys.privateKeyPem })
    installVerifiedHotBundle({
      updatesDir,
      zipBuffer: b2.zipBuffer,
      version: '0.2.2',
      runtimeAbi: ABI,
      expectedRuntimeAbi: ABI,
      fileName: b2.fileName,
      expectedSha256: b2.sha256,
      expectedSizeBytes: b2.sizeBytes,
      signatureBase64: b2.signature,
      currentVersion: '0.2.0',
      publicKeyPem: keys.publicKeyPem
    })
    const upgraded = resolveBootTarget({ updatesDir, builtinVersion: '0.3.0', runtimeAbi: ABI })
    expect(upgraded.mode).toBe('builtin')
    expect(upgraded.version).toBe('0.3.0')

    // Manual rollback
    const b3 = makeSignedHotBundle({ version: '0.3.1', runtimeAbi: ABI, privateKeyPem: keys.privateKeyPem })
    installVerifiedHotBundle({
      updatesDir,
      zipBuffer: b3.zipBuffer,
      version: '0.3.1',
      runtimeAbi: ABI,
      expectedRuntimeAbi: ABI,
      fileName: b3.fileName,
      expectedSha256: b3.sha256,
      expectedSizeBytes: b3.sizeBytes,
      signatureBase64: b3.signature,
      currentVersion: '0.3.0',
      publicKeyPem: keys.publicKeyPem
    })
    rollbackToBuiltin(updatesDir)
    expect(resolveBootTarget({ updatesDir, builtinVersion: '0.3.0', runtimeAbi: ABI }).mode).toBe('builtin')
  })
})

describe('HotUpdateService (Author HTTP Link Only)', () => {
  const ABI = 'electron45-sqlite13'

  it('performs zero network requests and stays idle when no author HTTP link is configured', async () => {
    const updatesDir = makeTmpDir('mv-svc-off-')
    const keys = generateTestKeyPair()
    let fetchCount = 0

    const service = new HotUpdateService({
      updatesDir,
      currentVersion: '0.2.0',
      builtinVersion: '0.2.0',
      runningHotBundle: false,
      runtimeAbi: ABI,
      publicKeyPem: keys.publicKeyPem,
      getFeedUrl: () => '',
      getAutoCheckEnabled: () => false,
      fetcher: {
        async fetchBuffer() {
          fetchCount++
          throw new Error('should never fetch without author link')
        }
      }
    })

    const checked = await service.checkForUpdates()
    expect(checked.phase).toBe('idle')
    expect(checked.feedUrl).toBe('')
    expect(checked.autoCheckEnabled).toBe(false)
    expect(checked.releasePageUrl).toBeUndefined()
    expect(fetchCount).toBe(0)

    const installed = await service.downloadAndInstallHotUpdate()
    expect(installed.phase).toBe('idle')
    expect(fetchCount).toBe(0)
  })

  it('resolves author-provided HTTP feed (direct manifest with relative zip or Releases API), verifies signature, and installs hot update', async () => {
    const updatesDir = makeTmpDir('mv-svc-')
    const keys = generateTestKeyPair()
    const signed = makeSignedHotBundle({ version: '0.2.1', runtimeAbi: ABI, privateKeyPem: keys.privateKeyPem })

    const manifest: AppUpdateManifest = {
      schemaVersion: 1,
      version: '0.2.1',
      runtimeAbi: ABI,
      publishedAt: '2026-12-12T12:00:00.000Z',
      notes: '1. 支持一键热更新\n2. 性能优化',
      bundle: {
        fileName: signed.fileName,
        url: '', // Intentionally empty -> auto-resolved relative to the author HTTP link!
        sha256: signed.sha256,
        sizeBytes: signed.sizeBytes,
        signature: signed.signature
      }
    }

    const fetcher: UpdateHttpFetcher = {
      async fetchBuffer(url, opts) {
        if (url === 'http://192.168.1.10:8080/release/markvault-update.json') {
          return Buffer.from(JSON.stringify(manifest), 'utf8')
        }
        if (url === `http://192.168.1.10:8080/release/${signed.fileName}`) {
          opts?.onProgress?.(Math.floor(signed.zipBuffer.length / 2), signed.zipBuffer.length)
          opts?.onProgress?.(signed.zipBuffer.length, signed.zipBuffer.length)
          return signed.zipBuffer
        }
        throw new Error(`Unexpected fetch URL: ${url}`)
      }
    }

    const phases: string[] = []
    const service = new HotUpdateService({
      updatesDir,
      currentVersion: '0.2.0',
      builtinVersion: '0.2.0',
      runningHotBundle: false,
      runtimeAbi: ABI,
      publicKeyPem: keys.publicKeyPem,
      getFeedUrl: () => 'http://192.168.1.10:8080/release/markvault-update.json',
      getAutoCheckEnabled: () => false,
      onStatusChange: (s) => phases.push(s.phase),
      fetcher
    })

    const checked = await service.checkForUpdates()
    expect(checked.phase).toBe('available-hot')
    expect(checked.latestVersion).toBe('0.2.1')
    expect(checked.bundleSizeBytes).toBe(signed.sizeBytes)

    const installed = await service.downloadAndInstallHotUpdate()
    expect(installed.phase).toBe('ready-to-restart')
    expect(installed.downloadPercent).toBe(100)
    expect(phases).toContain('downloading')
    expect(phases).toContain('verifying')
    expect(phases).toContain('installing')

    // Next startup boots v0.2.1 cleanly
    const boot = resolveBootTarget({ updatesDir, builtinVersion: '0.2.0', runtimeAbi: ABI })
    expect(boot.mode).toBe('hot-bundle')
    expect(boot.version).toBe('0.2.1')
  })

  it('rejects tampered signature during checkForUpdates and falls back to full installer on ABI bump', async () => {
    const updatesDir = makeTmpDir('mv-svc-err-')
    const keys = generateTestKeyPair()
    const attackerKeys = generateTestKeyPair()
    const forged = makeSignedHotBundle({
      version: '0.2.1',
      runtimeAbi: ABI,
      privateKeyPem: attackerKeys.privateKeyPem
    })

    const forgedManifest: AppUpdateManifest = {
      schemaVersion: 1,
      version: '0.2.1',
      runtimeAbi: ABI,
      publishedAt: '2026-12-12T12:00:00.000Z',
      notes: 'tampered',
      bundle: {
        fileName: forged.fileName,
        url: 'https://cdn.example.com/markvault-hot-0.2.1.zip',
        sha256: forged.sha256,
        sizeBytes: forged.sizeBytes,
        signature: forged.signature
      }
    }

    const service1 = new HotUpdateService({
      updatesDir,
      currentVersion: '0.2.0',
      builtinVersion: '0.2.0',
      runningHotBundle: false,
      runtimeAbi: ABI,
      publicKeyPem: keys.publicKeyPem,
      getFeedUrl: () => 'https://cdn.example.com/markvault-update.json',
      getAutoCheckEnabled: () => true,
      fetcher: { async fetchBuffer() { return Buffer.from(JSON.stringify(forgedManifest)) } }
    })

    const checkForged = await service1.checkForUpdates()
    expect(checkForged.phase).toBe('error')
    expect(checkForged.error).toContain('签名校验未通过')

    // Incompatible ABI -> available-full with platform-specific installer URL
    const fullManifest: AppUpdateManifest = {
      schemaVersion: 1,
      version: '0.3.0',
      runtimeAbi: 'electron46-sqlite14',
      publishedAt: '2026-12-12T12:00:00.000Z',
      notes: 'Electron 46 升级',
      fullDownloads: {
        macArm64: 'https://cdn.example.com/MarkVault-0.3.0-arm64.dmg',
        winX64: 'https://cdn.example.com/MarkVault-0.3.0-setup-x64.exe',
        releasePageUrl: 'https://gitee.com/losertangxuesong/mark-vault/releases'
      }
    }

    const serviceWin = new HotUpdateService({
      updatesDir,
      currentVersion: '0.2.0',
      builtinVersion: '0.2.0',
      runningHotBundle: false,
      runtimeAbi: ABI,
      platform: 'win32',
      arch: 'x64',
      publicKeyPem: keys.publicKeyPem,
      getFeedUrl: () => 'https://cdn.example.com/markvault-update.json',
      getAutoCheckEnabled: () => true,
      fetcher: { async fetchBuffer() { return Buffer.from(JSON.stringify(fullManifest)) } }
    })
    const checkFull = await serviceWin.checkForUpdates()
    expect(checkFull.phase).toBe('available-full')
    expect(checkFull.fullUpdateReason).toBe('abi-mismatch')
    expect(checkFull.canRetryHotUpdate).toBe(false)
    expect(checkFull.fullDownloadUrl).toBe('https://cdn.example.com/MarkVault-0.3.0-setup-x64.exe')
  })

  it('distinguishes previous-boot-failed rollback from ABI mismatch, allows forceRetry hot update, and guards bootstrap single-instance lock order', async () => {
    // 1. Verify bootstrap.ts acquires single-instance lock BEFORE resolveBootTarget() so secondary instances never bump pendingAttempts
    const bootstrapSrc = fs.readFileSync(path.resolve(__dirname, '../src/main/bootstrap.ts'), 'utf8')
    const lockIdx = bootstrapSrc.indexOf('app.requestSingleInstanceLock()')
    const resolveIdx = bootstrapSrc.indexOf('const target = resolveBootTarget(')
    expect(lockIdx).toBeGreaterThan(0)
    expect(resolveIdx).toBeGreaterThan(lockIdx)

    // 2. Simulate a previously blacklisted version (e.g. from an earlier interrupted boot)
    const updatesDir = makeTmpDir('mv-svc-retry-')
    const keys = generateTestKeyPair()
    const signed = makeSignedHotBundle({ version: '0.2.5', runtimeAbi: ABI, privateKeyPem: keys.privateKeyPem })
    recordHotBootFailure(updatesDir, '0.2.5', '0.2.0', ABI)
    expect(readHotUpdateState(updatesDir).failedVersions).toContain('0.2.5')

    const manifest: AppUpdateManifest = {
      schemaVersion: 1,
      version: '0.2.5',
      runtimeAbi: ABI,
      publishedAt: '2026-12-15T02:00:00.000Z',
      notes: '修复热更新重启锁竞争',
      bundle: {
        fileName: signed.fileName,
        url: 'https://cdn.example.com/markvault-hot-0.2.5.zip',
        sha256: signed.sha256,
        sizeBytes: signed.sizeBytes,
        signature: signed.signature
      },
      fullDownloads: {
        releasePageUrl: 'https://gitee.com/losertangxuesong/mark-vault/releases'
      }
    }

    const service = new HotUpdateService({
      updatesDir,
      currentVersion: '0.2.0',
      builtinVersion: '0.2.0',
      runningHotBundle: false,
      runtimeAbi: ABI,
      publicKeyPem: keys.publicKeyPem,
      getFeedUrl: () => 'https://cdn.example.com/markvault-update.json',
      getAutoCheckEnabled: () => false,
      fetcher: {
        async fetchBuffer(url) {
          if (url === 'https://cdn.example.com/markvault-update.json') {
            return Buffer.from(JSON.stringify(manifest), 'utf8')
          }
          if (url === 'https://cdn.example.com/markvault-hot-0.2.5.zip') {
            return signed.zipBuffer
          }
          throw new Error(`Unexpected URL: ${url}`)
        }
      }
    })

    const checked = await service.checkForUpdates()
    expect(checked.phase).toBe('available-full')
    expect(checked.fullUpdateReason).toBe('previous-boot-failed')
    expect(checked.canRetryHotUpdate).toBe(true)

    // Without forceRetry, install respects the rollback guard
    const blocked = await service.downloadAndInstallHotUpdate()
    expect(blocked.phase).toBe('available-full')

    // Explicit user retry clears failedVersions and installs the verified bundle
    const retried = await service.downloadAndInstallHotUpdate({ forceRetry: true })
    expect(retried.phase).toBe('ready-to-restart')
    expect(readHotUpdateState(updatesDir).failedVersions).not.toContain('0.2.5')
    expect(readHotUpdateState(updatesDir).activeVersion).toBe('0.2.5')
  })
})

describe('ConfigStore Update Preferences', () => {
  it('defaults updates to OFF, forces autoCheck off without HTTP link, and validates feed URL protocol', () => {
    const cfgDir = makeTmpDir('mv-cfg-')
    const store = new ConfigStore(cfgDir)
    expect(store.getUpdatePrefs()).toEqual({ autoCheckEnabled: false, customFeedUrl: '' })

    // Attempting to enable auto-check without an HTTP(S) link stays OFF
    expect(store.updateUpdatePrefs({ autoCheckEnabled: true })).toEqual({
      autoCheckEnabled: false,
      customFeedUrl: ''
    })

    // Providing an author HTTP(S) link allows saving (and optionally enabling auto-check)
    const updated = store.updateUpdatePrefs({
      autoCheckEnabled: true,
      customFeedUrl: 'http://192.168.1.10:8080/markvault-update.json'
    })
    expect(updated).toEqual({
      autoCheckEnabled: true,
      customFeedUrl: 'http://192.168.1.10:8080/markvault-update.json'
    })

    // Re-read from disk
    const reloaded = new ConfigStore(cfgDir)
    expect(reloaded.getUpdatePrefs()).toEqual(updated)

    // Clearing the link disables auto-check immediately
    expect(reloaded.updateUpdatePrefs({ customFeedUrl: '' })).toEqual({
      autoCheckEnabled: false,
      customFeedUrl: ''
    })

    // Legacy config with autoCheckEnabled=true & empty customFeedUrl is normalized to false on read
    fs.writeFileSync(
      path.join(cfgDir, 'markvault-config.json'),
      JSON.stringify({ updatePrefs: { autoCheckEnabled: true, customFeedUrl: '' } })
    )
    const legacyStore = new ConfigStore(cfgDir)
    expect(legacyStore.getUpdatePrefs()).toEqual({ autoCheckEnabled: false, customFeedUrl: '' })

    expect(() => store.updateUpdatePrefs({ customFeedUrl: 'file:///etc/passwd' })).toThrow(/http\/https/)
  })
})

describe('Hot-Bundle External Dependency Safety', () => {
  it('resolves unpdf ESM entry via explicit/NODE_PATH directories and loads extractText/getDocumentProxy', async () => {
    const repoNodeModules = path.resolve(process.cwd(), 'node_modules')
    const entryPath = resolveUnpdfEntryPath([repoNodeModules])
    expect(entryPath).toBeTruthy()
    expect(entryPath!.replace(/\\/g, '/')).toMatch(/\/unpdf\/dist\/index\.mjs$/)
    expect(fs.existsSync(entryPath!)).toBe(true)

    const mod = (await import(pathToFileURL(entryPath!).href)) as {
      extractText?: unknown
      getDocumentProxy?: unknown
    }
    expect(typeof mod.extractText).toBe('function')
    expect(typeof mod.getDocumentProxy).toBe('function')
  })

  it('guards against unverified runtime dependencies or bare ESM external imports in hot bundles', () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
    }
    // Every runtime dependency externalized into app.asar MUST be explicitly handled for hot bundles
    // (CJS via bootstrap/worker NODE_PATH + _nodeModulePaths; ESM via file:// URL fallback).
    // Adding a brand-new dependency here requires a full installer release (bump CURRENT_RUNTIME_ABI).
    const knownExternalDeps = new Set(['better-sqlite3', 'unpdf'])
    const actualDeps = Object.keys(pkg.dependencies ?? {})
    for (const dep of actualDeps) {
      expect(
        knownExternalDeps.has(dep),
        `Unexpected runtime dependency "${dep}" in package.json — hot bundles cannot load new externalized packages without a full release & ABI bump`
      ).toBe(true)
    }

    const outMainDir = path.resolve(process.cwd(), 'out/main')
    if (fs.existsSync(outMainDir)) {
      const builtins = new Set(Module.builtinModules.flatMap((m) => [m, `node:${m}`]))
      builtins.add('electron')
      const walkJs = (dir: string): string[] => {
        const files: string[] = []
        for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, d.name)
          if (d.isDirectory()) files.push(...walkJs(full))
          else if (d.name.endsWith('.js') || d.name.endsWith('.mjs')) files.push(full)
        }
        return files
      }
      for (const file of walkJs(outMainDir)) {
        const src = fs.readFileSync(file, 'utf8')
        const bareImports = [...src.matchAll(/(?<![.\w$])import\(\s*["']([^"']+)["']\s*\)/g)]
          .map((m) => m[1])
          .filter((spec) => !spec.startsWith('.') && !builtins.has(spec))
        // Only converter's guarded primary `import('unpdf')` (which falls back to resolveUnpdfEntryPath) is allowed
        for (const spec of bareImports) {
          expect(
            spec === 'unpdf' && path.basename(file).startsWith('converter'),
            `Unguarded bare ESM import("${spec}") in ${path.relative(process.cwd(), file)} will fail with ERR_MODULE_NOT_FOUND inside hot bundles`
          ).toBe(true)
        }
      }
    }
  })
})
