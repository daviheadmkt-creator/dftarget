import type { Config } from 'tailwindcss'
import animate from 'tailwindcss-animate'

// Paleta da marca DFTARGET em OKLCH (a mesma do sistema original).
const cor = (v: string) => `oklch(var(${v}) / <alpha-value>)`

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    container: { center: true, padding: '1rem' },
    extend: {
      fontFamily: {
        sans: ['"IBM Plex Sans"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        display: ['Manrope', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      colors: {
        border: cor('--border'),
        input: cor('--input'),
        ring: cor('--ring'),
        background: cor('--background'),
        foreground: cor('--foreground'),
        primary: { DEFAULT: cor('--primary'), foreground: cor('--primary-foreground') },
        secondary: { DEFAULT: cor('--secondary'), foreground: cor('--secondary-foreground') },
        destructive: { DEFAULT: cor('--destructive'), foreground: cor('--destructive-foreground') },
        muted: { DEFAULT: cor('--muted'), foreground: cor('--muted-foreground') },
        accent: { DEFAULT: cor('--accent'), foreground: cor('--accent-foreground') },
        popover: { DEFAULT: cor('--popover'), foreground: cor('--popover-foreground') },
        card: { DEFAULT: cor('--card'), foreground: cor('--card-foreground') },
        success: cor('--success'),
        warning: cor('--warning'),
        info: cor('--info'),
        sidebar: { DEFAULT: cor('--sidebar'), foreground: cor('--sidebar-foreground'), accent: cor('--sidebar-accent') },
        tile: { 1: cor('--tile-1'), 2: cor('--tile-2'), 3: cor('--tile-3'), 4: cor('--tile-4') },
      },
      borderRadius: {
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
        xl: 'calc(var(--radius) + 4px)',
      },
      boxShadow: {
        card: '0 1px 2px oklch(0.22 0.04 262 / 6%), 0 4px 16px -6px oklch(0.22 0.04 262 / 10%)',
      },
      backgroundImage: {
        topbar: 'linear-gradient(90deg, oklch(0.24 0.07 263), oklch(0.38 0.12 258))',
        brand: 'linear-gradient(135deg, oklch(0.3 0.08 262), oklch(0.55 0.19 255))',
      },
    },
  },
  plugins: [animate],
} satisfies Config
