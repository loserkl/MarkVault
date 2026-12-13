export interface AutoLaunchResolveInput {
  platform: NodeJS.Platform
  execPath: string
  portableExecutableFile?: string | null
  openAtLogin: boolean
  openAsHidden: boolean
  isPackaged: boolean
}

export interface LoginItemSettingsPayload {
  openAtLogin: boolean
  path?: string
  args?: string[]
  name?: string
  enabled?: boolean
}

export const AUTO_LAUNCH_HIDDEN_ARG = '--markvault-autostart-hidden'
export const WINDOWS_AUTO_LAUNCH_REG_NAME = 'MarkVault'

/**
 * Computes the exact Electron 45 `app.setLoginItemSettings` payload for macOS & Windows.
 * On Windows Portable builds, binds `PORTABLE_EXECUTABLE_FILE` rather than the ephemeral
 * `%TEMP%` unpacked `process.execPath` so auto-launch survives reboot.
 */
export function buildLoginItemSettingsPayload(
  input: AutoLaunchResolveInput
): {
  supported: boolean
  isPortableWindows: boolean
  executablePath: string
  payload: LoginItemSettingsPayload
} {
  const isPortableWindows =
    input.platform === 'win32' && Boolean(input.portableExecutableFile?.trim())
  const executablePath = isPortableWindows
    ? input.portableExecutableFile!.trim()
    : input.execPath
  const supported =
    (input.platform === 'darwin' || input.platform === 'win32') && input.isPackaged

  if (input.platform === 'win32') {
    const args = input.openAsHidden ? [AUTO_LAUNCH_HIDDEN_ARG] : []
    return {
      supported,
      isPortableWindows,
      executablePath,
      payload: {
        openAtLogin: input.openAtLogin,
        enabled: input.openAtLogin,
        name: WINDOWS_AUTO_LAUNCH_REG_NAME,
        path: executablePath,
        args
      }
    }
  }

  return {
    supported,
    isPortableWindows: false,
    executablePath,
    payload: {
      openAtLogin: input.openAtLogin
    }
  }
}

/**
 * Determines whether the main window should stay hidden in tray/menu bar on cold startup.
 * Normal manual launches ALWAYS show the window; only explicit auto-launch hidden starts stay hidden.
 */
export function shouldStartWindowHidden(params: {
  argv: readonly string[]
  wasOpenedAtLogin?: boolean
  openAsHiddenPref: boolean
}): boolean {
  if (params.argv.includes(AUTO_LAUNCH_HIDDEN_ARG) || params.argv.includes('--hidden')) {
    return true
  }
  if (params.wasOpenedAtLogin && params.openAsHiddenPref) {
    return true
  }
  return false
}
