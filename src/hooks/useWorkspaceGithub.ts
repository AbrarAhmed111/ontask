'use client'

import { useCallback, useEffect, useMemo, useRef } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useWorkspaceSnapshot } from '@/hooks/useWorkspaceSnapshot'
import { useFetchStatus } from '@/hooks/useFetchStatus'
import {
  SNAPSHOTS,
  type GithubConnectionSnapshot,
} from '@/lib/cache/workspaceSnapshots'
import {
  GithubConnectionRow,
  GithubRepositoryRow,
  rowToGithubAccount,
  summarizeGithubAccounts,
} from '@/lib/development/tracking'
import type { GithubAccount } from '@/types/workspace'
import { trackChannelStatus } from '@/lib/realtime/connectionStatus'
import { onResync } from '@/lib/realtime/onResync'

export type GithubRepositoryOption = {
  id: number
  fullName: string
  htmlUrl: string
  private: boolean
}

type Result = { success: true } | { success: false; error: string }

async function postJson(url: string, body: unknown): Promise<Result> {
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (response.ok) return { success: true }
    const data = (await response.json().catch(() => null)) as {
      error?: string
    } | null
    return { success: false, error: data?.error ?? 'Something went wrong.' }
  } catch {
    return { success: false, error: "Couldn't reach the server." }
  }
}

