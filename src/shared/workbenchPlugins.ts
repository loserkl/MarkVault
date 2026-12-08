import type { PluginManifest } from './types'

export const WORKBENCH_PLUGIN_MANIFESTS = [
  { id: 'builtin.api-client', name: 'API 接口调试', shortName: 'API', description: 'HTTP 请求调试、环境变量、请求历史、响应查看及接口文档', icon: 'code', category: 'developer' },
  { id: 'builtin.sql-workbench', name: 'SQL 工作台', shortName: 'SQL', description: '格式化 SQL 文本、替换参数、从表格生成 INSERT 与 UPDATE', icon: 'database', category: 'data' },
  { id: 'builtin.log-analyzer', name: '日志分析', shortName: '日志', description: '本地日志读取、级别筛选、关键词搜索与异常堆栈提取', icon: 'file-text', category: 'developer' },
  { id: 'builtin.clipboard-history', name: '剪贴板历史', shortName: '剪贴板', description: '按需记录文本与图片、搜索、收藏、编辑及复制', icon: 'file-text', category: 'text' },
  { id: 'builtin.data-converter', name: '万能数据转换', shortName: '转换', description: 'JSON、XML、YAML、CSV 与 Excel 相互转换', icon: 'table', category: 'data' },
  { id: 'builtin.data-compare', name: '数据比对', shortName: '数据比对', description: '按主键比对数据集，查看新增、删除及字段变化', icon: 'table', category: 'data' },
  { id: 'builtin.cron-tool', name: 'Cron 表达式', shortName: 'Cron', description: '可视化生成与校验定时表达式、预览执行时间', icon: 'clock', category: 'developer' },
  { id: 'builtin.ocr-tool', name: 'OCR 文字识别', shortName: 'OCR', description: '图片与剪贴板文字识别、文本编辑和导出', icon: 'camera', category: 'text' },
  { id: 'builtin.qr-tool', name: '二维码工具', shortName: '二维码', description: '离线生成二维码、从图片识别二维码及保存图片', icon: 'hash', category: 'format' },
  { id: 'builtin.diagram-tool', name: '流程图工具', shortName: '流程图', description: 'Mermaid 源码编辑、预览、图片导出与笔记插入', icon: 'code', category: 'format' },
  { id: 'builtin.command-library', name: '命令收藏夹', shortName: '命令', description: '管理、分类、搜索和编辑常用命令，一键复制', icon: 'terminal', category: 'developer' },
  { id: 'builtin.document-diff', name: '文档对比', shortName: '文档对比', description: '对比 Word、Markdown 和纯文本，查看逐行差异', icon: 'file-text', category: 'text' }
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
