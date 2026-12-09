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
  { id: 'builtin.document-diff', name: '文档对比', shortName: '文档对比', description: 'Word、Markdown 逐行对比', icon: 'file-text', category: 'text' }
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
