'use client'

import { ComponentProps, ReactNode, Ref } from 'react'
import { Link } from '@/components/navigation/Link'
import { Check, Link2, ListTree, Pause, Pencil, Play } from 'lucide-react'
import { NO_DRAG } from '@/components/planning/dragAndDrop'
import { TaskTouchRow } from '@/components/planning/TaskTouchRow'
import { contextOf } from '@/components/planning/useMyTasks'
import { TaskPlanMeta } from '@/components/tasks/TaskPlanMeta'
import type { SheetAction } from '@/components/ui/ActionSheet'
import { useIsPhone } from '@/hooks/useIsPhone'
import { useOpenPage } from '@/hooks/useOpenPage'
import {
  BoardColumn,
  moveFor,
  nameList,
  timerButton,
} from '@/lib/planning/board'
import type { MyTask, MyTaskWorkspace } from '@/lib/planning/myWork'
import { formatTime } from '@/lib/time'
import { getWorkspaceTheme } from '@/lib/workspaceThemes'
import type { WorkspaceTask } from '@/types/workspace'

export function WorkspaceName({
  workspace,
}: {
  workspace: Pick<MyTaskWorkspace, 'name' | 'accent'>
}) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <span
        aria-hidden
        className="h-2 w-2 shrink-0 rounded-full"
        style={{ backgroundColor: getWorkspaceTheme(workspace.accent).strong }}
      />
      <span className="truncate">{workspace.name}</span>
    </span>
  )
}

export const ICON_BUTTON =
  'grid h-8 w-8 shrink-0 place-items-center rounded-lg transition hover:bg-slate-100'

// Open, in its menu, goes to the page of the task.
function LinkedTouchRow({
  href,
  ...row
}: Omit<ComponentProps<typeof TaskTouchRow>, 'onOpen'> & { href: string }) {
  const openPage = useOpenPage()
  return <TaskTouchRow {...row} onOpen={() => openPage(href)} />
}

