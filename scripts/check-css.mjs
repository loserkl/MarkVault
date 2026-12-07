import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'

let css = ''
if (process.argv.includes('--built')) {
  const assets = new URL('../out/renderer/assets/', import.meta.url)
  const files = (await readdir(assets)).filter((name) => name.endsWith('.css'))
  css = (await Promise.all(files.map((name) => readFile(new URL(name, assets), 'utf8')))).join('\n')
} else {
  // Compile with the same config and source scanner as the renderer, so a fresh checkout can run tests.
  const { default: postcss } = await import('postcss')
  const { default: tailwind } = await import('tailwindcss')
  css = (await postcss(tailwind(join(process.cwd(), 'tailwind.config.js'))).process('@tailwind utilities;', { from: undefined })).css
}

const alphaUtilities = [String.raw`.bg-accent\/15`, String.raw`.border-separator-strong\/90`, String.raw`.ring-accent\/40`]
for (const selector of alphaUtilities) {
  const position = css.indexOf(selector)
  const declarations = position < 0 ? '' : css.slice(position, css.indexOf('}', position))
  if (!declarations.includes('color-mix(')) throw new Error(`Missing opacity-aware CSS selector ${selector}`)
}
console.log('Semantic color opacity utilities verified')
