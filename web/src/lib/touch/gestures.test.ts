import { describe, expect, it } from 'vitest'
import {
  RUN_AT,
  directionOf,
  isAtScreenEdge,
  neighbour,
  pullOffset,
  rowOffset,
  rowOutcome,
} from './gestures'

describe('directionOf', () => {
  it('waits until the finger has gone somewhere', () => {
    expect(directionOf(6, 6)).toBeNull()
  })
  it('takes only what is clearly sideways for a swipe', () => {
    expect(directionOf(30, 10)).toBe('right')
    expect(directionOf(-30, 10)).toBe('left')
    expect(directionOf(30, 25)).toBe('down')
    expect(directionOf(-20, -30)).toBe('up')
  })
})

describe('isAtScreenEdge', () => {
  it('leaves both sides of the screen to the phone', () => {
    expect(isAtScreenEdge(10, 390)).toBe(true)
    expect(isAtScreenEdge(380, 390)).toBe(true)
    expect(isAtScreenEdge(200, 390)).toBe(false)
  })
})

describe('rowOffset', () => {
  it('does not move towards a side with nothing on it', () => {
    expect(rowOffset(50, { canRun: false, actionsWidth: 152 })).toBe(0)
    expect(rowOffset(-50, { canRun: true, actionsWidth: 0 })).toBe(0)
  })
  it('follows the finger up to an end', () => {
    const row = { canRun: true, actionsWidth: 152 }
    expect(rowOffset(50, row)).toBe(50)
    expect(rowOffset(900, row)).toBe(128)
    expect(rowOffset(-900, row)).toBe(-176)
  })
})

describe('rowOutcome', () => {
  it('runs only when pulled far enough, however quick', () => {
    expect(rowOutcome(RUN_AT, 0, 152)).toBe('run')
    expect(rowOutcome(RUN_AT - 1, 3, 152)).toBe('close')
  })
  it('opens past half way or on a flick', () => {
    expect(rowOutcome(-80, 0, 152)).toBe('open')
    expect(rowOutcome(-40, 0, 152)).toBe('close')
    expect(rowOutcome(-40, -1, 152)).toBe('open')
  })
  it('closes on a flick back', () => {
    expect(rowOutcome(-120, 1, 152)).toBe('close')
  })
})

describe('pullOffset', () => {
  it('is heavier than the finger and ends', () => {
    expect(pullOffset(-20)).toBe(0)
    expect(pullOffset(100)).toBe(50)
    expect(pullOffset(1000)).toBe(96)
  })
})

describe('neighbour', () => {
  it('stops at both ends', () => {
    const all = ['a', 'b', 'c']
    expect(neighbour(all, 'a', 1)).toBe('b')
    expect(neighbour(all, 'a', -1)).toBeNull()
    expect(neighbour(all, 'c', 1)).toBeNull()
  })
})
