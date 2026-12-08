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
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Text"',
          '"Segoe UI"',
          '"PingFang SC"',
          '"Microsoft YaHei"',
          'sans-serif'
        ],
        mono: [
          '"SF Mono"',
          'Menlo',
          'Monaco',
          'Consolas',
          '"Liberation Mono"',
          'monospace'
        ]
      },
      colors: {
        'preview-light-sidebar': withAlpha('--mv-preview-light-sidebar'),
        'preview-red': withAlpha('--mv-preview-red'),
        'preview-yellow': withAlpha('--mv-preview-yellow'),
        'preview-light-text': withAlpha('--mv-preview-light-text'),
        'preview-light-accent': withAlpha('--mv-preview-light-accent'),
        'preview-dark-window': withAlpha('--mv-preview-dark-window'),
        'preview-dark-text': withAlpha('--mv-preview-dark-text'),
        'preview-dark-accent': withAlpha('--mv-preview-dark-accent'),
        'preview-dark-sidebar': withAlpha('--mv-preview-dark-sidebar'),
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
        micro: ['11px', { lineHeight: '15px' }],
        display: ['30px', { lineHeight: '38px', fontWeight: '700' }],
        caption: ['12px', { lineHeight: '17px' }],
        footnote: ['13px', { lineHeight: '19px' }],
        body: ['var(--mv-ui-font)', { lineHeight: '21px' }],
        callout: ['15px', { lineHeight: '22px', fontWeight: '500' }],
        headline: ['16px', { lineHeight: '23px', fontWeight: '600' }],
        title: ['24px', { lineHeight: '32px', fontWeight: '700' }],
        'doc-title': ['32px', { lineHeight: '40px', fontWeight: '700' }]
      },
      borderRadius: {
        xs: '3px',
        sm: 'var(--mv-radius-sm)',
        md: 'var(--mv-radius-md)',
        lg: 'var(--mv-radius-lg)',
        xl: 'var(--mv-radius-xl)'
      },
      boxShadow: {
        xs: 'var(--mv-shadow-xs)',
        'floating-bar': 'var(--mv-shadow-floating-bar)',
        card: 'var(--mv-shadow-card)',
        popover: 'var(--mv-shadow-popover)',
        modal: 'var(--mv-shadow-modal)'
      }
    }
  },
  plugins: []
}
