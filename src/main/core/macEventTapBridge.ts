import { spawn, type ChildProcessByStdio } from 'child_process'
import type { Readable, Writable } from 'stream'
import fs from 'fs'
import path from 'path'
import type { GlobalShortcutId } from '../../shared/types'

export interface MacEventTapBinding {
  id: GlobalShortcutId
  kind?: 'key' | 'mouse'
  keyCode: number
  mouseButton?: number
  cmd: boolean
  ctrl: boolean
  alt: boolean
  shift: boolean
}

export interface MacEventTapStatus {
  available: boolean
  trusted: boolean
  active: boolean
  paused: boolean
  count: number
}

// Standard macOS ANSI virtual key codes (HIToolbox/Events.h)
const MAC_VIRTUAL_KEYCODES: Record<string, number> = {
  A: 0,
  S: 1,
  D: 2,
  F: 3,
  H: 4,
  G: 5,
  Z: 6,
  X: 7,
  C: 8,
  V: 9,
  B: 11,
  Q: 12,
  W: 13,
  E: 14,
  R: 15,
  Y: 16,
  T: 17,
  '1': 18,
  '2': 19,
  '3': 20,
  '4': 21,
  '6': 22,
  '5': 23,
  '=': 24,
  '9': 25,
  '7': 26,
  '-': 27,
  '8': 28,
  '0': 29,
  ']': 30,
  O: 31,
  U: 32,
  '[': 33,
  I: 34,
  P: 35,
  ENTER: 36,
  RETURN: 36,
  L: 37,
  J: 38,
  "'": 39,
  K: 40,
  ';': 41,
  '\\': 42,
  ',': 43,
  '/': 44,
  N: 45,
  M: 46,
  '.': 47,
  TAB: 48,
  SPACE: 49,
  '`': 50,
  BACKSPACE: 51,
  ESCAPE: 53,
  ESC: 53,
  F5: 96,
  F6: 97,
  F7: 98,
  F3: 99,
  F8: 100,
  F9: 101,
  F11: 103,
  F10: 109,
  F12: 111,
  HOME: 115,
  PAGEUP: 116,
  DELETE: 117,
  F4: 118,
  END: 119,
  F2: 120,
  PAGEDOWN: 121,
  F1: 122,
  LEFT: 123,
  RIGHT: 124,
  DOWN: 125,
  UP: 126
}

const MAC_MOUSE_BUTTONS: Record<string, number> = {
  MOUSEMIDDLE: 2,
  MIDDLECLICK: 2,
  MOUSE4: 3,
  XBUTTON1: 3,
  MOUSEBACK: 3,
  MOUSE5: 4,
  XBUTTON2: 4,
  MOUSEFORWARD: 4
}

/**
 * Converts a normalized Electron accelerator (e.g. "Control+Alt+K", "Command+Mouse4")
 * into a physical macOS CGEventTap binding specification.
 */
export function acceleratorToMacEventTapSpec(
  id: GlobalShortcutId,
  accelerator: string,
  platform: NodeJS.Platform = 'darwin'
): MacEventTapBinding | null {
  const tokens = accelerator
    .split('+')
    .map((t) => t.trim())
    .filter(Boolean)
  if (tokens.length === 0) return null

  const mainRaw = tokens[tokens.length - 1].toUpperCase()
  const mouseButton = MAC_MOUSE_BUTTONS[mainRaw]
  const keyCode = mouseButton === undefined ? MAC_VIRTUAL_KEYCODES[mainRaw] : -1
  if (mouseButton === undefined && keyCode === undefined) return null

  let cmd = false
  let ctrl = false
  let alt = false
  let shift = false

  for (let i = 0; i < tokens.length - 1; i++) {
    const mod = tokens[i].toLowerCase()
    if (mod === 'commandorcontrol' || mod === 'cmdorctrl' || mod === 'mod') {
      if (platform === 'darwin') cmd = true
      else ctrl = true
    } else if (mod === 'command' || mod === 'cmd' || mod === 'super') {
      cmd = true
    } else if (mod === 'control' || mod === 'ctrl') {
      ctrl = true
    } else if (mod === 'alt' || mod === 'option') {
      alt = true
    } else if (mod === 'shift') {
      shift = true
    } else {
      return null
    }
  }

  return mouseButton !== undefined
    ? { id, kind: 'mouse', keyCode: -1, mouseButton, cmd, ctrl, alt, shift }
    : { id, kind: 'key', keyCode, cmd, ctrl, alt, shift }
}

