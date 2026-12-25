import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, renderHook, settle } from '@/test/renderHook'
import { fakeSupabase, stubBrowser } from '@/test/fakeSupabase'
import { useProjectPosts } from '@/hooks/useProjectDetail'
import { useProjects } from '@/hooks/useProjects'

vi.mock('@/lib/supabase/client', async () => {
  const { fakeSupabase: fake } = await import('@/test/fakeSupabase')
  return { createClient: () => fake.client }
})
vi.mock('@/lib/realtime/coalesce', () => ({
  REALTIME_COALESCE_MS: 0,
  coalesce: (run: () => void) => ({ run, cancel: () => {} }),
}))

const user = { id: 'me', email: 'me@x.co', fullName: null, avatarUrl: null }
const project = (values: Record<string, unknown> = {}) => ({
  id: 'p1',
  workspace_id: 'ws-1',
  name: 'Website',
  description: null,
  client_name: null,
  status: 'active',
  health: null,
  start_on: null,
  due_on: null,
  is_private: false,
  created_by: 'me',
  created_at: '2026-12-01T00:00:00Z',
  completed_at: null,
  ...values,
})
const post = (n: number, values: Record<string, unknown> = {}) => ({
  id: `post-${n}`,
  project_id: 'p1',
  workspace_id: 'ws-1',
  author_id: 'me',
  author_name: 'Me',
  by_client: false,
  kind: 'comment',
  body: `Post ${n}`,
  health: null,
  internal: false,
  created_at: `2026-12-01T00:${String(n).padStart(2, '0')}:00Z`,
  ...values,
})

beforeEach(() => {
  stubBrowser()
  fakeSupabase.reset()
  fakeSupabase.onRpc('list_project_goal_progress', () => ({
    data: [],
    error: null,
  }))
})
afterEach(() => vi.unstubAllGlobals())

const during = async <T,>(work: () => Promise<T>): Promise<T> => {
  let answer!: T
  await act(async () => {
    answer = await work()
  })
  await settle()
  return answer
}
const mount = async () => {
  const hook = renderHook(() => useProjects('ws-1', user), {})
  await settle()
  return hook.result
}

it('gives a new project an id of its own and does not ask for the row back', async () => {
  const hook = await mount()
  const made = await during(() =>
    hook.current.create({
      name: 'Website',
      description: null,
      clientName: 'Harbor',
      status: 'planned',
      startOn: null,
      dueOn: '2027-01-01',
      isPrivate: true,
    }),
  )
  const written = fakeSupabase.writes.at(-1)?.value as Record<string, unknown>
  expect(written).toMatchObject({
    workspace_id: 'ws-1',
    created_by: 'me',
    client_name: 'Harbor',
    due_on: '2027-01-01',
    is_private: true,
  })
  expect(made).toEqual({ success: true, id: written.id })
})

it('sends only what changed, and takes back a change the database refused', async () => {
  fakeSupabase.setRows('projects', [project()])
  const hook = await mount()
  expect(
    await during(() => hook.current.update('p1', { status: 'completed' })),
  ).toEqual({ success: true })
  expect(fakeSupabase.writes.at(-1)?.value).toEqual({ status: 'completed' })

  // Refused by a policy: nothing changed, and no error either.
  fakeSupabase.setRows('projects', [])
  const refused = await during(() =>
    hook.current.update('p1', { name: 'Mine now' }),
  )
  expect(refused.success).toBe(false)
  expect(hook.current.projects.map(item => item.name)).toEqual(['Website'])
})

it('shows a page of posts and says whether there are older ones', async () => {
  fakeSupabase.setRows(
    'project_posts',
    Array.from({ length: 31 }, (_, n) => post(n)),
  )
  const hook = renderHook(() => useProjectPosts('p1', user), {})
  await settle()
  expect(hook.result.current.posts).toHaveLength(30)
  expect(hook.result.current.hasOlder).toBe(true)
  await during(async () => hook.result.current.showOlder())
  expect(hook.result.current.posts).toHaveLength(31)
  expect(hook.result.current.hasOlder).toBe(false)
})

it('posts a health only with an update', async () => {
  const hook = renderHook(() => useProjectPosts('p1', user), {})
  await settle()
  await during(() =>
    hook.result.current.post({
      kind: 'comment',
      body: ' Hello ',
      health: 'at_risk',
      internal: true,
    }),
  )
  expect(fakeSupabase.writes.at(-1)?.value).toMatchObject({
    kind: 'comment',
    body: 'Hello',
    health: null,
    internal: true,
    author_id: 'me',
  })
  await during(() =>
    hook.result.current.post({
      kind: 'update',
      body: 'Late',
      health: 'off_track',
    }),
  )
  expect(fakeSupabase.writes.at(-1)?.value).toMatchObject({
    health: 'off_track',
    internal: false,
  })
})
