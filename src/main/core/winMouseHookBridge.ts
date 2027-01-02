import { spawn, type ChildProcessByStdio } from 'child_process'
import type { Readable, Writable } from 'stream'
import fs from 'fs'
import path from 'path'
import { renameSyncWithRetry } from './fsRetry'
import embeddedWinMouseHookScript from '../../../native/windows/markvault-mouse-hook.ps1?raw'
import type { GlobalShortcutId } from '../../shared/types'
import type { MacEventTapBinding, MacEventTapStatus } from './macEventTapBridge'

export function resolveWinMouseHookScriptPath(options: {
  isPackaged: boolean
  resourcesPath?: string
  appPath: string
}): string | null {
  if (process.platform !== 'win32') return null
  const candidates = options.isPackaged
    ? [
        options.resourcesPath
          ? path.join(options.resourcesPath, 'bin', 'markvault-mouse-hook.ps1')
          : ''
      ]
    : [
        path.join(options.appPath, 'native', 'windows', 'markvault-mouse-hook.ps1'),
        path.resolve(options.appPath, '..', '..', 'native', 'windows', 'markvault-mouse-hook.ps1'),
        path.join(process.cwd(), 'native', 'windows', 'markvault-mouse-hook.ps1')
      ]
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate
  }
  return null
}

/**
 * Lazy-spawned Windows WH_MOUSE_LL bridge implementing the same adapter surface as MacEventTapBridge.
 * Spawns PowerShell ONLY while at least one mouse shortcut binding is active (0 RAM/CPU when unused).
 */
export class WinMouseHookBridge {
  private proc: ChildProcessByStdio<Writable, Readable, null> | null = null
  private stdoutBuffer = ''
  private lastMouseBindings: MacEventTapBinding[] = []
  private paused = false
  private stopped = false
  private crashLoopHalted = false
  private recentCrashTimestamps: number[] = []
  private readonly platform: NodeJS.Platform
  private status: MacEventTapStatus

  constructor(
    private readonly deps: {
      scriptPath: string | null
      /** Fallback userData bin dir used to materialize the embedded .ps1 on hot-updated older Windows installs. */
      fallbackDir?: string
      platform?: NodeJS.Platform
      onTriggered: (id: GlobalShortcutId) => void
      onStatusChanged: (status: MacEventTapStatus) => void
    }
  ) {
    this.platform = deps.platform ?? process.platform
    this.status = {
      available: this.platform === 'win32' && (this.hasDiskScript() || this.canMaterializeFallback()),
      trusted: true,
      active: false,
      paused: false,
      count: 0
    }
  }

  private hasDiskScript(): boolean {
    return Boolean(this.deps.scriptPath && fs.existsSync(this.deps.scriptPath))
  }

  private canMaterializeFallback(): boolean {
    return Boolean(this.deps.fallbackDir && embeddedWinMouseHookScript.trim().length > 0)
  }

