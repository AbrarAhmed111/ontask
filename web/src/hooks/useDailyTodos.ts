import { useCallback, useEffect, useRef, useState } from 'react'
import { useFetchStatus } from '@/hooks/useFetchStatus'
import { useWorkspaceSnapshot } from '@/hooks/useWorkspaceSnapshot'
import { field, isArrayOf, isShape } from '@/lib/cache/validate'
import type { SnapshotDescriptor } from '@/lib/cache/workspaceSnapshots'
import { DailyTodo, addDays, moveInList } from '@/lib/dailyTodos'
import { REALTIME_COALESCE_MS, coalesce } from '@/lib/realtime/coalesce'
import { onResync } from '@/lib/realtime/onResync'
import { createClient } from '@/lib/supabase/client'
import { isMissingFunctionError } from '@/lib/tasks/autoCompletion'

type DailyTodoRow = {
  id: string
  title: string
  todo_date: string
  position: number
  completed_at: string | null
  carried_from: string[]
  task_id: string | null
  // Missing while only the first migration has been applied.
  repeats_daily?: boolean
  created_at: string
}

const NO_TODOS: DailyTodo[] = []
// Kept on the device, so the installed app opens with the list on it.
const DAILY_TODOS: SnapshotDescriptor<DailyTodo[]> = {
  entity: 'daily-todos',
  validate: isArrayOf(
    isShape<DailyTodo>({
      id: field.string,
      title: field.string,
      day: field.string,
      position: field.number,
      completedAt: field.nullableString,
      carriedFrom: field.array,
      taskId: field.nullableString,
      repeats: field.boolean,
      createdAt: field.string,
    }),
  ),
}
const MESSAGES = {
  load: "Couldn't load your Daily Todo.",
  refresh: "Couldn't refresh your Daily Todo. It may be out of date.",
}

const table = () => createClient().from('daily_todos')

