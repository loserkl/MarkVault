// 主题预设须同时满足持久化和原生浅深色映射。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import postcss from 'postcss'
import { describe, expect, it } from 'vitest'
import { ConfigStore } from '../src/main/core/configStore'
import {
  CORE_THEME_MODES,
  EXTRA_DARK_THEME_MODES,
  EXTRA_LIGHT_THEME_MODES,
  getNativeThemeSource,
  normalizeThemeMode,
  resolveThemePalette,
  THEME_MODES,
  THEME_PALETTES,
  usesDarkPalette
} from '../src/shared/theme'

const reviewedThemes = Object.keys(THEME_PALETTES) as (keyof typeof THEME_PALETTES)[]
const stylesheet = postcss.parse(fs.readFileSync(
  new URL('../src/renderer/src/styles/tokens.css', import.meta.url), 'utf8'
))

function getThemeTokens(theme: keyof typeof THEME_PALETTES): Map<string, string> {
  const tokens = new Map<string, string>()
  stylesheet.walkRules((rule) => {
    if (
      rule.selector === ':root' ||
      (rule.selector === '.dark' && usesDarkPalette(theme, false)) ||
      rule.selector.includes(`[data-theme="${theme}"]`)
    ) {
      rule.walkDecls(/^--mv-/, (declaration) => {
        tokens.set(declaration.prop, declaration.value)
      })
    }
  })
  return tokens
}

function getTokenColor(tokens: Map<string, string>, name: string): string {
  const color = tokens.get(name) ?? ''
  const reference = /^var\((--mv-[\w-]+)\)$/.exec(color)
  return reference ? getTokenColor(tokens, reference[1]) : color
}

function hexColor(color: string): number[] {
  const hex = color.slice(1)
  const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join('') : hex
  if (!/^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(color)) throw new Error(`Expected a hex color: ${color}`)
  return [0, 2, 4].map((start) => Number.parseInt(full.slice(start, start + 2), 16))
}

function contrast(foreground: string, background: string): number {
  const luminance = (color: string) => {
    const [red, green, blue] = hexColor(color).map((value) => {
      const channel = value / 255
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue
  }
  const a = luminance(foreground)
  const b = luminance(background)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

describe('workspace themes', () => {
  it('keeps legacy modes and maps fixed themes to their native color scheme', () => {
    expect(normalizeThemeMode('monochrome')).toBe('monochrome')
    expect(normalizeThemeMode('invalid')).toBe('system')
    expect(normalizeThemeMode('__proto__')).toBe('system')
    expect(getNativeThemeSource('system')).toBe('system')
    expect(usesDarkPalette('system', false)).toBe(false)
    expect(usesDarkPalette('system', true)).toBe(true)
    expect(getNativeThemeSource('paper')).toBe('light')
    expect(getNativeThemeSource('mist')).toBe('light')
    expect(getNativeThemeSource('midnight')).toBe('dark')
    expect(getNativeThemeSource('pine')).toBe('dark')
    expect(getNativeThemeSource('lavender')).toBe('light')
    expect(getNativeThemeSource('ember')).toBe('dark')
    expect(THEME_PALETTES.ember).toMatchObject({
      label: '曜黑',
      scheme: 'dark',
      window: '#181818',
      sidebar: '#0f0f0f'
    })
    expect(getNativeThemeSource('celadon')).toBe('light')
    expect(getNativeThemeSource('inkGold')).toBe('dark')
    expect(normalizeThemeMode('roseQuartz')).toBe('lavender')
    expect(normalizeThemeMode('deepSea')).toBe('pine')
    expect(THEME_MODES).toHaveLength(12)
    expect(CORE_THEME_MODES.length + EXTRA_LIGHT_THEME_MODES.length + EXTRA_DARK_THEME_MODES.length).toBe(12)
  })

  it('migrates legacy roseQuartz and deepSea configs on cold start and persists across restarts without altering other prefs', () => {
    const cases = [
      { legacy: 'roseQuartz', expected: 'lavender', scheme: 'light' },
      { legacy: 'deepSea', expected: 'pine', scheme: 'dark' }
    ] as const
    for (const { legacy, expected, scheme } of cases) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), `markvault-theme-migrate-${legacy}-`))
      try {
        fs.writeFileSync(
          path.join(dir, 'markvault-config.json'),
          JSON.stringify({
            theme: legacy,
            deviceName: 'Test-Mac',
            memoryPolicy: 'eco',
            currentVaultPath: null,
            recentVaults: [],
            vaultGitConfigs: {}
          })
        )
        const firstBoot = new ConfigStore(dir)
        expect(firstBoot.getAppConfig().theme).toBe(expected)
        expect(firstBoot.getAppConfig().deviceName).toBe('Test-Mac')
        expect(firstBoot.getMemoryPolicy()).toBe('eco')
        expect(getNativeThemeSource(firstBoot.getAppConfig().theme)).toBe(scheme)
        expect(resolveThemePalette(firstBoot.getAppConfig().theme, false).window).toBe(
          THEME_PALETTES[expected].window
        )
        const persisted = JSON.parse(fs.readFileSync(path.join(dir, 'markvault-config.json'), 'utf8'))
        expect(persisted.theme).toBe(expected)
        expect(persisted.deviceName).toBe('Test-Mac')
        expect(persisted.memoryPolicy).toBe('eco')

        const secondBoot = new ConfigStore(dir)
        expect(secondBoot.getAppConfig().theme).toBe(expected)
        expect(secondBoot.getAppConfig().deviceName).toBe('Test-Mac')
      } finally {
        fs.rmSync(dir, { recursive: true, force: true })
      }
    }
  })

  it('persists every fixed preset through the existing configuration store', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'markvault-theme-test-'))
    try {
      const config = new ConfigStore(dir)
      for (const theme of reviewedThemes) {
        config.setTheme(theme)
        expect(new ConfigStore(dir).getAppConfig().theme).toBe(theme)
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it.each(reviewedThemes)('keeps %s labels and code readable against their surfaces', (theme) => {
    const tokens = getThemeTokens(theme)
    const color = (name: string) => getTokenColor(tokens, `--mv-${name}`)
    const palette = resolveThemePalette(theme, false)
    expect(hexColor(color('bg-window'))).toEqual(hexColor(palette.window))
    expect(hexColor(color('bg-sidebar'))).toEqual(hexColor(palette.sidebar))
    expect(hexColor(color('text-primary'))).toEqual(hexColor(palette.text))
    expect(hexColor(color('fill-accent'))).toEqual(hexColor(palette.accent))

    const pairs = [
      ['text-primary', 'bg-window'],
      ['text-primary', 'bg-sidebar'],
      ['text-secondary', 'bg-elevated'],
      ['text-tertiary', 'bg-window'],
      ['text-tertiary', 'bg-sidebar'],
      ['text-tertiary', 'bg-list'],
      ['text-tertiary', 'bg-elevated'],
      ['code-card-gutter-text', 'code-card-gutter-bg'],
      ['cm-punct', 'bg-window'],
      ['code-card-text', 'code-card-bg'],
      ['hljs-comment', 'code-card-bg'],
      ['text-on-accent', 'fill-accent'],
      ['text-on-ink', 'btn-ink']
    ]
    for (const [foreground, background] of pairs) {
      expect(contrast(color(foreground), color(background)), `${foreground} on ${background}`)
        .toBeGreaterThanOrEqual(4.5)
    }
  })
})
