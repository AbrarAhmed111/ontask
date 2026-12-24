import { describe, expect, it } from 'vitest'
import {
  compareDue,
  describeDue,
  isPastDue,
  reminderOffsetsFor,
  taskReminderLabel,
} from '@/lib/tasks/planning'
import type { WorkspaceTask } from '@/types/workspace'

const ZONE = 'Asia/Karachi' // UTC+5, no daylight saving
// Thursday 24 December 2026, 2:00 PM in Karachi.
const NOW = Date.parse('2026-12-24T09:00:00Z')

const due = (
  dueOn: string | null,
  dueTime: string | null = null,
  status: WorkspaceTask['status'] = 'queued',
) => ({ dueOn, dueTime, status })

const label = (...args: Parameters<typeof due>) =>
  describeDue(due(...args), ZONE, NOW)

describe('describeDue', () => {
  it('says nothing without a due date', () => {
    expect(label(null)).toBeNull()
  })

  it('names near days and dates far ones', () => {
    expect(label('2026-12-24')).toEqual({ label: 'Today', tone: 'today' })
    expect(label('2026-12-24', '15:00')).toEqual({
      label: 'Today 3:00 PM',
      tone: 'today',
    })
    expect(label('2026-12-25')?.label).toBe('Tomorrow')
    expect(label('2026-12-28')).toEqual({ label: 'Mon', tone: 'later' })
    // A week away would read as today's weekday.
    expect(label('2026-12-31')?.label).toBe('Dec 31')
    expect(label('2027-01-12')?.label).toBe('Jan 12, 2027')
  })

  it('counts how late it is', () => {
    expect(label('2026-12-23')).toEqual({
      label: 'Overdue 1 day',
      tone: 'overdue',
    })
    expect(label('2026-12-22', '09:00')?.label).toBe('Overdue 2 days')
    expect(label('2026-12-24', '13:30')).toEqual({
      label: 'Overdue since 1:30 PM',
      tone: 'overdue',
    })
  })

  it('never calls a finished task late', () => {
    expect(label('2026-12-22', null, 'completed')).toEqual({
      label: 'Dec 22',
      tone: 'done',
    })
    expect(label('2026-12-23', null, 'skipped')).toEqual({
      label: 'Yesterday',
      tone: 'done',
    })
  })

  it('uses the workspace day, not the reader’s or UTC', () => {
    // 1:00 AM on the 25th in Karachi, still the 24th in UTC.
    const late = Date.parse('2026-12-24T20:00:00Z')
    expect(describeDue(due('2026-12-25'), ZONE, late)?.label).toBe('Today')
    expect(isPastDue(due('2026-12-24'), ZONE, late)).toBe(true)
    expect(isPastDue(due('2026-12-24'), 'UTC', late)).toBe(false)
  })
})

describe('reminders', () => {
  it('offers sub-day reminders only for a task with a time', () => {
    expect(reminderOffsetsFor(true)).toEqual([0, 15, 60, 1440, 2880, 10080])
    expect(reminderOffsetsFor(false)).toEqual([0, 1440, 2880, 10080])
  })

  it('words each one', () => {
    expect(
      reminderOffsetsFor(true).map(o => taskReminderLabel(o, true)),
    ).toEqual([
      'At due time',
      '15 minutes before',
      '1 hour before',
      '1 day before',
      '2 days before',
      '1 week before',
    ])
    expect(taskReminderLabel(0, false)).toBe('On the day')
  })
})

describe('compareDue', () => {
  it('puts the soonest first and undated tasks last', () => {
    const tasks = [
      due(null),
      due('2026-12-25'),
      due('2026-12-26', '08:00'),
      due('2026-12-25', '17:00'),
      due('2026-12-25', '09:00'),
    ]
    expect([...tasks].sort(compareDue).map(t => [t.dueOn, t.dueTime])).toEqual([
      ['2026-12-25', '09:00'],
      ['2026-12-25', '17:00'],
      ['2026-12-25', null],
      ['2026-12-26', '08:00'],
      [null, null],
    ])
  })
})
