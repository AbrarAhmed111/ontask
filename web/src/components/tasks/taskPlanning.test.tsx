import 'fake-indexeddb/auto'
import { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ReactTestInstance, act, create } from 'react-test-renderer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settle } from '@/test/renderHook'
import { fakeSupabase, stubBrowser } from '@/test/fakeSupabase'
import { LabelsCard } from '@/components/settings/LabelsCard'
import { TaskPlanMeta } from '@/components/tasks/TaskPlanMeta'
import { TaskPlanningFields } from '@/components/tasks/TaskPlanningFields'
import { TaskFilterBar } from '@/components/workspaces/TaskFilterBar'
import {
  TaskPlanningProvider,
  useTaskPlanning,
} from '@/components/workspaces/TaskPlanningContext'
import { clearAllCache } from '@/lib/cache/cacheStore'
import { EMPTY_TASK_FORM } from '@/lib/tasks/taskForm'
import type { TaskFormValues } from '@/types'
import type {
  WorkspaceLabel,
  WorkspaceMember,
  WorkspaceTask,
} from '@/types/workspace'

vi.mock('@/lib/supabase/client', async () => {
  const { fakeSupabase: fake } = await import('@/test/fakeSupabase')
  return { createClient: () => fake.client }
})

const NOW = Date.parse('2026-12-24T09:00:00Z')

const label = (id: string, name: string): WorkspaceLabel => ({
  id,
  workspaceId: 'ws-1',
  name,
  color: 'red',
  createdBy: null,
  createdAt: '',
})

const task = (
  id: string,
  over: Partial<WorkspaceTask> = {},
): WorkspaceTask => ({
  id,
  workspaceId: 'ws-1',
  parentTaskId: null,
  goalId: null,
  createdBy: 'me',
  assignedTo: null,
  name: id,
  description: null,
  plannedMinutes: null,
  workedSeconds: 0,
  status: 'queued',
  startedAt: null,
  completedAt: null,
  ...over,
})

const text = (node: ReactTestInstance): string =>
  node.children
    .map(child => (typeof child === 'string' ? child : text(child)))
    .join('')
const button = (root: ReactTestInstance, name: string) =>
  root.find(
    node =>
      node.type === 'button' &&
      (node.props['aria-label'] === name || text(node).trim() === name),
  )
const buttons = (root: ReactTestInstance) =>
  root.findAllByType('button').map(node => text(node).trim())

beforeEach(async () => {
  stubBrowser()
  fakeSupabase.reset()
  await clearAllCache()
})
afterEach(() => vi.unstubAllGlobals())

describe('TaskPlanMeta', () => {
  const html = (over: Partial<WorkspaceTask>) =>
    renderToStaticMarkup(
      <TaskPlanMeta
        task={task('t', over)}
        timeZone="UTC"
        labels={[label('l1', 'Bug'), label('l2', 'Ops')]}
        now={NOW}
      />,
    )

  it('renders nothing for a task without a plan', () => {
    expect(html({})).toBe('')
    // A label deleted a moment ago.
    expect(html({ labelIds: ['gone'] })).toBe('')
  })

  it('shows priority, due date, repeat and labels', () => {
    const out = html({
      priority: 'urgent',
      dueOn: '2026-12-25',
      dueTime: '15:00',
      recurrence: 'weekly',
      labelIds: ['l2'],
    })
    for (const part of ['Urgent', 'Tomorrow 3:00 PM', 'weekly', 'Ops'])
      expect(out).toContain(part)
    expect(out).not.toContain('Bug')
  })
})

