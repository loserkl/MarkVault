export type DirectGitProviderKind = 'gitee' | 'github'

export interface DirectGitConfig {
  remoteUrl: string
  branch: string
  token: string
  username?: string
  autoSyncEnabled: boolean
  syncIntervalMinutes: number
  barkUrl?: string
}

export interface ParsedGitRemote {
  provider: DirectGitProviderKind
  owner: string
  repo: string
  canonicalUrl: string
}

export interface RemoteTreeEntry {
  path: string
  sha: string
  size: number
  type: 'blob' | 'tree' | string
}

export interface RemoteVaultIndex {
  branchSha: string
  sqliteBlobSha: string | null
  sqliteSize: number
  assetShaByPath: Record<string, string>
}

export class GitRemoteConflictError extends Error {
  constructor(message = '远程仓库已被其他设备更新，需要合并后重试') {
    super(message)
    this.name = 'GitRemoteConflictError'
  }
}

export function parseGitRemoteUrl(rawUrl: string): ParsedGitRemote {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    throw new Error('请填写 Gitee 或 GitHub 仓库地址')
  }

  // Support HTTPS URLs and SSH git@host:owner/repo.git
  const httpsMatch = /^https?:\/\/(gitee\.com|github\.com)\/([^/\s]+)\/([^/\s?#]+?)(?:\.git)?\/?$/i.exec(
    trimmed
  )
  const sshMatch = /^git@(gitee\.com|github\.com):([^/\s]+)\/([^/\s]+?)(?:\.git)?$/i.exec(trimmed)
  const match = httpsMatch || sshMatch
  if (!match) {
    throw new Error(
      '直连模式目前支持 Gitee (https://gitee.com/用户名/仓库名.git) 或 GitHub (https://github.com/用户名/仓库名.git) 仓库地址'
    )
  }

  const host = match[1].toLowerCase()
  const provider: DirectGitProviderKind = host === 'gitee.com' ? 'gitee' : 'github'
  const owner = match[2]
  const repo = match[3]
  return {
    provider,
    owner,
    repo,
    canonicalUrl: `https://${host}/${owner}/${repo}.git`
  }
}

/**
 * Chunked Base64 encoder that never overflows iOS Safari call stack on multi-MB SQLite buffers.
 */
export function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000
  const parts: string[] = []
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const sub = bytes.subarray(i, Math.min(i + CHUNK, bytes.length))
    let str = ''
    for (let j = 0; j < sub.length; j++) {
      str += String.fromCharCode(sub[j])
    }
    parts.push(str)
  }
  return btoa(parts.join(''))
}

