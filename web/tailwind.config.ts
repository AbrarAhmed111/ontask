import type { Config } from 'tailwindcss'
import plugin from 'tailwindcss/plugin'
import {
  colorVariables,
  tailwindColorTheme,
} from './src/lib/appearance/palette'

export default {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
    './src/hooks/**/*.{js,ts,jsx,tsx,mdx}',
    './src/lib/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  // Only for what a colour can't express (inverting a black logo). `screen`
  // keeps printed reports light.
  darkMode: ['variant', '@media screen { .dark & }'],
  theme: {
    extend: {
      colors: tailwindColorTheme(),
      // Tailwind computes its default ring from this and can't read a variable.
      ringColor: { DEFAULT: '#3b82f6' },
      backgroundImage: {
        page: 'radial-gradient(circle at 80% 0%, rgb(var(--c-page-glow)) 0, transparent 30%), linear-gradient(135deg, rgb(var(--c-page-from)) 0%, rgb(var(--c-page-to)) 100%)',
      },
      // Larger on a phone: globals.css sets the variables there.
      fontSize: {
        // The smallest text there is, for badges. Nothing goes below it.
        tiny: 'var(--text-tiny, 11px)',
        // Notes beside something: a date, a count, who did it.
        detail: 'var(--text-detail, 12px)',
        xs: ['var(--text-xs, 0.8125rem)', 'var(--leading-xs, 1.125rem)'],
        sm: ['var(--text-sm, 0.875rem)', 'var(--leading-sm, 1.25rem)'],
      },
      fontFamily: {
        sans: ['var(--font-inter)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [
    plugin(({ addBase, addVariant }) => {
      addBase({
        ':root': colorVariables('light'),
        '@media screen': { '.dark': colorVariables('dark') },
      })
      // While the workspace sidebar shows its names (WorkspaceSidebar.tsx).
      // Left to CSS because a tracked hover can stick: a browser may report no
      // "mouse left" when the menu under the mouse closes. A touch has no hover
      // to end, so it doesn't open the sidebar.
      addVariant('sidebar-open', [
        '.sidebar[data-open=true] &',
        '@media (hover: hover) { .sidebar[data-open=hover]:hover & }',
        '.sidebar[data-open=hover]:has(:focus-visible) &',
      ])
    }),
  ],
} satisfies Config
