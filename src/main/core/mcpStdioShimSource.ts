/**
 * Zero-dependency Node ESM stdio MCP shim embedded directly inside `out/main/` so every
 * ~4.9 MB MarkVault hot update deploys & refreshes `~/.markvault/markvault-mcp.mjs`
 * automatically — zero `extraResources`, zero native binaries, zero full installer needed!
 *
 * Works identically via `ELECTRON_RUN_AS_NODE=1 <MarkVault binary> ~/.markvault/markvault-mcp.mjs`
 * (bundled Node v24 on macOS & Windows — users do NOT even need system Node.js!) OR plain `node`.
 */

export const MCP_STDIO_SHIM_VERSION = '1.0.0'

export const MCP_STDIO_SHIM_SOURCE = `#!/usr/bin/env node
// MarkVault Local MCP stdio Bridge v${MCP_STDIO_SHIM_VERSION}
// Auto-managed by MarkVault (safe across hot updates on macOS & Windows).
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

const BRIDGE_FILE =
  process.env.MARKVAULT_BRIDGE_FILE ||
  path.join(os.homedir(), '.markvault', 'bridge.json')

const SERVER_INFO = { name: 'markvault', version: '${MCP_STDIO_SHIM_VERSION}' }
const PROTOCOL_VERSION = '2024-11-05'

function readBridgeInfo() {
  try {
    const raw = fs.readFileSync(BRIDGE_FILE, 'utf8')
    const parsed = JSON.parse(raw)
    if (
      parsed &&
      typeof parsed.port === 'number' &&
      parsed.port >= 1 &&
      parsed.port <= 65535 &&
      typeof parsed.token === 'string' &&
      parsed.token.trim().length > 0
    ) {
      return { port: parsed.port, token: parsed.token.trim() }
    }
  } catch {
    // MarkVault not running or bridge disabled
  }
  return null
}

function writeMessage(msg, useContentLength) {
  const json = JSON.stringify(msg)
  if (useContentLength) {
    const bytes = Buffer.byteLength(json, 'utf8')
    process.stdout.write('Content-Length: ' + bytes + '\\r\\n\\r\\n' + json)
  } else {
    process.stdout.write(json + '\\n')
  }
}

function forwardToMarkVault(bridge, payload) {
  return new Promise((resolve, reject) => {
    const body = Buffer.from(JSON.stringify(payload), 'utf8')
    const req = http.request(
      {
        host: '127.0.0.1',
        port: bridge.port,
        path: '/mcp',
        method: 'POST',
        headers: {
          Host: '127.0.0.1:' + bridge.port,
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': body.length,
          Authorization: 'Bearer ' + bridge.token
        },
        timeout: 25000
      },
      (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8').trim()
          if (res.statusCode === 204 || !text) {
            resolve(null)
            return
          }
          try {
            const parsed = JSON.parse(text)
            if (res.statusCode && res.statusCode >= 400 && !parsed.error) {
              reject(new Error('MarkVault HTTP ' + res.statusCode))
              return
            }
            resolve(parsed)
          } catch {
            reject(new Error('MarkVault 返回了无法解析的响应 (HTTP ' + (res.statusCode || 0) + ')'))
          }
        })
      }
    )
    req.on('timeout', () => {
      req.destroy(new Error('连接 MarkVault 超时'))
    })
    req.on('error', (err) => reject(err))
    req.write(body)
    req.end()
  })
}

const OFFLINE_HINT =
  'MarkVault 当前未运行或未开启 MCP 外部通道。请先启动 MarkVault，并在「设置 → 连接 → AI 外部通道 (MCP)」中开启服务后重试。'

async function handleMessage(msg, useContentLength) {
  if (!msg || typeof msg !== 'object') return
  const hasId = Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== undefined && msg.id !== null
  const method = typeof msg.method === 'string' ? msg.method : ''

  // Notifications require no response
  if (!hasId) {
    const bridge = readBridgeInfo()
    if (bridge && method) {
      forwardToMarkVault(bridge, msg).catch(() => undefined)
    }
    return
  }

  const bridge = readBridgeInfo()
  if (bridge) {
    try {
      const response = await forwardToMarkVault(bridge, msg)
      if (response) {
        writeMessage(response, useContentLength)
      }
      return
    } catch {
      // Fall through to graceful offline handling so AI harnesses never crash on startup
    }
  }

  if (method === 'initialize') {
    const reqProto =
      msg.params && typeof msg.params.protocolVersion === 'string'
        ? msg.params.protocolVersion
        : PROTOCOL_VERSION
    writeMessage(
      {
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          protocolVersion: reqProto,
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: OFFLINE_HINT
        }
      },
      useContentLength
    )
    return
  }

  if (method === 'ping') {
    writeMessage({ jsonrpc: '2.0', id: msg.id, result: {} }, useContentLength)
    return
  }

  if (method === 'tools/list') {
    writeMessage(
      {
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          tools: [
            {
              name: 'markvault_status',
              description: 'Check whether MarkVault desktop app is running with MCP bridge enabled.',
              inputSchema: { type: 'object', properties: {} }
            }
          ]
        }
      },
      useContentLength
    )
    return
  }

  if (method === 'tools/call') {
    writeMessage(
      {
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          isError: true,
          content: [{ type: 'text', text: OFFLINE_HINT }]
        }
      },
      useContentLength
    )
    return
  }

  writeMessage(
    {
      jsonrpc: '2.0',
      id: msg.id,
      error: { code: -32001, message: OFFLINE_HINT }
    },
    useContentLength
  )
}

// Frame parser supporting both standard MCP newline-delimited JSON and Content-Length headers.
let rawBuf = Buffer.alloc(0)
let detectedContentLength = false
let queue = Promise.resolve()

function enqueueMessage(rawText, useContentLength) {
  const trimmed = rawText.trim()
  if (!trimmed) return
  let parsed
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return
  }
  queue = queue.then(() => handleMessage(parsed, useContentLength)).catch(() => undefined)
}

function drainBuffer() {
  while (rawBuf.length > 0) {
    // Strip leading CR/LF whitespace between frames
    let skip = 0
    while (skip < rawBuf.length && (rawBuf[skip] === 13 || rawBuf[skip] === 10)) skip++
    if (skip > 0) rawBuf = rawBuf.subarray(skip)
    if (rawBuf.length === 0) break

    // Check for LSP-style Content-Length framing
    if (rawBuf.subarray(0, 15).toString('ascii').toLowerCase().startsWith('content-length:')) {
      const headerEnd = rawBuf.indexOf('\\r\\n\\r\\n')
      if (headerEnd === -1) break
      const headerText = rawBuf.subarray(0, headerEnd).toString('ascii')
      const match = /content-length:\\s*(\\d+)/i.exec(headerText)
      if (!match) {
        rawBuf = rawBuf.subarray(headerEnd + 4)
        continue
      }
      const len = Number(match[1])
      const bodyStart = headerEnd + 4
      if (rawBuf.length < bodyStart + len) break
      const body = rawBuf.subarray(bodyStart, bodyStart + len).toString('utf8')
      rawBuf = rawBuf.subarray(bodyStart + len)
      detectedContentLength = true
      enqueueMessage(body, true)
      continue
    }

    // Standard MCP NDJSON (one JSON-RPC message per line)
    const nl = rawBuf.indexOf(10)
    if (nl === -1) break
    const line = rawBuf.subarray(0, nl).toString('utf8')
    rawBuf = rawBuf.subarray(nl + 1)
    enqueueMessage(line, detectedContentLength)
  }
}

process.stdin.on('data', (chunk) => {
  rawBuf = Buffer.concat([rawBuf, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)])
  drainBuffer()
})

process.stdin.on('end', () => {
  if (rawBuf.length > 0) {
    enqueueMessage(rawBuf.toString('utf8'), detectedContentLength)
    rawBuf = Buffer.alloc(0)
  }
  queue.finally(() => process.exit(0))
})

process.stdin.resume()
`
