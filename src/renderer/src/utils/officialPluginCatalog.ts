import type { PluginManifest } from '@shared/types'

/**
 * Curated official community plugin catalog available for 1-click installation inside Plugin Center.
 * Split into its own module so TransformPluginRunnerModal and main App chunks never pay for catalog bytes.
 */
export const OFFICIAL_PLUGIN_CATALOG: readonly PluginManifest[] = [
  {
    id: 'ext.excel-to-sql-insert',
    name: 'Excel 表格转 SQL INSERT',
    shortName: 'INSERT',
    version: '1.0.0',
    author: 'MarkVault 官方扩展',
    description: '从 Excel 复制带表头的多列数据，一键批量生成可执行 SQL INSERT INTO 语句（自动转义单引号与 NULL）',
    icon: 'database',
    category: 'data',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'sql',
    sampleInput: 'bill_no\tbill_type\tqty\tremark\nSO2026001\t83\t12\t正常入库\nSO2026002\t84\t5\tNULL',
    scriptCode: `/**
{
  "api": 1,
  "name": "Excel 表格转 SQL INSERT",
  "description": "首行作为列名，后续行转为批量 INSERT 语句"
}
**/
function main(state) {
  const lines = state.text.replace(/\\r\\n/g, '\\n').split('\\n').filter(l => l.trim());
  if (lines.length < 2) {
    state.postError('至少需要 2 行（第 1 行为字段表头，第 2 行起为数据，列之间用 Tab 或逗号分隔）');
    return;
  }
  const sep = lines[0].includes('\\t') ? '\\t' : ',';
  const cols = lines[0].split(sep).map(c => c.trim()).filter(Boolean);
  const colSql = cols.map(c => '\`' + c + '\`').join(', ');
  const values = lines.slice(1).map(line => {
    const cells = line.split(sep);
    const formatted = cols.map((_, idx) => {
      const raw = (cells[idx] ?? '').trim();
      if (!raw || raw.toUpperCase() === 'NULL') return 'NULL';
      if (/^-?(?:0|[1-9]\\d*)(?:\\.\\d+)?$/.test(raw)) return raw;
      return "'" + raw.replace(/'/g, "''") + "'";
    });
    return '  (' + formatted.join(', ') + ')';
  });
  state.text = 'INSERT INTO \`your_table\` (' + colSql + ') VALUES\\n' + values.join(',\\n') + ';';
}`
  },
  {
    id: 'ext.json-to-java-ts',
    name: 'JSON 转 Java / TS 实体类',
    shortName: 'JSON→类',
    version: '1.0.0',
    author: 'MarkVault 官方扩展',
    description: '粘贴任意接口 JSON 响应，一键生成带 Lombok @Data 注解的 Java DTO 类与 TypeScript Interface',
    icon: 'code',
    category: 'developer',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'java',
    sampleInput: '{\n  "billNo": "SO2026001",\n  "totalQty": 120,\n  "amount": 98.5,\n  "approved": true,\n  "items": [{"skuCode": "SKU-01", "count": 2}]\n}',
    scriptCode: `function main(state) {
  const data = JSON.parse(state.text);
  const root = Array.isArray(data) ? (data[0] || {}) : data;
  if (!root || typeof root !== 'object') {
    state.postError('请输入 JSON 对象或对象数组');
    return;
  }
  const cap = s => s ? s[0].toUpperCase() + s.slice(1) : 'Item';
  const camel = s => s.replace(/[_-]+([a-zA-Z0-9])/g, (_, c) => c.toUpperCase());
  const javaClasses = [];
  const tsIfaces = [];

  function inferJava(k, v) {
    if (v === null || v === undefined) return 'String';
    if (typeof v === 'boolean') return 'Boolean';
    if (typeof v === 'number') return Number.isInteger(v) ? (Math.abs(v) > 2147483647 ? 'Long' : 'Integer') : 'BigDecimal';
    if (typeof v === 'string') return 'String';
    if (Array.isArray(v)) return 'List<' + inferJava(k + 'Item', v[0]) + '>';
    const clsName = cap(camel(k)) + 'DTO';
    buildClass(clsName, v);
    return clsName;
  }

  function inferTs(k, v) {
    if (v === null || v === undefined) return 'string | null';
    if (typeof v === 'boolean') return 'boolean';
    if (typeof v === 'number') return 'number';
    if (typeof v === 'string') return 'string';
    if (Array.isArray(v)) return inferTs(k + 'Item', v[0]) + '[]';
    return cap(camel(k)) + 'DTO';
  }

  function buildClass(name, obj) {
    const jFields = [];
    const tFields = [];
    for (const [k, v] of Object.entries(obj)) {
      const jt = inferJava(k, v);
      const tt = inferTs(k, v);
      const fieldName = camel(k);
      if (fieldName !== k) jFields.push('  @JsonProperty("' + k + '")');
      jFields.push('  private ' + jt + ' ' + fieldName + ';');
      tFields.push('  ' + (/^[A-Za-z_$][\\w$]*$/.test(k) ? k : JSON.stringify(k)) + ': ' + tt + ';');
    }
    javaClasses.push('@Data\\npublic class ' + name + ' {\\n' + jFields.join('\\n') + '\\n}');
    tsIfaces.push('export interface ' + name + ' {\\n' + tFields.join('\\n') + '\\n}');
  }

  buildClass('RootDTO', root);
  state.text = '// ========== Java DTO ==========\\n' + javaClasses.reverse().join('\\n\\n') + '\\n\\n// ========== TypeScript ==========\\n' + tsIfaces.reverse().join('\\n\\n');
}`
  },
  {
    id: 'ext.excel-to-md-table',
    name: 'Excel / TSV 转 Markdown 表格',
    shortName: '转MD表',
    version: '1.0.0',
    author: 'MarkVault 官方扩展',
    description: '将从 Excel 复制的多行多列单元格一键转换为对齐美观的 Markdown 表格，可直接插入当前笔记',
    icon: 'table',
    category: 'format',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'markdown',
    sampleInput: '模块\t接口编码\t状态\n金蝶云星空\tk3cloud.purchaseIn\t已验证\n易仓WMS\tyicang.syncOrder\t待核对',
    scriptCode: `function main(state) {
  const lines = state.text.replace(/\\r\\n/g, '\\n').split('\\n').filter(l => l.trim());
  if (lines.length === 0) return;
  const sep = lines[0].includes('\\t') ? '\\t' : ',';
  const rows = lines.map(l => l.split(sep).map(c => c.trim().replace(/\\|/g, '\\\\|')));
  const colCount = Math.max(...rows.map(r => r.length));
  const pad = r => Array.from({ length: colCount }, (_, i) => r[i] || '');
  const header = '| ' + pad(rows[0]).join(' | ') + ' |';
  const divider = '| ' + Array.from({ length: colCount }, () => '---').join(' | ') + ' |';
  const body = rows.slice(1).map(r => '| ' + pad(r).join(' | ') + ' |');
  state.text = [header, divider, ...body].join('\\n');
}`
  },
  {
    id: 'ext.excel-two-col-case',
    name: 'Excel 双列转 SQL CASE WHEN',
    shortName: 'CASE SQL',
    version: '1.0.0',
    author: 'MarkVault 官方扩展',
    description: '从 Excel 复制两列（编码 + 目标值），一键生成 SQL CASE WHEN 批量映射语句',
    icon: 'database',
    category: 'data',
    kind: 'transform',
    compatibility: 'markvault',
    outputLanguage: 'sql',
    sampleInput: '83\t借用入库\n84\t归还入库\n85\t其他入库',
    steps: [
      { op: 'trimLines' },
      { op: 'filterEmptyLines' },
      { op: 'sqlEscapeQuotes', style: 'double' },
      {
        op: 'regexReplace',
        pattern: '^([^\\t]+)\\t+(.+)$',
        flags: 'gm',
        replacement: "  WHEN '$1' THEN '$2'"
      },
      { op: 'wrapAll', prefix: 'CASE bill_type\n', suffix: '\n  ELSE bill_type\nEND' }
    ]
  },
  {
    id: 'ext.uuid-batch',
    name: 'UUID / 随机 ID 批量生成',
    shortName: 'UUID生成',
    version: '1.0.0',
    author: 'MarkVault 官方扩展',
    description: '输入数量（默认 10），一键批量生成标准 UUID v4 及 32 位无短横线 ID',
    icon: 'hash',
    category: 'developer',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'text',
    sampleInput: '10',
    scriptCode: `function main(state) {
  const n = Math.max(1, Math.min(200, parseInt(state.text.trim(), 10) || 10));
  const gen = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.floor(Math.random() * 16);
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
  const list = Array.from({ length: n }, gen);
  state.text = list.join('\\n') + '\\n\\n# 无短横线 (32位)\\n' + list.map(u => u.replace(/-/g, '')).join('\\n');
}`
  },
  {
    id: 'ext.log-extract-ids',
    name: '日志提取单号 / 编号去重',
    shortName: '提取单号',
    version: '1.0.0',
    author: 'MarkVault 官方扩展',
    description: '从杂乱的报错日志或聊天记录中自动提取字母+数字单据编号（如 SO2026001）并去重',
    icon: 'sparkles',
    category: 'data',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'text',
    sampleInput: '[ERROR] 推送失败 billNo=SO20261207001, 重试单号 PO20261207009 与 SO20261207001 异常',
    scriptCode: `function main(state) {
  const matches = state.text.match(/\\b[A-Za-z]{1,6}[-_]?\\d{4,}\\b/g) || [];
  const unique = Array.from(new Set(matches));
  if (unique.length === 0) {
    state.postInfo('未提取到符合「字母+数字」规则的单号');
    state.text = '';
    return;
  }
  state.text = unique.join('\\n');
}`
  },
  {
    id: 'ext.line-dedupe-sort',
    name: '单号清单去重排序',
    shortName: '去重排序',
    version: '1.0.0',
    author: 'MarkVault 官方扩展',
    description: '对粘贴的多行单号/ID 快速去除首尾空格、空行与重复项，并按字典顺序排列',
    icon: 'wand',
    category: 'text',
    kind: 'transform',
    compatibility: 'markvault',
    outputLanguage: 'text',
    sampleInput: 'SO2026003\nSO2026001\n  SO2026002  \nSO2026001\n\nSO2026004',
    steps: [
      { op: 'trimLines' },
      { op: 'filterEmptyLines' },
      { op: 'dedupeLines' },
      { op: 'sortLines', direction: 'asc' }
    ]
  },
  {
    id: 'ext.snake-to-camel',
    name: '数据库字段转驼峰命名',
    shortName: '转驼峰',
    version: '1.0.0',
    author: 'MarkVault 官方扩展',
    description: '将批量下划线字段（如 order_bill_no）一键转为 Java / TypeScript 小驼峰命名',
    icon: 'code',
    category: 'developer',
    kind: 'transform',
    compatibility: 'markvault',
    outputLanguage: 'text',
    sampleInput: 'bill_no\nbill_date\nabutment_code\npush_status\ncreate_time',
    steps: [
      { op: 'trimLines' },
      { op: 'filterEmptyLines' },
      { op: 'changeCase', mode: 'camel' }
    ]
  },
  {
    id: 'ext.camel-to-snake',
    name: '驼峰字段转下划线命名',
    shortName: '转下划线',
    version: '1.0.0',
    author: 'MarkVault 官方扩展',
    description: '将 Java / JS 驼峰属性批量转换为 SQL 表字段下划线命名',
    icon: 'terminal',
    category: 'developer',
    kind: 'transform',
    compatibility: 'markvault',
    outputLanguage: 'sql',
    sampleInput: 'billNo\nbillDate\nabutmentCode\npushStatus',
    steps: [
      { op: 'trimLines' },
      { op: 'filterEmptyLines' },
      { op: 'changeCase', mode: 'snake' }
    ]
  },
  {
    id: 'ext.base64-encode',
    name: 'Base64 编码器',
    shortName: 'Base64编码',
    version: '1.0.0',
    author: 'MarkVault 官方扩展',
    description: '支持 UTF-8 中文的 Base64 实时编码（适合 Token / Header / 配置快速编码）',
    icon: 'hash',
    category: 'developer',
    kind: 'transform',
    compatibility: 'markvault',
    outputLanguage: 'text',
    sampleInput: 'MarkVault:中文测试123',
    steps: [{ op: 'base64Encode' }]
  },
  {
    id: 'ext.base64-decode',
    name: 'Base64 解码器',
    shortName: 'Base64解码',
    version: '1.0.0',
    author: 'MarkVault 官方扩展',
    description: '将 Base64 密文实时还原为 UTF-8 明文',
    icon: 'hash',
    category: 'developer',
    kind: 'transform',
    compatibility: 'markvault',
    outputLanguage: 'text',
    sampleInput: 'TWFya1ZhdWx0OuS4reaWh+a1i+ivlTEyMw==',
    steps: [{ op: 'base64Decode' }]
  },
  {
    id: 'ext.url-decode',
    name: 'URL 解码器',
    shortName: 'URL解码',
    version: '1.0.0',
    author: 'MarkVault 官方扩展',
    description: '将 %E4%B8%AD%E6%96%87 等 URL 编码参数快速还原为可读中文',
    icon: 'sparkles',
    category: 'developer',
    kind: 'transform',
    compatibility: 'markvault',
    outputLanguage: 'text',
    sampleInput: 'https://api.example.com/search?q=%E9%87%87%E8%B4%AD%E5%8D%95&page=1',
    steps: [{ op: 'urlDecode' }]
  },
  {
    id: 'ext.lines-to-todo',
    name: '批量转为待办清单',
    shortName: '转待办',
    version: '1.0.0',
    author: 'MarkVault 官方扩展',
    description: '将多行要点或 Excel 清单一键转为 Markdown 可勾选待办项（- [ ]）',
    icon: 'file-text',
    category: 'format',
    kind: 'transform',
    compatibility: 'markvault',
    outputLanguage: 'markdown',
    sampleInput: '校验 17 张表建表语句\n核对 XXL-Job 注册状态\n确认 Nacos 正式配置',
    steps: [
      { op: 'trimLines' },
      { op: 'filterEmptyLines' },
      { op: 'dedupeLines' },
      { op: 'wrapEachLine', prefix: '- [ ] ' }
    ]
  },
  {
    id: 'web.crontab-guru',
    name: 'Crontab 表达式解析 (在线)',
    shortName: 'Cron解析',
    version: '1.0.0',
    author: '在线 Web 插件',
    description: '内嵌 crontab.guru 在线定时任务表达式解析器（排查 XXL-Job / Linux Cron 表达式必备）',
    icon: 'clock',
    category: 'developer',
    kind: 'web-tool',
    compatibility: 'web-app',
    webUrl: 'https://crontab.guru/'
  },
  {
    id: 'web.excalidraw',
    name: 'Excalidraw 手绘架构图 (在线)',
    shortName: '白板绘图',
    version: '1.0.0',
    author: '在线 Web 插件',
    description: '内嵌 Excalidraw 在线手绘架构图与流程图工具，画完可直接复制粘贴进笔记',
    icon: 'sparkles',
    category: 'format',
    kind: 'web-tool',
    compatibility: 'web-app',
    webUrl: 'https://excalidraw.com/'
  },
  {
    id: 'web.it-tools',
    name: 'IT-Tools 在线开发百宝箱',
    shortName: 'IT-Tools',
    version: '1.0.0',
    author: '在线 Web 插件',
    description: '内嵌开源 IT-Tools（涵盖 JWT 解析、加密解密、Cron、YAML/XML/TOML 转换等 80+ 小工具）',
    icon: 'terminal',
    category: 'developer',
    kind: 'web-tool',
    compatibility: 'web-app',
    webUrl: 'https://it-tools.tech/'
  }
]
