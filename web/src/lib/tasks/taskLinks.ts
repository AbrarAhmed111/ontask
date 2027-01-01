import type { SupabaseClient } from '@supabase/supabase-js'
import {
  TaskDependencyRow,
  rowToDependency,
  type LinkedTask,
} from '@/lib/goals/dependencies'
import { onResync } from '@/lib/realtime/onResync'
import { readAll } from '@/lib/supabase/readAll'
import { watchTasks } from '@/lib/tasks/taskFeed'
import type { TaskDependency } from '@/types/workspace'

// Which tasks of a workspace wait for which, with the name and state of every
// task in such a link: the other end can be in another Goal, or in none, so a
// list cannot look it up among its own tasks. Read once per workspace and
// shared by every list on the page.

export type TaskLinks = {
  ready: boolean
  failed: boolean
  links: TaskDependency[]
  tasks: Map<string, LinkedTask>
}

export const NO_LINKS: TaskLinks = {
  ready: false,
  failed: false,
  links: [],
  tasks: new Map(),
}

type Row = Pick<LinkedTask, 'id' | 'status'> & {
  title: string
  goal_id: string | null
}
const IDS_AT_ONCE = 100
const toLinked = (row: Row): LinkedTask => ({
  id: row.id,
  name: row.title,
  status: row.status,
  goalId: row.goal_id,
})

type Store = {
  value: TaskLinks
  listeners: Set<() => void>
  stop: () => void
}
const stores = new Map<string, Store>()

function openStore(supabase: SupabaseClient, workspaceId: string): Store {
  let closed = false
  let latest = 0
  const store: Store = {
    value: NO_LINKS,
    listeners: new Set(),
    stop: () => {},
  }
  const set = (value: TaskLinks) => {
    store.value = value
    store.listeners.forEach(listener => listener())
  }

  const read = async () => {
    const request = ++latest
    const rows = await readAll<TaskDependencyRow>((from, to) =>
      supabase
        .from('task_dependencies')
        .select('*')
        .eq('workspace_id', workspaceId)
        .order('id', { ascending: true })
        .range(from, to),
    )
    const links = rows.data.map(rowToDependency)
    const ids = [
      ...new Set(links.flatMap(l => [l.blockingTaskId, l.blockedTaskId])),
    ]
    const answers = await Promise.all(
      Array.from({ length: Math.ceil(ids.length / IDS_AT_ONCE) }, (_, i) =>
        supabase
          .from('workspace_tasks')
          .select('id, title, status, goal_id')
          .in('id', ids.slice(i * IDS_AT_ONCE, (i + 1) * IDS_AT_ONCE)),
      ),
    )
    if (closed || request !== latest) return
    if (rows.error || answers.some(answer => answer.error)) {
      set({ ...store.value, ready: true, failed: true })
      return
    }
    const tasks = answers.flatMap(answer =>
      ((answer.data ?? []) as Row[]).map(toLinked),
    )
    set({
      ready: true,
      failed: false,
      links,
      tasks: new Map(tasks.map(task => [task.id, task])),
    })
  }

  void read()
  const stopResync = onResync(() => void read())
  const stopWatching = watchTasks(supabase, workspaceId, {
    onLinks: () => void read(),
    onTask: change => {
      const row = change.new as Partial<Row>
      if (change.eventType === 'DELETE' || !row.id) return
      const known = store.value.tasks.get(row.id)
      if (!known) return
      const next = toLinked(row as Row)
      if (next.status === known.status && next.name === known.name) return
      set({
        ...store.value,
        tasks: new Map(store.value.tasks).set(next.id, next),
      })
    },
  })
  store.stop = () => {
    closed = true
    stopResync()
    stopWatching()
  }
  return store
}

export function watchTaskLinks(
  supabase: SupabaseClient,
  workspaceId: string,
  listener: () => void,
): () => void {
  let store = stores.get(workspaceId)
  if (!store) {
    store = openStore(supabase, workspaceId)
    stores.set(workspaceId, store)
  }
  const mine = store
  mine.listeners.add(listener)
  return () => {
    mine.listeners.delete(listener)
    if (mine.listeners.size > 0 || stores.get(workspaceId) !== mine) return
    stores.delete(workspaceId)
    mine.stop()
  }
}

export const taskLinksOf = (workspaceId: string): TaskLinks =>
  stores.get(workspaceId)?.value ?? NO_LINKS

// For tests: each starts with nothing read.
export const forgetTaskLinks = () => stores.clear()
