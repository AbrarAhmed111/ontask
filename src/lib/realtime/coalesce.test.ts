import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { coalesce } from './coalesce'

describe('coalesce', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('runs a lone event at once', () => {
    const fn = vi.fn()
    const c = coalesce(fn, 300)
    c.run()
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('folds a burst inside the window into one trailing run', () => {
    const fn = vi.fn()
    const c = coalesce(fn, 300)
    c.run()
    c.run()
    c.run()
    c.run()
    expect(fn).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(300)
    expect(fn).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(300)
    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('runs immediately again once the window has been quiet', () => {
    const fn = vi.fn()
    const c = coalesce(fn, 100)
    c.run()
    vi.advanceTimersByTime(100)
    c.run()
    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('cancel drops the pending trailing run', () => {
    const fn = vi.fn()
    const c = coalesce(fn, 100)
    c.run()
    c.run()
    c.cancel()
    vi.advanceTimersByTime(1000)
    expect(fn).toHaveBeenCalledTimes(1)
  })
})
