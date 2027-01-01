import { FormEvent, useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { deleteRow } from '@/lib/supabase/deleteRow'
import { showDeletedToast } from '@/lib/trash'
import { accessErrorMessage } from '@/lib/access'
import { useWorkspaceSnapshot } from '@/hooks/useWorkspaceSnapshot'
import { useFetchStatus } from '@/hooks/useFetchStatus'
import { SNAPSHOTS } from '@/lib/cache/workspaceSnapshots'
import { markIdeaPlannedFromExecution } from '@/lib/ideas/status'
import type { AuthUser } from '@/hooks/useAuth'
import { Goal, GoalRepository, GoalStatus } from '@/types/workspace'
import { onResync } from '@/lib/realtime/onResync'
import { trackChannelStatus } from '@/lib/realtime/connectionStatus'

type GoalRow = {
  id: string
  workspace_id: string
  idea_id?: string | null
  name: string
  description: string | null
  status: GoalStatus
  created_by: string
  target_date: string | null
  // Absent until the projects migration is applied.
  project_id?: string | null
  position: number
  created_at: string
  updated_at: string
  completed_at: string | null
  archived_at: string | null
}

type GoalRepositoryRow = {
  goal_id: string
  installation_id: number | string
  repository_id: number | string
  repository_full_name: string
  repository_url: string | null
}

function rowToGoalRepository(row: GoalRepositoryRow): GoalRepository {
  return {
    repositoryId: Number(row.repository_id),
    installationId: Number(row.installation_id),
    fullName: row.repository_full_name,
    url: row.repository_url,
  }
}

function rowToGoal(row: GoalRow): Goal {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    ideaId: row.idea_id ?? null,
    name: row.name,
    description: row.description,
    status: row.status,
    createdBy: row.created_by,
    targetDate: row.target_date,
    projectId: row.project_id ?? null,
    position: row.position,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
    archivedAt: row.archived_at,
  }
}

export type GoalFormValues = {
  name: string
  description: string
  targetDate: string
  ideaId?: string
  projectId?: string
}

const NO_GOALS: Goal[] = []