describe('TaskPlanningFields', () => {
  const mount = (
    values: Partial<TaskFormValues>,
    props: Partial<Parameters<typeof TaskPlanningFields>[0]> = {},
  ) => {
    const onChange = vi.fn()
    let renderer!: ReturnType<typeof create>
    act(() => {
      renderer = create(
        <TaskPlanningFields
          values={{ ...EMPTY_TASK_FORM, ...values }}
          onChange={onChange}
          {...props}
        />,
      )
    })
    return { root: renderer.root, onChange }
  }
  const dateInput = (root: ReactTestInstance) =>
    // The start date comes after it.
    root.findAll(n => n.type === 'input' && n.props.type === 'date')[0]
  const pick = (root: ReactTestInstance, value: string) =>
    act(() => dateInput(root).props.onChange({ target: { value } }))

  it('asks about reminders and repeat only once there is a due date', () => {
    const { root } = mount({})
    expect(buttons(root)).not.toContain('On the day')
    expect(root.findAll(n => n.props.label === 'Repeat')).toHaveLength(0)
  })

  it('adds a reminder with the first due date, not with a later one', () => {
    const first = mount({})
    pick(first.root, '2026-12-28')
    expect(first.onChange).toHaveBeenCalledWith({
      dueOn: '2026-12-28',
      reminderOffsets: [0],
    })
    const second = mount({ dueOn: '2026-12-28', reminderOffsets: [] })
    pick(second.root, '2026-12-29')
    expect(second.onChange).toHaveBeenCalledWith({ dueOn: '2026-12-29' })
  })

  it('offers reminders that fit, and toggles them', () => {
    const { root, onChange } = mount({
      dueOn: '2026-12-28',
      reminderOffsets: [0],
    })
    expect(buttons(root)).not.toContain('1 hour before')
    act(() => button(root, '1 day before').props.onClick())
    expect(onChange).toHaveBeenLastCalledWith({ reminderOffsets: [0, 1440] })
    act(() => button(root, 'On the day').props.onClick())
    expect(onChange).toHaveBeenLastCalledWith({ reminderOffsets: [] })
    const timed = mount({ dueOn: '2026-12-28', dueTime: '15:00' })
    expect(buttons(timed.root)).toContain('1 hour before')
  })

  it('does not offer repeat for a Development Task', () => {
    const { root } = mount({ dueOn: '2026-12-28' }, { canRepeat: false })
    expect(root.findAll(n => n.props.label === 'Repeat')).toHaveLength(0)
  })

  it('leaves labels out where there are none to offer', () => {
    expect(buttons(mount({}).root)).not.toContain('Add')
    expect(buttons(mount({}, { labels: [label('l1', 'Bug')] }).root)).toContain(
      'Bug',
    )
  })

  it('adds a new label to what the form holds by then', async () => {
    let finish!: (result: { ok: true; label: WorkspaceLabel }) => void
    const onCreateLabel = vi.fn(
      () => new Promise<{ ok: true; label: WorkspaceLabel }>(r => (finish = r)),
    )
    const early = vi.fn()
    const late = vi.fn()
    const view = (labelIds: string[], onChange: typeof early): ReactNode => (
      <TaskPlanningFields
        values={{ ...EMPTY_TASK_FORM, labelIds }}
        onChange={onChange}
        labels={[label('l1', 'Bug')]}
        onCreateLabel={onCreateLabel}
      />
    )
    let renderer!: ReturnType<typeof create>
    act(() => {
      renderer = create(<>{view([], early)}</>)
    })
    const input = renderer.root.find(n => n.props['aria-label'] === 'New label')
    act(() => input.props.onChange({ target: { value: 'Copy' } }))
    act(() => button(renderer.root, 'Add').props.onClick())
    // The person picks another label while the first is still saving.
    act(() => renderer.update(<>{view(['l1'], late)}</>))
    await act(async () => finish({ ok: true, label: label('l9', 'Copy') }))
    expect(early).not.toHaveBeenCalled()
    expect(late).toHaveBeenCalledWith({ labelIds: ['l1', 'l9'] })
  })
})

