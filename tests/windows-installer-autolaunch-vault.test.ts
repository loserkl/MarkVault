import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AUTO_LAUNCH_HIDDEN_ARG,
  buildLoginItemSettingsPayload,
  shouldStartWindowHidden
} from '../src/main/core/autoLaunch'
import {
  assertValidVaultTargetPath,
  formatVaultAccessError,
  probeVaultDirectoryWritable,
  resolveRecommendedDefaultVaultPath
} from '../src/main/core/vaultAccess'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!
    fs.rmSync(d, { recursive: true, force: true })
  }
})

describe('Windows installer, vault EPERM safety, and cross-platform auto-launch', () => {
  it('1. build/installer.nsh uses MarkVault.exe image matching (not $INSTDIR PowerShell) and cleans startup reg keys on uninstall', () => {
    const nshPath = path.resolve(__dirname, '../build/installer.nsh')
    const nsh = fs.readFileSync(nshPath, 'utf8')
    const builderYml = fs.readFileSync(path.resolve(__dirname, '../electron-builder.yml'), 'utf8')

    expect(builderYml).toContain('include: build/installer.nsh')
    expect(builderYml).toContain('differentialPackage: false')
    expect(builderYml).toContain('useZip: true')
    expect(builderYml).toContain('artifactName: ${productName}-${version}-win-${arch}.${ext}')
    expect(builderYml).toContain('- target: zip')
    expect(nsh).toContain('!macro customCheckAppRunning')
    expect(nsh).toContain('IMAGENAME eq ${APP_EXECUTABLE_FILENAME}')
    expect(nsh).toContain('taskkill /F /T /IM "${APP_EXECUTABLE_FILENAME}"')
    expect(nsh).not.toContain("StartsWith('$INSTDIR'")
    expect(nsh).toContain('SetFileAttributes "$INSTDIR\\${UNINSTALL_FILENAME}" NORMAL')
    expect(nsh).toContain('${If} $R3 == 1')
    expect(nsh).toContain('!macro customUnInstall')
    expect(nsh).toContain('Software\\Microsoft\\Windows\\CurrentVersion\\Run')
  })

  it('2. vaultAccess blocks selecting MarkVault install folder or Windows protected roots', () => {
    expect(() =>
      assertValidVaultTargetPath('C:\\Program Files\\MarkVault', {
        platform: 'win32',
        execPath: 'C:\\Program Files\\MarkVault\\MarkVault.exe'
      })
    ).toThrow(/受保护目录|软件安装目录/)

    expect(() =>
      assertValidVaultTargetPath('D:\\', {
        platform: 'win32'
      })
    ).toThrow(/磁盘根目录/)

    // Simulated MarkVault binary directory on disk
    const fakeInstallDir = makeTempDir('mv-install-dir-')
    fs.writeFileSync(path.join(fakeInstallDir, 'MarkVault.exe'), 'MZ')
    fs.mkdirSync(path.join(fakeInstallDir, 'resources'))
    expect(() =>
      assertValidVaultTargetPath(fakeInstallDir, {
        platform: 'win32',
        execPath: path.join(fakeInstallDir, 'MarkVault.exe')
      })
    ).toThrow(/软件安装目录/)
  })

  it('3. vaultAccess formats Windows EPERM into actionable Chinese recovery guidance', () => {
    const err = Object.assign(new Error("EPERM: operation not permitted, mkdir 'D:\\SONGGEDERUANJ\\data'"), {
      code: 'EPERM'
    })
    const formatted = formatVaultAccessError('D:\\SONGGEDERUANJ', err, 'win32')
    expect(formatted.message).toContain('EPERM')
    expect(formatted.message).toContain('受控文件夹访问')
    expect(formatted.message).toContain('使用推荐默认目录')
  })

  it('4. probeVaultDirectoryWritable succeeds on normal user directory and leaves zero probe files behind', () => {
    const dir = makeTempDir('mv-writable-vault-')
    const target = path.join(dir, 'MyVault')
    probeVaultDirectoryWritable(target)
    expect(fs.existsSync(target)).toBe(true)
    expect(fs.readdirSync(target)).toEqual([])
    expect(resolveRecommendedDefaultVaultPath('/Users/demo/Documents')).toBe(
      path.resolve('/Users/demo/Documents/MarkVault')
    )
  })

  it('5. autoLaunch binds PORTABLE_EXECUTABLE_FILE on Windows Portable instead of temp execPath', () => {
    const winPortable = buildLoginItemSettingsPayload({
      platform: 'win32',
      execPath: 'C:\\Users\\Alice\\AppData\\Local\\Temp\\2xYz\\MarkVault.exe',
      portableExecutableFile: 'D:\\Tools\\MarkVault-0.2.0-portable-x64.exe',
      openAtLogin: true,
      openAsHidden: true,
      isPackaged: true
    })
    expect(winPortable.supported).toBe(true)
    expect(winPortable.isPortableWindows).toBe(true)
    expect(winPortable.executablePath).toBe('D:\\Tools\\MarkVault-0.2.0-portable-x64.exe')
    expect(winPortable.payload).toEqual({
      openAtLogin: true,
      enabled: true,
      name: 'MarkVault',
      path: 'D:\\Tools\\MarkVault-0.2.0-portable-x64.exe',
      args: [AUTO_LAUNCH_HIDDEN_ARG]
    })

    const macApp = buildLoginItemSettingsPayload({
      platform: 'darwin',
      execPath: '/Applications/MarkVault.app/Contents/MacOS/MarkVault',
      openAtLogin: true,
      openAsHidden: false,
      isPackaged: true
    })
    expect(macApp.supported).toBe(true)
    expect(macApp.isPortableWindows).toBe(false)
    expect(macApp.payload).toEqual({
      openAtLogin: true
    })
  })

  it('6. shouldStartWindowHidden only hides window on explicit auto-launch hidden boot', () => {
    expect(
      shouldStartWindowHidden({
        argv: ['MarkVault.exe'],
        wasOpenedAtLogin: false,
        openAsHiddenPref: true
      })
    ).toBe(false)

    expect(
      shouldStartWindowHidden({
        argv: ['MarkVault.exe', AUTO_LAUNCH_HIDDEN_ARG],
        wasOpenedAtLogin: false,
        openAsHiddenPref: false
      })
    ).toBe(true)

    expect(
      shouldStartWindowHidden({
        argv: ['/Applications/MarkVault.app/Contents/MacOS/MarkVault'],
        wasOpenedAtLogin: true,
        openAsHiddenPref: true
      })
    ).toBe(true)
  })

  it('7. macOS DMG lossless ULMO optimization hook preserves cross-platform packaging safety', async () => {
    const builderYml = fs.readFileSync(path.resolve(__dirname, '../electron-builder.yml'), 'utf8')
    const hookPath = path.resolve(__dirname, '../scripts/optimize-mac-dmg.cjs')
    const hookSrc = fs.readFileSync(hookPath, 'utf8')

    expect(builderYml).toContain('afterAllArtifactBuild: scripts/optimize-mac-dmg.cjs')
    expect(builderYml).toContain('format: UDRO')
    expect(builderYml).toContain('writeUpdateInfo: false')
    expect(hookSrc).toContain("if (process.platform !== 'darwin') return []")
    expect(hookSrc).toContain("'-format', 'ULMO'")
    expect(hookSrc).toContain("'verify'")

    // Verify hook safely ignores non-DMG artifacts (e.g., Windows setup.exe / zip) without executing hdiutil
    const requireCjs = createRequire(import.meta.url)
    const hookMod = requireCjs(hookPath) as {
      default: (buildResult: { artifactPaths: string[] }) => Promise<string[]>
    }
    const result = await hookMod.default({
      artifactPaths: [
        path.resolve(__dirname, '../package.json'),
        path.resolve(__dirname, '../nonexistent-MarkVault.exe'),
        path.resolve(__dirname, '../nonexistent-MarkVault.zip')
      ]
    })
    expect(result).toEqual([])
  })

  it('8. Windows online bootstrapper NSIS script enforces SHA-256 verification, Chinese-path safety, and GitHub fallback', () => {
    const nsiPath = path.resolve(__dirname, '../build/online-installer.nsi')
    const nsi = fs.readFileSync(nsiPath, 'utf8')
    const builderScriptPath = path.resolve(__dirname, '../scripts/build-win-online-installer.mjs')
    const builderScript = fs.readFileSync(builderScriptPath, 'utf8')

    expect(nsi).toContain('Unicode true')
    expect(nsi).toContain('MUI_LANGUAGE "SimpChinese"')
    expect(nsi).toContain('StdUtils.HashFile')
    expect(nsi).toContain('"SHA2-256"')
    expect(nsi).toContain('Nsis7z::Extract')
    expect(nsi).toContain('/D /C copy /b /y part1.001+part2.002 setup.7z')
    expect(nsi).toContain('${GITHUB_SETUP_URL}')
    expect(nsi).toContain('${PART1_SHA256}')
    expect(nsi).toContain('${PART2_SHA256}')
    expect(nsi).toContain('${SETUP_SHA256}')
    expect(nsi).toContain('${If} ${Silent}')

    expect(builderScript).toContain('getMakeNsisPath')
    expect(builderScript).toContain('getNsisPluginsPath')
    expect(builderScript).toContain('convertIcon')
    expect(builderScript).toContain('INPUTCHARSET')
  })
})
