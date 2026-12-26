import tailwindColors from 'tailwindcss/colors'

// Every colour in the app, with its light and dark value. tailwind.config.ts
// turns this into CSS variables (`--c-ink`, `--c-slate-100`, ...), so a class
// such as `bg-panel`, `text-muted/60` or `bg-emerald-50` follows the mode by
// itself and components need no `dark:` classes.
//
// Read only by the Tailwind config and by tests; no page loads this file.

type Shades = { light: string; dark: string }

// The app's own colours.
export const APP_COLORS = {
  // Main text.
  ink: { light: '#18221f', dark: '#e8ede9' },
  // Secondary text.
  muted: { light: '#78827c', dark: '#9faba4' },
  // The page behind everything.
  paper: { light: '#f5f6f1', dark: '#141a18' },
  // Cards, dialogs and menus.
  panel: { light: '#fffefa', dark: '#1c2421' },
  // Fields, and anything raised on top of a panel. Use this, not `white`.
  surface: { light: '#ffffff', dark: '#242e2a' },
  // Borders and dividers.
  line: { light: '#dfe4dc', dark: '#34413b' },
  sage: { light: '#9bb9a5', dark: '#86a893' },
  forest: { light: '#375b4b', dark: '#8fc0a6' },
  coral: { light: '#e17d5c', dark: '#f0977c' },
  // Text and icons on a filled accent, forest, coral or ink background. Dark
  // mode's fills are light, so their text has to be dark.
  'on-accent': { light: '#ffffff', dark: '#14201b' },
  // A deep green that stays deep in both modes, for white text and the logo.
  brand: { light: '#375b4b', dark: '#2f4f41' },
  // A note that stands apart, such as the one about old guest tasks on `/`.
  sand: { light: '#f4ecdf', dark: '#2c2720' },
  'sand-line': { light: '#e5dbc8', dark: '#453d31' },
  'sand-strong': { light: '#ae714d', dark: '#dda480' },
  'sand-ink': { light: '#795f4b', dark: '#e3d2c0' },
  'sand-muted': { light: '#947f6c', dark: '#b7a593' },
  // The soft gradient behind every page.
  'page-glow': { light: '#e4f0e6', dark: '#1d2a24' },
  'page-from': { light: '#f8faf7', dark: '#151c19' },
  'page-to': { light: '#eff3ee', dark: '#121816' },
} satisfies Record<string, Shades>

// Report charts. The dark series are the same eight hues re-stepped for a dark
// card, not a flip of the light ones; neighbours stay apart for colour-blind
// readers in both.
export const CHART_COLORS = {
  'chart-1': { light: '#2a78d6', dark: '#338ced' },
  'chart-2': { light: '#eb6834', dark: '#e76624' },
  'chart-3': { light: '#1baf7a', dark: '#00a888' },
  'chart-4': { light: '#eda100', dark: '#d28e05' },
  'chart-5': { light: '#e87ba4', dark: '#e24d8b' },
  'chart-6': { light: '#008300', dark: '#0aac23' },
  'chart-7': { light: '#6250d6', dark: '#9887ef' },
  'chart-8': { light: '#e34948', dark: '#eb6263' },
  'chart-others': { light: '#a3a8a3', dark: '#7d8882' },
  'chart-grid': { light: '#e8ebe5', dark: '#2e3a35' },
} satisfies Record<string, Shades>

const SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900] as const
type Shade = (typeof SHADES)[number]

// Tailwind's colour families the app uses for statuses, labels and types. One
// that is missing here would keep its light values on a dark page, which
// appearance.test.ts checks for.
export const STATUS_FAMILIES = [
  'red',
  'orange',
  'amber',
  'emerald',
  'teal',
  'cyan',
  'sky',
  'blue',
  'indigo',
  'violet',
  'purple',
  'pink',
  'rose',
] as const

// Neutral tints: greenish greys that sit on the dark page like the app's own
// colours do.
const DARK_NEUTRALS: Record<Shade, string> = {
  50: '#222b28',
  100: '#2b3632',
  200: '#3a4741',
  300: '#4f5e57',
  400: '#7d8a83',
  500: '#9caaa2',
  600: '#b4c0ba',
  700: '#ccd5d0',
  800: '#dde4e0',
  900: '#eaefec',
}

function mix(color: string, base: string, amount: number): string {
  const from = hexToRgb(base)
  return `#${hexToRgb(color)
    .map((channel, index) =>
      Math.round(from[index] + (channel - from[index]) * amount)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
}

// A family in dark mode: its pale backgrounds become a wash of the colour over
// a card, its dark text becomes the pale end of the same family, and its solid
// 400/500 (dots, bars) stay as they are.
function darkFamily(light: Record<Shade, string>): Record<Shade, string> {
  const card = APP_COLORS.panel.dark
  return {
    50: mix(light[500], card, 0.14),
    100: mix(light[500], card, 0.22),
    200: mix(light[500], card, 0.36),
    300: mix(light[500], card, 0.55),
    400: light[400],
    500: light[500],
    600: light[400],
    700: light[300],
    800: light[200],
    900: light[100],
  }
}

export type ColorFamily = Record<Shade, Shades>

function pair(
  light: Record<Shade, string>,
  dark: Record<Shade, string>,
): ColorFamily {
  return Object.fromEntries(
    SHADES.map(shade => [shade, { light: light[shade], dark: dark[shade] }]),
  ) as ColorFamily
}

export const FAMILY_COLORS: Record<string, ColorFamily> = {
  slate: pair(tailwindColors.slate, DARK_NEUTRALS),
  zinc: pair(tailwindColors.zinc, DARK_NEUTRALS),
  ...Object.fromEntries(
    STATUS_FAMILIES.map(name => [
      name,
      pair(tailwindColors[name], darkFamily(tailwindColors[name])),
    ]),
  ),
}

export function hexToRgb(hex: string): [number, number, number] {
  const value = parseInt(hex.slice(1), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

// Every colour as one flat list: name -> its two values.
function allColors(): [string, Shades][] {
  return [
    ...Object.entries(APP_COLORS),
    ...Object.entries(CHART_COLORS),
    ...Object.entries(FAMILY_COLORS).flatMap(([family, shades]) =>
      Object.entries(shades).map(([shade, value]): [string, Shades] => [
        `${family}-${shade}`,
        value,
      ]),
    ),
  ]
}

// The variables for one mode, as "R G B" so Tailwind can add an opacity
// (`text-muted/60`).
export function colorVariables(mode: 'light' | 'dark'): Record<string, string> {
  return Object.fromEntries(
    allColors().map(([name, value]) => [
      `--c-${name}`,
      hexToRgb(value[mode]).join(' '),
    ]),
  )
}

const reference = (name: string) => `rgb(var(--c-${name}) / <alpha-value>)`

// Tailwind's `colors`: the same names as before, each reading its variable.
export function tailwindColorTheme(): Record<
  string,
  string | Record<string, string>
> {
  return {
    ...Object.fromEntries(
      [...Object.keys(APP_COLORS), ...Object.keys(CHART_COLORS)].map(name => [
        name,
        reference(name),
      ]),
    ),
    ...Object.fromEntries(
      Object.keys(FAMILY_COLORS).map(family => [
        family,
        Object.fromEntries(
          SHADES.map(shade => [shade, reference(`${family}-${shade}`)]),
        ),
      ]),
    ),
  }
}