  /**
   * Returns an executable path to markvault-mouse-hook.ps1.
   * Prefers the packaged resources/bin copy; lazily materializes the hot-bundled script into
   * userData/bin only when an older Windows base installer upgraded via hot update lacks it.
   */
  resolveExecutableScriptPath(): string | null {
    if (this.hasDiskScript()) return this.deps.scriptPath!
    if (!this.canMaterializeFallback()) return null
    const dir = this.deps.fallbackDir!
    const targetPath = path.join(dir, 'markvault-mouse-hook.ps1')
    try {
      if (fs.existsSync(targetPath)) {
        const existing = fs.readFileSync(targetPath, 'utf8')
        if (existing === embeddedWinMouseHookScript) return targetPath
      }
      fs.mkdirSync(dir, { recursive: true })
      const tmpPath = `${targetPath}.${process.pid}.tmp`
      fs.writeFileSync(tmpPath, embeddedWinMouseHookScript, 'utf8')
      try {
        renameSyncWithRetry(tmpPath, targetPath)
      } catch (err) {
        try {
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath)
        } catch {
          // ignore temp cleanup failure
        }
        throw err
      }
      return targetPath
    } catch {
      return fs.existsSync(targetPath) ? targetPath : null
    }
  }

  getStatus(): MacEventTapStatus {
    return { ...this.status }
  }

  private updateStatus(next: Partial<MacEventTapStatus>): void {
    const merged: MacEventTapStatus = { ...this.status, ...next }
    const changed =
      merged.available !== this.status.available ||
      merged.trusted !== this.status.trusted ||
      merged.active !== this.status.active ||
      merged.paused !== this.status.paused ||
      merged.count !== this.status.count
    this.status = merged
    if (changed) this.deps.onStatusChanged({ ...this.status })
  }

  private writeCommand(payload: Record<string, unknown>): void {
    if (!this.proc || this.proc.killed || !this.proc.stdin.writable) return
    try {
      this.proc.stdin.write(`${JSON.stringify(payload)}\n`)
    } catch {
      // ignore EPIPE
    }
  }

  private ensureRunning(): boolean {
    if (this.stopped || this.crashLoopHalted || this.platform !== 'win32') return false
    const scriptPath = this.resolveExecutableScriptPath()
    if (!scriptPath) {
      this.updateStatus({ available: false, active: false, count: 0 })
      return false
    }
    if (this.proc && !this.proc.killed && this.proc.exitCode === null) return true

    try {
      const powershell = path.win32.join(
        process.env.SystemRoot || 'C:\\Windows',
        'System32',
        'WindowsPowerShell',
        'v1.0',
        'powershell.exe'
      )
      const child = spawn(
        powershell,
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
        { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }
      )
      this.proc = child
      this.stdoutBuffer = ''
      let childEmittedReady = false
      child.stdin.on('error', () => undefined)
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk: string) => {
        if (this.proc !== child) return
        this.stdoutBuffer += chunk
        let idx = this.stdoutBuffer.indexOf('\n')
        while (idx !== -1) {
          const line = this.stdoutBuffer.slice(0, idx).trim()
          this.stdoutBuffer = this.stdoutBuffer.slice(idx + 1)
          if (line) {
            try {
              const msg = JSON.parse(line) as { type?: string; id?: string; active?: boolean; paused?: boolean; count?: number }
              if (msg.type === 'triggered' && msg.id) {
                this.deps.onTriggered(msg.id as GlobalShortcutId)
              } else if (msg.type === 'ready' || msg.type === 'status') {
                const active = Boolean(msg.active)
                if (msg.type === 'ready' && active) {
                  childEmittedReady = true
                }
                this.updateStatus({
                  ...(msg.type === 'ready' && !active ? { available: false } : {}),
                  active,
                  paused: Boolean(msg.paused),
                  count: typeof msg.count === 'number' ? msg.count : 0
                })
                if (msg.type === 'ready' && active) {
                  if (this.paused) this.writeCommand({ cmd: 'pause' })
                  this.writeCommand({ cmd: 'configure', bindings: this.lastMouseBindings })
                }
              }
            } catch {
              // ignore malformed lines
            }
          }
          idx = this.stdoutBuffer.indexOf('\n')
        }
      })
      const onExit = (code?: number | null) => {
        if (this.proc !== child) return
        this.proc = null
        const now = Date.now()
        this.recentCrashTimestamps = this.recentCrashTimestamps.filter((t) => now - t < 15_000)
        this.recentCrashTimestamps.push(now)
        const failedBeforeReady = !childEmittedReady && (code !== 0 || code === null || code === undefined)
        const crashedTooOften = this.recentCrashTimestamps.length >= 3
        if (failedBeforeReady || crashedTooOften) {
          this.crashLoopHalted = true
          this.updateStatus({ available: false, active: false, count: 0 })
        } else {
          this.updateStatus({ active: false, count: 0 })
        }
      }
      child.on('exit', (code) => onExit(code))
      child.on('error', () => onExit(1))
      return true
    } catch {
      this.crashLoopHalted = true
      this.updateStatus({ available: false, active: false, count: 0 })
      return false
    }
  }

  configure(bindings: MacEventTapBinding[]): void {
    const mouseOnly = bindings.filter((b) => b.kind === 'mouse' && (b.mouseButton ?? 0) >= 2)
    this.lastMouseBindings = mouseOnly
    if (mouseOnly.length === 0) {
      this.suspend()
      return
    }
    if (this.ensureRunning()) {
      this.writeCommand({ cmd: 'configure', bindings: mouseOnly })
    }
  }

  setPaused(paused: boolean): void {
    this.paused = Boolean(paused)
    if (this.proc) {
      this.writeCommand({ cmd: this.paused ? 'pause' : 'resume' })
    }
  }

  reclaim(): void {
    // Manual reclaim resets any prior crash-loop halt (mirroring MacEventTapBridge) so user/wake
    // recovery can retry cleanly after whitelisting AV/EDR or waking from sleep.
    this.crashLoopHalted = false
    this.recentCrashTimestamps = []
    if (this.platform === 'win32' && (this.hasDiskScript() || this.canMaterializeFallback())) {
      // Update availability directly without re-entrant onStatusChanged while syncRegistrations runs.
      this.status = { ...this.status, available: true }
    }
    if (this.lastMouseBindings.length > 0) this.configure(this.lastMouseBindings)
  }

  refreshStatus(): void {
    if (this.proc) this.writeCommand({ cmd: 'status' })
  }

  suspend(immediateKill = false): void {
    const child = this.proc
    this.proc = null
    if (child) {
      try {
        child.stdin.write(`${JSON.stringify({ cmd: 'quit' })}\n`)
      } catch {
        // ignore
      }
      try {
        child.stdin.end()
      } catch {
        // ignore
      }
      if (immediateKill) {
        try {
          child.kill()
        } catch {
          // ignore
        }
      } else {
        setTimeout(() => {
          if (child.exitCode === null) {
            try { child.kill() } catch { /* ignore */ }
          }
        }, 200).unref()
      }
    }
    this.updateStatus({ active: false, paused: this.paused, count: 0 })
  }

  stop(): void {
    this.stopped = true
    this.lastMouseBindings = []
    this.suspend(true)
  }
}
