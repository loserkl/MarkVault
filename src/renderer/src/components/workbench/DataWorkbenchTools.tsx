import React, { Suspense } from 'react'
import { LaunchLoadingOverlay } from '../../ui'
import type { WorkbenchToolProps } from './WorkbenchLayout'

const SqlWorkbenchTool = React.lazy(() => import('./SqlWorkbenchTool'))
const LogAnalyzerTool = React.lazy(() => import('./LogAnalyzerTool'))
const DataConverterTool = React.lazy(() => import('./DataConverterTool'))
const DataCompareTool = React.lazy(() => import('./DataCompareTool'))
const CronTool = React.lazy(() => import('./CronTool'))
const DocumentDiffTool = React.lazy(() => import('./DocumentDiffTool'))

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
