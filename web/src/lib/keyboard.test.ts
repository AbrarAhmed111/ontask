import { describe, expect, it } from 'vitest'
import { keyboardInset } from '@/lib/keyboard'

describe('keyboardInset', () => {
  it('is what the keyboard covers', () => {
    expect(keyboardInset(844, { height: 508, offsetTop: 0, scale: 1 })).toBe(
      336,
    )
  })
  it('leaves out what the browser has already scrolled past', () => {
    expect(keyboardInset(844, { height: 508, offsetTop: 100, scale: 1 })).toBe(
      236,
    )
  })
  it('is nothing for the bars of the browser, or when zoomed in', () => {
    expect(keyboardInset(844, { height: 760, offsetTop: 0, scale: 1 })).toBe(0)
    expect(keyboardInset(844, { height: 900, offsetTop: 0, scale: 1 })).toBe(0)
    expect(keyboardInset(844, { height: 422, offsetTop: 0, scale: 2 })).toBe(0)
  })
})
