export const backgrounds = [
  ['极光', '#adceff', '#eed9fb'],
  ['云霞', '#fae0dd', '#ede2fd'],
  ['薄荷', '#d6f5eb', '#e5faf8'],
  ['雪松', '#dceae8', '#92b4ae'],
  ['晚风', '#eeaa9f', '#879ad1'],
  ['棉花', '#e3e3e5', '#fafbfc'],
  ['蓝调', '#688fe1', '#3952a3'],
  ['海岸', '#7bbceb', '#70c4bb'],
  ['麦田', '#fff2b4', '#ffb88a'],
  ['紫罗兰', '#9263df', '#443690'],
  ['玫瑰', '#dc8ba9', '#77385b'],
  ['午夜', '#102030', '#354468'],
  ['石墨', '#2a303a', '#11131a'],
  ['深林', '#345953', '#132826']
]
export const shells = ['无外壳', 'macOS 浅色', 'macOS 深色', '玻璃外框']
export const shellColors = ['#f6f6f7', '#292932', '#ff605b', '#ffbd44', '#00ca4e', '#ffffff88', '#151923']
export const ratios = [0, 16 / 9, 4 / 3, 1, 3 / 4, 2]
export const defaultStyle = {
  bg: 0,
  color: '#f6f6f7',
  pad: 72,
  radius: 16,
  shadow: 48,
  inset: 0,
  shell: 1,
  ratio: 0,
  crop: false,
  title: '',
  watermark: '',
  left: false
}
export type BeautyStyle = typeof defaultStyle
export interface BeautyPreset {
  name: string
  style: BeautyStyle
}

export function addBeautyPreset(list: BeautyPreset[], name: string, style: BeautyStyle) {
  return [{ name, style }, ...list.filter((p) => p.name !== name)].slice(0, 12)
}
export function checkImage(width: number, height: number, bytes: number) {
  if (
    !(
      bytes > 0 &&
      bytes <= 20 * 1024 * 1024 &&
      width > 0 &&
      height > 0 &&
      width <= 8192 &&
      height <= 8192 &&
      width * height <= 16e6
    )
  )
    throw new Error('请选择 20 MiB 以内、单边 ≤8192 且不超过 1600 万像素的图片')
}
export function frameSize(w: number, h: number, s: BeautyStyle) {
  const bar = s.shell === 1 || s.shell === 2 ? 40 : 0
  const ratio = ratios[s.ratio]
  const edge = 2 * (s.pad + s.inset)
  // Crop only the image. Preserve the shell, padding and at least one source pixel.
  const cropW = s.crop && ratio ? Math.max(1, Math.min(w, Math.round((h + edge + bar) * ratio) - edge)) : w
  const cropH = s.crop && ratio ? Math.max(1, Math.min(h, Math.round((w + edge) / ratio) - edge - bar)) : h
  const innerW = cropW + 2 * s.inset
  const innerH = cropH + bar + 2 * s.inset
  const fw = innerW + 2 * s.pad
  const fh = innerH + 2 * s.pad
  const width = ratio ? Math.max(fw, Math.ceil(fh * ratio)) : fw
  const height = ratio ? Math.max(fh, Math.ceil(fw / ratio)) : fh
  return { width, height, x: (width - innerW) / 2, y: (height - innerH) / 2, innerW, innerH, bar, cropW, cropH }
}

export function edgePalette(data: Uint8ClampedArray, w: number, h: number) {
  const sum = [0, 0, 0]
  let weight = 0
  function sample(x: number, y: number) {
    const i = (y * w + x) * 4,
      alpha = data[i + 3] / 255
    for (let c = 0; c < 3; c++) sum[c] += data[i + c] * alpha
    weight += alpha
  }
  for (let x = 0; x < w; x++) {
    sample(x, 0)
    sample(x, h - 1)
  }
  for (let y = 1; y < h - 1; y++) {
    sample(0, y)
    sample(w - 1, y)
  }
  const avg = sum.map((n) => (weight ? n / weight : 240))
  const mix = (rgb: number[], ratio: number) =>
    'rgb(' + avg.map((v, i) => Math.round(v * (1 - ratio) + rgb[i] * ratio)).join(',') + ')'
  return [mix(avg, 0), mix([144, 181, 244], 0.55), mix([249, 190, 168], 0.48)]
}
