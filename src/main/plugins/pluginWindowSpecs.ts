export interface StandalonePluginWindowSpec {
  defaultSize: { width: number; height: number }
  minSize: { width: number; height: number }
  allowPrewarm: boolean
  destroyOnClose?: boolean
  compactPopup?: boolean
  defaultMaximized: boolean
}

function spec(width: number, height: number, minWidth: number, minHeight: number,
  allowPrewarm = true, destroyOnClose = false, compactPopup = false, defaultMaximized = true): StandalonePluginWindowSpec {
  return { defaultSize: { width, height }, minSize: { width: minWidth, height: minHeight }, allowPrewarm, destroyOnClose, compactPopup, defaultMaximized }
}
export const defaultWindowSpec = spec(1120, 740, 620, 420)
export const STANDALONE_PLUGIN_WINDOW_SPECS: Readonly<Record<string, StandalonePluginWindowSpec>> = {
  'builtin.keep-awake': spec(460, 540, 380, 440, false, true, false, false),
  'builtin.life-progress': spec(880, 640, 620, 460),
  'builtin.text-card': spec(1060, 700, 680, 480),
  'builtin.screenshot-beautifier': spec(1120, 740, 720, 500),
  'builtin.smart-ledger': spec(1040, 700, 680, 480),
  'builtin.universal-box': spec(1020, 680, 660, 460),
  'builtin.sticky-notes': spec(760, 540, 560, 420, false, true, false, false),
  'builtin.file-shelf': spec(460, 540, 360, 400, false, true, false, false),
  'builtin.screen-ruler': spec(520, 420, 420, 360, false, true, false, false),
  'builtin.window-manager': spec(780, 580, 620, 440, false, true, false, false),
  'builtin.folder-search': spec(690, 500, 620, 420, true, false, false, false),
  'builtin.disk-analyzer': spec(1160, 760, 780, 540, true, false),
  'builtin.wifi-password': spec(640, 440, 520, 380, true, false, false, false),
  'builtin.clipboard-history': spec(400, 560, 340, 380, true, false, true, false)
}

export function shouldDefaultMaximizeStandalonePlugin(
  pluginId: string,
  manifest?: { kind?: string; aiAppGenerated?: boolean } | null
): boolean {
  if (!pluginId || pluginId === '__warm-standby__') return false
  // Online web tools, local static HTML packages, and standalone AI offline HTML web apps always open maximized.
  if (manifest?.kind === 'web-tool') return true
  return (STANDALONE_PLUGIN_WINDOW_SPECS[pluginId] ?? defaultWindowSpec).defaultMaximized
}

export const NON_PREWARM_PLUGIN_IDS = new Set(Object.keys(STANDALONE_PLUGIN_WINDOW_SPECS)
  .filter((id) => !STANDALONE_PLUGIN_WINDOW_SPECS[id].allowPrewarm))
