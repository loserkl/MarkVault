// 同一主题取值映射到网页配色和 Electron 原生窗口外观。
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
    label: '暖纸', scheme: 'light', window: '#fffcf6', sidebar: '#f1e9dc', text: '#332820', accent: '#815122'
  },
  mist: {
    label: '雾蓝', scheme: 'light', window: '#f8fbfe', sidebar: '#e9eff6', text: '#1f3043', accent: '#295b88'
  },
  midnight: {
    label: '午夜蓝', scheme: 'dark', window: '#192331', sidebar: '#131c2a', text: '#edf3fc', accent: '#9abbf4'
  },
  pine: {
    label: '松林绿', scheme: 'dark', window: '#1a2923', sidebar: '#14221c', text: '#eef5f0', accent: '#94d1ad'
  },
  lavender: {
    label: '藤紫', scheme: 'light', window: '#fcf9ff', sidebar: '#efe8f7', text: '#34263f', accent: '#6e488a'
  },
  ember: {
    label: '赤陶', scheme: 'dark', window: '#2c221f', sidebar: '#211916', text: '#f7eee8', accent: '#f2b78f'
  },
  celadon: {
    label: '青瓷', scheme: 'light', window: '#f7faf6', sidebar: '#e7eee7', text: '#22392f', accent: '#286351'
  },
  inkGold: {
    label: '墨金', scheme: 'dark', window: '#201f1d', sidebar: '#181816', text: '#f3eee4', accent: '#e0c38b'
  }
} as const satisfies Record<string, ThemePalette>

export type FixedThemeMode = keyof typeof THEME_PALETTES
export type ThemeMode = 'system' | FixedThemeMode
export const THEME_MODES: readonly ThemeMode[] = [
  'system',
  ...Object.keys(THEME_PALETTES) as FixedThemeMode[]
]

export const CORE_THEME_MODES: readonly ThemeMode[] = ['system', 'light', 'dark', 'monochrome']
export const EXTRA_LIGHT_THEME_MODES: readonly FixedThemeMode[] = ['paper', 'mist', 'lavender', 'celadon']
export const EXTRA_DARK_THEME_MODES: readonly FixedThemeMode[] = ['midnight', 'pine', 'ember', 'inkGold']

export const LEGACY_THEME_MIGRATIONS: Readonly<Record<string, FixedThemeMode>> = {
  roseQuartz: 'lavender',
  deepSea: 'pine'
}

export function normalizeThemeMode(value: unknown): ThemeMode {
  if (typeof value !== 'string') return 'system'
  if (Object.hasOwn(LEGACY_THEME_MIGRATIONS, value)) {
    return LEGACY_THEME_MIGRATIONS[value]
  }
  return Object.hasOwn(THEME_PALETTES, value) ? (value as FixedThemeMode) : 'system'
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
