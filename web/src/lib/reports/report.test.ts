import { describe, expect, it } from 'vitest'
import {
  dailyFocusSeries,
  insightFacts,
  parseWorkspaceReport,
  periodPhrase,
  rangeLabel,
  reportRange,
  reportToCsv,
  ruleInsights,
  shiftRange,
} from '@/lib/reports/report'

const d = (year: number, month: number, day: number) => ({ year, month, day })

describe('reportRange', () => {
  it('weeks run Monday to Sunday', () => {
    // 2026-11-29 is a Sunday.
    const week = reportRange('week', d(2026, 11, 29), 'UTC')
    expect(week.startDate).toBe('2026-11-23')
    expect(week.endDate).toBe('2026-11-29')
    expect(week.start).toBe('2026-11-23T00:00:00.000Z')
    expect(week.end).toBe('2026-11-30T00:00:00.000Z')
  })

  it('months cover the calendar month, February included', () => {
    const feb = reportRange('month', d(2028, 2, 10), 'UTC')
    expect([feb.startDate, feb.endDate]).toEqual(['2028-02-01', '2028-02-29'])
    const dec = reportRange('month', d(2026, 12, 31), 'UTC')
    expect(dec.end).toBe('2027-01-01T00:00:00.000Z')
  })

  it('day boundaries are local midnights in the time zone', () => {
    const day = reportRange('day', d(2026, 11, 29), 'Asia/Karachi')
    expect(day.start).toBe('2026-11-28T19:00:00.000Z')
    expect(day.end).toBe('2026-11-29T19:00:00.000Z')
  })

  it('custom ranges are ordered and capped at 93 days', () => {
    const swapped = reportRange(
      'custom',
      d(2026, 11, 10),
      'UTC',
      d(2026, 11, 1),
    )
    expect([swapped.startDate, swapped.endDate]).toEqual([
      '2026-11-01',
      '2026-11-10',
    ])
    const long = reportRange('custom', d(2026, 1, 1), 'UTC', d(2026, 12, 31))
    expect(long.endDate).toBe('2026-04-03')
  })

  it('shifts by a whole period', () => {
    const month = reportRange('month', d(2026, 3, 15), 'UTC')
    expect(shiftRange(month, -1).startDate).toBe('2026-02-01')
    expect(shiftRange(month, 1).endDate).toBe('2026-04-30')
    const week = reportRange('week', d(2026, 11, 29), 'UTC')
    expect(shiftRange(week, -1).startDate).toBe('2026-11-16')
  })

  it('labels and phrases', () => {
    const today = d(2026, 11, 29)
    expect(rangeLabel(reportRange('month', today, 'UTC'))).toBe('Nov 2026')
    expect(periodPhrase(reportRange('week', today, 'UTC'), today)).toBe(
      'this week',
    )
    expect(
      periodPhrase(reportRange('day', d(2026, 11, 28), 'UTC'), today),
    ).toBe('yesterday')
  })
})

const raw = {
  workspace_id: 'ws',
  start: '2026-11-23T00:00:00Z',
  end: '2026-11-30T00:00:00Z',
  timezone: 'UTC',
  generated_at: '2026-11-29T10:00:00Z',
  members: [
    {
      user_id: 'a',
      display_name: 'Abrar Ahmed',
      role: 'owner',
      focus_seconds: 36000,
      tasks_worked: 12,
      tasks_completed: 9,
      tasks_created: 3,
      session_seconds: 40000,
      break_seconds: 3600,
      session_count: 5,
    },
    {
      user_id: 'b',
      display_name: 'Araysh',
      role: 'member',
      focus_seconds: 3600,
      tasks_worked: 1,
      tasks_completed: 0,
      tasks_created: 0,
      session_seconds: 0,
      break_seconds: 0,
      session_count: 0,
    },
  ],
  daily: [
    {
      day: '2026-11-24',
      user_id: 'a',
      focus_seconds: 7200,
      tasks_completed: 2,
    },
    {
      day: '2026-11-24',
      user_id: 'b',
      focus_seconds: 1800,
      tasks_completed: 0,
    },
  ],
  tasks: [
    {
      task_id: 't1',
      user_id: 'a',
      title: '=HYPERLINK("x")',
      status: 'completed',
      goal_name: null,
      focus_seconds: 3600,
      completed: true,
    },
    {
      task_id: 't2',
      user_id: 'a',
      title: 'Fix, "quoted" login',
      status: 'working',
      goal_name: 'Auth',
      focus_seconds: 1800,
      completed: false,
    },
  ],
}

