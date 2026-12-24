import { act, create, ReactTestRenderer } from 'react-test-renderer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js'

const verifyOtp = vi.fn()
const updateUser = vi.fn()
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { verifyOtp, updateUser } }),
}))
vi.mock('@/lib/auth/postLogin', () => ({
  resolvePostLoginDestination: async () => '/workspaces',
}))

vi.mock('next/link', () => ({ default: 'a' }))

import { ResetPassword } from '@/components/auth/ResetPassword'

const replace = vi.fn()
const fetchMock = vi.fn()

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('window', { location: { replace } })
  vi.stubGlobal('fetch', fetchMock)
  replace.mockReset()
  fetchMock
    .mockReset()
    .mockImplementation(async () => Response.json({ success: true }))
  verifyOtp.mockReset().mockResolvedValue({ data: {}, error: null })
  updateUser.mockReset().mockResolvedValue({ data: {}, error: null })
})
afterEach(() => vi.unstubAllGlobals())

function open(tokenHash: string | null) {
  let view!: ReactTestRenderer
  act(() => {
    view = create(<ResetPassword tokenHash={tokenHash} />)
  })
  return {
    text: () => JSON.stringify(view.toJSON()),
    fields: () => view.root.findAllByType('input'),
    type: (index: number, value: string) =>
      act(() => {
        view.root
          .findAllByType('input')
          [index].props.onChange({ target: { value } })
      }),
    submit: () =>
      act(async () => {
        await view.root
          .findByType('form')
          .props.onSubmit({ preventDefault: () => {} })
      }),
  }
}

const expired = new AuthApiError(
  'Email link is invalid or has expired',
  403,
  'otp_expired',
)

describe('ResetPassword', () => {
  it('uses the link only when the new password is submitted, then opens OnTask', async () => {
    const page = open('hash-1')
    // Mail scanners open links: opening must not use it up.
    expect(verifyOtp).not.toHaveBeenCalled()

    page.type(0, 'new-password')
    page.type(1, 'new-password')
    await page.submit()

    expect(verifyOtp).toHaveBeenCalledWith({
      type: 'recovery',
      token_hash: 'hash-1',
    })
    expect(updateUser).toHaveBeenCalledWith({ password: 'new-password' })
    expect(replace).toHaveBeenCalledWith('/workspaces')
    expect(page.text()).toContain('Password updated')
  })

  it.each([
    ['different', 'new-password', 'other-password', /do not match/],
    ['too short', 'short', 'short', /at least 8 characters/],
  ])(
    'keeps the link when the passwords are %s',
    async (_case, a, b, message) => {
      const page = open('hash-1')
      page.type(0, a)
      page.type(1, b)
      await page.submit()

      expect(page.text()).toMatch(message)
      expect(verifyOtp).not.toHaveBeenCalled()
    },
  )

  it('offers a new link when this one has expired or was used', async () => {
    verifyOtp.mockResolvedValue({ data: {}, error: expired })
    const page = open('hash-1')
    page.type(0, 'new-password')
    page.type(1, 'new-password')
    await page.submit()

    expect(updateUser).not.toHaveBeenCalled()
    expect(page.text()).toContain('expired or was already used')

    page.type(0, 'alice@example.com')
    await page.submit()
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/password-reset',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ email: 'alice@example.com' }),
      }),
    )
    expect(page.text()).toContain('Check your inbox')
    expect(page.text()).not.toContain('expired')
  })

  it('does not call the link expired when OnTask cannot be reached', async () => {
    verifyOtp.mockResolvedValue({
      data: {},
      error: new AuthRetryableFetchError('Failed to fetch', 0),
    })
    const page = open('hash-1')
    page.type(0, 'new-password')
    page.type(1, 'new-password')
    await page.submit()

    expect(page.text()).not.toContain('expired')
    expect(page.text()).toMatch(/connection/)
    expect(page.fields()).toHaveLength(2)
  })

  it('does not use the link twice when the password itself is refused', async () => {
    updateUser.mockResolvedValueOnce({
      data: {},
      error: new AuthApiError('Password is too weak', 422, 'weak_password'),
    })
    const page = open('hash-1')
    page.type(0, 'new-password')
    page.type(1, 'new-password')
    await page.submit()
    expect(page.text()).toContain('Password is too weak')
    expect(replace).not.toHaveBeenCalled()

    page.type(0, 'better-password')
    page.type(1, 'better-password')
    await page.submit()

    expect(verifyOtp).toHaveBeenCalledTimes(1)
    expect(replace).toHaveBeenCalledWith('/workspaces')
  })

  it('asks for the email when the address carries no token', () => {
    const page = open(null)
    expect(page.fields()).toHaveLength(1)
    expect(page.text()).toContain('Send reset link')
  })

  it('shows why a new link could not be requested', async () => {
    fetchMock.mockImplementation(async () =>
      Response.json({ error: 'OnTask can’t send emails.' }, { status: 503 }),
    )
    const page = open(null)
    page.type(0, 'alice@example.com')
    await page.submit()

    expect(page.text()).toContain('OnTask can’t send emails.')
    expect(page.text()).not.toContain('Check your inbox')
  })
})
