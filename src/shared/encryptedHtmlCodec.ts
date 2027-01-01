// Pure, zero-dependency cryptographic constants and offline fallback codec for
// password-protected single-file HTML note exports.
// Scheme: PBKDF2-HMAC-SHA256 (150,000 iterations, 16-byte salt) -> 64B (encKey || macKey)
//         AES-256-CTR (16-byte IV) + Encrypt-then-MAC HMAC-SHA256(version || salt || iv || ct)

export const ENCRYPTED_HTML_VERSION = 1
export const ENCRYPTED_HTML_ITERATIONS = 150_000
export const ENCRYPTED_HTML_SALT_BYTES = 16
export const ENCRYPTED_HTML_IV_BYTES = 16

export interface EncryptedHtmlEnvelope {
  v: number
  iter: number
  salt: string
  iv: string
  ct: string
  mac: string
  hint?: string
}

export interface EncryptedHtmlPlaintextPayload {
  title: string
  metaHtml: string
  bodyHtml: string
  styleCss: string
}

// ---- Compact pure-JS SHA-256, HMAC-SHA256, PBKDF2-SHA256, AES-256-CTR ----
// Shared identically between unit tests and the inline browser fallback script so
// Safari file:// and embedded WebViews without crypto.subtle decrypt reliably offline.

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
])

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n))
}

export function sha256Bytes(data: Uint8Array): Uint8Array {
  const len = data.length
  const bitLen = len * 8
  const padLen = ((len + 9 + 63) & ~63)
  const buf = new Uint8Array(padLen)
  buf.set(data)
  buf[len] = 0x80
  const view = new DataView(buf.buffer)
  view.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false)
  view.setUint32(padLen - 4, bitLen >>> 0, false)

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19
  const w = new Uint32Array(64)

  for (let i = 0; i < padLen; i += 64) {
    for (let j = 0; j < 16; j++) w[j] = view.getUint32(i + j * 4, false)
    for (let j = 16; j < 64; j++) {
      const s0 = rotr(w[j - 15], 7) ^ rotr(w[j - 15], 18) ^ (w[j - 15] >>> 3)
      const s1 = rotr(w[j - 2], 17) ^ rotr(w[j - 2], 19) ^ (w[j - 2] >>> 10)
      w[j] = (w[j - 16] + s0 + w[j - 7] + s1) >>> 0
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7
    for (let j = 0; j < 64; j++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const ch = (e & f) ^ (~e & g)
      const t1 = (h + S1 + ch + SHA256_K[j] + w[j]) >>> 0
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const t2 = (S0 + maj) >>> 0
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0
  }
  const out = new Uint8Array(32)
  const ov = new DataView(out.buffer)
  ov.setUint32(0, h0, false); ov.setUint32(4, h1, false)
  ov.setUint32(8, h2, false); ov.setUint32(12, h3, false)
  ov.setUint32(16, h4, false); ov.setUint32(20, h5, false)
  ov.setUint32(24, h6, false); ov.setUint32(28, h7, false)
  return out
}

export function hmacSha256Bytes(key: Uint8Array, msg: Uint8Array): Uint8Array {
  const k = key.length > 64 ? sha256Bytes(key) : key
  const ipad = new Uint8Array(64)
  const opad = new Uint8Array(64)
  ipad.fill(0x36)
  opad.fill(0x5c)
  for (let i = 0; i < k.length; i++) {
    ipad[i] ^= k[i]
    opad[i] ^= k[i]
  }
  const inner = new Uint8Array(64 + msg.length)
  inner.set(ipad)
  inner.set(msg, 64)
  const innerHash = sha256Bytes(inner)
  const outer = new Uint8Array(96)
  outer.set(opad)
  outer.set(innerHash, 64)
  return sha256Bytes(outer)
}

export function pbkdf2Sha256Bytes(
  password: Uint8Array,
  salt: Uint8Array,
  iterations: number,
  keyLen: number
): Uint8Array {
  const dk = new Uint8Array(keyLen)
  const blocks = Math.ceil(keyLen / 32)
  const blockInput = new Uint8Array(salt.length + 4)
  blockInput.set(salt)
  for (let bi = 1; bi <= blocks; bi++) {
    blockInput[salt.length] = (bi >>> 24) & 0xff
    blockInput[salt.length + 1] = (bi >>> 16) & 0xff
    blockInput[salt.length + 2] = (bi >>> 8) & 0xff
    blockInput[salt.length + 3] = bi & 0xff
    let u = hmacSha256Bytes(password, blockInput)
    const t = new Uint8Array(u)
    for (let j = 1; j < iterations; j++) {
      u = hmacSha256Bytes(password, u)
      for (let k = 0; k < 32; k++) t[k] ^= u[k]
    }
    const offset = (bi - 1) * 32
    dk.set(t.subarray(0, Math.min(32, keyLen - offset)), offset)
  }
  return dk
}

// Minimal AES-256 block cipher (FIPS 197) for CTR mode decryption
const AES_SBOX = (() => {
  const sbox = new Uint8Array(256)
  const xtime = (x: number) => ((x << 1) ^ ((x & 0x80) ? 0x1b : 0)) & 0xff
  const mul = (a: number, b: number) => {
    let r = 0
    for (let i = 0; i < 8; i++) {
      if (b & 1) r ^= a
      a = xtime(a)
      b >>= 1
    }
    return r
  }
  for (let x = 0; x < 256; x++) {
    let inv = 0
    if (x !== 0) {
      for (let y = 1; y < 256; y++) {
        if (mul(x, y) === 1) { inv = y; break }
      }
    }
    let s = inv
    for (let i = 1; i <= 4; i++) s ^= ((inv << i) | (inv >>> (8 - i))) & 0xff
    sbox[x] = (s ^ 0x63) & 0xff
  }
  return sbox
})()

const AES_RCON = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36]

