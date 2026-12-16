export interface StandalonePluginWindowSpec {
  defaultSize: { width: number; height: number }
  minSize: { width: number; height: number }
  allowPrewarm: boolean
  destroyOnClose?: boolean
  compactPopup?: boolean
}

function spec(width: number, height: number, minWidth: number, minHeight: number,
  allowPrewarm = true, destroyOnClose = false, compactPopup = false): StandalonePluginWindowSpec {
  return { defaultSize: { width, height }, minSize: { width: minWidth, height: minHeight }, allowPrewarm, destroyOnClose, compactPopup }
}
export const defaultWindowSpec = spec(1120, 740, 620, 420)
export const STANDALONE_PLUGIN_WINDOW_SPECS: Readonly<Record<string, StandalonePluginWindowSpec>> = {
  'builtin.keep-awake': spec(460, 540, 380, 440, false, true),
  'builtin.life-progress': spec(880, 640, 620, 460),
  'builtin.text-card': spec(1060, 700, 680, 480),
  'builtin.screenshot-beautifier': spec(1120, 740, 720, 500),
  'builtin.smart-ledger': spec(1040, 700, 680, 480),
  'builtin.universal-box': spec(1020, 680, 660, 460),
  'builtin.sticky-notes': spec(760, 540, 560, 420, false, true),
  'builtin.file-shelf': spec(460, 540, 360, 400, false, true),
  'builtin.screen-ruler': spec(520, 420, 420, 360, false, true),
  'builtin.window-manager': spec(780, 580, 620, 440, false, true),
  'builtin.folder-search': spec(690, 500, 620, 420),
  'builtin.disk-analyzer': spec(1160, 760, 780, 540, true, false),
  'builtin.wifi-password': spec(640, 440, 520, 380),
  'builtin.clipboard-history': spec(400, 560, 340, 380, true, false, true)
}
export const NON_PREWARM_PLUGIN_IDS = new Set(Object.keys(STANDALONE_PLUGIN_WINDOW_SPECS)
  .filter((id) => !STANDALONE_PLUGIN_WINDOW_SPECS[id].allowPrewarm))
