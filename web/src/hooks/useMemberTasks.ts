import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { onResync } from '@/lib/realtime/onResync'
import { compareDue } from '@/lib/tasks/planning'
import { WorkspaceTaskRow, rowToTask } from '@/lib/tasks/workspaceMappers'
import type { WorkspaceTask, WorkspaceTaskStatus } from '@/types/workspace'

const OPEN: WorkspaceTaskStatus[] = ['queued', 'working', 'paused', 'blocked']
// Ids go in the URL, which may not grow without end.
const IDS_AT_ONCE = 100

export type MemberTask = {
  task: WorkspaceTask
  // How far their own part of it is.
  part: WorkspaceTaskStatus
  goalName: string | null
}

const chunks = <T>(list: T[]): T[][] =>
  Array.from({ length: Math.ceil(list.length / IDS_AT_ONCE) }, (_, i) =>
    list.slice(i * IDS_AT_ONCE, (i + 1) * IDS_AT_ONCE),
  )

// The open tasks this person is on in one workspace, by due date. The same ones
// as on their own My Work page: not those of a goal that is over.
export async function fetchMemberTasks(
  workspaceId: string,
  userId: string,
): Promise<MemberTask[] | null> {
  const supabase = createClient()
  const { data: parts, error } = await supabase
    .from('task_collaborators')
    .select('task_id, participation_status')
    .eq('workspace_id', workspaceId)
    .eq('user_id', userId)
    .is('removed_at', null)
    .in('participation_status', OPEN)
  if (error) return null
  const partOf = new Map(
    (
      (parts ?? []) as {
        task_id: string
        participation_status: WorkspaceTaskStatus
      }[]
    ).map(part => [part.task_id, part.participation_status]),
  )
  const found = await Promise.all(
    chunks([...partOf.keys()]).map(ids =>
      supabase
        .from('workspace_tasks')
        .select('*')
        .in('id', ids)
        .in('status', OPEN),
    ),
  )
  if (found.some(answer => answer.error)) return null
  const tasks = found.flatMap(answer =>
    ((answer.data ?? []) as WorkspaceTaskRow[]).map(rowToTask),
  )

  const goalIds = [...new Set(tasks.flatMap(task => task.goalId ?? []))]
  const goals = await Promise.all(
    chunks(goalIds).map(ids =>
      supabase.from('goals').select('id, name, status').in('id', ids),
    ),
  )
  if (goals.some(answer => answer.error)) return null
  const goalOf = new Map(
    goals
      .flatMap(
        answer =>
          (answer.data ?? []) as { id: string; name: string; status: string }[],
      )
      .map(goal => [goal.id, goal]),
  )

  return tasks
    .filter(
      task => !task.goalId || goalOf.get(task.goalId)?.status === 'active',
    )
    .sort(compareDue)
    .map(task => ({
      task,
      // A blocker is on the whole task, so on everybody's part of it.
      part:
        task.status === 'blocked'
          ? task.status
          : (partOf.get(task.id) ?? task.status),
      goalName: task.goalId ? (goalOf.get(task.goalId)?.name ?? null) : null,
    }))
}

export function useMemberTasks(workspaceId: string, userId: string) {
  const [tasks, setTasks] = useState<MemberTask[] | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    const load = () =>
      void fetchMemberTasks(workspaceId, userId).then(found => {
        if (cancelled) return
        setFailed(found === null)
        if (found) setTasks(found)
      })
    load()
    const stopResync = onResync(load)
    return () => {
      cancelled = true
      stopResync()
    }
  }, [workspaceId, userId])

  return { tasks, failed }
}
