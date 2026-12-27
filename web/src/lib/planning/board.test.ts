import { describe, expect, it } from 'vitest'
import {
  BoardContext,
  boardColumns,
  columnOf,
  lockReason,
  moveFor,
  movesOnTouch,
  othersStillOn,
  sharedMoveNote,
  timerButton,
} from '@/lib/planning/board'
import { withMyPart } from '@/lib/tasks/participation'
import { canReopenTask } from '@/lib/tasks/timerPermissions'
import type {
  TaskCollaborator,
  WorkspaceTask,
  WorkspaceTaskStatus,
} from '@/types/workspace'

const ME = 'me'
const part = (
  userId: string,
  participationStatus: WorkspaceTaskStatus,
): TaskCollaborator => ({
  id: `t:${userId}`,
  taskId: 't',
  workspaceId: 'w',
  userId,
  participationStatus,
  focusedSeconds: 0,
  startedAt: null,
  completedAt: null,
  removedAt: null,
})

const task = (overrides: Partial<WorkspaceTask> = {}): WorkspaceTask => ({
  id: 't',
  workspaceId: 'w',
  parentTaskId: null,
  goalId: null,
  createdBy: 'someone',
  assignedTo: null,
  name: 'Task',
  plannedMinutes: null,
  workedSeconds: 0,
  status: 'queued',
  startedAt: null,
  completedAt: null,
  collaborators: [],
  ...overrides,
})

const mine = (status: WorkspaceTaskStatus) =>
  task({ status, assignedTo: ME, collaborators: [part(ME, status)] })
const theirs = (status: WorkspaceTaskStatus) =>
  task({ status, assignedTo: 'sara', collaborators: [part('sara', status)] })
const shared = (
  status: WorkspaceTaskStatus,
  own: WorkspaceTaskStatus,
  other: WorkspaceTaskStatus,
) =>
  task({
    status,
    assignedTo: ME,
    collaborators: [part(ME, own), part('sara', other)],
  })

const context = (overrides: Partial<BoardContext> = {}): BoardContext => ({
  userId: ME,
  isPersonal: false,
  waitingOn: [],
  subtasks: 0,
  openSubtasks: 0,
  nameOf: id => (id === 'sara' ? 'Sara' : id),
  ...overrides,
})
const refusal = (move: ReturnType<typeof moveFor>) =>
  move && 'refused' in move ? move.refused : `allowed: ${JSON.stringify(move)}`

describe('columnOf', () => {
  it.each([
    ['queued', 'todo'],
    ['working', 'progress'],
    ['paused', 'progress'],
    ['blocked', 'blocked'],
    ['completed', 'done'],
    ['skipped', 'done'],
  ] as const)('puts a %s task in %s', (status, column) => {
    expect(columnOf(task({ status }))).toBe(column)
  })
})

describe('moveFor: the table in the design', () => {
  it('starts a task dragged to In progress', () => {
    expect(moveFor(mine('queued'), 'progress', context())).toEqual({
      action: 'start',
    })
  })
  it('finishes a task dragged to Done, started or not', () => {
    expect(moveFor(mine('working'), 'done', context())).toEqual({
      action: 'finish',
    })
    expect(moveFor(mine('queued'), 'done', context())).toEqual({
      action: 'finish',
    })
  })
  it('reopens a task dragged from Done to To do', () => {
    expect(moveFor(mine('completed'), 'todo', context())).toEqual({
      action: 'reopen',
    })
    expect(moveFor(mine('skipped'), 'todo', context())).toEqual({
      action: 'reopen',
    })
  })
  it('stops the timer of a task dragged from In progress to To do', () => {
    expect(moveFor(mine('working'), 'todo', context())).toEqual({
      action: 'queue',
    })
    expect(moveFor(mine('paused'), 'todo', context())).toEqual({
      action: 'queue',
    })
  })
  it('never drags into or out of Blocked', () => {
    expect(refusal(moveFor(mine('queued'), 'blocked', context()))).toMatch(
      /say what is in the way/,
    )
    for (const column of ['todo', 'progress', 'done'] as const)
      expect(refusal(moveFor(mine('blocked'), column, context()))).toMatch(
        /Resolve what blocks it/,
      )
  })
  it('does nothing in the same column', () => {
    expect(moveFor(mine('paused'), 'progress', context())).toBeNull()
    expect(moveFor(mine('blocked'), 'blocked', context())).toBeNull()
  })
})

