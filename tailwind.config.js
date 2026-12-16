// 主题色使用 CSS 变量，工具类的透明度由颜色混合实现。
const withAlpha = (variable) => ({ opacityValue }) =>
  opacityValue === undefined || opacityValue === '1' || opacityValue.startsWith('var(')
    ? `var(${variable})`
    : `color-mix(in srgb, var(${variable}) calc(${opacityValue} * 100%), transparent)`

/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: ['./src/renderer/index.html', './src/renderer/src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: 'var(--mv-font-sans)',
        mono: 'var(--mv-font-mono)'
      },
      colors: {
        chrome: withAlpha('--mv-bg-chrome'),
        hairline: withAlpha('--mv-hairline'),
        shell: withAlpha('--mv-bg-shell'),
        window: withAlpha('--mv-bg-window'),
        sidebar: withAlpha('--mv-bg-sidebar'),
        list: withAlpha('--mv-bg-list'),
        elevated: withAlpha('--mv-bg-elevated'),
        popover: withAlpha('--mv-bg-popover'),
        subtle: withAlpha('--mv-bg-subtle'),
        'subtle-hover': withAlpha('--mv-bg-subtle-hover'),
        selected: withAlpha('--mv-bg-selected'),
        overlay: withAlpha('--mv-bg-overlay'),
        hud: withAlpha('--mv-bg-hud'),
        'hud-text': withAlpha('--mv-text-hud'),
        accent: withAlpha('--mv-fill-accent'),
        'accent-hover': withAlpha('--mv-fill-accent-hover'),
        'accent-soft': withAlpha('--mv-fill-accent-soft'),
        important: withAlpha('--mv-fill-important'),
        'important-soft': withAlpha('--mv-fill-important-soft'),
        ink: withAlpha('--mv-btn-ink'),
        'ink-hover': withAlpha('--mv-btn-ink-hover'),
        'on-ink': withAlpha('--mv-text-on-ink'),
        danger: withAlpha('--mv-fill-danger'),
        'on-danger': withAlpha('--mv-text-on-danger'),
        'danger-hover': withAlpha('--mv-fill-danger-hover'),
        'danger-soft': withAlpha('--mv-fill-danger-soft'),
        warning: withAlpha('--mv-fill-warning'),
        'warning-soft': withAlpha('--mv-fill-warning-soft'),
        success: withAlpha('--mv-fill-success'),
        'success-soft': withAlpha('--mv-fill-success-soft'),
        primary: withAlpha('--mv-text-primary'),
        secondary: withAlpha('--mv-text-secondary'),
        tertiary: withAlpha('--mv-text-tertiary'),
        'on-accent': withAlpha('--mv-text-on-accent'),
        separator: withAlpha('--mv-separator'),
        'separator-strong': withAlpha('--mv-separator-strong')
      },
      zIndex: {
        sticky: "var(--mv-z-sticky)",
        "editor-float": "var(--mv-z-editor-float)",
        "editor-popover": "var(--mv-z-editor-popover)",
        panel: "var(--mv-z-panel)",
        modal: "var(--mv-z-modal)",
        "modal-nested": "var(--mv-z-modal-nested)",
        confirm: "var(--mv-z-confirm)",
        popover: "var(--mv-z-popover)",
        toast: "var(--mv-z-toast)",
        tooltip: "var(--mv-z-tooltip)"
      },
      fontSize: {
        micro: ['11.5px', { lineHeight: '16px' }],
        display: ['28px', { lineHeight: '36px', fontWeight: '700' }],
        caption: ['12px', { lineHeight: '17px' }],
        footnote: ['13px', { lineHeight: '18px' }],
        body: ['var(--mv-ui-font)', { lineHeight: '20px' }],
        callout: ['14px', { lineHeight: '20px', fontWeight: '600' }],
        headline: ['15.5px', { lineHeight: '22px', fontWeight: '600' }],
        title: ['22px', { lineHeight: '30px', fontWeight: '700' }],
        'doc-title': ['27px', { lineHeight: '35px', fontWeight: '700' }]
      },
      borderRadius: {
        xs: '4px',
        sm: 'var(--mv-radius-sm)',
        md: 'var(--mv-radius-md)',
        lg: 'var(--mv-radius-lg)',
        xl: 'var(--mv-radius-xl)'
      },
      boxShadow: {
        xs: 'var(--mv-shadow-xs)',
        control: 'var(--mv-shadow-control)',
        inset: 'var(--mv-shadow-inset)',
        'floating-bar': 'var(--mv-shadow-floating-bar)',
        card: 'var(--mv-shadow-card)',
        'card-hover': 'var(--mv-shadow-card-hover)',
        popover: 'var(--mv-shadow-popover)',
        modal: 'var(--mv-shadow-modal)'
      }
    }
  },
  plugins: []
}
