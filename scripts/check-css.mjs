import { builtinModules } from 'node:module'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'

let css = ''
if (process.argv.includes('--built')) {
  const assets = new URL('../out/renderer/assets/', import.meta.url)
  const files = (await readdir(assets)).filter((name) => name.endsWith('.css'))
  css = (await Promise.all(files.map((name) => readFile(new URL(name, assets), 'utf8')))).join('\n')

  // Guard against unbundled runtime require()/import() of devDependencies inside packaged Electron main/preload bundles
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  const runtimeDeps = new Set(Object.keys(pkg.dependencies ?? {}))
  const builtins = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`), 'electron'])

  const walkJs = async (dir) => {
    const entries = await readdir(dir, { withFileTypes: true })
    const out = []
    for (const entry of entries) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) out.push(...(await walkJs(full)))
      else if (entry.name.endsWith('.js') || entry.name.endsWith('.mjs')) out.push(full)
    }
    return out
  }
  const toPkgName = (spec) =>
    spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]

  const missing = []
  for (const root of [join(process.cwd(), 'out/main'), join(process.cwd(), 'out/preload')]) {
    for (const file of await walkJs(root)) {
      const code = await readFile(file, 'utf8')
      for (const match of code.matchAll(/(?<![.\w$])(?:require|import)\(\s*(['"])([^'"]+)\1\s*\)/g)) {
        const spec = match[2]
        if (spec.startsWith('.') || spec.startsWith('/')) continue
        if (builtins.has(spec)) continue
        const pkgName = toPkgName(spec)
        if (!runtimeDeps.has(pkgName)) {
          missing.push(`${file.replace(process.cwd() + '/', '')} -> ${spec}`)
        }
      }
    }
  }
  if (missing.length > 0) {
    throw new Error(`Unpackaged main/preload runtime dependencies:\n${missing.join('\n')}`)
  }
  console.log('Main/preload packaged runtime dependencies verified')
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
