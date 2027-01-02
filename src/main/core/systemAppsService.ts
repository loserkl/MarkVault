/**
 * Cross-platform system application discovery, true full-color icon extraction (with
 * in-flight dedupe, concurrency throttling, negative cache, memory LRU + disk cache),
 * and safe launching for the floating orb quick launcher.
 */
import { createHash } from 'node:crypto'
import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { app, dialog, shell, type BrowserWindow } from 'electron'
import type { OrbSystemAppCandidate } from '../../shared/floatingOrb'
import { renameSyncWithRetry } from './fsRetry'

const execFileAsync = promisify(execFile)
const ICON_CACHE_MAX = 160
const MAX_CONCURRENT_ICON_JOBS = 3
const appIconCache = new Map<string, string>()
const missingDiskIconPaths = new Map<string, number>()
const MISSING_DISK_ICON_TTL_MS = 10_000
const failedIconPaths = new Map<string, number>()
const FAILED_ICON_TTL_MS = 5 * 60_000
const inFlightIcons = new Map<string, Promise<string | null>>()
const iconWaitQueue: Array<() => void> = []
let activeIconJobs = 0
let cachedScanResult: { at: number; apps: OrbSystemAppCandidate[] } | null = null
const SCAN_CACHE_TTL_MS = 60_000

const WINDOWS_IGNORED_RE = /\b(?:uninstall|readme|help|website|manual|changelog)\b|卸载|帮助|官网|手册/i

function runWithIconSlot<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      activeIconJobs += 1
      task()
        .then(resolve, reject)
        .finally(() => {
          activeIconJobs = Math.max(0, activeIconJobs - 1)
          const next = iconWaitQueue.shift()
          if (next) next()
        })
    }
    if (activeIconJobs < MAX_CONCURRENT_ICON_JOBS) {
      start()
    } else {
      iconWaitQueue.push(start)
    }
  })
}

export function cleanAppDisplayName(appPath: string, platform: NodeJS.Platform = process.platform): string {
  const base = path.basename(appPath)
  if (platform === 'darwin') {
    return base.replace(/\.app$/i, '').trim() || base
  }
  return base.replace(/\.(lnk|exe|appref-ms)$/i, '').trim() || base
}

export function isValidSystemAppPath(
  appPath: string,
  platform: NodeJS.Platform = process.platform
): boolean {
  if (typeof appPath !== 'string') return false
  const trimmed = appPath.trim()
  if (!trimmed) return false
  const isAbs =
    platform === 'win32'
      ? /^[a-zA-Z]:[\\/]/.test(trimmed) || /^\\\\[^\\]+\\[^\\]+/.test(trimmed)
      : path.posix.isAbsolute(trimmed)
  if (!isAbs) return false
  if (platform === 'darwin') {
    return /\.app$/i.test(trimmed)
  }
  if (platform === 'win32') {
    return /\.(exe|lnk|appref-ms)$/i.test(trimmed)
  }
  return false
}

function getIconCacheDir(): string | null {
  try {
    const dir = path.join(app.getPath('userData'), 'orb-app-icons')
    fs.mkdirSync(dir, { recursive: true })
    return dir
  } catch {
    return null
  }
}

function rememberIcon(appPath: string, dataUrl: string): string {
  failedIconPaths.delete(appPath)
  missingDiskIconPaths.delete(appPath)
  if (appIconCache.size >= ICON_CACHE_MAX) {
    const oldestKey = appIconCache.keys().next().value
    if (oldestKey) appIconCache.delete(oldestKey)
  }
  appIconCache.set(appPath, dataUrl)
  return dataUrl
}

function computeIconDiskPath(appPath: string): string | null {
  const dir = getIconCacheDir()
  if (!dir) return null
  let mtimeMs = 0
  try {
    mtimeMs = fs.statSync(appPath).mtimeMs
  } catch {
    // ignore stat error
  }
  const hash = createHash('sha1').update(`v2:${appPath}:${mtimeMs}`).digest('hex').slice(0, 20)
  return path.join(dir, `${hash}.png`)
}

