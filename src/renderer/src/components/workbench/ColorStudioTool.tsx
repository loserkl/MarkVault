// 颜色输入先解析成 RGB，再用于格式转换、色阶和对比度计算。
import { useMemo, useState } from 'react'
import { ArrowLeftRight, BookmarkPlus, Check, Copy, Palette, Pipette, Trash2 } from 'lucide-react'
import {
  createSavedContrastGroup,
  formatContrastGroupsMarkdown,
  type SavedContrastGroup
} from '@shared/waveEBuiltinHelpers'
import { Button, IconButton, Slider, TextField } from '../../ui'
import {
  CURATED_COLOR_SWATCHES,
  DEFAULT_BG_HEX,
  DEFAULT_COLOR_HEX,
  DEFAULT_GRADIENT_END_HEX,
  formatColorAll,
  generateColorHarmonies,
  generateShadeScale,
  parseColorInput,
  rgbToHexColor,
  wcagContrastRatio
} from '../../utils/workbenchExtras'
import { PasteClipboardButton, TextResultActions, useCopyFeedback, WorkbenchLayout, type WorkbenchToolProps } from './WorkbenchLayout'

interface EyeDropperCtor {
  new (): { open: () => Promise<{ sRGBHex: string }> }
}

export default function ColorStudioTool(tool: WorkbenchToolProps) {
  const [inputText, setInputText] = useState(DEFAULT_COLOR_HEX)
  const [rgb, setRgb] = useState(() => parseColorInput(DEFAULT_COLOR_HEX)!)
  const [bgHex, setBgHex] = useState(DEFAULT_BG_HEX)
  const [bgError, setBgError] = useState(false)
  const [pairName, setPairName] = useState('正文默认')
  const [savedGroups, setSavedGroups] = useState<SavedContrastGroup[]>([])
  const [gradEndHex, setGradEndHex] = useState(DEFAULT_GRADIENT_END_HEX)
  const [gradAngle, setGradAngle] = useState(135)
  const [inputError, setInputError] = useState(false)
  const { copiedKey, copyText } = useCopyFeedback(tool.onToast)

  const formats = useMemo(() => formatColorAll(rgb), [rgb])
  const parsedBgRgb = useMemo(() => parseColorInput(bgHex), [bgHex])
  const bgRgb = parsedBgRgb ?? { r: 255, g: 255, b: 255 }
  const contrast = useMemo(() => wcagContrastRatio(rgb, bgRgb), [bgRgb, rgb])
  const shades = useMemo(() => generateShadeScale(rgb), [rgb])
  const harmonies = useMemo(() => generateColorHarmonies(rgb), [rgb])
  const gradientCss = `background: linear-gradient(${gradAngle}deg, ${formats.hex} 0%, ${gradEndHex} 100%);`
  const canSavePair = !inputError && !bgError && Boolean(inputText.trim()) && Boolean(parsedBgRgb)
  const savedGroupsMarkdown = useMemo(() => formatContrastGroupsMarkdown(savedGroups), [savedGroups])

  const applyBgRaw = (raw: string) => {
    setBgHex(raw)
    setBgError(Boolean(raw.trim()) && !parseColorInput(raw))
  }

  const handleSaveContrastPair = () => {
    if (!canSavePair) return
    const next = createSavedContrastGroup({
      id: `pair-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: pairName,
      fgHex: formats.hex,
      bgHex: rgbToHexColor(bgRgb),
      ratio: contrast
    })
    setSavedGroups((prev) => [next, ...prev])
    tool.onToast(`已保存对比度配色组「${next.name}」`, 'success')
  }

  const applyHexOrRaw = (raw: string) => {
    setInputText(raw)
    if (!raw.trim()) {
      setInputError(false)
      return
    }
    const parsed = parseColorInput(raw)
    if (parsed) {
      setRgb(parsed)
      setInputError(false)
    } else {
      setInputError(true)
    }
  }

  const copyValue = (val: string, key: string) => copyText(val, key, `已复制 ${val}`)

  const pickFromScreen = async () => {
    const EyeDropperApi = (window as unknown as { EyeDropper?: EyeDropperCtor }).EyeDropper
    if (!EyeDropperApi) {
      tool.onToast('当前环境不支持屏幕滴管，可使用系统取色器或快捷键截图取色', 'info')
      return
    }
    try {
      const res = await new EyeDropperApi().open()
      if (res?.sRGBHex) {
        applyHexOrRaw(res.sRGBHex.toUpperCase())
        tool.onToast(`已取色 ${res.sRGBHex.toUpperCase()}`, 'success')
      }
    } catch {
      // user cancelled eyedropper
    }
  }

  const exportCssVars = shades.map((s) => `  --color-${s.step}: ${s.hex};`).join('\n')

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="配色与取色板"
      subtitle="色值互转、屏幕取色、对比度检测与色阶生成"
      icon={<Palette className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      onCopyResult={() => void copyText(formats.hex, 'hex', `已复制色值 ${formats.hex}`)}
      headerActions={
        <PasteClipboardButton
          label="粘贴色值"
          title="从剪贴板识别 HEX / RGB / HSL 色值"
          variant="secondary"
          onPaste={(text) => {
            const parsed = parseColorInput(text.trim())
            if (parsed) {
              applyHexOrRaw(text.trim())
            } else {
              tool.onToast('剪贴板内容不是有效的色值格式（支持 HEX / RGB / HSL）', 'info')
            }
          }}
          onToast={tool.onToast}
        />
      }
      statusBar={
        <span>
          当前 {formats.hex} · 对比度 {contrast}:1（{contrast >= 7 ? 'AAA 通过' : contrast >= 4.5 ? 'AA 正文通过' : contrast >= 3 ? 'AA 大字通过' : '对比度偏低'}）
        </span>
      }
      actions={
        <TextResultActions
          text={`:root {\n${exportCssVars}\n}`}
          title="CSS 色阶变量"
          tool={tool}
          language="css"
          compact
          copyLabel="复制色阶 CSS"
        />
      }
    >
      <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-4 space-y-4">
        {/* Top Row: Live Picker + Format Conversions */}
        <div className="mv-sheet-grid-2 gap-4">
          <div className="rounded-xl border border-separator/80 bg-elevated/60 p-3.5 space-y-3 min-w-0">
            <div className="flex items-start gap-3">
              <label className="relative h-14 w-14 shrink-0 rounded-xl border border-separator-strong overflow-hidden cursor-pointer shadow-card">
                <input
                  type="color"
                  value={formats.hex}
                  onChange={(e) => applyHexOrRaw(e.target.value.toUpperCase())}
                  className="absolute inset-0 h-full w-full opacity-0 cursor-pointer"
                  aria-label="选择颜色"
                />
                <span className="block h-full w-full" style={{ backgroundColor: formats.hex }} />
              </label>
              <div className="flex-1 min-w-0 space-y-1.5">
                <TextField
                  value={inputText}
                  onChange={(e) => applyHexOrRaw(e.target.value)}
                  placeholder={`输入 ${DEFAULT_COLOR_HEX} / rgb(...) / hsl(...)`}
                  error={inputError ? '未识别色值，支持 #HEX、rgb(...)、hsl(...)' : undefined}
                  className="font-mono"
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="secondary"
                    icon={<Pipette className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    onClick={() => void pickFromScreen()}
                  >
                    屏幕滴管取色
                  </Button>
                  <Button
                    size="xs"
                    variant="plain"
                    icon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    onClick={() => void copyValue(formats.hex, 'main-hex')}
                  >
                    复制 HEX
                  </Button>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap pt-1">
              {CURATED_COLOR_SWATCHES.map((sw) => (
                <button
                  key={sw.hex}
                  type="button"
                  data-composite-row="true"
                  title={`${sw.name} ${sw.hex}`}
                  onClick={() => applyHexOrRaw(sw.hex)}
                  style={{ backgroundColor: sw.hex }}
                  className={`h-6 w-6 rounded-full border border-separator-strong cursor-pointer transition-transform ${
                    formats.hex === sw.hex ? 'scale-110 ring-2 ring-accent ring-offset-1 ring-offset-window' : 'opacity-90 hover:opacity-100'
                  }`}
                />
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-separator/80 bg-elevated/60 p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-2 content-start min-w-0">
            {(
              [
                ['HEX', formats.hex],
                ['RGB', formats.rgb],
                ['HSL', formats.hsl],
                ['HSB', formats.hsb],
                ['CSS 变量', formats.cssVar]
              ] as const
            ).map(([label, val]) => (
              <div
                key={label}
                data-composite-row
                onClick={() => void copyValue(val, label)}
                className={`flex items-center justify-between gap-2 rounded-lg border border-separator/60 bg-window/70 hover:border-accent/60 px-2.5 py-2 cursor-pointer transition-colors ${
                  label === 'CSS 变量' ? 'sm:col-span-2' : ''
                }`}
              >
                <div className="min-w-0">
                  <div className="text-caption text-tertiary">{label}</div>
                  <div className="font-mono text-footnote text-primary truncate">{val}</div>
                </div>
                {copiedKey === label ? (
                  <Check className="w-3.5 h-3.5 text-success shrink-0" strokeWidth={2} />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-tertiary shrink-0" strokeWidth={1.75} />
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Shade Scale 50-950 */}
        <div className="rounded-xl border border-separator/80 bg-elevated/60 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-footnote font-semibold text-primary">Tailwind 风格 50–950 色阶（点击即复制）</span>
            <span className="text-caption text-tertiary">11 级明度阶梯</span>
          </div>
          <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-11 gap-1.5">
            {shades.map((s) => (
              <button
                key={s.step}
                type="button"
                data-composite-row="true"
                onClick={() => void copyValue(s.hex, `shade-${s.step}`)}
                className="flex flex-col items-center gap-1 group cursor-pointer"
                title={`点击复制 ${s.step}: ${s.hex}`}
              >
                <span
                  style={{ backgroundColor: s.hex }}
                  className="w-full h-11 rounded-lg border border-separator/50 group-hover:scale-105 transition-transform"
                />
                <span className="font-mono text-caption text-secondary">{s.step}</span>
                <span className="font-mono text-caption text-tertiary hidden xl:inline">{s.hex}</span>
              </button>
            ))}
          </div>
        </div>

        {/* WCAG Contrast + Gradient Studio */}
        <div className="mv-sheet-grid-2 gap-4">
          <div className="rounded-xl border border-separator/80 bg-elevated/60 p-3.5 space-y-3 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-footnote font-semibold text-primary">WCAG 无障碍对比度检测</span>
              <div className="flex items-center gap-1.5 shrink-0">
                <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 text-caption text-secondary">
                  <span>背景</span>
                  <input
                    type="color"
                    value={rgbToHexColor(bgRgb)}
                    onChange={(e) => applyBgRaw(e.target.value.toUpperCase())}
                    className="h-6 w-6 rounded-sm border border-separator cursor-pointer"
                  />
                </label>
                <div className="w-24">
                  <TextField
                    controlSize="sm"
                    value={bgHex}
                    onChange={(e) => applyBgRaw(e.target.value)}
                    placeholder={DEFAULT_BG_HEX}
                    error={bgError ? '背景色无效' : undefined}
                    className="font-mono"
                  />
                </div>
                <Button
                  size="xs"
                  variant="plain"
                  icon={<ArrowLeftRight className="w-3 h-3" strokeWidth={1.75} />}
                  onClick={() => {
                    const prevFg = formats.hex
                    applyHexOrRaw(rgbToHexColor(bgRgb))
                    applyBgRaw(prevFg)
                  }}
                >
                  互换
                </Button>
              </div>
            </div>
            <div
              style={{ backgroundColor: rgbToHexColor(bgRgb), color: formats.hex }}
              className="rounded-lg border border-separator/70 p-3.5 space-y-1"
            >
              <div className="text-headline font-semibold">Aa 标题大字示例 MarkVault</div>
              <div className="text-footnote">正文可读性预览：清晰、克制、无障碍达标。</div>
            </div>
            <div className="flex items-center gap-2 flex-wrap text-caption">
              <span className="font-mono font-semibold text-primary whitespace-nowrap">对比度 {contrast} : 1</span>
              <span className={`shrink-0 whitespace-nowrap px-2 py-0.5 rounded-full ${contrast >= 3 ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger'}`}>
                AA 大字 {contrast >= 3 ? '通过' : '未达标'}
              </span>
              <span className={`shrink-0 whitespace-nowrap px-2 py-0.5 rounded-full ${contrast >= 4.5 ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger'}`}>
                AA 正文 {contrast >= 4.5 ? '通过' : '未达标'}
              </span>
              <span className={`shrink-0 whitespace-nowrap px-2 py-0.5 rounded-full ${contrast >= 7 ? 'bg-success-soft text-success' : 'bg-subtle text-secondary'}`}>
                AAA {contrast >= 7 ? '通过' : '未达标'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-separator/60">
              <div className="flex-1 min-w-[120px]">
                <TextField
                  controlSize="sm"
                  value={pairName}
                  onChange={(e) => setPairName(e.target.value)}
                  placeholder="用途名称（如 正文默认）"
                />
              </div>
              <Button
                size="xs"
                variant="secondary"
                disabled={!canSavePair}
                icon={<BookmarkPlus className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={handleSaveContrastPair}
              >
                保存这一组
              </Button>
            </div>
            {!canSavePair && (
              <div className="text-caption text-danger">
                {inputError && bgError
                  ? '前景色与背景色均无效，请修正后再保存'
                  : inputError
                    ? '前景色输入无效，请修正后再保存'
                    : '背景色输入无效，请修正后再保存'}
              </div>
            )}
            {savedGroups.length > 0 && (
              <div className="space-y-1.5 pt-1 border-t border-separator/60">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-caption font-semibold text-secondary">已保存对比度配色组 ({savedGroups.length})</span>
                  <TextResultActions
                    compact
                    text={savedGroupsMarkdown}
                    title="配色对比度规范表"
                    tool={tool}
                    language=""
                    copyLabel="复制规范表"
                  />
                </div>
                <div className="space-y-1 max-h-36 overflow-y-auto mv-thin-scroll">
                  {savedGroups.map((g) => (
                    <div
                      key={g.id}
                      className="flex items-center justify-between gap-2 rounded-lg bg-window/80 border border-separator/60 px-2.5 py-1.5 text-caption"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="px-1.5 py-0.5 rounded-sm font-mono font-semibold border border-separator/60 shrink-0"
                          style={{ backgroundColor: g.bgHex, color: g.fgHex }}
                        >
                          Aa
                        </span>
                        <span className="font-medium text-primary truncate">{g.name}</span>
                        <span className="font-mono text-tertiary shrink-0">
                          {g.fgHex} / {g.bgHex} · {g.ratio}:1
                        </span>
                      </div>
                      <IconButton
                        size="xs"
                        label="删除配色组"
                        onClick={() => setSavedGroups((prev) => prev.filter((item) => item.id !== g.id))}
                      >
                        <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                      </IconButton>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-separator/80 bg-elevated/60 p-3.5 space-y-3 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-footnote font-semibold text-primary">CSS 渐变与和谐配色</span>
              <div className="flex items-center gap-2 shrink-0">
                <Slider
                  min={0}
                  max={360}
                  value={gradAngle}
                  onChange={(e) => setGradAngle(Number(e.target.value))}
                  className="w-20"
                  aria-label="渐变角度"
                />
                <span className="shrink-0 whitespace-nowrap font-mono text-caption text-secondary w-9 text-right tabular-nums">{gradAngle}°</span>
                <input
                  type="color"
                  value={gradEndHex}
                  onChange={(e) => setGradEndHex(e.target.value.toUpperCase())}
                  className="h-6 w-6 rounded-sm border border-separator cursor-pointer"
                />
              </div>
            </div>
            <div
              style={{ backgroundImage: `linear-gradient(${gradAngle}deg, ${formats.hex} 0%, ${gradEndHex} 100%)` }}
              onClick={() => void copyValue(gradientCss, 'grad-css')}
              title="点击复制 CSS 渐变代码"
              className="h-14 rounded-lg border border-separator/60 cursor-pointer"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {harmonies.map((h) => (
                <div key={h.label} className="flex items-center justify-between gap-2 rounded-lg bg-window/70 border border-separator/50 px-2.5 py-1.5 min-w-0">
                  <span className="shrink-0 whitespace-nowrap text-caption text-secondary">{h.label}</span>
                  <div className="flex items-center gap-1 shrink-0">
                    {h.colors.map((c, idx) => (
                      <button
                        key={`${h.label}-${idx}`}
                        type="button"
                        data-composite-row="true"
                        aria-label={`复制${h.label}色值 ${c}`}
                        title={`点击复制 ${c}`}
                        onClick={() => void copyValue(c, `${h.label}-${idx}`)}
                        style={{ backgroundColor: c }}
                        className="h-5 w-5 rounded-full border border-separator-strong cursor-pointer transition-transform hover:scale-110"
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </WorkbenchLayout>
  )
}
