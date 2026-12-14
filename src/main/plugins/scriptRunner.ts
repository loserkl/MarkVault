import { Worker } from 'worker_threads'

export type SandboxedScriptResult =
  | { ok: true; output: string; info?: string; meta?: Record<string, unknown> }
  | { ok: false; error: string; meta?: Record<string, unknown> }

interface WorkerRunRequest {
  id: number
  code: string
  input: string
  timeoutMs: number
  maxOutputChars: number
}

interface WorkerRunResponse {
  id: number
  ok: boolean
  output?: string
  info?: string
  error?: string
  meta?: Record<string, unknown>
}

const MAX_OUTPUT_CHARS = 2 * 1024 * 1024 // 2M chars hard cap to prevent OOM IPC clones
const DEFAULT_IDLE_TERMINATE_MS = 60_000

/**
 * Self-contained inline worker executed in a dedicated Node worker_threads V8 isolate.
 * Each user script runs inside a fresh `vm.createContext` with ZERO Node/Electron/network/fs
 * globals and a hard V8 execution timeout so infinite loops or runaway allocations are terminated cleanly.
 */
const INLINE_SCRIPT_WORKER_SOURCE = `
'use strict';
const { parentPort } = require('worker_threads');
const vm = require('vm');

if (!parentPort) {
  process.exit(1);
}

// Cache compiled vm.Script bytecode (LRU 16) while still executing every run inside
// a brand-new zero-privilege vm.createContext sandbox.
const COMPILED_SCRIPT_CACHE = new Map();
const MAX_COMPILED_SCRIPTS = 16;

function getCompiledScript(codeStr) {
  let cached = COMPILED_SCRIPT_CACHE.get(codeStr);
  if (cached) {
    COMPILED_SCRIPT_CACHE.delete(codeStr);
    COMPILED_SCRIPT_CACHE.set(codeStr, cached);
    return cached;
  }
  const wrapped =
    '"use strict";\\n' +
    'const __mv_Str = String;\\n' +
    'const __mv_input = __mv_Str(__mv_raw_input);\\n' +
    'let __mv_info = "";\\n' +
    'let __mv_err = "";\\n' +
    'let __mv_meta = "";\\n' +
    'const __mv_state = {\\n' +
    '  text: __mv_input,\\n' +
    '  fullText: __mv_input,\\n' +
    '  selection: __mv_input,\\n' +
    '  isSelection: false,\\n' +
    '  insert(str) { this.text = __mv_Str(str ?? ""); },\\n' +
    '  postInfo(msg) { __mv_info = __mv_Str(msg ?? "").slice(0, 500); },\\n' +
    '  postError(msg) { __mv_err = __mv_Str(msg ?? "").slice(0, 1000); },\\n' +
    '  postMeta(payload) {\\n' +
    '    try {\\n' +
    '      const s = typeof payload === "string" ? payload : JSON.stringify(payload);\\n' +
    '      if (typeof s === "string" && s.length <= 524288) __mv_meta = s;\\n' +
    '    } catch { /* ignore invalid meta */ }\\n' +
    '  }\\n' +
    '};\\n' +
    codeStr +
    '\\nlet __mv_out = "";\\n' +
    'if (typeof main === "function") {\\n' +
    '  const __mv_r = main(__mv_state);\\n' +
    '  __mv_out = __mv_r !== undefined ? __mv_Str(__mv_r) : __mv_Str(__mv_state.text ?? "");\\n' +
    '} else if (typeof transform === "function") {\\n' +
    '  const __mv_r = transform(__mv_input, __mv_state);\\n' +
    '  __mv_out = __mv_r !== undefined ? __mv_Str(__mv_r) : __mv_Str(__mv_state.text ?? "");\\n' +
    '} else {\\n' +
    '  throw new Error("脚本未导出 main(state) 或 transform(input) 函数");\\n' +
    '}\\n' +
    'const __mv_o = __mv_Str(__mv_out);\\n' +
    'const __mv_i = __mv_Str(__mv_info);\\n' +
    'const __mv_e = __mv_Str(__mv_err);\\n' +
    'const __mv_m = __mv_Str(__mv_meta);\\n' +
    '__mv_o.length + ":" + __mv_o + ":" + __mv_i.length + ":" + __mv_i + ":" + __mv_e.length + ":" + __mv_e + ":" + __mv_m.length + ":" + __mv_m;';

  cached = new vm.Script(wrapped);
  COMPILED_SCRIPT_CACHE.set(codeStr, cached);
  if (COMPILED_SCRIPT_CACHE.size > MAX_COMPILED_SCRIPTS) {
    const oldestKey = COMPILED_SCRIPT_CACHE.keys().next().value;
    if (oldestKey !== undefined) COMPILED_SCRIPT_CACHE.delete(oldestKey);
  }
  return cached;
}

parentPort.on('message', (req) => {
  const { id, code, input, timeoutMs, maxOutputChars } = req;
  const inputText = String(input ?? '');

  try {
    // Only primitive data crosses into the guest V8 context (zero host objects/functions/prototypes),
    // preventing host-Function prototype escapes like state.insert.constructor('return process')().
    const ctxObj = Object.create(null);
    ctxObj.__mv_raw_input = inputText;
    const sandbox = vm.createContext(ctxObj, {
      codeGeneration: { strings: false, wasm: false },
      microtaskMode: 'afterEvaluate'
    });

    const compiled = getCompiledScript(String(code ?? ''));
    const encoded = compiled.runInContext(sandbox, {
      timeout: Math.max(50, Math.min(10000, Number(timeoutMs) || 2000)),
      breakOnSigint: true
    });

    if (typeof encoded !== 'string') {
      parentPort.postMessage({ id, ok: false, error: '脚本返回结果异常' });
      return;
    }

    const decodeField = (src, pos) => {
      const colon = src.indexOf(':', pos);
      if (colon < 0) throw new Error('脚本结果解码失败');
      const len = Number(src.slice(pos, colon));
      if (!Number.isInteger(len) || len < 0) throw new Error('脚本结果解码失败');
      const start = colon + 1;
      const val = src.slice(start, start + len);
      return { val, next: start + len + 1 };
    };

    const f1 = decodeField(encoded, 0);
    const f2 = decodeField(encoded, f1.next);
    const f3 = decodeField(encoded, f2.next);
    let meta;
    if (f3.next < encoded.length) {
      const f4 = decodeField(encoded, f3.next);
      if (f4.val) {
        try {
          const parsedMeta = JSON.parse(f4.val);
          if (parsedMeta && typeof parsedMeta === 'object' && !Array.isArray(parsedMeta)) {
            meta = parsedMeta;
          }
        } catch {
          // ignore malformed meta payload
        }
      }
    }

    if (f3.val) {
      parentPort.postMessage({ id, ok: false, error: f3.val, meta });
      return;
    }

    const output = f1.val;
    if (output.length > maxOutputChars) {
      parentPort.postMessage({
        id,
        ok: false,
        error: '脚本输出内容超过最大安全上限（2M 字符）'
      });
      return;
    }

    parentPort.postMessage({ id, ok: true, output, info: f2.val || undefined, meta });
  } catch (err) {
    let msg = '脚本执行异常';
    try {
      if (typeof err === 'string') {
        msg = err;
      } else if (err && typeof err === 'object') {
        const desc = Object.getOwnPropertyDescriptor(err, 'message');
        if (desc && typeof desc.value === 'string' && desc.value) {
          msg = desc.value;
        } else if (err instanceof Error && typeof err.message === 'string') {
          msg = err.message;
        }
      }
    } catch {
      msg = '脚本执行异常';
    }
    parentPort.postMessage({ id, ok: false, error: msg.slice(0, 1000) });
  }
});
`

