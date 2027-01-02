'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import type { AuthUser } from '@/hooks/useAuth'
import type { Outcome } from '@/hooks/useProjects'
import { ACCESS_LOST, accessErrorMessage } from '@/lib/access'
import { ProjectPostRow, rowToProjectPost } from '@/lib/projects/projects'
import { keep, recall } from '@/lib/cache/cacheStore'
import { REALTIME_COALESCE_MS, coalesce } from '@/lib/realtime/coalesce'
import { trackChannelStatus } from '@/lib/realtime/connectionStatus'
import { onResync } from '@/lib/realtime/onResync'
import { createClient } from '@/lib/supabase/client'
import { deleteRow } from '@/lib/supabase/deleteRow'
import { readAll } from '@/lib/supabase/readAll'
import {
  TaskCollaboratorRow,
  WorkspaceTaskRow,
  attachTaskCollaborators,
  rowToTask,
  rowToTaskCollaborator,
} from '@/lib/tasks/workspaceMappers'
import type {
  ClientAccess,
  ProjectClient,
  ProjectHealth,
  ProjectPost,
  WorkspaceTask,
} from '@/types/workspace'

export type PostValues = {
  kind: ProjectPost['kind']
  body: string
  health?: ProjectHealth | null
  internal?: boolean
}

type ClientRow = {
  user_id: string
  full_name: string | null
  email: string | null
  avatar_url: string | null
  access: ClientAccess[] | null
}

const PAGE = 30

// The updates and comments of one project, newest first, a page at a time. Used
// by the team's page and by the client's: the database leaves out what is only
// for the team.
export function useProjectPosts(projectId: string, user: AuthUser | null) {
  const userId = user?.id
  const name = `project-posts|${userId}|${projectId}`
  const [posts, setPosts] = useState<ProjectPost[] | null>(
    () => recall<ProjectPost[]>(name) ?? null,
  )
  useEffect(() => {
    if (posts) keep(name, posts)
  }, [name, posts])
  const [failed, setFailed] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  const reload = useRef<() => Promise<void>>(async () => {})

  useEffect(() => {
    if (!userId || !projectId) return
    let cancelled = false
    const supabase = createClient()
    let latest = 0
    const load = async () => {
      const request = ++latest
      const { data, error } = await supabase
        .from('project_posts')
        .select('*')
        .eq('project_id', projectId)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        // One more than shown, to know whether there are older ones.
        .limit(limit + 1)
      if (cancelled || request !== latest) return
      setFailed(Boolean(error))
      if (!error)
        setPosts(((data ?? []) as ProjectPostRow[]).map(rowToProjectPost))
    }
    reload.current = load
    void load()

    const refresh = coalesce(() => void load(), REALTIME_COALESCE_MS)
    const stopResync = onResync(() => refresh.run())
    const channel = supabase
      .channel(`project-posts-${projectId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'project_posts',
          filter: `project_id=eq.${projectId}`,
        },
        () => refresh.run(),
      )
      .subscribe(trackChannelStatus(`project-posts-${projectId}`))
    return () => {
      cancelled = true
      refresh.cancel()
      stopResync()
      void supabase.removeChannel(channel)
    }
  }, [userId, projectId, limit])

  const post = async ({
    kind,
    body,
    health,
    internal,
  }: PostValues): Promise<Outcome> => {
    const { error } = await createClient()
      .from('project_posts')
      .insert({
        id: crypto.randomUUID(),
        project_id: projectId,
        kind,
        body: body.trim(),
        health: kind === 'update' ? (health ?? null) : null,
        internal: internal ?? false,
        author_id: userId,
      })
    if (error)
      return {
        success: false,
        error: accessErrorMessage(error, "Couldn't post that."),
      }
    await reload.current()
    return { success: true }
  }

  const removePost = async (id: string): Promise<Outcome> => {
    const { problem } = await deleteRow(
      'project_posts',
      id,
      "Couldn't delete the post.",
    )
    if (problem) return { success: false, error: problem }
    setPosts(current => current?.filter(item => item.id !== id) ?? null)
    return { success: true }
  }

  return {
    posts: posts?.slice(0, limit) ?? [],
    ready: posts !== null || failed,
    error: failed ? "Couldn't load the updates." : null,
    hasOlder: (posts?.length ?? 0) > limit,
    showOlder: () => setLimit(current => current + PAGE),
    post,
    removePost,
  }
}

// Who from outside the team sees this project. Only asked for by those who may
// know (everybody who sees the project).
export function useProjectClients(projectId: string, user: AuthUser | null) {
  const userId = user?.id
  const [clients, setClients] = useState<ProjectClient[]>([])
  const [ready, setReady] = useState(false)
  const reload = useRef<() => Promise<void>>(async () => {})

  useEffect(() => {
    if (!userId || !projectId) return
    let cancelled = false
    const supabase = createClient()
    const load = async () => {
      const { data, error } = await supabase.rpc('list_project_clients', {
        p_project_id: projectId,
      })
      if (cancelled) return
      if (!error)
        setClients(
          ((data ?? []) as ClientRow[]).map(row => ({
            userId: row.user_id,
            fullName: row.full_name,
            email: row.email,
            avatarUrl: row.avatar_url,
            access: row.access ?? [],
          })),
        )
      setReady(true)
    }
    reload.current = load
    void load()
    const refresh = coalesce(() => void load(), REALTIME_COALESCE_MS)
    const stopResync = onResync(() => refresh.run())
    const channel = supabase
      .channel(`project-clients-${projectId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'project_clients',
          filter: `project_id=eq.${projectId}`,
        },
        () => refresh.run(),
      )
      .subscribe(trackChannelStatus(`project-clients-${projectId}`))
    return () => {
      cancelled = true
      refresh.cancel()
      stopResync()
      void supabase.removeChannel(channel)
    }
  }, [userId, projectId])

  const setAccess = async (
    clientId: string,
    access: ClientAccess[],
  ): Promise<Outcome> => {
    const { data, error } = await createClient()
      .from('project_clients')
      .update({ access })
      .eq('project_id', projectId)
      .eq('user_id', clientId)
      .select('user_id')
    if (error || !data?.length)
      return {
        success: false,
        error: error
          ? accessErrorMessage(error, "Couldn't change what they see.")
          : ACCESS_LOST,
      }
    await reload.current()
    return { success: true }
  }

  const removeClient = async (clientId: string): Promise<Outcome> => {
    const { data, error } = await createClient()
      .from('project_clients')
      .delete()
      .eq('project_id', projectId)
      .eq('user_id', clientId)
      .select('user_id')
    if (error || !data?.length)
      return {
        success: false,
        error: error
          ? accessErrorMessage(error, "Couldn't take away their access.")
          : ACCESS_LOST,
      }
    await reload.current()
    return { success: true }
  }

  return { clients, ready, setAccess, removeClient }
}

