import { describe, expect, it } from 'vitest'
import {
  parseSourceKey,
  ruleLiveComment,
  timeOfDay,
  workSessionMomentKey,
} from '@/lib/ai/liveMoments'

const ID = '0f8b7c6e-1d2a-4b3c-9e8f-123456789abc'
const session = (
  over: Partial<Parameters<typeof workSessionMomentKey>[0] & object> = {},
) => ({
  id: ID,
  status: 'working' as const,
  startedAt: '2026-11-29T09:00:00.000Z',
  currentBreakStartedAt: null,
  totalBreakSeconds: 0,
  ...over,
})

describe('parseSourceKey', () => {
  it('reads task events and work-session moments (stamps keep their colons)', () => {
    expect(parseSourceKey(`task_event:${ID}`)).toEqual({
      kind: 'task_event',
      eventId: ID,
    })
    expect(
      parseSourceKey(`work_session:${ID}:break:2026-11-29T10:00:00.000Z`),
    ).toEqual({
      kind: 'work_session',
      sessionId: ID,
      moment: 'break',
      stamp: '2026-11-29T10:00:00.000Z',
    })
  })

  it('refuses anything else', () => {
    for (const bad of [
      'task_event:nope',
      `task_event:${ID}:x`,
      `work_session:${ID}:nap:1`,
      'drop table',
      '',
    ]) {
      expect(parseSourceKey(bad)).toBeNull()
    }
  })
})

describe('workSessionMomentKey', () => {
  it('clock in, break, back, clock out', () => {
    expect(workSessionMomentKey(undefined, session())).toBe(
      `work_session:${ID}:clock_in:2026-11-29T09:00:00.000Z`,
    )
    const onBreak = session({
      status: 'break',
      currentBreakStartedAt: '2026-11-29T10:00:00.000Z',
    })
    expect(workSessionMomentKey(session(), onBreak)).toBe(
      `work_session:${ID}:break:2026-11-29T10:00:00.000Z`,
    )
    expect(
      workSessionMomentKey(onBreak, session({ totalBreakSeconds: 600 })),
    ).toBe(`work_session:${ID}:back:600`)
    expect(workSessionMomentKey(session(), undefined)).toBe(
      `work_session:${ID}:clock_out:2026-11-29T09:00:00.000Z`,
    )
  })

  it('nothing for an unchanged session', () => {
    expect(workSessionMomentKey(session(), session())).toBeNull()
    expect(workSessionMomentKey(undefined, undefined)).toBeNull()
  })
})

describe('ruleLiveComment', () => {
  it('is the same line for the same moment in every browser', () => {
    const a = ruleLiveComment(
      'completed',
      'Abrar',
      `task_event:${ID}`,
      'Fix login',
    )
    expect(
      ruleLiveComment('completed', 'Abrar', `task_event:${ID}`, 'Fix login'),
    ).toBe(a)
    expect(a).toContain('Abrar')
  })

  it('says someone is resting or finished, kindly', () => {
    expect(ruleLiveComment('break', 'Iqra', 'k', null)).toMatch(/Iqra/)
    expect(ruleLiveComment('clock_out', 'Abrar', 'k', null)).toMatch(/Abrar/)
  })

  it('time of day in the workspace zone', () => {
    expect(timeOfDay(new Date('2026-11-29T04:00:00Z'), 'Asia/Karachi')).toBe(
      'morning',
    )
    expect(timeOfDay(new Date('2026-11-29T04:00:00Z'), 'Not/AZone')).toBe(
      'night',
    )
  })
})
