import mammoth from 'mammoth'
import * as XLSX from 'xlsx'

const OFFICE_FILE_LIMIT = 16 * 1024 * 1024
const MAX_ROWS = 120_000
const MAX_CELLS = 2_400_000

function validateOfficeArchive(bytes: Uint8Array): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = view.byteLength - 22
  while (offset >= Math.max(0, view.byteLength - 65557) && view.getUint32(offset, true) !== 0x06054b50) {
    offset--
  }
  if (offset < Math.max(0, view.byteLength - 65557)) {
    throw new Error('Office 文件损坏或不受支持')
  }
  const count = view.getUint16(offset + 10, true)
  const centralSize = view.getUint32(offset + 12, true)
  let entry = view.getUint32(offset + 16, true)
  const end = entry + centralSize
  if (count > 4096 || end > offset || entry > offset) {
    throw new Error('Office 文件包含过多内容或已损坏')
  }
  let total = 0
  for (let index = 0; index < count; index++) {
    if (entry + 46 > end || view.getUint32(entry, true) !== 0x02014b50) {
      throw new Error('Office 文件目录损坏')
    }
    const size = view.getUint32(entry + 24, true)
    total += size
    if (size > 64 * 1024 * 1024 || total > 96 * 1024 * 1024) {
      throw new Error('Office 文档解压体积过大，请分批处理')
    }
    entry += 46 + view.getUint16(entry + 28, true) + view.getUint16(entry + 30, true) + view.getUint16(entry + 32, true)
  }
  if (entry !== end) {
    throw new Error('Office 文件目录损坏')
  }
}

function toUint8Array(input: unknown): Uint8Array {
  if (input instanceof Uint8Array) return input
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  }
  if (input instanceof ArrayBuffer) return new Uint8Array(input)
  throw new Error('文件内容格式无效')
}

export function parseExcelForWorkbench(
  rawBytes: Uint8Array | ArrayBuffer,
  fileName: string,
  sheetIndex = 0
): { rows: string[][]; sheetName: string; sheets: string[] } {
  const bytes = toUint8Array(rawBytes)
  if (bytes.byteLength > OFFICE_FILE_LIMIT) {
    throw new Error('Excel 文件超过 16 MiB 上限')
  }
  const safeName = typeof fileName === 'string' ? fileName : ''
  const ext = safeName.toLowerCase().split('.').pop()
  if (ext === 'xlsx') {
    validateOfficeArchive(bytes)
  }
  const workbook = XLSX.read(bytes, {
    type: 'array',
    sheetRows: MAX_ROWS + 2,
    cellHTML: false,
    cellFormula: false
  })
  const requestedIdx = Number.isInteger(sheetIndex) ? sheetIndex : 0
  const safeIdx = Math.max(0, Math.min(requestedIdx, workbook.SheetNames.length - 1))
  const sheetName = workbook.SheetNames[safeIdx]
  const sheet = workbook.Sheets[sheetName]
  if (!sheet) {
    throw new Error('Excel 工作簿为空')
  }
  const range = sheet['!fullref'] ?? sheet['!ref']
  if (range) {
    const dimensions = XLSX.utils.decode_range(range)
    const rowCount = dimensions.e.r - dimensions.s.r + 1
    const colCount = dimensions.e.c - dimensions.s.c + 1
    if (rowCount > MAX_ROWS + 1 || rowCount * colCount > MAX_CELLS) {
      throw new Error('Excel 工作表过大，请分批处理')
    }
  }
  const rows = XLSX.utils.sheet_to_json<string[]>(sheet, {
    header: 1,
    raw: false,
    defval: '',
    blankrows: false
  })
  return { rows, sheetName, sheets: workbook.SheetNames }
}

export function buildExcelForWorkbench(rows: string[][], sheetName = '数据'): Uint8Array {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('没有可以导出的表格数据')
  }
  if (rows.length > MAX_ROWS + 1) {
    throw new Error('表格过大，请分批处理')
  }
  let cells = 0
  for (const row of rows) {
    if (!Array.isArray(row)) throw new Error('表格数据格式无效')
    cells += row.length
    if (cells > MAX_CELLS) throw new Error('输出表格过大，请分批处理')
  }
  const safeSheetName =
    (typeof sheetName === 'string' ? sheetName : '')
      .replace(/[\\/:*?[\]]+/g, '_')
      .trim()
      .slice(0, 31) || '数据'
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), safeSheetName)
  const buf = XLSX.write(workbook, {
    bookType: 'xlsx',
    type: 'buffer',
    compression: true
  }) as Buffer
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
}

export async function extractDocxTextForWorkbench(
  rawBytes: Uint8Array | ArrayBuffer
): Promise<string> {
  const bytes = toUint8Array(rawBytes)
  if (bytes.byteLength > OFFICE_FILE_LIMIT) {
    throw new Error('Word 文件超过 8 MiB 上限')
  }
  validateOfficeArchive(bytes)
  const result = await mammoth.extractRawText({ buffer: Buffer.from(bytes) })
  return result.value
}