// The signed-in person's own todos from today on. Nobody else can read them. A
// change shows at once and is put back if it is refused. Reading them also
// starts the new day in the database, so they are read again when `today`
// changes.
export function useDailyTodos(userId: string | undefined, today: string) {
  const snapshot = useWorkspaceSnapshot<DailyTodo[]>({
    userId,
    scope: 'mine',
    descriptor: DAILY_TODOS,
    initial: NO_TODOS,
  })
  const { data: todos, setData: setTodos, confirm } = snapshot
  const {
    ready,
    error: loadError,
    succeeded,
    failed,
  } = useFetchStatus(snapshot, userId ?? null, MESSAGES)
  // False only while the migration has not been applied.
  const [available, setAvailable] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const clearError = useCallback(() => setError(null), [])

  // Changes are sent one after the other: a todo can be ticked before the
  // database has heard of it. What it answers meanwhile may be from before them,
  // so reading waits until they are in.
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const sending = useRef(0)
  const refetch = useRef<() => void>(() => {})

  useEffect(() => {
    if (!userId) return
    let cancelled = false
    const supabase = createClient()
    let latest = 0
    const fetchTodos = async () => {
      if (sending.current > 0) return
      const request = ++latest
      const { data, error: fetchError } = await supabase.rpc('open_daily_todos')
      if (cancelled || sending.current > 0 || request !== latest) return
      if (fetchError) {
        if (isMissingFunctionError(fetchError)) setAvailable(false)
        return failed()
      }
      setAvailable(true)
      confirm(
        ((data ?? []) as DailyTodoRow[]).map(row => ({
          id: row.id,
          title: row.title,
          day: row.todo_date,
          position: row.position,
          completedAt: row.completed_at,
          carriedFrom: row.carried_from,
          taskId: row.task_id,
          repeats: row.repeats_daily ?? false,
          createdAt: row.created_at,
        })),
      )
      succeeded()
    }
    const soon = coalesce(() => void fetchTodos(), REALTIME_COALESCE_MS)
    refetch.current = soon.run
    soon.run()
    const stopResync = onResync(soon.run)
    const channel = supabase
      .channel(`daily-todos-${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'daily_todos',
          filter: `user_id=eq.${userId}`,
        },
        soon.run,
      )
      // Not tracked: until its migration is applied this table can't be
      // listened to, and that must not look like a lost connection.
      .subscribe()
    return () => {
      cancelled = true
      soon.cancel()
      refetch.current = () => {}
      stopResync()
      void supabase.removeChannel(channel)
    }
  }, [userId, today, confirm, succeeded, failed])

  // The list as it is after every change so far, also those not rendered yet.
  const todosRef = useRef(todos)
  useEffect(() => {
    todosRef.current = todos
  }, [todos])
  const change = (next: (current: DailyTodo[]) => DailyTodo[]) => {
    todosRef.current = next(todosRef.current)
    setTodos(next)
  }

  // Says whether it was saved; `undo` puts back what was there.
  const send = async (
    write: () => PromiseLike<{ error: unknown }>,
    message: string,
    undo: () => void,
  ) => {
    sending.current++
    const turn = queue.current.then(write).then(
      result => !result.error,
      () => false,
    )
    queue.current = turn
    const saved = await turn
    sending.current--
    if (!saved) {
      undo()
      setError(message)
    }
    refetch.current()
    return saved
  }

  const addTodo = (title: string, day: string) => {
    const id = crypto.randomUUID()
    let position = 1
    for (const todo of todosRef.current)
      if (todo.day <= day) position = Math.max(position, todo.position + 1)
    const todo: DailyTodo = {
      id,
      title,
      day,
      position,
      completedAt: null,
      carriedFrom: [],
      taskId: null,
      repeats: false,
      createdAt: new Date().toISOString(),
    }
    change(current => [...current, todo])
    return send(
      () => table().insert({ id, title, todo_date: day, position }),
      `Couldn't add “${title}”.`,
      () => change(current => current.filter(t => t.id !== id)),
    )
  }

  const updateTodo = (
    id: string,
    patch: Partial<
      Pick<DailyTodo, 'title' | 'completedAt' | 'taskId' | 'repeats'>
    >,
    message: string,
  ) => {
    const before = todosRef.current.find(todo => todo.id === id)
    if (!before) return
    const put = (next: Partial<DailyTodo>) =>
      change(current =>
        current.map(todo => (todo.id === id ? { ...todo, ...next } : todo)),
      )
    put(patch)
    void send(
      () =>
        table()
          .update({
            ...(patch.title !== undefined && { title: patch.title }),
            ...(patch.completedAt !== undefined && {
              completed_at: patch.completedAt,
            }),
            ...(patch.taskId !== undefined && { task_id: patch.taskId }),
            ...(patch.repeats !== undefined && {
              repeats_daily: patch.repeats,
            }),
          })
          .eq('id', id),
      message,
      () =>
        put({
          ...(patch.title !== undefined && { title: before.title }),
          ...(patch.completedAt !== undefined && {
            completedAt: before.completedAt,
          }),
          ...(patch.taskId !== undefined && { taskId: before.taskId }),
          ...(patch.repeats !== undefined && { repeats: before.repeats }),
        }),
    )
  }

  const renameTodo = (id: string, title: string) =>
    updateTodo(id, { title }, "Couldn't save that change.")

  const completeTodo = (id: string, done: boolean) =>
    updateTodo(
      id,
      { completedAt: done ? new Date().toISOString() : null },
      done ? "Couldn't mark that as done." : "Couldn't reopen that.",
    )

  const repeatTodo = (id: string, repeats: boolean) =>
    updateTodo(id, { repeats }, "Couldn't save that change.")

  // Finishing the task finishes the todo; the database sees to that.
  const linkTask = (id: string, taskId: string) =>
    updateTodo(id, { taskId }, 'The task was added, but not tied to its todo.')

  const deleteTodo = (id: string) => {
    const before = todosRef.current.find(todo => todo.id === id)
    if (!before) return
    change(current => current.filter(todo => todo.id !== id))
    void send(
      () => table().delete().eq('id', id),
      `Couldn't delete “${before.title}”.`,
      () => change(current => [...current, before]),
    )
  }

  // `list` is what is on screen, in its order before the move.
  const moveTodo = (list: DailyTodo[], from: number, to: number) => {
    if (from === to || !list[from] || !list[to]) return
    const ids = moveInList(list, from, to).map(todo => todo.id)
    const place = (order: Map<string, number>) =>
      change(current =>
        current.map(todo => {
          const position = order.get(todo.id)
          return position === undefined ? todo : { ...todo, position }
        }),
      )
    place(new Map(ids.map((id, index) => [id, index + 1])))
    void send(
      () => createClient().rpc('reorder_daily_todos', { p_ids: ids }),
      "Couldn't save the new order.",
      () => place(new Map(list.map(todo => [todo.id, todo.position]))),
    )
  }

  // Today can become another date by this. The database moves the lists along,
  // and so does this, so nothing jumps from one to the other.
  const changeDayStart = (start: string) =>
    send(
      async () => {
        const result = await createClient().rpc('set_daily_todo_day_start', {
          p_start: start,
        })
        const days = Number(result.data ?? 0)
        if (!result.error && days !== 0)
          change(current =>
            current.map(todo => ({ ...todo, day: addDays(todo.day, days) })),
          )
        return result
      },
      "Couldn't change when your day starts.",
      () => {},
    )

  return {
    todos,
    ready,
    available,
    loadError,
    retry: () => refetch.current(),
    error,
    clearError,
    addTodo,
    renameTodo,
    completeTodo,
    repeatTodo,
    linkTask,
    changeDayStart,
    deleteTodo,
    moveTodo,
  }
}
