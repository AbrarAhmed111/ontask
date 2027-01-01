import type { SupabaseClient } from '@supabase/supabase-js'
import { readAll } from '@/lib/supabase/readAll'
import {
  TaskCollaboratorRow,
  TaskFocusTotalRow,
  WorkspaceTaskRow,
  attachTaskCollaborators,
  attachTaskFocusTotals,
  rowToTask,
  rowToTaskCollaborator,
} from '@/lib/tasks/workspaceMappers'
import type { WorkspaceTask } from '@/types/workspace'

// One list of a workspace: a Goal's tasks, or (null) the tasks outside Goals.
// `null` as the answer means it could not be read.
type List = string | null
type Waiting = { list: List; answer: (tasks: WorkspaceTask[] | null) => void }
const waiting = new Map<string, Waiting[]>()

// The ids go into the address of the request, which has a limit.
const GOALS_AT_ONCE = 100

async function readLists(
  supabase: SupabaseClient,
  workspaceId: string,
  lists: List[],
): Promise<Map<List, WorkspaceTask[]> | null> {
  const tasksWhere = (goalIds: string[] | null) =>
    readAll<WorkspaceTaskRow>((from, to) => {
      const query = supabase
        .from('workspace_tasks')
        .select('*')
        .eq('workspace_id', workspaceId)
      return (
        goalIds ? query.in('goal_id', goalIds) : query.is('goal_id', null)
      )
        .order('position', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to)
    })
  const goalIds = lists.filter(list => list !== null)
  const groups: (string[] | null)[] = lists.includes(null) ? [null] : []
  for (let i = 0; i < goalIds.length; i += GOALS_AT_ONCE)
    groups.push(goalIds.slice(i, i + GOALS_AT_ONCE))

  const [people, ...taskRows] = await Promise.all([
    readAll<TaskCollaboratorRow>((from, to) =>
      supabase
        .from('task_collaborators')
        .select('*')
        .eq('workspace_id', workspaceId)
        .is('removed_at', null)
        .order('id', { ascending: true })
        .range(from, to),
    ),
    ...groups.map(tasksWhere),
  ])
  if (people.error || taskRows.some(answer => answer.error)) return null

  const tasks = attachTaskCollaborators(
    taskRows.flatMap(answer => answer.data.map(rowToTask)),
    people.data.map(rowToTaskCollaborator),
  )
  // How long each person has worked is shown only on a task more than one
  // person is on, so it is asked for only for the lists that hold one.
  const shared = new Set(
    tasks
      .filter(task => (task.collaborators?.length ?? 0) > 1)
      .map(task => task.goalId),
  )
  const totals = await Promise.all(
    [...shared].map(goalId =>
      supabase.rpc('list_workspace_task_focus_totals', {
        p_workspace_id: workspaceId,
        p_goal_id: goalId,
      }),
    ),
  )
  const complete = attachTaskFocusTotals(
    tasks,
    totals.flatMap(({ data }) => (data ?? []) as TaskFocusTotalRow[]),
  )
  const byList = new Map<List, WorkspaceTask[]>(lists.map(list => [list, []]))
  for (const task of complete) byList.get(task.goalId)?.push(task)
  return byList
}

// The lists asked for at the same moment (every Goal of a page opening, or all
// of them after a change) are read together.
export function loadTaskList(
  supabase: SupabaseClient,
  workspaceId: string,
  list: List,
): Promise<WorkspaceTask[] | null> {
  return new Promise(answer => {
    const queue = waiting.get(workspaceId)
    if (queue) {
      queue.push({ list, answer })
      return
    }
    waiting.set(workspaceId, [{ list, answer }])
    // After every effect of this render has asked.
    queueMicrotask(async () => {
      const asked = waiting.get(workspaceId) ?? []
      waiting.delete(workspaceId)
      const lists = [...new Set(asked.map(one => one.list))]
      const found = await readLists(supabase, workspaceId, lists).catch(
        () => null,
      )
      for (const one of asked) one.answer(found?.get(one.list) ?? null)
    })
  })
}
