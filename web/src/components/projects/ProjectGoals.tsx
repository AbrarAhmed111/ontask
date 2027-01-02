'use client'

import { useState } from 'react'
import { Link } from '@/components/navigation/Link'
import { CirclePlus, Target, X } from 'lucide-react'
import { NewGoalModal } from '@/components/goals/NewGoalModal'
import { GoalLine } from '@/components/projects/ProjectProgress'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { Button } from '@/components/ui/Button'
import { SelectMenu } from '@/components/ui/SelectMenu'
import type { useWorkspaceGoals } from '@/hooks/useWorkspaceGoals'
import { formatDay } from '@/lib/dailyUpdates'
import type { GoalProgress } from '@/types/workspace'

// The Goals of a project, how far each is, and which belong to it.
export function ProjectGoals({
  projectId,
  base,
  store,
  progress,
  canManageGoals,
  today,
}: {
  projectId: string
  // The workspace's address.
  base: string
  store: ReturnType<typeof useWorkspaceGoals>
  progress: GoalProgress[]
  canManageGoals: boolean
  today: string
}) {
  const [creating, setCreating] = useState(false)
  const goals = store.goals.filter(goal => goal.projectId === projectId)
  const shown = goals
    .filter(goal => goal.status !== 'archived')
    .sort(
      (a, b) =>
        Number(a.status === 'completed') - Number(b.status === 'completed') ||
        (a.targetDate ?? '9999').localeCompare(b.targetDate ?? '9999') ||
        a.position - b.position,
    )
  const free = store.goals.filter(
    goal => !goal.projectId && goal.status === 'active',
  )

  return (
    <SettingsCard
      icon={Target}
      title="Goals"
      action={
        canManageGoals ? (
          <div className="flex items-center gap-2">
            {free.length > 0 && (
              <SelectMenu
                label="Add a Goal that exists"
                size="sm"
                className="w-40"
                value=""
                placeholder="Add existing…"
                options={free.map(goal => ({
                  value: goal.id,
                  label: goal.name,
                }))}
                onChange={id => store.updateGoal(id, { projectId })}
              />
            )}
            <Button
              variant="secondary"
              className="px-3 py-1.5"
              onClick={() => setCreating(true)}
            >
              <CirclePlus size={13} /> New
            </Button>
          </div>
        ) : undefined
      }
    >
      {shown.length === 0 ? (
        <p className="px-5 py-8 text-center text-detail leading-5 text-muted">
          {canManageGoals
            ? 'Add Goals: their tasks are what moves the project forward.'
            : 'No Goals in this project yet.'}
        </p>
      ) : (
        <ul className="divide-y divide-line/70 px-5">
          {shown.map(goal => {
            const line = progress.find(item => item.goalId === goal.id)
            const late =
              goal.status === 'active' &&
              Boolean(goal.targetDate && goal.targetDate < today)
            const facts = [
              goal.targetDate &&
                (late
                  ? `Was due ${formatDay(goal.targetDate)}`
                  : `Due ${formatDay(goal.targetDate)}`),
              line?.overdue && `${line.overdue} overdue`,
              line?.blocked && `${line.blocked} blocked`,
            ].filter(Boolean)
            return (
              <GoalLine
                key={goal.id}
                name={
                  <Link
                    href={`${base}?goal=${goal.id}`}
                    className="hover:underline"
                  >
                    {goal.name}
                  </Link>
                }
                status={goal.status}
                total={line?.total ?? 0}
                done={line?.done ?? 0}
                detail={
                  goal.status === 'active' && facts.length > 0 ? (
                    <span
                      className={
                        late || line?.overdue || line?.blocked
                          ? 'text-coral'
                          : ''
                      }
                    >
                      {facts.join(' · ')}
                    </span>
                  ) : undefined
                }
                action={
                  canManageGoals ? (
                    <button
                      type="button"
                      aria-label={`Take ${goal.name} out of this project`}
                      title="Take out of this project"
                      onClick={() =>
                        store.updateGoal(goal.id, { projectId: null })
                      }
                      className="grid h-6 w-6 shrink-0 place-items-center rounded-lg text-muted transition hover:bg-slate-100 hover:text-ink"
                    >
                      <X size={13} />
                    </button>
                  ) : undefined
                }
              />
            )
          })}
        </ul>
      )}
      {creating && (
        <NewGoalModal
          createGoal={store.createGoal}
          updateGoal={store.updateGoal}
          projectId={projectId}
          onClose={() => setCreating(false)}
        />
      )}
    </SettingsCard>
  )
}
