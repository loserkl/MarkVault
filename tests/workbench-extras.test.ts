import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { WORKBENCH_PLUGIN_MANIFESTS } from '../src/shared/workbenchPlugins'
import {
  addDaysToIsoDate,
  analyzeTextStats,
  applyTextBatchOp,
  computeDateDifference,
  computeHashHex,
  computeHmacSha256Hex,
  convertNumberBases,
  convertStorageUnits,
  decryptAesGcm,
  encryptAesGcm,
  evaluateScratchpad,
  formatColorAll,
  generateBatchIds,
  generateColorHarmonies,
  generateSecurePassword,
  generateShadeScale,
  parseColorInput,
  wcagContrastRatio,
  wrapEachTextLine
} from '../src/renderer/src/utils/workbenchExtras'
import {
  buildUrlFromParts,
  calculateIpv4Cidr,
  evaluateRegexLab,
  generateCodeFromJson,
  parseUrlParts
} from '../src/renderer/src/utils/workbenchExtras2'

describe('Workbench Extra Plugins (Password/Crypto, Color, Text, Calc) & Clipboard Auto-Paste', () => {
  it('generates strong passwords, batch IDs, hashes, HMAC, and round-trips AES-256-GCM', async () => {
    const pw = generateSecurePassword({
      length: 20,
      upper: true,
      lower: true,
      digits: true,
      symbols: true,
      excludeAmbiguous: true
    })
    expect(pw.value).toHaveLength(20)
    expect(pw.value).not.toMatch(/[0O1lI|]/)
    expect(pw.entropyBits).toBeGreaterThanOrEqual(96)
    expect(pw.strength).toBe('极强')

    const uuids = generateBatchIds('uuid', 3)
    expect(uuids).toHaveLength(3)
    expect(uuids[0]).toMatch(/^[0-9a-f-]{36}$/i)
    expect(generateBatchIds('nanoid', 2)[0]).toHaveLength(21)
    expect(generateBatchIds('ulid', 2)[0]).toHaveLength(26)

    expect(await computeHashHex('hello', 'MD5')).toBe('5d41402abc4b2a76b9719d911017c592')
    expect(await computeHashHex('hello', 'SHA-256')).toBe(
      '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824'
    )
    const hmac = await computeHmacSha256Hex('payload', 'secret')
    expect(hmac).toHaveLength(64)

    const cipher = await encryptAesGcm('敏感配置 token=abc123', 'my-strong-pass')
    expect(cipher.startsWith('MV1:')).toBe(true)
    expect(await decryptAesGcm(cipher, 'my-strong-pass')).toBe('敏感配置 token=abc123')
    await expect(decryptAesGcm(cipher, 'wrong-pass')).rejects.toThrow(/解密失败/)
  })

  it('converts colors, calculates WCAG contrast, and generates 11-step shades & harmonies', () => {
    const rgb = parseColorInput('#2563EB')
    expect(rgb).toEqual({ r: 37, g: 99, b: 235 })
    const all = formatColorAll(rgb!)
    expect(all.hex).toBe('#2563EB')
    expect(all.rgb).toBe('rgb(37, 99, 235)')
    expect(parseColorInput(all.rgb)).toEqual(rgb)
    expect(parseColorInput(all.hsl)).not.toBeNull()

    expect(wcagContrastRatio({ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 })).toBe(21)
    const shades = generateShadeScale(rgb!)
    expect(shades).toHaveLength(11)
    expect(shades[0].step).toBe(50)
    expect(shades[10].step).toBe(950)
    expect(generateColorHarmonies(rgb!).length).toBeGreaterThanOrEqual(4)
  })

  it('cleans, sorts, converts cases, extracts entities, and analyzes text', () => {
    expect(applyTextBatchOp('b\na\nb\n', 'dedupe')).toBe('b\na\n')
    expect(applyTextBatchOp('SKU-10\nSKU-2\nSKU-1', 'sort-natural')).toBe('SKU-1\nSKU-2\nSKU-10')
    expect(applyTextBatchOp('order_bill_no\nuser_id', 'case-camel')).toBe('orderBillNo\nuserId')
    expect(applyTextBatchOp('orderBillNo', 'case-snake')).toBe('order_bill_no')
    expect(applyTextBatchOp('mail a@b.com and 192.168.1.9 / 999.1.1.1', 'extract-emails')).toBe('a@b.com')
    expect(applyTextBatchOp('mail a@b.com and 192.168.1.9 / 999.1.1.1', 'extract-ips')).toBe('192.168.1.9')
    expect(applyTextBatchOp('中文MarkVault2026测试', 'cjk-spacing')).toBe('中文 MarkVault2026 测试')
    expect(wrapEachTextLine('a\nb', "'", "',")).toBe("'a',\n'b',")
    const stats = analyzeTextStats('a\nb\na')
    expect(stats.lines).toBe(3)
    expect(stats.topLines[0]).toEqual({ line: 'a', count: 2 })
  })

  it('evaluates scratchpad math safely and converts bases, storage, and dates', () => {
    const res = evaluateScratchpad('price = 200\ndiscount = price - 15%\nprev + 1万\nround(sqrt(16))')
    expect(res.lines[0].value).toBe(200)
    expect(res.lines[1].value).toBe(170)
    expect(res.lines[2].value).toBe(10170)
    expect(res.lines[3].value).toBe(4)

    const base = convertNumberBases('0xFF', 16)
    expect(base).toEqual({ bin: '11111111', oct: '377', dec: '255', hex: 'FF' })

    const storage = convertStorageUnits(1, 'GB', 100)
    expect(storage.bytes).toBe(1e9)
    expect(storage.transferSeconds).toBe(80)

    const diff = computeDateDifference('2026-12-01', '2026-12-08')
    expect(diff?.totalDays).toBe(7)
    expect(diff?.workdays).toBe(5)
    expect(addDaysToIsoDate('2026-12-01', 10)).toBe('2026-12-11')
  })

  it('registers all 4 new builtin plugins and wires macOS/Windows auto-paste IPC', () => {
    const ids = new Set(WORKBENCH_PLUGIN_MANIFESTS.map((m) => m.id))
    expect(ids.has('builtin.password-crypto')).toBe(true)
    expect(ids.has('builtin.color-studio')).toBe(true)
    expect(ids.has('builtin.text-studio')).toBe(true)
    expect(ids.has('builtin.calc-converter')).toBe(true)
    expect(ids.has('builtin.code-gen')).toBe(true)
    expect(ids.has('builtin.image-studio')).toBe(true)
    expect(ids.has('builtin.regex-lab')).toBe(true)
    expect(ids.has('builtin.net-url-studio')).toBe(true)

    const mainSrc = fs.readFileSync(path.join(process.cwd(), 'src/main/index.ts'), 'utf8')
    expect(mainSrc).toContain('clipboard-history:paste-item')
    expect(mainSrc).toContain('simulateSystemPasteShortcut')
    expect(mainSrc).toContain('keystroke "v" using command down')
  })

  it('generates Java/TS/Go/MySQL/Python/Markdown from nested JSON, evaluates regex, and computes URL/CIDR', () => {
    const sample = JSON.stringify({
      syn_bill_no: 'HEX001',
      total_amount: 88.5,
      lines: [{ sku_code: 'SKU1', qty: 3 }]
    })
    const javaOut = generateCodeFromJson(sample, 'java', 'OrderReq')
    expect(javaOut).toContain('public class OrderReq')
    expect(javaOut).toContain('@JsonProperty("syn_bill_no")')
    expect(javaOut).toContain('BigDecimal totalAmount')
    expect(javaOut).toContain('List<Line> lines')
    expect(generateCodeFromJson(sample, 'ts', 'OrderReq')).toContain('export interface OrderReq')
    expect(generateCodeFromJson(sample, 'go', 'OrderReq')).toContain('type OrderReq struct')
    expect(generateCodeFromJson(sample, 'mysql', 'OrderReq')).toContain('CREATE TABLE `order_req`')
    expect(generateCodeFromJson(sample, 'python', 'OrderReq')).toContain('@dataclass')
    expect(generateCodeFromJson(sample, 'markdown', 'OrderReq')).toContain('| `lines[].sku_code` |')

    const rx = evaluateRegexLab('(\\d{4})-(\\d{2})', 'g', '2026-12 and 2027-01', '$1/$2')
    expect(rx.valid).toBe(true)
    expect(rx.matches).toHaveLength(2)
    expect(rx.matches[0].groups).toEqual(['2026', '12'])
    expect(rx.replaced).toBe('2026/12 and 2027/01')

    const urlParts = parseUrlParts('https://api.example.com/orders?a=1&b=hello%20world#top')
    expect(urlParts?.params).toEqual([
      { key: 'a', value: '1', enabled: true },
      { key: 'b', value: 'hello world', enabled: true }
    ])
    expect(buildUrlFromParts(urlParts!)).toContain('a=1&b=hello+world#top')

    const cidr = calculateIpv4Cidr('192.168.10.25/24')
    expect(cidr?.networkAddress).toBe('192.168.10.0')
    expect(cidr?.broadcastAddress).toBe('192.168.10.255')
    expect(cidr?.subnetMask).toBe('255.255.255.0')
    expect(cidr?.usableHosts).toBe(254)
    expect(cidr?.isPrivate).toBe(true)

    // Reserved keywords & colliding field identifiers in Java / Go / Python codegen, plus addDaysToIsoDate NaN guard
    expect(addDaysToIsoDate('2026-12-01', Number.NaN)).toBeNull()
    expect(addDaysToIsoDate('2026-12-01', Number.POSITIVE_INFINITY)).toBeNull()

    const trickyJson = JSON.stringify({
      class: 'VIP',
      default: true,
      from: 'web',
      '2fa': 1,
      user_id: 10,
      userId: 20
    })
    const trickyJava = generateCodeFromJson(trickyJson, 'java', 'Tricky')
    expect(trickyJava).toContain('@JsonProperty("class")')
    expect(trickyJava).toContain('private String classVal;')
    expect(trickyJava).toContain('private Boolean defaultVal;')
    expect(trickyJava).toContain('private Long userId;')
    expect(trickyJava).toContain('private Long userId2;')

    const trickyGo = generateCodeFromJson(trickyJson, 'go', 'Tricky')
    expect(trickyGo).toContain('\tUserId int64 `json:"user_id"`')
    expect(trickyGo).toContain('\tUserId2 int64 `json:"userId"`')

    const trickyPy = generateCodeFromJson(trickyJson, 'python', 'Tricky')
    expect(trickyPy).toContain('    class_: str')
    expect(trickyPy).toContain('    from_: str')
    expect(trickyPy).toContain('    f_2fa: int')
    expect(trickyPy).toContain('    user_id: int')
    expect(trickyPy).toContain('    user_id2: int')
  })
})
