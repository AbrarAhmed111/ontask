import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, renderHook, settle } from '@/test/renderHook'
import { fakeSupabase, stubBrowser } from '@/test/fakeSupabase'
import { useGoogleMeetings } from '@/hooks/useGoogle'
import { useWorkspaceEvents } from '@/hooks/useWorkspaceEvents'
import { useWorkspaceResources } from '@/hooks/useWorkspaceResources'
import { emptyEventForm, eventToForm } from '@/lib/events'

vi.mock('@/lib/supabase/client', async () => {
  const { fakeSupabase: fake } = await import('@/test/fakeSupabase')
  return { createClient: () => fake.client }
})

const user = { id: 'me', email: 'me@x.co', fullName: null, avatarUrl: null }
const row = (values: Record<string, unknown>) => ({
  id: 'e1',
  workspace_id: 'ws-1',
  workspace_name: 'Acme',
  workspace_slug: 'acme',
  workspace_type: 'shared',
  scope: 'workspace',
  created_by: 'other',
  title: 'Demo',
  description: null,
  starts_on: '2026-12-30',
  start_time: '09:00:00',
  timezone: 'UTC',
  duration_minutes: 30,
  recurrence: 'none',
  reminder_offsets: [],
  audience: 'selected',
  audience_user_ids: ['zed'],
  daily_update_prompt: false,
  status: 'scheduled',
  cancelled_at: null,
  upcoming_occurrences: [],
  last_occurrence_at: null,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
  ...values,
})
const during = async <T,>(work: () => Promise<T>): Promise<T> => {
  let answer!: T
  await act(async () => {
    answer = await work()
  })
  await settle()
  return answer
}
const linkCalls = () =>
  fakeSupabase.rpcCalls.filter(
    call => call.name === 'set_workspace_event_meeting',
  )

beforeEach(() => {
  stubBrowser()
  fakeSupabase.reset()
  fakeSupabase.onRpc('create_workspace_event', () => ({
    data: 'new',
    error: null,
  }))
  fakeSupabase.onRpc('update_workspace_event', () => ({
    data: null,
    error: null,
  }))
  fakeSupabase.onRpc('set_workspace_event_meeting', () => ({
    data: null,
    error: null,
  }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const mountEvents = async (values: Record<string, unknown> = {}) => {
  fakeSupabase.onRpc('list_workspace_events', () => ({
    data: [row(values)],
    error: null,
  }))
  const hook = renderHook(
    () => useWorkspaceEvents('ws-1', user, { isPersonal: false }),
    {},
  )
  await settle()
  return hook.result
}

it('puts the call link on an event once the event is there', async () => {
  const hook = await mountEvents()
  const form = {
    ...emptyEventForm({ scope: 'workspace' as const, timezone: 'UTC' }),
    title: 'Demo',
  }
  await during(() => hook.current.createEvent(form))
  expect(linkCalls()).toHaveLength(0)

  await during(() =>
    hook.current.createEvent({ ...form, meetingUrl: ' https://x.co/a ' }),
  )
  expect(linkCalls()).toMatchObject([
    { args: { p_event_id: 'new', p_url: 'https://x.co/a' } },
  ])
})

it('keeps the event when only its link could not be saved', async () => {
  fakeSupabase.onRpc('set_workspace_event_meeting', () => ({
    data: null,
    error: { message: 'no' },
  }))
  const hook = await mountEvents()
  const result = await during(() =>
    hook.current.createEvent({
      ...emptyEventForm({ scope: 'workspace' as const, timezone: 'UTC' }),
      title: 'Demo',
      meetingUrl: 'https://x.co/a',
    }),
  )
  expect(result).toMatchObject({
    ok: true,
    id: 'new',
    warning: "The video call link couldn't be saved.",
  })
})

it('does not take away a link that whoever edits cannot see', async () => {
  const hook = await mountEvents({ meeting_url: null, has_meeting: true })
  const [event] = hook.current.events
  expect(event).toMatchObject({ meetingUrl: null, hasMeeting: true })
  await during(() =>
    hook.current.updateEvent('e1', { ...eventToForm(event), title: 'New' }),
  )
  expect(linkCalls()).toHaveLength(0)
})

it('changes and removes a link', async () => {
  const hook = await mountEvents({
    meeting_url: 'https://x.co/a',
    has_meeting: true,
  })
  const form = eventToForm(hook.current.events[0])
  await during(() => hook.current.updateEvent('e1', form))
  expect(linkCalls()).toHaveLength(0)
  await during(() =>
    hook.current.updateEvent('e1', { ...form, meetingUrl: '' }),
  )
  expect(linkCalls()).toMatchObject([{ args: { p_url: null } }])
})

it('lists files from Google Drive by their link, and uploads nothing', async () => {
  const hook = renderHook(() => useWorkspaceResources('ws-1', user), {})
  await settle()
  await during(() =>
    hook.result.current.addFromDrive(
      [
        {
          name: 'Plan',
          mimeType: 'application/vnd.google-apps.document',
          size: 0,
          url: 'https://docs.google.com/document/d/1/edit',
        },
      ],
      'p1',
    ),
  )
  expect(JSON.stringify(fakeSupabase.writes)).toContain(
    'https://docs.google.com/document/d/1/edit',
  )
  expect(JSON.stringify(fakeSupabase.writes)).not.toContain('storage_path')
})

it('reads Google meetings again every few minutes, and stops without a connection', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const answers = [
    { ok: true, json: async () => ({ meetings: [{ id: 'm' }] }) },
    { ok: false, json: async () => ({ error: 'x' }) },
    { ok: false, json: async () => ({ error: 'x', reason: 'expired' }) },
  ]
  const ask = vi.fn(async () => answers.shift())
  vi.stubGlobal('fetch', ask)
  // The hook uses the window's own timers.
  Object.assign(window, { setTimeout, clearTimeout })
  const hook = renderHook(() => useGoogleMeetings('a', 'b'), {})
  await settle()
  expect(hook.result.current.meetings).toHaveLength(1)

  // A failure on the way changes nothing.
  await act(async () => void vi.advanceTimersByTime(5 * 60_000))
  await settle()
  expect(ask).toHaveBeenCalledTimes(2)
  expect(hook.result.current).toMatchObject({
    meetings: [{ id: 'm' }],
    expired: false,
  })

  await act(async () => void vi.advanceTimersByTime(5 * 60_000))
  await settle()
  expect(hook.result.current).toEqual({ meetings: [], expired: true })
  await act(async () => void vi.advanceTimersByTime(60 * 60_000))
  expect(ask).toHaveBeenCalledTimes(3)
})
