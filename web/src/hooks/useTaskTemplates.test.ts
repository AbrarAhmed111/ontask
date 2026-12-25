import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, settle } from '@/test/renderHook'
import { fakeSupabase, stubBrowser } from '@/test/fakeSupabase'
import { useTaskTemplates } from '@/hooks/useTaskTemplates'
import { clearAllCache } from '@/lib/cache/cacheStore'

vi.mock('@/lib/supabase/client', async () => {
  const { fakeSupabase: fake } = await import('@/test/fakeSupabase')
  return { createClient: () => fake.client }
})

const row = (id: string, name: string) => ({
  id,
  workspace_id: 'ws',
  created_by: 'me',
  kind: 'task',
  name,
  content: {},
})
async function open() {
  const hook = renderHook(() => useTaskTemplates('ws', 'me'), undefined)
  await settle()
  return hook
}
const names = (hook: Awaited<ReturnType<typeof open>>) =>
  hook.result.current.templates.map(template => template.name)

beforeEach(async () => {
  stubBrowser()
  fakeSupabase.reset()
  await clearAllCache()
})
afterEach(() => vi.unstubAllGlobals())

describe('useTaskTemplates', () => {
  it("lists the workspace's templates by name", async () => {
    fakeSupabase.setRows('task_templates', [
      row('1', 'release'),
      row('2', 'Bug report'),
      { ...row('3', 'Elsewhere'), workspace_id: 'other' },
    ])
    expect(names(await open())).toEqual(['Bug report', 'release'])
  })

  it('saves a task or a Goal, and shows it at once', async () => {
    const hook = await open()
    fakeSupabase.onRpc('save_as_template', args => ({
      error: null,
      data: row('new', String(args.p_name)),
    }))
    await act(async () => {
      expect(
        await hook.result.current.saveTemplate(' Release ', { goalId: 'g' }),
      ).toBeNull()
    })
    expect(fakeSupabase.rpcCalls).toEqual([
      {
        name: 'save_as_template',
        args: { p_name: 'Release', p_task_id: null, p_goal_id: 'g' },
      },
    ])
    expect(names(hook)).toEqual(['Release'])
  })

  it('says why a Goal is too big', async () => {
    const hook = await open()
    fakeSupabase.onRpc('save_as_template', () => ({
      error: { message: 'a template can hold at most 200 tasks' },
    }))
    expect(await hook.result.current.saveTemplate('Big', { goalId: 'g' })).toBe(
      'A template can hold at most 200 tasks.',
    )
  })

  it('answers with the new Goal, or null when it was not made', async () => {
    const hook = await open()
    fakeSupabase.onRpc('create_goal_from_template', () => ({
      error: null,
      data: 'goal-1',
    }))
    expect(await hook.result.current.createGoalFrom('t', 'Launch')).toBe(
      'goal-1',
    )
    fakeSupabase.onRpc('create_goal_from_template', () => ({
      error: { message: 'not allowed' },
    }))
    expect(await hook.result.current.createGoalFrom('t', 'Launch')).toBeNull()
  })

  it('is not available while the table cannot be read', async () => {
    fakeSupabase.failReads('task_templates', true)
    expect((await open()).result.current.available).toBe(false)
  })
})
