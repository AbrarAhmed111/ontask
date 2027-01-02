import fs from 'node:fs'
import path from 'node:path'
import tailwindColors from 'tailwindcss/colors'
import { describe, expect, it } from 'vitest'
import {
  APP_COLORS,
  CHART_COLORS,
  colorVariables,
  FAMILY_COLORS,
  hexToRgb,
  STATUS_FAMILIES,
} from '@/lib/appearance/palette'
import { ACCENT_COLORS } from '@/lib/workspaceThemes'

// WCAG contrast ratio between two colours.
function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, b] = hexToRgb(hex).map(channel => {
      const value = channel / 255
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

const TEXT = 4.5
const app = (name: keyof typeof APP_COLORS) => APP_COLORS[name].dark
const BACKGROUNDS = ['paper', 'panel', 'surface'] as const

describe('light mode', () => {
  it('keeps the colours of the app', () => {
    expect(
      Object.fromEntries(
        Object.entries(APP_COLORS).map(([name, value]) => [name, value.light]),
      ),
    ).toMatchObject({
      ink: '#18221f',
      muted: '#626c66',
      paper: '#f5f6f1',
      panel: '#fffefa',
      surface: '#ffffff',
      line: '#dfe4dc',
      sage: '#9bb9a5',
      forest: '#375b4b',
      coral: '#b4482a',
      'on-accent': '#ffffff',
    })
    for (const family of [...STATUS_FAMILIES, 'slate', 'zinc'] as const) {
      for (const [shade, value] of Object.entries(FAMILY_COLORS[family])) {
        expect(value.light).toBe(
          tailwindColors[family][shade as unknown as 500],
        )
      }
    }
  })
})

describe('light mode contrast', () => {
  it.each(
    (['ink', 'muted', 'coral', 'forest'] as const).flatMap(text =>
      BACKGROUNDS.map(on => [text, on] as const),
    ),
  )('%s text on %s is readable', (text, on) => {
    expect(
      contrast(APP_COLORS[text].light, APP_COLORS[on].light),
    ).toBeGreaterThanOrEqual(TEXT)
  })
})

describe('dark mode contrast', () => {
  const texts = ['ink', 'muted', 'coral', 'forest', 'sage'] as const
  it.each(texts.flatMap(text => BACKGROUNDS.map(on => [text, on] as const)))(
    '%s text on %s is readable',
    (text, on) => {
      expect(contrast(app(text), app(on))).toBeGreaterThanOrEqual(TEXT)
    },
  )

  it.each(['ink', 'coral', 'forest', 'sage'] as const)(
    'text on a filled %s background is readable',
    fill => {
      expect(contrast(app('on-accent'), app(fill))).toBeGreaterThanOrEqual(TEXT)
    },
  )

  it('white text on the brand green is readable', () => {
    expect(contrast('#ffffff', app('brand'))).toBeGreaterThanOrEqual(TEXT)
  })

  it.each(['sand-ink', 'sand-muted', 'sand-strong'] as const)(
    '%s text on the sand note is readable',
    text => {
      expect(contrast(app(text), app('sand'))).toBeGreaterThanOrEqual(TEXT)
    },
  )

  it.each(Object.entries(ACCENT_COLORS))(
    'the %s accent is readable as text, on its tint and as a button',
    (_, { dark }) => {
      for (const on of BACKGROUNDS) {
        expect(contrast(dark.strong, app(on))).toBeGreaterThanOrEqual(TEXT)
      }
      expect(contrast(dark.strong, dark.soft)).toBeGreaterThanOrEqual(TEXT)
      expect(contrast(app('ink'), dark.soft)).toBeGreaterThanOrEqual(TEXT)
      expect(contrast(app('on-accent'), dark.strong)).toBeGreaterThanOrEqual(
        TEXT,
      )
    },
  )

  it.each(STATUS_FAMILIES)('%s text is readable on its tints', family => {
    const shades = FAMILY_COLORS[family]
    for (const shade of [600, 700, 800, 900] as const) {
      for (const on of [
        shades[50].dark,
        app('panel'),
        app('surface'),
        app('paper'),
      ]) {
        expect(contrast(shades[shade].dark, on)).toBeGreaterThanOrEqual(TEXT)
      }
    }
    for (const shade of [700, 800, 900] as const) {
      expect(
        contrast(shades[shade].dark, shades[100].dark),
      ).toBeGreaterThanOrEqual(TEXT)
    }
    expect(contrast(app('ink'), shades[50].dark)).toBeGreaterThanOrEqual(TEXT)
  })

  it('neutral chips and hover backgrounds keep their text readable', () => {
    const slate = FAMILY_COLORS.slate
    for (const on of [slate[50].dark, slate[100].dark]) {
      expect(contrast(app('ink'), on)).toBeGreaterThanOrEqual(TEXT)
      expect(contrast(app('muted'), on)).toBeGreaterThanOrEqual(TEXT)
      for (const shade of [500, 600, 700] as const) {
        expect(contrast(slate[shade].dark, on)).toBeGreaterThanOrEqual(TEXT)
      }
    }
  })

  it('chart series stand out from the card', () => {
    for (const [name, value] of Object.entries(CHART_COLORS)) {
      if (name === 'chart-grid') continue
      expect(contrast(value.dark, app('panel'))).toBeGreaterThanOrEqual(3)
    }
  })
})

it('defines the same variables for both modes', () => {
  expect(Object.keys(colorVariables('dark'))).toEqual(
    Object.keys(colorVariables('light')),
  )
  expect(colorVariables('dark')['--c-ink']).toBe('232 237 233')
})

// A colour that isn't in the palette keeps its light value on a dark page.
// This catches it when it is written rather than when someone sees it.
describe('the source uses colours that follow the mode', () => {
  const root = path.resolve(process.cwd(), 'src')
  const files = fs
    .readdirSync(root, { recursive: true, encoding: 'utf8' })
    .map(file => file.replaceAll('\\', '/'))
    .filter(
      file =>
        /\.tsx?$/.test(file) &&
        !/\.test\.tsx?$/.test(file) &&
        !file.startsWith('lib/email/'),
    )
    .map(file => ({
      file,
      source: fs.readFileSync(path.join(root, file), 'utf8'),
    }))
  const find = (pattern: RegExp, allowed: string[] = []) =>
    files
      .filter(({ file }) => !allowed.includes(file))
      .flatMap(({ file, source }) =>
        [...source.matchAll(pattern)].map(match => `${file}: ${match[0]}`),
      )
  const utility = '(?:text|bg|border|ring|from|via|to|fill|stroke|divide)'

  it('has no Tailwind colour family that is missing from the palette', () => {
    const missing = [
      'gray',
      'neutral',
      'stone',
      'yellow',
      'lime',
      'green',
      'fuchsia',
    ].filter(name => !(name in FAMILY_COLORS))
    expect(
      find(
        new RegExp(`\\b${utility}-(?:${missing.join('|')})-\\d{2,3}\\b`, 'g'),
      ),
    ).toEqual([])
  })

  it('uses white only on fills that are the same in both modes', () => {
    expect(
      find(new RegExp(`\\b${utility}-white\\b`, 'g'), [
        // File-type badges, Slack's own purple, and the brand green card,
        // and people's own colours (lib/personColor.ts).
        'components/ui/Avatar.tsx',
        'components/resources/ResourcePreview.tsx',
        'components/settings/SlackIntegrationCard.tsx',
        'components/workspaces/PersonalWorkspaceCard.tsx',
      ]),
    ).toEqual([])
  })

  it('writes hex colours in classes only where they should not change', () => {
    expect(
      find(new RegExp(`\\b${utility}-\\[#[0-9a-fA-F]{3,8}\\]`, 'g'), [
        'app/error.tsx',
        'components/resources/resourceKinds.ts',
        'components/settings/SlackIntegrationCard.tsx',
        'components/workspaces/PersonalWorkspaceCard.tsx',
      ]),
    ).toEqual([])
  })
})
