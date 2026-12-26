import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  askToInstall,
  canInstall,
  isInstalling,
  watchInstallPrompt,
} from '@/lib/alerts/install'
import { showSuccessToast } from '@/lib/toast'

vi.mock('@/lib/toast', () => ({ showSuccessToast: vi.fn() }))

let browser: EventTarget
let stop: () => void
const offer = (outcome: string, prompt = async () => {}) =>
  browser.dispatchEvent(
    Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt,
      userChoice: Promise.resolve({ outcome }),
    }),
  )

beforeEach(() => {
  vi.useFakeTimers()
  browser = new EventTarget()
  vi.stubGlobal('window', browser)
  stop = watchInstallPrompt()
})
afterEach(() => {
  browser.dispatchEvent(new Event('appinstalled'))
  stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('installing', () => {
  it('is said from the click until the device is done', async () => {
    offer('accepted')
    expect(canInstall()).toBe(true)
    const asked = askToInstall()
    expect(isInstalling()).toBe(true)
    expect(await asked).toBe(true)
    expect(isInstalling()).toBe(true)
    browser.dispatchEvent(new Event('appinstalled'))
    expect(isInstalling()).toBe(false)
    expect(showSuccessToast).toHaveBeenCalledOnce()
  })

  it('ends at a no, a refusal, or a browser that never says', async () => {
    offer('dismissed')
    expect(await askToInstall()).toBe(false)
    expect(isInstalling()).toBe(false)

    offer('accepted', async () => {
      throw new Error('no')
    })
    expect(await askToInstall()).toBe(false)
    expect(isInstalling()).toBe(false)

    offer('accepted')
    await askToInstall()
    vi.advanceTimersByTime(30_000)
    expect(isInstalling()).toBe(false)
  })
})
