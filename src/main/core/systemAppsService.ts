/**
 * Cross-platform system application discovery, cached icon extraction, and safe launching
 * for the floating orb quick launcher. Never scans on popup open — scanning runs lazily
 * when the user opens the launcher's Settings view.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { app, dialog, shell, type BrowserWindow } from 'electron'
import type { OrbSystemAppCandidate } from '../../shared/floatingOrb'

const ICON_CACHE_MAX = 120
const appIconCache = new Map<string, string>()
let cachedScanResult: { at: number; apps: OrbSystemAppCandidate[] } | null = null
const SCAN_CACHE_TTL_MS = 60_000

const WINDOWS_IGNORED_RE = /\b(uninstall|卸载|readme|help|帮助|website|官网|manual|手册|changelog)\b/i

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
  if (typeof appPath !== 'string' || !appPath.trim()) return false
  const resolved = path.resolve(appPath)
  if (!path.isAbsolute(resolved)) return false
  if (platform === 'darwin') {
    return /\.app$/i.test(resolved)
  }
  if (platform === 'win32') {
    return /\.(exe|lnk|appref-ms)$/i.test(resolved)
  }
  return false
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
        // Check one subdirectory level (e.g. /Applications/Utilities or vendor folders)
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
  return appIconCache.get(appPath)
}

export async function getAppIconDataUrl(appPath: string): Promise<string | null> {
  if (!isValidSystemAppPath(appPath)) return null
  const cached = appIconCache.get(appPath)
  if (cached) return cached
  try {
    if (!fs.existsSync(appPath)) return null
    const image = await app.getFileIcon(appPath, { size: 'normal' })
    if (image.isEmpty()) return null
    const resized = image.resize({ width: 32, height: 32, quality: 'good' })
    const dataUrl = resized.toDataURL()
    if (appIconCache.size >= ICON_CACHE_MAX) {
      const oldestKey = appIconCache.keys().next().value
      if (oldestKey) appIconCache.delete(oldestKey)
    }
    appIconCache.set(appPath, dataUrl)
    return dataUrl
  } catch {
    return null
  }
}

export async function launchSystemApp(appPath: string): Promise<boolean> {
  if (!isValidSystemAppPath(appPath)) return false
  try {
    if (!fs.existsSync(appPath)) return false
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
