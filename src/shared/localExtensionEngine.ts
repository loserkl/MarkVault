import type { LocalExtExecutionResult, LocalExtOptions } from './localExtTypes'
import {
  generateUuidBatch,
  runBase64Decode,
  runBase64Encode,
  runCamelToSnake,
  runCronOffline,
  runExcelTwoColCase,
  runJsonToJavaTs,
  runJwtDecoder,
  runLineDedupeSort,
  runLinesToTodo,
  runLogExtractIds,
  runSnakeToCamel,
  runSqlFormatter,
  runUrlDecode,
  runUuidBatch
} from './localExtPartA'
import {
  runColorConverter,
  runCurlParser,
  runDdlDictTable,
  runEnvJsonConvert,
  runListSetCompare,
  runLogTimestampHuman,
  runMybatisSqlStitcher,
  runNumberBatchStats,
  runPropsYamlBridge,
  runQueryJsonBridge,
  runRmbInvoiceConvert,
  runStacktraceCleaner,
  runTextStatsClean,
  runXmlFormatter
} from './localExtPartB'

export type {
  LocalExtBadge,
  LocalExtConflict,
  LocalExtExecutionResult,
  LocalExtOptions,
  LocalExtTableRow,
  LocalExtView
} from './localExtTypes'
export { generateUuidBatch }

export const WAVE_B_OFFICIAL_EXT_IDS = [
  'ext.json-to-java-ts',
  'ext.excel-two-col-case',
  'ext.uuid-batch',
  'ext.log-extract-ids',
  'ext.line-dedupe-sort',
  'ext.snake-to-camel',
  'ext.camel-to-snake',
  'ext.base64-encode',
  'ext.base64-decode',
  'ext.url-decode',
  'ext.lines-to-todo',
  'ext.jwt-decoder',
  'ext.cron-offline',
  'ext.sql-formatter',
  'ext.list-set-compare',
  'ext.curl-parser',
  'ext.color-converter',
  'ext.xml-formatter',
  'ext.env-json-convert',
  'ext.text-stats-clean',
  'ext.mybatis-sql-stitcher',
  'ext.ddl-dict-table',
  'ext.query-json-bridge',
  'ext.props-yaml-bridge',
  'ext.number-batch-stats',
  'ext.log-timestamp-human',
  'ext.stacktrace-cleaner',
  'ext.rmb-invoice-convert'
] as const

const WAVE_B_SET = new Set<string>(WAVE_B_OFFICIAL_EXT_IDS)

export function getCanonicalOfficialExtId(pluginId: string): string {
  return pluginId.endsWith('.official') ? pluginId.slice(0, -'.official'.length) : pluginId
}

export function isWaveBOfficialExtId(pluginId: string): boolean {
  return WAVE_B_SET.has(getCanonicalOfficialExtId(pluginId))
}

export function runWaveBOfficialExtension(
  pluginId: string,
  input: string,
  opts: LocalExtOptions = {}
): LocalExtExecutionResult | null {
  const id = getCanonicalOfficialExtId(pluginId)
  switch (id) {
    case 'ext.json-to-java-ts':
      return runJsonToJavaTs(input)
    case 'ext.excel-two-col-case':
      return runExcelTwoColCase(input, opts)
    case 'ext.uuid-batch':
      return runUuidBatch(input, opts)
    case 'ext.log-extract-ids':
      return runLogExtractIds(input)
    case 'ext.line-dedupe-sort':
      return runLineDedupeSort(input, opts)
    case 'ext.snake-to-camel':
      return runSnakeToCamel(input, opts)
    case 'ext.camel-to-snake':
      return runCamelToSnake(input)
    case 'ext.base64-encode':
      return runBase64Encode(input)
    case 'ext.base64-decode':
      return runBase64Decode(input)
    case 'ext.url-decode':
      return runUrlDecode(input, opts)
    case 'ext.lines-to-todo':
      return runLinesToTodo(input, opts)
    case 'ext.jwt-decoder':
      return runJwtDecoder(input, opts)
    case 'ext.cron-offline':
      return runCronOffline(input, opts)
    case 'ext.sql-formatter':
      return runSqlFormatter(input)
    case 'ext.list-set-compare':
      return runListSetCompare(input, opts)
    case 'ext.curl-parser':
      return runCurlParser(input, opts)
    case 'ext.color-converter':
      return runColorConverter(input)
    case 'ext.xml-formatter':
      return runXmlFormatter(input, opts)
    case 'ext.env-json-convert':
      return runEnvJsonConvert(input, opts)
    case 'ext.text-stats-clean':
      return runTextStatsClean(input)
    case 'ext.mybatis-sql-stitcher':
      return runMybatisSqlStitcher(input)
    case 'ext.ddl-dict-table':
      return runDdlDictTable(input)
    case 'ext.query-json-bridge':
      return runQueryJsonBridge(input)
    case 'ext.props-yaml-bridge':
      return runPropsYamlBridge(input, opts)
    case 'ext.number-batch-stats':
      return runNumberBatchStats(input, opts)
    case 'ext.log-timestamp-human':
      return runLogTimestampHuman(input, opts)
    case 'ext.stacktrace-cleaner':
      return runStacktraceCleaner(input, opts)
    case 'ext.rmb-invoice-convert':
      return runRmbInvoiceConvert(input)
    default:
      return null
  }
}