// List + realtime for a workspace's Goals — same postgres_changes pattern as
// useWorkspaceTasks.ts/useWorkspaceActivity.ts. A single Goal's own tasks/
// subtasks are fetched separately by useGoalDetail.ts.
export function useWorkspaceGoals(workspaceId: string, user: AuthUser | null) {
  const userId = user?.id
  // Cached on this device per user AND workspace, shown while the real list is
  // fetched; see useWorkspaceSnapshot.
  const snapshot = useWorkspaceSnapshot<Goal[]>({
    userId,
    workspaceId,
    descriptor: SNAPSHOTS.goals,
    initial: NO_GOALS,
  })
  const { data: goals, setData: setGoals, confirm } = snapshot
  const [actionError, setError] = useState<string | null>(null)
  const fetchKey = userId && workspaceId ? `${userId}|${workspaceId}` : null
  const status = useFetchStatus(snapshot, fetchKey, {
    load: "Couldn't load goals.",
    refresh: "Couldn't refresh goals — you may be seeing an out-of-date list.",
  })
  const { failed: markFailed, succeeded: markSucceeded } = status
  const { ready } = status
  const error = status.error ?? actionError

  useEffect(() => {
    if (!userId || !workspaceId || !fetchKey) return
    let cancelled = false
    const supabase = createClient()

    const fetchGoals = () => {
      Promise.all([
        supabase
          .from('goals')
          .select('*')
          .eq('workspace_id', workspaceId)
          .order('position', { ascending: true }),
        supabase
          .from('goal_repositories')
          .select(
            'goal_id, installation_id, repository_id, repository_full_name, repository_url',
          )
          .eq('workspace_id', workspaceId),
      ]).then(([goalsResult, repositoriesResult]) => {
        if (cancelled) return
        if (goalsResult.error) {
          markFailed()
          return
        }
        // A database without the table yet: goals have no repository to show.
        const repositories = repositoriesResult.error
          ? null
          : new Map(
              ((repositoriesResult.data ?? []) as GoalRepositoryRow[]).map(
                row => [row.goal_id, rowToGoalRepository(row)],
              ),
            )
        confirm(
          ((goalsResult.data ?? []) as GoalRow[]).map(row => {
            const goal = rowToGoal(row)
            return repositories
              ? { ...goal, repository: repositories.get(goal.id) ?? null }
              : goal
          }),
        )
        markSucceeded()
      })
    }

    fetchGoals()

    const stopResync = onResync(() => fetchGoals())

    const channel = supabase
      .channel(`workspace-goals-${workspaceId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'goals',
          filter: `workspace_id=eq.${workspaceId}`,
        },
        payload => {
          if (cancelled) return
          if (payload.eventType === 'DELETE') {
            const deletedId = (payload.old as { id?: string }).id
            if (deletedId)
              setGoals(current => current.filter(g => g.id !== deletedId))
            return
          }
          const incoming = rowToGoal(payload.new as GoalRow)
          setGoals(current => {
            const existing = current.find(g => g.id === incoming.id)
            // The goal row has no repository; keep what was loaded for it.
            const next: Goal = {
              ...incoming,
              repository: existing?.repository,
            }
            return existing
              ? current.map(g => (g.id === incoming.id ? next : g))
              : [...current, next]
          })
        },
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'goal_repositories',
          filter: `workspace_id=eq.${workspaceId}`,
        },
        () => {
          if (!cancelled) fetchGoals()
        },
      )
      .subscribe(trackChannelStatus(`workspace-goals-${workspaceId}`))

    return () => {
      cancelled = true
      stopResync()
      supabase.removeChannel(channel)
    }
  }, [
    userId,
    workspaceId,
    fetchKey,
    confirm,
    setGoals,
    markFailed,
    markSucceeded,
  ])

  const createGoal = (event: FormEvent, form: GoalFormValues) => {
    event.preventDefault()
    if (!userId || !form.name.trim()) return false
    const id = crypto.randomUUID()
    const name = form.name.trim()
    const description = form.description.trim() || null
    const targetDate = form.targetDate || null
    const ideaId = form.ideaId || null
    const projectId = form.projectId || null

    setGoals(current => [
      ...current,
      {
        id,
        workspaceId,
        ideaId,
        name,
        description,
        status: 'active',
        createdBy: userId,
        targetDate,
        projectId,
        position: (current[current.length - 1]?.position ?? 0) + 1000,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        completedAt: null,
        archivedAt: null,
      },
    ])

    const supabase = createClient()
    void supabase
      .from('goals')
      .insert({
        id,
        workspace_id: workspaceId,
        idea_id: ideaId,
        name,
        description,
        created_by: userId,
        target_date: targetDate,
        ...(projectId && { project_id: projectId }),
      })
      .then(({ error: insertError }) => {
        if (insertError) {
          setError(accessErrorMessage(insertError, "Couldn't create the goal."))
          setGoals(current => current.filter(goal => goal.id !== id))
          return
        }
        void markIdeaPlannedFromExecution(supabase, ideaId, workspaceId)
      })

    return true
  }

  const updateGoal = (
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
  ) => {
    if (!userId) return
    const before = goals.find(goal => goal.id === id)
    setGoals(current =>
      current.map(goal => (goal.id === id ? { ...goal, ...update } : goal)),
    )
    const row: Record<string, unknown> = {}
    if (update.name !== undefined) row.name = update.name
    if (update.description !== undefined) row.description = update.description
    if (update.targetDate !== undefined) row.target_date = update.targetDate
    if (update.status !== undefined) row.status = update.status
    if (update.ideaId !== undefined) row.idea_id = update.ideaId
    if (update.projectId !== undefined) row.project_id = update.projectId
    if (Object.keys(row).length === 0) return
    const supabase = createClient()
    void supabase
      .from('goals')
      .update(row)
      .eq('id', id)
      .then(({ error: updateError }) => {
        if (updateError) {
          if (before)
            setGoals(current =>
              current.map(goal => (goal.id === id ? before : goal)),
            )
          setError(accessErrorMessage(updateError, "Couldn't save the goal."))
        } else if (update.ideaId !== undefined)
          void markIdeaPlannedFromExecution(
            supabase,
            update.ideaId,
            workspaceId,
          )
      })
  }

  const setGoalStatus = (id: string, status: GoalStatus) =>
    updateGoal(id, { status })

  const deleteGoal = (id: string) => {
    if (!userId) return
    const removed = goals.find(goal => goal.id === id)
    setGoals(current => current.filter(goal => goal.id !== id))
    void deleteRow('goals', id, "Couldn't delete the goal.").then(
      ({ deleted, problem }) => {
        if (deleted) showDeletedToast('Goal deleted.', id)
        if (!problem) return
        setError(problem)
        if (removed) setGoals(current => [...current, removed])
      },
    )
  }

  return {
    goals,
    ready,
    error,
    createGoal,
    updateGoal,
    setGoalStatus,
    deleteGoal,
  }
}