function aes256ExpandKey(key: Uint8Array): Uint8Array {
  const rk = new Uint8Array(240)
  rk.set(key.subarray(0, 32))
  let rci = 0
  for (let i = 32; i < 240; i += 4) {
    let t0 = rk[i - 4], t1 = rk[i - 3], t2 = rk[i - 2], t3 = rk[i - 1]
    if (i % 32 === 0) {
      const tmp = t0
      t0 = AES_SBOX[t1] ^ AES_RCON[rci++]
      t1 = AES_SBOX[t2]
      t2 = AES_SBOX[t3]
      t3 = AES_SBOX[tmp]
    } else if (i % 32 === 16) {
      t0 = AES_SBOX[t0]; t1 = AES_SBOX[t1]; t2 = AES_SBOX[t2]; t3 = AES_SBOX[t3]
    }
    rk[i] = rk[i - 32] ^ t0
    rk[i + 1] = rk[i - 31] ^ t1
    rk[i + 2] = rk[i - 30] ^ t2
    rk[i + 3] = rk[i - 29] ^ t3
  }
  return rk
}

function aes256EncryptBlock(block: Uint8Array, rk: Uint8Array, out: Uint8Array): void {
  const xtime = (x: number) => ((x << 1) ^ ((x & 0x80) ? 0x1b : 0)) & 0xff
  const s = new Uint8Array(16)
  for (let i = 0; i < 16; i++) s[i] = block[i] ^ rk[i]
  const tmp = new Uint8Array(16)
  for (let round = 1; round <= 14; round++) {
    for (let i = 0; i < 16; i++) tmp[i] = AES_SBOX[s[i]]
    s[0] = tmp[0]; s[4] = tmp[4]; s[8] = tmp[8]; s[12] = tmp[12]
    s[1] = tmp[5]; s[5] = tmp[9]; s[9] = tmp[13]; s[13] = tmp[1]
    s[2] = tmp[10]; s[6] = tmp[14]; s[10] = tmp[2]; s[14] = tmp[6]
    s[3] = tmp[15]; s[7] = tmp[3]; s[11] = tmp[7]; s[15] = tmp[11]
    if (round < 14) {
      for (let c = 0; c < 16; c += 4) {
        const a0 = s[c], a1 = s[c + 1], a2 = s[c + 2], a3 = s[c + 3]
        const t = a0 ^ a1 ^ a2 ^ a3
        s[c] ^= t ^ xtime(a0 ^ a1)
        s[c + 1] ^= t ^ xtime(a1 ^ a2)
        s[c + 2] ^= t ^ xtime(a2 ^ a3)
        s[c + 3] ^= t ^ xtime(a3 ^ a0)
      }
    }
    const ro = round * 16
    for (let i = 0; i < 16; i++) s[i] ^= rk[ro + i]
  }
  out.set(s)
}