// The tasks in a project's Goals, for who has how much left. `changed` is
// anything that differs when they may have changed; the project list already
// listens to the tasks, so this opens no second channel.
export function useProjectTasks(
  workspaceId: string,
  goalIds: string[],
  changed: unknown,
  // Whether the Goals are known; until then no Goals means nothing yet.
  isReady: boolean,
) {
  // Null until they are here.
  const [tasks, setTasks] = useState<WorkspaceTask[] | null>(null)
  const key = useMemo(() => [...goalIds].sort().join(','), [goalIds])

  useEffect(() => {
    if (!isReady) return
    if (!key) {
      setTasks([])
      return
    }
    let cancelled = false
    const supabase = createClient()
    const ids = key.split(',')
    void Promise.all([
      readAll<WorkspaceTaskRow>((from, to) =>
        supabase
          .from('workspace_tasks')
          .select('*')
          .eq('workspace_id', workspaceId)
          .in('goal_id', ids)
          .order('position', { ascending: true })
          .order('id', { ascending: true })
          .range(from, to),
      ),
      readAll<TaskCollaboratorRow>((from, to) =>
        supabase
          .from('task_collaborators')
          .select('*')
          .eq('workspace_id', workspaceId)
          .is('removed_at', null)
          .order('id', { ascending: true })
          .range(from, to),
      ),
    ]).then(([taskRows, collaboratorRows]) => {
      if (cancelled || taskRows.error) return
      setTasks(
        attachTaskCollaborators(
          taskRows.data.map(rowToTask),
          collaboratorRows.data.map(rowToTaskCollaborator),
        ),
      )
    })
    return () => {
      cancelled = true
    }
  }, [workspaceId, key, changed, isReady])

  return tasks
}
