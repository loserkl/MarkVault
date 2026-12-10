import { execFileSync } from 'node:child_process'
import fs from 'node:fs'

if (process.platform !== 'darwin') {
  process.exit(0)
}

const appPath = process.argv[2] || '/Applications/MarkVault.app'
if (!fs.existsSync(appPath)) {
  console.log(`[sign-mac-local] App not found at ${appPath}, skipping.`)
  process.exit(0)
}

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
  if (explicit) return explicit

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
    return preferred.hash
  }

  // Also accept a locally created self-signed "MarkVault Local Dev" code-signing cert even if trust is still default
  const allRaw = execFileSync('/usr/bin/security', ['find-identity', '-p', 'codesigning'], {
    encoding: 'utf8'
  })
  const all = parseIdentities(allRaw)
  const localMarkVault =
    all.find((i) => i.name === 'MarkVault Local Dev') ??
    all.find((i) => /MarkVault/i.test(i.name))
  return localMarkVault ? localMarkVault.hash : null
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
    execFileSync(
      '/usr/bin/codesign',
      ['--force', '--deep', '--sign', '-', '--identifier', 'com.markvault.app', appPath],
      { stdio: 'inherit' }
    )
    process.exit(0)
  }

  console.log(`[sign-mac-local] Signing ${appPath} with stable identity ${identity}...`)
  execFileSync(
    '/usr/bin/codesign',
    ['--force', '--deep', '--sign', identity, '--identifier', 'com.markvault.app', appPath],
    { stdio: 'inherit' }
  )
  const reqOut = execFileSync('/usr/bin/codesign', ['-dv', '-r-', appPath], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  })
  console.log(`[sign-mac-local] Signed successfully:\n${reqOut.trim()}`)
} catch (err) {
  console.warn('[sign-mac-local] Warning: local signing failed:', err instanceof Error ? err.message : err)
}
