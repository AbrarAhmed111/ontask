'use client'

import { useCallback, useEffect, useRef } from 'react'
import { useFetchStatus } from '@/hooks/useFetchStatus'
import { useWorkspaceSnapshot } from '@/hooks/useWorkspaceSnapshot'
import type { AuthUser } from '@/hooks/useAuth'
import { ACCESS_LOST, accessErrorMessage } from '@/lib/access'
import { SNAPSHOTS } from '@/lib/cache/workspaceSnapshots'
import {
  GoalProgressRow,
  ProjectList,
  ProjectMemberRow,
  ProjectRow,
  rowToGoalProgress,
  rowToProject,
  rowToProjectMember,
} from '@/lib/projects/projects'
import { coalesce } from '@/lib/realtime/coalesce'
import { trackChannelStatus } from '@/lib/realtime/connectionStatus'
import { onResync } from '@/lib/realtime/onResync'
import { createClient } from '@/lib/supabase/client'
import { deleteRow } from '@/lib/supabase/deleteRow'
import type { Project, ProjectStatus } from '@/types/workspace'

export type Outcome = { success: true } | { success: false; error: string }

export type ProjectValues = {
  name: string
  description: string | null
  clientName: string | null
  status: ProjectStatus
  startOn: string | null
  dueOn: string | null
  isPrivate: boolean
}

const EMPTY: ProjectList = { projects: [], members: [], progress: [] }
// Every task that starts, stops or finishes moves a project. One read a few
// seconds apart is plenty for a percentage.
const REFRESH_MS = 2000

const toRow = (values: Partial<ProjectValues>) => ({
  ...(values.name !== undefined && { name: values.name }),
  ...(values.description !== undefined && { description: values.description }),
  ...(values.clientName !== undefined && { client_name: values.clientName }),
  ...(values.status !== undefined && { status: values.status }),
  ...(values.startOn !== undefined && { start_on: values.startOn }),
  ...(values.dueOn !== undefined && { due_on: values.dueOn }),
  ...(values.isPrivate !== undefined && { is_private: values.isPrivate }),
})

