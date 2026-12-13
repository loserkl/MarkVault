import type { PluginManifest, PluginTransformStep } from '@shared/types'
import { escapeSqlSingleQuotes } from './sqlEscapeTool'
export { OFFICIAL_PLUGIN_CATALOG } from './officialPluginCatalog'

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()
const lineCollator = new Intl.Collator(undefined, { sensitivity: 'variant' })

/** Linear O(N) chunked UTF-8 -> Base64 encoder (avoids O(N^2) char-by-char string concat). */
export function utf8ToBase64(text: string): string {
  const bytes = textEncoder.encode(text)
  const CHUNK = 0x8000
  const parts: string[] = []
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, i + CHUNK)
    parts.push(String.fromCharCode(...slice))
  }
  return btoa(parts.join(''))
}

export function base64ToUtf8(b64: string): string {
  const binary = atob(b64.trim())
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return textDecoder.decode(bytes)
}

function toCamelCase(str: string): string {
  return str
    .trim()
    .replace(/[_-\s]+([a-zA-Z0-9])/g, (_m, c: string) => c.toUpperCase())
    .replace(/^[A-Z]/, (c) => c.toLowerCase())
}

function toSnakeCase(str: string): string {
  return str
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[-\s]+/g, '_')
    .toLowerCase()
}

type PipelineState = { kind: 'text'; text: string } | { kind: 'lines'; lines: string[] }

function toLines(state: PipelineState): string[] {
  if (state.kind === 'lines') return state.lines
  const normalized = state.text.indexOf('\r') >= 0 ? state.text.replace(/\r\n?/g, '\n') : state.text
  return normalized.split('\n')
}

function toText(state: PipelineState): string {
  return state.kind === 'text' ? state.text : state.lines.join('\n')
}