export function aes256CtrXor(key: Uint8Array, iv: Uint8Array, input: Uint8Array): Uint8Array {
  const rk = aes256ExpandKey(key)
  const counter = new Uint8Array(16)
  counter.set(iv.subarray(0, 16))
  const ks = new Uint8Array(16)
  const out = new Uint8Array(input.length)
  for (let i = 0; i < input.length; i += 16) {
    aes256EncryptBlock(counter, rk, ks)
    const n = Math.min(16, input.length - i)
    for (let j = 0; j < n; j++) out[i + j] = input[i + j] ^ ks[j]
    for (let b = 15; b >= 0; b--) {
      counter[b] = (counter[b] + 1) & 0xff
      if (counter[b] !== 0) break
    }
  }
  return out
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}

export function buildMacInput(
  version: number,
  salt: Uint8Array,
  iv: Uint8Array,
  ct: Uint8Array
): Uint8Array {
  const buf = new Uint8Array(1 + salt.length + iv.length + ct.length)
  buf[0] = version & 0xff
  buf.set(salt, 1)
  buf.set(iv, 1 + salt.length)
  buf.set(ct, 1 + salt.length + iv.length)
  return buf
}

export function decryptEnvelopeWithJsFallback(
  envelope: EncryptedHtmlEnvelope,
  password: string
): EncryptedHtmlPlaintextPayload {
  const salt = base64ToBytes(envelope.salt)
  const iv = base64ToBytes(envelope.iv)
  const ct = base64ToBytes(envelope.ct)
  const expectedMac = base64ToBytes(envelope.mac)
  const pwdBytes = new TextEncoder().encode(password)
  const derived = pbkdf2Sha256Bytes(pwdBytes, salt, envelope.iter, 64)
  const encKey = derived.subarray(0, 32)
  const macKey = derived.subarray(32, 64)
  const actualMac = hmacSha256Bytes(macKey, buildMacInput(envelope.v, salt, iv, ct))
  if (!constantTimeEqual(actualMac, expectedMac)) {
    throw new Error('口令错误或文件已被篡改')
  }
  const plainBytes = aes256CtrXor(encKey, iv, ct)
  const text = new TextDecoder().decode(plainBytes)
  return JSON.parse(text) as EncryptedHtmlPlaintextPayload
}

/**
 * Generates the self-contained inline browser decryption script.
 * Uses hardware-accelerated WebCrypto (`crypto.subtle`) when available and automatically
 * falls back to pure-JS PBKDF2-SHA256 + HMAC-SHA256 + AES-256-CTR on Safari `file://`
 * or restricted WebViews.
 */
