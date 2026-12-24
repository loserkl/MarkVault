/**
 * Minimal, crash-proof Electron bootstrapper for MarkVault signed hot-bundle updates.
 * - In development (`!app.isPackaged`), boots built-in `./index.js` directly with zero overhead.
 * - In packaged builds, resolves the verified hot bundle in `<userData>/updates/bundles/<ver>/`,
 *   exposes `app.asar/node_modules` via `NODE_PATH` (inherited by both main & SyncWorker threads),
 *   runs the crash-loop watchdog, and falls back synchronously to built-in `./index.js` on any error.
 */
import Module, { createRequire } from 'node:module'
import path from 'node:path'
import { app } from 'electron'
import { CURRENT_RUNTIME_ABI } from '../shared/updateConfig'
import { recordHotBootFailure, resolveBootTarget } from './core/hotUpdateState'

const dynamicRequire = createRequire(__filename)

function injectBuiltinNodeModulesPath(): void {
  const appPath = app.getAppPath()
  const candidates: string[] = []
  if (appPath.endsWith('.asar')) {
    candidates.push(path.join(`${appPath}.unpacked`, 'node_modules'))
  }
  candidates.push(path.join(appPath, 'node_modules'))

  const current = process.env.NODE_PATH || ''
  const parts = current ? current.split(path.delimiter).filter(Boolean) : []
  let changed = false
  for (let i = candidates.length - 1; i >= 0; i--) {
    const dir = candidates[i]
    if (!parts.includes(dir)) {
      parts.unshift(dir)
      changed = true
    }
  }
  if (changed) {
    process.env.NODE_PATH = parts.join(path.delimiter)
    const mod = Module as typeof Module & { _initPaths?: () => void }
    mod._initPaths?.()
  }
}

function boot(): void {
  // Acquire single-instance lock BEFORE resolveBootTarget() so secondary instances
  // (e.g. Windows relaunch handoff or accidental double-click during startup) exit
  // immediately without incrementing pendingAttempts and triggering a false rollback.
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.markvault.app')
  }
  const gotSingleInstanceLock = app.requestSingleInstanceLock()
  if (!gotSingleInstanceLock) {
    app.quit()
    return
  }
  process.env.MARKVAULT_SINGLE_INSTANCE_LOCKED = '1'

  const builtinVersion = app.getVersion()
  const updatesDir = path.join(app.getPath('userData'), 'updates')
  process.env.MARKVAULT_BUILTIN_VERSION = builtinVersion
  process.env.MARKVAULT_HOT_UPDATES_DIR = updatesDir

  const allowHotBoot = app.isPackaged || process.env.MARKVAULT_ALLOW_DEV_HOT_BUNDLE === '1'
  if (!allowHotBoot) {
    process.env.MARKVAULT_ACTIVE_VERSION = builtinVersion
    process.env.MARKVAULT_UPDATE_SOURCE = 'builtin'
    dynamicRequire(path.join(__dirname, 'index.js'))
    return
  }

  const target = resolveBootTarget({
    updatesDir,
    builtinVersion,
    runtimeAbi: CURRENT_RUNTIME_ABI
  })

  if (target.mode === 'hot-bundle') {
    injectBuiltinNodeModulesPath()
    process.env.MARKVAULT_ACTIVE_VERSION = target.version
    process.env.MARKVAULT_UPDATE_SOURCE = 'hot-bundle'
    process.env.MARKVAULT_ACTIVE_BUNDLE_DIR = target.bundleDir
    try {
      dynamicRequire(target.mainEntryPath)
      return
    } catch (err) {
      const detail = err instanceof Error ? err.stack || err.message : String(err)
      console.error(`[MarkVault Bootstrap] Hot bundle ${target.version} failed to boot; rolling back:`, err)
      recordHotBootFailure(updatesDir, target.version, builtinVersion, CURRENT_RUNTIME_ABI, detail)
    }
  }

  process.env.MARKVAULT_ACTIVE_VERSION = builtinVersion
  process.env.MARKVAULT_UPDATE_SOURCE = 'builtin'
  delete process.env.MARKVAULT_ACTIVE_BUNDLE_DIR
  dynamicRequire(path.join(__dirname, 'index.js'))
}

boot()
