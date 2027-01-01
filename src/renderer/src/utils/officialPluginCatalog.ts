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
  OFFICIAL_BATCH1_UPGRADED_MANIFESTS['ext.excel-to-md-table'],
  OFFICIAL_BATCH1_UPGRADED_MANIFESTS['ext.batch-tpl-generator'],
  OFFICIAL_BATCH1_UPGRADED_MANIFESTS['ext.json-api-doc'],
  {
    id: 'ext.excel-two-col-case',
    name: 'Excel 双列转 SQL CASE WHEN',
    shortName: 'CASE SQL',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: '双列数据生成 SQL CASE WHEN 语句',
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
    id: 'ext.mybatis-sql-stitcher',
    name: 'MyBatis 日志拼参',
    shortName: 'SQL拼参',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: '将 Preparing 与参数拼成完整 SQL',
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
    description: '建表 SQL 生成 Markdown 数据字典',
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
  {
    id: 'ext.stacktrace-cleaner',
    name: 'Java 堆栈精简',
    shortName: '堆栈精简',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: '过滤框架反射栈，保留业务调用行',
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
    id: 'ext.log-extract-ids',
    name: '日志提取单号 / 编号去重',
    shortName: '提取单号',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: '从日志中提取并去重单据编号',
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
    id: 'ext.log-timestamp-human',
    name: '日志时间戳转换',
    shortName: '时间戳识别',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: '批量识别并转换秒与毫秒时间戳',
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
    id: 'ext.curl-parser',
    name: 'cURL 命令解析与转 Fetch',
    shortName: 'cURL解析',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: '解析 cURL 命令并转为 Fetch 代码',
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
    id: 'ext.xml-formatter',
    name: 'XML / HTML 格式化与压缩',
    shortName: 'XML美化',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: 'XML / HTML / MyBatis 格式化与压缩',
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
    id: 'web.devdocs',
    name: 'DevDocs 开发手册',
    shortName: 'DevDocs',
    description: '聚合主流语言与框架 API 文档',
    icon: 'file-text',
    category: 'developer',
    webUrl: httpsUrl('devdocs.io/')
  },
  {
    ...WEB_TOOL_DEFAULTS,
    id: 'web.excalidraw',
    name: 'Excalidraw 白板',
    shortName: '白板绘图',
    description: '在线手绘架构图与流程图',
    icon: 'sparkles',
    category: 'format',
    webUrl: 'https://excalidraw.com/'
  }
]

export const OFFICIAL_PLUGIN_CATALOG: readonly PluginManifest[] =
  RAW_OFFICIAL_PLUGIN_CATALOG.map(normalizeOfficialPluginCopy)
