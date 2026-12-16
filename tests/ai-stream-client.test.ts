import { afterEach, describe, expect, it, vi } from 'vitest'
import { runAiStream } from '../src/renderer/src/services/ai/aiClient'

afterEach(() => vi.unstubAllGlobals())

describe('renderer AI stream lifecycle', () => {
  it('reports an unavailable bridge to both the composer and its awaiting caller', async () => {
    const onError = vi.fn()
    vi.stubGlobal('window', { api: {} })
    const stream = runAiStream({ messages: [], handlers: { onError } })
    await expect(stream.promise).rejects.toThrow('AI 接口尚未就绪')
    expect(onError).toHaveBeenCalledOnce()
  })

  it('settles an aborted request and ignores a later IPC startup failure', async () => {
    const onError = vi.fn()
    const unsubscribe = vi.fn()
    const abortAiChat = vi.fn(async () => true)
    let failStartup!: (err: Error) => void
    vi.stubGlobal('window', { api: {
      onAiStreamEvent: () => unsubscribe,
      runAiStream: () => new Promise((_resolve, reject) => { failStartup = reject }),
      abortAiChat
    } })
    const stream = runAiStream({ messages: [], handlers: { onError } })
    stream.abort()
    stream.abort()
    failStartup(new Error('IPC closed'))
    await expect(stream.promise).rejects.toMatchObject({ name: 'AbortError' })
    expect(abortAiChat).toHaveBeenCalledExactlyOnceWith(stream.requestId)
    expect(unsubscribe).toHaveBeenCalledOnce()
    expect(onError).not.toHaveBeenCalled()
  })
})
