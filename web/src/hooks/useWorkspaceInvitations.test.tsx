import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, renderHook, settle } from '@/test/renderHook'
import { fakeSupabase, stubBrowser } from '@/test/fakeSupabase'
import { useWorkspaceInvitations } from '@/hooks/useWorkspaceInvitations'

vi.mock('@/lib/supabase/client', async () => {
  const { fakeSupabase: fake } = await import('@/test/fakeSupabase')
  return { createClient: () => fake.client }
})
vi.mock('@/lib/realtime/coalesce', () => ({
  REALTIME_COALESCE_MS: 0,
  coalesce: (run: () => void) => ({ run, cancel: () => {} }),
}))

const row = (overrides: Record<string, unknown> = {}) => ({
  id: 'i1',
  workspace_id: 'ws-1',
  invited_by: 'me',
  invited_email: 'new@x.co',
  invited_user_id: null,
  message: null,
  status: 'pending',
  rejection_reason: null,
  created_at: '',
  responded_at: null,
  expires_at: '',
  ...overrides,
})

beforeEach(() => {
  stubBrowser()
  vi.stubGlobal('fetch', async () => ({ ok: true }))
  fakeSupabase.reset()
})
afterEach(() => vi.unstubAllGlobals())

const mount = async () => {
  const hook = renderHook(
    () =>
      useWorkspaceInvitations('ws-1', {
        id: 'me',
        email: 'me@x.co',
        fullName: null,
        avatarUrl: null,
      }),
    {},
  )
  await settle()
  return hook.result
}
const during = async <T,>(work: () => Promise<T>): Promise<T> => {
  let answer!: T
  await act(async () => {
    answer = await work()
  })
  return answer
}

it('says what somebody was invited as, Member when the database has no roles', async () => {
  fakeSupabase.setRows('workspace_invitations', [
    row(),
    row({ id: 'i2', role: 'admin' }),
  ])
  const hook = await mount()
  expect(hook.current.invitations.map(i => i.role)).toEqual(['member', 'admin'])
})

it('sends a role only for an Admin, so that Members can be invited before the migration', async () => {
  const hook = await mount()
  await during(() => hook.current.inviteByEmail('a@x.co', ''))
  expect(fakeSupabase.writes.at(-1)?.value).not.toHaveProperty('role')
  await during(() => hook.current.inviteByEmail('b@x.co', '', 'admin'))
  expect(fakeSupabase.writes.at(-1)?.value).toMatchObject({ role: 'admin' })
})

it('says so when the right to invite is gone', async () => {
  const hook = await mount()
  fakeSupabase.failWrites('workspace_invitations', {
    code: '42501',
    message:
      'new row violates row-level security policy for table "workspace_invitations"',
  })
  expect(
    await during(() => hook.current.inviteByEmail('a@x.co', '')),
  ).toMatchObject({ error: 'You no longer have permission to do this.' })
})

it('does not cancel an invitation that was answered meanwhile', async () => {
  fakeSupabase.setRows('workspace_invitations', [row()])
  const hook = await mount()
  fakeSupabase.setRows('workspace_invitations', [row({ status: 'accepted' })])
  expect(await during(() => hook.current.cancelInvitation('i1'))).toMatchObject(
    { success: false },
  )
  expect(hook.current.invitations[0].status).toBe('pending')
})

it('drops one that was turned down, which a Member hears of only from the activity', async () => {
  fakeSupabase.setRows('workspace_invitations', [row()])
  const hook = await mount()
  expect(hook.current.invitations).toHaveLength(1)
  fakeSupabase.setRows('workspace_invitations', [])
  act(() =>
    fakeSupabase.emit('task_events', { new: { event_type: 'note_added' } }),
  )
  await settle()
  expect(hook.current.invitations).toHaveLength(1)
  act(() =>
    fakeSupabase.emit('task_events', {
      new: { event_type: 'invitation_rejected' },
    }),
  )
  await settle()
  expect(hook.current.invitations).toHaveLength(0)
})

it('keeps clients of a project apart from those who join the workspace', async () => {
  fakeSupabase.setRows('workspace_invitations', [
    row(),
    row({
      id: 'i2',
      role: 'client',
      project_id: 'p1',
      client_access: ['tasks'],
    }),
  ])
  const hook = await mount()
  expect(hook.current.invitations.map(i => i.id)).toEqual(['i1'])
  expect(hook.current.clientInvitations).toMatchObject([
    { id: 'i2', projectId: 'p1', clientAccess: ['tasks'] },
  ])
  await during(() =>
    hook.current.inviteByEmail('c@x.co', '', 'member', {
      projectId: 'p1',
      access: ['comment'],
    }),
  )
  expect(fakeSupabase.writes.at(-1)?.value).toMatchObject({
    role: 'client',
    project_id: 'p1',
    client_access: ['comment'],
  })
})
