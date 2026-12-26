import { beforeEach, expect, it, vi } from 'vitest'
import { saveMyName } from '@/lib/auth/myName'
import { toAuthUser } from '@/lib/auth/authUser'

const saved = vi.fn()
const updateUser = vi.fn()
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: () => ({
      update: (row: unknown) => ({
        eq: (_: string, id: string) => ({ select: () => saved(row, id) }),
      }),
    }),
    auth: { updateUser },
  }),
}))

beforeEach(() => {
  saved.mockReset().mockResolvedValue({ data: [{ id: 'u1' }], error: null })
  updateUser.mockReset().mockResolvedValue({ error: null })
})

it('saves the name for the team and for the account', async () => {
  expect(await saveMyName('u1', '  Ada Byron ')).toEqual({ success: true })
  expect(saved).toHaveBeenCalledWith({ full_name: 'Ada Byron' }, 'u1')
  expect(updateUser).toHaveBeenCalledWith({
    data: { display_name: 'Ada Byron' },
  })
})

it('refuses an empty name and says when nothing was saved', async () => {
  expect((await saveMyName('u1', '   ')).success).toBe(false)
  expect(saved).not.toHaveBeenCalled()
  saved.mockResolvedValue({ data: [], error: null })
  expect((await saveMyName('u1', 'Ada')).success).toBe(false)
  expect(updateUser).not.toHaveBeenCalled()
})

it('keeps the chosen name over the one Google sends', () => {
  const user = {
    id: 'u1',
    user_metadata: { full_name: 'From Google', display_name: 'Ada' },
  }
  expect(toAuthUser(user as never)?.fullName).toBe('Ada')
})
