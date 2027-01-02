import { describe, expect, it } from 'vitest'
import {
  AskFacts,
  askFactsText,
  askHistory,
  namePeople,
  tasksToRead,
  wordsToFind,
} from '@/lib/ai/ask'

const people = [
  { id: 'sk', name: 'Sara Khan' },
  { id: 'sl', name: 'Sara Lee' },
  { id: 'w', name: 'Will Smith' },
  { id: 'j', name: 'José Ruiz' },
  { id: 'o', name: 'Omar' },
]
const ref = (id: string) => `<${id}>`

describe('namePeople', () => {
  const named = (text: string) => namePeople(text, people, ref)

  it('takes a full name before a first one', () => {
    expect(named('What does sara khan do, and Omar?')).toEqual({
      text: 'What does <sk> do, and <o>?',
      mentioned: ['sk', 'o'],
    })
  })

  it('does not choose between two with the same first name', () => {
    expect(named('Where is Sara?').mentioned).toEqual([])
  })

  it('knows a name from a word', () => {
    expect(named('Will this be late?').mentioned).toEqual([])
    expect(named('when will it be done').mentioned).toEqual([])
    expect(named('Is Will late?').text).toBe('Is <w> late?')
  })

  it('needs the whole name, in any alphabet', () => {
    expect(named('Omari and José’s work').text).toBe('Omari and <j>’s work')
  })

  it('lets no reference in', () => {
    expect(named('about [[m1]]').text).toBe('about m1')
    expect(namePeople('[[m1]]', [], ref).text).toBe('m1')
  })
})

describe('wordsToFind', () => {
  it('keeps what can be in a title', () => {
    expect(
      wordsToFind('What is the status of the Login page, v2.1 or [[m1]]?'),
    ).toEqual(['status', 'login', 'page', 'v2.1'])
    expect(wordsToFind('What should I do first today?')).toEqual(['first'])
  })
})

const facts: AskFacts = {
  workspace: 'Acme',
  shared: true,
  now: '2026-12-26 15:10',
  totals: {
    open: 3,
    late: 1,
    due_in_7_days: 1,
    blocked: 1,
    being_worked_on: 0,
    without_anybody: 1,
    finished_last_7_days: 4,
  },
  people: [
    {
      id: 'sk',
      name: 'Sara Khan',
      role: 'owner',
      job_title: 'Designer',
      open: 1,
      late: 1,
      due_in_7_days: 0,
    },
  ],
  tasks: [
    {
      id: 'a',
      title: 'Pay "the" invoice',
      status: 'blocked',
      priority: 'high',
      progress: 40,
      due_on: '2026-12-26',
      due_time: '14:00',
      late: true,
      goal_id: 'g',
      parent: null,
      people: ['sk', 'gone'],
      worked_seconds: 3720,
      open: true,
      finished_on: null,
      note: 'Ask the\nbank',
    },
    {
      id: 'b',
      title: 'Old one',
      status: 'completed',
      priority: null,
      progress: 100,
      due_on: '2026-12-20',
      due_time: null,
      late: false,
      goal_id: 'not-listed',
      parent: 'Big one',
      people: [],
      worked_seconds: 10,
      open: false,
      finished_on: '2026-12-22',
      note: null,
    },
  ],
  tasks_left_out: 7,
  goals: [
    {
      id: 'g',
      name: 'Launch',
      status: 'active',
      target_date: '2027-01-10',
      project_id: 'p',
      late: false,
      total: 8,
      done: 3,
    },
  ],
  projects: [
    {
      id: 'p',
      name: 'Website',
      status: 'active',
      health: 'at_risk',
      start_on: null,
      due_on: '2026-12-24',
      client: 'Bloom',
      late: true,
      people: ['sk'],
      lead: 'sk',
      last_update: 'Going well',
    },
  ],
  blockers: [
    {
      task_id: 'a',
      reason: 'No account',
      by: 'sk',
      since: '2026-12-24',
      waiting_for: ['gone'],
    },
    {
      task_id: 'left-out',
      reason: 'x',
      by: 'sk',
      since: '2026-12-24',
      waiting_for: [],
    },
  ],
  events: [
    {
      title: 'Standup',
      at: '2026-12-28 10:00',
      repeats: 'daily',
      personal: true,
    },
  ],
  updates: [
    { person: 'sk', day: '2026-12-25', kind: 'next', text: 'The logo' },
  ],
  ideas: [{ title: 'Dark mode', status: 'in_progress' }],
}