// The workspace's GitHub accounts (readable by every member -- they hold no
// credential) and, for the owner, the actions that configure them. Connecting is
// a full-page redirect to GitHub (connectUrl); everything after that goes
// through the server routes, which re-check that the caller is the owner.
//
// A workspace can link several GitHub accounts (`accounts`, one per
// installation); `connection` is them summarised as one, for the parts of the
// Development section that only need to know what is tracked.
//
// Cached like the Slack status (hooks/useWorkspaceSnapshot.ts): the last answer
// for this user + workspace is shown straight away -- "none linked" included --
// and the read from Supabase then confirms or replaces it, so opening the
// settings page or the Development section doesn't sit on a loader.
//
// Strictly per workspace: the snapshot is keyed by user and workspace and only
// shown while that is still the workspace on screen, and an answer that arrives
// after switching workspaces is dropped. So workspace B never shows workspace
// A's accounts, not even for a moment.
export function useWorkspaceGithub(
  workspaceId: string,
  userId: string | null | undefined,
  enabled: boolean,
) {
  const active = Boolean(enabled && workspaceId && userId)
  const snapshot = useWorkspaceSnapshot<GithubConnectionSnapshot | null>({
    userId: active ? userId : null,
    workspaceId,
    descriptor: SNAPSHOTS.githubConnection,
    initial: null,
  })
  const { confirm } = snapshot
  const accounts = useMemo<GithubAccount[]>(
    () => (active ? (snapshot.data?.accounts ?? []) : []),
    [active, snapshot.data],
  )
  const connection = useMemo(
    () => summarizeGithubAccounts(accounts),
    [accounts],
  )
  const fetchStatus = useFetchStatus(
    snapshot,
    active ? `${userId}|${workspaceId}` : null,
    { load: '', refresh: '' },
  )
  const { succeeded, failed } = fetchStatus
  const currentRef = useRef(workspaceId)
  currentRef.current = workspaceId

  const load = useCallback(async () => {
    if (!workspaceId) return
    const supabase = createClient()
    const [{ data, error }, repositoriesResult] = await Promise.all([
      supabase
        .from('workspace_github_connections')
        .select(
          'workspace_id, installation_id, account_login, repository_id, repository_full_name, repository_url, status, updated_at',
        )
        .eq('workspace_id', workspaceId)
        .order('created_at', { ascending: true }),
      supabase
        .from('workspace_github_repositories')
        .select(
          'installation_id, repository_id, repository_full_name, repository_url, status',
        )
        .eq('workspace_id', workspaceId)
        .order('created_at', { ascending: true }),
    ])
    if (currentRef.current !== workspaceId) return
    // A failed read keeps what is shown (cached or not), never another
    // workspace's.
    if (error) {
      failed()
      return
    }
    // A database without the repository list yet: each account falls back to
    // its single repository (rowToGithubAccount does that for a null list).
    const repositoryRows = repositoriesResult.error
      ? null
      : ((repositoriesResult.data ?? []) as Array<
          GithubRepositoryRow & { installation_id: number | string }
        >)
    confirm({
      accounts: ((data ?? []) as GithubConnectionRow[]).map(row =>
        rowToGithubAccount(
          row,
          repositoryRows === null
            ? null
            : repositoryRows.filter(
                repo =>
                  Number(repo.installation_id) === Number(row.installation_id),
              ),
        ),
      ),
    })
    succeeded()
  }, [workspaceId, confirm, succeeded, failed])

  useEffect(() => {
    if (!active) return
    const supabase = createClient()
    void load()
    const channel = supabase
      .channel(`github-connection-${workspaceId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'workspace_github_connections',
          filter: `workspace_id=eq.${workspaceId}`,
        },
        () => void load(),
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'workspace_github_repositories',
          filter: `workspace_id=eq.${workspaceId}`,
        },
        () => void load(),
      )
      .subscribe(trackChannelStatus(`github-connection-${workspaceId}`))
    const stopResync = onResync(() => void load())
    return () => {
      stopResync()
      supabase.removeChannel(channel)
    }
  }, [workspaceId, active, load])

  // The repositories one linked account granted the app (the account is named
  // because a workspace can link several).
  const listRepositories = async (
    installationId: number,
  ): Promise<
    | {
        success: true
        repositories: GithubRepositoryOption[]
        total: number
        manageUrl: string | null
      }
    | { success: false; error: string }
  > => {
    try {
      const response = await fetch(
        `/api/integrations/github/repositories?workspace_id=${encodeURIComponent(workspaceId)}&installation_id=${installationId}`,
      )
      const data = await response.json().catch(() => null)
      if (!response.ok) {
        return {
          success: false,
          error: data?.error ?? "Couldn't load repositories.",
        }
      }
      return {
        success: true,
        repositories: data.repositories ?? [],
        total: data.total ?? 0,
        manageUrl: data.manageUrl ?? null,
      }
    } catch {
      return { success: false, error: "Couldn't reach the server." }
    }
  }

  // Start tracking one more repository of one linked account.
  const addRepository = async (
    repositoryId: number,
    installationId: number,
  ) => {
    const result = await postJson('/api/integrations/github/repositories', {
      workspaceId,
      installationId,
      repositoryId,
    })
    if (result.success) await load()
    return result
  }

  // Stop tracking one repository. Its Development Tasks keep their history and
  // show Needs Attention until the repository is added back.
  const removeRepository = async (repositoryId: number) => {
    const result = await postJson('/api/integrations/github/repositories', {
      workspaceId,
      repositoryId,
      remove: true,
    })
    if (result.success) await load()
    return result
  }

  // Link one of the GitHub accounts offered after authorizing (the signed list
  // from the callback is checked again by the server).
  const chooseInstallation = async (token: string, installationId: number) => {
    const result = await postJson('/api/integrations/github/installation', {
      workspaceId,
      token,
      installationId,
    })
    if (result.success) await load()
    return result
  }

  // Stop tracking one linked account and its repositories.
  const disconnect = async (installationId: number) => {
    const result = await postJson('/api/integrations/github/disconnect', {
      workspaceId,
      installationId,
    })
    if (result.success) await load()
    return result
  }

  return {
    accounts,
    connection,
    ready: fetchStatus.ready || !active,
    connectUrl: `/api/integrations/github/install?workspace_id=${encodeURIComponent(workspaceId)}`,
    // Link another GitHub account or organisation.
    installUrl: `/api/integrations/github/install?workspace_id=${encodeURIComponent(workspaceId)}&mode=install`,
    listRepositories,
    addRepository,
    removeRepository,
    chooseInstallation,
    disconnect,
  }
}
