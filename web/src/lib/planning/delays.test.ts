import { describe, expect, it } from 'vitest'
import { chainOf, findDelays } from '@/lib/planning/delays'

const TODAY = '2027-01-10'
const task = (
  id: string,
  dueOn: string | null,
  more: { status?: 'queued' | 'completed'; startOn?: string | null } = {},
) => ({
  id,
  dueOn,
  startOn: more.startOn ?? null,
  status: more.status ?? ('queued' as const),
  completedAt: null,
})
const link = (blockingTaskId: string, blockedTaskId: string) => ({
  blockingTaskId,
  blockedTaskId,
})

describe('what will be late', () => {
  it('is an overdue task, and what waits for it', () => {
    const delays = findDelays(
      [
        task('a', '2027-01-07'),
        task('b', '2027-01-09'),
        task('c', '2027-02-01'),
      ],
      [link('a', 'b'), link('b', 'c')],
      TODAY,
    )
    expect(delays.get('a')).toEqual({
      expectedOn: TODAY,
      days: 3,
      becauseOf: null,
    })
    expect(delays.get('b')?.days).toBe(1)
    expect(delays.has('c')).toBe(false)
  })

  it('is a task due before the one it waits for, through one with no date', () => {
    const delays = findDelays(
      [task('a', '2027-01-20'), task('b', null), task('c', '2027-01-15')],
      [link('a', 'b'), link('b', 'c')],
      TODAY,
    )
    expect(delays.get('c')).toEqual({
      expectedOn: '2027-01-20',
      days: 5,
      becauseOf: 'b',
    })
    expect(delays.size).toBe(1)
  })

  it('keeps the planned length of a task', () => {
    const delays = findDelays(
      [
        task('a', '2027-01-14'),
        task('b', '2027-01-15', { startOn: '2027-01-12' }),
      ],
      [link('a', 'b')],
      TODAY,
    )
    expect(delays.get('b')?.expectedOn).toBe('2027-01-17')
  })

  it('is not a finished task, nor one that waits for a finished task', () => {
    const delays = findDelays(
      [
        task('a', '2027-01-01', { status: 'completed' }),
        task('b', '2027-01-11'),
      ],
      [link('a', 'b')],
      TODAY,
    )
    expect(delays.size).toBe(0)
  })

  it('ends on a loop', () => {
    const delays = findDelays(
      [task('a', '2027-01-11'), task('b', '2027-01-12')],
      [link('a', 'b'), link('b', 'a')],
      TODAY,
    )
    expect(delays.size).toBeLessThanOrEqual(1)
  })
})

it('lists the whole chain around a task, nearest first', () => {
  const links = [link('a', 'b'), link('b', 'c'), link('c', 'd'), link('x', 'c')]
  expect(chainOf('c', links)).toEqual({ before: ['b', 'x', 'a'], after: ['d'] })
})
