import { describe, expect, it } from 'vitest'
import {
  DAY_END,
  dragSpan,
  freeSpan,
  instantToMinutes,
  layoutBlocks,
  lengthForTask,
  lengthText,
  minutesToInstant,
  moveSpan,
  resizeSpan,
  snap,
  spanAt,
  spanText,
} from '@/lib/planning/timeline'

const DAY = '2026-12-25'
const span = (start: number, end: number) => ({ start, end })

describe('the clock', () => {
  it('goes between minutes of the day and moments', () => {
    expect(minutesToInstant(DAY, 9 * 60 + 30, 'Asia/Karachi')).toBe(
      '2026-12-25T04:30:00.000Z',
    )
    expect(instantToMinutes('2026-12-25T04:30:00Z', DAY, 'Asia/Karachi')).toBe(
      570,
    )
    // The end of the day is the next one's midnight.
    expect(minutesToInstant(DAY, DAY_END, 'UTC')).toBe(
      '2026-12-26T00:00:00.000Z',
    )
    expect(minutesToInstant('2026-12-31', DAY_END, 'UTC')).toBe(
      '2027-01-01T00:00:00.000Z',
    )
  })

  it('cuts what reaches into another day off at midnight', () => {
    expect(instantToMinutes('2026-12-24T23:00:00Z', DAY, 'UTC')).toBe(0)
    expect(instantToMinutes('2026-12-26T00:00:00Z', DAY, 'UTC')).toBe(DAY_END)
  })

  it('keeps to the clock on a day an hour short or long', () => {
    // London: clocks go forward on 28 March 2027 and back on 31 October.
    for (const day of ['2027-03-28', '2027-10-31'])
      for (const minutes of [0, 9 * 60, 15 * 60 + 45])
        expect(
          instantToMinutes(
            minutesToInstant(day, minutes, 'Europe/London'),
            day,
            'Europe/London',
          ),
        ).toBe(minutes)
  })

  it('says times and lengths in words', () => {
    expect(spanText(span(570, 720))).toBe('9:30 AM to 12:00 PM')
    expect(spanText(span(1380, DAY_END))).toBe('11:00 PM to 12:00 AM')
    expect([15, 60, 90].map(lengthText)).toEqual(['15m', '1h', '1h 30m'])
  })
})

describe('dragging', () => {
  it('snaps to quarters', () => {
    expect([7, 8, 22, 23].map(snap)).toEqual([0, 15, 15, 30])
  })

  it('makes a block of every quarter it crossed, in either direction', () => {
    const none = span(0, 0)
    expect(dragSpan('create', none, 604, 641)).toEqual(span(600, 645))
    expect(dragSpan('create', none, 641, 604)).toEqual(span(600, 645))
    expect(dragSpan('create', none, 600, 600)).toEqual(span(600, 615))
    expect(dragSpan('create', none, 1435, 1600)).toEqual(span(1425, 1440))
    expect(dragSpan('create', none, 20, -50)).toEqual(span(0, 30))
  })

  it('moves a block whole, and never out of the day', () => {
    expect(dragSpan('move', span(600, 660), 610, 641)).toEqual(span(630, 690))
    expect(moveSpan(span(600, 660), -9999)).toEqual(span(0, 60))
    expect(moveSpan(span(600, 660), 9999)).toEqual(span(1380, 1440))
    expect(moveSpan(span(0, DAY_END), 60)).toEqual(span(0, DAY_END))
  })

  it('makes a block longer or shorter, down to a quarter', () => {
    expect(dragSpan('resize', span(600, 660), 660, 700)).toEqual(span(600, 705))
    expect(resizeSpan(span(600, 660), -500)).toEqual(span(600, 615))
    expect(resizeSpan(span(600, 660), 9999)).toEqual(span(600, DAY_END))
  })

  it('drops a task on the quarter pointed at', () => {
    expect(spanAt(614, 60)).toEqual(span(600, 660))
    expect(spanAt(1439, 60)).toEqual(span(1380, 1440))
    expect(spanAt(-3, 60)).toEqual(span(0, 60))
  })
})

describe('lengthForTask', () => {
  const length = (plannedMinutes: number | null, workedMinutes = 0) =>
    lengthForTask({ plannedMinutes, workedSeconds: workedMinutes * 60 })

  it('is what is left of the planned time, in quarters', () => {
    expect(length(90)).toBe(90)
    expect(length(90, 25)).toBe(75)
    expect(length(5)).toBe(15)
    expect(length(2000)).toBe(240)
  })

  it('is an hour when nothing is planned, or it has run over', () => {
    expect(length(null)).toBe(60)
    expect(length(30, 45)).toBe(60)
  })
})

describe('freeSpan', () => {
  it('finds the first gap that is long enough', () => {
    const busy = [span(660, 720), span(600, 630), span(610, 620)]
    expect(freeSpan(busy, 550, 30)).toEqual(span(555, 585))
    expect(freeSpan(busy, 550, 60)).toEqual(span(720, 780))
    expect(freeSpan(busy, 600, 30)).toEqual(span(630, 660))
    expect(freeSpan([], 601, 60)).toEqual(span(615, 675))
  })

  it('starts on a quarter after something that ends between two', () => {
    expect(freeSpan([span(600, 610)], 600, 30)).toEqual(span(615, 645))
  })

  it('has nothing when the day is over or full', () => {
    expect(freeSpan([], 1400, 60)).toBeNull()
    expect(freeSpan([span(0, DAY_END)], 0, 15)).toBeNull()
  })
})

describe('layoutBlocks', () => {
  const lanes = (...spans: [string, number, number][]) =>
    Object.fromEntries(
      [
        ...layoutBlocks(spans.map(([id, start, end]) => ({ id, start, end }))),
      ].map(([id, { lane, lanes: of }]) => [id, `${lane + 1}/${of}`]),
    )

  it('gives the whole width to what stands alone', () => {
    expect(lanes(['a', 0, 60], ['b', 60, 120])).toEqual({ a: '1/1', b: '1/1' })
  })

  it('puts what overlaps side by side', () => {
    expect(lanes(['a', 0, 60], ['b', 30, 90])).toEqual({ a: '1/2', b: '2/2' })
    expect(lanes(['a', 0, 60], ['b', 0, 60], ['c', 0, 60])).toEqual({
      a: '1/3',
      b: '2/3',
      c: '3/3',
    })
  })

  it('uses a lane again once it is free, without changing the width', () => {
    // a and c do not overlap, but both overlap b.
    expect(lanes(['a', 0, 30], ['b', 0, 90], ['c', 45, 90])).toEqual({
      b: '1/2',
      a: '2/2',
      c: '2/2',
    })
  })

  it('starts over after a gap', () => {
    expect(lanes(['a', 0, 60], ['b', 30, 90], ['c', 90, 120])).toEqual({
      a: '1/2',
      b: '2/2',
      c: '1/1',
    })
  })
})
