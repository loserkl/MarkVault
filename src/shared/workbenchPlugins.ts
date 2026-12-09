import type { PluginManifest } from './types'

export const WORKBENCH_PLUGIN_MANIFESTS = [
  { id: 'builtin.api-client', name: 'API 接口调试', shortName: 'API', description: 'HTTP 请求与接口联调', icon: 'code', category: 'developer' },
  { id: 'builtin.sql-workbench', name: 'SQL 工作台', shortName: 'SQL', description: 'SQL 格式化与批量生成', icon: 'database', category: 'data' },
  { id: 'builtin.log-analyzer', name: '日志分析', shortName: '日志', description: '日志筛选、搜索与异常提取', icon: 'file-text', category: 'developer' },
  { id: 'builtin.clipboard-history', name: '剪贴板历史', shortName: '剪贴板', description: '记录、搜索与收藏剪贴板', icon: 'file-text', category: 'text' },
  { id: 'builtin.data-converter', name: '万能数据转换', shortName: '转换', description: 'JSON/YAML/XML/Excel 互转', icon: 'table', category: 'data' },
  { id: 'builtin.data-compare', name: '数据比对', shortName: '数据比对', description: '按主键对比数据与字段变化', icon: 'table', category: 'data' },
  { id: 'builtin.cron-tool', name: 'Cron 表达式', shortName: 'Cron', description: '表达式校验与执行预览', icon: 'clock', category: 'developer' },
  { id: 'builtin.ocr-tool', name: 'OCR 文字识别', shortName: 'OCR', description: '图片文字与表格识别', icon: 'camera', category: 'text' },
  { id: 'builtin.qr-tool', name: '二维码工具', shortName: '二维码', description: '二维码生成与图片识别', icon: 'hash', category: 'format' },
  { id: 'builtin.diagram-tool', name: '流程图工具', shortName: '流程图', description: 'Mermaid 绘图预览与导出', icon: 'code', category: 'format' },
  { id: 'builtin.command-library', name: '命令收藏夹', shortName: '命令', description: '分类收藏常用命令与复制', icon: 'terminal', category: 'developer' },
  { id: 'builtin.document-diff', name: '文档对比', shortName: '文档对比', description: 'Word、Markdown 逐行对比', icon: 'file-text', category: 'text' },
  { id: 'builtin.password-crypto', name: '密码与加解密', shortName: '密码加密', description: '强密码、AES加解密与哈希校验', icon: 'hash', category: 'developer' },
  { id: 'builtin.color-studio', name: '配色与取色板', shortName: '配色工具', description: '色值互转、对比度与色阶生成', icon: 'sparkles', category: 'format' },
  { id: 'builtin.text-studio', name: '文本批处理', shortName: '文本工坊', description: '清洗去重、排序提取与命名转换', icon: 'wand', category: 'text' },
  { id: 'builtin.calc-converter', name: '计算与换算', shortName: '计算换算', description: '草稿计算、进制存储与时区换算', icon: 'clock', category: 'data' },
  { id: 'builtin.code-gen', name: 'JSON 转代码', shortName: '转代码', description: '生成 Java/TS/Go/DDL/字段表', icon: 'code', category: 'developer' },
  { id: 'builtin.image-studio', name: '图片压缩工坊', shortName: '图片工坊', description: '压缩、格式转换、水印与 Base64', icon: 'camera', category: 'format' },
  { id: 'builtin.regex-lab', name: '正则实验室', shortName: '正则', description: '可视化高亮、分组提取与常用正则库', icon: 'sparkles', category: 'developer' },
  { id: 'builtin.net-url-studio', name: '网络与链接', shortName: '网络链接', description: 'URL 参数编辑、CIDR 子网与状态码', icon: 'terminal', category: 'developer' }
].map((item) => ({
  ...item,
  version: '1.0.0',
  author: 'MarkVault',
  kind: 'builtin-ui',
  compatibility: 'markvault'
})) as PluginManifest[]

const ids = new Set(WORKBENCH_PLUGIN_MANIFESTS.map((item) => item.id))

export function isWorkbenchPlugin(id: string): boolean {
  return ids.has(id)
}
