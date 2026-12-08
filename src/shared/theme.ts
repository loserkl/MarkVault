import type { ThemeMode } from './types'

export function normalizeThemeMode(value: unknown): ThemeMode {
  return value === 'light' || value === 'dark' || value === 'monochrome' ? value : 'system'
}

export function usesDarkPalette(theme: ThemeMode, systemDark: boolean): boolean {
  return theme === 'dark' || theme === 'monochrome' || (theme === 'system' && systemDark)
}
