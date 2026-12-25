import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { copyTextToClipboard } from '../../utils/clipboardWrite'

const IS_MAC = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent)
const PASTE_LABEL = IS_MAC ? '⌘V' : 'Ctrl+V'
import {
  Clipboard,
  Copy,
  Download,
  ExternalLink,
  FileUp,
  Image as ImageIcon,
  Mail,
  NotebookPen,
  QrCode,
  ShieldAlert,
  Trash2,
  UserSquare2,
  Wifi
} from 'lucide-react'
import { buildQrInsertDefaults, isQrRenderFresh } from '@shared/waveEBuiltinHelpers'
import {
  Button,
  IconButton,
  SegmentedControl,
  Select,
  Slider,
  Switch,
  TextField
} from '../../ui'
import {
  imageData,
  imageFileToPng,
  imageUrlToBlob,
  QR_COLOR_PRESETS,
  renderStyledQrAssets
} from './imageUtils'
import { SplitPane } from './SplitPane'
import {
  downloadLocalFile,
  formatWorkbenchError,
  PaneHeader,
  TextResultActions,
  WorkbenchErrorBanner,
  WorkbenchLayout,
  workbenchFlushEditorClass,
  useInitialToolText,
  type WorkbenchToolProps
} from './WorkbenchLayout'

type BuilderKind = 'text' | 'wifi' | 'vcard' | 'contact'

interface QrCornerLoc {
  topLeftCorner: { x: number; y: number }
  topRightCorner: { x: number; y: number }
  bottomRightCorner: { x: number; y: number }
  bottomLeftCorner: { x: number; y: number }
}

