/// <reference types="vite/client" />
import type katexType from 'katex'

type KatexModule = typeof katexType

let cachedKatex: KatexModule | null = null
let katexPromise: Promise<KatexModule> | null = null

export function getLoadedKatex(): KatexModule | null {
  return cachedKatex
}

/**
 * Lazy-load KaTeX + its stylesheet only when a note actually displays a math formula.
 * Keeps 256KB+ of KaTeX JS & font CSS off the critical startup path.
 */
export function loadKatex(): Promise<KatexModule> {
  if (cachedKatex) return Promise.resolve(cachedKatex)
  if (!katexPromise) {
    katexPromise = Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(
      ([mod]) => {
        cachedKatex = mod.default
        return cachedKatex
      },
      (err) => {
        katexPromise = null
        throw err
      }
    )
  }
  return katexPromise
}