function tempPathFor(diskPath: string): string {
  return `${diskPath}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp.png`
}

function safeUnlink(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath)
  } catch {
    // ignore cleanup error
  }
}

function scanMacApplications(): OrbSystemAppCandidate[] {
  const roots = [
    '/Applications',
    '/System/Applications',
    '/System/Applications/Utilities',
    path.join(os.homedir(), 'Applications')
  ]
  const seen = new Set<string>()
  const out: OrbSystemAppCandidate[] = []

  const visit = (dir: string, depth: number) => {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const full = path.join(dir, entry.name)
      if (/\.app$/i.test(entry.name)) {
        if (seen.has(full)) continue
        seen.add(full)
        out.push({ name: cleanAppDisplayName(full, 'darwin'), path: full })
      } else if (depth === 0 && entry.isDirectory()) {
        visit(full, depth + 1)
      }
    }
  }

  for (const root of roots) {
    visit(root, 0)
  }
  out.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  return out
}

function scanWindowsStartMenuApps(): OrbSystemAppCandidate[] {
  const roots = [
    process.env.ProgramData
      ? path.join(process.env.ProgramData, 'Microsoft', 'Windows', 'Start Menu', 'Programs')
      : '',
    process.env.APPDATA
      ? path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs')
      : ''
  ].filter(Boolean)

  const seenNames = new Set<string>()
  const out: OrbSystemAppCandidate[] = []

  const visit = (dir: string, depth: number) => {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory() && depth < 2) {
        visit(full, depth + 1)
        continue
      }
      if (!/\.lnk$/i.test(entry.name)) continue
      const displayName = cleanAppDisplayName(full, 'win32')
      if (!displayName || WINDOWS_IGNORED_RE.test(displayName)) continue
      const key = displayName.toLowerCase()
      if (seenNames.has(key)) continue
      seenNames.add(key)
      out.push({ name: displayName, path: full })
    }
  }

  for (const root of roots) {
    visit(root, 0)
  }
  out.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  return out
}

export async function scanInstalledSystemApps(forceRefresh = false): Promise<OrbSystemAppCandidate[]> {
  if (!forceRefresh && cachedScanResult && Date.now() - cachedScanResult.at < SCAN_CACHE_TTL_MS) {
    return cachedScanResult.apps
  }
  const apps =
    process.platform === 'darwin'
      ? scanMacApplications()
      : process.platform === 'win32'
        ? scanWindowsStartMenuApps()
        : []
  cachedScanResult = { at: Date.now(), apps }
  return apps
}

export function getCachedAppIconDataUrl(appPath: string): string | undefined {
  const mem = appIconCache.get(appPath)
  if (mem) return mem
  const missAt = missingDiskIconPaths.get(appPath)
  if (missAt && Date.now() - missAt < MISSING_DISK_ICON_TTL_MS) return undefined
  const disk = computeIconDiskPath(appPath)
  if (disk && fs.existsSync(disk)) {
    try {
      const buf = fs.readFileSync(disk)
      if (buf.length > 0) {
        return rememberIcon(appPath, `data:image/png;base64,${buf.toString('base64')}`)
      }
    } catch {
      // ignore disk cache read error
    }
  }
  missingDiskIconPaths.set(appPath, Date.now())
  return undefined
}

