import type { ComponentProps } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LandingPage } from '@/components/landing/LandingPage'
import { setCookieChoice } from '@/lib/cookieChoice'

const { auth } = vi.hoisted(() => ({
  auth: { ready: true, user: null as object | null },
}))

vi.mock('@/components/landing/useLandingAuth', () => ({
  useLandingAuth: () => ({
    ...auth,
    leaving: false,
    dialog: null,
    invite: null,
    open: () => {},
    close: () => {},
  }),
}))
vi.mock('@/components/auth/GoogleOneTap', () => ({
  GoogleOneTap: () => 'google pop-up',
}))
vi.mock('next/link', () => ({
  default: (props: ComponentProps<'a'>) => <a {...props} />,
}))
vi.mock('next/image', () => ({ default: () => null }))
vi.mock('@/components/landing/displayFont', () => ({
  displayFont: { variable: '' },
}))
vi.mock('@/components/auth/AuthModal', () => ({ AuthModal: () => null }))
vi.mock('@/components/install/InstallButton', () => ({
  InstallButton: () => null,
}))
vi.mock('@/components/layout/Footer', () => ({ Footer: () => null }))
vi.mock('@/components/landing/Hero', () => ({ Hero: () => null }))
vi.mock('@/components/landing/DayStory', () => ({ DayStory: () => null }))
vi.mock('@/components/landing/ChatSection', () => ({ ChatSection: () => null }))
vi.mock('@/components/landing/TimeSection', () => ({ TimeSection: () => null }))
vi.mock('@/components/landing/InstallSection', () => ({
  InstallSection: () => null,
}))

const values = new Map<string, string>()

beforeEach(() => {
  auth.user = null
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('document', { cookie: '' })
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('Google’s pop-up on the landing page', () => {
  it('waits for "Accept", and goes when that is taken back', () => {
    let view!: ReactTestRenderer
    act(() => {
      view = create(<LandingPage />)
    })
    const asked = () => JSON.stringify(view.toJSON()).includes('google pop-up')
    expect(asked()).toBe(false)
    act(() => setCookieChoice('necessary'))
    expect(asked()).toBe(false)
    act(() => setCookieChoice('accepted'))
    expect(asked()).toBe(true)
    act(() => setCookieChoice('necessary'))
    expect(asked()).toBe(false)
  })
})
