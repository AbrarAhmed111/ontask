import { describe, expect, it } from 'vitest'
import {
  EMPTY_TASK_FORM,
  assigneeIdsOf,
  changedPlan,
  formToTaskUpdate,
  planOf,
  taskToForm,
} from '@/lib/tasks/taskForm'
import type { WorkspaceTask } from '@/types/workspace'

const task = (over: Partial<WorkspaceTask> = {}): WorkspaceTask => ({
  id: 't1',
  workspaceId: 'w1',
  parentTaskId: null,
  goalId: null,
  createdBy: 'u1',
  assignedTo: null,
  name: 'Write the brief',
  description: null,
  plannedMinutes: 90,
  workedSeconds: 0,
  status: 'queued',
  startedAt: null,
  completedAt: null,
  ...over,
})

const planned = task({
  priority: 'high',
  dueOn: '2026-12-28',
  dueTime: '15:00',
  reminderOffsets: [60, 1440],
  recurrence: 'weekly',
  labelIds: ['l1'],
})

describe('planOf', () => {
  it('is empty for a new form', () => {
    expect(planOf(EMPTY_TASK_FORM)).toEqual({
      priority: null,
      dueOn: null,
      startOn: null,
      dueTime: null,
      reminderOffsets: [],
      recurrence: 'none',
      labelIds: [],
    })
  })

  it('never starts a task after it is due', () => {
    const form = { ...EMPTY_TASK_FORM, startOn: '2027-01-09' }
    expect(planOf(form).startOn).toBe('2027-01-09')
    expect(planOf({ ...form, dueOn: '2027-01-05' }).startOn).toBe('2027-01-05')
  })

  it('drops what depends on a due date when there is none', () => {
    const plan = planOf({ ...taskToForm(planned), dueOn: '' })
    expect(plan).toMatchObject({
      dueOn: null,
      dueTime: null,
      reminderOffsets: [],
      recurrence: 'none',
      priority: 'high',
      labelIds: ['l1'],
    })
  })

  it('drops sub-day reminders when the time is removed', () => {
    expect(planOf({ ...taskToForm(planned), dueTime: '' })).toMatchObject({
      dueOn: '2026-12-28',
      dueTime: null,
      reminderOffsets: [1440],
    })
  })
})

describe('changedPlan', () => {
  it('is empty when nothing about the plan changed', () => {
    expect(changedPlan(taskToForm(planned), planned)).toEqual({})
    // A task read before the columns existed.
    expect(changedPlan(taskToForm(task()), task())).toEqual({})
    expect(changedPlan(EMPTY_TASK_FORM)).toEqual({})
  })

  it('holds only what changed', () => {
    expect(
      changedPlan({ ...taskToForm(planned), priority: '' }, planned),
    ).toEqual({ priority: null })
    expect(changedPlan({ ...EMPTY_TASK_FORM, dueOn: '2026-12-25' })).toEqual({
      dueOn: '2026-12-25',
    })
  })
})

describe('formToTaskUpdate', () => {
  it('round-trips a task', () => {
    expect(formToTaskUpdate(taskToForm(planned), planned)).toEqual({
      name: 'Write the brief',
      description: null,
      plannedMinutes: 90,
      progressLabel: undefined,
      progressPercentage: undefined,
      ideaId: null,
    })
  })

  it('keeps "no planned time", and lets one be added', () => {
    const bare = task({ plannedMinutes: null })
    const form = taskToForm(bare)
    expect(formToTaskUpdate(form, bare).plannedMinutes).toBeNull()
    expect(
      formToTaskUpdate({ ...form, hours: '1', minutes: '15' }, bare)
        .plannedMinutes,
    ).toBe(75)
  })
})

describe('assigneeIdsOf', () => {
  const collaborator = (userId: string, removedAt: number | null = null) => ({
    id: userId,
    taskId: 't1',
    workspaceId: 'w1',
    userId,
    participationStatus: 'queued' as const,
    focusedSeconds: 0,
    startedAt: null,
    completedAt: null,
    removedAt,
  })

  it('prefers current collaborators, then the assignee', () => {
    expect(
      assigneeIdsOf(
        task({
          assignedTo: 'a',
          collaborators: [collaborator('b'), collaborator('c', 1)],
        }),
      ),
    ).toEqual(['b'])
    expect(assigneeIdsOf(task({ assignedTo: 'a' }))).toEqual(['a'])
    expect(assigneeIdsOf(task())).toEqual([])
    expect(assigneeIdsOf(undefined)).toEqual([])
  })
})