async function resolveMacIcnsPath(appPath: string): Promise<string | null> {
  const resourcesDir = path.join(appPath, 'Contents', 'Resources')
  const plistPath = path.join(appPath, 'Contents', 'Info.plist')
  const tryNames: string[] = []

  if (fs.existsSync(plistPath)) {
    for (const key of ['CFBundleIconFile', 'CFBundleIconName']) {
      try {
        const { stdout } = await execFileAsync(
          'plutil',
          ['-extract', key, 'raw', '-o', '-', plistPath],
          { timeout: 1500 }
        )
        const val = stdout.trim()
        if (val) {
          tryNames.push(val.endsWith('.icns') ? val : `${val}.icns`)
        }
      } catch {
        // key absent or plist unreadable
      }
    }
  }

  tryNames.push('AppIcon.icns', 'app.icns', 'icon.icns')
  for (const name of tryNames) {
    const candidate = path.join(resourcesDir, path.basename(name))
    if (fs.existsSync(candidate)) return candidate
  }

  try {
    const files = fs.readdirSync(resourcesDir)
    const firstIcns = files.find((f) => /\.icns$/i.test(f))
    if (firstIcns) return path.join(resourcesDir, firstIcns)
  } catch {
    // ignore missing Resources folder
  }
  return null
}

async function extractMacIconViaWorkspace(appPath: string, outPng: string): Promise<boolean> {
  const script = `
ObjC.import('AppKit');
ObjC.import('Foundation');
function run(argv) {
  var appPath = argv[0];
  var outPath = argv[1];
  var img = $.NSWorkspace.sharedWorkspace.iconForFile(appPath);
  if (!img) return 'NO_IMG';
  var rect = $.NSMakeRect(0, 0, 64, 64);
  var rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(
    null, 64, 64, 8, 4, true, false, $.NSCalibratedRGBColorSpace, 0, 0
  );
  $.NSGraphicsContext.saveGraphicsState;
  var ctx = $.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep);
  $.NSGraphicsContext.setCurrentContext(ctx);
  img.drawInRectFromRectOperationFraction(rect, $.NSZeroRect, $.NSCompositingOperationSourceOver, 1.0);
  ctx.flushGraphics;
  $.NSGraphicsContext.restoreGraphicsState;
  var data = rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $.NSDictionary.dictionary);
  if (!data) return 'NO_PNG';
  return data.writeToFileAtomically(outPath, true) ? 'OK' : 'WRITE_FAIL';
}`
  try {
    const { stdout } = await execFileAsync(
      'osascript',
      ['-l', 'JavaScript', '-e', script, appPath, outPng],
      { timeout: 3000 }
    )
    return stdout.trim() === 'OK' && fs.existsSync(outPng) && fs.statSync(outPng).size > 0
  } catch {
    return false
  }
}

async function commitExtractedIcon(appPath: string, tmpPath: string, diskPath: string): Promise<string | null> {
  try {
    if (!fs.existsSync(tmpPath) || fs.statSync(tmpPath).size === 0) {
      safeUnlink(tmpPath)
      return null
    }
    const buf = fs.readFileSync(tmpPath)
    try {
      renameSyncWithRetry(tmpPath, diskPath)
    } catch {
      safeUnlink(tmpPath)
    }
    return rememberIcon(appPath, `data:image/png;base64,${buf.toString('base64')}`)
  } catch {
    safeUnlink(tmpPath)
    return null
  }
}

async function extractMacAppIcon(appPath: string, diskPath: string): Promise<string | null> {
  const icns = await resolveMacIcnsPath(appPath)
  if (icns) {
    const tmpPath = tempPathFor(diskPath)
    try {
      await execFileAsync(
        'sips',
        ['-s', 'format', 'png', '-z', '64', '64', icns, '--out', tmpPath],
        { timeout: 2500 }
      )
      const committed = await commitExtractedIcon(appPath, tmpPath, diskPath)
      if (committed) return committed
    } catch {
      safeUnlink(tmpPath)
    }
  }

  const tmpPath = tempPathFor(diskPath)
  if (await extractMacIconViaWorkspace(appPath, tmpPath)) {
    const committed = await commitExtractedIcon(appPath, tmpPath, diskPath)
    if (committed) return committed
  } else {
    safeUnlink(tmpPath)
  }
  return null
}

