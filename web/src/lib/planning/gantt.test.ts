import { describe, expect, it } from 'vitest'
import { dragged, placeIn, spanOf } from '@/lib/planning/gantt'

describe('a bar of the timeline', () => {
  it('covers start to due, or the one day there is', () => {
    expect(spanOf({ startOn: '2027-01-02', dueOn: '2027-01-05' })).toEqual({
      from: '2027-01-02',
      to: '2027-01-05',
    })
    expect(spanOf({ startOn: null, dueOn: '2027-01-05' })?.from).toBe(
      '2027-01-05',
    )
    expect(spanOf({ startOn: null, dueOn: null })).toBeNull()
  })

  it('is cut to the days on screen', () => {
    const at = (from: string, to: string) =>
      placeIn({ from, to }, '2027-01-10', 7)
    expect(at('2027-01-10', '2027-01-10')).toEqual({ left: 0, width: 1 })
    expect(at('2027-01-01', '2027-01-11')).toEqual({ left: 0, width: 2 })
    expect(at('2027-01-15', '2027-02-01')).toEqual({ left: 5, width: 2 })
    expect(at('2027-01-17', '2027-01-20')).toBeNull()
  })

  it('moves as a whole, across a month', () => {
    expect(
      dragged({ startOn: '2027-01-30', dueOn: '2027-01-31' }, 2, 'whole'),
    ).toEqual({ startOn: '2027-02-01', dueOn: '2027-02-02' })
    expect(
      dragged({ startOn: null, dueOn: '2027-01-31' }, -1, 'whole'),
    ).toEqual({ startOn: null, dueOn: '2027-01-30' })
  })

  it('is made longer by its end, never shorter than a day', () => {
    expect(dragged({ startOn: null, dueOn: '2027-01-05' }, 3, 'end')).toEqual({
      startOn: '2027-01-05',
      dueOn: '2027-01-08',
    })
    expect(
      dragged({ startOn: '2027-01-04', dueOn: '2027-01-05' }, -9, 'end'),
    ).toEqual({ startOn: '2027-01-04', dueOn: '2027-01-04' })
  })
})