export function resolveMacEventTapHelperPath(options: {
  isPackaged: boolean
  resourcesPath?: string
  appPath: string
}): string | null {
  if (process.platform !== 'darwin') return null
  const candidates = options.isPackaged
    ? [
        options.resourcesPath
          ? path.join(options.resourcesPath, 'bin', 'markvault-hotkey-tap')
          : ''
      ]
    : [
        path.join(options.appPath, 'build', 'mac', 'markvault-hotkey-tap'),
        path.resolve(options.appPath, '..', '..', 'build', 'mac', 'markvault-hotkey-tap'),
        path.join(process.cwd(), 'build', 'mac', 'markvault-hotkey-tap')
      ]

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate
    }
  }
  return null
}

export interface MacEventTapBridgeDeps {
  helperPath: string | null
  onTriggered: (id: GlobalShortcutId) => void
  onStatusChanged: (status: MacEventTapStatus) => void
}

/**
 * macOS CGEventTap 高优先级全局热键守护进程桥接类。
 * 作者：Xuesong Tang
 */
export class MacEventTapBridge {
  private proc: ChildProcessByStdio<Writable, Readable, null> | null = null
  private stdoutBuffer = ''
  private lastBindings: MacEventTapBinding[] = []
  private paused = false
  private stopped = false
  private recentCrashTimestamps: number[] = []
  private nextAllowedSpawnAt = 0
  private crashLoopHalted = false
  private status: MacEventTapStatus
  private lastTriggeredFrontPid: { pid: number; at: number } | null = null
  private pasteReqSeq = 0
  private pendingPasteResolvers = new Map<
    string,
    { resolve: (ok: boolean) => void; timer: ReturnType<typeof setTimeout> }
  >()

