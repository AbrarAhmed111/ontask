import { beforeEach, expect, it, vi } from 'vitest'
import { fakeSupabase } from '@/test/fakeSupabase'
import { deleteRow } from '@/lib/supabase/deleteRow'
import { ACCESS_LOST } from '@/lib/access'

// Row-level security hides a refused row from the DELETE, not from the reader,
// so what the delete answers with is set apart from what is in the table.
let deleted: { data: unknown[] | null; error: unknown }
vi.mock('@/lib/supabase/client', async () => {
  const { fakeSupabase: fake } = await import('@/test/fakeSupabase')
  return {
    createClient: () => ({
      from: (table: string) => ({
        ...fake.client.from(table),
        delete: () => ({ in: () => ({ select: async () => deleted }) }),
      }),
    }),
  }
})
beforeEach(() => fakeSupabase.reset())

const remove = () => deleteRow('ideas', 'i1', "Couldn't delete it.")

it('reports a deleted row', async () => {
  deleted = { data: [{ id: 'i1' }], error: null }
  expect(await remove()).toEqual({ deleted: true, problem: null })
})

it('says the right is gone when the row is still there', async () => {
  deleted = { data: [], error: null }
  fakeSupabase.setRows('ideas', [{ id: 'i1' }])
  expect(await remove()).toEqual({ deleted: false, problem: ACCESS_LOST })
})

it('is no problem when somebody else deleted it first', async () => {
  deleted = { data: [], error: null }
  expect(await remove()).toEqual({ deleted: false, problem: null })
})

it('keeps the caller’s message for a failure', async () => {
  deleted = { data: null, error: { message: 'Failed to fetch' } }
  expect(await remove()).toEqual({
    deleted: false,
    problem: "Couldn't delete it.",
  })
})
