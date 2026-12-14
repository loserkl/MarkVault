import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

if (process.platform !== 'darwin') {
  process.exit(0)
}

const appPath = process.argv[2] || '/Applications/MarkVault.app'
if (!fs.existsSync(appPath)) {
  console.log(`[sign-mac-local] App not found at ${appPath}, skipping.`)
  process.exit(0)
}

const LOCAL_DEV_KEYCHAIN = path.join(os.homedir(), 'Library', 'Keychains', 'markvault-dev.keychain-db')
const LOCAL_DEV_KEYCHAIN_PASS = process.env.MARKVAULT_KEYCHAIN_PASS || 'markvault-local-dev-keychain'

function parseIdentities(raw) {
  const identities = []
  for (const line of raw.split('\n')) {
    const m = line.match(/^\s*\d+\)\s+([0-9A-F]{40})\s+"([^"]+)"/)
    if (m) identities.push({ hash: m[1], name: m[2] })
  }
  return identities
}

function findCodeSigningIdentity() {
  const explicit = process.env.MARKVAULT_SIGN_IDENTITY?.trim()
  if (explicit) return { hash: explicit, keychain: null, isSelfSigned: false }

  // 1. Prefer dedicated MarkVault Local Dev keychain (zero Keychain popups, permanent 10-year cert)
  if (fs.existsSync(LOCAL_DEV_KEYCHAIN)) {
    try {
      execFileSync('/usr/bin/security', ['unlock-keychain', '-p', LOCAL_DEV_KEYCHAIN_PASS, LOCAL_DEV_KEYCHAIN], {
        stdio: 'ignore'
      })
      const raw = execFileSync('/usr/bin/security', ['find-identity', '-p', 'codesigning', LOCAL_DEV_KEYCHAIN], {
        encoding: 'utf8'
      })
      const ids = parseIdentities(raw)
      const localDev = ids.find((i) => i.name === 'MarkVault Local Dev') ?? ids[0]
      if (localDev) {
        return { hash: localDev.hash, keychain: LOCAL_DEV_KEYCHAIN, isSelfSigned: true }
      }
    } catch {
      // fall through to default keychains
    }
  }

  // 2. Otherwise check default keychains for a valid Apple / Developer / local cert
  const validRaw = execFileSync('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'], {
    encoding: 'utf8'
  })
  const valid = parseIdentities(validRaw)
  if (valid.length > 0) {
    const preferred =
      valid.find((i) => i.name === 'MarkVault Local Dev') ??
      valid.find((i) => /MarkVault/i.test(i.name)) ??
      valid.find((i) => /Developer ID Application/i.test(i.name)) ??
      valid.find((i) => /Apple Development/i.test(i.name)) ??
      valid[0]
    return { hash: preferred.hash, keychain: null, isSelfSigned: /MarkVault/i.test(preferred.name) }
  }

  // 3. Also accept a locally created self-signed "MarkVault Local Dev" cert in login keychain
  const allRaw = execFileSync('/usr/bin/security', ['find-identity', '-p', 'codesigning'], {
    encoding: 'utf8'
  })
  const all = parseIdentities(allRaw)
  const localMarkVault =
    all.find((i) => i.name === 'MarkVault Local Dev') ??
    all.find((i) => /MarkVault/i.test(i.name))
  return localMarkVault ? { hash: localMarkVault.hash, keychain: null, isSelfSigned: true } : null
}

function signNestedHelperBinaries(appPath, signIdentity, keychain, isSelfSigned) {
  const binDir = path.join(appPath, 'Contents', 'Resources', 'bin')
  if (!fs.existsSync(binDir)) return
  for (const name of fs.readdirSync(binDir)) {
    const fullPath = path.join(binDir, name)
    try {
      const stat = fs.statSync(fullPath)
      if (!stat.isFile()) continue
    } catch {
      continue
    }
    const helperArgs = [
      '--force',
      '--sign',
      signIdentity,
      '--identifier',
      `com.markvault.app.${name}`
    ]
    if (keychain) {
      helperArgs.push('--keychain', keychain)
    }
    if (isSelfSigned) {
      helperArgs.push('--timestamp=none')
    }
    helperArgs.push(fullPath)
    execFileSync('/usr/bin/codesign', helperArgs, { stdio: 'inherit' })
  }
}

try {
  const identity = findCodeSigningIdentity()
  if (!identity) {
    console.log(
      '[sign-mac-local] 未检测到可用的本机代码签名证书，使用临时签名（每次重新打包后需重新授屏幕录制/辅助功能权限）。\n' +
      '  一劳永逸方法（仅需 30 秒）：\n' +
      '  1. 打开「钥匙串访问」→ 顶部菜单「钥匙串访问 → 证书助理 → 创建证书」\n' +
      '  2. 名称填 MarkVault Local Dev，身份类型选「自签名根证书」，证书类型选「代码签名」，点击创建\n' +
      '  3. 之后运行 npm run sign:mac（或以后每次打包会自动签名），重新授权一次即可永久保留权限。'
    )
    signNestedHelperBinaries(appPath, '-', null, false)
    execFileSync(
      '/usr/bin/codesign',
      ['--force', '--deep', '--sign', '-', '--identifier', 'com.markvault.app', appPath],
      { stdio: 'inherit' }
    )
    process.exit(0)
  }

  console.log(`[sign-mac-local] Signing ${appPath} with stable identity ${identity.hash}...`)
  // Explicitly sign nested Mach-O helpers in Contents/Resources/bin/ before sealing the outer bundle
  signNestedHelperBinaries(appPath, identity.hash, identity.keychain, identity.isSelfSigned)
  const signArgs = ['--force', '--deep', '--sign', identity.hash, '--identifier', 'com.markvault.app']
  if (identity.keychain) {
    signArgs.push('--keychain', identity.keychain)
  }
  if (identity.isSelfSigned) {
    signArgs.push('--timestamp=none')
  }
  signArgs.push(appPath)
  execFileSync('/usr/bin/codesign', signArgs, { stdio: 'inherit' })
  const reqOut = execFileSync('/usr/bin/codesign', ['-dv', '-r-', appPath], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  })
  console.log(`[sign-mac-local] Signed successfully:\n${reqOut.trim()}`)
} catch (err) {
  console.warn('[sign-mac-local] Warning: local signing failed:', err instanceof Error ? err.message : err)
}
