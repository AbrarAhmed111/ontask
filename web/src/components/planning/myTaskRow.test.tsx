import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MyTaskRow } from '@/components/planning/MyTaskRow'
import type { MyTask } from '@/lib/planning/myWork'
import type { TaskCollaborator, WorkspaceTask } from '@/types/workspace'

const ME = 'me'
const NOW = Date.parse('2026-12-25T10:00:00Z')
const part = (
  userId: string,
  participationStatus: TaskCollaborator['participationStatus'],
): TaskCollaborator => ({
  id: userId,
  taskId: 't1',
  workspaceId: 'ws',
  userId,
  participationStatus,
  focusedSeconds: 0,
  startedAt: null,
  completedAt: null,
  removedAt: null,
})
const item = (
  task: Partial<WorkspaceTask> = {},
  over: Partial<MyTask> = {},
): MyTask => ({
  task: {
    id: 't1',
    workspaceId: 'ws',
    parentTaskId: null,
    goalId: null,
    createdBy: ME,
    assignedTo: ME,
    name: 'Fix login',
    description: null,
    plannedMinutes: null,
    workedSeconds: 0,
    status: 'queued',
    startedAt: null,
    completedAt: null,
    collaborators: [part(ME, 'queued')],
    ...task,
  },
  workspace: {
    id: 'ws',
    name: 'Acme',
    slug: 'acme',
    type: 'shared',
    accent: 'ocean',
    timezone: 'Asia/Karachi',
  },
  goalName: null,
  parentName: null,
  subtasks: 0,
  openSubtasks: 0,
  waitingOn: [],
  people: [],
  labels: [],
  ...over,
})
const render = (of: MyTask, liveSeconds: number | null = null) =>
  renderToStaticMarkup(
    <ul>
      <MyTaskRow
        item={of}
        userId={ME}
        now={NOW}
        liveSeconds={liveSeconds}
        onToggleTimer={() => {}}
        onFinish={() => {}}
        onMove={() => {}}
        onEdit={() => {}}
      />
    </ul>,
  )

describe('MyTaskRow', () => {
  it('says where the task is, and links to it there', () => {
    const html = render(
      item({}, { goalName: 'Launch site', parentName: 'Write pages' }),
    )
    expect(html).toContain('href="/workspaces/acme/tasks?task=t1"')
    expect(html).toContain('Acme')
    expect(html).toContain('Launch site › Write pages')
    expect(html).toContain('aria-label="Start Fix login"')
  })

  it("shows a deadline by the task's workspace", () => {
    // 10:00 UTC is 15:00 in Karachi.
    expect(render(item({ dueOn: '2026-12-25', dueTime: '14:00' }))).toContain(
      'Overdue',
    )
    expect(
      render(item({ dueOn: '2026-12-25', dueTime: '16:00' })),
    ).not.toContain('Overdue')
  })

  it('offers Pause while my timer runs, not while only someone else works', () => {
    const working = (mine: 'working' | 'queued') =>
      item({
        status: 'working',
        collaborators: [part(ME, mine), part('sara', 'working')],
      })
    expect(render(working('working'), 60)).toContain('aria-label="Pause')
    expect(render(working('queued'))).toContain('aria-label="Start')
  })

  it('says why it cannot be started or finished', () => {
    const waiting = render(
      item({}, { waitingOn: [{ id: 'z', name: 'Contract' }] }),
    )
    expect(waiting).toContain('Waiting on Contract')
    expect(waiting).not.toContain('aria-label="Start')

    const parent = render(item({}, { subtasks: 3, openSubtasks: 2 }))
    expect(parent).toContain('1 of 3 subtasks')
    expect(parent).toContain('title="Finish its 2 open subtasks first."')
    expect(parent).toContain('aria-disabled="true"')

    const blocked = render(
      item({ status: 'blocked', collaborators: [part(ME, 'blocked')] }),
    )
    expect(blocked).toContain('Blocked')
    expect(blocked).toContain('aria-disabled="true"')
  })
})
