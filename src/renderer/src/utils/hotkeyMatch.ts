// 字母键兼看键帽与物理键位，兼容输入法造成的字符变化。
const keyNames: Record<string, string> = {
  Space: ' ',
  '↑': 'ArrowUp',
  '↓': 'ArrowDown',
  '←': 'ArrowLeft',
  '→': 'ArrowRight'
}

const keyCodes: Record<string, string[]> = {
  Space: ['Space'],
  Enter: ['Enter', 'NumpadEnter'],
  Escape: ['Escape'],
  Tab: ['Tab'],
  Backspace: ['Backspace'],
  '↑': ['ArrowUp'],
  '↓': ['ArrowDown'],
  '←': ['ArrowLeft'],
  '→': ['ArrowRight'],
  ',': ['Comma'],
  '.': ['Period'],
  '/': ['Slash'],
  '\\': ['Backslash'],
  '[': ['BracketLeft'],
  ']': ['BracketRight'],
  '-': ['Minus'],
  '=': ['Equal']
}

export function matchesHotkey(event: KeyboardEvent, keys: string): boolean {
  const parts = keys.split('+')
  const name = parts.at(-1)!
  const mod = parts.includes('Mod')
  const ctrl = parts.includes('Ctrl')
  if (
    (mod ? !(event.metaKey || event.ctrlKey) : event.metaKey || event.ctrlKey !== ctrl) ||
    event.altKey !== parts.includes('Alt') ||
    event.shiftKey !== parts.includes('Shift')
  )
    return false
  const normal = keyNames[name] ?? name
  const expectedCodes = keyCodes[name]
  if (expectedCodes && expectedCodes.includes(event.code)) return true
  if (name === 'Space' && (event.key === ' ' || event.key === '\u00a0')) return true
  return (
    event.key.toLowerCase() === normal.toLowerCase() ||
    event.code === normal ||
    (/^[0-9]$/.test(name) && (event.code === `Digit${name}` || event.code === `Numpad${name}`)) ||
    (/^[A-Z]$/.test(name) && event.code === `Key${name}`) ||
    (/^F([1-9]|1[0-2])$/i.test(name) && event.code.toUpperCase() === name.toUpperCase())
  )
}
