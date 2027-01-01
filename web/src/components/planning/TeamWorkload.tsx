'use client'

import { useState } from 'react'
import { ChevronDown, UserRound } from 'lucide-react'
import { personName } from '@/components/planning/PeopleOnTask'
import { TaskPlanMeta } from '@/components/tasks/TaskPlanMeta'
import { Avatar } from '@/components/ui/Avatar'
import type { PersonLoad } from '@/lib/planning/teamLoad'
import { formatHM } from '@/lib/time'
import type { WorkspaceMember } from '@/types/workspace'

const Fact = ({
  value,
  label,
  alert = false,
}: {
  value: string | number
  label: string
  alert?: boolean
}) => (
  <span
    className={`whitespace-nowrap text-xs ${alert ? 'font-semibold text-coral' : 'text-muted'}`}
  >
    <span className="font-bold tabular-nums">{value}</span> {label}
  </span>
)

// Who has how much left to do, to see who is overloaded and who has room.
export function TeamWorkload({
  loads,
  members,
  timeZone,
  now,
  onOpen,
}: {
  loads: PersonLoad[]
  members: WorkspaceMember[]
  timeZone: string
  now: number
  onOpen: (taskId: string) => void
}) {
  const [openId, setOpenId] = useState<string | null>(null)
  const most = Math.max(1, ...loads.map(load => load.seconds))
  return (
    <div>
      <p className="mb-3 max-w-2xl text-xs leading-5 text-muted">
        Planned time that is left on open tasks. A task several people are on is
        shared out between them, and one without a planned time only counts as a
        task.
      </p>
      <ul className="divide-y divide-line/70 overflow-hidden rounded-2xl border border-line bg-panel">
        {loads.map(load => {
          const key = load.userId ?? 'nobody'
          const member = members.find(m => m.userId === load.userId)
          const name = load.userId ? personName(member) : 'Nobody on it'
          const open = openId === key
          return (
            <li key={key}>
              <button
                type="button"
                aria-expanded={open}
                disabled={load.tasks.length === 0}
                onClick={() => setOpenId(open ? null : key)}
                className="flex w-full items-center gap-4 px-4 py-3 text-left transition enabled:hover:bg-slate-50"
              >
                {load.userId ? (
                  <Avatar
                    person={member ?? { fullName: name }}
                    className="h-8 w-8 shrink-0 text-xs"
                  />
                ) : (
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-dashed border-line text-muted">
                    <UserRound size={14} aria-hidden />
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5">
                    <span className="min-w-28 text-[13px] font-semibold text-ink">
                      {name}
                    </span>
                    {load.tasks.length === 0 ? (
                      <span className="text-xs text-muted">Has room</span>
                    ) : (
                      <>
                        <Fact
                          value={load.tasks.length}
                          label={load.tasks.length === 1 ? 'task' : 'tasks'}
                        />
                        {load.soon > 0 && (
                          <Fact value={load.soon} label="due this week" />
                        )}
                        {load.overdue > 0 && (
                          <Fact value={load.overdue} label="overdue" alert />
                        )}
                        {load.unplanned > 0 && (
                          <Fact
                            value={load.unplanned}
                            label="without a planned time"
                          />
                        )}
                      </>
                    )}
                  </span>
                  <span
                    aria-hidden
                    className="mt-2 block h-1.5 overflow-hidden rounded-full bg-slate-100"
                  >
                    <span
                      className="block h-full rounded-full bg-[var(--ws-accent,#375b4b)]"
                      style={{ width: `${(load.seconds / most) * 100}%` }}
                    />
                  </span>
                </span>
                <span className="w-16 shrink-0 text-right text-sm font-bold tabular-nums text-ink">
                  {formatHM(load.seconds)}
                </span>
                <ChevronDown
                  size={15}
                  aria-hidden
                  className={`shrink-0 text-muted transition ${open ? '' : '-rotate-90'} ${load.tasks.length ? '' : 'invisible'}`}
                />
              </button>
              {open && (
                <ul className="border-t border-line/70 bg-slate-50 py-1 pl-16 pr-4">
                  {load.tasks.map(task => (
                    <li
                      key={task.id}
                      className="flex flex-wrap items-center gap-x-3 py-1.5"
                    >
                      <button
                        type="button"
                        onClick={() => onOpen(task.id)}
                        className="min-w-0 truncate text-left text-xs font-semibold text-ink hover:underline"
                      >
                        {task.name}
                      </button>
                      <TaskPlanMeta
                        task={task}
                        timeZone={timeZone}
                        labels={[]}
                        now={now}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
