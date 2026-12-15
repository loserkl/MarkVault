export const cardFonts = {
  sans: 'system-ui, "PingFang SC", sans-serif',
  serif: '"Songti SC", "Noto Serif CJK SC", Georgia, serif',
  mono: 'Menlo, Consolas, monospace'
}
export const cardGradients = [
  ['晨雾', '#dae7f8', '#ffe2cc'],
  ['薄荷', '#bfe3d9', '#f6f5dc'],
  ['桃枝', '#ffd6c9', '#ede0fb'],
  ['海风', '#bccfff', '#ccf3ee'],
  ['丁香', '#d2c5ff', '#fff3f4'],
  ['杏仁', '#f2e6c5', '#fbdbbf'],
  ['墨蓝', '#21334f', '#101626'],
  ['深林', '#104b44', '#14282d'],
  ['暮紫', '#513e78', '#251d39'],
  ['深海', '#11567e', '#0d2333'],
  ['莓果', '#82364e', '#361b34'],
  ['炭灰', '#434755', '#212126']
]
export const cardTemplates = [
  { name: '极简宣纸', paper: '#faf8f2', ink: '#282923', accent: '#a04631', font: 'serif', motif: 'seal' },
  { name: '柔光磨砂', paper: '#fafaff', ink: '#282346', accent: '#6658aa', font: 'sans', motif: 'glass' },
  { name: '瑞士编辑网格', paper: '#f1f1eb', ink: '#191b21', accent: '#d04320', font: 'sans', motif: 'grid' },
  { name: '深夜备忘', paper: '#191d2a', ink: '#eef2fc', accent: '#a5bfff', font: 'sans', motif: 'star' },
  { name: '信笺横线', paper: '#fffdf6', ink: '#313b4a', accent: '#617a91', font: 'serif', motif: 'ruled' },
  { name: '终端代码卡', paper: '#172327', ink: '#d8f3e9', accent: '#78e1ac', font: 'mono', motif: 'terminal' }
] as const
export const cardRatios = { auto: 0, '3:4': 4 / 3, '1:1': 1, '4:3': 3 / 4, '16:9': 9 / 16, '9:16': 16 / 9 }
export const cardWidth = 600
export const initialCard = {
  title: '',
  text: '',
  footer: '',
  watermark: '',
  date: true,
  count: true,
  template: 0,
  gradient: -1,
  font: 'serif' as keyof typeof cardFonts,
  ratio: 'auto' as keyof typeof cardRatios,
  size: 20,
  line: 1.65,
  margin: 44,
  radius: 20,
  center: false
}
export type TextCard = typeof initialCard
