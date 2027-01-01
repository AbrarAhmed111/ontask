import { describe, expect, it } from 'vitest'
import { withoutPersonalData } from '@/lib/errors/appErrors'

describe('an error that is kept', () => {
  it('does not say who ran into it', () => {
    expect(
      withoutPersonalData(
        'No row for ann.lee@example.com in 0b9c2a34-1111-4222-8333-444455556666 at /reset?token_hash=abc123&x=1',
      ),
    ).toBe('No row for [email] in [id] at /reset?token_hash=…&x=…')
  })
})
