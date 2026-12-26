import { describe, expect, it } from 'vitest'
import { scrollProgress } from '@/hooks/useScrollProgress'

describe('scrollProgress', () => {
  it('leave: runs while the section goes out at the top', () => {
    expect(scrollProgress('leave', 68, 800, 700)).toBe(0)
    expect(scrollProgress('leave', -400, 800, 700)).toBe(0.5)
    expect(scrollProgress('leave', -900, 800, 700)).toBe(1)
  })

  it('pin: runs while the section is taller than the screen', () => {
    expect(scrollProgress('pin', 0, 4000, 1000)).toBe(0)
    expect(scrollProgress('pin', -1500, 4000, 1000)).toBe(0.5)
    expect(scrollProgress('pin', -3000, 4000, 1000)).toBe(1)
  })

  it('pin: does not divide by zero in a section as tall as the screen', () => {
    expect(scrollProgress('pin', 0, 1000, 1000)).toBe(0)
  })

  it('pass: is done once the section is in the middle', () => {
    expect(scrollProgress('pass', 1000, 600, 1000)).toBe(0)
    expect(scrollProgress('pass', 200, 600, 1000)).toBe(1)
  })
})
