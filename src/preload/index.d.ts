import type { MarkVaultApi } from './index'

declare global {
  interface Window {
    api: MarkVaultApi
  }
}
