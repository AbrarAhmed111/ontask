import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { keepInView } from './dragAndDrop'

class FakeKeyboardEvent {}

// A place to drop on, 100 px high and as wide as the screen, that scrolling
// into view moves by `scrolls` px.
const place = (top: number, scrolls = 0) => {
  let shift = 0
  return {
    element: {
      getBoundingClientRect: () => ({
        x: 0,
        y: top + shift,
        left: 0,
        right: 800,
        top: top + shift,
        bottom: top + shift + 100,
      }),
      scrollIntoView: vi.fn(() => {
        shift = scrolls
      }),
    },
    refreshShape: vi.fn(),
  }
}

const drag = (activatorEvent: object, by?: { x: number; y: number }) => ({
  by,
  operation: { activatorEvent, position: { current: { x: 50, y: 450 } } },
  preventDefault: vi.fn(),
})

const run = (event: object, places: object[]) => {
  const move = vi.fn()
  keepInView(
    event as never,
    { registry: { droppables: places }, actions: { move } } as never,
  )
  return move
}

describe('keepInView', () => {
  beforeEach(() => vi.stubGlobal('KeyboardEvent', FakeKeyboardEvent))
  afterEach(() => vi.unstubAllGlobals())

  it('scrolls to a place off the screen and stays over it', () => {
    const here = place(400)
    const below = place(500, -80)
    const event = drag(new FakeKeyboardEvent(), { x: 0, y: 100 })
    const move = run(event, [here, below])
    expect(here.element.scrollIntoView).not.toHaveBeenCalled()
    expect(event.preventDefault).toHaveBeenCalled()
    expect(move).toHaveBeenCalledWith({
      to: { x: 50, y: 470 },
      propagate: false,
    })
    // Measured again after scrolling, wherever they are.
    expect(here.refreshShape).toHaveBeenCalled()
    expect(below.refreshShape).toHaveBeenCalled()
  })

  it('leaves the move alone when nothing had to scroll', () => {
    const event = drag(new FakeKeyboardEvent(), { x: 0, y: 100 })
    const move = run(event, [place(400), place(500)])
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(move).not.toHaveBeenCalled()
  })

  it('never scrolls for a mouse or a finger', () => {
    const below = place(500, -80)
    run(drag({}, { x: 0, y: 100 }), [below])
    run(drag(new FakeKeyboardEvent()), [below])
    expect(below.element.scrollIntoView).not.toHaveBeenCalled()
  })
})
