/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: ['./src/renderer/index.html', './src/renderer/src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      width: {
        rail: 'var(--mv-rail-width)',
        'rail-item': 'var(--mv-rail-item-size)',
        'note-list': 'var(--mv-list-width-default)'
      },
      maxWidth: {
        document: 'var(--mv-doc-max-width)'
      },
      height: {
        'note-tabs': 'var(--mv-tab-height)',
        'editor-header': 'var(--mv-editor-header-height)',
        statusbar: 'var(--mv-statusbar-height)'
      },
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
        shell: 'var(--mv-bg-shell)',
        window: 'var(--mv-bg-window)',
        sidebar: 'var(--mv-bg-sidebar)',
        list: 'var(--mv-bg-list)',
        elevated: 'var(--mv-bg-elevated)',
        popover: 'var(--mv-bg-popover)',
        subtle: 'var(--mv-bg-subtle)',
        'subtle-hover': 'var(--mv-bg-subtle-hover)',
        selected: 'var(--mv-bg-selected)',
        'active-nav': 'var(--mv-bg-active-nav)',
        overlay: 'var(--mv-bg-overlay)',
        hud: 'var(--mv-bg-hud)',
        'hud-text': 'var(--mv-text-hud)',
        accent: 'var(--mv-fill-accent)',
        'accent-hover': 'var(--mv-fill-accent-hover)',
        'accent-soft': 'var(--mv-fill-accent-soft)',
        ink: 'var(--mv-btn-ink)',
        'ink-hover': 'var(--mv-btn-ink-hover)',
        'on-ink': 'var(--mv-text-on-ink)',
        danger: 'var(--mv-fill-danger)',
        'danger-hover': 'var(--mv-fill-danger-hover)',
        'danger-soft': 'var(--mv-fill-danger-soft)',
        warning: 'var(--mv-fill-warning)',
        'warning-soft': 'var(--mv-fill-warning-soft)',
        success: 'var(--mv-fill-success)',
        'success-soft': 'var(--mv-fill-success-soft)',
        primary: 'var(--mv-text-primary)',
        secondary: 'var(--mv-text-secondary)',
        tertiary: 'var(--mv-text-tertiary)',
        'on-accent': 'var(--mv-text-on-accent)',
        separator: 'var(--mv-separator)',
        'separator-strong': 'var(--mv-separator-strong)'
      },
      fontSize: {
        caption: ['11px', { lineHeight: '14px', fontWeight: '400' }],
        footnote: ['12px', { lineHeight: '16px', fontWeight: '400' }],
        body: ['var(--mv-ui-font)', { lineHeight: '18px', fontWeight: '400' }],
        callout: ['14px', { lineHeight: '20px', fontWeight: '500' }],
        headline: ['15px', { lineHeight: '20px', fontWeight: '600' }],
        title: ['22px', { lineHeight: '28px', fontWeight: '700' }],
        'doc-title': ['32px', { lineHeight: '40px', fontWeight: '700' }]
      },
      borderRadius: {
        sm: 'var(--mv-radius-sm)',
        md: 'var(--mv-radius-md)',
        lg: 'var(--mv-radius-lg)',
        xl: 'var(--mv-radius-xl)'
      },
      boxShadow: {
        island: 'var(--mv-shadow-island)',
        card: 'var(--mv-shadow-card)',
        'card-hover': 'var(--mv-shadow-card-hover)',
        popover: 'var(--mv-shadow-popover)',
        modal: 'var(--mv-shadow-modal)'
      }
    }
  },
  plugins: [require('@tailwindcss/typography')]
}
