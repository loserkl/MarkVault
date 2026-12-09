import { evaluateRegexLab } from '../utils/workbenchExtras2'

type Request = { id: number; args: Parameters<typeof evaluateRegexLab> }

self.onmessage = (event: MessageEvent<Request>) => {
  const { id, args } = event.data
  try {
    self.postMessage({ id, result: evaluateRegexLab(...args) })
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : '计算失败' })
  }
}