export async function getAppIconDataUrl(appPath: string): Promise<string | null> {
  if (!isValidSystemAppPath(appPath)) return null
  const cached = getCachedAppIconDataUrl(appPath)
  if (cached) return cached

  const failedAt = failedIconPaths.get(appPath)
  if (failedAt && Date.now() - failedAt < FAILED_ICON_TTL_MS) return null

  const existing = inFlightIcons.get(appPath)
  if (existing) return existing

  const job = runWithIconSlot(async () => {
    const rechecked = getCachedAppIconDataUrl(appPath)
    if (rechecked) return rechecked
    if (!fs.existsSync(appPath)) return null

    const diskPath = computeIconDiskPath(appPath)
    if (process.platform === 'darwin' && diskPath) {
      const macIcon = await extractMacAppIcon(appPath, diskPath)
      if (macIcon) return macIcon
    }

    try {
      const image = await app.getFileIcon(appPath, { size: 'large' })
      if (image.isEmpty()) {
        failedIconPaths.set(appPath, Date.now())
        return null
      }
      const resized = image.resize({ width: 64, height: 64, quality: 'good' })
      const png = resized.toPNG()
      if (png.length === 0) {
        failedIconPaths.set(appPath, Date.now())
        return null
      }
      if (diskPath) {
        const tmpPath = tempPathFor(diskPath)
        try {
          fs.writeFileSync(tmpPath, png)
          renameSyncWithRetry(tmpPath, diskPath)
        } catch {
          safeUnlink(tmpPath)
        }
      }
      return rememberIcon(appPath, `data:image/png;base64,${png.toString('base64')}`)
    } catch {
      failedIconPaths.set(appPath, Date.now())
      return null
    }
  }).finally(() => {
    inFlightIcons.delete(appPath)
  })

  inFlightIcons.set(appPath, job)
  return job
}

export async function launchSystemApp(appPath: string): Promise<boolean> {
  if (!isValidSystemAppPath(appPath)) return false
  try {
    if (!fs.existsSync(appPath)) return false
    if (process.platform === 'darwin') {
      // Spawn `open -a` directly (< 5ms) instead of awaiting shell.openPath (NSWorkspace main-thread stall).
      try {
        const child = spawn('/usr/bin/open', ['-a', appPath], {
          detached: true,
          stdio: 'ignore'
        })
        child.once('error', () => {
          void shell.openPath(appPath).catch(() => undefined)
        })
        child.unref()
        return true
      } catch {
        const err = await shell.openPath(appPath)
        return err === ''
      }
    }
    if (process.platform === 'win32' && /\.exe$/i.test(appPath)) {
      // Direct process spawn skips ShellExecuteW COM latency (~0.5–1.5s); fall back on UAC/elevation error.
      try {
        const child = spawn(appPath, [], {
          cwd: path.dirname(appPath),
          detached: true,
          stdio: 'ignore',
          windowsHide: false
        })
        child.once('error', () => {
          void shell.openPath(appPath).catch(() => undefined)
        })
        child.unref()
        return true
      } catch {
        const err = await shell.openPath(appPath)
        return err === ''
      }
    }
    const err = await shell.openPath(appPath)
    return err === ''
  } catch {
    return false
  }
}

export async function pickSystemAppWithDialog(
  parent?: BrowserWindow | null
): Promise<OrbSystemAppCandidate | null> {
  const isMac = process.platform === 'darwin'
  const options: Electron.OpenDialogOptions = isMac
    ? {
        title: '选择要添加的系统应用',
        defaultPath: '/Applications',
        properties: ['openFile'],
        filters: [{ name: '应用程序', extensions: ['app'] }]
      }
    : {
        title: '选择要添加的应用程序',
        properties: ['openFile'],
        filters: [{ name: '应用程序或快捷方式', extensions: ['exe', 'lnk', 'appref-ms'] }]
      }
  const result = parent && !parent.isDestroyed()
    ? await dialog.showOpenDialog(parent, options)
    : await dialog.showOpenDialog(options)
  if (result.canceled || result.filePaths.length === 0) return null
  const chosen = result.filePaths[0]
  if (!isValidSystemAppPath(chosen) || !fs.existsSync(chosen)) return null
  return { name: cleanAppDisplayName(chosen), path: chosen }
}
