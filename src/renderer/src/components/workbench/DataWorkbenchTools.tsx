// 按插件 ID 延迟加载界面，打开一个工具时只加载对应代码。
import React, { Suspense } from 'react'
import { LaunchLoadingOverlay } from '../../ui'
import type { WorkbenchToolProps } from './WorkbenchLayout'

const SqlWorkbenchTool = React.lazy(() => import('./SqlWorkbenchTool'))
const LogAnalyzerTool = React.lazy(() => import('./LogAnalyzerTool'))
const DataConverterTool = React.lazy(() => import('./DataConverterTool'))
const DataCompareTool = React.lazy(() => import('./DataCompareTool'))
const CronTool = React.lazy(() => import('./CronTool'))
const DocumentDiffTool = React.lazy(() => import('./DocumentDiffTool'))
const PasswordCryptoTool = React.lazy(() => import('./PasswordCryptoTool'))
const ColorStudioTool = React.lazy(() => import('./ColorStudioTool'))
const TextStudioTool = React.lazy(() => import('./TextStudioTool'))
const CalcConverterTool = React.lazy(() => import('./CalcConverterTool'))
const CodeGenTool = React.lazy(() => import('./CodeGenTool'))
const ImageStudioTool = React.lazy(() => import('./ImageStudioTool'))
const RegexLabTool = React.lazy(() => import('./RegexLabTool'))
const NetUrlStudioTool = React.lazy(() => import('./NetUrlStudioTool'))
const JsonExtractTool = React.lazy(() => import('./JsonExtractTool'))
const TablePasteTool = React.lazy(() => import('./TablePasteTool'))
const ImageStitchTool = React.lazy(() => import('./ImageStitchTool'))
const RichPasteTool = React.lazy(() => import('./RichPasteTool'))
const TextRedactTool = React.lazy(() => import('./TextRedactTool'))
const ScratchNoteTool = React.lazy(() => import('./ScratchNoteTool'))
const TextCountTool = React.lazy(() => import('./TextCountTool'))
const ListReconcileTool = React.lazy(() => import('./ListReconcileTool'))
const AmountTaxTool = React.lazy(() => import('./AmountTaxTool'))
const FileHashTool = React.lazy(() => import('./FileHashTool'))
const PomodoroFocusTool = React.lazy(() => import('./PomodoroFocusTool'))
const ChineseTypographyTool = React.lazy(() => import('./ChineseTypographyTool'))
const MarkdownExtractTool = React.lazy(() => import('./MarkdownExtractTool'))
const JwtInspectorTool = React.lazy(() => import('./JwtInspectorTool'))
const UuidMockTool = React.lazy(() => import('./UuidMockTool'))

export default function DataWorkbenchTools(props: WorkbenchToolProps) {
  const renderTool = () => {
    switch (props.pluginId) {
      case 'builtin.sql-workbench':
        return <SqlWorkbenchTool {...props} />
      case 'builtin.log-analyzer':
        return <LogAnalyzerTool {...props} />
      case 'builtin.data-converter':
        return <DataConverterTool {...props} />
      case 'builtin.data-compare':
        return <DataCompareTool {...props} />
      case 'builtin.cron-tool':
        return <CronTool {...props} />
      case 'builtin.document-diff':
        return <DocumentDiffTool {...props} />
      case 'builtin.password-crypto':
        return <PasswordCryptoTool {...props} />
      case 'builtin.color-studio':
        return <ColorStudioTool {...props} />
      case 'builtin.text-studio':
        return <TextStudioTool {...props} />
      case 'builtin.calc-converter':
        return <CalcConverterTool {...props} />
      case 'builtin.code-gen':
        return <CodeGenTool {...props} />
      case 'builtin.image-studio':
        return <ImageStudioTool {...props} />
      case 'builtin.regex-lab':
        return <RegexLabTool {...props} />
      case 'builtin.net-url-studio':
        return <NetUrlStudioTool {...props} />
      case 'builtin.json-extract':
        return <JsonExtractTool {...props} />
      case 'builtin.table-paste':
        return <TablePasteTool {...props} />
      case 'builtin.image-stitch':
        return <ImageStitchTool {...props} />
      case 'builtin.rich-paste':
        return <RichPasteTool {...props} />
      case 'builtin.text-redact':
        return <TextRedactTool {...props} />
      case 'builtin.scratch-note':
        return <ScratchNoteTool {...props} />
      case 'builtin.text-count':
        return <TextCountTool {...props} />
      case 'builtin.list-reconcile':
        return <ListReconcileTool {...props} />
      case 'builtin.amount-tax':
        return <AmountTaxTool {...props} />
      case 'builtin.file-hash':
        return <FileHashTool {...props} />
      case 'builtin.pomodoro-focus':
        return <PomodoroFocusTool {...props} />
      case 'builtin.chinese-typography':
        return <ChineseTypographyTool {...props} />
      case 'builtin.link-extract':
      case 'builtin.task-filter':
        return <MarkdownExtractTool {...props} />
      case 'builtin.jwt-inspector':
        return <JwtInspectorTool {...props} />
      case 'builtin.uuid-mock':
        return <UuidMockTool {...props} />
      default:
        return null
    }
  }

  return (
    <Suspense fallback={<LaunchLoadingOverlay title="数据工作台" subtitle="正在加载工具模块…" delayMs={80} />}>
      {renderTool()}
    </Suspense>
  )
}
