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
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [
    plugin(({ addBase }) => {
      addBase({
        ':root': colorVariables('light'),
        '@media screen': { '.dark': colorVariables('dark') },
      })
    }),
  ],
} satisfies Config
