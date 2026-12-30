import type { BackgroundClipboardEntry, ClipboardPrivacyConfig } from './workbenchTypes'

export const privacySuggestions = ['1Password', 'Bitwarden', 'KeePassXC', 'Keychain Access', 'LastPass']
export const defaultClipboardPrivacy: ClipboardPrivacyConfig = {
  ignoreConcealedTypes: true, ignoredApps: [], pauseUntil: null
}

function uniqueLabels(input: unknown, max: number, length: number) {
  if (!Array.isArray(input)) return []
  const labels = input.filter(s => typeof s === 'string').map(s => s.trim().slice(0, length)).filter(Boolean)
  return [...new Set(labels)].slice(0, max)
}

export function clipboardLabels(alias: unknown, tags: unknown) {
  return { alias: typeof alias === 'string' ? alias.trim().slice(0, 80) : '', tags: uniqueLabels(tags, 5, 32) }
}

export function normalizeClipboardPrivacy(input?: Partial<ClipboardPrivacyConfig>): ClipboardPrivacyConfig {
  const pause = input?.pauseUntil
  return {
    ignoredApps: uniqueLabels(input?.ignoredApps, 100, 120),
    ignoreConcealedTypes: input?.ignoreConcealedTypes !== false,
    pauseUntil: typeof pause === 'number' && Number.isFinite(pause) && pause > Date.now() ? pause : null
  }
}

export function ignoreClipboardSource(source: string, ignored: string[]) {
  const normalize = (name: string) => name.trim().toLowerCase().replace(/\.(app|exe)$/, '')
  return ignored.some(app => normalize(app) === normalize(source))
}

export function clipboardFormat(type: string) {
  return type.replace(/^electron application\/osclipboard;\s*format="(.+)"$/i, '$1').toLowerCase()
}

export function concealedClipboardFormat(type: string) {
  return [
    'org.nspasteboard.concealedtype', 'org.nspasteboard.transienttype', 'com.agilebits.onepassword',
    'excludeclipboardcontentfrommonitorprocessing'
  ].includes(clipboardFormat(type))
}

export function fileClipboardFormat(type: string) {
  return ['text/uri-list', 'nsfilenamespboardtype', 'public.file-url', 'filenamew', 'cf_hdrop'].includes(clipboardFormat(type))
}

export function searchClipboard(item: BackgroundClipboardEntry, keyword: string) {
  const kw = keyword.trim().toLowerCase()
  if (!kw) return true
  const metadata = [item.alias, item.sourceApp, ...(item.tags ?? []), ...(item.filePaths ?? [])]
  return metadata.some(value => value?.toLowerCase().includes(kw)) ||
    (item.kind === 'image' ? '图片 image png'.includes(kw) : item.value.toLowerCase().includes(kw))
}

export type ClipboardMergeSeparatorKey = '\n\n' | '\n' | ' ' | ',' | '\t' | 'custom'

export const DEFAULT_CLIPBOARD_MERGE_SEPARATOR: ClipboardMergeSeparatorKey = '\n\n'

export const CLIPBOARD_MERGE_SEPARATOR_OPTIONS: ReadonlyArray<{
  value: ClipboardMergeSeparatorKey
  label: string
  shortLabel: string
  description: string
}> = [
  { value: '\n\n', label: '换两行（空一行）', shortLabel: '换两行', description: '默认 · 两条之间空一行' },
  { value: '\n', label: '换一行', shortLabel: '换一行', description: '每条占一行' },
  { value: ' ', label: '空格', shortLabel: '空格', description: '以单个空格拼接' },
  { value: ',', label: '逗号', shortLabel: '逗号', description: '以英文逗号拼接' },
  { value: '\t', label: 'Tab 制表符', shortLabel: 'Tab', description: '适合粘贴到表格列' },
  { value: 'custom', label: '自定义', shortLabel: '自定义', description: '支持 \\n 换行与 \\t 制表符' }
]

export function normalizeClipboardMergeSeparator(value: unknown): ClipboardMergeSeparatorKey {
  if (value === '\n\n' || value === '\n' || value === ' ' || value === ',' || value === '\t' || value === 'custom') {
    return value
  }
  return DEFAULT_CLIPBOARD_MERGE_SEPARATOR
}

export function resolveClipboardMergeSeparator(
  preset: ClipboardMergeSeparatorKey,
  customSeparator: string
): string {
  if (preset !== 'custom') return preset
  return customSeparator.replace(/\\([nt\\])/g, (_match, ch: string) =>
    ch === 'n' ? '\n' : ch === 't' ? '\t' : '\\'
  )
}

export function getClipboardMergeSeparatorOption(preset: ClipboardMergeSeparatorKey) {
  return CLIPBOARD_MERGE_SEPARATOR_OPTIONS.find((opt) => opt.value === preset) ?? CLIPBOARD_MERGE_SEPARATOR_OPTIONS[0]
}

export function mergeClipboardText(
  items: BackgroundClipboardEntry[],
  ids: string[],
  separator: string = DEFAULT_CLIPBOARD_MERGE_SEPARATOR,
  dedupe = false
) {
  const byId = new Map(items.map(i => [i.id, i]))
  const values = ids.map(id => byId.get(id)).flatMap(i => i?.kind === 'text' ? [i.value] : [])
  return (dedupe ? [...new Set(values)] : values).join(separator)
}

export const clipboardTransforms = {
  '去首尾空白与多余空行': (s: string) => s.trim().replace(/\r?\n(?:[ \t]*\r?\n)+/g, '\n\n'),
  '合并为单行': (s: string) => s.trim().replace(/[ \t]*[\r\n]+[ \t]*/g, ' '),
  '提取全部 URL': (s: string) => (s.match(/https?:\/\/[^\s<>"'，。；！？、]+/gi) ?? []).join('\n'),
  '格式化 JSON': (s: string) => JSON.stringify(JSON.parse(s), null, 2),
  '转大写': (s: string) => s.toUpperCase(),
  '转小写': (s: string) => s.toLowerCase()
}