describe('moveFor: who', () => {
  it.each(['queued', 'working', 'completed'] as const)(
    'refuses to move a %s task someone else is on, whoever asks',
    status => {
      const from = columnOf(theirs(status))
      for (const column of ['todo', 'progress', 'done'] as const) {
        if (column === from) continue
        expect(refusal(moveFor(theirs(status), column, context()))).toMatch(
          /^Only the assigned member/,
        )
      }
    },
  )
  it('lets anyone move a task nobody is assigned to', () => {
    expect(moveFor(task(), 'progress', context())).toEqual({ action: 'start' })
    expect(moveFor(task(), 'done', context())).toEqual({ action: 'finish' })
  })
  it('refuses everything while nobody is signed in', () => {
    expect(
      refusal(moveFor(task(), 'done', context({ userId: undefined }))),
    ).not.toMatch(/^allowed/)
  })
})

describe('moveFor: tasks that cannot start', () => {
  it('names what a waiting task waits on, but still lets it be finished', () => {
    const waiting = context({ waitingOn: ['Contract', 'Budget'] })
    expect(refusal(moveFor(mine('queued'), 'progress', waiting))).toBe(
      'Waiting on Contract and Budget.',
    )
    expect(moveFor(mine('queued'), 'done', waiting)).toEqual({
      action: 'finish',
    })
  })
  it('does not start a task with subtasks, nor finish it before them', () => {
    const open = context({ subtasks: 3, openSubtasks: 2 })
    expect(refusal(moveFor(task(), 'progress', open))).toMatch(
      /Start one of its subtasks/,
    )
    expect(refusal(moveFor(task(), 'done', open))).toBe(
      'Finish its 2 open subtasks first.',
    )
    expect(
      refusal(
        moveFor(task(), 'done', context({ subtasks: 1, openSubtasks: 1 })),
      ),
    ).toBe('Finish its open subtask first.')
    expect(
      moveFor(task(), 'done', context({ subtasks: 3, openSubtasks: 0 })),
    ).toEqual({ action: 'finish' })
  })
  it('sends a finished task through To do before it starts again', () => {
    expect(refusal(moveFor(mine('completed'), 'progress', context()))).toMatch(
      /To do first/,
    )
  })
})

describe('moveFor: a task more than one person is on', () => {
  it('finishes only my part', () => {
    expect(
      moveFor(shared('working', 'paused', 'working'), 'done', context()),
    ).toEqual({ action: 'finish' })
  })
  it('does not pretend to stop a timer I am not running', () => {
    expect(
      refusal(
        moveFor(shared('working', 'queued', 'working'), 'todo', context()),
      ),
    ).toBe('You have not started it. Sara is working on it.')
  })
  it('has nothing left for me once my part is done', () => {
    const done = shared('working', 'completed', 'working')
    for (const column of ['todo', 'done'] as const)
      expect(refusal(moveFor(done, column, context()))).toBe(
        'Your part is done. Sara is still on it.',
      )
    expect(
      refusal(
        moveFor(shared('queued', 'skipped', 'queued'), 'progress', context()),
      ),
    ).toBe('Your part is done. Sara is still on it.')
  })
})

describe('othersStillOn', () => {
  it('names the people whose part is open, without me', () => {
    const parts = [part(ME, 'completed'), part('sara', 'paused')]
    expect(othersStillOn(task({ collaborators: parts }), ME)).toEqual(['sara'])
    expect(
      othersStillOn(
        task({
          collaborators: [
            part('sara', 'skipped'),
            { ...part('ben', 'working'), removedAt: 1 },
          ],
        }),
        ME,
      ),
    ).toEqual([])
  })
})

describe('boardColumns', () => {
  const at = (id: string, overrides: Partial<WorkspaceTask> = {}) =>
    task({ id, name: id, ...overrides })
  const ids = (tasks: WorkspaceTask[]) => tasks.map(t => t.id).join(' ')

  it('leaves out what was cleared', () => {
    const columns = boardColumns(
      [
        at('a', { status: 'completed', completedClearedAt: 1 }),
        at('b', { status: 'completed', completedAt: 5 }),
      ],
      'manual',
      [],
    )
    expect(ids(columns.done)).toBe('b')
  })
  it('keeps the shared order: loose tasks, then each Goal, subtasks after their parent', () => {
    const columns = boardColumns(
      [
        at('sub-2', { goalId: 'g2', parentTaskId: 'parent' }),
        at('g1-a', { goalId: 'g1' }),
        at('parent', { goalId: 'g2' }),
        at('loose'),
        at('g2-last', { goalId: 'g2' }),
        at('sub-1', { goalId: 'g2', parentTaskId: 'parent' }),
      ],
      'manual',
      ['g2', 'g1'],
    )
    expect(ids(columns.todo)).toBe('loose parent sub-2 sub-1 g2-last g1-a')
  })
  it('shows what was finished last first', () => {
    const columns = boardColumns(
      [
        at('old', { status: 'completed', completedAt: 1 }),
        at('new', { status: 'skipped', completedAt: 9 }),
      ],
      'manual',
      [],
    )
    expect(ids(columns.done)).toBe('new old')
  })
  it('sorts every column by due date or priority when asked', () => {
    const tasks = [
      at('none'),
      at('late', { dueOn: '2026-12-30', priority: 'low' }),
      at('soon', { dueOn: '2026-12-26', priority: 'urgent' }),
      at('done-late', { status: 'completed', dueOn: '2026-12-30' }),
      at('done-soon', { status: 'completed', dueOn: '2026-12-26' }),
    ]
    const due = boardColumns(tasks, 'due', [])
    expect(ids(due.todo)).toBe('soon late none')
    expect(ids(due.done)).toBe('done-soon done-late')
    expect(ids(boardColumns(tasks, 'priority', []).todo)).toBe('soon late none')
  })
})

