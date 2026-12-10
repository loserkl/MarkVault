import { Table, TableView } from '@tiptap/extension-table'
import type { Node } from '@tiptap/pm/model'
import { TABLE_COLUMN_MIN, tableAlignment } from '@shared/tableLayout'

/**
 * ProseMirror 自定义表格视图与列宽/对齐扩展类。
 * 作者：Xuesong Tang
 */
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
  },
  addProseMirrorPlugins() {
    const plugins = this.parent?.() ?? []
    // Guard prosemirror-tables columnResizing mousemove: bail instantly outside table cells
    // and coalesce inside-cell hover checks to 1 rAF per frame instead of synchronous getBoundingClientRect() per pixel.
    for (const plugin of plugins) {
      const domEvents = plugin.props?.handleDOMEvents
      const origMouseMove = domEvents?.mousemove
      if (!origMouseMove) continue
      let rafId: number | null = null
      let pendingView: Parameters<typeof origMouseMove>[0] | null = null
      let pendingEvent: MouseEvent | null = null
      domEvents.mousemove = (view, event) => {
        if (event.buttons !== 0) return false
        const target = event.target
        if (!(target instanceof Element) || !target.closest('td, th')) {
          if (rafId !== null) {
            window.cancelAnimationFrame(rafId)
            rafId = null
            pendingView = null
            pendingEvent = null
          }
          const st = plugin.getState(view.state) as { activeHandle?: number } | undefined
          if ((st && typeof st.activeHandle === 'number' && st.activeHandle > -1) || view.dom.classList.contains('resize-cursor')) {
            origMouseMove.call(plugin, view, event)
          }
          return false
        }
        pendingView = view
        pendingEvent = event
        if (rafId !== null) return false
        rafId = window.requestAnimationFrame(() => {
          rafId = null
          const v = pendingView
          const ev = pendingEvent
          pendingView = null
          pendingEvent = null
          if (!v || !ev || v.isDestroyed) return
          origMouseMove.call(plugin, v, ev)
        })
        return false
      }
    }
    return plugins
  }
}).configure({
  resizable: true,
  cellMinWidth: TABLE_COLUMN_MIN,
  handleWidth: 6,
  View: NoteTableView
})
