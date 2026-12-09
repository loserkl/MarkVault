import type { PluginManifest } from './types'

export interface OfficialPluginCopy {
  name: string
  description: string
}

export const OFFICIAL_PLUGIN_AUTHORS = new Set(['MarkVault 官方扩展', '在线 Web 插件'])

/**
 * Concise single-line display names & descriptions shared by the official catalog
 * and already-installed official plugins loaded from disk.
 */
export const OFFICIAL_PLUGIN_COPY: Readonly<Record<string, OfficialPluginCopy>> = {
  'ext.excel-to-sql-insert': {
    name: 'Excel 转 INSERT',
    description: '表格批量生成 INSERT 语句'
  },
  'ext.json-to-java-ts': {
    name: 'JSON 转实体类',
    description: '生成 Java DTO 与 TS 类型'
  },
  'ext.excel-to-md-table': {
    name: '表格转 Markdown',
    description: 'Excel 单元格转 MD 表格'
  },
  'ext.excel-two-col-case': {
    name: '双列转 CASE SQL',
    description: '两列映射生成 CASE WHEN'
  },
  'ext.uuid-batch': {
    name: 'UUID 批量生成',
    description: '批量生成 UUID 与 32 位 ID'
  },
  'ext.log-extract-ids': {
    name: '日志提取单号',
    description: '提取日志中的单号并去重'
  },
  'ext.line-dedupe-sort': {
    name: '清单去重排序',
    description: '去空格、去重并按序排列'
  },
  'ext.snake-to-camel': {
    name: '下划线转驼峰',
    description: '表字段批量转小驼峰命名'
  },
  'ext.camel-to-snake': {
    name: '驼峰转下划线',
    description: '驼峰属性批量转表字段名'
  },
  'ext.base64-encode': {
    name: 'Base64 编码',
    description: '文本实时 Base64 编码'
  },
  'ext.base64-decode': {
    name: 'Base64 解码',
    description: 'Base64 还原为 UTF-8 明文'
  },
  'ext.url-decode': {
    name: 'URL 解码',
    description: 'URL 编码参数还原为中文'
  },
  'ext.lines-to-todo': {
    name: '批量转待办',
    description: '多行文本转 Markdown 待办'
  },
  'ext.jwt-decoder': {
    name: 'JWT 离线解码',
    description: '本地解析 JWT 与过期时间'
  },
  'ext.cron-offline': {
    name: 'Cron 离线解析',
    description: '解析 5/6 位 Cron 与触发时间'
  },
  'ext.sql-formatter': {
    name: 'SQL 格式化',
    description: 'SQL 美化排版与单行压缩'
  },
  'ext.list-set-compare': {
    name: '双清单对账',
    description: '计算两份清单的交集与差集'
  },
  'ext.curl-parser': {
    name: 'cURL 解析',
    description: '拆解参数并转为 Fetch 代码'
  },
  'ext.color-converter': {
    name: '颜色转换',
    description: 'HEX/RGB/HSL 互转与色阶'
  },
  'ext.xml-formatter': {
    name: 'XML 格式化',
    description: 'XML / HTML 美化与压缩'
  },
  'ext.password-gen': {
    name: '强密码生成',
    description: '生成强密码与 API Token'
  },
  'ext.env-json-convert': {
    name: 'ENV 与 JSON 互转',
    description: '.env / Properties 双向互转'
  },
  'ext.radix-unit-calc': {
    name: '进制与单位换算',
    description: '多进制与存储容量换算'
  },
  'ext.md-table-to-tsv': {
    name: 'MD 表格转 CSV',
    description: 'Markdown 表格转 TSV / CSV'
  },
  'ext.text-stats-clean': {
    name: '文本统计清洗',
    description: '字数统计与链接、邮箱提取'
  },
  'web.crontab-guru': {
    name: 'Crontab 在线',
    description: '在线 Cron 表达式解析'
  },
  'web.excalidraw': {
    name: 'Excalidraw 画板',
    description: '在线手绘架构图与流程图'
  },
  'web.it-tools': {
    name: 'IT-Tools 工具箱',
    description: '在线开发者工具集合'
  }
}

export function normalizeOfficialPluginCopy(manifest: PluginManifest): PluginManifest {
  const copy = OFFICIAL_PLUGIN_COPY[manifest.id]
  if (!copy) return manifest
  if (manifest.author && !OFFICIAL_PLUGIN_AUTHORS.has(manifest.author)) return manifest
  if (manifest.name === copy.name && manifest.description === copy.description) return manifest
  return { ...manifest, name: copy.name, description: copy.description }
}
