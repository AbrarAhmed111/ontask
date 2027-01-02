import type { AnswerTask, Proposal } from '@/lib/ai/answer'
import { accessErrorMessage } from '@/lib/access'
import { timerErrorMessage } from '@/hooks/useWorkspaceTaskActions'
import { createClient } from '@/lib/supabase/client'

// Saves what Ask OnTask proposed, once the person has pressed the button. It
// goes the way every other change goes, with their own session, so the database
// decides what they may do.

export type Outcome =
  // The task it made or changed.
  | { done: { id: string; name: string } }
  // Somebody changed the task since: what the card has to show now.
  | { changed: Proposal }
  | { error: string }

const GONE = 'This task is no longer there.'
const same = (a: string[], b: string[]) =>
  a.length === b.length && a.every(id => b.includes(id))
// The database gives seconds as well.
const clock = (time: string | null) => time?.slice(0, 5) ?? null
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

// `newId`: the id of a new task. The same one for every try, so that a try whose
// answer got lost does not add it twice.
export async function saveProposal(
  proposal: Proposal,
  {
    workspaceId,
    userId,
    newId,
  }: { workspaceId: string; userId: string; newId: string },
): Promise<Outcome> {
  const supabase = createClient()
  if (proposal.kind === 'add_task') {
    const title = proposal.title.trim()
    if (!title) return { error: 'The task needs a name.' }
    const { error } = await supabase.rpc(
      'create_workspace_task_with_collaborators',
      {
        p_id: newId,
        p_workspace_id: workspaceId,
        p_parent_task_id: null,
        p_goal_id: proposal.goalId,
        p_idea_id: null,
        p_title: title,
        p_description: null,
        p_planned_seconds: null,
        p_progress_label: null,
        p_progress_percentage: null,
        p_user_ids: proposal.people,
        p_priority: proposal.priority,
        p_label_ids: [],
        p_due_on: proposal.dueOn,
        p_due_time: proposal.dueOn ? proposal.dueTime : null,
        p_reminder_offsets: proposal.dueOn && proposal.remind ? [0] : [],
        p_recurrence: 'none',
      },
    )
    // 23505: it was added by the try before this one.
    if (error && error.code !== '23505')
      return { error: accessErrorMessage(error, 'Couldn’t add the task.') }
    return { done: { id: newId, name: title } }
  }

  const now = await readTask(proposal.task.id)
  if ('error' in now) return now
  const { task, finished } = now
  const done = { done: { id: task.id, name: task.title } }
  if (!task.open) return { error: 'This task is finished already.' }

  switch (proposal.kind) {
    case 'change_date': {
      if (
        task.dueOn !== proposal.task.dueOn ||
        clock(task.dueTime) !== clock(proposal.task.dueTime)
      )
        return { changed: { ...proposal, task } }
      const { data, error } = await supabase
        .from('workspace_tasks')
        .update({
          due_on: proposal.dueOn,
          ...(proposal.dueTime ? { due_time: proposal.dueTime } : {}),
        })
        .eq('id', task.id)
        .select('id')
      if (error || data.length === 0)
        return {
          error: accessErrorMessage(
            error ?? { code: '42501', message: 'not allowed' },
            'Couldn’t change the date.',
          ),
        }
      return done
    }
    case 'assign': {
      if (!same(task.people, proposal.task.people)) {
        // The same change, to those who are on it now.
        const before = proposal.task.people
        const added = proposal.people.filter(id => !before.includes(id))
        const people = [
          ...task.people.filter(
            id => !before.includes(id) || proposal.people.includes(id),
          ),
          ...added.filter(id => !task.people.includes(id)),
        ]
        return { changed: { ...proposal, task, people } }
      }
      const { error } = await supabase.rpc('set_workspace_task_collaborators', {
        p_task_id: task.id,
        // It takes the whole list. Who has finished their part is not on the card
        // and stays.
        p_user_ids: [...new Set([...finished, ...proposal.people])],
      })
      if (error)
        return {
          error: accessErrorMessage(
            error,
            error.message
              ? sentence(error.message)
              : 'Couldn’t change who is on it.',
          ),
        }
      return done
    }
    case 'finish': {
      if (task.status === 'blocked')
        return {
          error:
            'This task is blocked. Its blocker has to be resolved before it can be finished.',
        }
      if (finished.includes(userId))
        return { error: 'You have finished your part of it already.' }
      if (!same(task.people, proposal.task.people))
        return { changed: { ...proposal, task } }
      const { error } = await supabase.rpc('complete_workspace_task', {
        p_task_id: task.id,
        p_skip: false,
      })
      if (error)
        return { error: timerErrorMessage(error, 'Couldn’t mark it as done.') }
      return done
    }
  }
}

// The task as it is now. Its people are those who still have something to do on
// it, as in the facts of the answer (ask_facts).
async function readTask(
  id: string,
): Promise<{ task: AnswerTask; finished: string[] } | { error: string }> {
  const supabase = createClient()
  const [{ data, error }, collaborators] = await Promise.all([
    supabase
      .from('workspace_tasks')
      .select('id, title, status, priority, due_on, due_time, assigned_to')
      .eq('id', id)
      .maybeSingle(),
    supabase
      .from('task_collaborators')
      .select('user_id, participation_status')
      .eq('task_id', id)
      .is('removed_at', null),
  ])
  if (error || collaborators.error)
    return {
      error: 'Couldn’t reach OnTask. Check your connection and try again.',
    }
  if (!data) return { error: GONE }
  const row = data as {
    id: string
    title: string
    status: AnswerTask['status']
    priority: AnswerTask['priority']
    due_on: string | null
    due_time: string | null
    assigned_to: string | null
  }
  const on = collaborators.data as {
    user_id: string
    participation_status: string
  }[]
  const isDone = (c: (typeof on)[number]) =>
    ['completed', 'skipped'].includes(c.participation_status)
  const people = on.filter(c => !isDone(c)).map(c => c.user_id)
  if (on.length === 0 && row.assigned_to) people.push(row.assigned_to)
  return {
    task: {
      id: row.id,
      title: row.title,
      status: row.status,
      open: row.status !== 'completed' && row.status !== 'skipped',
      priority: row.priority,
      dueOn: row.due_on,
      dueTime: row.due_time,
      people,
    },
    finished: on.filter(isDone).map(c => c.user_id),
  }
}
