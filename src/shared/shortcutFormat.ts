/**
 * Format an Electron / MarkVault shortcut string into platform-native macOS symbols or Windows/Linux labels.
 */
export function formatShortcut(keys: string, isMac: boolean): string {
  return keys
    .replace(/(?:CommandOrControl|CmdOrCtrl|Mod)\+/gi, isMac ? '⌘' : 'Ctrl+')
    .replace(/(?:Command|Cmd)\+/gi, isMac ? '⌘' : 'Win+')
    .replace(/Super\+/gi, isMac ? '⌘' : 'Win+')
    .replace(/(?:Control|Ctrl)\+/gi, isMac ? '⌃' : 'Ctrl+')
    .replace(/Shift\+/gi, isMac ? '⇧' : 'Shift+')
    .replace(/(?:Alt|Option)\+/gi, isMac ? '⌥' : 'Alt+')
    .replace(/\bMouseMiddle\b/gi, '鼠标中键')
    .replace(/\bMouse4\b/gi, '鼠标侧键1')
    .replace(/\bMouse5\b/gi, '鼠标侧键2')
}