describe('askFactsText', () => {
  const { text, refs } = askFactsText(facts, null)

  it('says everything in words a reader can repeat', () => {
    expect(text.split('\n').filter(line => line.startsWith('- '))).toEqual([
      '- m1: owner, "Designer", 1 open task, 1 late, 0 due in the next 7 days, open: t1',
      '- p1 "Website": active, at risk, 2 days late (was due Thu Dec 24), for the client "Bloom", led by m1, with m1, last update: "Going well"',
      '- g1 "Launch": active, 3 of 8 tasks done, due in 15 days (Sun Jan 10), part of p1',
      `- t1 "Pay 'the' invoice": blocked, high priority, 40% done, late since today at 2:00 PM, on it: m1, a former member, for g1, 1h 2m worked, note: "Ask the bank"`,
      '- t2 "Old one": finished, on Tue Dec 22, was due Sun Dec 20, a step of "Big one"',
      '- t1: since Thu Dec 24, 2 days, said by m1, waiting for a former member, reason: "No account"',
      '- Mon Dec 28 10:00 AM: "Standup", repeats: daily, only for the one who asks',
      '- Fri Dec 25, m1 will do: "The logo"',
      '- "Dark mode": in progress',
    ])
    expect(text).toContain('It is Sat Dec 26 3:10 PM, 2026.')
    expect(text).toContain('7 more are not listed')
    expect(text).not.toContain('Sara')
    expect(refs.shorts()).toEqual(['m1', 'p1', 'g1', 't1', 't2'])
  })

  it('has no people in a personal workspace', () => {
    const mine = askFactsText({ ...facts, shared: false }, null).text
    expect(mine).not.toContain('PEOPLE')
    expect(mine).not.toContain('on it:')
    expect(mine).toContain('of one person')
  })

  it('adds what each did in the last week', () => {
    const report = {
      members: [{ userId: 'sk', focusSeconds: 7260, tasksCompleted: 2 }],
    } as unknown as Parameters<typeof askFactsText>[1]
    expect(askFactsText(facts, report).text).toContain(
      'in the last 7 days 2h 1m on tasks and 2 finished',
    )
  })

  it('carries the conversation over in its own references', () => {
    expect(
      askHistory(
        [
          { role: 'person', text: 'And Sara?' },
          { role: 'assistant', text: '[[person:sk]] has [[task:b]].' },
        ],
        [],
        facts.people,
        refs,
      ),
    ).toEqual([
      { role: 'person', text: 'And [[m1]]?' },
      { role: 'assistant', text: '[[m1]] has [[t2]].' },
    ])
  })
})

describe('tasksToRead', () => {
  const many = (
    count: number,
    over: (n: number) => object = () => ({}),
  ): AskFacts['tasks'] =>
    Array.from({ length: count }, (_, n) => ({
      ...facts.tasks[1],
      id: `t${n}`,
      status: 'queued' as const,
      open: true,
      due_on: null,
      finished_on: null,
      people: ['o'],
      ...over(n),
    }))
  const ids = (tasks: { id: string }[]) => tasks.map(t => t.id)

  it('leaves a short list alone', () => {
    const tasks = many(40)
    expect(tasksToRead({ tasks, blockers: [] })).toBe(tasks)
  })

  it('takes the top of a long one, in its order', () => {
    const read = tasksToRead({ tasks: many(120), blockers: [] })
    expect(ids(read)).toEqual(ids(many(20)))
  })

  it('keeps what questions are about, however far down', () => {
    const special: Record<number, object> = {
      60: { status: 'blocked' },
      70: { late: true, due_on: '2026-12-01' },
      80: { status: 'working' },
      90: { people: ['sk'] },
      95: { people: [] },
      100: { due_on: '2026-12-28' },
      110: { open: false, status: 'completed', finished_on: '2026-12-25' },
    }
    const tasks = many(120, n => special[n] ?? {})
    const blockers = [{ ...facts.blockers[0], task_id: 't60' }]
    expect(ids(tasksToRead({ tasks, blockers }, 'sk')).slice(20)).toEqual(
      Object.keys(special).map(n => `t${n}`),
    )
  })

  it('says how many are left out, and gives notes to the first only', () => {
    const { text } = askFactsText(
      { ...facts, tasks: many(120, () => ({ note: 'Why' })), blockers: [] },
      null,
    )
    expect(text).toContain('107 more are not listed')
    expect(text.match(/note: /g)).toHaveLength(10)
  })
})
