import type { ReactElement } from 'react'
import { act, create, ReactTestRenderer } from 'react-test-renderer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useWorkspaceBrief } from '@/hooks/useWorkspaceBrief'
import { clearAllCache } from '@/lib/cache/cacheStore'

const stored = vi.hoisted(() => ({ row: null as unknown }))
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: () => ({
      select: () => ({
        match: () => ({ maybeSingle: async () => ({ data: stored.row }) }),
      }),
    }),
  }),
}))

const row = (headline: string) => ({
  brief: { headline, summary: [], next: [] },
  facts: { workspace: 'Acme', people: [], finished_tasks: [] },
  source: 'ai',
  generated_at: '2026-12-26T10:00:00Z',
})
const fetched = vi.fn()
const answers = (...bodies: { status?: number; body: unknown }[]) => {
  for (const { status = 200, body } of bodies)
    fetched.mockResolvedValueOnce({
      ok: status < 400,
      json: async () => body,
    })
}

let page: ReactTestRenderer
let shown: ReturnType<typeof useWorkspaceBrief>
function Page({ end, enabled = true }: { end: string; enabled?: boolean }) {
  shown = useWorkspaceBrief('ws', '2026-12-21', end, enabled)
  return null
}
const wait = (ms = 0) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
const open = async (element: ReactElement) => {
  act(() => {
    page = create(element)
  })
  await wait()
}

beforeEach(async () => {
  await clearAllCache()
  vi.useFakeTimers()
  stored.row = null
  fetched.mockReset()
  vi.stubGlobal('fetch', fetched)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})
afterEach(() => {
  act(() => page.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('useWorkspaceBrief', () => {
  it('shows the stored one while the server looks for a newer one', async () => {
    stored.row = row('Old')
    let finish = (_: unknown) => {}
    fetched.mockReturnValueOnce(new Promise(resolve => (finish = resolve)))
    await open(<Page end="2026-12-27" />)
    expect(shown.view?.brief.headline).toBe('Old')
    expect(shown.busy).toBe(true)
    finish({ ok: true, json: async () => row('New') })
    await wait()
    expect(shown.view?.brief.headline).toBe('New')
    expect(shown.busy).toBe(false)
  })

  it('looks again while somebody else writes it', async () => {
    answers({ body: { pending: true } }, { body: row('Theirs') })
    await open(<Page end="2026-12-27" />)
    expect(shown).toMatchObject({ view: null, busy: true, failed: false })
    await wait(3000)
    expect(shown.view?.brief.headline).toBe('Theirs')
    expect(fetched).toHaveBeenCalledTimes(2)
  })

  it('stops looking once the page shows another period', async () => {
    answers({ body: { pending: true } }, { body: row('Other') })
    await open(<Page end="2026-12-27" />)
    act(() => page.update(<Page end="2026-12-31" />))
    await wait(9000)
    expect(fetched).toHaveBeenCalledTimes(2)
    expect(shown.view?.brief.headline).toBe('Other')
  })

  it('keeps what it has when a new one fails', async () => {
    answers({ body: row('First') }, { status: 500, body: { error: 'no' } })
    await open(<Page end="2026-12-27" />)
    act(() => shown.refresh())
    await wait()
    expect(JSON.parse(fetched.mock.calls[1][1].body).refresh).toBe(true)
    expect(shown).toMatchObject({ failed: true, busy: false })
    expect(shown.view?.brief.headline).toBe('First')
  })

  it('asks for nothing while it is off', async () => {
    await open(<Page end="2026-12-27" enabled={false} />)
    expect(fetched).not.toHaveBeenCalled()
  })
})
