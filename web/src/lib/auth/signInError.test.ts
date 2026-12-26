import { describe, expect, it } from 'vitest'
import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js'
import { signInErrorText } from '@/lib/auth/signInError'

describe('signInErrorText', () => {
  it('says what to do about a wrong password', () => {
    expect(
      signInErrorText(
        new AuthApiError(
          'Invalid login credentials',
          400,
          'invalid_credentials',
        ),
      ),
    ).toBe('That email and password don’t match. Try again.')
  })

  it('blames the connection when nothing was reached', () => {
    expect(
      signInErrorText(new AuthRetryableFetchError('Failed to fetch', 0)),
    ).toMatch(/connection/)
  })

  it('keeps the words of an error it does not know', () => {
    expect(
      signInErrorText(new AuthApiError('Signups not allowed', 422, 'other')),
    ).toBe('Signups not allowed')
  })
})