export function base64ToBytes(b64: string): Uint8Array {
  const cleaned = b64.replace(/\s+/g, '')
  const binary = atob(cleaned)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

function encodeRepoPath(relPath: string): string {
  return relPath
    .replace(/^\/+/, '')
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/')
}

async function parseErrorMessage(res: Response): Promise<string> {
  try {
    const text = await res.text()
    if (!text) return `HTTP ${res.status}`
    try {
      const json = JSON.parse(text) as { message?: string; error?: string }
      return json.message || json.error || `HTTP ${res.status}`
    } catch {
      return text.slice(0, 200)
    }
  } catch {
    return `HTTP ${res.status}`
  }
}

export class DirectGitClient {
  private readonly remote: ParsedGitRemote
  private readonly branch: string
  private readonly token: string

  constructor(cfg: Pick<DirectGitConfig, 'remoteUrl' | 'branch' | 'token'>) {
    this.remote = parseGitRemoteUrl(cfg.remoteUrl)
    this.branch = (cfg.branch || 'main').trim() || 'main'
    this.token = (cfg.token || '').trim()
  }

  public getProvider(): DirectGitProviderKind {
    return this.remote.provider
  }

  private apiBase(): string {
    return this.remote.provider === 'gitee'
      ? `https://gitee.com/api/v5/repos/${encodeURIComponent(this.remote.owner)}/${encodeURIComponent(this.remote.repo)}`
      : `https://api.github.com/repos/${encodeURIComponent(this.remote.owner)}/${encodeURIComponent(this.remote.repo)}`
  }

  private buildGetUrl(endpoint: string, params?: Record<string, string>): string {
    const url = new URL(`${this.apiBase()}${endpoint}`)
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        url.searchParams.set(k, v)
      }
    }
    if (this.remote.provider === 'gitee' && this.token) {
      url.searchParams.set('access_token', this.token)
    }
    // Cache-buster so Safari never serves stale Git API responses
    url.searchParams.set('_ts', String(Date.now()))
    return url.toString()
  }

  private buildHeaders(isJsonWrite = false): HeadersInit {
    const headers: Record<string, string> = {}
    if (this.remote.provider === 'github') {
      headers.Accept = 'application/vnd.github+json'
      headers['X-GitHub-Api-Version'] = '2022-11-28'
      if (this.token) {
        headers.Authorization = `Bearer ${this.token}`
      }
    }
    if (isJsonWrite) {
      headers['Content-Type'] = 'application/json; charset=utf-8'
    }
    return headers
  }

  public async testConnection(): Promise<{ ok: boolean; message: string; repoFullName?: string }> {
    const url = this.buildGetUrl('')
    const res = await fetch(url, {
      method: 'GET',
      headers: this.buildHeaders(false)
    })
    if (res.status === 401 || res.status === 403) {
      return { ok: false, message: '令牌认证失败或无仓库访问权限，请检查个人访问令牌 (PAT)' }
    }
    if (res.status === 404) {
      return { ok: false, message: '未找到仓库（私有仓库请确认已填写有效令牌）' }
    }
    if (!res.ok) {
      return { ok: false, message: `连接失败：${await parseErrorMessage(res)}` }
    }
    const data = (await res.json()) as { full_name?: string; default_branch?: string }
    const label = data.full_name || `${this.remote.owner}/${this.remote.repo}`
    return {
      ok: true,
      repoFullName: label,
      message: `已连通 ${this.remote.provider === 'gitee' ? 'Gitee' : 'GitHub'} 仓库 ${label}`
    }
  }

  public async fetchVaultIndex(): Promise<RemoteVaultIndex> {
    const url = this.buildGetUrl(`/git/trees/${encodeURIComponent(this.branch)}`, {
      recursive: '1'
    })
    const res = await fetch(url, {
      method: 'GET',
      headers: this.buildHeaders(false)
    })

    // Empty branch/repo handling (404 / 409)
    if (res.status === 404 || res.status === 409) {
      return {
        branchSha: '',
        sqliteBlobSha: null,
        sqliteSize: 0,
        assetShaByPath: {}
      }
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error('Git 令牌无效或无读取权限，请在设置中重新填写个人访问令牌')
    }
    if (!res.ok) {
      throw new Error(`读取远程仓库目录失败：${await parseErrorMessage(res)}`)
    }

    const data = (await res.json()) as { sha?: string; tree?: RemoteTreeEntry[] }
    const tree = Array.isArray(data.tree) ? data.tree : []
    let sqliteBlobSha: string | null = null
    let sqliteSize = 0
    const assetShaByPath: Record<string, string> = {}

    for (const entry of tree) {
      if (entry.type !== 'blob') continue
      if (entry.path === 'data/notes.sqlite') {
        sqliteBlobSha = entry.sha
        sqliteSize = Number(entry.size) || 0
      } else if (entry.path.startsWith('assets/')) {
        assetShaByPath[entry.path] = entry.sha
      }
    }

    return {
      branchSha: data.sha || '',
      sqliteBlobSha,
      sqliteSize,
      assetShaByPath
    }
  }

  public async downloadBlob(blobSha: string): Promise<Uint8Array> {
    const url = this.buildGetUrl(`/git/blobs/${encodeURIComponent(blobSha)}`)
    const res = await fetch(url, {
      method: 'GET',
      headers: this.buildHeaders(false)
    })
    if (!res.ok) {
      throw new Error(`下载远端文件失败：${await parseErrorMessage(res)}`)
    }
    const data = (await res.json()) as { content?: string; encoding?: string }
    if (!data.content) {
      throw new Error('远端文件内容为空')
    }
    if (data.encoding === 'base64' || !data.encoding) {
      return base64ToBytes(data.content)
    }
    return new TextEncoder().encode(data.content)
  }

  public async putFile(params: {
    relPath: string
    bytes: Uint8Array
    message: string
    existingSha?: string | null
  }): Promise<{ newSha: string | null; commitSha: string | null }> {
    if (!this.token) {
      throw new Error('推送到远程仓库需要填写个人访问令牌 (PAT)')
    }
    const encodedPath = encodeRepoPath(params.relPath)
    const contentB64 = bytesToBase64(params.bytes)

    if (this.remote.provider === 'gitee') {
      const isUpdate = Boolean(params.existingSha)
      const method = isUpdate ? 'PUT' : 'POST'
      const body: Record<string, unknown> = {
        access_token: this.token,
        content: contentB64,
        message: params.message,
        branch: this.branch
      }
      if (isUpdate) {
        body.sha = params.existingSha
      }
      const res = await fetch(`${this.apiBase()}/contents/${encodedPath}`, {
        method,
        headers: this.buildHeaders(true),
        body: JSON.stringify(body)
      })
      if (!res.ok) {
        const msg = await parseErrorMessage(res)
        if (
          res.status === 409 ||
          res.status === 422 ||
          /sha|exist|conflict|不匹配|已存在/i.test(msg)
        ) {
          throw new GitRemoteConflictError(msg)
        }
        if (res.status === 401 || res.status === 403) {
          throw new Error('Gitee 令牌无写入权限（请确认勾选了 projects 写权限）')
        }
        throw new Error(`推送 ${params.relPath} 到 Gitee 失败：${msg}`)
      }
      const json = (await res.json()) as {
        content?: { sha?: string }
        commit?: { sha?: string }
      }
      return {
        newSha: json.content?.sha ?? null,
        commitSha: json.commit?.sha ?? null
      }
    }

    // GitHub PUT /contents/:path handles both create and update
    const body: Record<string, unknown> = {
      content: contentB64,
      message: params.message,
      branch: this.branch
    }
    if (params.existingSha) {
      body.sha = params.existingSha
    }
    const res = await fetch(`${this.apiBase()}/contents/${encodedPath}`, {
      method: 'PUT',
      headers: this.buildHeaders(true),
      body: JSON.stringify(body)
    })
    if (!res.ok) {
      const msg = await parseErrorMessage(res)
      if (res.status === 409 || res.status === 422 || /sha|does not match/i.test(msg)) {
        throw new GitRemoteConflictError(msg)
      }
      if (res.status === 401 || res.status === 403) {
        throw new Error('GitHub 令牌无写入权限（请确认勾选了 repo/contents 写权限）')
      }
      throw new Error(`推送 ${params.relPath} 到 GitHub 失败：${msg}`)
    }
    const json = (await res.json()) as {
      content?: { sha?: string }
      commit?: { sha?: string }
    }
    return {
      newSha: json.content?.sha ?? null,
      commitSha: json.commit?.sha ?? null
    }
  }
}
