// 检查渲染组件是否绕过共享控件与主题规范。
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { expect, it } from 'vitest'

const renderer = join(process.cwd(), 'src/renderer/src')
const opacitySteps = new Set([5, 10, 15, 20, 25, 30, 40, 50, 60, 70, 75, 80, 90, 95])
const compositeRows = [
  /\bmv-palette-row\b/,
  /\bmv-(?:surface-card|satin-card|card)\b/,
  /\brole="(?:option|menuitem|tab)"/,
  /\bdata-composite-row\b/
]
const rules: [string, RegExp][] = [
  ['use a font-size token', /\btext-\[\d+(?:\.\d+)?px\]/g],
  ['use a radius token', /\brounded(?:-[a-z]+)?-\[\d+(?:\.\d+)?px\]|\brounded-2xl\b|\brounded(?=[\s"'`])/g],
  ['use a layer token', /\bz-\[\d+\]/g],
  ['use a semantic color token', /#[0-9a-f]{6}\b/gi],
  ['use a standard icon stroke', /\bstrokeWidth=\{(?!1\.75\}|2\})/g],
  ['name the transitioning properties', /\btransition-all\b/g],
  ['use a contrasting text token', /\btext-white\b/g]
]

function filesIn(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'ui' && directory === renderer) return []
    const file = join(directory, entry.name)
    return entry.isDirectory() ? filesIn(file) : file.endsWith('.tsx') ? [file] : []
  })
}

it('keeps renderer JSX on the shared UI conventions', () => {
  const issues: string[] = []
  for (const file of filesIn(renderer)) {
    const source = readFileSync(file, 'utf8')
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const report = (offset: number, message: string) => {
      const { line } = ast.getLineAndCharacterOfPosition(offset)
      issues.push(`${relative(renderer, file)}:${line + 1} ${message}`)
    }
    const visit = (node: ts.Node) => {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = node.tagName.getText(ast)
        if (tag === 'select') report(node.getStart(ast), 'use DropdownSelect')
        const attributes = node.attributes.properties.filter(ts.isJsxAttribute)
        const className = attributes.find((attribute) => attribute.name.getText(ast) === 'className')
        const classes = className?.initializer?.getText(ast) ?? ''
        if (tag === 'button' && /\b(?:bg-|rounded-)/.test(classes) && !compositeRows.some((pattern) => pattern.test(node.getText(ast)))) {
          report(node.getStart(ast), 'use Button or IconButton for styled actions')
        }
        if (className?.initializer) {
          for (const match of classes.matchAll(/\b(?:bg|text|border|ring|divide|fill|stroke|outline|from|via|to|shadow)-[\w-]+\/(\d+)\b/g)) {
            if (!opacitySteps.has(Number(match[1]))) report(className.initializer.getStart(ast) + match.index, 'use a standard color opacity')
          }
        }
      }
      ts.forEachChild(node, visit)
    }
    for (const [message, rule] of rules) {
      for (const match of source.matchAll(rule)) report(match.index, message)
    }
    visit(ast)
  }
  expect(issues, issues.join('\n')).toEqual([])
})
