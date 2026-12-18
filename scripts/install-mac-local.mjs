import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

if (process.platform !== 'darwin') {
  process.exit(0)
}

const rootDir = path.resolve(import.meta.dirname, '..')
const builtAppPath = path.join(rootDir, 'dist', 'mac-arm64', 'MarkVault.app')
const targetAppPath = process.argv[2] || '/Applications/MarkVault.app'
const targetBinPath = path.join(targetAppPath, 'Contents', 'MacOS', 'MarkVault')
const signScriptPath = path.join(rootDir, 'scripts', 'sign-mac-local.mjs')

if (!fs.existsSync(builtAppPath)) {
  console.error(`[install-mac-local] Built app not found at ${builtAppPath}`)
  process.exit(1)
}

function listRunningTargetPids() {
  const res = spawnSync('/usr/bin/pgrep', ['-f', targetBinPath], { encoding: 'utf8' })
  if (res.status !== 0 || !res.stdout) return []
  return res.stdout
    .split(/\s+/)
    .map((s) => Number(s.trim()))
    .filter((pid) => Number.isInteger(pid) && pid > 0 && pid !== process.pid)
}

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function ensureTargetAppStopped() {
  let pids = listRunningTargetPids()
  if (pids.length === 0) return

  console.log(`[install-mac-local] Quitting running MarkVault before replacing ${targetAppPath} (PIDs: ${pids.join(', ')})...`)
  spawnSync('/usr/bin/osascript', ['-e', 'if application "MarkVault" is running then tell application "MarkVault" to quit'], { stdio: 'ignore' })

  const gracefulDeadline = Date.now() + 3000
  while (Date.now() < gracefulDeadline) {
    sleepMs(150)
    pids = listRunningTargetPids()
    if (pids.length === 0) return
  }

  console.log(`[install-mac-local] Force-stopping remaining MarkVault process(es): ${pids.join(', ')}`)
  spawnSync('/usr/bin/pkill', ['-f', targetBinPath], { stdio: 'ignore' })

  const termDeadline = Date.now() + 2000
  while (Date.now() < termDeadline) {
    sleepMs(150)
    pids = listRunningTargetPids()
    if (pids.length === 0) return
  }

  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // already exited
    }
  }
  sleepMs(200)
}

// Always stop any running instance RIGHT BEFORE replacing /Applications/MarkVault.app so
// macOS securityd/tccd never sees a stale process whose in-memory cdhash differs from disk (rc=-67034).
ensureTargetAppStopped()

fs.rmSync(targetAppPath, { recursive: true, force: true })
execFileSync('/bin/cp', ['-R', builtAppPath, targetAppPath], { stdio: 'inherit' })
execFileSync('/usr/bin/xattr', ['-cr', targetAppPath], { stdio: 'inherit' })
execFileSync(process.execPath, [signScriptPath, targetAppPath], { stdio: 'inherit' })
