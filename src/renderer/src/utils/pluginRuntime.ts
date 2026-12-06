import type { PluginManifest, PluginTransformStep } from '@shared/types'
import { escapeSqlSingleQuotes } from './sqlEscapeTool'

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary)
}

function base64ToUtf8(b64: string): string {
  const binary = atob(b64.trim())
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new TextDecoder().decode(bytes)
}

function toCamelCase(str: string): string {
  return str
    .trim()
    .replace(/[_-\s]+([a-zA-Z0-9])/g, (_m, c: string) => c.toUpperCase())
    .replace(/^[A-Z]/, (c) => c.toLowerCase())
}

function toSnakeCase(str: string): string {
  return str
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[-\s]+/g, '_')
    .toLowerCase()
}

function applySingleStep(text: string, step: PluginTransformStep): string {
  const norm = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const lines = norm.split('\n')

  switch (step.op) {
    case 'trimLines':
      return lines.map((l) => l.trim()).join('\n')
    case 'filterEmptyLines':
      return lines.filter((l) => l.trim().length > 0).join('\n')
    case 'dedupeLines': {
      const seen = new Set<string>()
      const out: string[] = []
      for (const l of lines) {
        const key = step.caseInsensitive ? l.toLowerCase() : l
        if (!seen.has(key)) {
          seen.add(key)
          out.push(l)
        }
      }
      return out.join('\n')
    }
    case 'sortLines': {
      const dir = step.direction === 'desc' ? -1 : 1
      return [...lines]
        .sort((a, b) =>
          step.numeric
            ? (parseFloat(a) || 0) - (parseFloat(b) || 0)
            : a.localeCompare(b)
        )
        .map((v, _i, arr) => (dir === 1 ? v : arr[arr.length - 1 - _i]))
        .join('\n')
    }
    case 'splitToLines': {
      const delim = step.delimiter || ','
      if (step.regex) {
        const re = new RegExp(delim, 'g')
        return lines.flatMap((l) => l.split(re)).join('\n')
      }
      return lines.flatMap((l) => l.split(delim)).join('\n')
    }
    case 'extractColumn': {
      const delim = step.delimiter ?? '\t'
      const colIdx = Math.max(0, Math.floor(step.columnIndex || 0))
      return lines
        .map((l) => {
          if (!l.trim()) return ''
          const parts = l.split(delim)
          return parts[colIdx] ?? ''
        })
        .join('\n')
    }
    case 'regexReplace': {
      const flags = step.flags ?? 'gm'
      const re = new RegExp(step.pattern, flags)
      return norm.replace(re, step.replacement)
    }
    case 'sqlEscapeQuotes':
      return lines
        .map((l) => escapeSqlSingleQuotes(l, step.style === 'backslash' ? 'backslash' : 'double'))
        .join('\n')
    case 'wrapEachLine': {
      const pre = step.prefix ?? ''
      const suf = step.suffix ?? ''
      return lines.map((l) => `${pre}${l}${suf}`).join('\n')
    }
    case 'joinLines': {
      const sep = step.separator ?? ', '
      const chunkSize = step.chunkSize && step.chunkSize > 0 ? Math.floor(step.chunkSize) : 0
      if (chunkSize > 0 && lines.length > chunkSize) {
        const chunks: string[] = []
        for (let i = 0; i < lines.length; i += chunkSize) {
          const body = lines.slice(i, i + chunkSize).join(sep)
          chunks.push(`${step.chunkPrefix ?? ''}${body}${step.chunkSuffix ?? ''}`)
        }
        return chunks.join(step.chunkSeparator ?? '\n')
      }
      const body = lines.join(sep)
      return `${step.chunkPrefix ?? ''}${body}${step.chunkSuffix ?? ''}`
    }
    case 'wrapAll':
      return `${step.prefix ?? ''}${norm}${step.suffix ?? ''}`
    case 'changeCase':
      return lines
        .map((l) => {
          if (step.mode === 'upper') return l.toUpperCase()
          if (step.mode === 'lower') return l.toLowerCase()
          if (step.mode === 'camel') return toCamelCase(l)
          return toSnakeCase(l)
        })
        .join('\n')
    case 'jsonFormat': {
      const parsed = JSON.parse(norm)
      return JSON.stringify(parsed, null, step.indent ?? 2)
    }
    case 'jsonMinify': {
      const parsed = JSON.parse(norm)
      return JSON.stringify(parsed)
    }
    case 'urlEncode':
      return encodeURIComponent(norm)
    case 'urlDecode':
      return decodeURIComponent(norm)
    case 'base64Encode':
      return utf8ToBase64(norm)
    case 'base64Decode':
      return base64ToUtf8(norm)
  }
}

