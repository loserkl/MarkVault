import { createCipheriv, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto'
import {
  buildEncryptedHtmlDecryptScript,
  buildMacInput,
  ENCRYPTED_HTML_ITERATIONS,
  ENCRYPTED_HTML_IV_BYTES,
  ENCRYPTED_HTML_SALT_BYTES,
  ENCRYPTED_HTML_VERSION,
  type EncryptedHtmlEnvelope,
  type EncryptedHtmlPlaintextPayload
} from '../../shared/encryptedHtmlCodec'

function escapeHtmlText(raw: string): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Encrypts rendered standalone note HTML parts into a single zero-dependency,
 * offline self-decrypting HTML document. Neither the title nor the body appears
 * in plaintext anywhere in the output file.
 */
export function buildEncryptedStandaloneHtml(
  payload: EncryptedHtmlPlaintextPayload,
  options: { password: string; hint?: string }
): string {
  const password = String(options.password ?? '')
  if (password.length < 4 || password.length > 256) {
    throw new Error('加密口令长度须在 4 至 256 个字符之间')
  }
  const safeHint = typeof options.hint === 'string' ? options.hint.trim().slice(0, 80) : ''

  const salt = randomBytes(ENCRYPTED_HTML_SALT_BYTES)
  const iv = randomBytes(ENCRYPTED_HTML_IV_BYTES)
  const derived = pbkdf2Sync(
    Buffer.from(password, 'utf8'),
    salt,
    ENCRYPTED_HTML_ITERATIONS,
    64,
    'sha256'
  )
  const encKey = derived.subarray(0, 32)
  const macKey = derived.subarray(32, 64)

  const plainBytes = Buffer.from(JSON.stringify(payload), 'utf8')
  const cipher = createCipheriv('aes-256-ctr', encKey, iv)
  const ct = Buffer.concat([cipher.update(plainBytes), cipher.final()])
  const macInput = buildMacInput(ENCRYPTED_HTML_VERSION, salt, iv, ct)
  const mac = createHmac('sha256', macKey).update(macInput).digest()

  const envelope: EncryptedHtmlEnvelope = {
    v: ENCRYPTED_HTML_VERSION,
    iter: ENCRYPTED_HTML_ITERATIONS,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    ct: ct.toString('base64'),
    mac: mac.toString('base64'),
    ...(safeHint ? { hint: safeHint } : {})
  }
  // Prevent any literal `</script` sequence in JSON payload (base64 cannot contain `<`, but escape `<` defensively).
  const safeEnvelopeJson = JSON.stringify(envelope).replace(/</g, '\\u003c')
  const hintBlock = safeHint
    ? `<p class="mv-hint">口令提示：${escapeHtmlText(safeHint)}</p>`
    : ''
  const decryptScript = buildEncryptedHtmlDecryptScript()

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: http: https:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'" />
  <title>受保护的笔记 · MarkVault</title>
  <style id="mv-shell-style">
    * { box-sizing: border-box; }
    :root {
      color-scheme: light dark;
      --mv-page-bg: #f4f6f9;
      --mv-card-bg: #ffffff;
      --mv-card-border: #e2e8f0;
      --mv-text: #0f172a;
      --mv-muted: #64748b;
      --mv-accent: #2563eb;
      --mv-accent-hover: #1d4ed8;
      --mv-input-bg: #ffffff;
      --mv-input-border: #cbd5e1;
      --mv-danger-bg: #fef2f2;
      --mv-danger-text: #b91c1c;
      --mv-danger-border: #fecaca;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --mv-page-bg: #0f172a;
        --mv-card-bg: #1e293b;
        --mv-card-border: #334155;
        --mv-text: #f1f5f9;
        --mv-muted: #94a3b8;
        --mv-accent: #3b82f6;
        --mv-accent-hover: #2563eb;
        --mv-input-bg: #0f172a;
        --mv-input-border: #475569;
        --mv-danger-bg: rgba(127, 29, 29, 0.35);
        --mv-danger-text: #fca5a5;
        --mv-danger-border: rgba(248, 113, 113, 0.35);
      }
    }
    html, body {
      margin: 0;
      padding: 0;
      min-height: 100%;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif;
    }
    #mv-lock-view {
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      background: var(--mv-page-bg);
      color: var(--mv-text);
    }
    #mv-lock-view[hidden], #mv-doc-view[hidden] { display: none !important; }
    .mv-lock-card {
      width: 100%;
      max-width: 400px;
      background: var(--mv-card-bg);
      border: 1px solid var(--mv-card-border);
      border-radius: 16px;
      padding: 28px 26px;
      box-shadow: 0 18px 42px rgba(15, 23, 42, 0.08);
    }
    .mv-lock-icon {
      width: 44px;
      height: 44px;
      border-radius: 12px;
      background: rgba(37, 99, 235, 0.12);
      color: var(--mv-accent);
      display: flex;
      align-items: center;
      justify-content: center;
      margin-bottom: 16px;
    }
    .mv-lock-title {
      margin: 0 0 6px;
      font-size: 19px;
      font-weight: 600;
      color: var(--mv-text);
    }
    .mv-lock-desc {
      margin: 0 0 18px;
      font-size: 13px;
      line-height: 1.55;
      color: var(--mv-muted);
    }
    .mv-hint {
      margin: 0 0 14px;
      padding: 8px 10px;
      border-radius: 8px;
      background: rgba(37, 99, 235, 0.08);
      color: var(--mv-text);
      font-size: 12.5px;
      word-break: break-word;
    }
    .mv-input-row {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-bottom: 12px;
    }
    #mv-pwd {
      flex: 1;
      min-width: 0;
      height: 40px;
      padding: 0 12px;
      border-radius: 9px;
      border: 1px solid var(--mv-input-border);
      background: var(--mv-input-bg);
      color: var(--mv-text);
      font-size: 14px;
      outline: none;
    }
    #mv-pwd:focus {
      border-color: var(--mv-accent);
      box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.18);
    }
    #mv-toggle-pwd {
      height: 40px;
      padding: 0 12px;
      border-radius: 9px;
      border: 1px solid var(--mv-input-border);
      background: transparent;
      color: var(--mv-muted);
      font-size: 12.5px;
      cursor: pointer;
      white-space: nowrap;
    }
    #mv-unlock-btn {
      width: 100%;
      height: 40px;
      border: none;
      border-radius: 9px;
      background: var(--mv-accent);
      color: #ffffff;
      font-size: 14px;
      font-weight: 500;
      cursor: pointer;
    }
    #mv-unlock-btn:hover:not(:disabled) { background: var(--mv-accent-hover); }
    #mv-unlock-btn:disabled { opacity: 0.65; cursor: wait; }
    #mv-unlock-error {
      margin: 10px 0 0;
      padding: 8px 10px;
      border-radius: 8px;
      border: 1px solid var(--mv-danger-border);
      background: var(--mv-danger-bg);
      color: var(--mv-danger-text);
      font-size: 12.5px;
    }
    .mv-lock-foot {
      margin-top: 16px;
      font-size: 11.5px;
      color: var(--mv-muted);
      text-align: center;
    }
    .mv-doc-toolbar {
      position: fixed;
      top: 14px;
      right: 16px;
      z-index: 99;
      display: flex;
      gap: 8px;
      padding: 5px;
      border-radius: 10px;
      background: rgba(255, 255, 255, 0.92);
      border: 1px solid #e2e8f0;
      box-shadow: 0 6px 18px rgba(15, 23, 42, 0.08);
      backdrop-filter: blur(8px);
    }
    .mv-doc-toolbar button {
      height: 28px;
      padding: 0 10px;
      border-radius: 7px;
      border: 1px solid #cbd5e1;
      background: #ffffff;
      color: #334155;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
    }
    .mv-doc-toolbar button:hover { background: #f1f5f9; }
    @media print {
      .mv-doc-toolbar { display: none !important; }
    }
  </style>
  <style id="mv-doc-style"></style>
</head>
<body>
  <main id="mv-lock-view">
    <section class="mv-lock-card" aria-label="解密受保护的笔记">
      <div class="mv-lock-icon" aria-hidden="true">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
          <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
        </svg>
      </div>
      <h1 class="mv-lock-title">此笔记已口令加密</h1>
      <p class="mv-lock-desc">文件内容使用 AES-256-CTR + HMAC-SHA256 在本地离线加密，输入正确口令后直接在浏览器中解密阅读。</p>
      ${hintBlock}
      <form id="mv-unlock-form" autocomplete="off">
        <div class="mv-input-row">
          <input id="mv-pwd" type="password" placeholder="输入解锁口令" autofocus required />
          <button id="mv-toggle-pwd" type="button">显示</button>
        </div>
        <button id="mv-unlock-btn" type="submit">解锁阅读</button>
        <p id="mv-unlock-error" hidden></p>
      </form>
      <div class="mv-lock-foot">由 MarkVault 生成 · 零联网纯离线解密</div>
    </section>
  </main>
  <div id="mv-doc-view" hidden>
    <div class="mv-doc-toolbar" role="toolbar" aria-label="文档操作">
      <button id="mv-print-btn" type="button">打印 / 存 PDF</button>
      <button id="mv-relock-btn" type="button">重新锁定</button>
    </div>
    <div id="mv-doc-meta"></div>
    <article id="mv-doc-body"></article>
  </div>
  <script type="application/json" id="mv-encrypted-payload">${safeEnvelopeJson}</script>
  <script>${decryptScript}</script>
</body>
</html>`
}