function applyStep(state: PipelineState, step: PluginTransformStep): PipelineState {
  switch (step.op) {
    case 'trimLines':
      return { kind: 'lines', lines: toLines(state).map((l) => l.trim()) }
    case 'filterEmptyLines':
      return { kind: 'lines', lines: toLines(state).filter((l) => l.trim().length > 0) }
    case 'dedupeLines': {
      const lines = toLines(state)
      const seen = new Set<string>()
      const out: string[] = []
      for (const l of lines) {
        const key = step.caseInsensitive ? l.toLowerCase() : l
        if (!seen.has(key)) {
          seen.add(key)
          out.push(l)
        }
      }
      return { kind: 'lines', lines: out }
    }
    case 'sortLines': {
      const lines = toLines(state).slice()
      const dir = step.direction === 'desc' ? -1 : 1
      if (step.numeric) {
        lines.sort((a, b) => ((parseFloat(a) || 0) - (parseFloat(b) || 0)) * dir)
      } else {
        lines.sort((a, b) => lineCollator.compare(a, b) * dir)
      }
      return { kind: 'lines', lines }
    }
    case 'splitToLines': {
      const lines = toLines(state)
      const delim = step.delimiter || ','
      const out: string[] = []
      if (step.regex) {
        const re = new RegExp(delim, 'g')
        for (const l of lines) {
          for (const part of l.split(re)) out.push(part)
        }
      } else {
        for (const l of lines) {
          for (const part of l.split(delim)) out.push(part)
        }
      }
      return { kind: 'lines', lines: out }
    }
    case 'extractColumn': {
      const lines = toLines(state)
      const delim = step.delimiter ?? '\t'
      const colIdx = Math.max(0, Math.floor(step.columnIndex || 0))
      return {
        kind: 'lines',
        lines: lines.map((l) => {
          if (!l.trim()) return ''
          const parts = l.split(delim)
          return parts[colIdx] ?? ''
        })
      }
    }
    case 'regexReplace': {
      const flags = step.flags ?? 'gm'
      const re = new RegExp(step.pattern, flags)
      return { kind: 'text', text: toText(state).replace(re, step.replacement) }
    }
    case 'sqlEscapeQuotes': {
      const style = step.style === 'backslash' ? 'backslash' : 'double'
      return {
        kind: 'lines',
        lines: toLines(state).map((l) => escapeSqlSingleQuotes(l, style))
      }
    }
    case 'wrapEachLine': {
      const pre = step.prefix ?? ''
      const suf = step.suffix ?? ''
      return { kind: 'lines', lines: toLines(state).map((l) => `${pre}${l}${suf}`) }
    }
    case 'joinLines': {
      const lines = toLines(state)
      const sep = step.separator ?? ', '
      const chunkSize = step.chunkSize && step.chunkSize > 0 ? Math.floor(step.chunkSize) : 0
      if (chunkSize > 0 && lines.length > chunkSize) {
        const chunks: string[] = []
        const pre = step.chunkPrefix ?? ''
        const suf = step.chunkSuffix ?? ''
        for (let i = 0; i < lines.length; i += chunkSize) {
          chunks.push(`${pre}${lines.slice(i, i + chunkSize).join(sep)}${suf}`)
        }
        return { kind: 'text', text: chunks.join(step.chunkSeparator ?? '\n') }
      }
      return {
        kind: 'text',
        text: `${step.chunkPrefix ?? ''}${lines.join(sep)}${step.chunkSuffix ?? ''}`
      }
    }
    case 'wrapAll':
      return { kind: 'text', text: `${step.prefix ?? ''}${toText(state)}${step.suffix ?? ''}` }
    case 'changeCase': {
      const lines = toLines(state)
      const mode = step.mode
      return {
        kind: 'lines',
        lines: lines.map((l) => {
          if (mode === 'upper') return l.toUpperCase()
          if (mode === 'lower') return l.toLowerCase()
          if (mode === 'camel') return toCamelCase(l)
          return toSnakeCase(l)
        })
      }
    }
    case 'jsonFormat': {
      const parsed = JSON.parse(toText(state))
      return { kind: 'text', text: JSON.stringify(parsed, null, step.indent ?? 2) }
    }
    case 'jsonMinify': {
      const parsed = JSON.parse(toText(state))
      return { kind: 'text', text: JSON.stringify(parsed) }
    }
    case 'urlEncode':
      return { kind: 'text', text: encodeURIComponent(toText(state)) }
    case 'urlDecode':
      return { kind: 'text', text: decodeURIComponent(toText(state)) }
    case 'base64Encode':
      return { kind: 'text', text: utf8ToBase64(toText(state)) }
    case 'base64Decode':
      return { kind: 'text', text: base64ToUtf8(toText(state)) }
    default:
      throw new Error(`不支持的处理步骤：${String((step as { op?: unknown }).op)}`)
  }
}