// The projects of a workspace this person may see, who is on them, and how far
// each of their Goals is.
export function useProjects(workspaceId: string, user: AuthUser | null) {
  const userId = user?.id
  const snapshot = useWorkspaceSnapshot<ProjectList>({
    userId,
    workspaceId,
    descriptor: SNAPSHOTS.projects,
    initial: EMPTY,
  })
  const { data, setData, confirm } = snapshot
  const fetchKey = userId && workspaceId ? `${userId}|${workspaceId}` : null
  const { ready, error, failed, succeeded } = useFetchStatus(
    snapshot,
    fetchKey,
    {
      load: "Couldn't load projects.",
      refresh:
        "Couldn't refresh projects — you may be seeing an out-of-date list.",
    },
  )
  const reload = useRef<() => Promise<void>>(async () => {})

  useEffect(() => {
    if (!fetchKey) return
    let cancelled = false
    const supabase = createClient()

    let latest = 0
    const load = async () => {
      const request = ++latest
      const [projects, members, progress] = await Promise.all([
        supabase.from('projects').select('*').eq('workspace_id', workspaceId),
        supabase
          .from('project_members')
          .select('project_id, user_id, role, is_lead')
          .eq('workspace_id', workspaceId)
          .order('added_at', { ascending: true }),
        supabase.rpc('list_project_goal_progress', {
          p_workspace_id: workspaceId,
        }),
      ])
      if (cancelled || request !== latest) return
      if (projects.error || members.error || progress.error) {
        failed()
        return
      }
      confirm({
        projects: ((projects.data ?? []) as ProjectRow[]).map(rowToProject),
        members: ((members.data ?? []) as ProjectMemberRow[]).map(
          rowToProjectMember,
        ),
        progress: ((progress.data ?? []) as GoalProgressRow[]).map(
          rowToGoalProgress,
        ),
      })
      succeeded()
    }
    reload.current = load
    void load()

    const refresh = coalesce(() => void load(), REFRESH_MS)
    const stopResync = onResync(() => refresh.run())
    const channel = supabase
      .channel(`workspace-projects-${workspaceId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'projects',
          filter: `workspace_id=eq.${workspaceId}`,
        },
        () => refresh.run(),
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'project_members',
          filter: `workspace_id=eq.${workspaceId}`,
        },
        () => refresh.run(),
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'goals',
          filter: `workspace_id=eq.${workspaceId}`,
        },
        () => refresh.run(),
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'workspace_tasks',
          filter: `workspace_id=eq.${workspaceId}`,
        },
        () => refresh.run(),
      )
      .subscribe(trackChannelStatus(`workspace-projects-${workspaceId}`))

    return () => {
      cancelled = true
      refresh.cancel()
      stopResync()
      void supabase.removeChannel(channel)
    }
  }, [fetchKey, workspaceId, confirm, failed, succeeded])

  const create = async (
    values: ProjectValues,
  ): Promise<
    { success: true; id: string } | { success: false; error: string }
  > => {
    if (!userId) return { success: false, error: 'Not signed in.' }
    const id = crypto.randomUUID()
    // Not asked for back: a private project is only seen by those on it, and
    // whoever made it is put on it a moment after the row is in.
    const { error: insertError } = await createClient()
      .from('projects')
      .insert({
        id,
        workspace_id: workspaceId,
        created_by: userId,
        ...toRow(values),
      })
    if (insertError)
      return {
        success: false,
        error: accessErrorMessage(insertError, "Couldn't create the project."),
      }
    await reload.current()
    return { success: true, id }
  }

  const update = async (
    id: string,
    values: Partial<ProjectValues>,
  ): Promise<Outcome> => {
    const before = data.projects.find(project => project.id === id)
    const put = (change: Partial<Project>) =>
      setData(current => ({
        ...current,
        projects: current.projects.map(project =>
          project.id === id ? { ...project, ...change } : project,
        ),
      }))
    put(values)
    const { data: rows, error: updateError } = await createClient()
      .from('projects')
      .update(toRow(values))
      .eq('id', id)
      .select('id')
    if (!updateError && rows?.length) return { success: true }
    if (before) put(before)
    return {
      success: false,
      error: updateError
        ? accessErrorMessage(updateError, "Couldn't save the project.")
        : ACCESS_LOST,
    }
  }

  const remove = async (id: string): Promise<Outcome> => {
    const { problem } = await deleteRow(
      'projects',
      id,
      "Couldn't delete the project.",
    )
    if (problem) return { success: false, error: problem }
    setData(current => ({
      projects: current.projects.filter(project => project.id !== id),
      members: current.members.filter(member => member.projectId !== id),
      progress: current.progress.filter(goal => goal.projectId !== id),
    }))
    return { success: true }
  }

  // Puts somebody on a project, or changes their part in it. Making them the
  // lead takes that from whoever was.
  const setMember = useCallback(
    async (
      projectId: string,
      memberId: string,
      { role, isLead }: { role: string | null; isLead: boolean },
    ): Promise<Outcome> => {
      const { error: rpcError } = await createClient().rpc(
        'set_project_member',
        {
          p_project_id: projectId,
          p_user_id: memberId,
          p_role: role,
          p_is_lead: isLead,
        },
      )
      if (rpcError)
        return {
          success: false,
          error: accessErrorMessage(
            rpcError,
            "Couldn't save their part in the project.",
          ),
        }
      await reload.current()
      return { success: true }
    },
    [],
  )

  const removeMember = useCallback(
    async (projectId: string, memberId: string): Promise<Outcome> => {
      const { data: rows, error: deleteError } = await createClient()
        .from('project_members')
        .delete()
        .eq('project_id', projectId)
        .eq('user_id', memberId)
        .select('user_id')
      if (deleteError || !rows?.length)
        return {
          success: false,
          error: deleteError
            ? accessErrorMessage(
                deleteError,
                "Couldn't take them off the project.",
              )
            : ACCESS_LOST,
        }
      await reload.current()
      return { success: true }
    },
    [],
  )

  return {
    ...data,
    ready,
    error,
    create,
    update,
    remove,
    setMember,
    removeMember,
  }
}

export type Projects = ReturnType<typeof useProjects>
