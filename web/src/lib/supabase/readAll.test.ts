import { describe, expect, it, vi } from 'vitest'
import { PAGE_SIZE, readAll } from '@/lib/supabase/readAll'

const rows = (count: number) => Array.from({ length: count }, (_, i) => i)

describe('readAll', () => {
  it('asks again only after a full page', async () => {
    const all = rows(PAGE_SIZE + 2)
    const page = vi.fn(async (from: number, to: number) => ({
      data: all.slice(from, to + 1),
      error: null,
    }))
    expect((await readAll<number>(page)).data).toEqual(all)
    expect(page.mock.calls).toEqual([
      [0, PAGE_SIZE - 1],
      [PAGE_SIZE, 2 * PAGE_SIZE - 1],
    ])
  })
  it('reports an error on any page instead of a partial list', async () => {
    const result = await readAll(async from =>
      from === 0
        ? { data: rows(PAGE_SIZE), error: null }
        : { data: null, error: { message: 'offline' } },
    )
    expect(result).toEqual({ data: [], error: { message: 'offline' } })
  })
})
