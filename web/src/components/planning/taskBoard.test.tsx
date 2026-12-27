import { renderToStaticMarkup } from 'react-dom/server'
import { act, create } from 'react-test-renderer'
import { describe, expect, it, vi } from 'vitest'
import type { BoardCardData } from '@/components/planning/BoardCard'
import { TaskBoard } from '@/components/planning/TaskBoard'
import { MoveToColumn } from '@/components/planning/TaskDetailsModal'
import type { BoardColumn, BoardContext } from '@/lib/planning/board'
import type { WorkspaceMember, WorkspaceTask } from '@/types/workspace'

const task = (over: Partial<WorkspaceTask> = {}): WorkspaceTask => ({
  id: 't',
  workspaceId: 'ws-1',
  parentTaskId: null,
  goalId: null,
  createdBy: 'me',
  assignedTo: null,
  name: 'Write the copy',
  description: null,
  plannedMinutes: null,
  workedSeconds: 0,
  status: 'queued',
  startedAt: null,
  completedAt: null,
  ...over,
})
const card = (over: Partial<BoardCardData> = {}): BoardCardData => ({
  task: task(),
  goalName: null,
  parentName: null,
  waitingOn: [],
  subtasks: 0,
  openSubtasks: 0,
  blockedReason: null,
  timer: 'start',
  locked: null,
  ...over,
})
const context: BoardContext = {
  userId: 'me',
  isPersonal: false,
  waitingOn: [],
  subtasks: 0,
  openSubtasks: 0,
  nameOf: id => id,
}
const members = [
  { userId: 'me', fullName: 'Mia Stone', email: 'mia@example.com' },
  { userId: 'sara', fullName: 'Sara Malik', email: 'sara@example.com' },
] as WorkspaceMember[]

const board = (
  columns: Partial<Record<BoardColumn, BoardCardData[]>>,
  live: number | null = null,
) =>
  renderToStaticMarkup(
    <TaskBoard
      columns={{ todo: [], progress: [], blocked: [], done: [], ...columns }}
      contextOf={() => context}
      members={members}
      labels={[]}
      timeZone="UTC"
      isPersonal={false}
      liveSecondsOf={() => live}
      now={Date.parse('2026-12-25T09:00:00Z')}
      onMove={() => {}}
      onOpen={() => {}}
      onToggleTimer={() => {}}
      canEdit={() => true}
      onEdit={() => {}}
    />,
  )

describe('the board', () => {
  it('names every column with its count', () => {
    const html = board({ todo: [card()] })
    for (const name of [
      'To do, 1 task',
      'In progress, 0 tasks',
      'Blocked, 0 tasks',
      'Done, 0 tasks',
    ])
      expect(html).toContain(`aria-label="${name}"`)
  })

  it('says where a task belongs and what holds it up', () => {
    const html = board({
      todo: [
        card({
          goalName: 'Launch',
          parentName: 'Build the pages',
          waitingOn: ['Contract', 'Photos'],
        }),
      ],
      blocked: [
        card({
          task: task({ id: 'b', status: 'blocked' }),
          blockedReason: 'No answer from the client',
        }),
      ],
    })
    expect(html).toContain('Launch › Build the pages')
    expect(html).toContain('Waiting on Contract and Photos')
    expect(html).toContain('No answer from the client')
  })

  it('has no handle on a card that cannot move, and says why', () => {
    expect(board({ todo: [card()] })).toContain(
      'aria-label="Move Write the copy"',
    )
    const html = board({
      todo: [card({ locked: 'Only the assigned member can work' })],
    })
    expect(html).not.toContain('aria-label="Move Write the copy"')
    expect(html).toContain('title="Only the assigned member can work"')
  })

  it('offers the one timer button that fits', () => {
    expect(board({ todo: [card()] })).toContain('Start Write the copy')
    expect(board({ progress: [card({ timer: 'pause' })] }, 65)).toContain(
      'Pause Write the copy',
    )
    expect(board({ done: [card({ timer: null })] })).not.toMatch(
      /(Start|Pause) Write the copy/,
    )
  })

  it("shows each person's part once more than one is on the task", () => {
    const part = (userId: string, participationStatus: string) => ({
      userId,
      participationStatus,
      removedAt: null,
    })
    const shared = task({
      collaborators: [
        part('me', 'completed'),
        part('sara', 'working'),
      ] as WorkspaceTask['collaborators'],
    })
    const html = board({ progress: [card({ task: shared })] })
    expect(html).toContain('title="Mia Stone: Done"')
    expect(html).toContain('title="Sara Malik: Working"')
  })
})

describe('moving with buttons', () => {
  const render = (over: Partial<BoardContext> = {}) => {
    const onMove = vi.fn()
    let root!: ReturnType<typeof create>
    act(() => {
      root = create(
        <MoveToColumn
          task={task()}
          context={{ ...context, ...over }}
          onMove={onMove}
        />,
      )
    })
    const button = (name: string) =>
      root.root.find(
        node => node.type === 'button' && node.props.children === name,
      )
    return { button, onMove }
  }

  it('marks where the task is, and moves it elsewhere', () => {
    const { button, onMove } = render()
    expect(button('To do').props['aria-pressed']).toBe(true)
    act(() => button('Done').props.onClick())
    expect(onMove).toHaveBeenCalledWith(
      expect.objectContaining({ id: 't' }),
      'done',
    )
  })

  it('explains a column that will not take it', () => {
    const { button } = render({ waitingOn: ['Contract'] })
    const start = button('In progress')
    expect(start.props['aria-disabled']).toBe(true)
    expect(start.props.title).toContain('Contract')
  })
})
