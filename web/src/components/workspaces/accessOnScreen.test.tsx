import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { create } from 'react-test-renderer'
import type { ReactNode } from 'react'
import { GoalCard } from '@/components/goals/GoalCard'
import { IdeaCard } from '@/components/ideas/IdeaCard'
import { TaskForm } from '@/components/tasks/TaskForm'
import { AssigneePicker } from '@/components/workspaces/AssigneePicker'
import {
  WorkspaceDetailContext,
  WorkspaceDetailContextValue,
} from '@/components/workspaces/WorkspaceDetailContext'
import { WorkspaceTaskCard } from '@/components/workspaces/WorkspaceTaskCard'
import { fakeSupabase, stubBrowser } from '@/test/fakeSupabase'
import { act, settle } from '@/test/renderHook'
import { whatIMay } from '@/lib/access'
import { EMPTY_TASK_FORM } from '@/lib/tasks/taskForm'
import type {
  Goal,
  Idea,
  WorkspaceMember,
  WorkspacePermission,
  WorkspaceTask,
} from '@/types/workspace'

vi.mock('@/lib/supabase/client', async () => {
  const { fakeSupabase: fake } = await import('@/test/fakeSupabase')
  return { createClient: () => fake.client }
})
beforeEach(() => {
  stubBrowser()
  fakeSupabase.reset()
})
afterEach(() => vi.unstubAllGlobals())

// What each kind of person is shown. The rules themselves are in
// lib/access.test.ts and, for real, in the database.
const noop = () => {}

const person = (
  userId: string,
  role: WorkspaceMember['role'] = 'member',
): WorkspaceMember => ({
  id: `m-${userId}`,
  workspaceId: 'w1',
  userId,
  role,
  joinedAt: '2026-01-01',
  fullName: userId,
  email: `${userId}@example.com`,
  avatarUrl: null,
})
const me = person('me')
const sam = person('sam')
const ana = person('ana')
const members = [me, sam, ana]

const task = (overrides: Partial<WorkspaceTask> = {}): WorkspaceTask => ({
  id: 't-1',
  workspaceId: 'w1',
  parentTaskId: null,
  goalId: null,
  createdBy: 'sam',
  assignedTo: 'sam',
  name: 'Student API',
  plannedMinutes: 60,
  workedSeconds: 600,
  status: 'queued',
  startedAt: null,
  completedAt: null,
  ...overrides,
})

const within = (
  allowed: WorkspacePermission[],
  children: ReactNode,
  viewer: WorkspaceMember = me,
) => (
  <WorkspaceDetailContext.Provider
    value={
      {
        workspaceId: 'w1',
        user: { id: viewer.userId },
        isPersonal: false,
        isAdmin: viewer.role !== 'member',
        can: whatIMay(
          { memberPermissions: allowed, eventsMembersCanCreate: false },
          viewer,
          viewer.role,
        ),
      } as unknown as WorkspaceDetailContextValue
    }
  >
    {children}
  </WorkspaceDetailContext.Provider>
)

const userOf = (m: WorkspaceMember) => ({
  id: m.userId,
  email: m.email,
  fullName: m.fullName,
  avatarUrl: null,
})