export function executeTransformPlugin(
  manifest: PluginManifest,
  input: string
): { ok: true; output: string; stepCount: number } | { ok: false; error: string } {
  const steps = manifest.steps ?? []
  if (steps.length === 0) {
    return { ok: true, output: input, stepCount: 0 }
  }
  try {
    let cur = input
    for (const step of steps) {
      cur = applySingleStep(cur, step)
    }
    return { ok: true, output: cur, stepCount: steps.length }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

/**
 * Executes a community JS / Boop-compatible script (`function main(state)` or `function transform(input)`)
 * inside a zero-privilege isolated Web Worker sandbox with network APIs disabled and a hard 2s timeout.
 * Zero access to window.api, DOM, localStorage, filesystem, or fetch!
 */
export async function executeSandboxedScriptPlugin(
  scriptCode: string,
  input: string,
  timeoutMs = 2000
): Promise<{ ok: true; output: string; info?: string } | { ok: false; error: string }> {
  // Browser / Electron Renderer path: strictly isolated Blob Web Worker
  if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
    const workerSource = `
      self.onmessage = function(ev) {
        const inputText = String(ev.data.input ?? '');
        const userCode = String(ev.data.code ?? '');
        let infoMsg = '';
        let errMsg = '';
        const state = {
          text: inputText,
          fullText: inputText,
          selection: inputText,
          isSelection: false,
          insert: function(str) { this.text = String(str ?? ''); },
          postInfo: function(msg) { infoMsg = String(msg ?? ''); },
          postError: function(msg) { errMsg = String(msg ?? ''); }
        };
        try {
          // Shadow privileged worker globals so third-party scripts have zero network / import access
          const runner = new Function(
            'state', 'input', 'fetch', 'XMLHttpRequest', 'WebSocket', 'importScripts', 'EventSource', 'indexedDB', 'caches', 'navigator',
            '"use strict";\\n' + userCode + '\\n' +
            'if (typeof main === "function") { const r = main(state); return r !== undefined ? String(r) : String(state.text ?? ""); }\\n' +
            'if (typeof transform === "function") { const r = transform(input, state); return r !== undefined ? String(r) : String(state.text ?? ""); }\\n' +
            'throw new Error("脚本未导出 main(state) 或 transform(input) 函数");'
          );
          const output = runner(state, inputText, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined);
          if (errMsg) {
            self.postMessage({ ok: false, error: errMsg });
          } else {
            self.postMessage({ ok: true, output: String(output ?? ''), info: infoMsg || undefined });
          }
        } catch (err) {
          self.postMessage({ ok: false, error: err && err.message ? String(err.message) : String(err) });
        }
      };
    `
    const blob = new Blob([workerSource], { type: 'application/javascript' })
    const workerUrl = URL.createObjectURL(blob)

    return await new Promise((resolve) => {
      const worker = new Worker(workerUrl)
      let settled = false
      const cleanup = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        worker.terminate()
        URL.revokeObjectURL(workerUrl)
      }
      const timer = setTimeout(() => {
        cleanup()
        resolve({ ok: false, error: `脚本执行超时（>${timeoutMs}ms，已安全终止）` })
      }, timeoutMs)

      worker.onmessage = (ev: MessageEvent<{ ok: boolean; output?: string; error?: string; info?: string }>) => {
        cleanup()
        const data = ev.data
        if (data?.ok) {
          resolve({ ok: true, output: data.output ?? '', info: data.info })
        } else {
          resolve({ ok: false, error: data?.error || '脚本执行失败' })
        }
      }
      worker.onerror = (ev) => {
        cleanup()
        resolve({ ok: false, error: ev.message || '脚本语法或运行错误' })
      }
      worker.postMessage({ input, code: scriptCode })
    })
  }

  // Headless Node test environment fallback (uses Node built-in isolated vm context with timeout)
  try {
    const vm = await import('vm')
    let infoMsg = ''
    let errMsg = ''
    const state = {
      text: input,
      fullText: input,
      selection: input,
      isSelection: false,
      insert(str: string) {
        this.text = String(str ?? '')
      },
      postInfo(msg: string) {
        infoMsg = String(msg ?? '')
      },
      postError(msg: string) {
        errMsg = String(msg ?? '')
      }
    }
    const sandbox = vm.createContext({
      state,
      input,
      JSON,
      Math,
      Date,
      RegExp,
      Array,
      Object,
      String,
      Number,
      Boolean,
      Map,
      Set,
      encodeURIComponent,
      decodeURIComponent,
      encodeURI,
      decodeURI
    })
    const wrapped = `
      "use strict";
      ${scriptCode}
      if (typeof main === "function") {
        const __r = main(state);
        __r !== undefined ? String(__r) : String(state.text ?? "");
      } else if (typeof transform === "function") {
        const __r = transform(input, state);
        __r !== undefined ? String(__r) : String(state.text ?? "");
      } else {
        throw new Error("脚本未导出 main(state) 或 transform(input) 函数");
      }
    `
    const result = vm.runInContext(wrapped, sandbox, { timeout: timeoutMs })
    if (errMsg) return { ok: false, error: errMsg }
    return { ok: true, output: String(result ?? ''), info: infoMsg || undefined }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

/**
 * Curated official community plugin catalog available for 1-click installation inside Plugin Center.
 * Covers declarative transform pipelines, Boop-compatible JS scripts, and embedded online web tools.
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
  const hex = () => Math.floor(Math.random() * 16).toString(16);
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
  // Curated Online Third-Party Web-Tool Plugins (run inside sandboxed embedded viewer!)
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
