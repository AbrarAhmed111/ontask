import { describe, expect, it } from 'vitest'
import { createChunks, stringToBase64URL } from '@supabase/ssr'
import { readStoredUser } from '@/lib/auth/storedUser'

const session = (more = {}) => ({
  access_token: 'x'.repeat(4000),
  expires_at: 1,
  user: { id: 'user-a', email: 'a@b.test', user_metadata: { name: 'Zoë' } },
  ...more,
})
const cookies = (value: string) =>
  createChunks('sb-db-auth-token', value)
    .map(chunk => `${chunk.name}=${chunk.value}`)
    .concat('sb-db-auth-token-code-verifier=v', 'other=1')
    .reverse()
    .join('; ')

describe('who the session on this device belongs to', () => {
  it('is read from the cookie as Supabase writes it, also a run-out one', async () => {
    const stored = cookies(
      'base64-' + stringToBase64URL(JSON.stringify(session())),
    )
    expect(stored).toContain('sb-db-auth-token.1=')
    expect(await readStoredUser(stored)).toEqual({
      id: 'user-a',
      email: 'a@b.test',
      fullName: 'Zoë',
      avatarUrl: null,
    })
  })

  it('is nobody without one, or with one that makes no sense', async () => {
    expect(await readStoredUser('')).toBeNull()
    expect(await readStoredUser('sb-db-auth-token-code-verifier=v')).toBeNull()
    expect(await readStoredUser('sb-db-auth-token=base64-!!')).toBeNull()
    expect(await readStoredUser('sb-db-auth-token=%7B%7D')).toBeNull()
  })
})
