const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'OS'])
const MODIFIER_CODES = new Set([
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight'
])

/**
 * Convert a DOM KeyboardEvent into an Electron globalShortcut accelerator string.
 * Extracted into a tiny zero-dep module so DesktopWidget / SettingsModal never pull
 * canvas annotation rendering code into their chunks.
 */
export function keyboardEventToAccelerator(
  e: {
    key: string
    code?: string
    metaKey?: boolean
    ctrlKey?: boolean
    altKey?: boolean
    shiftKey?: boolean
  },
  isMac = typeof navigator !== 'undefined' && navigator.platform.includes('Mac')
): string | null {
  const code = e.code ?? ''
  if (MODIFIER_KEYS.has(e.key) || MODIFIER_CODES.has(code)) return null

  let mainKey = ''
  if (/^F([1-9]|1[0-2])$/.test(code)) {
    mainKey = code
  } else if (/^F([1-9]|1[0-2])$/.test(e.key)) {
    mainKey = e.key
  } else if (/^Key[A-Z]$/.test(code)) {
    mainKey = code.slice(3)
  } else if (/^Digit[0-9]$/.test(code)) {
    mainKey = code.slice(5)
  } else if (/^Numpad[0-9]$/.test(code)) {
    mainKey = code.slice(6)
  } else if (code === 'Space' || e.key === ' ' || e.key === '\u00a0') {
    mainKey = 'Space'
  } else if (e.key.length === 1 && /^[a-z0-9]$/i.test(e.key)) {
    mainKey = e.key.toUpperCase()
  } else {
    return null
  }

  const mods: string[] = []
  if (e.metaKey) mods.push(isMac ? 'Command' : 'Super')
  if (e.ctrlKey) mods.push('Control')
  if (e.altKey) mods.push('Alt')
  if (e.shiftKey) mods.push('Shift')

  if (mods.length === 0 && !/^F([1-9]|1[0-2])$/.test(mainKey)) {
    return null
  }

  return [...mods, mainKey].join('+')
}