describe('a task card', () => {
  const card = (
    allowed: WorkspacePermission[],
    shown = task(),
    viewer = me,
  ) => {
    const html = renderToStaticMarkup(
      within(
        allowed,
        <WorkspaceTaskCard
          task={shown}
          workedSeconds={0}
          members={members}
          user={userOf(viewer)}
          onStart={noop}
          onPause={noop}
          onEmergencyStop={noop}
          onFinish={noop}
          onEdit={noop}
          onDelete={noop}
          onReassign={noop}
          onManageDependencies={noop}
          moveOptions={[{ id: 'p', name: 'Parent' }]}
          onMoveTo={noop}
        />,
        viewer,
      ),
    )
    return {
      edit: html.includes('aria-label="Edit Student API"'),
      delete: html.includes('aria-label="Delete Student API"'),
      depends: html.includes('Dependencies'),
      stop: html.includes('Emergency'),
      html,
    }
  }

  it('of somebody else hides what a Member without rights cannot do', () => {
    const shown = card([])
    expect(shown.edit).toBe(false)
    expect(shown.delete).toBe(false)
    expect(shown.depends).toBe(false)
    // Who is on it still shows, without the menu to change it.
    expect(shown.html).toContain('>sam<')
    expect(shown.html).not.toContain('Change assignee')
    expect(card(['edit_others_tasks']).html).toContain('Change assignee')
  })

  it('shows each control with the permission it needs', () => {
    expect(card(['edit_others_tasks'])).toMatchObject({
      edit: true,
      delete: false,
      depends: true,
    })
    expect(card(['delete_others_work'])).toMatchObject({
      edit: false,
      delete: true,
      depends: false,
    })
  })

  it('of one’s own shows everything', () => {
    expect(card([], task({ createdBy: 'me' }))).toMatchObject({
      edit: true,
      delete: true,
      depends: true,
    })
  })

  it('lets an Admin stop somebody’s running timer, a Member not', () => {
    const running = task({ status: 'working', startedAt: 1 })
    expect(card([], running, person('boss', 'admin')).stop).toBe(true)
    expect(card(['edit_others_tasks'], running).stop).toBe(false)
  })
})

describe('the people picker', () => {
  const mount = (
    assignedTo: string[],
    mayAssign?: (userId: string) => boolean,
    many = true,
  ) => {
    let renderer!: ReturnType<typeof create>
    act(() => {
      renderer = create(
        <AssigneePicker
          members={members}
          assignee={members.find(m => m.userId === assignedTo[0])}
          assignees={members.filter(m => assignedTo.includes(m.userId))}
          onReassign={noop}
          onReassignMany={many ? noop : undefined}
          mayAssign={mayAssign}
        />,
        { createNodeMock: () => null },
      )
    })
    const buttons = () => renderer.root.findAllByType('button')
    if (buttons().length > 0) act(() => buttons()[0].props.onClick())
    const text = (node: unknown): string =>
      typeof node === 'string'
        ? node
        : ((node as { children?: unknown[] }).children ?? []).map(text).join('')
    return buttons()
      .slice(1)
      .map(button => ({
        label: text(button),
        disabled: Boolean(button.props.disabled),
      }))
  }
  const offered = (rows: ReturnType<typeof mount>, name: string) =>
    rows.find(row => row.label.includes(name))

  it('offers everyone when anyone may be assigned', () => {
    const rows = mount(['sam'])
    for (const name of ['me', 'sam', 'ana'])
      expect(offered(rows, name)?.disabled).toBe(false)
    expect(offered(rows, 'Unassigned')).toBeTruthy()
  })

  it('offers only oneself otherwise, and leaves the others where they are', () => {
    const rows = mount(['sam'], id => id === 'me')
    expect(offered(rows, 'me')?.disabled).toBe(false)
    expect(offered(rows, 'sam')?.disabled).toBe(true)
    expect(offered(rows, 'ana')).toBeUndefined()
    // Clearing would take sam off.
    expect(offered(rows, 'Unassigned')).toBeUndefined()
  })

  it('is no menu at all for somebody who may change nothing', () => {
    expect(mount(['sam'], () => false)).toEqual([])
  })

  it('does not swap somebody else out of a one-person task', () => {
    const onlyMe = (id: string) => id === 'me'
    expect(mount(['sam'], onlyMe, false)).toEqual([])
    expect(offered(mount([], onlyMe, false), 'me')?.disabled).toBe(false)
    expect(offered(mount(['me'], onlyMe, false), 'Unassigned')).toBeTruthy()
  })
})

it('the task form offers only the people one may assign', () => {
  const html = renderToStaticMarkup(
    <TaskForm
      values={EMPTY_TASK_FORM}
      setValues={noop}
      submitLabel="Save"
      onSubmit={noop}
      onCancel={noop}
      assignment={{
        members,
        assignedTo: ['sam'],
        onChange: noop,
        mayAssign: id => id === 'me',
      }}
    />,
  )
  expect(html).toContain('me@example.com')
  expect(html).toContain('sam@example.com')
  expect(html).not.toContain('ana@example.com')
  expect(html).not.toContain('</svg> Clear')
})

