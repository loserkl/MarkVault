// 将 electron-builder 生成的 macOS DMG 无损重压缩为 ULMO（LZMA）格式，
// 不改动 .app 内任何文件与代码签名，仅降低安装包体积以适配国内单文件分发。
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

function formatMiB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`
}

function recompressDmgToUlmo(dmgPath) {
  const beforeSize = fs.statSync(dmgPath).size
  const dir = path.dirname(dmgPath)
  const base = path.basename(dmgPath, '.dmg')
  const tmpPath = path.join(dir, `.${base}.ulmo-tmp.dmg`)

  fs.rmSync(tmpPath, { force: true })
  try {
    execFileSync('hdiutil', ['convert', dmgPath, '-format', 'ULMO', '-quiet', '-ov', '-o', tmpPath], {
      stdio: 'inherit'
    })
    execFileSync('hdiutil', ['verify', '-quiet', tmpPath], {
      stdio: 'inherit'
    })
    const afterSize = fs.statSync(tmpPath).size
    if (afterSize <= 0) {
      throw new Error(`ULMO output DMG is empty: ${tmpPath}`)
    }
    fs.renameSync(tmpPath, dmgPath)
    console.log(
      `[optimize-mac-dmg] ${path.basename(dmgPath)}: ${formatMiB(beforeSize)} -> ${formatMiB(afterSize)} (ULMO lossless)`
    )
  } catch (err) {
    fs.rmSync(tmpPath, { force: true })
    throw err
  }
}

exports.recompressDmgToUlmo = recompressDmgToUlmo

exports.default = async function afterAllArtifactBuild(buildResult) {
  if (process.platform !== 'darwin') return []
  const artifacts = Array.isArray(buildResult?.artifactPaths) ? buildResult.artifactPaths : []
  for (const artifactPath of artifacts) {
    if (typeof artifactPath === 'string' && artifactPath.endsWith('.dmg') && fs.existsSync(artifactPath)) {
      recompressDmgToUlmo(artifactPath)
    }
  }
  return []
}
