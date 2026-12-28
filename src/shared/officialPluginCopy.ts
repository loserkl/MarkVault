import type { PluginManifest } from './types'
import { MARKVAULT_AUTHOR } from './appInfo'

export interface OfficialPluginCopy {
  name: string
  description: string
}

const LEGACY_EXTENSION_AUTHOR = 'MarkVault 官方扩展'
export const OFFICIAL_PLUGIN_AUTHORS = new Set([MARKVAULT_AUTHOR, LEGACY_EXTENSION_AUTHOR, '在线 Web 插件'])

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
  'ext.mybatis-sql-stitcher': {
    name: 'MyBatis 日志拼参',
    description: '将 Preparing 与参数拼成 SQL'
  },
  'ext.ddl-dict-table': {
    name: 'DDL 转数据字典',
    description: '建表 SQL 生成 Markdown 字典'
  },
  'ext.json-api-doc': {
    name: 'JSON 转接口文档',
    description: '递归提取字段路径与示例表'
  },
  'ext.query-json-bridge': {
    name: 'URL 参数转 JSON',
    description: 'Query 参数与 JSON 双向互转'
  },
  'ext.props-yaml-bridge': {
    name: 'YAML 配置互转',
    description: 'Properties 与 YAML 双向转换'
  },
  'ext.number-batch-stats': {
    name: '多行数值统计求和',
    description: '汇总计数、求和、均值与极值'
  },
  'ext.batch-tpl-generator': {
    name: '批量模板套打',
    description: '按模板与多列数据批量生成'
  },
  'ext.log-timestamp-human': {
    name: '日志时间戳转换',
    description: '批量识别秒与毫秒时间戳'
  },
  'ext.stacktrace-cleaner': {
    name: 'Java 堆栈精简',
    description: '过滤框架反射栈保留业务行'
  },
  'ext.rmb-invoice-convert': {
    name: '财务大写金额互转',
    description: '阿拉伯数字与人民币大写互转'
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
  },
  'web.youdao-translate': {
    name: '有道翻译',
    description: '多语种文本与段落在线互译'
  },
  'web.simplepdf': {
    name: 'SimplePDF 编辑',
    description: '在线填写表单、签名与合并页面'
  },
  'web.squoosh': {
    name: 'Squoosh 图片压缩',
    description: '无损压缩图片并转换 WebP/AVIF'
  },
  'web.photopea': {
    name: 'Photopea 图像编辑',
    description: '在线编辑 PSD 图层与位图素材'
  },
  'web.world-time-buddy': {
    name: '世界时区对照',
    description: '多城市时间对照与跨区排期'
  },
  'web.desmos': {
    name: 'Desmos 函数绘图',
    description: '绘制函数曲线与数据散点图'
  },
  'web.quickref': {
    name: 'QuickRef 速查表',
    description: '查阅 Git、Linux 与语言速查表'
  },
  'web.caniuse': {
    name: 'Can I Use 兼容性',
    description: '查询 CSS 与 Web API 兼容性'
  },
  'web.unicode-lookup': {
    name: 'Unicode 字符查询',
    description: '查询字符码位、名称与编码'
  },
  'web.lucide': {
    name: 'Lucide 图标库',
    description: '检索线性图标并复制 SVG'
  },
  'web.cyberchef': {
    name: 'CyberChef 编码箱',
    description: '编码转换、哈希与数据解析'
  },
  'web.transform-tools': {
    name: 'Transform 类型转换',
    description: 'JSON 与多语言代码类型互转'
  },
  'web.mermaid-live': {
    name: 'Mermaid 在线绘图',
    description: '在线编辑预览时序与流程图'
  },
  'web.json-crack': {
    name: 'JSON Crack 拓扑图',
    description: '将复杂 JSON 渲染为节点图'
  },
  'web.svgomg': {
    name: 'SVGOMG 矢量压缩',
    description: '清理冗余节点压缩 SVG 体积'
  },
  'web.sqlime': {
    name: 'SQLime 数据库沙盒',
    description: '浏览器内运行调试 SQLite'
  },
  'web.table-convert': {
    name: 'TableConvert 表格',
    description: 'Excel、MD 与 LaTeX 表格互转'
  },
  'web.regex101': {
    name: 'Regex101 正则调试',
    description: '正则步进调试与分组解释'
  },
  'web.devdocs': {
    name: 'DevDocs 开发手册',
    description: '聚合主流语言与框架 API'
  },
  'web.tailwind-play': {
    name: 'Tailwind 演练场',
    description: '实时编写与预览界面布局'
  }
}

export function normalizeOfficialPluginCopy(manifest: PluginManifest): PluginManifest {
  const copy = OFFICIAL_PLUGIN_COPY[manifest.id]
  if (!copy) {
    return manifest
  }
  if (manifest.author && !OFFICIAL_PLUGIN_AUTHORS.has(manifest.author)) {
    return manifest
  }
  const author = manifest.author === LEGACY_EXTENSION_AUTHOR ? MARKVAULT_AUTHOR : manifest.author
  const nextName = manifest.customNamed ? manifest.name : copy.name
  if (manifest.name === nextName && manifest.description === copy.description && manifest.author === author) {
    return manifest
  }
  return { ...manifest, author, name: nextName, description: copy.description }
}
