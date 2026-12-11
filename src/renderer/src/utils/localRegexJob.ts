// 正则任务超时或取消时回收 Worker，防止旧任务继续占用线程。
import type { evaluateRegexLab, RegexEvalResult } from './workbenchExtras2'

type Args = Parameters<typeof evaluateRegexLab>
type Response = { id: number; result: RegexEvalResult } | { id: number; error: string }

let sharedWorker: Worker | null = null
let nextId = 1

function getWorker(): Worker {
  if (!sharedWorker) {
    sharedWorker = new Worker(new URL('../workers/regexLab.ts', import.meta.url), { type: 'module' })
  }
  return sharedWorker
}

function resetWorker() {
  if (sharedWorker) {
    sharedWorker.terminate()
    sharedWorker = null
  }
}

export function runLocalRegex(args: Args, signal: AbortSignal): Promise<RegexEvalResult> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const id = nextId++
    const worker = getWorker()
    let settled = false

    const cleanup = () => {
      window.clearTimeout(timeout)
      signal.removeEventListener('abort', onAbort)
      worker.removeEventListener('message', onMessage)
      worker.removeEventListener('error', onError)
    }

    const onAbort = () => {
      if (settled) return
      settled = true
      cleanup()
      resetWorker()
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
    }

    const timeout = window.setTimeout(() => {
      if (settled) return
      settled = true
      cleanup()
      resetWorker()
      reject(new Error('匹配超时（疑似灾难性回溯），请缩短测试文本或简化表达式'))
    }, 1500)

    const onMessage = (event: MessageEvent<Response>) => {
      if (event.data?.id !== id || settled) return
      settled = true
      cleanup()
      if ('result' in event.data) resolve(event.data.result)
      else reject(new Error(event.data.error))
    }

    const onError = () => {
      if (settled) return
      settled = true
      cleanup()
      resetWorker()
      reject(new Error('正则工具运行失败'))
    }

    signal.addEventListener('abort', onAbort, { once: true })
    worker.addEventListener('message', onMessage)
    worker.addEventListener('error', onError)
    worker.postMessage({ id, args })
  })
}
