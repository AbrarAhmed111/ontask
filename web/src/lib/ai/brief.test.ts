import { describe, expect, it } from 'vitest'
import {
  BriefFacts,
  BriefState,
  attentionOf,
  briefFactsText,
  briefNames,
  isQuiet,
  periodWords,
  readBrief,
  readBriefFacts,
  ruleBrief,
} from '@/lib/ai/brief'
import { withTitles } from '@/lib/ai/references'

const state = (over: Partial<BriefState> = {}): BriefState => ({
  open_count: 0,
  late_count: 0,
  soon_count: 0,
  blocked_count: 0,
  late: [],
  soon: [],
  unassigned: [],
  blocked: [],
  busy: [],
  projects: [],
  goals: [],
  ...over,
})
const facts = (over: Partial<BriefFacts> = {}): BriefFacts => ({
  workspace: 'Acme',
  shared: true,
  today: '2026-12-26',
  as_of: '2026-12-26T10:00:00Z',
  active: true,
  people: [
    { id: 'sara', name: 'Sara Khan' },
    { id: 'omar', name: 'Omar Aziz' },
  ],
  finished_projects: [],
  finished_goals: [],
  worked_goals: [],
  finished_count: 0,
  finished_tasks: [],
  state: state(),
  ...over,
})
const full = facts({
  finished_goals: [{ id: 'beta', name: 'Beta' }],
  worked_goals: [{ id: 'launch', name: 'Launch' }],
  finished_count: 5,
  finished_tasks: [
    { id: 'a', title: 'Write docs', people: ['sara'], goal: 'Beta' },
    { id: 'b', title: 'Fix login', people: ['gone'], goal: null },
  ],
  state: state({
    open_count: 9,
    late_count: 2,
    soon_count: 1,
    blocked_count: 1,
    late: [
      { id: 'c', title: 'Pay invoice', people: ['omar'], due_on: '2026-12-24' },
      { id: 'd', title: 'Send logo', people: [], due_on: '2026-12-26' },
    ],
    blocked: [
      {
        id: 'c',
        title: 'Pay invoice',
        people: ['omar'],
        reason: 'No\naccount',
        since: '2026-12-23',
        waiting_for: ['sara'],
      },
    ],
    soon: [{ id: 'e', title: 'Book room', people: [], due_on: '2026-12-29' }],
    unassigned: [{ id: 'e', title: 'Book room', due_on: '2026-12-29' }],
    busy: [{ id: 'omar', count: 6 }],
    projects: [
      {
        id: 'site',
        name: 'Website',
        health: 'at_risk',
        due_on: '2026-12-20',
        late: true,
      },
    ],
    goals: [{ id: 'old', name: 'Old goal', target_date: '2026-12-25' }],
  }),
})

describe('briefFactsText', () => {
  const { text, refs } = briefFactsText(full)

  it('names nobody and puts how late things are in words', () => {
    expect(text).not.toMatch(/Sara|Omar/)
    expect(text).toContain('t1 "Write docs", for the Goal "Beta", by m1')
    // Somebody who left has no reference, and nobody is made up for them.
    expect(text).toContain('- t2 "Fix login"\n')
    expect(text).toContain(
      't3 "Pay invoice": 2 days late (was due Thu Dec 24), on it: m2',
    )
    expect(text).toContain('t4 "Send logo": late since today, nobody on it')
    expect(text).toContain(
      't3 "Pay invoice": since Wed Dec 23, waiting for m1, on it: m2, reason: "No account"',
    )
    expect(text).toContain('t5 "Book room": due in 3 days (Tue Dec 29)')
    expect(text).toContain('p1 "Website", at risk, 6 days late')
    expect(text).toContain('m2: 6 tasks')
    expect(text).toContain('Tasks finished (5 in all)')
  })

  it('has every reference it uses', () => {
    const used = new Set(text.match(/\b[tgpm]\d+\b/g))
    expect([...used].sort()).toEqual([...refs.shorts()].sort())
  })

  it('leaves out how things stand when the period is long over', () => {
    const old = briefFactsText({ ...full, state: null }).text
    expect(old).not.toContain('HOW THINGS STAND')
    expect(old).toContain('Write docs')
  })
})