interface ActiveJob {
  id: number
  runKey?: string
  resolve: (res: SandboxedScriptResult) => void
  timer: ReturnType<typeof setTimeout>
}

/**
 * Reusable, zero-privilege Boop/JS script sandbox runner in the main process:
 * - Reuses a single lightweight worker_threads isolate across consecutive keystrokes (no thread storm)
 * - Immediately terminates the worker if a run is cancelled, superseded by a newer keystroke, or exceeds timeout
 * - Auto-terminates after 30s idle (or immediately on MemoryManager release) so idle RAM cost is 0 MB
 *
 * 作者：Xuesong Tang
 */
export class PluginScriptRunner {
  private worker: Worker | null = null
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private idleTerminateMs = DEFAULT_IDLE_TERMINATE_MS
  private activeJob: ActiveJob | null = null
  private seq = 0

  public isWorkerAlive(): boolean {
    return this.worker !== null
  }

  public setIdleTerminateMs(ms: number): void {
    this.idleTerminateMs = Math.max(5_000, Math.min(5 * 60_000, Math.round(ms)))
    if (this.worker && !this.activeJob) {
      this.scheduleIdleTerminate()
    }
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer)
      this.idleTimer = null
    }
  }

  private scheduleIdleTerminate(): void {
    this.clearIdleTimer()
    if (!this.worker || this.activeJob) return
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      void this.disposeIfIdle()
    }, this.idleTerminateMs)
  }

  private terminateWorker(): void {
    this.clearIdleTimer()
    const w = this.worker
    this.worker = null
    if (w) {
      void w.terminate().catch(() => undefined)
    }
  }

  private ensureWorker(): Worker {
    this.clearIdleTimer()
    if (this.worker) return this.worker

    const w = new Worker(INLINE_SCRIPT_WORKER_SOURCE, {
      eval: true,
      resourceLimits: {
        maxOldGenerationSizeMb: 64,
        maxYoungGenerationSizeMb: 16
      }
    })

    w.on('message', (msg: WorkerRunResponse) => {
      if (this.worker !== w) return
      const job = this.activeJob
      if (!job || job.id !== msg.id) return
      this.activeJob = null
      clearTimeout(job.timer)
      if (msg.ok) {
        job.resolve({ ok: true, output: msg.output ?? '', info: msg.info, meta: msg.meta })
      } else {
        job.resolve({ ok: false, error: msg.error || '脚本执行失败', meta: msg.meta })
      }
      this.scheduleIdleTerminate()
    })

    w.on('error', (err) => {
      if (this.worker !== w) return
      this.worker = null
      const job = this.activeJob
      if (job) {
        this.activeJob = null
        clearTimeout(job.timer)
        job.resolve({
          ok: false,
          error: err instanceof Error ? err.message : String(err)
        })
      }
    })

    w.on('exit', () => {
      if (this.worker !== w) return
      this.worker = null
      const job = this.activeJob
      if (job) {
        this.activeJob = null
        clearTimeout(job.timer)
        job.resolve({ ok: false, error: '脚本沙箱已终止' })
      }
    })

    this.worker = w
    return w
  }

  public cancel(runKey?: string): boolean {
    const job = this.activeJob
    if (!job) return false
    if (runKey && job.runKey && job.runKey !== runKey) return false
    this.activeJob = null
    clearTimeout(job.timer)
    // Terminate running worker immediately so runaway/infinite-loop scripts stop burning CPU
    this.terminateWorker()
    job.resolve({ ok: false, error: '已取消脚本执行' })
    return true
  }

  public run(
    scriptCode: string,
    input: string,
    timeoutMs = 2000,
    runKey?: string
  ): Promise<SandboxedScriptResult> {
    if (!scriptCode || scriptCode.length > 128 * 1024) {
      return Promise.resolve({ ok: false, error: '脚本内容为空或超过 128 KB 限制' })
    }
    if (input.length > 2 * 1024 * 1024) {
      return Promise.resolve({ ok: false, error: '输入文本超过 2M 字符安全限制' })
    }

    // Cancel any previous in-flight run so rapid typing never spawns a worker storm
    if (this.activeJob) {
      this.cancel()
    }

    const clampedTimeout = Math.max(50, Math.min(10_000, Math.floor(timeoutMs || 2000)))
    const id = ++this.seq
    const w = this.ensureWorker()

    return new Promise<SandboxedScriptResult>((resolve) => {
      const timer = setTimeout(() => {
        if (this.activeJob?.id !== id) return
        this.activeJob = null
        this.terminateWorker()
        resolve({ ok: false, error: `脚本执行超时（>${clampedTimeout}ms，已安全终止）` })
      }, clampedTimeout + 80)

      this.activeJob = { id, runKey, resolve, timer }
      const req: WorkerRunRequest = {
        id,
        code: scriptCode,
        input,
        timeoutMs: clampedTimeout,
        maxOutputChars: MAX_OUTPUT_CHARS
      }
      try {
        w.postMessage(req)
      } catch (err) {
        if (this.activeJob?.id === id) {
          this.activeJob = null
          clearTimeout(timer)
          this.terminateWorker()
          resolve({
            ok: false,
            error: err instanceof Error ? err.message : String(err)
          })
        }
      }
    })
  }

  public async disposeIfIdle(): Promise<boolean> {
    if (!this.worker || this.activeJob) return false
    this.clearIdleTimer()
    const w = this.worker
    this.worker = null
    await w.terminate().catch(() => undefined)
    return true
  }

  public async dispose(): Promise<void> {
    if (this.activeJob) {
      this.cancel()
    }
    this.clearIdleTimer()
    const w = this.worker
    this.worker = null
    if (w) {
      await w.terminate().catch(() => undefined)
    }
  }
}
