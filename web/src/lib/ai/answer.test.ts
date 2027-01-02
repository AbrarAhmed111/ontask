import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isHard, readLines, readProposal } from '@/lib/ai/answer'
import { GUIDE, guideText } from '@/lib/ai/appGuide'
import type { AskFacts } from '@/lib/ai/ask'
import { PLACES, placeHref } from '@/lib/ai/places'
import { createReferences } from '@/lib/ai/references'

const src = join(process.cwd(), 'src')
const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory()
      ? sources(join(dir, entry.name))
      : entry.name.endsWith('.tsx') && !entry.name.includes('.test.')
        ? [readFileSync(join(dir, entry.name), 'utf8')]
        : [],
  )

describe('the app guide', () => {
  const all = ['owner', 'admin', 'member'] as const
  const guide = (role: (typeof all)[number], isPersonal = false) =>
    guideText({ role, isPersonal, hasEvents: true }, createReferences())

  it('names places that exist', () => {
    const settings = readFileSync(
      join(src, 'components/workspaces/WorkspaceSettingsSection.tsx'),
      'utf8',
    )
    for (const [id, place] of Object.entries(PLACES)) {
      const page = place.section === 'overview' ? '' : place.section
      expect(
        existsSync(
          join(src, 'app/workspaces/[workspaceSlug]', page, 'page.tsx'),
        ),
        id,
      ).toBe(true)
      if ('tab' in place && place.tab) {
        expect(settings).toContain(`'${place.tab}'`)
        expect(settings).toContain(place.name.replace('Settings → ', ''))
      }
    }
    for (const { text } of GUIDE)
      for (const [, id] of text.matchAll(/\{([a-z-]+)\}/g))
        expect(PLACES).toHaveProperty(id)
    expect(placeHref('general', '/w/a')).toBe(
      '/w/a/settings?workspace-settings',
    )
    expect(placeHref('overview', '/w/a')).toBe('/w/a')
    expect(placeHref('toString', '/w/a')).toBeNull()
  })

  it('names buttons the way the app does', () => {
    const app = [
      ...sources(join(src, 'components')),
      readFileSync(join(src, 'lib/planning/palette.ts'), 'utf8'),
    ].join('\n')
    const quoted = GUIDE.flatMap(({ text }) =>
      [...text.matchAll(/"([^"]+)"/g)].map(([, name]) => name),
    )
    expect(quoted.filter(name => !app.includes(name))).toEqual([])
  })

  it('fits the person, and the service', () => {
    expect(guide('member')).toContain('"Leave" at the bottom')
    expect(guide('owner')).toContain('"Hand over"')
    expect(guide('owner')).toContain('deletes everything')
    expect(guide('member')).not.toContain('deletes everything')
    expect(guide('owner', true)).toContain('can not be left')
    expect(guide('owner', true)).not.toContain('Invite')
    for (const role of all) expect(guide(role).length).toBeLessThan(9000)
  })
})

describe('isHard', () => {
  it.each([
    ['What should I do first today?', true],
    ['Why is the website late?', true],
    ['Make a plan for next week', true],
    ['What is late?', false],
    ['How do I plan a task?', false],
    ['how are you?', false],
  ])('%s', (question, hard) => expect(isHard(question)).toBe(hard))
})

describe('readLines', () => {
  it('reads objects however they were cut, and skips a broken one', async () => {
    const bytes = new TextEncoder().encode('{"a":"é"}\n\n{"b":1}\nno\n{"c":2}')
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of bytes) controller.enqueue(new Uint8Array([byte]))
        controller.close()
      },
    })
    const read = []
    for await (const line of readLines(body)) read.push(line)
    expect(read).toEqual([{ a: 'é' }, { b: 1 }, { c: 2 }])
  })
})

describe('readProposal', () => {
  const task = (id: string, rest: Record<string, unknown>) => ({
    id,
    title: id,
    status: 'queued',
    open: true,
    due_on: null,
    due_time: null,
    people: [],
    ...rest,
  })
  const facts = {
    shared: true,
    now: '2027-01-02 10:00',
    goals: [
      { id: 'g', name: 'Launch', status: 'active' },
      { id: 'old', name: 'Old', status: 'completed' },
    ],
    tasks: [
      task('a', { due_on: '2027-01-04', people: ['me', 'omar'] }),
      task('b', { status: 'blocked' }),
      task('c', { status: 'completed', open: false }),
    ],
  } as unknown as AskFacts
  const refs = createReferences()
  const [me, omar, lee] = ['me', 'omar', 'lee'].map(id =>
    refs.add('person', id, id),
  )
  const [a, b, c] = ['a', 'b', 'c'].map(id => refs.add('task', id, id))
  const g = refs.add('goal', 'g', 'Launch')
  type Action = Parameters<typeof readProposal>[0]
  const read = (action: Action, on = facts) =>
    readProposal(action, on, refs, 'me')

  it('makes a task of it', () => {
    expect(
      read({
        kind: 'add_task',
        title: `Call [[${lee}]]`,
        due_on: '2027-01-08',
        remind: true,
        goal: g,
      }),
    ).toMatchObject({
      proposal: {
        title: 'Call lee',
        dueOn: '2027-01-08',
        remind: true,
        people: ['me'],
        goalId: 'g',
        goals: [{ id: 'g', name: 'Launch' }],
      },
    })
    expect(
      read({
        kind: 'add_task',
        title: 'X',
        due_on: '2026-01-01',
        remind: true,
      }),
    ).toMatchObject({ proposal: { dueOn: null, remind: false } })
    expect(
      read({ kind: 'add_task', title: 'X' }, { ...facts, shared: false }),
    ).toMatchObject({ proposal: { people: [] } })
  })

  it('changes people without dropping anybody unasked', () => {
    expect(read({ kind: 'assign', task: a, people: [lee] })).toMatchObject({
      proposal: { people: ['me', 'omar', 'lee'] },
    })
    expect(
      read({ kind: 'assign', task: a, people: [lee], instead_of: [omar] }),
    ).toMatchObject({ proposal: { people: ['me', 'lee'] } })
    expect(read({ kind: 'assign', task: a, people: [me] })).toHaveProperty(
      'refused',
    )
  })

  it.each<Action>([
    { kind: 'finish', task: b },
    { kind: 'finish', task: c },
    { kind: 'finish', task: 't99' },
    { kind: 'change_date', task: a, due_on: '2027-01-04' },
    { kind: 'change_date', task: a, due_on: '2026-12-31' },
    { kind: 'change_date', task: a, due_on: 'Monday' },
  ])('refuses %j', action => {
    expect(read(action)).toHaveProperty('refused')
  })
})