function escapeWifi(v: string): string {
  return v.replace(/([\\;,:"])/g, '\\$1')
}

function parseDecodedAction(text: string):
  | { kind: 'url'; url: string }
  | { kind: 'wifi'; ssid: string; password: string; security: string }
  | { kind: 'json'; formatted: string }
  | null {
  const t = text.trim()
  if (/^https?:\/\/[^\s]+$/i.test(t)) return { kind: 'url', url: t }
  if (t.startsWith('WIFI:')) {
    const body = t.slice(5)
    const ssid = /(?:^|;)S:((?:\\.|[^;])*)/.exec(body)?.[1]?.replace(/\\(.)/g, '$1') ?? ''
    const password = /(?:^|;)P:((?:\\.|[^;])*)/.exec(body)?.[1]?.replace(/\\(.)/g, '$1') ?? ''
    const security = /(?:^|;)T:([^;]*)/.exec(body)?.[1] ?? 'WPA'
    if (ssid) return { kind: 'wifi', ssid, password, security }
  }
  if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) {
    try {
      return { kind: 'json', formatted: JSON.stringify(JSON.parse(t), null, 2) }
    } catch {
      return null
    }
  }
  return null
}

export default function QrTool(tool: WorkbenchToolProps) {
  const [mode, setMode] = useState<'generate' | 'decode'>('generate')

  // Generate mode — structured payload builders
  const [builder, setBuilder] = useState<BuilderKind>('text')
  const [rawText, setRawText] = useState('https://markvault.app')
  useInitialToolText(tool.initialText, setRawText)
  const [wifiSsid, setWifiSsid] = useState('')
  const [wifiPass, setWifiPass] = useState('')
  const [wifiEnc, setWifiEnc] = useState<'WPA' | 'WEP' | 'nopass'>('WPA')
  const [wifiHidden, setWifiHidden] = useState(false)
  const [vcardName, setVcardName] = useState('')
  const [vcardOrg, setVcardOrg] = useState('')
  const [vcardPhone, setVcardPhone] = useState('')
  const [vcardEmail, setVcardEmail] = useState('')
  const [contactKind, setContactKind] = useState<'mailto' | 'tel'>('mailto')
  const [contactTarget, setContactTarget] = useState('')
  const [contactSubject, setContactSubject] = useState('')

  // Visual styling
  const [presetId, setPresetId] = useState(QR_COLOR_PRESETS[0].id)
  const [transparentBg, setTransparentBg] = useState(false)
  const [size, setSize] = useState(512)
  const [margin, setMargin] = useState(3)
  const [level, setLevel] = useState<'L' | 'M' | 'Q' | 'H'>('M')
  const [monogram, setMonogram] = useState('')
  const [logoDataUrl, setLogoDataUrl] = useState('')
  const [caption, setCaption] = useState('')

  const [preview, setPreview] = useState('')
  const [svgMarkup, setSvgMarkup] = useState('')
  const [generatedKey, setGeneratedKey] = useState('')
  const [showInsertConfirm, setShowInsertConfirm] = useState(false)
  const [insertCaption, setInsertCaption] = useState('')
  const [insertingNote, setInsertingNote] = useState(false)

  // Decode mode
  const [sourceImage, setSourceImage] = useState('')
  const [decoded, setDecoded] = useState('')
  const [detectedPoly, setDetectedPoly] = useState<{ loc: QrCornerLoc; w: number; h: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState('')

  const decodeFileRef = useRef<HTMLInputElement>(null)
  const logoFileRef = useRef<HTMLInputElement>(null)
  const genSeq = useRef(0)
  const decodeSeq = useRef(0)

  const activePreset = useMemo(
    () => QR_COLOR_PRESETS.find((p) => p.id === presetId) ?? QR_COLOR_PRESETS[0],
    [presetId]
  )

  const compiledPayload = useMemo(() => {
    if (builder === 'text') return rawText
    if (builder === 'wifi') {
      if (!wifiSsid.trim()) return ''
      const passPart = wifiEnc === 'nopass' ? '' : `P:${escapeWifi(wifiPass)};`
      return `WIFI:T:${wifiEnc};S:${escapeWifi(wifiSsid.trim())};${passPart}${wifiHidden ? 'H:true;' : ''};`
    }
    if (builder === 'vcard') {
      if (!vcardName.trim() && !vcardPhone.trim() && !vcardEmail.trim()) return ''
      return [
        'BEGIN:VCARD',
        'VERSION:3.0',
        vcardName.trim() ? `FN:${vcardName.trim()}` : '',
        vcardOrg.trim() ? `ORG:${vcardOrg.trim()}` : '',
        vcardPhone.trim() ? `TEL:${vcardPhone.trim()}` : '',
        vcardEmail.trim() ? `EMAIL:${vcardEmail.trim()}` : '',
        'END:VCARD'
      ]
        .filter(Boolean)
        .join('\n')
    }
    if (!contactTarget.trim()) return ''
    if (contactKind === 'tel') return `tel:${contactTarget.trim()}`
    return `mailto:${contactTarget.trim()}${contactSubject.trim() ? `?subject=${encodeURIComponent(contactSubject.trim())}` : ''}`
  }, [
    builder,
    rawText,
    wifiSsid,
    wifiPass,
    wifiEnc,
    wifiHidden,
    vcardName,
    vcardOrg,
    vcardPhone,
    vcardEmail,
    contactKind,
    contactTarget,
    contactSubject
  ])

  const payloadBytes = useMemo(() => new TextEncoder().encode(compiledPayload).length, [compiledPayload])
  const currentRenderKey = useMemo(
    () =>
      `${compiledPayload}|${size}|${margin}|${level}|${presetId}|${transparentBg ? 1 : 0}|${logoDataUrl.length}|${monogram}|${caption}`,
    [compiledPayload, size, margin, level, presetId, transparentBg, logoDataUrl, monogram, caption]
  )
  const qrFresh = useMemo(
    () => isQrRenderFresh(generatedKey, currentRenderKey, Boolean(preview), error),
    [generatedKey, currentRenderKey, preview, error]
  )
  const insertDefaults = useMemo(
    () =>
      buildQrInsertDefaults({
        builder,
        rawText,
        wifiSsid,
        vcardName,
        contactTarget,
        customCaption: caption
      }),
    [builder, rawText, wifiSsid, vcardName, contactTarget, caption]
  )

  // Real-time debounced QR generation (120ms, clears freshness on failure so stale QR can never be inserted!)
  useEffect(() => {
    if (mode !== 'generate') return
    if (!compiledPayload.trim()) {
      setPreview('')
      setSvgMarkup('')
      setGeneratedKey('')
      setError('')
      setShowInsertConfirm(false)
      return
    }
    const request = ++genSeq.current
    const targetKey = currentRenderKey
    const timer = window.setTimeout(async () => {
      try {
        const { png, svg } = await renderStyledQrAssets({
          text: compiledPayload,
          size,
          margin,
          level,
          dark: activePreset.dark,
          light: activePreset.light,
          transparentBg,
          logoDataUrl: logoDataUrl || undefined,
          monogram: monogram || undefined,
          caption: caption || undefined
        })
        if (genSeq.current !== request) return
        setPreview(png)
        setSvgMarkup(svg)
        setGeneratedKey(targetKey)
        setError('')
      } catch (err) {
        if (genSeq.current === request) {
          setGeneratedKey('')
          setShowInsertConfirm(false)
          const msg = formatWorkbenchError(err, '生成二维码失败')
          setError(/too big|too long|cannot contain/i.test(msg) ? '内容超过二维码容量上限，请精简文本或降低纠错级别' : msg)
        }
      }
    }, 120)
    return () => window.clearTimeout(timer)
  }, [mode, compiledPayload, currentRenderKey, size, margin, level, activePreset, transparentBg, logoDataUrl, monogram, caption])

  const openInsertPreview = () => {
    if (!qrFresh) {
      tool.onToast('当前二维码尚未生成完成或存在错误，请先修正内容后再插入', 'info')
      return
    }
    setInsertCaption(insertDefaults.defaultCaption)
    setShowInsertConfirm(true)
  }

  const confirmInsertQrToNote = async () => {
    if (!qrFresh || !preview || insertingNote) return
    if (!tool.hasActiveNote) {
      tool.onToast('请先在主窗口打开一篇可编辑的笔记', 'info')
      return
    }
    setInsertingNote(true)
    try {
      const base64 = preview.includes(',') ? preview.slice(preview.indexOf(',') + 1) : preview
      const safeCaption = insertCaption.trim() || insertDefaults.defaultCaption
      const res = await window.api.insertPluginWithAttachments({
        requestId: `qr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        markdownTemplate: `![${safeCaption}]({{QR_0}})\n\n*${safeCaption}*\n`,
        attachments: [
          {
            placeholder: '{{QR_0}}',
            dataBase64: base64,
            fileName: `qr-${Date.now()}.png`,
            mimeType: 'image/png'
          }
        ]
      })
      if (res.ok) {
        setShowInsertConfirm(false)
        tool.onToast(
          tool.activeNoteTitle
            ? `已将二维码插入《${tool.activeNoteTitle}》`
            : '已将二维码插入当前笔记',
          'success'
        )
      } else {
        tool.onToast(res.error || '插入失败，请重试', 'info')
      }
    } catch (err) {
      tool.onToast(formatWorkbenchError(err, '插入二维码失败'), 'error')
    } finally {
      setInsertingNote(false)
    }
  }

  const decodeImage = useCallback(async (read: () => Promise<string>) => {
    const request = ++decodeSeq.current
    setError('')
    setBusy(true)
    setDetectedPoly(null)
    try {
      const img = await read()
      if (decodeSeq.current !== request) return
      setSourceImage(img)
      setDecoded('')
      const [{ default: jsQR }, whitePixels] = await Promise.all([import('jsqr'), imageData(img, 2048, 'light')])
      if (decodeSeq.current !== request) return
      let px = whitePixels
      let result = jsQR(px.data, px.width, px.height, { inversionAttempts: 'attemptBoth' })
      if (!result) {
        px = await imageData(img, 2048, 'dark')
        if (decodeSeq.current !== request) return
        result = jsQR(px.data, px.width, px.height, { inversionAttempts: 'attemptBoth' })
      }
      if (result) {
        setDecoded(result.data)
        if (result.location) {
          setDetectedPoly({ loc: result.location, w: px.width, h: px.height })
        }
      } else {
        setError('未检测到二维码，请确保图片包含完整清晰的二维码定位角')
      }
    } catch (err) {
      if (decodeSeq.current === request) setError(formatWorkbenchError(err, '识别二维码失败'))
    } finally {
      if (decodeSeq.current === request) setBusy(false)
    }
  }, [])

  const pasteToDecode = useCallback(
    () =>
      void decodeImage(async () => {
        const next = await window.api.readWorkbenchClipboard(true)
        if (next?.kind !== 'image') throw new Error('剪贴板中暂无图片')
        return next.value
      }),
    [decodeImage]
  )

  useEffect(() => {
    if (mode !== 'decode') return
    const onPaste = (event: ClipboardEvent) => {
      if (busy) return
      const f = Array.from(event.clipboardData?.items ?? [])
        .find((i) => i.type.startsWith('image/'))
        ?.getAsFile()
      if (!f) return
      event.preventDefault()
      void decodeImage(() => imageFileToPng(f, 2048))
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [mode, busy, decodeImage])

  const decodedAction = useMemo(() => (decoded ? parseDecodedAction(decoded) : null), [decoded])

  const copyQrPng = () => {
    if (!preview || !qrFresh) return
    void window.api
      .writeWorkbenchImage(preview)
      .then((ok) => tool.onToast(ok ? '二维码图片已复制到剪贴板' : '复制失败', ok ? 'success' : 'error'))
      .catch((err) => setError(formatWorkbenchError(err, '复制二维码失败')))
  }

  const generateLeftPane = (
    <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
      <div className="shrink-0 px-3 py-2 border-b border-separator/70 bg-list/40 flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl<BuilderKind>
          size="sm"
          value={builder}
          onChange={setBuilder}
          options={[
            { value: 'text', label: '文本/网址' },
            { value: 'wifi', label: 'Wi-Fi' },
            { value: 'vcard', label: '名片' },
            { value: 'contact', label: '邮件/电话' }
          ]}
        />
        <span className="shrink-0 whitespace-nowrap text-caption text-tertiary tabular-nums">{payloadBytes} / 2953 B</span>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3.5 space-y-4">
        {/* Payload Input */}
        {builder === 'text' && (
          <textarea
            aria-label="二维码内容"
            rows={5}
            maxLength={2953}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder="输入网址或文本"
            className="w-full min-h-[120px] resize-none rounded-lg border border-separator-strong bg-[var(--mv-code-card-bg)] p-3 font-mono text-footnote text-primary focus:outline-none focus:border-accent select-text"
          />
        )}

        {builder === 'wifi' && (
          <div className="rounded-xl border border-separator bg-list/30 p-3 space-y-2.5">
            <div className="flex items-center gap-1.5 text-caption font-semibold text-primary">
              <Wifi className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
              <span>扫码直连 Wi-Fi 配置</span>
            </div>
            <TextField label="Wi-Fi 名称 (SSID)" value={wifiSsid} onChange={(e) => setWifiSsid(e.target.value)} placeholder="Office-5G" />
            <div className="grid grid-cols-[repeat(auto-fit,minmax(140px,1fr))] gap-2.5">
              <TextField label="密码" value={wifiPass} onChange={(e) => setWifiPass(e.target.value)} placeholder="输入 Wi-Fi 密码" />
              <Select label="加密方式" value={wifiEnc} onChange={(e) => setWifiEnc(e.target.value as 'WPA' | 'WEP' | 'nopass')}>
                <option value="WPA">WPA / WPA2</option>
                <option value="WEP">WEP</option>
                <option value="nopass">无密码</option>
              </Select>
            </div>
            <label className="inline-flex items-center gap-1.5 text-caption text-secondary cursor-pointer select-none">
              <Switch checked={wifiHidden} onChange={setWifiHidden} ariaLabel="隐藏网络 (Hidden SSID)" />
              <span>隐藏网络 (Hidden SSID)</span>
            </label>
          </div>
        )}

        {builder === 'vcard' && (
          <div className="rounded-xl border border-separator bg-list/30 p-3 space-y-2.5">
            <div className="flex items-center gap-1.5 text-caption font-semibold text-primary">
              <UserSquare2 className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
              <span>电子名片 (vCard 3.0)</span>
            </div>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(140px,1fr))] gap-2.5">
              <TextField label="姓名" value={vcardName} onChange={(e) => setVcardName(e.target.value)} placeholder="张明" />
              <TextField label="公司 / 团队" value={vcardOrg} onChange={(e) => setVcardOrg(e.target.value)} placeholder="MarkVault Studio" />
              <TextField label="手机号" value={vcardPhone} onChange={(e) => setVcardPhone(e.target.value)} placeholder="+86 138-0000-0000" />
              <TextField label="邮箱" value={vcardEmail} onChange={(e) => setVcardEmail(e.target.value)} placeholder="name@example.com" />
            </div>
          </div>
        )}

        {builder === 'contact' && (
          <div className="rounded-xl border border-separator bg-list/30 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-caption font-semibold text-primary inline-flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                <span>快速联系码</span>
              </span>
              <SegmentedControl<'mailto' | 'tel'>
                size="sm"
                value={contactKind}
                onChange={setContactKind}
                options={[
                  { value: 'mailto', label: '发邮件' },
                  { value: 'tel', label: '拨电话' }
                ]}
              />
            </div>
            <TextField
              label={contactKind === 'mailto' ? '收件邮箱' : '电话号码'}
              value={contactTarget}
              onChange={(e) => setContactTarget(e.target.value)}
              placeholder={contactKind === 'mailto' ? 'support@example.com' : '+86 13800138000'}
            />
            {contactKind === 'mailto' && (
              <TextField label="邮件主题（可选）" value={contactSubject} onChange={(e) => setContactSubject(e.target.value)} placeholder="合作咨询" />
            )}
          </div>
        )}

        {/* Visual Styling Studio */}
        <div className="rounded-xl border border-separator bg-list/30 p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-caption font-semibold text-primary">外观与品牌定制</span>
            <label className="inline-flex items-center gap-1.5 text-caption text-secondary cursor-pointer select-none">
              <Switch checked={transparentBg} onChange={setTransparentBg} ariaLabel="透明背景" />
              <span>透明背景</span>
            </label>
          </div>

          {/* Color theme presets */}
          <div className="flex items-center gap-1.5 flex-wrap">
            {QR_COLOR_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                data-composite-row
                aria-pressed={presetId === p.id}
                onClick={() => setPresetId(p.id)}
                className={`px-2 py-1 rounded-lg border text-caption inline-flex items-center gap-1.5 transition-colors duration-[var(--mv-dur-fast)] ${
                  presetId === p.id
                    ? 'border-accent bg-accent-soft/60 text-accent font-medium'
                    : 'border-separator bg-window text-secondary hover:border-separator-strong'
                }`}
              >
                <span
                  className="w-3.5 h-3.5 rounded-sm border border-separator-strong shrink-0"
                  style={{ backgroundColor: p.dark }}
                />
                <span>{p.label}</span>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))] gap-2.5">
            <Select controlSize="sm" label="导出尺寸" value={String(size)} onChange={(e) => setSize(Number(e.target.value))}>
              <option value="256">256 × 256</option>
              <option value="512">512 × 512</option>
              <option value="1024">1024 × 1024</option>
              <option value="2048">2048 × 2048</option>
            </Select>
            <Select
              controlSize="sm"
              label="纠错级别"
              value={logoDataUrl || monogram.trim() ? 'H' : level}
              disabled={Boolean(logoDataUrl || monogram.trim())}
              onChange={(e) => setLevel(e.target.value as 'L' | 'M' | 'Q' | 'H')}
            >
              <option value="L">L (7%)</option>
              <option value="M">M (15%)</option>
              <option value="Q">Q (25%)</option>
              <option value="H">H (30% 最高)</option>
            </Select>
            <div className="space-y-1">
              <div className="flex items-center justify-between text-footnote font-medium text-secondary">
                <span>静区留白</span>
                <span className="font-mono text-caption tabular-nums">{margin}</span>
              </div>
              <div className="h-7 flex items-center">
                <Slider min={0} max={8} step={1} value={margin} onChange={(e) => setMargin(Number(e.target.value))} aria-label="二维码静区边距" className="w-full" />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-2.5">
            <div className="space-y-1">
              <label className="text-footnote font-medium text-secondary block">中心徽章文字（最多 3 字）</label>
              <div className="flex items-center gap-1.5">
                <TextField
                  controlSize="sm"
                  value={monogram}
                  maxLength={3}
                  onChange={(e) => {
                    setMonogram(e.target.value)
                    if (e.target.value) setLogoDataUrl('')
                  }}
                  placeholder="如 MV"
                />
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<ImageIcon className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  onClick={() => logoFileRef.current?.click()}
                  title="上传中心 Logo 图片"
                >
                  Logo
                </Button>
                {logoDataUrl && (
                  <IconButton size="xs" label="移除 Logo" onClick={() => setLogoDataUrl('')}>
                    <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                )}
              </div>
            </div>
            <TextField
              controlSize="sm"
              label="底部说明文字（可选）"
              value={caption}
              maxLength={40}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="如：扫码查看文档"
            />
          </div>
        </div>
      </div>
    </div>
  )

  const generateRightPane = (
    <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
      <PaneHeader
        title="实时预览"
        badge={<span className="text-caption text-tertiary font-normal tabular-nums">{size} px · {logoDataUrl || monogram.trim() ? 'H 级纠错' : `${level} 级纠错`}</span>}
      />
      <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll flex flex-col items-center justify-center p-5 bg-subtle/40 gap-4">
        {showInsertConfirm && qrFresh && preview && (
          <div className="w-full max-w-sm rounded-xl border border-accent/40 bg-elevated p-3 space-y-2.5 text-caption">
            <div className="font-semibold text-primary">
              确认插入{tool.activeNoteTitle ? `《${tool.activeNoteTitle}》` : '当前笔记'}
            </div>
            <TextField
              controlSize="sm"
              label="图片说明（可编辑）"
              value={insertCaption}
              onChange={(e) => setInsertCaption(e.target.value)}
              placeholder="输入说明文字…"
            />
            {insertDefaults.securityNotice && (
              <div className="flex items-start gap-1.5 rounded-lg bg-warning-soft/50 border border-warning/30 p-2 text-warning">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" strokeWidth={1.75} />
                <span>{insertDefaults.securityNotice}</span>
              </div>
            )}
            <div className="flex items-center justify-end gap-1.5">
              <Button size="xs" variant="plain" onClick={() => setShowInsertConfirm(false)}>
                取消
              </Button>
              <Button
                size="xs"
                variant="primary"
                loading={insertingNote}
                disabled={!tool.hasActiveNote}
                onClick={() => void confirmInsertQrToNote()}
              >
                确认插入
              </Button>
            </div>
          </div>
        )}
        {preview ? (
          <>
            <div
              className={`p-3.5 rounded-xl border border-separator shadow-card max-w-full ${
                transparentBg ? 'mv-thumb-checker' : 'bg-window'
              }`}
            >
              <img
                src={preview}
                alt="生成的二维码"
                className="w-full max-w-[260px] aspect-square object-contain rounded-md block"
              />
            </div>
            <p className="w-full max-w-xs text-center text-caption text-tertiary truncate font-mono" title={compiledPayload}>
              {compiledPayload}
            </p>
          </>
        ) : (
          <div className="text-center text-caption text-tertiary space-y-2">
            <QrCode className="w-10 h-10 mx-auto opacity-30" strokeWidth={1.75} />
            <p>等待输入</p>
          </div>
        )}
      </div>
    </div>
  )

  const decodeLeftPane = (
    <div
      className={`flex-1 min-h-0 flex flex-col overflow-hidden transition-colors duration-[var(--mv-dur-fast)] ${
        dragging ? 'bg-accent-soft/40' : 'bg-window'
      }`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDragging(true)
        }
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        setDragging(false)
        const f = e.dataTransfer.files[0]
        if (f && !busy) {
          e.preventDefault()
          void decodeImage(() => imageFileToPng(f, 2048))
        }
      }}
    >
      <PaneHeader
        title="二维码图片"
        actions={
          <div className="flex items-center gap-1">
            <Button size="xs" variant="secondary" icon={<FileUp className="w-3 h-3" strokeWidth={1.75} />} onClick={() => decodeFileRef.current?.click()}>
              选择图片
            </Button>
            <Button size="xs" variant="secondary" icon={<Clipboard className="w-3 h-3" strokeWidth={1.75} />} onClick={pasteToDecode}>
              粘贴图片
            </Button>
          </div>
        }
      />
      <div className="flex-1 min-h-0 p-4 flex items-center justify-center bg-subtle/40 overflow-hidden">
        {sourceImage ? (
          <div className="relative inline-flex max-w-full max-h-full">
            <img src={sourceImage} alt="待识别二维码" className="max-w-full max-h-[58vh] object-contain rounded-md shadow-card block" />
            {detectedPoly && (
              <svg
                viewBox={`0 0 ${detectedPoly.w} ${detectedPoly.h}`}
                className="absolute inset-0 w-full h-full pointer-events-none"
                preserveAspectRatio="none"
              >
                <polygon
                  points={[
                    detectedPoly.loc.topLeftCorner,
                    detectedPoly.loc.topRightCorner,
                    detectedPoly.loc.bottomRightCorner,
                    detectedPoly.loc.bottomLeftCorner
                  ]
                    .map((pt) => `${pt.x},${pt.y}`)
                    .join(' ')}
                  className="fill-success/20 stroke-success"
                  strokeWidth={2}
                  vectorEffect="non-scaling-stroke"
                />
              </svg>
            )}
          </div>
        ) : (
          <button
            type="button"
            data-composite-row
            onClick={() => decodeFileRef.current?.click()}
            className="w-full h-full min-h-[220px] px-4 text-center rounded-xl border-2 border-dashed border-separator-strong hover:border-accent/60 flex flex-col items-center justify-center gap-2 text-secondary"
          >
            <QrCode className="w-8 h-8 text-accent/70" strokeWidth={1.75} />
            <span className="text-footnote font-medium text-primary">直接 {PASTE_LABEL} 粘贴、拖入或选择含二维码的图片</span>
            <span className="text-caption text-tertiary">自动标出定位框并智能解析网址、Wi-Fi 与 JSON</span>
          </button>
        )}
      </div>
    </div>
  )

  const decodeRightPane = (
    <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
      <PaneHeader
        title="解析结果"
        actions={
          decoded && (
            <Button
              size="xs"
              variant="secondary"
              onClick={() => {
                setBuilder('text')
                setRawText(decoded)
                setMode('generate')
              }}
            >
              编辑并重新生成
            </Button>
          )
        }
      />

      {decodedAction && (
        <div className="shrink-0 p-3 border-b border-separator/70 bg-accent-soft/40 flex flex-wrap items-center justify-between gap-2.5 text-caption">
          {decodedAction.kind === 'url' && (
            <>
              <span className="min-w-0 flex-1 truncate font-mono text-primary">检测到链接：{decodedAction.url}</span>
              <Button
                size="xs"
                variant="primary"
                icon={<ExternalLink className="w-3 h-3" strokeWidth={1.75} />}
                onClick={() => window.open(decodedAction.url, '_blank', 'noopener')}
              >
                打开链接
              </Button>
            </>
          )}
          {decodedAction.kind === 'wifi' && (
            <>
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="font-semibold text-primary truncate">
                  Wi-Fi：{decodedAction.ssid} ({decodedAction.security})
                </div>
                {decodedAction.password && (
                  <div className="font-mono text-secondary truncate">密码：{decodedAction.password}</div>
                )}
              </div>
              {decodedAction.password && (
                <Button
                  size="xs"
                  variant="primary"
                  icon={<Copy className="w-3 h-3" strokeWidth={1.75} />}
                  onClick={() =>
                    void copyTextToClipboard(decodedAction.password).then((ok) =>
                      tool.onToast(ok ? 'Wi-Fi 密码已复制' : '复制密码失败', ok ? 'success' : 'error')
                    )
                  }
                >
                  复制密码
                </Button>
              )}
            </>
          )}
          {decodedAction.kind === 'json' && (
            <>
              <span className="text-primary">检测到 JSON 数据</span>
              <Button size="xs" variant="primary" onClick={() => setDecoded(decodedAction.formatted)}>
                格式化 JSON
              </Button>
            </>
          )}
        </div>
      )}

      <textarea
        aria-label="二维码识别结果"
        className={workbenchFlushEditorClass}
        value={decoded}
        readOnly={busy}
        onChange={(e) => setDecoded(e.target.value)}
        placeholder={busy ? '识别中…' : undefined}
        spellCheck={false}
      />
    </div>
  )

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="二维码工具"
      icon={<QrCode className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      onPrimary={mode === 'generate' ? copyQrPng : pasteToDecode}
      headerActions={
        <SegmentedControl<'generate' | 'decode'>
          size="sm"
          value={mode}
          onChange={(next) => {
            setError('')
            setMode(next)
          }}
          options={[
            { value: 'generate', label: '生成工作室' },
            { value: 'decode', label: '扫码识别' }
          ]}
        />
      }
      statusBar={
        <span className="truncate">
          {mode === 'generate'
            ? '输入即实时生成 · 嵌入 Logo/文字时自动切换 H 级高纠错'
            : `支持 ${PASTE_LABEL} 直接粘贴截图识别 · 自动高亮定位框`}
        </span>
      }
      actions={
        mode === 'generate' ? (
          <>
            <Button
              size="sm"
              variant="secondary"
              disabled={!qrFresh || !svgMarkup}
              onClick={() => {
                downloadLocalFile(new Blob([svgMarkup], { type: 'image/svg+xml' }), 'MarkVault-QR.svg')
                tool.onToast('SVG 矢量二维码已保存', 'success')
              }}
            >
              保存 SVG
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={!qrFresh}
              icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => {
                downloadLocalFile(imageUrlToBlob(preview), 'MarkVault-QR.png')
                tool.onToast('PNG 二维码已保存', 'success')
              }}
            >
              保存 PNG
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={!qrFresh || !tool.hasActiveNote}
              icon={<NotebookPen className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={openInsertPreview}
            >
              {tool.activeNoteTitle ? `插入《${tool.activeNoteTitle}》` : '插入二维码到笔记'}
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={!qrFresh}
              icon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={copyQrPng}
            >
              复制图片
            </Button>
          </>
        ) : (
          <TextResultActions compact text={decoded} title="二维码解析结果" tool={tool} disabled={busy} />
        )
      }
    >
      <input
        ref={decodeFileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void decodeImage(() => imageFileToPng(f, 2048))
        }}
      />
      <input
        ref={logoFileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) {
            void imageFileToPng(f, 256)
              .then((url) => {
                setLogoDataUrl(url)
                setMonogram('')
              })
              .catch((err) => {
                setError(formatWorkbenchError(err, '读取 Logo 图片失败'))
              })
          }
        }}
      />
      <WorkbenchErrorBanner error={error} onDismiss={() => setError('')} />
      {mode === 'generate' ? (
        <SplitPane storageKey="mv:split:qr:gen" defaultRatio={52} first={generateLeftPane} second={generateRightPane} />
      ) : (
        <SplitPane storageKey="mv:split:qr:dec" defaultRatio={50} first={decodeLeftPane} second={decodeRightPane} />
      )}
    </WorkbenchLayout>
  )
}
