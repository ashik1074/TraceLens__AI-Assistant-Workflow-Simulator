/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Semantic surface tokens — both themes resolve through CSS variables
        // declared in index.css, so a component never hardcodes a theme.
        surface: {
          base: 'rgb(var(--surface-base) / <alpha-value>)',
          raised: 'rgb(var(--surface-raised) / <alpha-value>)',
          overlay: 'rgb(var(--surface-overlay) / <alpha-value>)',
          sunken: 'rgb(var(--surface-sunken) / <alpha-value>)',
        },
        line: {
          DEFAULT: 'rgb(var(--line) / <alpha-value>)',
          strong: 'rgb(var(--line-strong) / <alpha-value>)',
        },
        ink: {
          DEFAULT: 'rgb(var(--ink) / <alpha-value>)',
          muted: 'rgb(var(--ink-muted) / <alpha-value>)',
          faint: 'rgb(var(--ink-faint) / <alpha-value>)',
        },
        // Node / component palette from the spec.
        node: {
          user: 'rgb(var(--node-user) / <alpha-value>)',
          agw: 'rgb(var(--node-agw) / <alpha-value>)',
          aos: 'rgb(var(--node-aos) / <alpha-value>)',
          ags: 'rgb(var(--node-ags) / <alpha-value>)',
          guard: 'rgb(var(--node-guard) / <alpha-value>)',
          cas: 'rgb(var(--node-cas) / <alpha-value>)',
          mcp: 'rgb(var(--node-mcp) / <alpha-value>)',
          tool: 'rgb(var(--node-tool) / <alpha-value>)',
          llm: 'rgb(var(--node-llm) / <alpha-value>)',
          error: 'rgb(var(--node-error) / <alpha-value>)',
          success: 'rgb(var(--node-success) / <alpha-value>)',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['JetBrains Mono', 'SFMono-Regular', 'Consolas', 'monospace'],
      },
      transitionTimingFunction: {
        // Fast start, long gentle settle — reads as a smooth slide, not a snap.
        'out-expo': 'cubic-bezier(0.22, 1, 0.36, 1)',
      },
      keyframes: {
        'fade-in': {
          from: { opacity: '0', transform: 'translateY(4px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        'pulse-ring': {
          '0%, 100%': { boxShadow: '0 0 0 0 rgb(var(--focus) / 0.55)' },
          '50%': { boxShadow: '0 0 0 7px rgb(var(--focus) / 0)' },
        },
        // ── sign-in page ──
        caret: { '0%, 45%': { opacity: '1' }, '50%, 95%': { opacity: '0' }, '100%': { opacity: '1' } },
        drift: {
          '0%, 100%': { transform: 'translate3d(0, 0, 0) scale(1)' },
          '33%': { transform: 'translate3d(4%, -6%, 0) scale(1.08)' },
          '66%': { transform: 'translate3d(-5%, 4%, 0) scale(0.95)' },
        },
        shake: {
          '0%, 100%': { transform: 'translateX(0)' },
          '20%, 60%': { transform: 'translateX(-6px)' },
          '40%, 80%': { transform: 'translateX(6px)' },
        },
        'rise-in': {
          from: { opacity: '0', transform: 'translateY(16px) scale(0.985)' },
          to: { opacity: '1', transform: 'translateY(0) scale(1)' },
        },
        'trace-run': { from: { left: '0%' }, to: { left: '100%' } },
        'node-lit': {
          '0%, 100%': { boxShadow: '0 0 0 0 transparent', transform: 'translateY(0)' },
          '8%': { boxShadow: '0 0 22px 2px var(--glow)', transform: 'translateY(-2px)' },
          '20%': { boxShadow: '0 0 0 0 transparent', transform: 'translateY(0)' },
        },
        'app-enter': {
          from: { opacity: '0', transform: 'scale(0.99)', filter: 'blur(4px)' },
          to: { opacity: '1', transform: 'scale(1)', filter: 'blur(0)' },
        },
      },
      animation: {
        'fade-in': 'fade-in 160ms ease-out',
        'pulse-ring': 'pulse-ring 1.8s ease-out infinite',
        caret: 'caret 1s steps(1) infinite',
        drift: 'drift 22s ease-in-out infinite',
        shake: 'shake 420ms ease-in-out',
        'rise-in': 'rise-in 700ms cubic-bezier(0.22, 1, 0.36, 1) both',
        'trace-run': 'trace-run 6s linear infinite',
        'node-lit': 'node-lit 6s ease-out infinite',
        'app-enter': 'app-enter 500ms cubic-bezier(0.22, 1, 0.36, 1) both',
      },
    },
  },
  plugins: [],
};
