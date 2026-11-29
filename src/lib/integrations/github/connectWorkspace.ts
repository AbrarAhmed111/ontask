import { createServiceRoleClient } from '@/lib/supabase/service'
import {
  getInstallation,
  listInstallationRepositories,
} from '@/lib/integrations/github/githubApp'
import { isMissingRepositoryTable } from '@/lib/integrations/github/repositoryList'

// The httpOnly cookie that carries the signed connect state alongside the URL,
// for the one hop where GitHub might not hand `state` back (installing the app
// with OAuth-during-installation). Same signed value, so same trust; scoped to
// these routes and short-lived.
export const STATE_COOKIE = 'ontask_github_state'
export const STATE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/api/integrations/github',
  maxAge: 15 * 60,
}

// Attach a verified installation to ONE workspace -- the one from the signed
// state, which the caller has already checked the user owns. Only that
// workspace's row is written (the table's key is workspace_id), so connecting
// workspace B never touches workspace A, even when both use the same GitHub
// installation.
//
// The repository:
//   - reconnecting the same installation keeps the repository already chosen,
//     if the installation can still see it;
//   - otherwise exactly one granted repository is chosen automatically;
//   - otherwise (none, or several) the owner picks one in Settings
//     (status repository_required) -- never an arbitrary one.
export async function connectWorkspaceInstallation({
  workspaceId,
  userId,
  installationId,
}: {
  workspaceId: string
  userId: string
  installationId: number
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const service = createServiceRoleClient()
  const [installation, { repositories }, existingResult] = await Promise.all([
    getInstallation(installationId),
    listInstallationRepositories(installationId),
    service
      .from('workspace_github_connections')
      .select('installation_id, repository_id')
      .eq('workspace_id', workspaceId)
      .eq('installation_id', installationId)
      .maybeSingle(),
  ])

  const existing = existingResult.data
  const kept =
    existing && existing.repository_id !== null
      ? repositories.find(repo => repo.id === Number(existing.repository_id))
      : undefined
  const repository =
    kept ?? (repositories.length === 1 ? repositories[0] : null)

  const { error } = await service.from('workspace_github_connections').upsert(
    {
      workspace_id: workspaceId,
      installation_id: installationId,
      account_login: installation.account,
      repository_id: repository?.id ?? null,
      repository_full_name: repository?.fullName ?? null,
      repository_url: repository?.htmlUrl ?? null,
      status: repository ? 'connected' : 'repository_required',
      connected_by: userId,
    },
    { onConflict: 'workspace_id,installation_id' },
  )
  if (error) {
    console.error('[GitHub] Saving the connection failed:', error)
    return { ok: false, error: 'save_failed' }
  }

  // This account's repository list (workspace_github_repositories). It keeps
  // every repository it still covers; the other linked accounts' repositories
  // are not looked at. An empty list gets the only granted repository, if
  // there is exactly one.
  const granted = new Set(repositories.map(repo => repo.id))
  const { data: listed, error: listError } = await service
    .from('workspace_github_repositories')
    .select('repository_id')
    .eq('workspace_id', workspaceId)
    .eq('installation_id', installationId)
  if (isMissingRepositoryTable(listError)) return { ok: true }
  if (listError) {
    console.error('[GitHub] Reading the repository list failed:', listError)
    return { ok: false, error: 'save_failed' }
  }
  const stale = (listed ?? [])
    .map(row => Number(row.repository_id))
    .filter(id => !granted.has(id))
  if (stale.length > 0) {
    await service
      .from('workspace_github_repositories')
      .delete()
      .eq('workspace_id', workspaceId)
      .eq('installation_id', installationId)
      .in('repository_id', stale)
  }
  const remaining = (listed ?? []).length - stale.length
  if (remaining === 0 && repository) {
    await service.from('workspace_github_repositories').upsert(
      {
        workspace_id: workspaceId,
        installation_id: installationId,
        repository_id: repository.id,
        repository_full_name: repository.fullName,
        repository_url: repository.htmlUrl,
        status: 'connected',
        added_by: userId,
      },
      { onConflict: 'workspace_id,repository_id' },
    )
  }
  // The upsert above set a status from one repository; let the list decide.
  await service.rpc('sync_github_connection_repositories', {
    p_workspace_id: workspaceId,
    p_installation_id: installationId,
  })
  return { ok: true }
}
