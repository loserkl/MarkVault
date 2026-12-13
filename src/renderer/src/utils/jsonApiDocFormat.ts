export type ApiContractRequired = '待确认' | '必填' | '选填'

export interface JsonApiDocField {
  path: string
  typeName: string
  presentCount: number
  totalCount: number
  occurrence: string
  required: ApiContractRequired
  sample: string
  maskedSample: string
  note: string
}

export interface JsonApiDocFieldOverride {
  required?: ApiContractRequired
  note?: string
}

function escapeMdCell(raw: string): string {
  return String(raw ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
}

export function renderJsonApiDocMarkdown(
  fields: readonly JsonApiDocField[],
  overrides: Readonly<Record<string, JsonApiDocFieldOverride>>
): string {
  const rows = [
    '| 字段路径 | 类型 | 样本出现 | 契约必填 | 示例值 | 说明 |',
    '| --- | --- | :---: | :---: | --- | --- |'
  ]
  for (const field of fields) {
    const ov = overrides[field.path]
    const req: ApiContractRequired = ov?.required ?? field.required ?? '待确认'
    const note = ov?.note !== undefined ? ov.note : field.note
    rows.push(
      `| \`${escapeMdCell(field.path)}\` | ${escapeMdCell(field.typeName)} | ${field.occurrence} | ${req} | \`${escapeMdCell(field.maskedSample)}\` | ${escapeMdCell(note)} |`
    )
  }
  return rows.join('\n')
}
