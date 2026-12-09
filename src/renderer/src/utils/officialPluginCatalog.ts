import type { PluginManifest } from '@shared/types'
import { normalizeOfficialPluginCopy } from '@shared/officialPluginCopy'
import { WORKBENCH_PLUGIN_MANIFESTS } from '@shared/workbenchPlugins'

const CORE_PREINSTALLED_IDS = new Set([
  'builtin.json-workbench',
  'builtin.clipboard-history',
  'builtin.sql-escape',
  'builtin.screenshot-pin',
  'builtin.dev-toolbox'
])

export const OPTIONAL_WORKBENCH_CATALOG: readonly PluginManifest[] = WORKBENCH_PLUGIN_MANIFESTS.filter(
  (item) => !CORE_PREINSTALLED_IDS.has(item.id)
)

const WEB_TOOL_DEFAULTS = {
  version: '1.0.0',
  author: '在线 Web 插件',
  kind: 'web-tool',
  compatibility: 'web-app'
} as const

/**
 * Curated official community plugin catalog available for 1-click installation inside Plugin Center.
 * Split into its own module so TransformPluginRunnerModal and main App chunks never pay for catalog bytes.
 */
const RAW_OFFICIAL_PLUGIN_CATALOG: readonly PluginManifest[] = [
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
    id: 'ext.jwt-decoder',
    name: 'JWT 令牌离线解码器',
    shortName: 'JWT解码',
    version: '1.0.0',
    author: 'MarkVault 官方扩展',
    description: '纯本地离线解码 JWT Header / Payload，自动换算 iat / nbf / exp 过期时间与剩余有效期（绝不联网）',
    icon: 'hash',
    category: 'developer',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'json',
    sampleInput: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyXzEwMjQiLCJuYW1lIjoiTWFya1ZhdWx0IOeUqOaItyIsInJvbGUiOiJhZG1pbiIsImlhdCI6MTczNTY4OTYwMCwiZXhwIjoxODkzNDU2MDAwfQ.signature_demo',
    scriptCode: `function main(state) {
  const raw = state.text.trim().replace(/^Bearer\\s+/i, '');
  const parts = raw.split('.');
  if (parts.length < 2) {
    state.postError('请输入标准 JWT（格式：header.payload.signature）');
    return;
  }
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function b64UrlDecode(str) {
    let s = str.replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    const bytes = [];
    for (let i = 0; i < s.length; i += 4) {
      const a = alphabet.indexOf(s[i]);
      const b = alphabet.indexOf(s[i + 1]);
      const c = s[i + 2] === '=' ? -1 : alphabet.indexOf(s[i + 2]);
      const d = s[i + 3] === '=' ? -1 : alphabet.indexOf(s[i + 3]);
      if (a < 0 || b < 0) throw new Error('无效 Base64URL 字符');
      bytes.push((a << 2) | (b >> 4));
      if (c >= 0) bytes.push(((b & 15) << 4) | (c >> 2));
      if (d >= 0) bytes.push(((c & 3) << 6) | d);
    }
    let esc = '';
    for (let i = 0; i < bytes.length; i++) {
      esc += '%' + bytes[i].toString(16).padStart(2, '0');
    }
    return decodeURIComponent(esc);
  }
  const header = JSON.parse(b64UrlDecode(parts[0]));
  const payload = JSON.parse(b64UrlDecode(parts[1]));
  const pad2 = n => String(n).padStart(2, '0');
  const fmtTime = sec => {
    const d = new Date(sec * 1000);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' +
      pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  };
  const timeInfo = {};
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.iat === 'number') timeInfo.issuedAt = fmtTime(payload.iat);
  if (typeof payload.nbf === 'number') timeInfo.notBefore = fmtTime(payload.nbf);
  if (typeof payload.exp === 'number') {
    const diff = payload.exp - nowSec;
    const absH = Math.floor(Math.abs(diff) / 3600);
    const absM = Math.floor((Math.abs(diff) % 3600) / 60);
    timeInfo.expiresAt = fmtTime(payload.exp);
    timeInfo.status = diff >= 0
      ? '有效（剩余 ' + absH + ' 小时 ' + absM + ' 分钟）'
      : '已过期（超时 ' + absH + ' 小时 ' + absM + ' 分钟）';
  }
  state.text = JSON.stringify({ header, payload, timeSummary: timeInfo, hasSignature: Boolean(parts[2]) }, null, 2);
}`
  },
  {
    id: 'ext.cron-offline',
    name: 'Cron 表达式离线解析（含下次运行）',
    shortName: 'Cron离线',
    version: '1.0.0',
    author: 'MarkVault 官方扩展',
    description: '支持 5 位 Linux / 6 位 Spring & XXL-Job Cron，离线输出中文含义并推算未来 5 次精确触发时间',
    icon: 'clock',
    category: 'developer',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'text',
    sampleInput: '0 */15 9-18 * * 1-5',
    scriptCode: `function main(state) {
  const raw = state.text.trim().replace(/\\s+/g, ' ');
  const parts = raw.split(' ').filter(Boolean);
  if (parts.length !== 5 && parts.length !== 6) {
    state.postError('请输入 5 位 (分 时 日 月 周) 或 6 位 (秒 分 时 日 月 周) Cron 表达式');
    return;
  }
  const hasSec = parts.length === 6;
  const [secF, minF, hourF, domF, monF, dowF] = hasSec ? parts : ['0', parts[0], parts[1], parts[2], parts[3], parts[4]];
  function parseField(expr, min, max, isDow) {
    const set = new Set();
    const cleaned = expr.replace(/\\?/g, '*');
    for (const seg of cleaned.split(',')) {
      const [rangePart, stepStr] = seg.split('/');
      const step = stepStr ? Math.max(1, parseInt(stepStr, 10) || 1) : 1;
      let start = min, end = max;
      if (rangePart !== '*') {
        if (rangePart.includes('-')) {
          const [a, b] = rangePart.split('-').map(x => parseInt(x, 10));
          start = Number.isFinite(a) ? a : min;
          end = Number.isFinite(b) ? b : max;
        } else {
          const v = parseInt(rangePart, 10);
          if (!Number.isFinite(v)) continue;
          start = v;
          end = stepStr ? max : v;
        }
      }
      for (let v = start; v <= end; v += step) {
        const norm = isDow && v === 7 ? 0 : v;
        if (norm >= min && norm <= max) set.add(norm);
      }
    }
    return set;
  }
  const secs = parseField(secF, 0, 59, false);
  const mins = parseField(minF, 0, 59, false);
  const hours = parseField(hourF, 0, 23, false);
  const doms = parseField(domF, 1, 31, false);
  const mons = parseField(monF, 1, 12, false);
  const dows = parseField(dowF, 0, 6, true);
  if (!secs.size || !mins.size || !hours.size || !doms.size || !mons.size || !dows.size) {
    state.postError('Cron 表达式包含无法解析的字段范围');
    return;
  }
  const pad2 = n => String(n).padStart(2, '0');
  const firstSec = Math.min(...secs);
  const nextRuns = [];
  const cursor = new Date();
  cursor.setMilliseconds(0);
  cursor.setSeconds(cursor.getSeconds() + 1);
  // Step minute-by-minute (or second-by-second if sec varies) with safe iteration cap
  const stepSec = secs.size > 1 ? 1 : 60;
  if (stepSec === 60) {
    if (cursor.getSeconds() > firstSec) cursor.setMinutes(cursor.getMinutes() + 1);
    cursor.setSeconds(firstSec);
  }
  for (let i = 0; i < 60000 && nextRuns.length < 5; i++) {
    const m = cursor.getMonth() + 1;
    const d = cursor.getDate();
    const w = cursor.getDay();
    const h = cursor.getHours();
    const mi = cursor.getMinutes();
    const s = cursor.getSeconds();
    if (mons.has(m) && doms.has(d) && dows.has(w) && hours.has(h) && mins.has(mi) && secs.has(s)) {
      nextRuns.push(
        cursor.getFullYear() + '-' + pad2(m) + '-' + pad2(d) + ' ' +
        pad2(h) + ':' + pad2(mi) + ':' + pad2(s) + ' (周' + '日一二三四五六'[w] + ')'
      );
    }
    cursor.setSeconds(cursor.getSeconds() + stepSec);
  }
  const desc = [
    '表达式：' + raw + (hasSec ? '（6 位含秒）' : '（5 位标准）'),
    '字段拆解：秒=' + secF + ' | 分=' + minF + ' | 时=' + hourF + ' | 日=' + domF + ' | 月=' + monF + ' | 周=' + dowF,
    '',
    '未来 5 次执行时间：',
    ...(nextRuns.length ? nextRuns.map((t, idx) => '  ' + (idx + 1) + '. ' + t) : ['  （未在近 40 天内匹配到触发点）'])
  ];
  state.text = desc.join('\\n');
}`
  },
  {
    id: 'ext.sql-formatter',
    name: 'SQL 格式化美化与单行压缩',
    shortName: 'SQL美化',
    version: '1.0.0',
    author: 'MarkVault 官方扩展',
    description: '将挤成一行的复杂 SQL（SELECT / JOIN / WHERE / GROUP BY / ORDER BY）一键美化排版，并附单行压缩版',
    icon: 'database',
    category: 'data',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'sql',
    sampleInput: "select o.bill_no, o.warehouse_code, sum(i.qty) as total_qty from ord_bill o left join ord_bill_item i on o.id = i.bill_id where o.status in ('1','2') and o.deleted = 0 group by o.bill_no, o.warehouse_code order by total_qty desc limit 50;",
    scriptCode: `function main(state) {
  const raw = state.text.trim();
  if (!raw) return;
  // Preserve single-quoted string literals while normalizing whitespace & major SQL clauses
  const literals = [];
  const masked = raw.replace(/'(?:''|[^'])*'/g, m => {
    literals.push(m);
    return '__SQL_STR_' + (literals.length - 1) + '__';
  });
  let s = masked.replace(/\\s+/g, ' ').trim();
  const upperKw = /\\b(select|distinct|from|where|and|or|left outer join|right outer join|inner join|left join|right join|full join|cross join|join|on|group by|having|order by|limit|offset|union all|union|insert into|values|update|set|delete from|case|when|then|else|end|as|in|not in|is null|is not null|between|like|desc|asc)\\b/gi;
  s = s.replace(upperKw, m => m.toUpperCase());
  const majorBreak = /\\s+(FROM|WHERE|LEFT OUTER JOIN|RIGHT OUTER JOIN|INNER JOIN|LEFT JOIN|RIGHT JOIN|FULL JOIN|CROSS JOIN|JOIN|GROUP BY|HAVING|ORDER BY|LIMIT|OFFSET|UNION ALL|UNION|SET|VALUES)\\b/g;
  s = s.replace(majorBreak, '\\n$1');
  s = s.replace(/\\s+(AND|OR)\\b/g, '\\n  $1');
  s = s.replace(/^SELECT\\s+/i, 'SELECT\\n  ');
  // Indent comma-separated SELECT columns before first FROM
  const fromIdx = s.indexOf('\\nFROM');
  if (fromIdx > 0) {
    const head = s.slice(0, fromIdx).replace(/,\\s*/g, ',\\n  ');
    s = head + s.slice(fromIdx);
  }
  const restore = str => str.replace(/__SQL_STR_(\\d+)__/g, (_, i) => literals[Number(i)]);
  const pretty = restore(s);
  const compact = restore(masked.replace(/\\s+/g, ' ').trim());
  state.text = pretty + '\\n\\n-- 单行压缩版\\n' + compact;
}`
  },
  {
    id: 'ext.list-set-compare',
    name: '双清单对账（交集 / 差集 / 并集）',
    shortName: '清单对账',
    version: '1.0.0',
    author: 'MarkVault 官方扩展',
    description: '将两份单号/ID 清单用 --- 分隔粘贴，一键算出共同项 (A∩B)、仅左表有 (A-B)、仅右表有 (B-A) 与去重并集',
    icon: 'table',
    category: 'data',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'text',
    sampleInput: 'SO2026001\nSO2026002\nSO2026003\nSO2026004\n---\nSO2026002\nSO2026004\nSO2026005',
    scriptCode: `function main(state) {
  const text = state.text.replace(/\\r\\n/g, '\\n');
  let parts = text.split(/^\\s*---+\\s*$/m);
  if (parts.length < 2) parts = text.split(/\\n\\s*\\n/);
  if (parts.length < 2) {
    state.postError('请用 --- 或空行将清单 A 与清单 B 分隔开');
    return;
  }
  const toSet = s => new Set(s.split('\\n').map(l => l.trim()).filter(Boolean));
  const a = toSet(parts[0]);
  const b = toSet(parts.slice(1).join('\\n'));
  const both = [];
  const onlyA = [];
  const onlyB = [];
  for (const x of a) {
    if (b.has(x)) both.push(x);
    else onlyA.push(x);
  }
  for (const x of b) {
    if (!a.has(x)) onlyB.push(x);
  }
  const union = Array.from(new Set([...a, ...b]));
  state.postInfo('A=' + a.size + ' · B=' + b.size + ' · 共有=' + both.length + ' · 仅A=' + onlyA.length + ' · 仅B=' + onlyB.length);
  state.text = [
    '=== 统计摘要 ===',
    '清单 A 去重：' + a.size + ' 项 | 清单 B 去重：' + b.size + ' 项 | 并集总计：' + union.length + ' 项',
    '共同存在 (A ∩ B)：' + both.length + ' 项 | 仅在 A (A - B)：' + onlyA.length + ' 项 | 仅在 B (B - A)：' + onlyB.length + ' 项',
    '',
    '=== 仅在 A 存在 (' + onlyA.length + ') ===',
    onlyA.length ? onlyA.join('\\n') : '（无）',
    '',
    '=== 仅在 B 存在 (' + onlyB.length + ') ===',
    onlyB.length ? onlyB.join('\\n') : '（无）',
    '',
    '=== 共同存在 A ∩ B (' + both.length + ') ===',
    both.length ? both.join('\\n') : '（无）'
  ].join('\\n');
}`
  },
  {
    id: 'ext.curl-parser',
    name: 'cURL 命令解析与转 Fetch',
    shortName: 'cURL解析',
    version: '1.0.0',
    author: 'MarkVault 官方扩展',
    description: '粘贴浏览器/Apifox 复制的 cURL 命令，自动提取 URL、Query 参数、Headers、格式化 Body 并生成 fetch 代码',
    icon: 'terminal',
    category: 'developer',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'javascript',
    sampleInput: "curl -X POST 'https://api.example.com/v1/orders?page=1&size=20' -H 'Content-Type: application/json' -H 'Authorization: Bearer demo_token' --data-raw '{\"billNo\":\"SO2026001\",\"qty\":5}'",
    scriptCode: `function main(state) {
  const flat = state.text.replace(/\\\\\\r?\\n/g, ' ').trim();
  if (!flat) return;
  const tokens = [];
  const re = /'([^']*)'|"((?:\\\\.|[^"])*)"|(\\S+)/g;
  let m;
  while ((m = re.exec(flat)) !== null) {
    tokens.push(m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2].replace(/\\\\(["\\\\])/g, '$1') : m[3]);
  }
  let method = '';
  let url = '';
  const headers = {};
  const dataParts = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === 'curl') continue;
    if ((t === '-X' || t === '--request') && tokens[i + 1]) {
      method = tokens[++i].toUpperCase();
    } else if ((t === '-H' || t === '--header') && tokens[i + 1]) {
      const h = tokens[++i];
      const idx = h.indexOf(':');
      if (idx > 0) headers[h.slice(0, idx).trim()] = h.slice(idx + 1).trim();
    } else if ((t === '-d' || t === '--data' || t === '--data-raw' || t === '--data-binary') && tokens[i + 1]) {
      dataParts.push(tokens[++i]);
    } else if (/^https?:\\/\\//i.test(t) && !url) {
      url = t;
    }
  }
  if (!url) {
    state.postError('未在输入中识别到 http(s):// 请求地址');
    return;
  }
  const bodyRaw = dataParts.join('&');
  if (!method) method = bodyRaw ? 'POST' : 'GET';
  let parsedBody = bodyRaw;
  try {
    if (bodyRaw) parsedBody = JSON.parse(bodyRaw);
  } catch {}
  const qIdx = url.indexOf('?');
  const baseUrl = qIdx >= 0 ? url.slice(0, qIdx) : url;
  const query = {};
  if (qIdx >= 0) {
    for (const pair of url.slice(qIdx + 1).split('&')) {
      if (!pair) continue;
      const eq = pair.indexOf('=');
      const k = decodeURIComponent(eq >= 0 ? pair.slice(0, eq) : pair);
      const v = decodeURIComponent(eq >= 0 ? pair.slice(eq + 1) : '');
      query[k] = v;
    }
  }
  const fetchOpts = { method, headers };
  if (bodyRaw) fetchOpts.body = typeof parsedBody === 'string' ? parsedBody : JSON.stringify(parsedBody);
  state.text = [
    '// ========== 请求结构解析 ==========',
    JSON.stringify({ method, baseUrl, query, headers, body: parsedBody || null }, null, 2),
    '',
    '// ========== JavaScript fetch ==========',
    'const res = await fetch(' + JSON.stringify(url) + ', ' + JSON.stringify(fetchOpts, null, 2) + ');',
    'const data = await res.json();'
  ].join('\\n');
}`
  },
  {
    id: 'ext.color-converter',
    name: '颜色转换与对比度检查（HEX/RGB/HSL）',
    shortName: '颜色转换',
    version: '1.0.0',
    author: 'MarkVault 官方扩展',
    description: '支持 HEX / RGB / HSL 互转，自动计算 WCAG 黑白文字对比度 (AA/AAA) 并生成明暗色阶',
    icon: 'sparkles',
    category: 'format',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'css',
    sampleInput: '#3B82F6',
    scriptCode: `function main(state) {
  const s = state.text.trim();
  let r = 0, g = 0, b = 0, ok = false;
  const hexM = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (hexM) {
    let h = hexM[1];
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    r = parseInt(h.slice(0, 2), 16);
    g = parseInt(h.slice(2, 4), 16);
    b = parseInt(h.slice(4, 6), 16);
    ok = true;
  }
  const rgbM = /^rgba?\\(\\s*(\\d{1,3})\\s*,\\s*(\\d{1,3})\\s*,\\s*(\\d{1,3})/i.exec(s);
  if (!ok && rgbM) {
    r = Math.min(255, +rgbM[1]); g = Math.min(255, +rgbM[2]); b = Math.min(255, +rgbM[3]);
    ok = true;
  }
  const hslM = /^hsla?\\(\\s*([\\d.]+)\\s*,\\s*([\\d.]+)%\\s*,\\s*([\\d.]+)%/i.exec(s);
  if (!ok && hslM) {
    const H = ((+hslM[1] % 360) + 360) % 360, S = +hslM[2] / 100, L = +hslM[3] / 100;
    const c = (1 - Math.abs(2 * L - 1)) * S;
    const x = c * (1 - Math.abs(((H / 60) % 2) - 1));
    const m = L - c / 2;
    let r1 = 0, g1 = 0, b1 = 0;
    if (H < 60) { r1 = c; g1 = x; } else if (H < 120) { r1 = x; g1 = c; }
    else if (H < 180) { g1 = c; b1 = x; } else if (H < 240) { g1 = x; b1 = c; }
    else if (H < 300) { r1 = x; b1 = c; } else { r1 = c; b1 = x; }
    r = Math.round((r1 + m) * 255); g = Math.round((g1 + m) * 255); b = Math.round((b1 + m) * 255);
    ok = true;
  }
  if (!ok) {
    state.postError('请输入 HEX (#3B82F6)、rgb(59, 130, 246) 或 hsl(217, 91%, 60%)');
    return;
  }
  const toHex = (rr, gg, bb) => '#' + [rr, gg, bb].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase();
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn), d = max - min;
  const l = (max + min) / 2;
  const sat = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let hue = 0;
  if (d !== 0) {
    if (max === rn) hue = 60 * (((gn - bn) / d) % 6);
    else if (max === gn) hue = 60 * ((bn - rn) / d + 2);
    else hue = 60 * ((rn - gn) / d + 4);
    if (hue < 0) hue += 360;
  }
  const lin = v => v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  const lum = 0.2126 * lin(rn) + 0.7152 * lin(gn) + 0.0722 * lin(bn);
  const cWhite = ((1.05) / (lum + 0.05)).toFixed(2);
  const cBlack = ((lum + 0.05) / 0.05).toFixed(2);
  const mix = (tr, tg, tb, ratio) => toHex(r + (tr - r) * ratio, g + (tg - g) * ratio, b + (tb - b) * ratio);
  state.text = [
    'HEX:  ' + toHex(r, g, b),
    'RGB:  rgb(' + r + ', ' + g + ', ' + b + ')',
    'RGBA: rgba(' + r + ', ' + g + ', ' + b + ', 0.14)',
    'HSL:  hsl(' + Math.round(hue) + ', ' + Math.round(sat * 100) + '%, ' + Math.round(l * 100) + '%)',
    '',
    '/* WCAG 对比度建议 */',
    '搭配白色文字：' + cWhite + ':1' + (Number(cWhite) >= 4.5 ? ' (AA 通过)' : ' (偏浅)'),
    '搭配黑色文字：' + cBlack + ':1' + (Number(cBlack) >= 4.5 ? ' (AA 通过)' : ' (偏深)'),
    '',
    '/* 衍生明暗色阶 */',
    '--color-100: ' + mix(255, 255, 255, 0.82) + ';',
    '--color-300: ' + mix(255, 255, 255, 0.45) + ';',
    '--color-500: ' + toHex(r, g, b) + ';',
    '--color-700: ' + mix(0, 0, 0, 0.28) + ';',
    '--color-900: ' + mix(0, 0, 0, 0.56) + ';'
  ].join('\\n');
}`
  },
  {
    id: 'ext.xml-formatter',
    name: 'XML / HTML 格式化与压缩',
    shortName: 'XML美化',
    version: '1.0.0',
    author: 'MarkVault 官方扩展',
    description: '将单行压缩的 XML / SOAP / MyBatis Mapper / HTML 一键缩进美化并附带压缩版本',
    icon: 'code',
    category: 'developer',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'xml',
    sampleInput: '<mapper namespace="OrderMapper"><select id="findByNo" resultType="Order">SELECT * FROM ord_bill WHERE bill_no = #{billNo}</select></mapper>',
    scriptCode: `function main(state) {
  const raw = state.text.trim();
  if (!raw) return;
  const compact = raw.replace(/>\\s+</g, '><').trim();
  const tokens = compact.replace(/(>)(<)(\\/*)/g, '$1\\n$2$3').split('\\n');
  let pad = 0;
  const out = [];
  for (const line of tokens) {
    const t = line.trim();
    if (!t) continue;
    if (/^<\\/\\w/.test(t)) pad = Math.max(0, pad - 1);
    out.push('  '.repeat(pad) + t);
    if (/^<[^!?\\/][^>]*[^\\/]>$/.test(t) && !/<\\/[^>]+>$/.test(t)) {
      pad += 1;
    }
  }
  state.text = out.join('\\n') + '\\n\\n<!-- 单行压缩 -->\\n' + compact;
}`
  },
  {
    id: 'ext.password-gen',
    name: '强密码 / API Secret 批量生成',
    shortName: '强密码',
    version: '1.0.0',
    author: 'MarkVault 官方扩展',
    description: '输入「长度 数量」（如 16 8），一键生成高强度混合密码、无歧义密码与 URL 安全 API Token',
    icon: 'hash',
    category: 'developer',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'text',
    sampleInput: '16 6',
    scriptCode: `function main(state) {
  const nums = state.text.trim().split(/\\s+/).map(x => parseInt(x, 10)).filter(Number.isFinite);
  const len = Math.max(8, Math.min(64, nums[0] || 16));
  const count = Math.max(1, Math.min(30, nums[1] || 6));
  const pick = chars => chars[Math.floor(Math.random() * chars.length)];
  const make = (sets, targetLen) => {
    const all = sets.join('');
    const arr = sets.map(pick);
    while (arr.length < targetLen) arr.push(pick(all));
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
    }
    return arr.join('');
  };
  const strong = Array.from({ length: count }, () =>
    make(['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '!@#$%^&*_-+='], len)
  );
  const alnum = Array.from({ length: count }, () =>
    make(['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789'], len)
  );
  const token = make(['ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'], Math.max(32, len));
  state.text = [
    '# 高强度随机密码（' + len + ' 位，含符号）',
    ...strong,
    '',
    '# 纯字母数字密码（' + len + ' 位，无歧义字符）',
    ...alnum,
    '',
    '# API Secret Token',
    'mv_' + token
  ].join('\\n');
}`
  },
  {
    id: 'ext.env-json-convert',
    name: '.env / Properties ↔ JSON 互转',
    shortName: 'ENV↔JSON',
    version: '1.0.0',
    author: 'MarkVault 官方扩展',
    description: '自动识别粘贴的是 .env / application.properties 还是 JSON，一键双向转换（支持嵌套键展开）',
    icon: 'code',
    category: 'developer',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'json',
    sampleInput: 'APP_NAME=MarkVault\nSERVER_PORT=8080\ndb.pool.max=32\ndb.host="127.0.0.1"',
    scriptCode: `function main(state) {
  const raw = state.text.trim();
  if (!raw) return;
  if (raw.startsWith('{')) {
    const obj = JSON.parse(raw);
    const lines = [];
    const walk = (cur, prefix) => {
      for (const [k, v] of Object.entries(cur || {})) {
        const key = prefix ? prefix + '.' + k : k;
        if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, key);
        else {
          const val = v === null || v === undefined ? '' : String(v);
          lines.push(key + '=' + (/\\s|#|=/.test(val) ? JSON.stringify(val) : val));
        }
      }
    };
    walk(obj, '');
    state.text = lines.join('\\n');
    return;
  }
  const res = {};
  for (const line of raw.replace(/\\r\\n/g, '\\n').split('\\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#') || t.startsWith(';')) continue;
    const eq = t.indexOf('=');
    if (eq <= 0) continue;
    const k = t.slice(0, eq).trim().replace(/^export\\s+/, '');
    let v = t.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    res[k] = v === 'true' ? true : v === 'false' ? false : /^-?(?:0|[1-9]\\d*)(?:\\.\\d+)?$/.test(v) ? Number(v) : v;
  }
  state.text = JSON.stringify(res, null, 2);
}`
  },
  {
    id: 'ext.radix-unit-calc',
    name: '进制转换与存储单位换算',
    shortName: '进制/单位',
    version: '1.0.0',
    author: 'MarkVault 官方扩展',
    description: '支持十进制 / 0x十六进制 / 0b二进制 / 0o八进制互转，以及 B / KB / MB / GB / TB 存储单位精确换算',
    icon: 'terminal',
    category: 'developer',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'text',
    sampleInput: '255\n0x1A4\n512MB\n2.5GB',
    scriptCode: `function main(state) {
  const lines = state.text.replace(/\\r\\n/g, '\\n').split('\\n').map(l => l.trim()).filter(Boolean);
  const units = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 };
  const out = [];
  for (const line of lines) {
    const unitM = /^([\\d.]+)\\s*(TB|GB|MB|KB|B)$/i.exec(line);
    if (unitM) {
      const bytes = parseFloat(unitM[1]) * units[unitM[2].toUpperCase()];
      out.push(
        line + ' => ' +
        Math.round(bytes).toLocaleString() + ' B | ' +
        (bytes / 1024).toFixed(2) + ' KB | ' +
        (bytes / 1024 ** 2).toFixed(3) + ' MB | ' +
        (bytes / 1024 ** 3).toFixed(4) + ' GB'
      );
      continue;
    }
    let n = NaN;
    if (/^0x[0-9a-f]+$/i.test(line)) n = parseInt(line.slice(2), 16);
    else if (/^0b[01]+$/i.test(line)) n = parseInt(line.slice(2), 2);
    else if (/^0o[0-7]+$/i.test(line)) n = parseInt(line.slice(2), 8);
    else if (/^-?\\d+$/.test(line)) n = parseInt(line, 10);
    if (Number.isFinite(n)) {
      const u = n >>> 0;
      out.push(
        line + ' => DEC: ' + n + ' | HEX: 0x' + u.toString(16).toUpperCase() +
        ' | OCT: 0o' + u.toString(8) + ' | BIN: 0b' + u.toString(2)
      );
    } else {
      out.push(line + ' => （未识别的数值或单位）');
    }
  }
  state.text = out.join('\\n');
}`
  },
  {
    id: 'ext.md-table-to-tsv',
    name: 'Markdown 表格转 Excel / CSV',
    shortName: 'MD表→Excel',
    version: '1.0.0',
    author: 'MarkVault 官方扩展',
    description: '将笔记中的 Markdown 表格一键转换为可直接粘贴进 Excel 的 TSV 制表符格式与标准 CSV',
    icon: 'table',
    category: 'format',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'text',
    sampleInput: '| 单号 | 状态 | 数量 |\n| --- | --- | --- |\n| SO001 | 已完成 | 12 |\n| SO002 | 处理中 | 8 |',
    scriptCode: `function main(state) {
  const lines = state.text.replace(/\\r\\n/g, '\\n').split('\\n').map(l => l.trim()).filter(l => l.includes('|'));
  const rows = [];
  for (const l of lines) {
    const stripped = l.replace(/^\\|/, '').replace(/\\|$/, '');
    const cells = stripped.split('|').map(c => c.trim());
    if (cells.every(c => /^:?-{2,}:?$/.test(c))) continue;
    rows.push(cells);
  }
  if (rows.length === 0) {
    state.postError('未检测到有效 Markdown 表格行');
    return;
  }
  const tsv = rows.map(r => r.join('\\t')).join('\\n');
  const csv = rows.map(r => r.map(c => /[",\\n]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c).join(',')).join('\\n');
  state.text = tsv + '\\n\\n# CSV 格式\\n' + csv;
}`
  },
  {
    id: 'ext.text-stats-clean',
    name: '文本统计与链接/邮箱提取清洗',
    shortName: '文本统计',
    version: '1.0.0',
    author: 'MarkVault 官方扩展',
    description: '统计中文字数、英文词数、行数与去重率，自动提取文本中的全部 URL、邮箱与 IPv4 地址并给出清洗版正文',
    icon: 'file-text',
    category: 'text',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'text',
    sampleInput: '项目地址：https://gitee.com/demo/repo  \n联系人：dev@example.com，测试机 192.168.1.20 \n\n\nMarkVault 性能测试文本 2026',
    scriptCode: `function main(state) {
  const raw = state.text.replace(/^\\uFEFF/, '').replace(/\\r\\n/g, '\\n');
  const cjk = (raw.match(/[\\u4e00-\\u9fff]/g) || []).length;
  const words = (raw.match(/[A-Za-z0-9_]+/g) || []).length;
  const lines = raw.split('\\n');
  const nonEmpty = lines.filter(l => l.trim());
  const urls = Array.from(new Set(raw.match(/https?:\\/\\/[^\\s"'<>]+/gi) || []));
  const emails = Array.from(new Set(raw.match(/[\\w.+-]+@[\\w-]+\\.[\\w.-]+/gi) || []));
  const ips = Array.from(new Set(raw.match(/\\b(?:\\d{1,3}\\.){3}\\d{1,3}\\b/g) || []));
  const cleaned = lines.map(l => l.replace(/[ \\t]+$/g, '')).join('\\n').replace(/\\n{3,}/g, '\\n\\n').trim();
  state.text = [
    '=== 文本统计 ===',
    '总字符：' + raw.length + ' | 中文：' + cjk + ' | 英文/数字词：' + words + ' | 总行：' + lines.length + '（非空 ' + nonEmpty.length + '）',
    '提取 URL (' + urls.length + ')：' + (urls.join(', ') || '无'),
    '提取邮箱 (' + emails.length + ')：' + (emails.join(', ') || '无'),
    '提取 IP (' + ips.length + ')：' + (ips.join(', ') || '无'),
    '',
    '=== 排版清洗结果 ===',
    cleaned
  ].join('\\n');
}`
  },
  {
    ...WEB_TOOL_DEFAULTS,
    id: 'web.crontab-guru',
    name: 'Crontab 表达式解析 (在线)',
    shortName: 'Cron解析',
    description: '内嵌 crontab.guru 在线定时任务表达式解析器（排查 XXL-Job / Linux Cron 表达式必备）',
    icon: 'clock',
    category: 'developer',
    webUrl: 'https://crontab.guru/'
  },
  {
    ...WEB_TOOL_DEFAULTS,
    id: 'web.excalidraw',
    name: 'Excalidraw 手绘架构图 (在线)',
    shortName: '白板绘图',
    description: '内嵌 Excalidraw 在线手绘架构图与流程图工具，画完可直接复制粘贴进笔记',
    icon: 'sparkles',
    category: 'format',
    webUrl: 'https://excalidraw.com/'
  },
  {
    ...WEB_TOOL_DEFAULTS,
    id: 'web.it-tools',
    name: 'IT-Tools 在线开发百宝箱',
    shortName: 'IT-Tools',
    description: '内嵌开源 IT-Tools（涵盖 JWT 解析、加密解密、Cron、YAML/XML/TOML 转换等 80+ 小工具）',
    icon: 'terminal',
    category: 'developer',
    webUrl: 'https://it-tools.tech/'
  },
  {
    ...WEB_TOOL_DEFAULTS,
    id: 'web.youdao-translate',
    name: '有道翻译',
    shortName: '翻译',
    description: '英日韩等多语种文本互译',
    icon: 'file-text',
    category: 'text',
    webUrl: 'https://fanyi.youdao.com/'
  },
  {
    ...WEB_TOOL_DEFAULTS,
    id: 'web.simplepdf',
    name: 'SimplePDF 编辑',
    shortName: 'PDF 编辑',
    description: '填写 PDF 表单、添加签名与调整页面',
    icon: 'file-text',
    category: 'format',
    webUrl: 'https://embed.simplepdf.eu/editor'
  },
  {
    ...WEB_TOOL_DEFAULTS,
    id: 'web.squoosh',
    name: 'Squoosh 图片压缩',
    shortName: '图片压缩',
    description: '压缩图片并转换 WebP / AVIF',
    icon: 'camera',
    category: 'format',
    webUrl: 'https://squoosh.app/'
  },
  {
    ...WEB_TOOL_DEFAULTS,
    id: 'web.photopea',
    name: 'Photopea 图像编辑',
    shortName: '图像编辑',
    description: '编辑 PSD、图层和图片',
    icon: 'camera',
    category: 'format',
    webUrl: 'https://www.photopea.com/'
  },
  {
    ...WEB_TOOL_DEFAULTS,
    id: 'web.world-time-buddy',
    name: '世界时区对照',
    shortName: '时区对照',
    description: '对照多城市时间，安排跨区会议',
    icon: 'clock',
    category: 'data',
    webUrl: 'https://www.worldtimebuddy.com/'
  },
  {
    ...WEB_TOOL_DEFAULTS,
    id: 'web.desmos',
    name: 'Desmos 函数绘图',
    shortName: '函数绘图',
    description: '绘制函数曲线与数据散点',
    icon: 'sparkles',
    category: 'data',
    webUrl: 'https://www.desmos.com/calculator?embed&lang=zh-CN'
  },
  {
    ...WEB_TOOL_DEFAULTS,
    id: 'web.quickref',
    name: 'QuickRef 开发速查',
    shortName: '开发速查',
    description: '查阅 Git、Linux 和语言速查表',
    icon: 'terminal',
    category: 'developer',
    webUrl: 'https://quickref.cn/'
  },
  {
    ...WEB_TOOL_DEFAULTS,
    id: 'web.caniuse',
    name: 'Can I Use 兼容查询',
    shortName: '兼容查询',
    description: '查询 CSS 和 Web API 的兼容性',
    icon: 'code',
    category: 'developer',
    webUrl: 'https://caniuse.com/'
  },
  {
    ...WEB_TOOL_DEFAULTS,
    id: 'web.unicode-lookup',
    name: 'Unicode 字符查询',
    shortName: '字符查询',
    description: '查字符码位、名称与编码',
    icon: 'hash',
    category: 'text',
    webUrl: 'https://www.compart.com/en/unicode/'
  },
  {
    ...WEB_TOOL_DEFAULTS,
    id: 'web.lucide',
    name: 'Lucide 图标库',
    shortName: '图标库',
    description: '搜索图标并复制或下载 SVG',
    icon: 'sparkles',
    category: 'format',
    webUrl: 'https://lucide.dev/icons/'
  }
]

export const OFFICIAL_PLUGIN_CATALOG: readonly PluginManifest[] =
  RAW_OFFICIAL_PLUGIN_CATALOG.map(normalizeOfficialPluginCopy)
