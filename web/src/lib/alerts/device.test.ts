import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const rpc = vi.fn()
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    rpc: async (name: string, args: unknown) => rpc(name, args),
  }),
}))

import {
  pushIsOn,
  pushSupport,
  syncPush,
  turnPushOff,
  turnPushOn,
} from './device'

type Subscription = {
  endpoint: string
  toJSON: () => unknown
  unsubscribe: () => Promise<boolean>
}
let current: Subscription | null
let next: number
const makeSubscription = async () => {
  current ??= {
    endpoint: `https://push/${next++}`,
    toJSON() {
      return { endpoint: this.endpoint, keys: { p256dh: 'k', auth: 'a' } }
    },
    unsubscribe: async () => {
      current = null
      return true
    },
  }
  return current
}
const subscribe = vi.fn(makeSubscription)

function browser({
  permission = 'granted',
  userAgent = 'Chrome',
  push = true,
}: { permission?: string; userAgent?: string; push?: boolean } = {}) {
  const values = new Map<string, string>()
  const notification = {
    permission,
    requestPermission: vi.fn(async () => notification.permission),
  }
  vi.stubGlobal('Notification', notification)
  vi.stubGlobal('window', {
    atob,
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
    matchMedia: () => ({ matches: false }),
    ...(push ? { PushManager: class {}, Notification: notification } : {}),
  })
  const worker = {
    pushManager: { subscribe, getSubscription: async () => current },
  }
  vi.stubGlobal('navigator', {
    userAgent,
    maxTouchPoints: 0,
    serviceWorker: {
      getRegistration: async () => worker,
      ready: Promise.resolve(worker),
    },
  })
  return { notification }
}

beforeEach(() => {
  current = null
  next = 1
  subscribe.mockReset().mockImplementation(makeSubscription)
  rpc.mockReset().mockReturnValue({ error: null })
  vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'AQAB')
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('pushSupport', () => {
  it('says what this device can do', () => {
    browser()
    expect(pushSupport()).toBe('ready')
    browser({ push: false })
    expect(pushSupport()).toBe('unsupported')
    browser({ push: false, userAgent: 'iPhone Safari' })
    expect(pushSupport()).toBe('install-first')
    vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', '')
    expect(pushSupport()).toBe('off-site')
  })
})

describe('turning push on and off', () => {
  it('saves this device for this person', async () => {
    browser()
    expect(await turnPushOn('sam')).toBe('on')
    expect(rpc).toHaveBeenCalledWith('save_push_subscription', {
      p_endpoint: 'https://push/1',
      p_p256dh: 'k',
      p_auth: 'a',
    })
    expect(pushIsOn('sam')).toBe(true)
    expect(pushIsOn('zed')).toBe(false)
  })

  it('is not on when the browser or the server says no', async () => {
    browser({ permission: 'denied' })
    expect(await turnPushOn('sam')).toBe('blocked')
    browser()
    rpc.mockReturnValue({ error: { message: 'no' } })
    expect(await turnPushOn('sam')).toBe('failed')
    expect(pushIsOn('sam')).toBe(false)
  })

  it('starts again when the site has other keys than before', async () => {
    browser()
    await subscribe()
    subscribe.mockRejectedValueOnce(new Error('InvalidStateError'))
    expect(await turnPushOn('sam')).toBe('on')
    expect(current?.endpoint).toBe('https://push/2')
  })

  it('off takes it back on both sides', async () => {
    browser()
    await turnPushOn('sam')
    await turnPushOff()
    expect(rpc).toHaveBeenLastCalledWith('remove_push_subscription', {
      p_endpoint: 'https://push/1',
    })
    expect(current).toBeNull()
    expect(pushIsOn('sam')).toBe(false)
  })
})

describe('syncPush', () => {
  it('does nothing for a device that never turned it on', async () => {
    browser()
    await syncPush('sam')
    expect(rpc).not.toHaveBeenCalled()
    expect(subscribe).not.toHaveBeenCalled()
  })

  it('saves the device again, with the new address when it changed', async () => {
    browser()
    await turnPushOn('sam')
    rpc.mockClear()
    // Also when it is the same: the server may have forgotten this device.
    await syncPush('sam')
    expect(rpc).toHaveBeenCalledWith(
      'save_push_subscription',
      expect.objectContaining({ p_endpoint: 'https://push/1' }),
    )

    current = null
    await syncPush('sam')
    expect(rpc).toHaveBeenCalledWith(
      'save_push_subscription',
      expect.objectContaining({ p_endpoint: 'https://push/2' }),
    )
  })

  it('is off when it cannot be renewed, but not for want of a connection', async () => {
    browser()
    await turnPushOn('sam')
    current = null
    subscribe.mockRejectedValue(new Error('AbortError'))
    vi.stubGlobal('navigator', { ...navigator, onLine: false })
    await syncPush('sam')
    expect(pushIsOn('sam')).toBe(true)
    vi.stubGlobal('navigator', { ...navigator, onLine: true })
    await syncPush('sam')
    expect(pushIsOn('sam')).toBe(false)
  })

  it('ends it when somebody else signed in, or it was blocked since', async () => {
    browser()
    await turnPushOn('sam')
    await syncPush('zed')
    expect(current).toBeNull()
    expect(pushIsOn('sam') || pushIsOn('zed')).toBe(false)

    const { notification } = browser()
    await turnPushOn('sam')
    notification.permission = 'denied'
    await syncPush('sam')
    expect(pushIsOn('sam')).toBe(false)
  })
})
