import type { PluginManifest } from '@shared/types'
import { MARKVAULT_AUTHOR } from '@shared/appInfo'
import { normalizeOfficialPluginCopy } from '@shared/officialPluginCopy'
import { OFFICIAL_BATCH1_UPGRADED_MANIFESTS } from '@shared/officialPluginUpgrades'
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

const httpsUrl = (hostAndPath: string): string => `https://${hostAndPath}`

/**
 * Curated official community plugin catalog available for 1-click installation inside Plugin Center.
 * Split into its own module so TransformPluginRunnerModal and main App chunks never pay for catalog bytes.
 */
const RAW_OFFICIAL_PLUGIN_CATALOG: readonly PluginManifest[] = [
  OFFICIAL_BATCH1_UPGRADED_MANIFESTS['ext.excel-to-sql-insert'],
  {
    id: 'ext.json-to-java-ts',
    name: 'JSON 转实体类',
    shortName: 'JSON→类',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: '生成 Java DTO 与 TS 类型',
    icon: 'code',
    category: 'developer',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'java',
    sampleInput: '{\n  "billNo": "SO2026001",\n  "totalQty": 120,\n  "amount": 98.5,\n  "approved": true,\n  "items": [{"skuCode": "SKU-01", "count": 2}]\n}',
    scriptCode: `function main(state) {
  let data;
  try {
    data = JSON.parse(state.text);
  } catch (err) {
    state.postError('JSON 解析失败：' + (err && err.message ? err.message : String(err)));
    return;
  }
  const root = Array.isArray(data) ? (data[0] || {}) : data;
  if (!root || typeof root !== 'object' || Array.isArray(root)) {
    state.postError('请输入 JSON 对象或对象数组');
    return;
  }
  const JAVA_KW = new Set([
    'abstract', 'assert', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class', 'const',
    'continue', 'default', 'do', 'double', 'else', 'enum', 'extends', 'final', 'finally', 'float',
    'for', 'goto', 'if', 'implements', 'import', 'instanceof', 'int', 'interface', 'long', 'native',
    'new', 'null', 'package', 'private', 'protected', 'public', 'return', 'short', 'static',
    'super', 'switch', 'synchronized', 'this', 'throw', 'throws', 'transient', 'true', 'false',
    'try', 'void', 'volatile', 'while'
  ]);
  const toWords = s => String(s).replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[^a-zA-Z0-9]+/).filter(Boolean);
  const toPascal = s => {
    const parts = toWords(s);
    if (parts.length === 0) {
      return 'Item';
    }
    const joined = parts.map(p => p[0].toUpperCase() + p.slice(1)).join('');
    return /^[0-9]/.test(joined) ? 'N' + joined : joined;
  };
  const toJavaField = (s, used) => {
    const pas = toPascal(s);
    let base = pas[0].toLowerCase() + pas.slice(1);
    if (JAVA_KW.has(base)) {
      base = base + 'Val';
    }
    if (!used.has(base)) {
      used.add(base);
      return base;
    }
    let idx = 2;
    while (used.has(base + idx)) {
      idx++;
    }
    const next = base + idx;
    used.add(next);
    return next;
  };
  const usedClasses = new Set(['RootDTO']);
  const claimClass = hint => {
    const base = toPascal(hint) + 'DTO';
    if (!usedClasses.has(base)) {
      usedClasses.add(base);
      return base;
    }
    let idx = 2;
    while (usedClasses.has(base + idx)) {
      idx++;
    }
    const next = base + idx;
    usedClasses.add(next);
    return next;
  };
  const javaClasses = [];
  const tsIfaces = [];

  function buildModel(clsName, obj) {
    const jFields = [];
    const tFields = [];
    const usedFields = new Set();
    for (const [k, v] of Object.entries(obj)) {
      let jt = 'String';
      let tt = 'string';
      if (v === null || v === undefined) {
        jt = 'String';
        tt = 'string | null';
      } else if (typeof v === 'boolean') {
        jt = 'Boolean';
        tt = 'boolean';
      } else if (typeof v === 'number') {
        jt = Number.isInteger(v) ? (Math.abs(v) > 2147483647 ? 'Long' : 'Integer') : 'BigDecimal';
        tt = 'number';
      } else if (Array.isArray(v)) {
        const sample = v.find(x => x !== null && x !== undefined);
        if (sample && typeof sample === 'object' && !Array.isArray(sample)) {
          const childCls = claimClass(k.endsWith('s') && k.length > 2 ? k.slice(0, -1) : k + 'Item');
          buildModel(childCls, sample);
          jt = 'List<' + childCls + '>';
          tt = childCls + '[]';
        } else if (typeof sample === 'number') {
          jt = Number.isInteger(sample) ? 'List<Long>' : 'List<BigDecimal>';
          tt = 'number[]';
        } else if (typeof sample === 'boolean') {
          jt = 'List<Boolean>';
          tt = 'boolean[]';
        } else {
          jt = 'List<String>';
          tt = sample === undefined ? 'unknown[]' : 'string[]';
        }
      } else if (typeof v === 'object') {
        const childCls = claimClass(k);
        buildModel(childCls, v);
        jt = childCls;
        tt = childCls;
      }
      const fieldName = toJavaField(k, usedFields);
      if (fieldName !== k) {
        jFields.push('  @JsonProperty(' + JSON.stringify(k) + ')');
      }
      jFields.push('  private ' + jt + ' ' + fieldName + ';');
      tFields.push('  ' + (/^[A-Za-z_$][\\w$]*$/.test(k) ? k : JSON.stringify(k)) + ': ' + tt + ';');
    }
    javaClasses.push('@Data\\npublic class ' + clsName + ' {\\n' + jFields.join('\\n') + '\\n}');
    tsIfaces.push('export interface ' + clsName + ' {\\n' + tFields.join('\\n') + '\\n}');
  }

  buildModel('RootDTO', root);
  state.text = '// ========== Java DTO ==========\\n' + javaClasses.reverse().join('\\n\\n') + '\\n\\n// ========== TypeScript ==========\\n' + tsIfaces.reverse().join('\\n\\n');
}`
  },
  OFFICIAL_BATCH1_UPGRADED_MANIFESTS['ext.excel-to-md-table'],
  {
    id: 'ext.excel-two-col-case',
    name: 'Excel 双列转 SQL CASE WHEN',
    shortName: 'CASE SQL',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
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
    author: MARKVAULT_AUTHOR,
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
    author: MARKVAULT_AUTHOR,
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
    author: MARKVAULT_AUTHOR,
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
    author: MARKVAULT_AUTHOR,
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
    author: MARKVAULT_AUTHOR,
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
    author: MARKVAULT_AUTHOR,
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
    author: MARKVAULT_AUTHOR,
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
    author: MARKVAULT_AUTHOR,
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
    author: MARKVAULT_AUTHOR,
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
    author: MARKVAULT_AUTHOR,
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
    while (s.length % 4) {
      s += '=';
    }
    const bytes = [];
    for (let i = 0; i < s.length; i += 4) {
      const a = alphabet.indexOf(s[i]);
      const b = alphabet.indexOf(s[i + 1]);
      const c = s[i + 2] === '=' ? -1 : alphabet.indexOf(s[i + 2]);
      const d = s[i + 3] === '=' ? -1 : alphabet.indexOf(s[i + 3]);
      if (a < 0 || b < 0) {
        throw new Error('无效 Base64URL 字符');
      }
      bytes.push((a << 2) | (b >> 4));
      if (c >= 0) {
        bytes.push(((b & 15) << 4) | (c >> 2));
      }
      if (d >= 0) {
        bytes.push(((c & 3) << 6) | d);
      }
    }
    let esc = '';
    for (let i = 0; i < bytes.length; i++) {
      esc += '%' + bytes[i].toString(16).padStart(2, '0');
    }
    return decodeURIComponent(esc);
  }
  let header;
  let payload;
  try {
    header = JSON.parse(b64UrlDecode(parts[0]));
    payload = JSON.parse(b64UrlDecode(parts[1]));
  } catch (err) {
    state.postError('JWT 解码失败：' + (err && err.message ? err.message : String(err)));
    return;
  }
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
    author: MARKVAULT_AUTHOR,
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
    author: MARKVAULT_AUTHOR,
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
    author: MARKVAULT_AUTHOR,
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
    author: MARKVAULT_AUTHOR,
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
    author: MARKVAULT_AUTHOR,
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
    author: MARKVAULT_AUTHOR,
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
  OFFICIAL_BATCH1_UPGRADED_MANIFESTS['ext.password-gen'],
  {
    id: 'ext.env-json-convert',
    name: '.env / Properties ↔ JSON 互转',
    shortName: 'ENV↔JSON',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: '自动识别粘贴的是 .env / application.properties 还是 JSON，一键双向转换（支持嵌套键展开）',
    icon: 'code',
    category: 'developer',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'json',
    sampleInput: 'APP_NAME=MarkVault\nSERVER_PORT=8080\ndb.pool.max=32\ndb.host="127.0.0.1"',
    scriptCode: `function main(state) {
  const raw = state.text.trim();
  if (!raw) {
    return;
  }
  if (raw.startsWith('{')) {
    let obj;
    try {
      obj = JSON.parse(raw);
    } catch (err) {
      state.postError('JSON 解析失败：' + (err && err.message ? err.message : String(err)));
      return;
    }
    const lines = [];
    const walk = (cur, prefix) => {
      for (const [k, v] of Object.entries(cur || {})) {
        const key = prefix ? prefix + '.' + k : k;
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          walk(v, key);
        } else {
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
    if (!t || t.startsWith('#') || t.startsWith(';')) {
      continue;
    }
    const eq = t.indexOf('=');
    if (eq <= 0) {
      continue;
    }
    const k = t.slice(0, eq).trim().replace(/^export\\s+/, '');
    let v = t.slice(eq + 1).trim();
    const wasQuoted = (v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"));
    if (wasQuoted) {
      v = v.slice(1, -1);
    }
    if (wasQuoted) {
      res[k] = v;
    } else if (v === 'true') {
      res[k] = true;
    } else if (v === 'false') {
      res[k] = false;
    } else if (/^-?(?:0|[1-9]\\d*)$/.test(v) && Number.isSafeInteger(Number(v))) {
      res[k] = Number(v);
    } else if (/^-?(?:0|[1-9]\\d*)\\.\\d+$/.test(v) && v.replace(/^-/, '').replace('.', '').length <= 15) {
      res[k] = Number(v);
    } else {
      res[k] = v;
    }
  }
  state.text = JSON.stringify(res, null, 2);
}`
  },
  OFFICIAL_BATCH1_UPGRADED_MANIFESTS['ext.radix-unit-calc'],
  OFFICIAL_BATCH1_UPGRADED_MANIFESTS['ext.md-table-to-tsv'],
  {
    id: 'ext.text-stats-clean',
    name: '文本统计与链接/邮箱提取清洗',
    shortName: '文本统计',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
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
    description: '检索线性图标并复制 SVG',
    icon: 'sparkles',
    category: 'format',
    webUrl: 'https://lucide.dev/icons/'
  },
  {
    id: 'ext.mybatis-sql-stitcher',
    name: 'MyBatis 日志拼参',
    shortName: 'SQL拼参',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: '将 Preparing 与参数拼成 SQL',
    icon: 'database',
    category: 'data',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'sql',
    sampleInput: '==>  Preparing: SELECT id, bill_no, amount FROM ord_bill WHERE tenant_id = ? AND bill_no = ? AND approved = ? AND remark IS ?\n==> Parameters: 1866391029384756224(Long), SO20261209001(String), true(Boolean), null',
    scriptCode: `function main(state) {
  const lines = state.text.replace(/\\r\\n/g, '\\n').split('\\n');
  const pairs = [];
  let currentSql = '';
  for (const line of lines) {
    const prepMatch = /Preparing:\\s*(.+)$/i.exec(line);
    if (prepMatch) {
      if (currentSql) {
        pairs.push({ sql: currentSql.trim(), paramsRaw: '' });
      }
      currentSql = prepMatch[1].trim();
      continue;
    }
    const paramMatch = /Parameters:\\s*(.*)$/i.exec(line);
    if (paramMatch && currentSql) {
      pairs.push({ sql: currentSql, paramsRaw: paramMatch[1].trim() });
      currentSql = '';
    }
  }
  if (currentSql) {
    pairs.push({ sql: currentSql, paramsRaw: '' });
  }
  if (pairs.length === 0) {
    state.postError('未识别到 MyBatis Preparing: 日志行');
    return;
  }
  const parseParams = raw => {
    if (!raw) {
      return [];
    }
    const items = [];
    let cur = '';
    let depth = 0;
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (ch === '(') {
        depth++;
      } else if (ch === ')' && depth > 0) {
        depth--;
      }
      if (ch === ',' && depth === 0) {
        items.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) {
      items.push(cur.trim());
    }
    return items.map(item => {
      if (/^null$/i.test(item)) {
        return 'NULL';
      }
      const m = /^(.*)\\((Integer|Long|Short|Byte|Double|Float|BigDecimal|Number|Boolean|String|Timestamp|Date|Time|LocalDate|LocalDateTime)\\)$/i.exec(item);
      if (!m) {
        if (/^(?:true|false)$/i.test(item)) {
          return item.toUpperCase();
        }
        if (/^-?(?:0|[1-9]\\d*)(?:\\.\\d+)?$/.test(item)) {
          return item;
        }
        return "'" + item.replace(/'/g, "''") + "'";
      }
      const val = m[1];
      const type = m[2].toLowerCase();
      if (type === 'boolean') {
        return val.trim().toLowerCase() === 'true' ? 'TRUE' : 'FALSE';
      }
      if (['integer', 'long', 'short', 'byte', 'double', 'float', 'bigdecimal', 'number'].includes(type)) {
        const numText = val.trim();
        return /^-?\\d+(?:\\.\\d+)?$/.test(numText) ? numText : "'" + numText.replace(/'/g, "''") + "'";
      }
      return "'" + val.replace(/'/g, "''") + "'";
    });
  };
  const stitch = (sql, literals) => {
    let out = '';
    let pIdx = 0;
    let inQuote = false;
    for (let i = 0; i < sql.length; i++) {
      const ch = sql[i];
      if (ch === "'") {
        out += ch;
        if (inQuote && sql[i + 1] === "'") {
          out += "'";
          i++;
        } else {
          inQuote = !inQuote;
        }
      } else if (ch === '?' && !inQuote && pIdx < literals.length) {
        out += literals[pIdx++];
      } else {
        out += ch;
      }
    }
    const trimmed = out.trim();
    return trimmed.endsWith(';') ? trimmed : trimmed + ';';
  };
  state.text = pairs.map(p => stitch(p.sql, parseParams(p.paramsRaw))).join('\\n\\n');
}`
  },
  {
    id: 'ext.ddl-dict-table',
    name: 'DDL 转数据字典',
    shortName: '数据字典',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: '建表 SQL 生成 Markdown 字典',
    icon: 'table',
    category: 'data',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'markdown',
    sampleInput: "CREATE TABLE `ord_bill` (\n  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '主键ID',\n  `bill_no` varchar(64) NOT NULL COMMENT '单据编号',\n  `total_amount` decimal(18,2) NOT NULL DEFAULT '0.00' COMMENT '含税总金额',\n  `remark` varchar(255) DEFAULT NULL COMMENT '备注',\n  PRIMARY KEY (`id`)\n) ENGINE=InnoDB COMMENT='订单主表';",
    scriptCode: `function main(state) {
  const src = state.text.replace(/\\r\\n/g, '\\n');
  const headRe = /CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?([\`"\\[]?[\\w.]+[\`"\\]]?)\\s*\\(/gi;
  const sections = [];
  let headMatch;
  while ((headMatch = headRe.exec(src)) !== null) {
    const tableName = headMatch[1].replace(/^[\`"\\[]|[\`"\\]]$/g, '');
    const openParenIdx = headRe.lastIndex - 1;
    let closeParenIdx = -1;
    let pDepth = 0;
    let qOpen = false;
    for (let i = openParenIdx; i < src.length; i++) {
      const ch = src[i];
      if (ch === "'") {
        if (qOpen && src[i + 1] === "'") {
          i++;
        } else {
          qOpen = !qOpen;
        }
        continue;
      }
      if (!qOpen) {
        if (ch === '(') {
          pDepth++;
        } else if (ch === ')') {
          pDepth--;
          if (pDepth === 0) {
            closeParenIdx = i;
            break;
          }
        }
      }
    }
    if (closeParenIdx < 0) {
      break;
    }
    const body = src.slice(openParenIdx + 1, closeParenIdx);
    const semiIdx = src.indexOf(';', closeParenIdx + 1);
    const nextCreateIdx = src.slice(closeParenIdx + 1).search(/CREATE\\s+TABLE\\b/i);
    let tailEnd = src.length;
    if (semiIdx >= 0) {
      tailEnd = Math.min(tailEnd, semiIdx);
    }
    if (nextCreateIdx >= 0) {
      tailEnd = Math.min(tailEnd, closeParenIdx + 1 + nextCreateIdx);
    }
    const tail = src.slice(closeParenIdx + 1, tailEnd);
    headRe.lastIndex = semiIdx >= 0 && semiIdx <= tailEnd ? semiIdx + 1 : tailEnd;

    const tblCommentMatch = /COMMENT\\s*=\\s*'((?:''|[^'])*)'/i.exec(tail);
    const tblComment = tblCommentMatch ? tblCommentMatch[1].replace(/''/g, "'") : '';
    const items = [];
    let cur = '';
    let depth = 0;
    let inStr = false;
    for (let i = 0; i < body.length; i++) {
      const ch = body[i];
      if (ch === "'") {
        cur += ch;
        if (inStr && body[i + 1] === "'") {
          cur += "'";
          i++;
        } else {
          inStr = !inStr;
        }
        continue;
      }
      if (!inStr) {
        if (ch === '(') {
          depth++;
        } else if (ch === ')' && depth > 0) {
          depth--;
        } else if (ch === ',' && depth === 0) {
          if (cur.trim()) {
            items.push(cur.trim());
          }
          cur = '';
          continue;
        }
      }
      cur += ch;
    }
    if (cur.trim()) {
      items.push(cur.trim());
    }
    const pkCols = new Set();
    for (const item of items) {
      const pkM = /^PRIMARY\\s+KEY\\s*\\(([^)]+)\\)/i.exec(item);
      if (pkM) {
        for (const c of pkM[1].split(',')) {
          pkCols.add(c.trim().replace(/^[\`"\\[]|[\`"\\]]$/g, ''));
        }
      }
    }
    const rows = [];
    for (const item of items) {
      if (/^(?:PRIMARY\\s+KEY|UNIQUE\\s+(?:KEY|INDEX)|KEY|INDEX|CONSTRAINT|FOREIGN\\s+KEY|CHECK)\\b/i.test(item)) {
        continue;
      }
      const colM = /^([\`"\\[]?[A-Za-z_][\\w$]*[\`"\\]]?)\\s+([A-Za-z]+(?:\\s*\\([^)]+\\))?(?:\\s+unsigned)?)/i.exec(item);
      if (!colM) {
        continue;
      }
      const colName = colM[1].replace(/^[\`"\\[]|[\`"\\]]$/g, '');
      const colType = colM[2].replace(/\\s+/g, '');
      const rest = item.slice(colM[0].length);
      const isPk = pkCols.has(colName) || /\\bPRIMARY\\s+KEY\\b/i.test(rest);
      const notNull = isPk || /\\bNOT\\s+NULL\\b/i.test(rest);
      const defM = /\\bDEFAULT\\s+('(?:''|[^'])*'|\\S+)/i.exec(rest);
      let defVal = defM ? defM[1].replace(/^'|'$/g, '').replace(/''/g, "'") : '-';
      if (defVal.toUpperCase() === 'NULL') {
        defVal = 'NULL';
      }
      const cmtM = /\\bCOMMENT\\s+'((?:''|[^'])*)'/i.exec(rest);
      const comment = cmtM ? cmtM[1].replace(/''/g, "'").replace(/\\|/g, '\\\\|') : '';
      rows.push('| \`' + colName + '\` | \`' + colType + '\` | ' + (notNull ? '是' : '否') + ' | ' + (isPk ? '是' : '-') + ' | ' + defVal.replace(/\\|/g, '\\\\|') + ' | ' + comment + ' |');
    }
    if (rows.length > 0) {
      const title = '### ' + tableName + (tblComment ? '（' + tblComment + '）' : '');
      sections.push([title, '', '| 字段名 | 类型 | 必填 | 主键 | 默认值 | 说明 |', '| --- | --- | :---: | :---: | --- | --- |', ...rows].join('\\n'));
    }
  }
  if (sections.length === 0) {
    state.postError('未识别到有效的 CREATE TABLE 建表语句');
    return;
  }
  state.text = sections.join('\\n\\n');
}`
  },
  OFFICIAL_BATCH1_UPGRADED_MANIFESTS['ext.json-api-doc'],
  {
    id: 'ext.query-json-bridge',
    name: 'URL 参数转 JSON',
    shortName: 'Query↔JSON',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: 'Query 参数与 JSON 双向互转',
    icon: 'code',
    category: 'developer',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'json',
    sampleInput: 'billNo=SO20261209&warehouse=%E5%8D%8E%E5%8D%97%E4%BB%93&page=1&tag=urgent&tag=vip',
    scriptCode: `function main(state) {
  const raw = state.text.trim();
  if (!raw) {
    return;
  }
  if (raw.startsWith('{')) {
    let obj;
    try {
      obj = JSON.parse(raw);
    } catch (err) {
      state.postError('JSON 解析失败：' + (err && err.message ? err.message : String(err)));
      return;
    }
    const source = obj && typeof obj.params === 'object' && obj.params && !Array.isArray(obj.params) && Object.keys(obj).length <= 2 && ('baseUrl' in obj) ? obj.params : obj;
    const baseUrl = obj && typeof obj.baseUrl === 'string' ? obj.baseUrl : '';
    const pairs = [];
    for (const [k, v] of Object.entries(source || {})) {
      if (v === undefined || v === null) {
        continue;
      }
      if (Array.isArray(v)) {
        for (const item of v) {
          pairs.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(item)));
        }
      } else if (typeof v === 'object') {
        pairs.push(encodeURIComponent(k) + '=' + encodeURIComponent(JSON.stringify(v)));
      } else {
        pairs.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(v)));
      }
    }
    const qs = pairs.join('&');
    state.text = baseUrl ? baseUrl + (baseUrl.includes('?') ? '&' : '?') + qs : qs;
    return;
  }
  const safeDecode = s => {
    const plusFixed = s.replace(/\\+/g, ' ');
    try {
      return decodeURIComponent(plusFixed);
    } catch {
      return plusFixed;
    }
  };
  const hashIdx = raw.indexOf('#');
  const withoutHash = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;
  const qIdx = withoutHash.indexOf('?');
  const baseUrl = qIdx >= 0 ? withoutHash.slice(0, qIdx) : '';
  const queryPart = qIdx >= 0 ? withoutHash.slice(qIdx + 1) : withoutHash.replace(/^\\?/, '');
  const params = {};
  for (const seg of queryPart.split('&')) {
    if (!seg.trim()) {
      continue;
    }
    const eq = seg.indexOf('=');
    const key = safeDecode(eq >= 0 ? seg.slice(0, eq) : seg).trim();
    if (!key) {
      continue;
    }
    const valRaw = safeDecode(eq >= 0 ? seg.slice(eq + 1) : '');
    let val = valRaw;
    if (valRaw === 'true') {
      val = true;
    } else if (valRaw === 'false') {
      val = false;
    } else if (/^-?(?:0|[1-9]\\d*)$/.test(valRaw) && Number.isSafeInteger(Number(valRaw))) {
      val = Number(valRaw);
    } else if (/^-?(?:0|[1-9]\\d*)\\.\\d+$/.test(valRaw) && valRaw.replace(/^-/, '').replace('.', '').length <= 15) {
      val = Number(valRaw);
    }
    if (Object.prototype.hasOwnProperty.call(params, key)) {
      if (Array.isArray(params[key])) {
        params[key].push(val);
      } else {
        params[key] = [params[key], val];
      }
    } else {
      params[key] = val;
    }
  }
  state.text = JSON.stringify(baseUrl ? { baseUrl, params } : params, null, 2);
}`
  },
  {
    id: 'ext.props-yaml-bridge',
    name: 'YAML 配置互转',
    shortName: 'Props↔YAML',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: 'Properties 与 YAML 双向转换',
    icon: 'file-text',
    category: 'developer',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'yaml',
    sampleInput: 'spring.application.name=scm-order-service\nserver.port=8080\nspring.datasource.host=127.0.0.1\nspring.datasource.hikari.maximum-pool-size=32',
    scriptCode: `function main(state) {
  const lines = state.text.replace(/\\r\\n/g, '\\n').split('\\n');
  const active = lines.filter(l => l.trim() && !l.trim().startsWith('#') && !l.trim().startsWith('!'));
  if (active.length === 0) {
    return;
  }
  const looksLikeProps = active.every(l => l.includes('=') && !/^\\s*[A-Za-z0-9_.-]+:\\s*$/.test(l));
  if (looksLikeProps) {
    const tree = {};
    for (const line of active) {
      const eq = line.indexOf('=');
      if (eq <= 0) {
        continue;
      }
      const keyPath = line.slice(0, eq).trim().split('.').filter(Boolean);
      const rawVal = line.slice(eq + 1).trim();
      let cur = tree;
      for (let i = 0; i < keyPath.length - 1; i++) {
        const seg = keyPath[i];
        if (typeof cur[seg] !== 'object' || cur[seg] === null) {
          cur[seg] = cur[seg] !== undefined ? { _value: cur[seg] } : {};
        }
        cur = cur[seg];
      }
      const leaf = keyPath[keyPath.length - 1];
      if (typeof cur[leaf] === 'object' && cur[leaf] !== null) {
        cur[leaf]._value = rawVal;
      } else {
        cur[leaf] = rawVal;
      }
    }
    const fmtScalar = v => {
      if (v === '') {
        return '""';
      }
      if (v === 'true' || v === 'false') {
        return v;
      }
      if (/^-?(?:0|[1-9]\\d*)(?:\\.\\d+)?$/.test(v) && v.replace(/^-/, '').replace('.', '').length <= 15) {
        return v;
      }
      if (/[:#\\{\\}\\[\\],&*!|>'"%@\`]|^\\s|\\s$|^0\\d+$/.test(v)) {
        return JSON.stringify(v);
      }
      return v;
    };
    const out = [];
    const emitYaml = (node, depth) => {
      const pad = '  '.repeat(depth);
      for (const [k, v] of Object.entries(node)) {
        if (typeof v === 'object' && v !== null) {
          out.push(pad + k + ':');
          emitYaml(v, depth + 1);
        } else {
          out.push(pad + k + ': ' + fmtScalar(String(v)));
        }
      }
    };
    emitYaml(tree, 0);
    state.text = out.join('\\n');
    return;
  }
  const stack = [];
  const props = [];
  for (const rawLine of lines) {
    if (!rawLine.trim() || rawLine.trim().startsWith('#')) {
      continue;
    }
    const indent = rawLine.match(/^\\s*/)[0].length;
    const content = rawLine.trim();
    const colon = content.indexOf(':');
    if (colon <= 0) {
      continue;
    }
    const key = content.slice(0, colon).trim();
    let val = content.slice(colon + 1).trim();
    while (stack.length > 0 && stack[stack.length - 1].indent >= indent) {
      stack.pop();
    }
    if (!val) {
      stack.push({ indent, key });
    } else {
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      const fullKey = [...stack.map(s => s.key), key].join('.');
      props.push(fullKey + '=' + val);
    }
  }
  if (props.length === 0) {
    state.postError('未能识别有效的 Properties 或 YAML 键值结构');
    return;
  }
  state.text = props.join('\\n');
}`
  },
  {
    id: 'ext.number-batch-stats',
    name: '多行数值统计求和',
    shortName: '数值统计',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: '汇总计数、求和、均值与极值',
    icon: 'hash',
    category: 'data',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'text',
    sampleInput: '华南仓 1,280.50\n华东仓 960.00\n华北仓 1,540.25\n西南仓 820.75\n华中仓 1,100.50',
    scriptCode: `function main(state) {
  const lines = state.text.replace(/\\r\\n/g, '\\n').split('\\n').map(l => l.trim()).filter(Boolean);
  const SCALE = 1000000n;
  const entries = [];
  let maxDecimals = 0;
  for (const line of lines) {
    const matches = line.match(/-?[¥￥]?\\s*(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?/g);
    if (!matches || matches.length === 0) {
      continue;
    }
    const token = matches[matches.length - 1].replace(/[¥￥,\\s]/g, '');
    const m = /^(-?)(\\d+)(?:\\.(\\d+))?$/.exec(token);
    if (!m) {
      continue;
    }
    const sign = m[1] === '-' ? -1n : 1n;
    const intPart = BigInt(m[2]);
    const fracRaw = m[3] || '';
    maxDecimals = Math.max(maxDecimals, Math.min(6, fracRaw.length));
    const fracPadded = (fracRaw + '000000').slice(0, 6);
    const scaled = sign * (intPart * SCALE + BigInt(fracPadded));
    entries.push({ label: line, scaled, num: Number(token) });
  }
  if (entries.length === 0) {
    state.postError('未在输入行中提取到有效数值');
    return;
  }
  const decimals = Math.max(2, maxDecimals);
  const fmtScaled = val => {
    const neg = val < 0n;
    const abs = neg ? -val : val;
    const factor = BigInt(10 ** (6 - decimals));
    const rounded = (abs + factor / 2n) / factor;
    const unitBase = BigInt(10 ** decimals);
    const whole = (rounded / unitBase).toLocaleString('en-US');
    const frac = String(rounded % unitBase).padStart(decimals, '0');
    return (neg ? '-' : '') + whole + (decimals > 0 ? '.' + frac : '');
  };
  let sum = 0n;
  for (const e of entries) {
    sum += e.scaled;
  }
  const sorted = [...entries].sort((a, b) => (a.scaled < b.scaled ? -1 : a.scaled > b.scaled ? 1 : 0));
  const count = BigInt(entries.length);
  const mean = sum >= 0n ? (sum + count / 2n) / count : -((-sum + count / 2n) / count);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1 ? sorted[mid].scaled : (sorted[mid - 1].scaled + sorted[mid].scaled) / 2n;
  const sumNum = Number(sum) / 1e6;
  const detailLines = entries.map((e, idx) => {
    const pct = sumNum !== 0 ? ((e.num / sumNum) * 100).toFixed(2) + '%' : '-';
    return '  ' + (idx + 1) + '. ' + e.label + '  (占比 ' + pct + ')';
  });
  state.text = [
    '样本数量：' + entries.length + ' 项',
    '精确合计：' + fmtScaled(sum),
    '算术均值：' + fmtScaled(mean),
    '中 位 数：' + fmtScaled(median),
    '最 小 值：' + fmtScaled(sorted[0].scaled),
    '最 大 值：' + fmtScaled(sorted[sorted.length - 1].scaled),
    '',
    '明细与占比：',
    ...detailLines
  ].join('\\n');
}`
  },
  OFFICIAL_BATCH1_UPGRADED_MANIFESTS['ext.batch-tpl-generator'],
  {
    id: 'ext.log-timestamp-human',
    name: '日志时间戳转换',
    shortName: '时间戳识别',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: '批量识别秒与毫秒时间戳',
    icon: 'clock',
    category: 'developer',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'text',
    sampleInput: '[trace] requestAt=1735689600000, expireAt=1735776000, orderId=1866391029384756224\n1735693215420 INFO OrderPushJob finished',
    scriptCode: `function main(state) {
  const raw = state.text;
  if (!raw.trim()) {
    return;
  }
  const pad2 = n => String(n).padStart(2, '0');
  const pad3 = n => String(n).padStart(3, '0');
  const fmt = (ms, showMs) => {
    const d = new Date(ms);
    const base = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' +
      pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
    return showMs && ms % 1000 !== 0 ? base + '.' + pad3(ms % 1000) : base;
  };
  let hits = 0;
  const MIN_SEC = 946684800;
  const MAX_SEC = 4102444800;
  const converted = raw.replace(/(?<!\\d)(\\d{13}|\\d{10})(?!\\d)/g, match => {
    const num = Number(match);
    if (match.length === 10 && num >= MIN_SEC && num <= MAX_SEC) {
      hits++;
      return match + ' [' + fmt(num * 1000, false) + ']';
    }
    if (match.length === 13 && num >= MIN_SEC * 1000 && num <= MAX_SEC * 1000) {
      hits++;
      return match + ' [' + fmt(num, true) + ']';
    }
    return match;
  });
  if (hits === 0) {
    state.postInfo('未检测到 2000–2100 年范围内的 10 位秒级或 13 位毫秒时间戳');
  } else {
    state.postInfo('已转换 ' + hits + ' 处时间戳');
  }
  state.text = converted;
}`
  },
  {
    id: 'ext.stacktrace-cleaner',
    name: 'Java 堆栈精简',
    shortName: '堆栈精简',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: '过滤框架反射栈保留业务行',
    icon: 'terminal',
    category: 'developer',
    kind: 'transform',
    compatibility: 'markvault',
    outputLanguage: 'text',
    sampleInput: 'java.lang.IllegalStateException: 库存扣减失败: SKU-01 可用库存不足\n\tat com.siwei.scm.inventory.InventoryService.deduct(InventoryService.java:142)\n\tat com.siwei.scm.inventory.InventoryService$$FastClassBySpringCGLIB$$1a2b.invoke(<generated>)\n\tat org.springframework.cglib.proxy.MethodProxy.invoke(MethodProxy.java:218)\n\tat java.base/jdk.internal.reflect.NativeMethodAccessorImpl.invoke0(Native Method)\n\tat com.siwei.scm.order.OrderAuditFacade.approve(OrderAuditFacade.java:88)\n\tat org.apache.catalina.core.ApplicationFilterChain.internalDoFilter(ApplicationFilterChain.java:178)',
    steps: [
      {
        op: 'regexReplace',
        pattern: '^[ \\t]*at (?:java\\.base\\/)?(?:jdk\\.internal\\.reflect|sun\\.reflect|java\\.lang\\.reflect\\.Method\\.invoke|org\\.springframework\\.(?:cglib|aop)|org\\.apache\\.(?:catalina|coyote|tomcat)|java\\.util\\.concurrent\\.ThreadPoolExecutor)[^\\r\\n]*$',
        flags: 'gm',
        replacement: ''
      },
      {
        op: 'regexReplace',
        pattern: '^[ \\t]*at [^\\r\\n]*\\$\\$(?:FastClassBySpringCGLIB|EnhancerBySpringCGLIB|SpringCGLIB)[^\\r\\n]*$',
        flags: 'gm',
        replacement: ''
      },
      { op: 'filterEmptyLines' }
    ]
  },
  {
    id: 'ext.rmb-invoice-convert',
    name: '财务大写金额互转',
    shortName: '大写金额',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: '阿拉伯数字与人民币大写互转',
    icon: 'sparkles',
    category: 'data',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'text',
    sampleInput: '123456.78\n10080.05\n壹万贰仟叁佰肆拾伍元陆角柒分',
    scriptCode: `function main(state) {
  const lines = state.text.replace(/\\r\\n/g, '\\n').split('\\n').map(l => l.trim()).filter(Boolean);
  if (lines.length === 0) {
    return;
  }
  const DIGITS = '零壹贰叁肆伍陆柒捌玖';
  const PLACES = ['', '拾', '佰', '仟'];
  const GROUPS = ['', '万', '亿', '万亿'];
  const toUpper = cents => {
    const neg = cents < 0n;
    const val = neg ? -cents : cents;
    let whole = val / 100n;
    let integer = '';
    let bridge = false;
    for (let g = 0; whole > 0n; g++, whole /= 10000n) {
      const part = Number(whole % 10000n);
      if (!part) {
        bridge = Boolean(integer);
        continue;
      }
      let seg = '';
      let zero = false;
      for (let i = 3; i >= 0; i--) {
        const d = Math.floor(part / (10 ** i)) % 10;
        if (d === 0) {
          zero = Boolean(seg);
          continue;
        }
        seg += (zero ? '零' : '') + DIGITS[d] + PLACES[i];
        zero = false;
      }
      integer = seg + GROUPS[g] + (bridge ? '零' : '') + integer;
      bridge = part < 1000;
    }
    const jiao = Number((val / 10n) % 10n);
    const fen = Number(val % 10n);
    const frac = (jiao ? DIGITS[jiao] + '角' : fen && val >= 100n ? '零' : '') + (fen ? DIGITS[fen] + '分' : '');
    return (neg ? '负' : '') + (integer || '零') + '元' + (frac || '整');
  };
  const CN_NUM = { '零': 0, '〇': 0, '壹': 1, '一': 1, '贰': 2, '两': 2, '二': 2, '叁': 3, '三': 3, '肆': 4, '四': 4, '伍': 5, '五': 5, '陆': 6, '六': 6, '柒': 7, '七': 7, '捌': 8, '八': 8, '玖': 9, '九': 9 };
  const CN_UNIT = { '拾': 10n, '十': 10n, '佰': 100n, '百': 100n, '仟': 1000n, '千': 1000n };
  const parseUpper = str => {
    let s = str.replace(/人民币/g, '').trim();
    const neg = s.startsWith('负');
    if (neg) {
      s = s.slice(1);
    }
    const yuanSplit = s.split(/[元圆]/);
    const intStr = yuanSplit.length > 1 ? yuanSplit[0] : (/[角分]/.test(s) ? '' : s.replace(/整|正/g, ''));
    const fracStr = yuanSplit.length > 1 ? yuanSplit[1].replace(/整|正/g, '') : (/[角分]/.test(s) ? s : '');
    let total = 0n;
    let section = 0n;
    let current = 0n;
    for (const ch of intStr) {
      if (ch in CN_NUM) {
        current = BigInt(CN_NUM[ch]);
      } else if (ch in CN_UNIT) {
        section += (current || 1n) * CN_UNIT[ch];
        current = 0n;
      } else if (ch === '万') {
        section = (section + current) * 10000n;
        total += section;
        section = 0n;
        current = 0n;
      } else if (ch === '亿') {
        total = (total + section + current) * 100000000n;
        section = 0n;
        current = 0n;
      } else {
        return null;
      }
    }
    const yuan = total + section + current;
    let cents = yuan * 100n;
    const jiaoM = /([零壹贰叁肆伍陆柒捌玖一二三四五六七八九])角/.exec(fracStr);
    const fenM = /([零壹贰叁肆伍陆柒捌玖一二三四五六七八九])分/.exec(fracStr);
    if (jiaoM) {
      cents += BigInt(CN_NUM[jiaoM[1]]) * 10n;
    }
    if (fenM) {
      cents += BigInt(CN_NUM[fenM[1]]);
    }
    return neg ? -cents : cents;
  };
  const fmtYuan = cents => {
    const neg = cents < 0n;
    const abs = neg ? -cents : cents;
    return (neg ? '-' : '') + '¥' + (abs / 100n).toLocaleString('en-US') + '.' + String(abs % 100n).padStart(2, '0');
  };
  const out = lines.map(line => {
    const cleanNum = line.replace(/^[¥￥]\\s*/, '').replace(/,/g, '');
    const numM = /^(-?)(\\d{1,13})(?:\\.(\\d{1,2}))?$/.exec(cleanNum);
    if (numM) {
      const sign = numM[1] === '-' ? -1n : 1n;
      const cents = sign * (BigInt(numM[2]) * 100n + BigInt((numM[3] || '').padEnd(2, '0')));
      return line + '  =>  ' + toUpper(cents);
    }
    if (/[零壹贰叁肆伍陆柒捌玖拾佰仟万亿元圆角分整]/.test(line)) {
      const parsed = parseUpper(line);
      if (parsed !== null) {
        return line + '  =>  ' + fmtYuan(parsed);
      }
    }
    return line + '  =>  （格式无效，请输入最多 13 位整数/2 位小数金额或标准大写金额）';
  });
  state.text = out.join('\\n');
}`
  },
  {
    ...WEB_TOOL_DEFAULTS,
    id: 'web.cyberchef',
    name: 'CyberChef 编码箱',
    shortName: 'CyberChef',
    description: '编码转换、哈希与数据解析',
    icon: 'wand',
    category: 'developer',
    webUrl: httpsUrl('gchq.github.io/CyberChef/')
  },
  {
    ...WEB_TOOL_DEFAULTS,
    id: 'web.transform-tools',
    name: 'Transform 类型转换',
    shortName: 'Transform',
    description: 'JSON 与多语言代码类型互转',
    icon: 'code',
    category: 'developer',
    webUrl: httpsUrl('transform.tools/')
  },
  {
    ...WEB_TOOL_DEFAULTS,
    id: 'web.mermaid-live',
    name: 'Mermaid 在线绘图',
    shortName: 'Mermaid',
    description: '在线编辑预览时序与流程图',
    icon: 'code',
    category: 'format',
    webUrl: httpsUrl('mermaid.live/')
  },
  {
    ...WEB_TOOL_DEFAULTS,
    id: 'web.json-crack',
    name: 'JSON Crack 拓扑图',
    shortName: 'JSON图谱',
    description: '将复杂 JSON 渲染为节点图',
    icon: 'braces',
    category: 'data',
    webUrl: httpsUrl('jsoncrack.com/editor')
  },
  {
    ...WEB_TOOL_DEFAULTS,
    id: 'web.svgomg',
    name: 'SVGOMG 矢量压缩',
    shortName: 'SVG压缩',
    description: '清理冗余节点压缩 SVG 体积',
    icon: 'sparkles',
    category: 'format',
    webUrl: httpsUrl('jakearchibald.github.io/svgomg/')
  },
  {
    ...WEB_TOOL_DEFAULTS,
    id: 'web.sqlime',
    name: 'SQLime 数据库沙盒',
    shortName: 'SQL沙盒',
    description: '浏览器内运行调试 SQLite',
    icon: 'database',
    category: 'data',
    webUrl: httpsUrl('sqlime.org/')
  },
  {
    ...WEB_TOOL_DEFAULTS,
    id: 'web.table-convert',
    name: 'TableConvert 表格',
    shortName: '表格互转',
    description: 'Excel、MD 与 LaTeX 表格互转',
    icon: 'table',
    category: 'data',
    webUrl: httpsUrl('tableconvert.com/')
  },
  {
    ...WEB_TOOL_DEFAULTS,
    id: 'web.regex101',
    name: 'Regex101 正则调试',
    shortName: 'Regex101',
    description: '正则步进调试与分组解释',
    icon: 'terminal',
    category: 'developer',
    webUrl: httpsUrl('regex101.com/')
  },
  {
    ...WEB_TOOL_DEFAULTS,
    id: 'web.devdocs',
    name: 'DevDocs 开发手册',
    shortName: 'DevDocs',
    description: '聚合主流语言与框架 API',
    icon: 'file-text',
    category: 'developer',
    webUrl: httpsUrl('devdocs.io/')
  },
  {
    ...WEB_TOOL_DEFAULTS,
    id: 'web.tailwind-play',
    name: 'Tailwind 演练场',
    shortName: 'Tailwind',
    description: '实时编写与预览界面布局',
    icon: 'code',
    category: 'developer',
    webUrl: httpsUrl('play.tailwindcss.com/')
  },
  // ==================== Curated Official AI Extensions (Zero RAM until opened) ====================
  {
    id: 'ext.ai-weekly-report',
    name: 'AI 周报生成器',
    shortName: 'AI周报',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: '零散工作记录一键转为结构化周报',
    icon: 'sparkles',
    category: 'text',
    kind: 'ai-tool',
    compatibility: 'markvault',
    outputLanguage: 'markdown',
    sampleInput:
      '周一：完成了支付接口联调，修掉2个偶发超时bug\n周二：和产品评审Q4路线图，确认了3个重点功能\n周三-周四：重构搜索索引，查询耗时从800ms降到120ms\n周五：准备下周发版文档，还有个权限边界用例待补',
    aiConfig: {
      tier: 'main',
      outputFormat: 'markdown',
      inputLabel: '本周工作流水账 / 碎片记录',
      inputPlaceholder: '粘贴本周完成的事项、数据指标、遇到的问题或下周打算…',
      fields: [
        {
          id: 'audience',
          label: '汇报对象',
          type: 'select',
          options: ['直属主管（关注结果与风险）', '团队共享（关注协作进展）', '管理层（精简亮点与指标）'],
          defaultValue: '直属主管（关注结果与风险）'
        },
        {
          id: 'style',
          label: '表达风格',
          type: 'select',
          options: ['干练数据化', '平稳专业', '简洁要点'],
          defaultValue: '干练数据化'
        }
      ],
      systemPrompt:
        '你是一位擅长职场复盘与结构化汇报的高级助手。将用户零散的工作记录提炼为清晰、有量化亮点、有明确下一步计划的专业周报。不要编造未提及的数据。',
      promptTemplate:
        '汇报对象：{{audience}}\n表达风格：{{style}}\n\n本周记录：\n{{input}}\n\n请按以下结构输出 Markdown 周报：\n1. 核心亮点（2~3 条，突出成果与变化）\n2. 本周完成事项（分类条理化）\n3. 风险与需协助（如有）\n4. 下周重点计划',
      quickFollowUps: ['精简到 200 字内', '补充可量化的汇报句式', '转为英文周报']
    }
  },
  {
    id: 'ext.ai-translator',
    name: 'AI 专业翻译官',
    shortName: 'AI翻译',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: '按专业领域与语气输出信达雅译文',
    icon: 'wand',
    category: 'text',
    kind: 'ai-tool',
    compatibility: 'markvault',
    outputLanguage: 'markdown',
    sampleInput:
      'Local-first software keeps your data on your own device by default, ensuring instant responsiveness, offline availability, and full ownership without vendor lock-in.',
    aiConfig: {
      tier: 'fast',
      outputFormat: 'markdown',
      inputLabel: '待翻译文本',
      inputPlaceholder: '粘贴中文、英文、日文或其他语种段落…',
      fields: [
        {
          id: 'targetLang',
          label: '目标语言',
          type: 'select',
          options: ['自动中英互译', '简体中文', '地道英文', '日语', '韩语'],
          defaultValue: '自动中英互译'
        },
        {
          id: 'domain',
          label: '专业领域',
          type: 'select',
          options: ['通用自然', '技术与产品文档', '商务邮件沟通', '学术论文'],
          defaultValue: '技术与产品文档'
        },
        {
          id: 'glossary',
          label: '附关键术语注释',
          type: 'toggle',
          defaultValue: 'true'
        }
      ],
      systemPrompt:
        '你是精通中英日韩互译的资深译者。译文必须准确流畅、符合目标语言母语习惯，避免生硬机翻。',
      promptTemplate:
        '目标语言：{{targetLang}}\n领域场景：{{domain}}\n是否附关键术语说明：{{glossary}}\n\n原文：\n{{input}}\n\n请直接输出高质量译文（如开启术语说明，在末尾用简洁列表解释 3~5 个关键术语）。',
      quickFollowUps: ['更口语自然一些', '改得更书面正式', '提供双语对照表格']
    }
  },
  {
    id: 'ext.ai-reply-coach',
    name: 'AI 高情商回复',
    shortName: '高情商回复',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: '按对象与立场生成委婉/专业/坚定三版回复',
    icon: 'quote',
    category: 'text',
    kind: 'ai-tool',
    compatibility: 'markvault',
    outputLanguage: 'markdown',
    sampleInput: '对方发来：这个需求临时加塞一下，明天上午前能一起上线吗？',
    aiConfig: {
      tier: 'main',
      outputFormat: 'markdown',
      inputLabel: '收到的消息或沟通背景',
      inputPlaceholder: '粘贴对方发来的消息，或简述你遇到的沟通难题…',
      fields: [
        {
          id: 'relation',
          label: '对方身份',
          type: 'select',
          options: ['上级 / 老板', '平级同事', '外部客户', '合作伙伴', '朋友 / 家人'],
          defaultValue: '上级 / 老板'
        },
        {
          id: 'stance',
          label: '沟通目的',
          type: 'select',
          options: ['礼貌拒绝 / 推迟', '推进催办', '争取资源 / 时间', '化解冲突 / 致歉', '感谢与维系'],
          defaultValue: '礼貌拒绝 / 推迟'
        }
      ],
      systemPrompt:
        '你是擅长职场与人际高情商沟通的顾问。生成的回复应当真诚、不卑不亢、边界清晰、可直接复制发送。',
      promptTemplate:
        '对方身份：{{relation}}\n沟通目的：{{stance}}\n\n场景/原消息：\n{{input}}\n\n请分别给出：\n1. **委婉柔和版**（顾及关系与情绪）\n2. **专业干练版**（摆事实、给替代方案）\n3. **坚定清晰版**（温和但明确守住边界）\n每版控制在 2~4 句话，可直接复制发送。',
      quickFollowUps: ['更简短像微信口吻', '改写成正式邮件', '补充折中方案']
    }
  },
  {
    id: 'ext.ai-doc-reviewer',
    name: 'AI 文档与合同审查',
    shortName: '风险审查',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: '识别条款漏洞、逻辑歧义并给修改建议',
    icon: 'file-text',
    category: 'format',
    kind: 'ai-tool',
    compatibility: 'markvault',
    outputLanguage: 'markdown',
    sampleInput:
      '本协议签署后，乙方须在 7 个工作日内交付全部源码及文档。如甲方对成果不满意，甲方有权无限期顺延付款直至满意为止，且乙方不得提出异议。',
    aiConfig: {
      tier: 'reasoning',
      outputFormat: 'markdown',
      inputLabel: '待审查的条款、协议或方案正文',
      inputPlaceholder: '粘贴合同段落、需求方案或对外公告全文…',
      fields: [
        {
          id: 'perspective',
          label: '审查视角',
          type: 'select',
          options: ['乙方 / 交付方保护', '甲方 / 采购方保护', '产品需求逻辑评审', '对外公关风险审核'],
          defaultValue: '乙方 / 交付方保护'
        },
        {
          id: 'strictness',
          label: '审查粒度',
          type: 'select',
          options: ['严格逐条挑刺', '聚焦核心高风险'],
          defaultValue: '严格逐条挑刺'
        }
      ],
      systemPrompt:
        '你是严谨的文档与合规审查专家。请从指定视角逐项指出潜在风险、模糊边界、权利义务失衡点，并给出可直接替换的改写建议。注明本分析仅供参考，不构成正式法律意见。',
      promptTemplate:
        '审查视角：{{perspective}}\n审查粒度：{{strictness}}\n\n待审文本：\n{{input}}\n\n请输出：\n1. 风险总览表格（风险等级 | 问题条款/位置 | 潜在影响 | 建议改法）\n2. 关键修改后的可直接替换文本',
      quickFollowUps: ['起草给对方的谈判说明', '只保留高风险 Top 3', '逐句给出批注']
    }
  },
  {
    id: 'ext.ai-sql-advisor',
    name: 'AI SQL 生成与优化',
    shortName: 'AI SQL',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: '自然语言写 SQL、排查慢查询与索引建议',
    icon: 'database',
    category: 'developer',
    kind: 'ai-tool',
    compatibility: 'markvault',
    outputLanguage: 'sql',
    sampleInput:
      '表 orders(id, user_id, amount_cents, status, created_at)：统计近 30 天内每天已支付订单数与总金额，按日期升序，并给出索引建议。',
    aiConfig: {
      tier: 'reasoning',
      outputFormat: 'markdown',
      inputLabel: '业务需求、表结构或待优化的慢 SQL',
      inputPlaceholder: '描述查询需求，或直接粘贴 DDL + 现有 SQL…',
      fields: [
        {
          id: 'dialect',
          label: '数据库方言',
          type: 'select',
          options: ['MySQL 8.0', 'PostgreSQL', 'SQLite', 'ClickHouse', 'Oracle'],
          defaultValue: 'MySQL 8.0'
        },
        {
          id: 'mode',
          label: '任务模式',
          type: 'select',
          options: ['自然语言生成 SQL', '慢查询优化与索引建议', '逐行解释复杂 SQL'],
          defaultValue: '自然语言生成 SQL'
        }
      ],
      systemPrompt:
        '你是资深数据库架构师与 SQL 调优专家。输出规范、可读、可直接执行的 SQL，注意防止全表扫描、隐式类型转换与 NULL 边界陷阱。',
      promptTemplate:
        '数据库方言：{{dialect}}\n模式：{{mode}}\n\n输入：\n{{input}}\n\n请输出：\n1. 标准 SQL 代码块\n2. 索引建议与性能注意事项\n3. 边界条件提醒',
      quickFollowUps: ['加上分页与防空值处理', '改写为 CTE 提高可读性', '补充测试建表与造数 SQL']
    }
  },
  {
    id: 'ext.ai-study-cards',
    name: 'AI 知识闪卡与测验',
    shortName: '知识闪卡',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: '把笔记或文章提炼为 Q&A 记忆卡与自测题',
    icon: 'layout-grid',
    category: 'format',
    kind: 'ai-tool',
    compatibility: 'markvault',
    outputLanguage: 'markdown',
    sampleInput:
      'B+ 树将所有数据记录存放在叶子节点，并通过双向链表串联，非叶子节点仅存索引键，因此单页扇出更大、树高更低，非常适合范围查询与磁盘顺序读。',
    aiConfig: {
      tier: 'fast',
      outputFormat: 'markdown',
      inputLabel: '学习笔记、概念段落或读书摘录',
      inputPlaceholder: '粘贴你想复习掌握的知识点内容…',
      fields: [
        {
          id: 'count',
          label: '闪卡数量',
          type: 'select',
          options: ['5 张精选', '8 张标准', '12 张深度'],
          defaultValue: '5 张精选'
        },
        {
          id: 'depth',
          label: '考查侧重',
          type: 'select',
          options: ['理解原理与对比', '高频面试追问', '基础记忆背诵'],
          defaultValue: '理解原理与对比'
        }
      ],
      systemPrompt:
        '你是擅长费曼学习法与主动回忆训练的学习教练。将学习素材拆解为精准、无歧义的 Q&A 记忆闪卡，每张卡片聚焦一个原子知识点。',
      promptTemplate:
        '闪卡数量：{{count}}\n考查侧重：{{depth}}\n\n学习素材：\n{{input}}\n\n请输出结构化 Markdown 闪卡（每张包含「Q：问题」「A：精炼答案」「💡 一句话记忆点」），末尾附 2 道易错自测选择题及解析。',
      quickFollowUps: ['出 3 道更难的面试追问', '导出为 Anki 制表符格式', '用生活类比再讲一遍']
    }
  }
]

export const OFFICIAL_PLUGIN_CATALOG: readonly PluginManifest[] =
  RAW_OFFICIAL_PLUGIN_CATALOG.map(normalizeOfficialPluginCopy)