describe('Goals', () => {
  const goal = (overrides: Partial<Goal> = {}): Goal => ({
    id: 'g-1',
    workspaceId: 'w1',
    name: 'Launch',
    description: null,
    status: 'active',
    createdBy: 'sam',
    targetDate: null,
    position: 0,
    createdAt: '2026-09-01T00:00:00Z',
    updatedAt: '2026-09-01T00:00:00Z',
    completedAt: null,
    archivedAt: null,
    ...overrides,
  })
  const element = (allowed: WorkspacePermission[], shown: Goal) =>
    within(
      allowed,
      <GoalCard
        goal={shown}
        workspaceId="w1"
        isPersonal={false}
        soundEnabled={false}
        user={userOf(me)}
        members={members}
        updateGoal={noop}
        setGoalStatus={noop}
        deleteGoal={noop}
        onWorkingTasksChange={noop}
      />,
    )
  const card = (allowed: WorkspacePermission[], shown: Goal) =>
    renderToStaticMarkup(element(allowed, shown))
  const opened = async (allowed: WorkspacePermission[], shown: Goal) => {
    let renderer!: ReturnType<typeof create>
    act(() => {
      renderer = create(element(allowed, shown), { createNodeMock: () => null })
    })
    act(() => renderer.root.findAllByType('button')[0].props.onClick())
    await settle()
    const page = JSON.stringify(renderer.toJSON())
    act(() => renderer.unmount())
    return page
  }

  it('can be changed only with the permission', async () => {
    const without = await opened([], goal())
    expect(without).toContain('Add task')
    for (const control of ['Edit goal', 'Mark complete', 'Archive'])
      expect(without).not.toContain(control)
    const allowed = await opened(['manage_goals'], goal())
    for (const control of ['Edit goal', 'Mark complete', 'Archive'])
      expect(allowed).toContain(control)
  })

  it('offers clearing finished tasks only to those who may change them all', async () => {
    fakeSupabase.setRows('workspace_tasks', [
      {
        id: 't-9',
        workspace_id: 'w1',
        goal_id: 'g-1',
        created_by: 'sam',
        assigned_to: 'sam',
        name: 'Done one',
        planned_minutes: 10,
        worked_seconds: 0,
        status: 'completed',
        position: 0,
      },
    ])
    expect(await opened(['edit_others_tasks'], goal())).toContain(
      'Clear completed',
    )
    expect(await opened([], goal())).not.toContain('Clear completed')
  })

  it('can be deleted when it is one’s own, or with the right to delete others’ work', () => {
    const DELETE = 'aria-label="Delete Launch"'
    const mine = goal({ status: 'archived', createdBy: 'me' })
    const theirs = goal({ status: 'archived' })
    expect(card(['manage_goals'], mine)).toContain(DELETE)
    expect(card(['manage_goals'], theirs)).not.toContain(DELETE)
    expect(card(['manage_goals', 'delete_others_work'], theirs)).toContain(
      DELETE,
    )
    expect(card(['delete_others_work'], theirs)).not.toContain(DELETE)
    expect(card([], mine)).not.toContain(DELETE)
  })
})

it('an idea shows Delete only when it may be deleted', () => {
  const idea = {
    id: 'i-1',
    title: 'Try it',
    description: null,
    type: 'idea',
    status: 'open',
    createdBy: 'sam',
    creditedUserIds: [],
    createdAt: '2026-09-01T00:00:00Z',
    archivedAt: null,
    taskCount: 0,
    goalCount: 0,
  } as unknown as Idea
  // What its menu offers.
  const menu = (onDelete?: () => void) => {
    let tree!: ReturnType<typeof create>
    act(() => {
      tree = create(
        <IdeaCard
          idea={idea}
          members={members}
          onOpen={noop}
          onEdit={noop}
          onArchive={noop}
          onUnarchive={noop}
          onDelete={onDelete}
        />,
      )
    })
    act(() =>
      tree.root
        .findByProps({ 'aria-label': 'More for Try it' })
        .props.onClick(),
    )
    const shown = JSON.stringify(tree.toJSON())
    act(() => tree.unmount())
    return shown
  }
  expect(menu()).toContain('Edit')
  expect(menu()).not.toContain('Delete')
  expect(menu(noop)).toContain('Delete')
})