describe('TaskFilterBar', () => {
  const members = [
    { userId: 'me', fullName: 'Me Myself' },
    { userId: 'sam', fullName: 'Sam Lee' },
  ] as WorkspaceMember[]
  const tasks = [
    task('rent', { priority: 'urgent', assignedTo: 'me' }),
    task('blog', { assignedTo: 'sam' }),
  ]
  let planning: ReturnType<typeof useTaskPlanning>
  function Probe() {
    planning = useTaskPlanning()
    return null
  }
  const mount = async (
    props: Partial<Parameters<typeof TaskFilterBar>[0]> = {},
  ) => {
    let renderer!: ReturnType<typeof create>
    act(() => {
      renderer = create(
        <TaskPlanningProvider workspaceId="ws-1" userId="me" timeZone="UTC">
          <TaskFilterBar
            members={members}
            isPersonal={false}
            canManageViews={false}
            {...props}
          />
          <Probe />
        </TaskPlanningProvider>,
      )
    })
    await settle()
    return renderer.root
  }
  const shown = () => planning!.apply(tasks).map(t => t.id)
  const open = (root: ReactTestInstance, name: string) =>
    act(() => button(root, name).props.onClick())
  const tick = (root: ReactTestInstance, name: string) => {
    const row = root.find(n => n.type === 'label' && text(n).trim() === name)
    act(() =>
      row.findByType('input').props.onChange({ target: { checked: true } }),
    )
  }

  it('filters by what is chosen, and clears', async () => {
    const root = await mount()
    expect(shown()).toEqual(['rent', 'blog'])
    expect(planning!.reorderable).toBe(true)
    expect(buttons(root)).not.toContain('Clear')

    open(root, 'Assignee')
    tick(root, 'Sam Lee')
    expect(shown()).toEqual(['blog'])
    expect(planning!.filtering).toBe(true)
    expect(planning!.reorderable).toBe(false)

    act(() => button(root, 'Clear').props.onClick())
    expect(shown()).toEqual(['rent', 'blog'])
  })

  it('has nobody to filter by, or share with, in a Personal Workspace', async () => {
    const root = await mount({ isPersonal: true })
    expect(buttons(root)).not.toContain('Assignee')
    open(root, 'Priority')
    tick(root, 'Urgent')
    expect(shown()).toEqual(['rent'])
    open(root, 'Saved views')
    expect(
      root.findAll(n => n.children.includes('Share with the workspace')),
    ).toHaveLength(0)
  })

  it('saves the filters in use, and opens them again', async () => {
    const root = await mount()
    open(root, 'Priority')
    tick(root, 'Urgent')
    open(root, 'Saved views')
    const name = root.find(n => n.props['aria-label'] === 'View name')
    act(() => name.props.onChange({ target: { value: 'Fires' } }))
    await act(async () =>
      root.findByType('form').props.onSubmit({ preventDefault: () => {} }),
    )
    expect(fakeSupabase.writes[0].value).toMatchObject({
      name: 'Fires',
      shared: false,
      filters: { priorities: ['urgent'] },
    })
    act(() => button(root, 'Clear').props.onClick())
    act(() =>
      root
        .findAll(n => n.type === 'button' && text(n) === 'Fires')[0]
        .props.onClick(),
    )
    expect(shown()).toEqual(['rent'])
  })

  it('lets somebody who manages views delete a shared one but not change it', async () => {
    fakeSupabase.setRows('task_views', [
      {
        id: 'v1',
        workspace_id: 'ws-1',
        created_by: 'sam',
        name: 'Team',
        filters: { due: 'today' },
        shared: true,
        created_at: '',
      },
    ])
    const has = (root: ReactTestInstance, name: string) =>
      root.findAll(n => n.type === 'button' && n.props['aria-label'] === name)
        .length > 0
    const member = await mount()
    open(member, 'Saved views')
    expect(has(member, 'Delete view Team')).toBe(false)
    const manager = await mount({ canManageViews: true })
    open(manager, 'Saved views')
    expect(has(manager, 'Delete view Team')).toBe(true)
    expect(has(manager, 'Share Team with the workspace')).toBe(false)
  })

  it('hides saved views until the database has them', async () => {
    fakeSupabase.failReads('task_views', true)
    expect(buttons(await mount())).not.toContain('Saved views')
  })
})

describe('LabelsCard', () => {
  const mount = async (canManage: boolean) => {
    fakeSupabase.setRows('workspace_labels', [
      {
        id: 'l1',
        workspace_id: 'ws-1',
        name: 'Bug',
        color: 'red',
        created_by: 'me',
        created_at: '',
      },
    ])
    let renderer!: ReturnType<typeof create>
    act(() => {
      renderer = create(
        <LabelsCard
          workspaceId="ws-1"
          userId="me"
          isPersonal={false}
          canManage={canManage}
        />,
      )
    })
    await settle()
    return renderer.root
  }
  const names = (root: ReactTestInstance) =>
    root
      .findAll(n => typeof n.type === 'string' && n.props['aria-label'])
      .map(n => n.props['aria-label'])

  it('lets a member add labels but not change them', async () => {
    expect(names(await mount(false))).toEqual(['New label'])
  })

  it('lets the owner rename, recolour and delete them', async () => {
    const root = await mount(true)
    expect(names(root)).toEqual([
      'Name of Bug',
      'Colour of Bug',
      'Delete Bug',
      'New label',
    ])
    const input = root.find(n => n.props['aria-label'] === 'Name of Bug')
    act(() => input.props.onChange({ target: { value: 'Defect' } }))
    await act(async () => input.props.onBlur())
    expect(fakeSupabase.writes).toEqual([
      { table: 'workspace_labels', op: 'update', value: { name: 'Defect' } },
    ])
  })
})
