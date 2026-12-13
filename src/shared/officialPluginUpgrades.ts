import { MARKVAULT_AUTHOR } from './appInfo'
import type { PluginManifest } from './types'

/**
 * Shared RFC-4180 delimited text parser embedded into CSV/TSV official scripts.
 * Matches workbenchData.ts parseDelimited rules (quoted commas, embedded newlines,
 * doubled quotes, trailing empty columns, and exact 1-based record line reporting).
 */
const DELIMITED_PARSER_SNIPPET = `
function detectDelimiter(rawText) {
  const src = rawText.replace(/^\\uFEFF/, '');
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') i++;
        else inQuotes = false;
      }
      continue;
    }
    if (ch === '"') { inQuotes = true; continue; }
    if (ch === '\\r' || ch === '\\n') break;
    if (ch === '\\t') return '\\t';
  }
  return ',';
}

function parseDelimitedRecords(rawText, delimiter, baseLine) {
  const text = rawText.replace(/^\\uFEFF/, '');
  const records = [];
  let row = [];
  let cell = '';
  let quoting = false;
  let closedQuote = false;
  let content = false;
  let lineNo = baseLine || 1;
  let rowStartLine = lineNo;
  let quoteStartLine = lineNo;

  const flushCell = () => {
    row.push(cell);
    cell = '';
    closedQuote = false;
    content = false;
  };
  const flushRow = () => {
    const quotedEmpty = closedQuote && row.length === 0;
    flushCell();
    if (quotedEmpty || row.some(v => v !== '') || row.length > 1) {
      records.push({ line: rowStartLine, cells: row });
    }
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (row.length === 0 && !content && !quoting && !closedQuote && ch !== '\\r' && ch !== '\\n') {
      rowStartLine = lineNo;
    }
    if (quoting) {
      if (ch === '\\r') {
        if (text[i + 1] === '\\n') i++;
        cell += '\\n';
        lineNo++;
      } else if (ch === '\\n') {
        cell += '\\n';
        lineNo++;
      } else if (ch !== '"') {
        cell += ch;
      } else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        quoting = false;
        closedQuote = true;
      }
      continue;
    }
    if (ch === delimiter) {
      if (row.length === 0 && !content && !closedQuote) rowStartLine = lineNo;
      flushCell();
    } else if (ch === '\\r' || ch === '\\n') {
      if (ch === '\\r' && text[i + 1] === '\\n') i++;
      flushRow();
      lineNo++;
      rowStartLine = lineNo;
    } else if (ch === '"' && !closedQuote && (!content || (delimiter !== '\\t' && !cell.trim()))) {
      cell = '';
      quoting = true;
      content = true;
      quoteStartLine = lineNo;
    } else if (closedQuote) {
      if (ch === ' ' || ch === '\\t') continue;
      throw new Error('第 ' + lineNo + ' 行双引号格式错误');
    } else {
      if (ch === '"' && delimiter !== '\\t') {
        throw new Error('第 ' + lineNo + ' 行双引号格式错误');
      }
      cell += ch;
      content = true;
    }
  }
  if (quoting) {
    throw new Error('第 ' + quoteStartLine + ' 行双引号未闭合');
  }
  if (content || closedQuote || row.length || cell.length) {
    flushRow();
  }
  return records;
}
`

