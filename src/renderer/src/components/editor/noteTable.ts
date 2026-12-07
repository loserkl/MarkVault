import { Table, TableView } from '@tiptap/extension-table'
import type { Node } from '@tiptap/pm/model'
import { TABLE_COLUMN_MIN, tableAlignment } from '@shared/tableLayout'

class NoteTableView extends TableView {
  constructor(...args: ConstructorParameters<typeof TableView>) {
    super(...args)
    this.updateLayout(this.node)
  }

  update(node: Node) {
    if (!super.update(node)) return false
    this.updateLayout(node)
    return true
  }

  private updateLayout(node: Node) {
    let hasWidths = false
    node.firstChild?.forEach((cell) => {
      if (cell.attrs.colwidth?.some((width: number) => width > 0)) hasWidths = true
    })
    this.table.toggleAttribute('data-mv-table-widths', hasWidths)
  }
}

export const NoteTable = Table.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      tablePosition: {
        default: null,
        parseHTML: (element: HTMLElement) => tableAlignment(element.getAttribute('data-mv-table-position')),
        renderHTML: (attrs) => attrs.tablePosition ? { 'data-mv-table-position': attrs.tablePosition } : {}
      }
    }
  }
}).configure({
  resizable: true,
  cellMinWidth: TABLE_COLUMN_MIN,
  handleWidth: 6,
  View: NoteTableView
})
