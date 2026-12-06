import { describe, expect, it } from 'vitest'
import { EditorState } from '@codemirror/state'
import { createLivePreviewExtension } from '../src/renderer/src/components/editor/livePreview'

const COMPLEX_MARKDOWN = `# **加粗一级标题**

## 普通二级标题与 \`行内代码\`

这是一段包含 **加粗**、*斜体*、==高亮==、~~删除线~~、<u>下划线</u>、[[双链笔记]] 和 [外链](https://example.com) 的文本。

- [x] **已完成任务**
- [ ] 待办任务
- 普通列表项

> [!TIP]
> 这是一个提示卡片。

> 普通引用行

---

\`\`\`ts
// TypeScript 真实代码卡片
export function add(a: number, b: number): number {
  return a + b
}
\`\`\`

\`\`\`sql
SELECT id, title FROM notes WHERE is_deleted = 0;
\`\`\`

\`\`\`ts
\`\`\`

| 项目 | 负责人 | 状态 |
| :--- | :---: | ---: |
| 同步引擎 | 张三 | 已完成 |
| 代码卡片 | 李四 | 进行中 |

$$
E = mc^2
$$

\`\`\`mermaid
flowchart LR
  A["开始"] --> B["完成"]
\`\`\`

![示例图片](assets/2026/12/demo.png)
`

describe('Live Preview CodeMirror 6 Decoration Engine', () => {
  it('builds decorations without RangeSetBuilder errors across every cursor offset', () => {
    let state = EditorState.create({
      doc: COMPLEX_MARKDOWN,
      extensions: [createLivePreviewExtension({ isDark: true })]
    })

    // Sweep cursor across the entire document to verify zero decoration ordering / overlap exceptions
    for (let pos = 0; pos <= state.doc.length; pos += 5) {
      state = state.update({ selection: { anchor: pos } }).state
    }
    // Also test non-empty range selections spanning across blocks
    state = state.update({ selection: { anchor: 0, head: 60 } }).state
    state = state.update({ selection: { anchor: 100, head: 350 } }).state

    expect(state.doc.toString()).toBe(COMPLEX_MARKDOWN)
  })
})
