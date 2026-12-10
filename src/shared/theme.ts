interface ThemePalette {
  label: string
  scheme: 'light' | 'dark'
  window: string
  sidebar: string
  text: string
  accent: string
}

export const THEME_PALETTES = {
  light: {
    label: '浅色', scheme: 'light', window: '#ffffff', sidebar: '#f6f6f7', text: '#18181b', accent: '#0071e3'
  },
  dark: {
    label: '深色', scheme: 'dark', window: '#1c1c1f', sidebar: '#161618', text: '#f4f4f5', accent: '#4da3ff'
  },
  monochrome: {
    label: '纯黑白', scheme: 'dark', window: '#000000', sidebar: '#000000', text: '#ffffff', accent: '#ffffff'
  },
  paper: {
    label: '暖纸', scheme: 'light', window: '#fff8ed', sidebar: '#f3e7d5', text: '#30251c', accent: '#86501f'
  },
  mist: {
    label: '雾蓝', scheme: 'light', window: '#f5faff', sidebar: '#eaf2fa', text: '#1a2e43', accent: '#215b96'
  },
  midnight: {
    label: '午夜蓝', scheme: 'dark', window: '#141e31', sidebar: '#111a2c', text: '#edf4ff', accent: '#8ab7ff'
  },
  pine: {
    label: '松林绿', scheme: 'dark', window: '#15251f', sidebar: '#102019', text: '#edf6f0', accent: '#86d6ad'
  }
} as const satisfies Record<string, ThemePalette>

type FixedThemeMode = keyof typeof THEME_PALETTES
export type ThemeMode = 'system' | FixedThemeMode
export const THEME_MODES: readonly ThemeMode[] = [
  'system',
  ...Object.keys(THEME_PALETTES) as FixedThemeMode[]
]

export function normalizeThemeMode(value: unknown): ThemeMode {
  return typeof value === 'string' && Object.hasOwn(THEME_PALETTES, value)
    ? value as FixedThemeMode
    : 'system'
}

export function resolveThemePalette(theme: ThemeMode, systemDark: boolean): ThemePalette {
  return THEME_PALETTES[theme === 'system' ? (systemDark ? 'dark' : 'light') : theme]
}

export function usesDarkPalette(theme: ThemeMode, systemDark: boolean): boolean {
  return resolveThemePalette(theme, systemDark).scheme === 'dark'
}

export function getNativeThemeSource(theme: ThemeMode): 'system' | ThemePalette['scheme'] {
  return theme === 'system' ? 'system' : THEME_PALETTES[theme].scheme
}