export function executeTransformPlugin(
  manifest: PluginManifest,
  input: string
): { ok: true; output: string; stepCount: number } | { ok: false; error: string } {
  const steps = manifest.steps ?? []
  if (steps.length === 0) {
    return { ok: true, output: input, stepCount: 0 }
  }
  try {
    // Normalize line endings ONCE per pipeline instead of twice per step
    const normalized = input.indexOf('\r') >= 0 ? input.replace(/\r\n?/g, '\n') : input
    let state: PipelineState = { kind: 'text', text: normalized }
    for (const step of steps) {
      state = applyStep(state, step)
    }
    return { ok: true, output: toText(state), stepCount: steps.length }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

/**
 * Executes a community JS / Boop-compatible script (`function main(state)` or `function transform(input)`).
 * - In Electron renderer: delegates to Main Process reusable zero-privilege worker_threads + vm sandbox
 *   (strictly compatible with production CSP `script-src 'self'`, zero Blob Worker leaks, zero `self.fetch` bypass,
 *   auto-recycled idle thread, instant cancellation via AbortSignal).
 * - In headless Node unit tests: dynamically loads Node `vm` via runtime specifier so Vite never bundles/externalizes `vm`.
 */
export async function executeSandboxedScriptPlugin(
  scriptCode: string,
  input: string,
  timeoutMs = 2000,
  options?: { signal?: AbortSignal; runKey?: string }
): Promise<
  | { ok: true; output: string; info?: string; meta?: Record<string, unknown> }
  | { ok: false; error: string; meta?: Record<string, unknown> }
> {
  if (options?.signal?.aborted) {
    return { ok: false, error: '已取消脚本执行' }
  }

  // Primary Electron Renderer path: Main Process isolated worker_threads + vm sandbox
  const api =
    typeof window !== 'undefined'
      ? (window as unknown as {
          api?: {
            runScriptPlugin?: (
              code: string,
              text: string,
              timeout?: number,
              runKey?: string
            ) => Promise<
              | { ok: true; output: string; info?: string; meta?: Record<string, unknown> }
              | { ok: false; error: string; meta?: Record<string, unknown> }
            >
            cancelScriptPlugin?: (runKey?: string) => Promise<boolean>
          }
        }).api
      : undefined

  if (api?.runScriptPlugin) {
    const runKey = options?.runKey ?? `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    const onAbort = () => {
      void api.cancelScriptPlugin?.(runKey).catch(() => undefined)
    }
    options?.signal?.addEventListener('abort', onAbort, { once: true })
    try {
      return await api.runScriptPlugin(scriptCode, input, timeoutMs, runKey)
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      }
    } finally {
      options?.signal?.removeEventListener('abort', onAbort)
    }
  }

  // Headless Node test environment fallback (dynamic runtime specifier prevents Vite browser-externalization warning)
  if (typeof window === 'undefined') {
    try {
      const nodeVmSpecifier = `node:${'vm'}`
      const vm = (await import(/* @vite-ignore */ nodeVmSpecifier)) as typeof import('vm')
      let infoMsg = ''
      let errMsg = ''
      let metaObj: Record<string, unknown> | undefined
      const state = {
        text: input,
        fullText: input,
        selection: input,
        isSelection: false,
        insert(str: string) {
          this.text = String(str ?? '')
        },
        postInfo(msg: string) {
          infoMsg = String(msg ?? '')
        },
        postError(msg: string) {
          errMsg = String(msg ?? '')
        },
        postMeta(payload: unknown) {
          try {
            const raw = typeof payload === 'string' ? payload : JSON.stringify(payload)
            if (typeof raw === 'string' && raw.length <= 524288) {
              const parsed = JSON.parse(raw)
              if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                metaObj = parsed as Record<string, unknown>
              }
            }
          } catch {
            // ignore invalid meta
          }
        }
      }
      const sandbox = vm.createContext(
        {
          state,
          input,
          JSON,
          Math,
          Date,
          RegExp,
          Array,
          Object,
          String,
          Number,
          Boolean,
          BigInt,
          Map,
          Set,
          parseInt,
          parseFloat,
          isNaN,
          isFinite,
          encodeURIComponent,
          decodeURIComponent,
          encodeURI,
          decodeURI
        },
        { codeGeneration: { strings: false, wasm: false } }
      )
      const wrapped = `
        "use strict";
        ${scriptCode}
        if (typeof main === "function") {
          const __r = main(state);
          __r !== undefined ? String(__r) : String(state.text ?? "");
        } else if (typeof transform === "function") {
          const __r = transform(input, state);
          __r !== undefined ? String(__r) : String(state.text ?? "");
        } else {
          throw new Error("脚本未导出 main(state) 或 transform(input) 函数");
        }
      `
      const result = vm.runInContext(wrapped, sandbox, { timeout: timeoutMs })
      if (errMsg) return { ok: false, error: errMsg, meta: metaObj }
      return { ok: true, output: String(result ?? ''), info: infoMsg || undefined, meta: metaObj }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      }
    }
  }

  return { ok: false, error: '当前环境不支持运行第三方脚本沙箱' }
}