export const OFFICIAL_BATCH1_UPGRADED_MANIFESTS: Record<string, PluginManifest> = {
  'ext.excel-to-sql-insert': {
    id: 'ext.excel-to-sql-insert',
    name: 'Excel 转 INSERT',
    shortName: 'INSERT',
    version: '1.1.0',
    author: MARKVAULT_AUTHOR,
    description: '表格批量生成 INSERT 语句',
    icon: 'database',
    category: 'data',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'sql',
    sampleInput: 'bill_no\tbill_type\tqty\tremark\nSO2026001\t83\t12\t正常入库\nSO2026002\t84\t5\tNULL',
    scriptCode: `/**
{
  "api": 1,
  "name": "Excel 转 INSERT",
  "version": "1.1.0",
  "description": "首行作为列名，支持带引号 CSV/TSV 与单元格换行，生成批量 INSERT 语句"
}
**/
function main(state) {
${DELIMITED_PARSER_SNIPPET}
  const sep = detectDelimiter(state.text);
  let records;
  try {
    records = parseDelimitedRecords(state.text, sep, 1);
  } catch (err) {
    state.postError(err && err.message ? err.message : '表格解析失败');
    return;
  }
  if (records.length < 2) {
    state.postError('至少需要 2 行（首行为表头，次行起为数据，支持 Tab 或逗号分隔）');
    return;
  }
  const headerCells = records[0].cells;
  const headerLen = headerCells.length;
  const cols = [];
  for (let i = 0; i < headerLen; i++) {
    const name = (headerCells[i] ?? '').trim();
    if (name) {
      cols.push({ name, idx: i, sql: '\`' + name.replace(/\`/g, '\`\`') + '\`' });
    }
  }
  if (cols.length === 0) {
    state.postError('首行未识别到有效字段名');
    return;
  }
  const dataRecords = records.slice(1);
  for (let r = 0; r < dataRecords.length; r++) {
    const rec = dataRecords[r];
    if (rec.cells.length !== headerLen) {
      state.postError('第 ' + rec.line + ' 行列数不符（表头 ' + headerLen + ' 列，当前 ' + rec.cells.length + ' 列），请修正后再复制');
      return;
    }
  }
  const colSql = cols.map(c => c.sql).join(', ');
  const isSafeNum = raw => {
    if (!/^-?(?:0|[1-9]\\d*)(?:\\.\\d+)?$/.test(raw)) return false;
    if (raw.includes('.')) return raw.replace(/^-/, '').replace('.', '').length <= 15;
    return Number.isSafeInteger(Number(raw));
  };
  const values = dataRecords.map(rec => {
    const formatted = cols.map(col => {
      const raw = (rec.cells[col.idx] ?? '').trim();
      if (!raw || raw.toUpperCase() === 'NULL') return 'NULL';
      if (isSafeNum(raw)) return raw;
      return "'" + raw.replace(/'/g, "''") + "'";
    });
    return '  (' + formatted.join(', ') + ')';
  });
  const firstRow = dataRecords[0].cells;
  const delimLabel = sep === '\\t' ? 'Tab (\\\\t)' : '逗号 (,)';
  if (typeof state.postMeta === 'function') {
    state.postMeta(JSON.stringify({
      kind: 'excel-to-sql-insert',
      delimiter: delimLabel,
      rowCount: dataRecords.length,
      colCount: cols.length,
      columns: cols.map(c => ({
        source: c.name,
        sql: c.sql,
        sample: (firstRow[c.idx] ?? '').trim()
      }))
    }));
  }
  state.postInfo('分隔符：' + (sep === '\\t' ? 'Tab' : '逗号') + ' · ' + cols.length + ' 列 · ' + dataRecords.length + ' 条记录');
  state.text = 'INSERT INTO \`your_table\` (' + colSql + ') VALUES\\n' + values.join(',\\n') + ';';
}`
  },

  'ext.excel-to-md-table': {
    id: 'ext.excel-to-md-table',
    name: '表格转 Markdown',
    shortName: '转MD表',
    version: '1.1.0',
    author: MARKVAULT_AUTHOR,
    description: 'Excel 单元格转 MD 表格',
    icon: 'table',
    category: 'format',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'markdown',
    sampleInput: '模块\t接口编码\t状态\n金蝶云星空\tk3cloud.purchaseIn\t已验证\n易仓WMS\tyicang.syncOrder\t待核对',
    scriptCode: `function main(state) {
${DELIMITED_PARSER_SNIPPET}
  const sep = detectDelimiter(state.text);
  let records;
  try {
    records = parseDelimitedRecords(state.text, sep, 1);
  } catch (err) {
    state.postError(err && err.message ? err.message : '表格解析失败');
    return;
  }
  if (records.length === 0) return;
  const escCell = c => String(c ?? '').trim().replace(/\\|/g, '\\\\|').replace(/\\r?\\n/g, '<br>');
  const colCount = Math.max(...records.map(r => r.cells.length));
  const padRaw = cells => Array.from({ length: colCount }, (_, i) => (cells[i] ?? '').trim());
  const padEsc = cells => Array.from({ length: colCount }, (_, i) => escCell(cells[i] ?? ''));
  const headerCells = padEsc(records[0].cells);
  const bodyRecords = records.slice(1);
  const header = '| ' + headerCells.join(' | ') + ' |';
  const divider = '| ' + Array.from({ length: colCount }, () => '---').join(' | ') + ' |';
  const body = bodyRecords.map(r => '| ' + padEsc(r.cells).join(' | ') + ' |');
  const summary = '1 行表头 · ' + bodyRecords.length + ' 行数据 · ' + colCount + ' 列';
  if (typeof state.postMeta === 'function') {
    state.postMeta(JSON.stringify({
      kind: 'excel-to-md-table',
      delimiter: sep === '\\t' ? 'Tab (\\\\t)' : '逗号 (,)',
      summary,
      colCount,
      headerLine: records[0].line,
      headers: padRaw(records[0].cells),
      rows: bodyRecords.map(r => ({ line: r.line, cells: padRaw(r.cells) }))
    }));
  }
  state.postInfo(summary);
  state.text = [header, divider, ...body].join('\\n');
}`
  },

  'ext.password-gen': {
    id: 'ext.password-gen',
    name: '强密码生成',
    shortName: '强密码',
    version: '1.1.0',
    author: MARKVAULT_AUTHOR,
    description: '生成强密码与 API Token',
    icon: 'hash',
    category: 'developer',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'text',
    sampleInput: '16 6',
    scriptCode: `function main(state) {
  state.postError('强密码生成已切换为本地密码学随机源，请在 MarkVault 扩展窗口中点击「生成」');
}`
  },

  'ext.radix-unit-calc': {
    id: 'ext.radix-unit-calc',
    name: '进制与单位换算',
    shortName: '进制/单位',
    version: '1.1.0',
    author: MARKVAULT_AUTHOR,
    description: '多进制与存储容量换算',
    icon: 'terminal',
    category: 'developer',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'text',
    sampleInput: '255\n4294967296\n1 MB\n1 MiB',
    scriptCode: `function main(state) {
  const rawLines = state.text.replace(/\\r\\n?/g, '\\n').split('\\n').map(l => l.trim()).filter(Boolean);
  let legacy1024 = false;
  const lines = [];
  for (const l of rawLines) {
    if (l === '#mode:legacy1024') {
      legacy1024 = true;
      continue;
    }
    if (l === '#mode:si') {
      legacy1024 = false;
      continue;
    }
    lines.push(l);
  }
  const SI_UNITS = { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12, PB: 1e15 };
  const IEC_UNITS = { B: 1, KIB: 1024, MIB: 1024 ** 2, GIB: 1024 ** 3, TIB: 1024 ** 4, PIB: 1024 ** 5 };
  const LEGACY_UNITS = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4, PB: 1024 ** 5 };
  const fmtInt = num => Math.round(num).toString().replace(/\\B(?=(\\d{3})+(?!\\d))/g, ',');
  const fmtDec = (num, digits) => {
    const fixed = num.toFixed(digits);
    return fixed.replace(/\\.0+$/, '').replace(/(\\.\\d*?[1-9])0+$/, '$1');
  };
  let hasStorageUnits = false;
  const out = [];
  for (const line of lines) {
    const unitM = /^([\\d.,_]+)\\s*(PiB|TiB|GiB|MiB|KiB|PB|TB|GB|MB|KB|B)$/i.exec(line);
    if (unitM) {
      hasStorageUnits = true;
      const val = parseFloat(unitM[1].replace(/[,_]/g, ''));
      const rawUnit = unitM[2];
      const upper = rawUnit.toUpperCase();
      const isIec = upper.endsWith('IB');
      const factor = isIec
        ? IEC_UNITS[upper]
        : (legacy1024 ? LEGACY_UNITS[upper] : SI_UNITS[upper]);
      if (Number.isFinite(val) && factor) {
        const bytes = val * factor;
        const standardNote = isIec
          ? 'IEC 二进制 1024'
          : (legacy1024 ? '旧 1024 口径' : 'SI 十进制 1000');
        out.push(
          line + ' [' + standardNote + '] => ' +
          fmtInt(bytes) + ' B | SI: ' +
          fmtDec(bytes / 1e3, 2) + ' KB / ' +
          fmtDec(bytes / 1e6, 4) + ' MB / ' +
          fmtDec(bytes / 1e9, 4) + ' GB | IEC: ' +
          fmtDec(bytes / 1024, 2) + ' KiB / ' +
          fmtDec(bytes / (1024 ** 2), 4) + ' MiB / ' +
          fmtDec(bytes / (1024 ** 3), 4) + ' GiB'
        );
        continue;
      }
    }
    const cleanNum = line.replace(/_/g, '');
    let bi = null;
    try {
      if (/^-?0x[0-9a-f]+$/i.test(cleanNum)) {
        const neg = cleanNum.startsWith('-');
        const body = neg ? cleanNum.slice(1) : cleanNum;
        bi = neg ? -BigInt(body) : BigInt(body);
      } else if (/^-?0b[01]+$/i.test(cleanNum)) {
        const neg = cleanNum.startsWith('-');
        const body = neg ? cleanNum.slice(1) : cleanNum;
        bi = neg ? -BigInt(body) : BigInt(body);
      } else if (/^-?0o[0-7]+$/i.test(cleanNum)) {
        const neg = cleanNum.startsWith('-');
        const body = neg ? cleanNum.slice(1) : cleanNum;
        bi = neg ? -BigInt(body) : BigInt(body);
      } else if (/^-?\\d+$/.test(cleanNum)) {
        bi = BigInt(cleanNum);
      }
    } catch {
      bi = null;
    }
    if (bi !== null) {
      const sign = bi < 0n ? '-' : '';
      const abs = bi < 0n ? -bi : bi;
      const binStr = abs.toString(2);
      const bits = abs === 0n ? 1 : binStr.length;
      out.push(
        line + ' => DEC: ' + bi.toString(10) +
        ' | HEX: ' + sign + '0x' + abs.toString(16).toUpperCase() +
        ' | OCT: ' + sign + '0o' + abs.toString(8) +
        ' | BIN: ' + sign + '0b' + binStr +
        ' (' + bits + ' bit)'
      );
    } else {
      out.push(line + ' => （未识别的数值或单位）');
    }
  }
  if (typeof state.postMeta === 'function') {
    state.postMeta(JSON.stringify({
      kind: 'radix-unit-calc',
      legacy1024,
      hasStorageUnits
    }));
  }
  state.postInfo('BigInt 完整精度 · ' + (legacy1024 ? '旧 1024 口径' : 'SI 十进制 (MB) / IEC 二进制 (MiB)'));
  state.text = out.join('\\n');
}`
  },

  'ext.md-table-to-tsv': {
    id: 'ext.md-table-to-tsv',
    name: 'MD 表格转 CSV',
    shortName: 'MD表→CSV',
    version: '1.1.0',
    author: MARKVAULT_AUTHOR,
    description: 'Markdown 表格转 TSV / CSV',
    icon: 'table',
    category: 'format',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'text',
    sampleInput: '| 单号 | 状态 | 数量 |\n| --- | --- | --- |\n| SO001 | 已完成 | 12 |\n| SO002 | 处理中 | 8 |',
    scriptCode: `function main(state) {
  let raw = state.text.replace(/^\\uFEFF/, '').replace(/\\r\\n?/g, '\\n');
  let format = 'tsv';
  if (raw.startsWith('@format:csv\\n')) {
    format = 'csv';
    raw = raw.slice('@format:csv\\n'.length);
  } else if (raw.startsWith('@format:tsv\\n')) {
    format = 'tsv';
    raw = raw.slice('@format:tsv\\n'.length);
  }
  const allLines = raw.split('\\n');

  const splitMdRow = line => {
    const trimmed = line.trim();
    let start = trimmed.startsWith('|') ? 1 : 0;
    let end = trimmed.length;
    if (end > start && trimmed[end - 1] === '|') {
      let slashes = 0;
      for (let k = end - 2; k >= start && trimmed[k] === '\\\\'; k--) slashes++;
      if (slashes % 2 === 0) end -= 1;
    }
    const cells = [];
    let buf = '';
    for (let i = start; i < end; i++) {
      const ch = trimmed[i];
      if (ch === '\\\\' && i + 1 < end && trimmed[i + 1] === '|') {
        buf += '|';
        i++;
      } else if (ch === '|') {
        cells.push(buf.trim());
        buf = '';
      } else {
        buf += ch;
      }
    }
    cells.push(buf.trim());
    return cells;
  };

  const isDividerRow = cells => cells.length > 0 && cells.every(c => /^:?-{1,}:?$/.test(c));

  const parsedRows = [];
  for (let idx = 0; idx < allLines.length; idx++) {
    const line = allLines[idx];
    if (!line.trim() || !line.includes('|')) continue;
    const cells = splitMdRow(line);
    if (isDividerRow(cells)) continue;
    parsedRows.push({ line: idx + 1, cells });
  }
  if (parsedRows.length === 0) {
    state.postError('未检测到有效 Markdown 表格行');
    return;
  }
  const headerCount = parsedRows[0].cells.length;
  for (let r = 1; r < parsedRows.length; r++) {
    if (parsedRows[r].cells.length !== headerCount) {
      state.postError('第 ' + parsedRows[r].line + ' 行列数与表头不一致（表头 ' + headerCount + ' 列，当前 ' + parsedRows[r].cells.length + ' 列）');
      return;
    }
  }
  const plainRows = parsedRows.map(r => r.cells);
  const tsv = plainRows
    .map(r => r.map(c => c.replace(/\\t/g, ' ').replace(/\\r?\\n/g, ' ')).join('\\t'))
    .join('\\n');
  const csv = plainRows
    .map(r => r.map(c => /[",\\n\\r]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c).join(','))
    .join('\\n');

  if (typeof state.postMeta === 'function') {
    state.postMeta(JSON.stringify({
      kind: 'md-table-to-tsv',
      colCount: headerCount,
      headers: plainRows[0],
      rows: parsedRows.slice(1),
      tsv,
      csv
    }));
  }
  state.postInfo((format === 'csv' ? 'CSV' : 'TSV') + ' · ' + headerCount + ' 列 · ' + (plainRows.length - 1) + ' 行数据');
  state.text = format === 'csv' ? csv : tsv;
}`
  },

  'ext.json-api-doc': {
    id: 'ext.json-api-doc',
    name: 'JSON 转接口文档',
    shortName: '接口文档',
    version: '1.1.0',
    author: MARKVAULT_AUTHOR,
    description: '递归提取字段路径与示例表',
    icon: 'braces',
    category: 'developer',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'markdown',
    sampleInput: '[\n  { "id": 1001, "memo": "首批客户", "phone": "13800138000" },\n  { "id": 1002 }\n]',
    scriptCode: `function main(state) {
  let parsed;
  try {
    parsed = JSON.parse(state.text);
  } catch (err) {
    state.postError('JSON 格式有误：' + (err && err.message ? err.message : String(err)));
    return;
  }
  const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);
  const rootSamples = isObj(parsed)
    ? [parsed]
    : Array.isArray(parsed)
      ? parsed.filter(isObj)
      : [];
  if (rootSamples.length === 0) {
    state.postError('请输入非空 JSON 对象或对象数组');
    return;
  }
  const esc = s => String(s).replace(/\\|/g, '\\\\|').replace(/\\r?\\n/g, ' ');
  const maskSample = (fieldName, val) => {
    if (val === null || val === undefined) return 'null';
    const raw = String(val);
    if (/phone|mobile|tel/i.test(fieldName) && /^\\d{7,}$/.test(raw)) {
      return raw.slice(0, 3) + '****' + raw.slice(-4);
    }
    if (/email|mail/i.test(fieldName) && raw.includes('@')) {
      const [u, d] = raw.split('@');
      return (u.slice(0, 2) || '*') + '***@' + d;
    }
    if (/token|secret|password|passwd|apikey|api_key|auth|idcard|id_card/i.test(fieldName)) {
      return raw.length <= 4 ? '****' : raw.slice(0, 2) + '****' + raw.slice(-2);
    }
    return raw.slice(0, 48);
  };

  const fields = [];
  const analyzeObjects = (objs, prefix) => {
    const total = objs.length;
    const keyOrder = [];
    const keySet = new Set();
    for (const obj of objs) {
      for (const k of Object.keys(obj)) {
        if (!keySet.has(k)) {
          keySet.add(k);
          keyOrder.push(k);
        }
      }
    }
    for (const k of keyOrder) {
      const path = prefix ? prefix + '.' + k : k;
      let presentCount = 0;
      let nullCount = 0;
      const types = new Set();
      const childObjs = [];
      const childArrObjs = [];
      let sampleVal;
      let hasSample = false;

      for (const obj of objs) {
        if (!Object.prototype.hasOwnProperty.call(obj, k)) continue;
        presentCount++;
        const v = obj[k];
        if (v === null || v === undefined) {
          nullCount++;
          if (!hasSample) { sampleVal = null; hasSample = true; }
        } else if (isObj(v)) {
          types.add('Object');
          childObjs.push(v);
          if (!hasSample) { sampleVal = '-'; hasSample = true; }
        } else if (Array.isArray(v)) {
          const objElems = v.filter(isObj);
          if (objElems.length > 0) {
            types.add('Array<Object>');
            for (const el of objElems) childArrObjs.push(el);
            if (!hasSample) { sampleVal = '[' + v.length + '项]'; hasSample = true; }
          } else {
            const firstNonNull = v.find(x => x !== null && x !== undefined);
            const elemType = firstNonNull === undefined
              ? 'any'
              : typeof firstNonNull === 'number'
                ? (Number.isInteger(firstNonNull) ? 'Long' : 'Decimal')
                : typeof firstNonNull === 'boolean'
                  ? 'Boolean'
                  : 'String';
            types.add('Array<' + elemType + '>');
            if (!hasSample) { sampleVal = JSON.stringify(v.slice(0, 3)); hasSample = true; }
          }
        } else if (typeof v === 'boolean') {
          types.add('Boolean');
          if (!hasSample || sampleVal === null) { sampleVal = v; hasSample = true; }
        } else if (typeof v === 'number') {
          types.add(Number.isInteger(v) ? 'Long' : 'Decimal');
          if (!hasSample || sampleVal === null) { sampleVal = v; hasSample = true; }
        } else {
          types.add('String');
          if (!hasSample || sampleVal === null) { sampleVal = v; hasSample = true; }
        }
      }

      const typeName = types.size === 0 ? 'null' : Array.from(types).join(' | ');
      const sampleStr = sampleVal === null || sampleVal === undefined ? 'null' : esc(String(sampleVal).slice(0, 48));
      const maskedSample = esc(maskSample(k, sampleVal));
      const note = types.has('Object')
        ? '嵌套对象'
        : types.has('Array<Object>')
          ? '对象列表'
          : (nullCount > 0 ? '含 null 样本' : '');

      fields.push({
        path,
        typeName,
        presentCount,
        totalCount: total,
        occurrence: presentCount + '/' + total,
        required: '待确认',
        sample: sampleStr,
        maskedSample,
        note
      });

      if (childObjs.length > 0) analyzeObjects(childObjs, path);
      if (childArrObjs.length > 0) analyzeObjects(childArrObjs, path + '[]');
    }
  };

  analyzeObjects(rootSamples, '');
  const rows = [
    '| 字段路径 | 类型 | 样本出现 | 契约必填 | 示例值 | 说明 |',
    '| --- | --- | :---: | :---: | --- | --- |'
  ];
  for (const f of fields) {
    rows.push(
      '| \`' + esc(f.path) + '\` | ' + esc(f.typeName) + ' | ' + f.occurrence +
      ' | ' + f.required + ' | \`' + f.maskedSample + '\` | ' + esc(f.note) + ' |'
    );
  }
  if (typeof state.postMeta === 'function') {
    state.postMeta(JSON.stringify({
      kind: 'json-api-doc',
      sampleCount: rootSamples.length,
      fields
    }));
  }
  state.postInfo('共 ' + rootSamples.length + ' 条样本 · ' + fields.length + ' 个字段（契约必填默认待确认）');
  state.text = rows.join('\\n');
}`
  },

  'ext.batch-tpl-generator': {
    id: 'ext.batch-tpl-generator',
    name: '批量模板套打',
    shortName: '模板套打',
    version: '1.1.0',
    author: MARKVAULT_AUTHOR,
    description: '按模板与多列数据批量生成',
    icon: 'wand',
    category: 'text',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'text',
    sampleInput: "INSERT INTO sys_dict (code, label, sort) VALUES ('{{1}}', '{{2}}', {{3}});\n---\n83\t借用入库\t10\n84\t归还入库\t20\n85\t其他入库\t30",
    scriptCode: `function main(state) {
${DELIMITED_PARSER_SNIPPET}
  const normalized = state.text.replace(/^\\uFEFF/, '').replace(/\\r\\n?/g, '\\n');
  const allLines = normalized.split('\\n');
  const dividerIdx = allLines.findIndex(l => /^\\s*---+\\s*$/.test(l));
  if (dividerIdx < 0) {
    state.postError('请使用 --- 分隔上方模板（含 {{1}}、{{2}} 占位符）与下方多行数据');
    return;
  }
  const tpl = allLines.slice(0, dividerIdx).join('\\n').replace(/^\\n+|\\n+$/g, '');
  const dataText = allLines.slice(dividerIdx + 1).join('\\n');
  const dataStartLine = dividerIdx + 2;
  if (!tpl.trim() || !dataText.trim()) {
    state.postError('模板或数据行不能为空');
    return;
  }

  const placeholderTokens = [];
  const placeholderSet = new Set();
  const numericCols = [];
  const numericColSet = new Set();
  tpl.replace(/\\{\\{\\s*(i|\\d+)\\s*\\}\\}/g, (_, token) => {
    const label = '{{' + token + '}}';
    if (!placeholderSet.has(label)) {
      placeholderSet.add(label);
      placeholderTokens.push(label);
    }
    if (token !== 'i') {
      const n = parseInt(token, 10);
      if (n >= 1 && !numericColSet.has(n)) {
        numericColSet.add(n);
        numericCols.push(n);
      }
    }
    return label;
  });
  numericCols.sort((a, b) => a - b);

  const sep = detectDelimiter(dataText);
  let records;
  try {
    records = parseDelimitedRecords(dataText, sep, dataStartLine);
  } catch (err) {
    state.postError(err && err.message ? err.message : '数据行解析失败');
    return;
  }
  if (records.length === 0) {
    state.postError('未检测到有效数据行');
    return;
  }

  const validOutputs = [];
  const invalidRows = [];
  let firstValidPreview = '';

  records.forEach((rec, idx) => {
    const trimmedCells = rec.cells.map(c => c.trim());
    const missingCols = numericCols.filter(colIdx => trimmedCells.length < colIdx);
    if (missingCols.length > 0) {
      invalidRows.push({
        recordIndex: idx + 1,
        line: rec.line,
        missingCols,
        actualCols: trimmedCells.length,
        preview: trimmedCells.join(' | ').slice(0, 60)
      });
      return;
    }
    const rawLine = trimmedCells.join(sep);
    const outLine = tpl.replace(/\\{\\{\\s*(i|\\d+)\\s*\\}\\}/g, (_, token) => {
      if (token === 'i') return String(idx + 1);
      const colIdx = parseInt(token, 10);
      if (colIdx === 0) return rawLine;
      return trimmedCells[colIdx - 1] ?? '';
    });
    if (!firstValidPreview) firstValidPreview = outLine;
    validOutputs.push(outLine);
  });

  if (typeof state.postMeta === 'function') {
    state.postMeta(JSON.stringify({
      kind: 'batch-tpl-generator',
      delimiter: sep === '\\t' ? 'Tab (\\\\t)' : '逗号 (,)',
      placeholders: placeholderTokens,
      totalRows: records.length,
      validCount: validOutputs.length,
      invalidRows,
      validOutput: validOutputs.join('\\n'),
      firstValidPreview
    }));
  }

  if (invalidRows.length > 0) {
    const detail = invalidRows
      .slice(0, 5)
      .map(r => '第 ' + r.recordIndex + ' 条（第 ' + r.line + ' 行）缺少第 ' + r.missingCols.join('、') + ' 列')
      .join('；');
    const suffix = invalidRows.length > 5 ? ' 等共 ' + invalidRows.length + ' 条' : '';
    state.postError('存在缺列数据，已阻止不完整批量输出：' + detail + suffix);
    return;
  }

  state.postInfo('已生成 ' + validOutputs.length + ' 条 · 占位符 ' + (placeholderTokens.join(', ') || '无'));
  state.text = validOutputs.join('\\n');
}`
  }
}

