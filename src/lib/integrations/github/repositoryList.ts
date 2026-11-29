import type { createServiceRoleClient } from '@/lib/supabase/service'

type ServiceClient = ReturnType<typeof createServiceRoleClient>

// PostgREST's answers for a table that doesn't exist (yet): the database
// hasn't got migration 20261129120000_github_multiple_repositories, so the
// workspace has a single repository on its connection row.
export function isMissingRepositoryTable(
  error: { code?: string } | null | undefined,
) {
  return error?.code === 'PGRST205' || error?.code === '42P01'
}

export type TrackedRepository = {
  repositoryId: number
  repositoryFullName: string
  status: 'connected' | 'repository_access_lost'
  // The GitHub account (installation) the repository is tracked through.
  installationId: number
}

// One linked GitHub account, as the workspace's connection rows say it.
export type LinkedAccount = {
  installation_id: number | string
  repository_id: number | string | null
  repository_full_name: string | null
  status: string
}

// The repositories a workspace tracks, through every linked account, read with
// the service role (callers have already checked who is asking). Falls back to
// each connection's single repository on a database without the list.
export async function trackedRepositories(
  service: ServiceClient,
  workspaceId: string,
  accounts: LinkedAccount[],
): Promise<TrackedRepository[]> {
  const { data, error } = await service
    .from('workspace_github_repositories')
    .select('installation_id, repository_id, repository_full_name, status')
    .eq('workspace_id', workspaceId)
    .order('created_at', { ascending: true })
  if (error) {
    if (!isMissingRepositoryTable(error)) throw error
    return accounts.flatMap(account =>
      account.repository_id !== null && account.repository_full_name
        ? [
            {
              repositoryId: Number(account.repository_id),
              repositoryFullName: account.repository_full_name,
              status:
                account.status === 'repository_access_lost'
                  ? 'repository_access_lost'
                  : 'connected',
              installationId: Number(account.installation_id),
            } as TrackedRepository,
          ]
        : [],
    )
  }
  return (data ?? []).map(row => ({
    repositoryId: Number(row.repository_id),
    repositoryFullName: row.repository_full_name as string,
    status: row.status as TrackedRepository['status'],
    installationId: Number(row.installation_id),
  }))
}

// Which repositories to ask GitHub about for one Development Task: its own
// once its branch has been seen there, otherwise every tracked one (the branch
// may turn up in any of them).
export function repositoriesToReconcile(
  taskRepositoryId: number | null,
  repositories: TrackedRepository[],
): TrackedRepository[] {
  if (taskRepositoryId === null) return repositories
  return repositories.filter(repo => repo.repositoryId === taskRepositoryId)
}
