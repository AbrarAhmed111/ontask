import { describe, expect, it } from 'vitest'
import {
  calendarDays,
  eventsOn,
  monthDays,
  occurrencesBetween,
  shiftSpan,
  spanLabel,
  weekDays,
} from '@/lib/planning/calendar'
import type { WorkspaceEvent, WorkspaceTask } from '@/types/workspace'

const event = (over: Partial<WorkspaceEvent> = {}): WorkspaceEvent =>
  ({
    id: 'e',
    title: 'Standup',
    startsOn: '2026-12-01',
    startTime: '09:00:00',
    timezone: 'UTC',
    recurrence: 'none',
    status: 'scheduled',
    ...over,
  }) as WorkspaceEvent

const days = (
  over: Partial<WorkspaceEvent>,
  from: string,
  to: string,
  timeZone = 'UTC',
) => occurrencesBetween(event(over), from, to, timeZone).map(o => o.day)

describe('the days shown', () => {
  it('shows whole weeks from Monday, covering the month', () => {
    const december = monthDays('2026-12-25')
    expect(december[0]).toBe('2026-11-30')
    expect(december[december.length - 1]).toBe('2027-01-03')
    expect(december).toHaveLength(35)
    // A month that fits its weeks exactly has no extra week.
    expect(monthDays('2027-02-10')).toHaveLength(28)
    expect(monthDays('2027-08-10')).toHaveLength(42)
  })

  it('gives the week around a day', () => {
    expect(weekDays('2026-12-25')[0]).toBe('2026-12-21')
    expect(weekDays('2026-12-27')[6]).toBe('2026-12-27')
    expect(weekDays('2026-12-28')[0]).toBe('2026-12-28')
  })

  it('moves by the span, never skipping a short month', () => {
    expect(shiftSpan('2027-01-31', 'month', 1)).toBe('2027-02-01')
    expect(shiftSpan('2026-01-15', 'month', -1)).toBe('2025-12-01')
    expect(shiftSpan('2026-12-28', 'week', 1)).toBe('2027-01-04')
  })

  it('names the span', () => {
    expect(spanLabel('2026-12-25', 'month')).toBe('December 2026')
    expect(spanLabel('2026-12-25', 'week')).toBe('Dec 21 – 27, 2026')
    expect(spanLabel('2026-10-01', 'week')).toBe('Sep 28 – Oct 4, 2026')
    expect(spanLabel('2026-12-31', 'week')).toBe('Dec 28, 2026 – Jan 3, 2027')
  })
})

describe('occurrencesBetween', () => {
  it('repeats by each rule, never before it starts', () => {
    const range = ['2026-11-28', '2026-12-08'] as const
    expect(days({}, ...range)).toEqual(['2026-12-01'])
    expect(days({ recurrence: 'daily' }, ...range)).toHaveLength(8)
    expect(days({ recurrence: 'weekdays' }, ...range)).toEqual([
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-07',
      '2026-12-08',
    ])
    expect(days({ recurrence: 'weekly' }, ...range)).toEqual([
      '2026-12-01',
      '2026-12-08',
    ])
  })

  it('puts the 31st on the last day of a shorter month', () => {
    expect(
      days(
        { startsOn: '2026-12-31', recurrence: 'monthly' },
        '2026-12-01',
        '2027-04-30',
      ),
    ).toEqual([
      '2026-12-31',
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
      '2027-04-30',
    ])
  })

  it("shows an event on the calendar's own day, not the event's", () => {
    // 9 PM on Dec 24 in New York is 7 AM on Dec 25 in Karachi.
    const evening = {
      startsOn: '2026-12-24',
      startTime: '21:00:00',
      timezone: 'America/New_York',
    }
    expect(days(evening, '2026-12-25', '2026-12-25', 'Asia/Karachi')).toEqual([
      '2026-12-25',
    ])
    expect(days(evening, '2026-12-24', '2026-12-24', 'Asia/Karachi')).toEqual(
      [],
    )
  })

  it('leaves out a cancelled event', () => {
    expect(days({ status: 'cancelled' }, '2026-12-01', '2026-12-01')).toEqual(
      [],
    )
  })
})

describe('calendarDays', () => {
  const task = (id: string, dueOn: string | null, dueTime?: string) =>
    ({ id, name: id, dueOn, dueTime }) as WorkspaceTask

  it('puts each thing on its own day, and nothing anywhere else', () => {
    const week = weekDays('2026-12-25')
    const found = calendarDays(
      week,
      [task('late', '2026-12-25', '23:45'), task('next week', '2026-12-28')],
      eventsOn(
        week,
        [
          event({
            startsOn: '2026-12-24',
            startTime: '21:00:00',
            timezone: 'America/New_York',
          }),
        ],
        'Asia/Karachi',
      ),
    )
    expect(found).toHaveLength(7)
    expect(
      found
        .map(d => [d.day, d.tasks.length, d.events.length])
        .filter(([, tasks, events]) => tasks || events),
    ).toEqual([['2026-12-25', 1, 1]])
  })

  it('orders a day by time, with whole-day tasks last', () => {
    const [monday] = calendarDays(
      ['2026-12-21'],
      [
        task('all day', '2026-12-21'),
        task('noon', '2026-12-21', '12:00'),
        task('nine', '2026-12-21', '09:00'),
        task('another day', '2026-12-22'),
        task('no date', null),
      ],
      [],
    )
    expect(monday.tasks.map(t => t.id)).toEqual(['nine', 'noon', 'all day'])
  })
})
