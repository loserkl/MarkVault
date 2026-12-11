// 声明数据转换所用的 js-yaml 接口。
declare module 'js-yaml' {
  export const JSON_SCHEMA: unknown
  export function load(text: string, options?: { schema?: unknown }): unknown
  export function dump(value: unknown, options?: { noRefs?: boolean; lineWidth?: number }): string
}
