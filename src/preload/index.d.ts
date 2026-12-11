// 渲染端的 window.api 类型直接来自 preload 暴露的接口。
import type { MarkVaultApi } from './index'

declare global {
  interface Window {
    api: MarkVaultApi
  }
}
