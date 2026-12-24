import { describe, expect, it } from 'vitest'
import { readAuthLinkError } from './authLinkError'

describe('readAuthLinkError', () => {
  it('returns null when the URL carries no auth error', () => {
    expect(readAuthLinkError('?invite=abc', '')).toBeNull()
    expect(readAuthLinkError('', '#access_token=x&type=recovery')).toBeNull()
  })

  it('reads an expired reset link from the query string (PKCE)', () => {
    const message = readAuthLinkError(
      '?error=access_denied&error_code=otp_expired',
      '',
    )
    expect(message).toContain('expired')
  })

  it('reads an expired reset link from the hash (implicit flow)', () => {
    const message = readAuthLinkError(
      '',
      '#error=access_denied&error_code=otp_expired&error_description=x',
    )
    expect(message).toContain('expired')
  })

  it('falls back to a generic message for other auth errors', () => {
    expect(readAuthLinkError('?error=server_error', '')).toMatch(
      /could not be used/,
    )
  })
})
