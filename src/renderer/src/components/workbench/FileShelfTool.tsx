import { Inbox } from 'lucide-react'
import { WorkbenchLayout, type WorkbenchToolProps } from './WorkbenchLayout'
import ShelfWindow from '../shelf/ShelfWindow'

export default function FileShelfTool(tool: WorkbenchToolProps) {
  return (
    <WorkbenchLayout {...tool} title="文件中转站" flush icon={<Inbox size={17} />}>
      <ShelfWindow tool={tool} />
    </WorkbenchLayout>
  )
}
