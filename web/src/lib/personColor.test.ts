import { expect, it } from 'vitest'
import { PERSON_COLORS, personColor } from '@/lib/personColor'

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(at => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

it('carries white text with enough contrast', () => {
  for (const color of PERSON_COLORS)
    expect(1.05 / (luminance(color) + 0.05), color).toBeGreaterThanOrEqual(4.5)
})

it('is the same for the same name', () => {
  expect(personColor('Maya Lin')).toBe(personColor(' maya lin '))
  expect(PERSON_COLORS).toContain(personColor(null))
  expect(
    new Set(['Maya', 'Daniel', 'Grace', 'Sam', 'Ada'].map(personColor)).size,
  ).toBeGreaterThan(2)
})