// One of the person's own tasks, from any workspace: where it is, how pressing
// it is, and the things to do with it. Its name opens it in its workspace.
export function MyTaskRow({
  item,
  userId,
  now,
  liveSeconds,
  showWorkspace = true,
  actions,
  touchActions,
  dragRef,
  dragging = false,
  onToggleTimer,
  onFinish,
  onMove,
  onEdit,
}: {
  item: MyTask
  userId: string
  now: number
  liveSeconds: number | null
  // False under a heading that already names the workspace.
  showWorkspace?: boolean
  // More buttons, before the usual ones.
  actions?: ReactNode
  // The same, for the menu of a row that is held down on a phone.
  touchActions?: SheetAction[]
  // Set where a row can be dragged, by anything but its buttons. Not on a phone,
  // where holding it opens its menu.
  dragRef?: Ref<HTMLLIElement>
  dragging?: boolean
  onToggleTimer: (task: WorkspaceTask, to: 'start' | 'pause') => void
  onFinish: (item: MyTask) => void
  onMove: (item: MyTask, column: BoardColumn) => void
  onEdit: (item: MyTask) => void
}) {
  const { task, workspace } = item
  const isPhone = useIsPhone()
  const href = `/workspaces/${workspace.slug}/tasks?task=${task.id}`
  const context = contextOf(item, userId)
  const timer = timerButton(task, context)
  const finish = moveFor(task, 'done', context)
  const refused = finish && 'refused' in finish ? finish.refused : undefined
  const path = [item.goalName, item.parentName].filter(Boolean).join(' › ')
  const seconds =
    liveSeconds ?? (task.workedSeconds > 0 ? task.workedSeconds : null)

  const card = `flex items-start gap-2.5 rounded-xl border bg-panel p-3 shadow-sm ${
    liveSeconds !== null ? 'border-sage' : 'border-line'
  }`
  const content = (
    <>
      <button
        type="button"
        {...NO_DRAG}
        onClick={() => onFinish(item)}
        aria-disabled={refused !== undefined || undefined}
        aria-label={`Finish ${task.name}`}
        title={refused ?? 'Finish'}
        className={`group/finish mt-px grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 transition ${
          refused
            ? 'border-line'
            : 'border-sage hover:border-[var(--ws-accent,#375b4b)] hover:bg-[var(--ws-accent,#375b4b)]'
        }`}
      >
        <Check
          size={11}
          strokeWidth={3}
          aria-hidden
          className={
            refused
              ? 'hidden'
              : 'text-on-accent opacity-0 transition group-hover/finish:opacity-100 group-focus-visible/finish:text-[var(--ws-accent,#375b4b)] group-focus-visible/finish:opacity-100'
          }
        />
      </button>

      <div className="min-w-0 flex-1">
        <Link
          href={href}
          // The browser would drag the address instead of the row.
          draggable={false}
          className="break-words text-sm font-bold leading-snug text-ink underline-offset-2 hover:underline"
        >
          {task.name}
        </Link>
        {(showWorkspace || path) && (
          <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-detail text-muted">
            {showWorkspace && <WorkspaceName workspace={workspace} />}
            {showWorkspace && path && <span aria-hidden>·</span>}
            {path && (
              <span title={path} className="min-w-0 truncate">
                {path}
              </span>
            )}
          </p>
        )}
        <div className="mt-2 space-y-1.5 empty:hidden">
          <TaskPlanMeta
            task={task}
            timeZone={workspace.timezone}
            labels={item.labels}
            now={now}
          />
          {task.status === 'blocked' && (
            <p className="text-detail font-semibold text-coral">Blocked</p>
          )}
          {item.waitingOn.length > 0 && (
            <p className="flex items-start gap-1 text-detail font-semibold text-coral">
              <Link2 size={12} className="mt-px shrink-0" aria-hidden />
              <span className="line-clamp-2">
                Waiting on {nameList(context.waitingOn)}
              </span>
            </p>
          )}
          {item.subtasks > 0 && (
            <p className="flex items-center gap-1 text-detail font-semibold text-muted">
              <ListTree size={12} aria-hidden />
              {item.subtasks - item.openSubtasks} of {item.subtasks} subtasks
              done
            </p>
          )}
        </div>
      </div>

      <div
        {...NO_DRAG}
        className="-my-1 -mr-1 flex shrink-0 cursor-auto items-center"
      >
        {seconds !== null && (
          <span className="mr-1 hidden font-mono text-detail tabular-nums text-muted sm:inline">
            {formatTime(seconds, liveSeconds === null)}
          </span>
        )}
        {actions}
        {timer && (
          <button
            type="button"
            onClick={() => onToggleTimer(task, timer)}
            aria-label={`${timer === 'pause' ? 'Pause' : 'Start'} ${task.name}`}
            title={timer === 'pause' ? 'Pause' : 'Start'}
            className={`${ICON_BUTTON} ${
              timer === 'pause'
                ? 'text-coral'
                : 'text-[var(--ws-accent,#375b4b)]'
            }`}
          >
            {timer === 'pause' ? (
              <Pause size={14} fill="currentColor" />
            ) : (
              <Play size={14} fill="currentColor" />
            )}
          </button>
        )}
        <button
          type="button"
          onClick={() => onEdit(item)}
          aria-label={`Edit ${task.name}`}
          title="Edit"
          className={`${ICON_BUTTON} text-muted hover:text-ink`}
        >
          <Pencil size={14} />
        </button>
      </div>
    </>
  )

  if (isPhone)
    return (
      <li>
        <LinkedTouchRow
          href={href}
          task={task}
          context={context}
          onToggleTimer={onToggleTimer}
          onMove={column => onMove(item, column)}
          onEdit={() => onEdit(item)}
          extra={touchActions}
          className="rounded-xl"
        >
          <div className={card}>{content}</div>
        </LinkedTouchRow>
      </li>
    )
  return (
    <li
      ref={dragRef}
      className={`${card} ${dragRef ? 'cursor-grab' : ''} ${dragging ? 'opacity-40' : ''}`}
    >
      {content}
    </li>
  )
}