describe('lockReason', () => {
  it('is null for a card that can go somewhere', () => {
    expect(lockReason(mine('queued'), context())).toBeNull()
    expect(
      lockReason(mine('queued'), context({ waitingOn: ['Contract'] })),
    ).toBeNull()
  })
  it('says why a card has no handle', () => {
    expect(lockReason(theirs('working'), context())).toMatch(/assigned member/)
    expect(lockReason(mine('blocked'), context())).toMatch(/Resolve/)
    expect(
      lockReason(shared('working', 'completed', 'working'), context()),
    ).toMatch(/Your part is done/)
  })
})

describe('timerButton', () => {
  it('follows my own part, not the task', () => {
    expect(timerButton(shared('working', 'queued', 'working'), context())).toBe(
      'start',
    )
    expect(timerButton(shared('working', 'working', 'queued'), context())).toBe(
      'pause',
    )
    expect(
      timerButton(shared('working', 'completed', 'working'), context()),
    ).toBeNull()
  })
  it('is missing where the timer cannot run', () => {
    expect(timerButton(theirs('queued'), context())).toBeNull()
    expect(timerButton(mine('blocked'), context())).toBeNull()
    expect(timerButton(mine('completed'), context())).toBeNull()
    expect(timerButton(task(), context({ subtasks: 1 }))).toBeNull()
    expect(timerButton(task(), context({ waitingOn: ['X'] }))).toBeNull()
  })
  it('still pauses a running timer whose task has started to wait', () => {
    expect(timerButton(mine('working'), context({ waitingOn: ['X'] }))).toBe(
      'pause',
    )
  })
})

describe('sharedMoveNote', () => {
  it('explains a card that stays because of someone else', () => {
    expect(
      sharedMoveNote(
        shared('working', 'working', 'working'),
        'finish',
        context(),
      ),
    ).toBe('Your part is done. Sara is still on it.')
    expect(
      sharedMoveNote(
        shared('working', 'working', 'working'),
        'queue',
        context(),
      ),
    ).toBe('Your part is back in To do. Sara is working on it.')
    expect(
      sharedMoveNote(
        shared('working', 'working', 'paused'),
        'queue',
        context(),
      ),
    ).toMatch(/Someone else has started theirs/)
  })
  it('is silent when the card moves', () => {
    expect(sharedMoveNote(mine('working'), 'finish', context())).toBeNull()
    expect(
      sharedMoveNote(
        shared('working', 'working', 'completed'),
        'finish',
        context(),
      ),
    ).toBeNull()
    expect(
      sharedMoveNote(
        shared('working', 'working', 'queued'),
        'queue',
        context(),
      ),
    ).toBeNull()
  })
})

describe('a task on a phone', () => {
  it('offers only the moves that can be made, and not starting it', () => {
    expect(movesOnTouch(mine('queued'), context())).toEqual(['done'])
    expect(movesOnTouch(mine('working'), context())).toEqual(['todo', 'done'])
    expect(movesOnTouch(mine('completed'), context())).toEqual(['todo'])
    expect(movesOnTouch(mine('blocked'), context())).toEqual([])
    expect(movesOnTouch(theirs('queued'), context())).toEqual([])
  })

  it('can be reopened right after it was finished', () => {
    const actor = { userId: ME, isPersonal: false }
    for (const before of [
      mine('queued'),
      mine('working'),
      task(),
      shared('working', 'working', 'working'),
    ])
      expect(
        canReopenTask(withMyPart(before, ME, 'completed', 1000), actor),
      ).toBe(true)
  })
})
