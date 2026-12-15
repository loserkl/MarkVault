export interface RulerState {
  mode: 'bar' | 'inspect' | null
  vertical: boolean
  opacity: number
  unit: 'px' | 'phys' | 'pt' | 'rem'
  rootSize: number
  preferred: 'bar' | 'inspect' | 'panel'
  frameUrl?: string
  scale: number
  error?: string
}
export type RulerAction =
  | { type: 'open'; mode: 'bar' | 'inspect' }
  | { type: 'close' | 'rotate' }
  | { type: 'move'; dx: number; dy: number }
  | { type: 'resize'; start: boolean; delta: number }
  | { type: 'prefs'; patch: Partial<RulerState> }
  | { type: 'copy' | 'pin' | 'copy-image'; value: string }
