import { describe, expect, it } from 'vitest'
import {
  ProjectUpdateFacts,
  projectUpdateText,
  ruleProjectUpdate,
} from '@/lib/ai/projectUpdate'
import { withTitles } from '@/lib/ai/references'

const facts: ProjectUpdateFacts = {
  workspace_id: 'ws',
  name: 'Website',
  status: 'active',
  health: 'on_track',
  due_on: '2026-12-29',
  since: '2026-12-20T10:00:00Z',
  today: '2026-12-26',
  has_clients: false,
  total: 8,
  done: 3,
  finished_goals: ['Beta'],
  finished: ['Fix login page', 'Write docs'],
  working: ['Logo'],
  late: ['Pay'],
  soon: ['Logo', 'Book room'],
  blocked: [{ title: 'Pay', reason: 'No\naccount' }],
}

describe('projectUpdateText', () => {
  it('names each title once and finds it again', () => {
    const { text, refs } = projectUpdateText(facts)
    expect(text).toContain('active, due in 3 days (Tue Dec 29), 3 of 8 tasks')
    expect(text).toContain('t1 "Fix login page"')
    expect(text.match(/t3 "Logo"/g)).toHaveLength(2)
    expect(text).toContain('t5 "Pay", reason: "No account"')
    expect(
      withTitles(refs.toLasting('We did [[t1]] for [[g1]].'), refs.names()),
    ).toBe('We did “Fix login page” for “Beta”.')
  })

  it('keeps what is in the way from clients', () => {
    const { text } = projectUpdateText({ ...facts, has_clients: true })
    expect(text).not.toContain('No account')
    expect(ruleProjectUpdate({ ...facts, has_clients: true })).not.toContain(
      'No account',
    )
  })
})

describe('ruleProjectUpdate', () => {
  it('writes one line for each', () => {
    expect(ruleProjectUpdate(facts).split('\n')).toEqual([
      'Goals reached: “Beta”.',
      'Done since the last update: “Fix login page” and “Write docs”.',
      'In progress: “Logo”.',
      'Next: “Book room”.',
      'Late: “Pay”.',
      'In the way: “Pay” (No account).',
    ])
  })

  it('has something to say when nothing moved', () => {
    expect(
      ruleProjectUpdate({
        ...facts,
        finished_goals: [],
        finished: [],
        working: [],
        late: [],
        soon: [],
        blocked: [],
      }),
    ).toBe('Nothing was finished since the last update.')
  })
})
