import { useEffect, useRef, useState } from 'react'
import { Archive, CirclePlus, Target } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { Skeleton } from '@/components/ui/Skeleton'
import { GoalCard } from '@/components/goals/GoalCard'
import { useAnyGoalFocus } from '@/components/workspaces/FocusedGoalContext'
import { useAnyTaskFocus } from '@/components/workspaces/FocusedTaskContext'
import { useCan } from '@/components/workspaces/WorkspaceDetailContext'
import { tourAnchor } from '@/lib/tourAnchors'
import { Goal, Idea, WorkspaceMember, WorkspaceTask } from '@/types/workspace'
import type { AuthUser } from '@/hooks/useAuth'

const AT_FIRST = 5

export function WorkspaceGoalsSection({
  ready,
  error,
  goals,
  workspaceId,
  isPersonal,
  soundEnabled,
  user,
  members,
  updateGoal,
  setGoalStatus,
  deleteGoal,
  onAddGoal,
  ideas,
}: {
  ready: boolean
  error?: string | null
  goals: Goal[]
  workspaceId: string
  // Which kind of workspace these goals are in — a personal one has nobody to
  // assign a goal's tasks to. Passed down to each GoalCard.
  isPersonal: boolean
  // The user's completion-sound preference, applied to every goal task's
  // "finished" alarm.
  soundEnabled: boolean
  user: AuthUser | null
  members: WorkspaceMember[]
  updateGoal: (
    id: string,
    update: Partial<
      Pick<
        Goal,
        | 'name'
        | 'description'
        | 'targetDate'
        | 'status'
        | 'ideaId'
        | 'projectId'
      >
    >,
  ) => void
  setGoalStatus: (id: string, status: Goal['status']) => void
  deleteGoal?: (id: string) => void
  onAddGoal: () => void
  ideas?: Idea[]
}) {
  const canManage = useCan()('manage_goals')
  const [showArchived, setShowArchived] = useState(false)
  // A link to a Goal shows the list it is in, once; the card opens itself.
  const focus = useAnyGoalFocus()
  const handledFocus = useRef<typeof focus>(null)
  useEffect(() => {
    if (!focus || handledFocus.current === focus) return
    const goal = goals.find(g => g.id === focus.id)
    if (!goal) return
    handledFocus.current = focus
    setShowArchived(goal.status === 'archived')
  }, [focus, goals])
  // A linked task can be in any of them.
  const taskFocus = useAnyTaskFocus()
  const [showsAll, setShowsAll] = useState(false)
  const isCut = !showsAll && !focus && !taskFocus && goals.length > AT_FIRST + 1
  const shown = isCut ? AT_FIRST : Infinity
  const archivedCount = goals.filter(goal => goal.status === 'archived').length
  const visibleGoals = goals.filter(goal =>
    showArchived ? goal.status === 'archived' : goal.status !== 'archived',
  )

  return (
    <div {...tourAnchor('goals')}>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-base font-bold tracking-tight text-ink">Goals</h2>
        <div className="flex items-center gap-3">
          {(archivedCount > 0 || showArchived) && (
            <button
              type="button"
              onClick={() => setShowArchived(open => !open)}
              className="flex min-h-9 items-center gap-1.5 text-xs font-semibold text-muted transition hover:text-ink"
            >
              <Archive size={12} />
              {showArchived ? 'Show active' : `${archivedCount} archived`}
            </button>
          )}
          {canManage && (
            <Button variant="secondary" onClick={onAddGoal}>
              <CirclePlus size={15} /> New goal
            </Button>
          )}
        </div>
      </div>

      {ready && error && <ErrorBanner className="mb-4">{error}</ErrorBanner>}

      {!ready ? (
        <div className="space-y-3">
          <Skeleton className="h-12 rounded-xl" />
          <Skeleton className="h-12 rounded-xl" />
        </div>
      ) : visibleGoals.length === 0 ? (
        <EmptyState
          icon={Target}
          title={showArchived ? 'No archived goals' : 'No goals yet'}
        >
          {showArchived ? (
            <div className="mt-2">
              <Button
                variant="secondary"
                className="text-xs"
                onClick={() => setShowArchived(false)}
              >
                Show active goals
              </Button>
            </div>
          ) : (
            'Goals group related tasks and subtasks toward a bigger outcome — create one when work needs more structure than a single task.'
          )}
        </EmptyState>
      ) : (
        <div className="divide-y divide-line/70 overflow-clip rounded-xl border border-line bg-panel">
          {visibleGoals.map((goal, index) => (
            <GoalCard
              key={goal.id}
              isHidden={index >= shown}
              goal={goal}
              workspaceId={workspaceId}
              isPersonal={isPersonal}
              soundEnabled={soundEnabled}
              user={user}
              members={members}
              updateGoal={updateGoal}
              setGoalStatus={setGoalStatus}
              deleteGoal={deleteGoal}
              ideas={ideas}
            />
          ))}
          {visibleGoals.length > shown && (
            <button
              type="button"
              onClick={() => setShowsAll(true)}
              className="min-h-11 w-full px-3 text-xs font-semibold text-muted transition hover:bg-slate-50 hover:text-ink"
            >
              Show all {visibleGoals.length} goals
            </button>
          )}
        </div>
      )}
    </div>
  )
}