describe('ruleBrief', () => {
  const read = (from: BriefFacts) => {
    const { headline, summary, next } = ruleBrief(from)
    const plain = (line: string) => withTitles(line, briefNames(from))
    return { headline, summary: summary.map(plain), next: next.map(plain) }
  }

  it('says it in fixed sentences', () => {
    expect(read(full)).toEqual({
      headline: 'Goal reached: Beta',
      summary: [
        'Goal reached: “Beta”.',
        'Done: “Write docs”, “Fix login” and 3 more.',
        'Most of the time went into “Launch”.',
        'Of 9 open tasks, 2 late, 1 blocked and 1 due in the next 7 days.',
      ],
      next: [
        'Finish “Pay invoice”, it is late.',
        'Unblock “Pay invoice”: it waits for Sara.',
        'Find somebody for “Book room”, it is due soon.',
      ],
    })
  })

  it('has something to say when nothing happened', () => {
    expect(read(facts({ active: false }))).toEqual({
      headline: 'Nothing was recorded',
      summary: ['There is nothing to report.'],
      next: [],
    })
    expect(read(facts())).toMatchObject({
      headline: 'Work went on, nothing was finished yet',
      summary: ['No task, Goal or Project was finished in this time.'],
    })
    expect(read(facts({ state: null })).headline).toBe(
      'Work went on, nothing was finished',
    )
    expect(read(facts({ finished_count: 1, state: null })).headline).toBe(
      '1 task finished',
    )
  })
})

describe('attentionOf', () => {
  it('lists each thing once, the stuck ones first', () => {
    expect(attentionOf(full).map(a => [a.id, a.what, a.people])).toEqual([
      ['c', '2 days late, blocked since Wed Dec 23: No account', ['sara']],
      ['d', 'late since today', []],
      ['site', 'at risk, 6 days late', []],
      ['old', '1 day late', []],
      ['e', 'due Tue Dec 29, nobody is on it', []],
      ['omar', '6 tasks late or due in the next 7 days', []],
    ])
  })

  it('has nothing for a period that is long over', () => {
    expect(attentionOf({ ...full, state: null })).toEqual([])
  })
})

describe('periodWords', () => {
  const words = (start: string, end: string) =>
    periodWords(start, end, '2026-12-26')

  it.each([
    ['2026-12-26', '2026-12-26', 'today'],
    ['2026-12-25', '2026-12-25', 'yesterday'],
    ['2026-12-01', '2026-12-01', 'Tue Dec 1'],
    ['2026-12-21', '2026-12-27', 'this week'],
    ['2026-12-14', '2026-12-20', 'last week'],
    ['2026-12-07', '2026-12-13', 'the week from Dec 7 to Dec 13'],
    ['2026-12-01', '2026-12-31', 'this month'],
    ['2026-02-01', '2026-02-28', 'February 2026'],
    ['2026-12-03', '2026-12-09', 'Dec 3 to Dec 9'],
  ])('%s to %s is %s', (start, end, expected) => {
    expect(words(start, end)).toBe(expected)
  })
})

describe('what is stored', () => {
  it('is nothing until it is written', () => {
    expect(readBriefFacts({})).toBeNull()
    expect(readBrief({})).toBeNull()
    expect(readBrief({ headline: 'Hi', summary: ['a', 2] })).toEqual({
      headline: 'Hi',
      summary: ['a'],
      next: [],
    })
  })

  it('needs no model when there is nothing to word', () => {
    expect(isQuiet(facts({ active: false }))).toBe(true)
    expect(isQuiet(facts())).toBe(false)
    expect(
      isQuiet(facts({ active: false, state: state({ open_count: 1 }) })),
    ).toBe(false)
  })
})