export function buildEncryptedHtmlDecryptScript(): string {
  return `(function(){
  var envEl = document.getElementById('mv-encrypted-payload');
  var lockView = document.getElementById('mv-lock-view');
  var docView = document.getElementById('mv-doc-view');
  var docMeta = document.getElementById('mv-doc-meta');
  var docBody = document.getElementById('mv-doc-body');
  var docStyle = document.getElementById('mv-doc-style');
  var form = document.getElementById('mv-unlock-form');
  var pwdInput = document.getElementById('mv-pwd');
  var toggleBtn = document.getElementById('mv-toggle-pwd');
  var submitBtn = document.getElementById('mv-unlock-btn');
  var errorEl = document.getElementById('mv-unlock-error');
  var printBtn = document.getElementById('mv-print-btn');
  var relockBtn = document.getElementById('mv-relock-btn');
  if (!envEl || !form || !pwdInput) return;
  var envelope;
  try { envelope = JSON.parse(envEl.textContent || '{}'); } catch (e) { return; }

  function b64ToBytes(b64){
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function ctEqual(a, b){
    if (a.length !== b.length) return false;
    var d = 0;
    for (var i = 0; i < a.length; i++) d |= a[i] ^ b[i];
    return d === 0;
  }
  function buildMacInput(v, salt, iv, ct){
    var buf = new Uint8Array(1 + salt.length + iv.length + ct.length);
    buf[0] = v & 0xff;
    buf.set(salt, 1);
    buf.set(iv, 1 + salt.length);
    buf.set(ct, 1 + salt.length + iv.length);
    return buf;
  }

  var SHA_K = new Uint32Array([
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
  ]);
  function rotr(x,n){ return (x>>>n)|(x<<(32-n)); }
  function sha256(data){
    var len = data.length, bitLen = len * 8, padLen = (len + 9 + 63) & ~63;
    var buf = new Uint8Array(padLen); buf.set(data); buf[len] = 0x80;
    var view = new DataView(buf.buffer);
    view.setUint32(padLen - 8, Math.floor(bitLen / 4294967296), false);
    view.setUint32(padLen - 4, bitLen >>> 0, false);
    var h0=0x6a09e667,h1=0xbb67ae85,h2=0x3c6ef372,h3=0xa54ff53a,h4=0x510e527f,h5=0x9b05688c,h6=0x1f83d9ab,h7=0x5be0cd19;
    var w = new Uint32Array(64);
    for (var i = 0; i < padLen; i += 64) {
      for (var j = 0; j < 16; j++) w[j] = view.getUint32(i + j * 4, false);
      for (var j = 16; j < 64; j++) {
        var s0 = rotr(w[j-15],7)^rotr(w[j-15],18)^(w[j-15]>>>3);
        var s1 = rotr(w[j-2],17)^rotr(w[j-2],19)^(w[j-2]>>>10);
        w[j] = (w[j-16]+s0+w[j-7]+s1)>>>0;
      }
      var a=h0,b=h1,c=h2,d=h3,e=h4,f=h5,g=h6,h=h7;
      for (var j = 0; j < 64; j++) {
        var S1=rotr(e,6)^rotr(e,11)^rotr(e,25), ch=(e&f)^(~e&g), t1=(h+S1+ch+SHA_K[j]+w[j])>>>0;
        var S0=rotr(a,2)^rotr(a,13)^rotr(a,22), maj=(a&b)^(a&c)^(b&c), t2=(S0+maj)>>>0;
        h=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;
      }
      h0=(h0+a)>>>0;h1=(h1+b)>>>0;h2=(h2+c)>>>0;h3=(h3+d)>>>0;h4=(h4+e)>>>0;h5=(h5+f)>>>0;h6=(h6+g)>>>0;h7=(h7+h)>>>0;
    }
    var out = new Uint8Array(32), ov = new DataView(out.buffer);
    ov.setUint32(0,h0,false);ov.setUint32(4,h1,false);ov.setUint32(8,h2,false);ov.setUint32(12,h3,false);
    ov.setUint32(16,h4,false);ov.setUint32(20,h5,false);ov.setUint32(24,h6,false);ov.setUint32(28,h7,false);
    return out;
  }
  function hmac(key, msg){
    var k = key.length > 64 ? sha256(key) : key;
    var ip = new Uint8Array(64), op = new Uint8Array(64);
    ip.fill(0x36); op.fill(0x5c);
    for (var i = 0; i < k.length; i++) { ip[i]^=k[i]; op[i]^=k[i]; }
    var inn = new Uint8Array(64 + msg.length); inn.set(ip); inn.set(msg, 64);
    var ih = sha256(inn);
    var out = new Uint8Array(96); out.set(op); out.set(ih, 64);
    return sha256(out);
  }
  function pbkdf2(pwd, salt, iter, keyLen){
    var dk = new Uint8Array(keyLen), blocks = Math.ceil(keyLen / 32);
    var biBuf = new Uint8Array(salt.length + 4); biBuf.set(salt);
    for (var bi = 1; bi <= blocks; bi++) {
      biBuf[salt.length]=(bi>>>24)&255; biBuf[salt.length+1]=(bi>>>16)&255; biBuf[salt.length+2]=(bi>>>8)&255; biBuf[salt.length+3]=bi&255;
      var u = hmac(pwd, biBuf), t = new Uint8Array(u);
      for (var j = 1; j < iter; j++) { u = hmac(pwd, u); for (var k = 0; k < 32; k++) t[k]^=u[k]; }
      var off = (bi - 1) * 32; dk.set(t.subarray(0, Math.min(32, keyLen - off)), off);
    }
    return dk;
  }
  function xtime(x){ return ((x<<1)^((x&128)?0x1b:0))&255; }
  function gfMul(a,b){ var r=0; for(var i=0;i<8;i++){ if(b&1)r^=a; a=xtime(a); b>>=1; } return r; }
  var SBOX = new Uint8Array(256);
  for (var x = 0; x < 256; x++) {
    var inv = 0;
    if (x !== 0) { for (var y = 1; y < 256; y++) { if (gfMul(x,y) === 1) { inv = y; break; } } }
    var sv = inv; for (var r = 1; r <= 4; r++) sv ^= ((inv<<r)|(inv>>>(8-r)))&255;
    SBOX[x] = (sv ^ 0x63) & 255;
  }
  var RCON = [1,2,4,8,16,32,64,128,27,54];
  function expandKey(key){
    var rk = new Uint8Array(240); rk.set(key.subarray(0, 32));
    for (var i = 32, rci = 0; i < 240; i += 4) {
      var t0=rk[i-4],t1=rk[i-3],t2=rk[i-2],t3=rk[i-1];
      if (i % 32 === 0) { var tmp=t0; t0=SBOX[t1]^RCON[rci++]; t1=SBOX[t2]; t2=SBOX[t3]; t3=SBOX[tmp]; }
      else if (i % 32 === 16) { t0=SBOX[t0]; t1=SBOX[t1]; t2=SBOX[t2]; t3=SBOX[t3]; }
      rk[i]=rk[i-32]^t0; rk[i+1]=rk[i-31]^t1; rk[i+2]=rk[i-30]^t2; rk[i+3]=rk[i-29]^t3;
    }
    return rk;
  }
  function aesCtr(key, iv, input){
    var rk = expandKey(key), ctr = new Uint8Array(16); ctr.set(iv.subarray(0,16));
    var out = new Uint8Array(input.length), s = new Uint8Array(16), tmp = new Uint8Array(16);
    for (var i = 0; i < input.length; i += 16) {
      for (var k = 0; k < 16; k++) s[k] = ctr[k] ^ rk[k];
      for (var rd = 1; rd <= 14; rd++) {
        for (var k = 0; k < 16; k++) tmp[k] = SBOX[s[k]];
        s[0]=tmp[0];s[4]=tmp[4];s[8]=tmp[8];s[12]=tmp[12];
        s[1]=tmp[5];s[5]=tmp[9];s[9]=tmp[13];s[13]=tmp[1];
        s[2]=tmp[10];s[6]=tmp[14];s[10]=tmp[2];s[14]=tmp[6];
        s[3]=tmp[15];s[7]=tmp[3];s[11]=tmp[7];s[15]=tmp[11];
        if (rd < 14) {
          for (var c = 0; c < 16; c += 4) {
            var a0=s[c],a1=s[c+1],a2=s[c+2],a3=s[c+3],tt=a0^a1^a2^a3;
            s[c]^=tt^xtime(a0^a1); s[c+1]^=tt^xtime(a1^a2); s[c+2]^=tt^xtime(a2^a3); s[c+3]^=tt^xtime(a3^a0);
          }
        }
        var ro = rd * 16; for (var k = 0; k < 16; k++) s[k] ^= rk[ro + k];
      }
      var n = Math.min(16, input.length - i);
      for (var j = 0; j < n; j++) out[i + j] = input[i + j] ^ s[j];
      for (var b = 15; b >= 0; b--) { ctr[b] = (ctr[b] + 1) & 255; if (ctr[b] !== 0) break; }
    }
    return out;
  }

  async function decrypt(password){
    var salt = b64ToBytes(envelope.salt);
    var iv = b64ToBytes(envelope.iv);
    var ct = b64ToBytes(envelope.ct);
    var expectedMac = b64ToBytes(envelope.mac);
    var pwdBytes = new TextEncoder().encode(password);
    var macInput = buildMacInput(envelope.v, salt, iv, ct);
    var subtle = window.crypto && window.crypto.subtle;
    if (subtle) {
      var baseKey = await subtle.importKey('raw', pwdBytes, 'PBKDF2', false, ['deriveBits']);
      var bits = new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', salt: salt, iterations: envelope.iter, hash: 'SHA-256' }, baseKey, 512));
      var encKey = bits.slice(0, 32), macKey = bits.slice(32, 64);
      var hmacKey = await subtle.importKey('raw', macKey, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      var actualMac = new Uint8Array(await subtle.sign('HMAC', hmacKey, macInput));
      if (!ctEqual(actualMac, expectedMac)) throw new Error('口令错误或文件已被篡改');
      var aesKey = await subtle.importKey('raw', encKey, { name: 'AES-CTR' }, false, ['decrypt']);
      var plain = await subtle.decrypt({ name: 'AES-CTR', counter: iv, length: 128 }, aesKey, ct);
      return JSON.parse(new TextDecoder().decode(plain));
    }
    var derived = pbkdf2(pwdBytes, salt, envelope.iter, 64);
    var actualJsMac = hmac(derived.subarray(32, 64), macInput);
    if (!ctEqual(actualJsMac, expectedMac)) throw new Error('口令错误或文件已被篡改');
    var plainJs = aesCtr(derived.subarray(0, 32), iv, ct);
    return JSON.parse(new TextDecoder().decode(plainJs));
  }

  function showError(msg){
    errorEl.textContent = msg;
    errorEl.hidden = !msg;
  }

  if (toggleBtn) {
    toggleBtn.addEventListener('click', function(){
      var next = pwdInput.type === 'password' ? 'text' : 'password';
      pwdInput.type = next;
      toggleBtn.textContent = next === 'password' ? '显示' : '隐藏';
    });
  }
  if (printBtn) printBtn.addEventListener('click', function(){ window.print(); });
  if (relockBtn) {
    relockBtn.addEventListener('click', function(){
      docMeta.innerHTML = '';
      docBody.innerHTML = '';
      if (docStyle) docStyle.textContent = '';
      document.title = '受保护的笔记 · MarkVault';
      docView.hidden = true;
      lockView.hidden = false;
      pwdInput.value = '';
      showError('');
      pwdInput.focus();
    });
  }

  form.addEventListener('submit', function(e){
    e.preventDefault();
    var pwd = pwdInput.value;
    if (!pwd) { showError('请输入解锁口令'); pwdInput.focus(); return; }
    showError('');
    submitBtn.disabled = true;
    var oldText = submitBtn.textContent;
    submitBtn.textContent = '解密中…';
    setTimeout(function(){
      decrypt(pwd).then(function(payload){
        if (docStyle) docStyle.textContent = payload.styleCss || '';
        document.title = payload.title || 'MarkVault 笔记';
        docMeta.innerHTML = payload.metaHtml || '';
        docBody.innerHTML = payload.bodyHtml || '';
        lockView.hidden = true;
        docView.hidden = false;
        pwdInput.value = '';
      }).catch(function(err){
        showError((err && err.message) ? err.message : '口令错误，请重试');
        pwdInput.select();
      }).finally(function(){
        submitBtn.disabled = false;
        submitBtn.textContent = oldText;
      });
    }, 16);
  });
})();`
}
