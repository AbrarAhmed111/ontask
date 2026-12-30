'use client'

import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { AddTodo } from '@/components/daily-todo/AddTodo'
import { TodoList } from '@/components/daily-todo/TodoList'
import { SelectMenu } from '@/components/ui/SelectMenu'
import { Skeleton } from '@/components/ui/Skeleton'
import { useWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import { useDailyTodos } from '@/hooks/useDailyTodos'
import { useDayStart } from '@/hooks/useDayStart'
import { useToday } from '@/hooks/useToday'
import {
  MIDNIGHT,
  boardFor,
  dayStartOptions,
  longDay,
  nextDay,
  timeLabel,
} from '@/lib/dailyTodos'
import { workspaceToday } from '@/lib/dailyUpdates'
import { detectTimezone } from '@/lib/timezones'
import { showErrorToast } from '@/lib/toast'

// Opens the task form with this name in it, and says when the task is saved.
type OpenTaskForm = (name: string, onSaved: (taskId: string) => void) => void

// The whiteboard at the top of the Personal Workspace: what to do today, and
// what is already planned for tomorrow.
export function DailyTodo({ onCreateTask }: { onCreateTask: OpenTaskForm }) {
  const { user, workspace, isPersonal } = useWorkspaceDetail()
  return isPersonal && workspace ? (
    <Board
      userId={user?.id}
      timeZone={workspace.timezone}
      onCreateTask={onCreateTask}
    />
  ) : null
}

function Board({
  userId,
  timeZone,
  onCreateTask,
}: {
  userId: string | undefined
  timeZone: string
  onCreateTask: OpenTaskForm
}) {
  const dayStart = useDayStart(userId)
  const today = useToday(timeZone, dayStart.time)
  const board = useDailyTodos(userId, today)
  const { error, clearError } = board
  useEffect(() => {
    if (!error) return
    showErrorToast(error)
    clearError()
  }, [error, clearError])

  const [isSaving, setIsSaving] = useState(false)

  if (!board.available) return null
  const ready = board.ready && dayStart.settled
  const changeDayStart = async (time: string) => {
    if (time === dayStart.time) return
    setIsSaving(true)
    if (await board.changeDayStart(time)) dayStart.setTime(time)
    setIsSaving(false)
  }
  const createTask = (id: string, name: string) =>
    onCreateTask(name, taskId => board.linkTask(id, taskId))
  // Both came with one migration.
  const repeat = dayStart.available ? board.repeatTodo : undefined
  const lists = boardFor(board.todos, today)
  const done = lists.today.filter(todo => todo.completedAt).length
  // The day is the Personal Workspace's, which may not be the one outside.
  const isElsewhere =
    workspaceToday(detectTimezone()) !== workspaceToday(timeZone)
  const isEmpty = ready && lists.today.length === 0
  // Nothing was ever read, so an empty list would be a lie.
  const isBroken = Boolean(board.loadError) && board.todos.length === 0

  return (
    <section
      aria-labelledby="daily-todo"
      className="rounded-2xl border border-line bg-panel shadow-sm"
    >
      <header className="px-4 pt-5 sm:px-7 sm:pt-6">
        <div className="flex items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted">
              {longDay(today)}
              {dayStart.time !== MIDNIGHT &&
                ` · new day at ${timeLabel(dayStart.time)}`}
              {isElsewhere && ` (${timeZone.replace(/_/g, ' ')})`}
            </p>
            <h2
              id="daily-todo"
              className="mt-0.5 text-2xl font-bold tracking-tight text-ink"
            >
              Daily Todo
            </h2>
          </div>
          {lists.today.length > 0 && (
            <p className="shrink-0 pb-0.5 text-sm tabular-nums text-muted">
              <span className="font-semibold text-ink">{done}</span> of{' '}
              {lists.today.length} done
            </p>
          )}
        </div>
        <p className="mt-1 text-sm text-muted">
          {subtitle(done, lists.today.length)}
        </p>
        <Progress done={done} total={lists.today.length} />
      </header>

      {isBroken ? (
        <div role="alert" className="px-4 py-8 text-center sm:px-7">
          <p className="text-sm text-muted">{board.loadError}</p>
          <button
            type="button"
            onClick={board.retry}
            className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-lg px-4 text-sm font-semibold text-[var(--ws-accent,#375b4b)] hover:bg-slate-50 sm:min-h-9"
          >
            <RefreshCw size={14} aria-hidden /> Try again
          </button>
        </div>
      ) : !ready ? (
        <div role="status" className="space-y-4 px-4 py-6 sm:px-7">
          <span className="sr-only">Loading your Daily Todo…</span>
          {['w-1/2', 'w-1/3', 'w-2/5'].map(width => (
            <div key={width} className="flex items-center gap-3">
              <Skeleton className="h-5 w-5 rounded-full" />
              <Skeleton className={`h-4 ${width}`} />
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="px-2 pb-3 pt-2 sm:px-4">
            {isEmpty ? (
              <p className="px-2 pb-1 pt-4 text-sm text-muted sm:px-3">
                Your board is clear. Write down the first thing.
              </p>
            ) : (
              <TodoList
                label="Today"
                todos={lists.today}
                today={today}
                onComplete={board.completeTodo}
                onRename={board.renameTodo}
                onRepeat={repeat}
                onDelete={board.deleteTodo}
                onCreateTask={createTask}
                onMove={(from, to) => board.moveTodo(lists.today, from, to)}
              />
            )}
            <AddTodo
              label="Add a todo for today"
              placeholder="Add something you want to accomplish today..."
              focusAtFirst={isEmpty}
              onAdd={title => board.addTodo(title, today)}
            />
          </div>

          <section
            aria-labelledby="daily-todo-tomorrow"
            className="rounded-b-2xl border-t border-line/70 bg-slate-50/50 px-2 pb-3 pt-4 sm:px-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-2 sm:px-3">
              <div className="min-w-0">
                <h3
                  id="daily-todo-tomorrow"
                  className="text-sm font-semibold text-ink"
                >
                  Tomorrow
                </h3>
                <p className="mt-0.5 text-xs text-muted">
                  Anything you don&rsquo;t finish today moves here by itself.
                  {repeat && ' Daily todos come back.'}
                </p>
              </div>
              {dayStart.available && (
                <div className="flex items-center gap-2 text-xs text-muted">
                  <span aria-hidden>New day starts at</span>
                  <SelectMenu
                    label="New day starts at"
                    size="sm"
                    className="w-44 max-sm:[&>button]:min-h-11"
                    value={dayStart.time}
                    options={dayStartOptions(dayStart.time)}
                    disabled={isSaving}
                    onChange={time => void changeDayStart(time)}
                  />
                </div>
              )}
            </div>
            {lists.tomorrow.length > 0 && (
              <TodoList
                quiet
                label="Tomorrow"
                todos={lists.tomorrow}
                today={today}
                onRename={board.renameTodo}
                onRepeat={repeat}
                onDelete={board.deleteTodo}
                onCreateTask={createTask}
                onMove={(from, to) => board.moveTodo(lists.tomorrow, from, to)}
              />
            )}
            <AddTodo
              quiet
              label="Add a todo for tomorrow"
              placeholder="Plan something for tomorrow..."
              onAdd={title => board.addTodo(title, nextDay(today))}
            />
          </section>
        </>
      )}
    </section>
  )
}

function subtitle(done: number, total: number) {
  if (total === 0) return 'What would make today a good day?'
  if (done === total) return 'All done. Enjoy the rest of your day.'
  if (done === 0) return 'One thing at a time.'
  return total - done === 1 ? 'Just one more to go.' : 'Good going. Keep at it.'
}

function Progress({ done, total }: { done: number; total: number }) {
  return (
    <div
      role="progressbar"
      aria-label="Done today"
      aria-valuemin={0}
      aria-valuemax={Math.max(total, 1)}
      aria-valuenow={done}
      aria-valuetext={`${done} of ${total} done`}
      className="mt-4 h-1.5 overflow-hidden rounded-full bg-slate-100"
    >
      <div
        className="h-full rounded-full bg-[var(--ws-accent,#375b4b)] transition-[width] duration-500 ease-out motion-reduce:transition-none"
        style={{ width: `${total ? (done / total) * 100 : 0}%` }}
      />
    </div>
  )
}
