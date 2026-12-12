// Runtime ABI identifier tying hot JS bundles to compatible Electron + better-sqlite3 native binaries.
// Bump this whenever Electron major version or native addon ABI changes so clients cleanly prompt a full upgrade.
export const CURRENT_RUNTIME_ABI = 'electron45-sqlite13'

export const DEFAULT_GITEE_REPO_OWNER = 'losertangxuesong'
export const DEFAULT_GITEE_REPO_NAME = 'mark-vault'

export const DEFAULT_UPDATE_FEED_URL = `https://gitee.com/api/v5/repos/${DEFAULT_GITEE_REPO_OWNER}/${DEFAULT_GITEE_REPO_NAME}/releases/latest`
export const DEFAULT_RELEASE_PAGE_URL = `https://gitee.com/${DEFAULT_GITEE_REPO_OWNER}/${DEFAULT_GITEE_REPO_NAME}/releases`
export const UPDATE_MANIFEST_FILENAME = 'markvault-update.json'

// Permanent Ed25519 public key matching the local offline private signing key (~/.markvault-release/update-private.pem).
export const UPDATE_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEABJyi9BAwrN1CK1hduHmgETZPDTPR78dITN/7+LKg2xM=
-----END PUBLIC KEY-----`
