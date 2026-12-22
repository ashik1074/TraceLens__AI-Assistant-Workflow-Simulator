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
      },
      animation: {
        'fade-in': 'fade-in 160ms ease-out',
        'pulse-ring': 'pulse-ring 1.8s ease-out infinite',
      },
    },
  },
  plugins: [],
};
