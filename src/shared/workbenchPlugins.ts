// 主进程安装与渲染端路由使用相同的插件 ID 和清单。
import type { PluginManifest } from './types'
import { MARKVAULT_AUTHOR } from './appInfo'

export const FOLDER_SEARCH_PLUGIN_ID = 'builtin.folder-search'
export const DISK_ANALYZER_PLUGIN_ID = 'builtin.disk-analyzer'
export const WIFI_PASSWORD_PLUGIN_ID = 'builtin.wifi-password'

export const EVERYDAY_PLUGINS = [
  { id: WIFI_PASSWORD_PLUGIN_ID, name: 'Wi-Fi 密码', shortName: 'Wi-Fi 密码', description: '识别当前无线网络，在系统中查看密码', icon: 'wifi', category: 'format' },
  { id: 'builtin.json-extract', name: 'JSON 批量取值', shortName: 'JSON取值', description: '按路径批量提取字段与数组值', icon: 'braces', category: 'developer' },
  { id: 'builtin.table-paste', name: '表格快贴', shortName: '表格快贴', description: '粘贴 Excel/CSV 转 MD 表格', icon: 'table', category: 'data' },
  { id: 'builtin.image-stitch', name: '截图拼接', shortName: '截图拼接', description: '多张截图一键拼长图或横向并排', icon: 'camera', category: 'format' },
  { id: 'builtin.rich-paste', name: '富文本转 MD', shortName: '富文本转MD', description: '粘贴网页或 Word 清洗为 Markdown', icon: 'file-text', category: 'text' },
  { id: 'builtin.text-redact', name: '文本脱敏', shortName: '文本脱敏', description: '一键遮盖手机、邮箱、证件与密钥', icon: 'wand', category: 'text' },
  { id: 'builtin.scratch-note', name: '随手记', shortName: '随手记', description: '多标签便签，直接存至主笔记库同步', icon: 'file-text', category: 'text' },
  { id: 'builtin.text-count', name: '字数统计', shortName: '字数统计', description: '统计汉字、词数、字节与高频词', icon: 'hash', category: 'text' },
  { id: 'builtin.list-reconcile', name: '清单核对', shortName: '清单核对', description: '双清单找缺项、交集与重复项', icon: 'table', category: 'data' },
  { id: 'builtin.amount-tax', name: '金额与税率', shortName: '金额税率', description: '含税金额、未税金额与人民币大写', icon: 'database', category: 'data' },
  { id: 'builtin.file-hash', name: '文件校验', shortName: '文件校验', description: '计算 SHA-256/MD5 并核对校验值', icon: 'hash', category: 'developer' },
  { id: 'builtin.pomodoro-focus', name: '番茄专注', shortName: '番茄专注', description: '番茄钟、倒计时、秒表与今日专注复盘', icon: 'clock', category: 'text' },
  { id: 'builtin.chinese-typography', name: '中文排版与简繁', shortName: '中文排版', description: '中英自动加空格、标点规范与简繁互转', icon: 'wand', category: 'text' },
  { id: 'builtin.link-extract', name: '链接提取', shortName: '链接提取', description: '从文档提取网页链接，去重并保留标题', icon: 'code', category: 'text' },
  { id: 'builtin.task-filter', name: '待办筛选', shortName: '待办筛选', description: '筛出 Markdown 待办并整理为独立清单', icon: 'table', category: 'text' },
  { id: 'builtin.jwt-inspector', name: 'JWT 令牌解析', shortName: 'JWT解析', description: 'JWT 离线解码、过期提醒与 HS256 验签', icon: 'code', category: 'developer' },
  { id: 'builtin.uuid-mock', name: '编号与批量造数', shortName: '批量造数', description: '批量生成 UUID、单号与模拟测试数据', icon: 'database', category: 'developer' }
] as const satisfies readonly Pick<PluginManifest, 'id' | 'name' | 'shortName' | 'description' | 'icon' | 'category'>[]

export const WORKBENCH_PLUGIN_MANIFESTS = [
  { id: 'builtin.keep-awake', name: '防止休眠', shortName: '防休眠', description: '保持屏幕常亮或后台运行，支持定时与电池保护', icon: 'coffee', category: 'format' },
  { id: 'builtin.life-progress', name: '人生进度条', shortName: '人生进度', description: '今日、今年与人生周历进度可视化与里程碑', icon: 'hourglass', category: 'format' },
  { id: 'builtin.text-card', name: '文字卡片', shortName: '文字卡片', description: '金句、摘要与代码排成高清分享卡片，支持自动分页', icon: 'quote', category: 'text' },
  { id: 'builtin.screenshot-beautifier', name: '截图美化', shortName: '截图美化', description: '为截图添加渐变背景、圆角阴影、窗口外壳与比例裁切', icon: 'image-plus', category: 'format' },
  { id: 'builtin.smart-ledger', name: '智能记账', shortName: '智能记账', description: '自然语言极速记账、预算追踪与离线多维统计', icon: 'wallet', category: 'data' },
  { id: 'builtin.universal-box', name: '万能收纳盒', shortName: '收纳盒', description: '收纳常用文本、链接、图片、文件引用、代码与色卡', icon: 'package', category: 'data' },
  { id: 'builtin.sticky-notes', name: '桌面便签', shortName: '桌面便签', description: '多窗彩色便签，支持置顶、折叠、透明度与转存笔记', icon: 'sticky-note', category: 'text' },
  { id: 'builtin.file-shelf', name: '文件中转站', shortName: '中转站', description: '跨应用临时文件暂存托盘，支持多文件原生拖出与打包', icon: 'inbox', category: 'format' },
  { id: 'builtin.screen-ruler', name: '屏幕标尺', shortName: '屏幕标尺', description: '桌面标尺、冻结测距、边缘吸附与放大镜取色', icon: 'ruler', category: 'format' },
  { id: 'builtin.window-manager', name: '窗口管理', shortName: '窗口管理', description: '跨屏分屏排布、窗口居中最大化、布局快照与一键复原', icon: 'layout-grid', category: 'format' },
  { id: FOLDER_SEARCH_PLUGIN_ID, name: '文件搜索', shortName: '文件搜索', description: '按名称或路径查找文件和文件夹，支持全局快捷键', icon: 'folder-search', category: 'data' },
  {
    id: DISK_ANALYZER_PLUGIN_ID,
    name: '磁盘空间分析',
    shortName: '磁盘分析',
    description: '旭日图与矩形树图分析磁盘占用，支持安全清理',
    icon: 'hard-drive',
    category: 'data'
  },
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
  { id: 'builtin.net-url-studio', name: '网络与链接', shortName: '网络链接', description: 'URL 参数编辑、CIDR 子网与状态码', icon: 'terminal', category: 'developer' },
  ...EVERYDAY_PLUGINS
].map((item) => ({
  ...item,
  version: '1.0.0',
  author: MARKVAULT_AUTHOR,
  kind: 'builtin-ui',
  compatibility: 'markvault'
})) as PluginManifest[]

const ids = new Set(WORKBENCH_PLUGIN_MANIFESTS.map((item) => item.id))

export function isWorkbenchPlugin(id: string): boolean {
  return ids.has(id)
}
