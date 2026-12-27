import { describe, expect, it } from 'vitest'
import { placePanel } from '@/hooks/useTopLayer'

const screen = { width: 1000, height: 800 }
const trigger = (left: number, top: number) => ({
  left,
  top,
  right: left + 200,
  bottom: top + 40,
})
const place = (
  anchor: ReturnType<typeof trigger>,
  more: Partial<Parameters<typeof placePanel>[0]> = {},
) =>
  placePanel({
    anchor,
    width: 200,
    height: 260,
    screen,
    align: 'left',
    above: false,
    ...more,
  })

describe('placePanel', () => {
  it('opens under the trigger', () => {
    expect(place(trigger(100, 100))).toMatchObject({
      isAbove: false,
      left: 100,
      top: 148,
    })
  })

  it('opens on the other side when there is no room', () => {
    expect(place(trigger(100, 700))).toMatchObject({ isAbove: true, top: 432 })
    expect(place(trigger(100, 20), { above: true })).toMatchObject({
      isAbove: false,
      top: 68,
    })
  })

  it('is no taller than the room there is', () => {
    const at = place(trigger(100, 300), { height: 900 })
    expect(at).toMatchObject({ isAbove: false, top: 348, maxHeight: 444 })
  })

  it('stays inside the left and right edges of the screen', () => {
    expect(place(trigger(780, 100), { width: 320 }).left).toBe(660)
    expect(place(trigger(20, 100), { width: 320, align: 'right' }).left).toBe(8)
  })
})
