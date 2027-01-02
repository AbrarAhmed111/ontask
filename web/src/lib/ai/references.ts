// How a text names a task, a Goal, a Project or a person. The model only sees
// and writes a short name of ours, [[t1]]; what is kept and shown is
// [[task:<id>]], which the page turns into a link with the real title. So a
// model cannot misspell a title, invent one or make up a link, and it never
// gets the list of people's names.

// A place is a page or a tab of the settings (lib/ai/places.ts).
export type NamedKind = 'task' | 'goal' | 'project' | 'person' | 'place'
export type Named = { kind: NamedKind; id: string; name: string }

const LETTERS: Record<NamedKind, string> = {
  task: 't',
  goal: 'g',
  project: 'p',
  person: 'm',
  place: 'a',
}
const SHORT = /\[\[([^\]]*)\]\]/g
const LASTING = /\[\[(task|goal|project|person|place):([^\]\s]+)\]\]/g

const keyOf = (kind: NamedKind, id: string) => `${kind}:${id}`

export type References = ReturnType<typeof createReferences>

export function createReferences() {
  const entries = new Map<string, Named & { short: string }>()
  const byShort = new Map<string, Named>()

  // The short name of this one, for the facts.
  const add = (kind: NamedKind, id: string, name: string): string => {
    const known = entries.get(keyOf(kind, id))
    if (known) return known.short
    const count = [...entries.values()].filter(e => e.kind === kind).length
    const short = `${LETTERS[kind]}${count + 1}`
    entries.set(keyOf(kind, id), { kind, id, name, short })
    byShort.set(short, { kind, id, name })
    return short
  }

  return {
    add,
    has: (kind: NamedKind, id: string) => entries.has(keyOf(kind, id)),
    shortOf: (kind: NamedKind, id: string) =>
      entries.get(keyOf(kind, id))?.short,
    shorts: () => [...byShort.keys()],
    named: (short: string): Named | undefined => byShort.get(short),
    names: (): Named[] => [...byShort.values()],
    // What the model wrote, for keeping. The service lets no unknown one
    // through; should there be one, it goes.
    toLasting: (text: string) =>
      text.replace(SHORT, (_, short: string) => {
        const named = byShort.get(short)
        return named ? lastingReference(named) : ''
      }),
    // An earlier answer, for the model: what is not in these facts by name.
    toShort: (text: string, names: Named[]) =>
      text.replace(LASTING, (_, kind: NamedKind, id: string) => {
        const short = entries.get(keyOf(kind, id))?.short
        if (short) return `[[${short}]]`
        const name = names.find(n => n.kind === kind && n.id === id)?.name
        return name && kind !== 'person' ? quote(name) : 'somebody else'
      }),
  }
}

export const lastingReference = ({ kind, id }: Pick<Named, 'kind' | 'id'>) =>
  `[[${kind}:${id}]]`

// The text in pieces: words, and what they name. One that is not in `names` is
// left out.
export function splitReferences(
  text: string,
  names: Named[],
): (string | Named)[] {
  const known = new Map(names.map(n => [keyOf(n.kind, n.id), n]))
  const pieces: (string | Named)[] = []
  let from = 0
  for (const match of text.matchAll(LASTING)) {
    if (match.index > from) pieces.push(text.slice(from, match.index))
    const named = known.get(keyOf(match[1] as NamedKind, match[2]))
    if (named) pieces.push(named)
    from = match.index + match[0].length
  }
  if (from < text.length) pieces.push(text.slice(from))
  return pieces
}

// A text that names tasks by their exact title in quotes, as the Daily Report
// does, with references inside the quotes instead.
export function referToTitles(
  text: string,
  tasks: { id: string; title: string }[],
): string {
  return [...tasks]
    .sort((a, b) => b.title.length - a.title.length)
    .reduce(
      (linked, { id, title }) =>
        linked
          .split(`"${title}"`)
          .join(`"${lastingReference({ kind: 'task', id })}"`),
      text,
    )
}

// Only those the texts name.
export function namesUsed(texts: string[], names: Named[]): Named[] {
  const used = new Set(
    texts.flatMap(text =>
      [...text.matchAll(LASTING)].map(m => `${m[1]}:${m[2]}`),
    ),
  )
  return names.filter(n => used.has(keyOf(n.kind, n.id)))
}

// As words, for a text somebody goes on editing.
export const withTitles = (text: string, names: Named[]) =>
  splitReferences(text, names)
    .map(piece =>
      typeof piece === 'string'
        ? piece
        : piece.kind === 'person' || piece.kind === 'place'
          ? piece.name
          : `“${piece.name}”`,
    )
    .join('')

// What people are called here: the first name, or all of it when two share one.
export function shortNames(
  people: { id: string; name: string }[],
): Map<string, string> {
  const first = (name: string) => name.trim().split(/\s+/)[0]
  const count = new Map<string, number>()
  for (const { name } of people) {
    const key = first(name).toLowerCase()
    count.set(key, (count.get(key) ?? 0) + 1)
  }
  return new Map(
    people.map(({ id, name }) => [
      id,
      count.get(first(name).toLowerCase()) === 1 ? first(name) : name.trim(),
    ]),
  )
}

// What somebody typed, on one line and in quotes, so it cannot pass for a line
// of the facts or for a reference.
export function quote(text: string, most = 200): string {
  const line = text
    .replace(/\s+/g, ' ')
    .replace(/\[\[|\]\]/g, '')
    .replace(/"/g, "'")
    .trim()
  return `"${line.length > most ? `${line.slice(0, most - 1)}…` : line}"`
}