describe('parseWorkspaceReport / exports', () => {
  const report = parseWorkspaceReport(raw)!
  const range = reportRange('week', d(2026, 11, 29), 'UTC')

  it('parses members, days and tasks', () => {
    expect(report.members[0]).toMatchObject({
      userId: 'a',
      focusSeconds: 36000,
      role: 'owner',
    })
    expect(report.tasks[1]).toMatchObject({
      goalName: 'Auth',
      completed: false,
    })
    expect(parseWorkspaceReport(null)).toBeNull()
  })

  it('fills every day of the range for the chart', () => {
    const series = dailyFocusSeries(report, range)
    expect(series).toHaveLength(7)
    expect(series[1]).toEqual({ day: '2026-11-24', a: 2, b: 0.5 })
    expect(series[0]).toEqual({ day: '2026-11-23', a: 0, b: 0 })
  })

  it('CSV escapes quotes and commas, and neutralises formulas', () => {
    const csv = reportToCsv(report, range, 'Devwebies')
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`)
    expect(csv).toContain('"Fix, ""quoted"" login"')
    expect(csv).toContain('Abrar Ahmed,owner,10.00,9,12,3,11.11,1.00,5')
  })
})

describe('insightFacts', () => {
  const report = parseWorkspaceReport(raw)!
  it('bands workload per day and marks the top member', () => {
    const [a, b] = insightFacts(report, 7, null)
    expect(a).toMatchObject({
      top_focus: true,
      top_completions: true,
      trend: 'new',
    })
    expect(a.completed_level).toBe('steady')
    expect(a.parallel_level).toBe('steady')
    expect(b.focus_level).toBe('light')
    expect(b.top_completions).toBe(false)
    expect(a.completed_titles).toEqual(['=HYPERLINK("x")'])
  })

  it('reads the trend against the previous period', () => {
    const previous = parseWorkspaceReport({
      ...raw,
      members: [
        { ...raw.members[0], focus_seconds: 10000 },
        { ...raw.members[1], focus_seconds: 36000 },
      ],
    })
    const [a, b] = insightFacts(report, 7, previous)
    expect(a.trend).toBe('up')
    expect(b.trend).toBe('down')
  })

  it('says without the AI what each person finished, and who has a lot on', () => {
    const facts = insightFacts(report, 1, null)
    const lines = ruleInsights(facts, 'today')
    expect(lines.some(l => l.userId === 'a' && l.kind === 'praise')).toBe(true)
    expect(lines.some(l => l.userId === 'a' && l.kind === 'workload')).toBe(
      true,
    )
    expect(lines.every(l => !/\b(he|she)\b/i.test(l.text))).toBe(true)
  })

  it('never says the same of two people who finished as much', () => {
    const [a] = insightFacts(report, 1, null)
    const lines = ruleInsights(
      [
        { ...a, parallel_level: 'light', completed_titles: ['Menu'] },
        {
          ...a,
          user_id: 'b',
          display_name: 'Bea',
          parallel_level: 'light',
          completed_titles: ['Sign', 'Cups'],
        },
        // Nothing finished, and as much time as the others: nothing to single out.
        {
          ...a,
          user_id: 'c',
          display_name: 'Cy',
          parallel_level: 'light',
          completed_titles: [],
        },
      ],
      'this week',
    ).map(line => line.text)
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('finished “Menu” this week.')
    expect(lines[1]).toBe('Bea finished “Sign” and “Cups” this week.')
  })
})
