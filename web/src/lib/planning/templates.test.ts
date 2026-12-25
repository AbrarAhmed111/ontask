import { describe, expect, it } from 'vitest'
import {
  TaskTemplate,
  TaskTemplateRow,
  goalChanges,
  goalFormFrom,
  rowToTemplate,
  taskFormFrom,
} from '@/lib/planning/templates'
import { EMPTY_TASK_FORM } from '@/lib/tasks/taskForm'

const TODAY = '2026-12-25'
type Of<K> = Extract<TaskTemplate, { kind: K }>
const template = <K extends 'task' | 'goal'>(
  kind: K,
  content: TaskTemplateRow['content'],
) =>
  rowToTemplate({
    id: 'x',
    created_by: 'me',
    kind,
    name: 'Bug report',
    content,
  }) as Of<K>

const bug = template('task', {
  description: 'Steps to repeat it',
  planned_seconds: 5400,
  priority: 'high',
  label_ids: ['bug', 'gone'],
  reminder_offsets: [0, 1440],
  due_in_days: 10,
  due_time: '17:00:00',
})

describe('a task template', () => {
  it('fills in the form, with dates counted from today', () => {
    expect(
      taskFormFrom(bug, EMPTY_TASK_FORM, TODAY, new Set(['bug', 'design'])),
    ).toEqual({
      ...EMPTY_TASK_FORM,
      name: 'Bug report',
      description: 'Steps to repeat it',
      hours: '1',
      minutes: '30',
      priority: 'high',
      labelIds: ['bug'],
      dueOn: '2027-01-04',
      dueTime: '17:00',
      reminderOffsets: [0, 1440],
      recurrence: 'none',
    })
  })

  it('keeps a name already typed, and what a template never holds', () => {
    const form = { ...EMPTY_TASK_FORM, name: 'Login loops', ideaId: 'idea' }
    expect(taskFormFrom(bug, form, TODAY)).toMatchObject({
      name: 'Login loops',
      ideaId: 'idea',
      labelIds: ['bug', 'gone'],
    })
  })

  it('leaves empty what was empty', () => {
    const empty = template('task', {
      description: null,
      planned_seconds: null,
      priority: null,
      label_ids: [],
      reminder_offsets: [],
      due_in_days: null,
      due_time: null,
    })
    expect(
      taskFormFrom(
        empty,
        { ...EMPTY_TASK_FORM, dueOn: '2027-02-01', priority: 'low' },
        TODAY,
      ),
    ).toMatchObject({
      description: '',
      hours: '',
      minutes: '',
      priority: '',
      dueOn: '',
      dueTime: '',
    })
  })

  it('takes nothing on trust', () => {
    expect(
      template('task', { priority: 'huge', label_ids: 'x', due_in_days: '3' })
        .task,
    ).toEqual({
      description: null,
      plannedSeconds: null,
      priority: '',
      labelIds: [],
      reminderOffsets: [],
      dueInDays: null,
      dueTime: null,
    })
  })
})

describe('a Goal template', () => {
  const launch = template('goal', {
    description: 'Get the site online',
    target_in_days: 30,
    tasks: [
      { title: 'Design', subtasks: [{ title: 'Logo' }, { title: 'Colours' }] },
      { title: 'Write', subtasks: [] },
    ],
  })
  const EMPTY = { name: '', description: '', targetDate: '', ideaId: '' }

  it('counts its tasks with their subtasks', () => {
    expect(launch.taskCount).toBe(4)
  })

  it('fills in the form', () => {
    expect(goalFormFrom(launch, EMPTY, TODAY)).toEqual({
      name: 'Bug report',
      description: 'Get the site online',
      targetDate: '2027-01-24',
      ideaId: '',
    })
  })

  it('changes the new Goal only where the form was changed', () => {
    const form = goalFormFrom(launch, EMPTY, TODAY)
    expect(goalChanges(launch, form, TODAY)).toEqual({})
    expect(goalChanges(launch, { ...form, name: 'Other' }, TODAY)).toEqual({})
    expect(
      goalChanges(
        launch,
        { ...form, description: ' ', targetDate: '', ideaId: 'idea' },
        TODAY,
      ),
    ).toEqual({ description: null, targetDate: null, ideaId: 'idea' })
  })
})
