// Behind the initial of somebody without a photo. White reads on each of them
// (personColor.test.ts), in light and in dark mode.
export const PERSON_COLORS = [
  '#a8432f',
  '#8a5a00',
  '#4f7326',
  '#0f7460',
  '#0e6f8a',
  '#2f62b0',
  '#5f55bd',
  '#8b3fa3',
  '#a8335f',
  '#5a6672',
]

// The same person has the same colour on every page and every visit. It goes by
// the name, the one thing known wherever a person is shown.
export function personColor(name: string | null | undefined): string {
  let hash = 0
  for (const letter of (name ?? '').trim().toLowerCase())
    hash = (hash * 31 + (letter.codePointAt(0) ?? 0)) % 1_000_003
  return PERSON_COLORS[hash % PERSON_COLORS.length]
}
