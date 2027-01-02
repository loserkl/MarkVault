// 偏好面板订阅本机选项，修改后应用到当前窗口。
import { Select, Slider } from '../ui'
import { Check, FileText } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { ACCENTS, usePref } from '../utils/prefs'
import { SegmentedControl, Switch, Tooltip } from '../ui'

export function PreferenceRow({ label, description, children }: { label: string; description?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="text-body font-medium text-primary">{label}</div>
        {description && <p className="text-footnote text-tertiary mt-0.5">{description}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

export function SwitchPreferenceRow({
  label,
  description,
  checked,
  disabled = false,
  onChange
}: {
  label: string
  description?: string
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}) {
  const id = useId()
  return (
    <label
      htmlFor={id}
      className={`flex min-h-12 items-start justify-between gap-x-4 gap-y-2 px-4 py-3 select-none transition-colors duration-[var(--mv-dur-fast)] ${
        disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-subtle'
      }`}
    >
      <div className="min-w-0 flex-1">
        <div className="text-body font-medium text-primary">{label}</div>
        {description && <p className="text-footnote text-tertiary mt-0.5">{description}</p>}
      </div>
      <span className="shrink-0 mt-0.5 flex items-center">
        <Switch id={id} ariaLabel={label} checked={checked} disabled={disabled} onChange={onChange} />
      </span>
    </label>
  )
}

export function GeneralPreferences() {
  const [nickname, setNickname] = usePref('nickname')
  const [startup, setStartup] = usePref('startupView')
  const [newNoteLocation, setNewNoteLocation] = usePref('newNoteLocation')
  return (
    <>
      <PreferenceRow label="称呼" description="用于首页问候">
        <input className="mv-pref-input w-[220px]" aria-label="称呼" placeholder="如：小唐" value={nickname} maxLength={40} onChange={(event) => setNickname(event.target.value)} />
      </PreferenceRow>
      <PreferenceRow label="启动时打开" description="重新启动应用后生效">
        <SegmentedControl label="启动时打开" value={startup} onChange={setStartup} options={[{ value: 'home', label: '首页' }, { value: 'editor', label: '上次的页面' }]} />
      </PreferenceRow>
      <PreferenceRow label="默认新建位置">
        <SegmentedControl label="默认新建位置" value={newNoteLocation} onChange={setNewNoteLocation} options={[{ value: 'current', label: '当前文件夹' }, { value: 'root', label: '根目录' }]} />
      </PreferenceRow>
      <PreferenceRow label="语言"><Select controlSize="sm" className="w-[220px]" disabled ariaLabel="语言"><option>简体中文</option></Select></PreferenceRow>
    </>
  )
}

const accentNames: Record<(typeof ACCENTS)[number], string> = {
  ice: '主题默认',
  indigo: '靛蓝',
  ocean: '海蓝',
  forest: '森绿',
  amber: '琥珀',
  rose: '玫瑰',
  graphite: '石墨'
}

export function AppearancePreferences({ showAccents = true }: { showAccents?: boolean }) {
  const [accent, setAccent] = usePref('accent')
  const [density, setDensity] = usePref('density')
  const [railLabels, setRailLabels] = usePref('railLabels')
  const [fontSize] = usePref('fontSize')
  const [fontStyle] = usePref('fontStyle')
  return (
    <div className="space-y-4 p-4">
      {showAccents && <div>
        <h3 className="mb-2 text-body font-medium">强调色</h3>
        <div className="flex flex-wrap gap-x-5 gap-y-3" role="group" aria-label="强调色">
          {ACCENTS.map((id) => (
            <Tooltip key={id} label={accentNames[id]}>
              <button type="button" className="mv-keyboard-focus mv-accent-choice" data-swatch={id} aria-pressed={id === accent} onClick={() => setAccent(id)}>
                <span>{id === accent && <Check size={14} strokeWidth={2} />}</span>
                <small>{accentNames[id]}</small>
              </button>
            </Tooltip>
          ))}
        </div>
      </div>}
      <div className="mv-appearance-controls">
        <div className="space-y-2">
          <PreferenceRow label="界面密度">
            <SegmentedControl label="界面密度" value={density} onChange={setDensity} options={[{ value: 'comfortable', label: '舒适' }, { value: 'standard', label: '标准' }, { value: 'compact', label: '紧凑' }]} />
          </PreferenceRow>
          <SwitchPreferenceRow label="侧栏显示文字" checked={railLabels} onChange={setRailLabels} />
        </div>
        <div className={`rounded-xl border border-separator bg-chrome p-3 editor-font-${fontStyle}`}>
          <p className="mb-2 text-caption font-medium text-tertiary">实时预览</p>
          <div className="flex min-w-0 overflow-hidden rounded-lg border border-separator bg-window">
            <div className="bg-sidebar border-r border-hairline p-1.5" aria-hidden="true">
              <span className="flex items-center gap-1 rounded-sm bg-accent-soft px-1.5 py-1 text-accent">
                <FileText size={12} strokeWidth={1.75} />{railLabels && <small>笔记</small>}
              </span>
            </div>
            <div className="min-w-0 flex-1 bg-list p-1.5">
              <div className="rounded-md bg-selected px-2.5" style={{ paddingBlock: 'var(--mv-card-py)' }}>
                <strong className="mv-font-sample block truncate text-primary" style={{ fontSize }}>MarkVault 笔记示例</strong>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export function EditorPreferences() {
  const [fontSize, setFontSize] = usePref('fontSize')
  const [fontStyle, setFontStyle] = usePref('fontStyle')
  const [width, setWidth] = usePref('docWidth')
  const [height, setHeight] = usePref('lineHeight')
  const [spacing, setSpacing] = usePref('paraSpacing')
  const [firstLineIndent, setFirstLineIndent] = usePref('firstLineIndent')
  const [defaultView, setDefaultView] = usePref('defaultView')
  const [formatBar, setFormatBar] = usePref('formatBar')
  const [spellcheck, setSpellcheck] = usePref('spellcheck')
  const [indent, setIndent] = usePref('tabIndent')
  const [autoPair, setAutoPair] = usePref('autoPair')
  const [paste, setPaste] = usePref('pasteTypography')
  const [compressLargeImages, setCompressLargeImages] = usePref('compressLargeImages')
  const [typewriter, setTypewriter] = usePref('typewriterMode')
  const [paragraph, setParagraph] = usePref('paragraphFocus')
  const toggles = [
    ['中文首行缩进', firstLineIndent, setFirstLineIndent],
    ['显示格式工具栏', formatBar, setFormatBar],
    ['拼写检查', spellcheck, setSpellcheck],
    ['自动配对括号', autoPair, setAutoPair],
    ['粘贴时自动中英排版', paste, setPaste],
    ['打字机滚动', typewriter, setTypewriter],
    ['段落聚焦', paragraph, setParagraph]
  ] as const
  return (
    <>
      <div className="bg-chrome/40 px-4 py-1.5 text-micro font-medium text-tertiary">写作与排版</div>
      <PreferenceRow label="正文字体"><SegmentedControl label="正文字体" value={fontStyle} onChange={setFontStyle} options={[{ value: 'sans', label: '系统' }, { value: 'serif', label: '衬线' }, { value: 'mono', label: '等宽' }]} /></PreferenceRow>
      <PreferenceRow label="正文字号"><label className="flex items-center gap-3 text-caption"><Slider aria-label="正文字号" min={13} max={20} value={fontSize} onChange={(event) => setFontSize(Number(event.target.value))} /><span className="w-9 text-right tabular-nums text-secondary">{fontSize}px</span></label></PreferenceRow>
      <PreferenceRow label="行高"><SegmentedControl label="行高" value={height} onChange={setHeight} options={[{ value: '1.45', label: '1.45' }, { value: '1.6', label: '1.6' }, { value: '1.75', label: '1.75' }, { value: '1.9', label: '1.9' }, { value: '2.1', label: '2.1' }]} /></PreferenceRow>
      <PreferenceRow label="段落间距"><SegmentedControl label="段落间距" value={spacing} onChange={setSpacing} options={[{ value: 'compact', label: '紧凑' }, { value: 'standard', label: '标准' }, { value: 'loose', label: '宽松' }]} /></PreferenceRow>
      <PreferenceRow label="正文宽度"><SegmentedControl label="正文宽度" value={width} onChange={setWidth} options={[{ value: 'narrow', label: '窄' }, { value: 'standard', label: '标准' }, { value: 'wide', label: '宽' }, { value: 'full', label: '全宽' }]} /></PreferenceRow>
      <PreferenceRow label="默认视图"><SegmentedControl label="默认视图" value={defaultView} onChange={setDefaultView} options={[{ value: 'edit', label: '写作' }, { value: 'split', label: '源码' }, { value: 'preview', label: '阅读' }]} /></PreferenceRow>
      <PreferenceRow label="Tab 缩进" description="适用于源码编辑"><SegmentedControl label="Tab 缩进" value={indent} onChange={setIndent} options={[{ value: '2', label: '2 空格' }, { value: '4', label: '4 空格' }]} /></PreferenceRow>
      <div className="bg-chrome/40 px-4 py-1.5 text-micro font-medium text-tertiary">智能辅助与专注</div>
      <div className="mv-settings-split-grid">
        {toggles.map(([label, value, setter]) => (
          <SwitchPreferenceRow key={label} label={label} checked={value} onChange={setter} />
        ))}
        <SwitchPreferenceRow
          label="超大图片粘贴自动压缩"
          description="超过 1.5 MB 的 PNG / JPG 自动转为 WebP"
          checked={compressLargeImages}
          onChange={setCompressLargeImages}
        />
      </div>
    </>
  )
}