  constructor(private readonly deps: MacEventTapBridgeDeps) {
    this.status = {
      available: Boolean(deps.helperPath && fs.existsSync(deps.helperPath)),
      trusted: false,
      active: false,
      paused: false,
      count: 0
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
    if (changed) {
      this.deps.onStatusChanged({ ...this.status })
    }
  }

  private ensureRunning(): boolean {
    if (this.stopped || this.crashLoopHalted) return false
    if (!this.deps.helperPath || !fs.existsSync(this.deps.helperPath)) {
      this.updateStatus({ available: false, active: false, count: 0 })
      return false
    }
    if (this.proc && !this.proc.killed && this.proc.exitCode === null) {
      return true
    }
    if (Date.now() < this.nextAllowedSpawnAt) {
      return false
    }

    try {
      const child = spawn(this.deps.helperPath, [], {
        stdio: ['pipe', 'pipe', 'ignore']
      })
      this.proc = child
      this.stdoutBuffer = ''
      // Prevent unhandled async EPIPE errors when writing to stdin right as helper exits
      child.stdin.on('error', () => {
        // ignore broken pipe
      })

      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk: string) => {
        if (this.proc !== child) return
        this.stdoutBuffer += chunk
        if (this.stdoutBuffer.length > 256_000) {
          this.stdoutBuffer = this.stdoutBuffer.slice(-64_000)
        }
        let idx = this.stdoutBuffer.indexOf('\n')
        while (idx !== -1) {
          const line = this.stdoutBuffer.slice(0, idx).trim()
          this.stdoutBuffer = this.stdoutBuffer.slice(idx + 1)
          if (line) this.handleLine(line)
          idx = this.stdoutBuffer.indexOf('\n')
        }
      })

      const recordUnexpectedExit = () => {
        const now = Date.now()
        this.recentCrashTimestamps = this.recentCrashTimestamps.filter((ts) => now - ts < 60_000)
        this.recentCrashTimestamps.push(now)
        if (this.recentCrashTimestamps.length >= 5) {
          this.crashLoopHalted = true
        } else {
          const backoffMs = Math.min(15_000, 500 * 2 ** (this.recentCrashTimestamps.length - 1))
          this.nextAllowedSpawnAt = now + backoffMs
        }
      }

      child.on('exit', () => {
        if (this.proc !== child) return
        this.proc = null
        this.settleAllPendingPastes(false)
        recordUnexpectedExit()
        this.updateStatus({ active: false, count: 0 })
      })

      child.on('error', () => {
        if (this.proc !== child) return
        this.proc = null
        this.settleAllPendingPastes(false)
        recordUnexpectedExit()
        this.updateStatus({ active: false, count: 0 })
      })

      return true
    } catch {
      this.updateStatus({ available: false, active: false, count: 0 })
      return false
    }
  }

  private settleAllPendingPastes(ok: boolean): void {
    for (const [, entry] of this.pendingPasteResolvers) {
      clearTimeout(entry.timer)
      entry.resolve(ok)
    }
    this.pendingPasteResolvers.clear()
  }

  private handleLine(line: string): void {
    try {
      const msg = JSON.parse(line) as {
        type?: string
        id?: GlobalShortcutId
        frontPid?: number
        reqId?: string
        ok?: boolean
        trusted?: boolean
        active?: boolean
        paused?: boolean
        count?: number
      }
      if (msg.type === 'triggered' && msg.id) {
        if (typeof msg.frontPid === 'number' && Number.isInteger(msg.frontPid) && msg.frontPid > 0) {
          this.lastTriggeredFrontPid = { pid: msg.frontPid, at: Date.now() }
        }
        this.deps.onTriggered(msg.id)
      } else if (msg.type === 'paste-done' && typeof msg.reqId === 'string') {
        const pending = this.pendingPasteResolvers.get(msg.reqId)
        if (pending) {
          this.pendingPasteResolvers.delete(msg.reqId)
          clearTimeout(pending.timer)
          pending.resolve(Boolean(msg.ok))
        }
      } else if (msg.type === 'ready' || msg.type === 'status') {
        this.updateStatus({
          available: true,
          trusted: Boolean(msg.trusted),
          active: Boolean(msg.active),
          paused: Boolean(msg.paused),
          count: typeof msg.count === 'number' ? msg.count : 0
        })
      }
    } catch {
      // ignore malformed output lines
    }
  }

  /**
   * Consume the frontmost external PID captured in-process by the native Swift helper
   * at the exact moment a global hotkey fired (<0.05ms, zero subprocess spawn).
   */
  consumeLastTriggeredFrontPid(ownPid: number, maxAgeMs = 1500): number | null {
    const snap = this.lastTriggeredFrontPid
    this.lastTriggeredFrontPid = null
    if (!snap) return null
    if (Date.now() - snap.at > maxAgeMs) return null
    return snap.pid > 0 && snap.pid !== ownPid ? snap.pid : null
  }

  /**
   * Immediately activate an external PID via the resident Swift helper (<1ms, zero osascript spawn).
   * Returns true if the command was dispatched to a live helper process.
   */
  activatePid(targetPid: number): boolean {
    if (
      this.stopped ||
      !Number.isInteger(targetPid) ||
      targetPid <= 0 ||
      !this.proc ||
      this.proc.killed ||
      this.proc.exitCode !== null ||
      !this.proc.stdin.writable
    ) {
      return false
    }
    try {
      this.proc.stdin.write(`${JSON.stringify({ cmd: 'activate', pid: targetPid })}\n`)
      return true
    } catch {
      return false
    }
  }

  /**
   * Activate targetPid (when provided), poll until macOS hands focus to it, and synthesize
   * a native CoreGraphics Cmd+V directly inside the resident Swift helper (~8-20ms typical, zero osascript spawn).
   */
  synthesizePaste(targetPid: number | null, maxWaitMs = 80, trustVerified = false): Promise<boolean> {
    if (this.stopped || (!this.status.trusted && !trustVerified)) {
      return Promise.resolve(false)
    }
    if (!this.proc || this.proc.killed || this.proc.exitCode !== null) {
      if (!trustVerified || !this.ensureRunning()) {
        return Promise.resolve(false)
      }
    }
    if (!this.proc || !this.proc.stdin.writable) {
      return Promise.resolve(false)
    }
    const reqId = `p-${++this.pasteReqSeq}`
    const clampedWait = Math.max(12, Math.min(250, Math.round(maxWaitMs)))
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingPasteResolvers.delete(reqId)
        resolve(false)
      }, Math.max(350, clampedWait + 260))
      this.pendingPasteResolvers.set(reqId, { resolve, timer })
      try {
        this.proc!.stdin.write(
          `${JSON.stringify({
            cmd: 'paste',
            reqId,
            pid: targetPid && Number.isInteger(targetPid) && targetPid > 0 ? targetPid : 0,
            delayMs: clampedWait
          })}\n`
        )
      } catch {
        this.pendingPasteResolvers.delete(reqId)
        clearTimeout(timer)
        resolve(false)
      }
    })
  }

  private sendCommand(payload: Record<string, unknown>): void {
    if (!this.ensureRunning() || !this.proc || !this.proc.stdin.writable) return
    try {
      this.proc.stdin.write(`${JSON.stringify(payload)}\n`)
    } catch {
      // ignore broken pipe
    }
  }

  configure(bindings: MacEventTapBinding[]): void {
    this.lastBindings = bindings
    if (!this.ensureRunning()) return
    this.sendCommand({ cmd: 'configure', bindings })
    if (this.paused) {
      this.sendCommand({ cmd: 'pause' })
    }
  }

  setPaused(paused: boolean): void {
    this.paused = paused
    if (!this.proc) return
    this.sendCommand({ cmd: paused ? 'pause' : 'resume' })
  }

  reclaim(): void {
    // Manual reclaim resets any prior crash-loop halt so user/wake recovery can retry cleanly
    this.crashLoopHalted = false
    this.nextAllowedSpawnAt = 0
    this.recentCrashTimestamps = []
    if (!this.ensureRunning()) return
    this.sendCommand({ cmd: 'configure', bindings: this.lastBindings })
    this.sendCommand({ cmd: 'reclaim' })
    if (this.paused) {
      this.sendCommand({ cmd: 'pause' })
    }
  }

  refreshStatus(): void {
    if (!this.ensureRunning()) return
    this.sendCommand({ cmd: 'status' })
  }

  /**
   * Gracefully terminate the native helper while high-priority mode is disabled or paused,
   * dropping its .latencyCritical activity and process RSS without permanently stopping the bridge.
   */
  suspend(): void {
    this.lastBindings = []
    this.settleAllPendingPastes(false)
    if (!this.proc) {
      this.updateStatus({ active: false, count: 0 })
      return
    }
    const child = this.proc
    this.proc = null
    try {
      if (child.stdin.writable) {
        child.stdin.write('{"cmd":"quit"}\n')
        child.stdin.end()
      }
    } catch {
      // ignore
    }
    setTimeout(() => {
      try {
        if (child.exitCode === null) child.kill('SIGTERM')
      } catch {
        // ignore
      }
    }, 200)
    this.updateStatus({ active: false, count: 0 })
  }

  stop(): void {
    this.stopped = true
    this.suspend()
  }
}
