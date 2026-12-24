export type PluginOcrLanguage = 'auto' | 'zh' | 'en'

export interface PluginInvokeMap {
  'builtin.ocr-tool': {
    recognize: {
      input: {
        dataUrl: string
        language?: PluginOcrLanguage
      }
      result: {
        text: string
        table: string
        charCount: number
        lineCount: number
      }
    }
  }
  'builtin.universal-box': {
    stash: {
      input: {
        itemKind: 'text' | 'url' | 'image' | 'file' | 'code' | 'color'
        title?: string
        text?: string
        dataUrl?: string
        filePaths?: string[]
        boxId?: string | null
        tags?: string[]
      }
      result: {
        count: number
        totalItems: number
        boxId: string | null
      }
    }
  }
  'builtin.file-shelf': {
    'add-paths': {
      input: {
        filePaths: string[]
      }
      result: {
        addedCount: number
        totalItems: number
      }
    }
  }
}

export type PluginInvokePluginId = keyof PluginInvokeMap
export type PluginInvokeAction<P extends PluginInvokePluginId = PluginInvokePluginId> =
  keyof PluginInvokeMap[P] & string
export type PluginInvokeInput<
  P extends PluginInvokePluginId,
  A extends PluginInvokeAction<P>
> = PluginInvokeMap[P][A] extends { input: infer I } ? I : never
export type PluginInvokeResult<
  P extends PluginInvokePluginId,
  A extends PluginInvokeAction<P>
> = PluginInvokeMap[P][A] extends { result: infer R } ? R : never

export interface PluginInvokeRequest<
  P extends PluginInvokePluginId = PluginInvokePluginId,
  A extends PluginInvokeAction<P> = PluginInvokeAction<P>
> {
  pluginId: P
  action: A
  input: PluginInvokeInput<P, A>
  /** When true and the capability returns text, write it directly to the OS clipboard in main process. */
  copyToClipboard?: boolean
  /** When true (default) and copyToClipboard writes text, sync the new text into Clipboard History immediately. */
  recordInClipboardHistory?: boolean
}

export type PluginInvokeErrorCode = 'disabled' | 'unsupported' | 'invalid-input' | 'failed'

export type PluginInvokeResponse<R = unknown> =
  | { ok: true; result: R; copied: boolean }
  | { ok: false; error: string; code: PluginInvokeErrorCode }

export const PLUGIN_INVOKE_CAPABILITIES: Readonly<Record<string, readonly string[]>> = {
  'builtin.ocr-tool': ['recognize'],
  'builtin.universal-box': ['stash'],
  'builtin.file-shelf': ['add-paths']
}

export function isPluginInvokeCapability(pluginId: string, action: string): boolean {
  const actions = PLUGIN_INVOKE_CAPABILITIES[pluginId]
  return Boolean(actions && actions.includes(action))
}

/**
 * Extracts plain text suitable for automatic clipboard writeback from a headless plugin result.
 */
export function resolvePluginInvokeClipboardText(
  pluginId: string,
  action: string,
  result: unknown
): string | null {
  if (!result || typeof result !== 'object') return null
  if (pluginId === 'builtin.ocr-tool' && action === 'recognize') {
    const text = (result as { text?: unknown }).text
    return typeof text === 'string' && text.trim().length > 0 ? text : null
  }
  return null
}