/**
 * Exact SHA-256 hashes (normalized LF, trimmed) of the unmodified official v1.0.0 scripts
 * so PluginStore can automatically upgrade unmodified installs while strictly preserving
 * any user-customized scripts.
 */
export const OFFICIAL_PLUGIN_LEGACY_HASHES: Record<string, readonly string[]> = {
  'ext.excel-to-sql-insert': ['a18dc6af0c60e182aa33ca819e6aafb497e0ce4f449d6109ad6c0844bf6ae66c'],
  'ext.excel-to-md-table': ['644227881e2be35785b56b73135f5fae8fdb05b6a6a2e75587b1d83048bb60a4'],
  'ext.password-gen': ['d9d9c952fd2cb9a68d81215c0bc2fc3cf4b72244f7c45b33f67d621d9b33b4e2'],
  'ext.radix-unit-calc': ['669b1f8338772e64b00a347aef92ea8546e838ff7ee3025f8602a3e9b74cfc54'],
  'ext.md-table-to-tsv': ['5c99bc12a9e9f3ef8c36cdfdcb1f7c4b527731da1f1fa167ee38e633684203f5'],
  'ext.json-api-doc': ['49cef3273b05e44f4b7a76ce9b18e3bde6c1ae6750e84481ae83e41c23d9d61d'],
  'ext.batch-tpl-generator': ['7db8cd54eb759094de9e6f55649217c68d3d5f9f18dd4f0c6683dfcf7ad242d3']
}

export function normalizeScriptForHash(code: string | undefined): string {
  return (code ?? '').replace(/\r\n?/g, '\n').trim()
}

export function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0)
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0)
  const len = Math.max(pa.length, pb.length, 3)
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}
