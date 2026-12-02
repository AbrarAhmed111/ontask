import { describe, expect, it, vi } from 'vitest'
import {
  getRealtimeHealth,
  onRealtimeRecovered,
  subscribeRealtimeHealth,
  trackChannelStatus,
} from './connectionStatus'

// Module state is shared, so each case closes what it opened.
function channel(name: string) {
  const track = trackChannelStatus(name)
  return {
    status: (s: string) => track(s),
    close: () => track('CLOSED'),
  }
}

describe('connection health', () => {
  it('is live with no channels tracked', () => {
    expect(getRealtimeHealth()).toBe('live')
  })

  it('reconnecting while a channel fails, live again once it rejoins', () => {
    const a = channel('a')
    const b = channel('b')
    a.status('SUBSCRIBED')
    b.status('SUBSCRIBED')
    expect(getRealtimeHealth()).toBe('live')

    b.status('CHANNEL_ERROR')
    expect(getRealtimeHealth()).toBe('reconnecting')

    b.status('SUBSCRIBED')
    expect(getRealtimeHealth()).toBe('live')
    a.close()
    b.close()
  })

  it('a timed-out channel counts as failing too', () => {
    const a = channel('a')
    a.status('TIMED_OUT')
    expect(getRealtimeHealth()).toBe('reconnecting')
    a.close()
    expect(getRealtimeHealth()).toBe('live')
  })

  it('a removed channel (CLOSED) no longer holds the page in reconnecting', () => {
    const a = channel('a')
    a.status('CHANNEL_ERROR')
    expect(getRealtimeHealth()).toBe('reconnecting')
    a.close()
    expect(getRealtimeHealth()).toBe('live')
  })

  it('notifies subscribers on change only', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeRealtimeHealth(listener)
    const a = channel('a')
    a.status('SUBSCRIBED')
    expect(listener).not.toHaveBeenCalled()
    a.status('CHANNEL_ERROR')
    expect(listener).toHaveBeenCalledTimes(1)
    a.status('CHANNEL_ERROR')
    expect(listener).toHaveBeenCalledTimes(1)
    a.close()
    expect(listener).toHaveBeenCalledTimes(2)
    unsubscribe()
  })

  it('fires recovery once when going from reconnecting back to live', () => {
    const recovered = vi.fn()
    const stop = onRealtimeRecovered(recovered)
    const a = channel('a')
    a.status('SUBSCRIBED')
    expect(recovered).not.toHaveBeenCalled()
    a.status('TIMED_OUT')
    expect(recovered).not.toHaveBeenCalled()
    a.status('SUBSCRIBED')
    expect(recovered).toHaveBeenCalledTimes(1)
    a.status('SUBSCRIBED')
    expect(recovered).toHaveBeenCalledTimes(1)
    a.close()
    stop()
  })
})
