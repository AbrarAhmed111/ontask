import { NextResponse } from 'next/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import {
  getInstallation,
  listInstallationRepositories,
} from '@/lib/integrations/github/githubApp'
import { requireWorkspaceOwner } from '@/lib/integrations/github/routeAuth'
import { isMissingRepositoryTable } from '@/lib/integrations/github/repositoryList'

type InstallationChoice =
  | { ok: true; installationId: number }
  | { ok: false; status: number; error: string }

// The GitHub account (installation) a request is about: the one named, which
// must be linked to this workspace, or -- when the workspace has exactly one
// account -- that one.
async function installationFor(
  workspaceId: string,
  requested: number | null,
): Promise<InstallationChoice> {
  const { data } = await createServiceRoleClient()
    .from('workspace_github_connections')
    .select('installation_id')
    .eq('workspace_id', workspaceId)
  const linked = (data ?? []).map(row => Number(row.installation_id))
  if (linked.length === 0) {
    return { ok: false, status: 404, error: 'GitHub is not connected.' }
  }
  if (requested !== null) {
    return linked.includes(requested)
      ? { ok: true, installationId: requested }
      : {
          ok: false,
          status: 404,
          error: 'That GitHub account is not connected.',
        }
  }
  if (linked.length === 1) return { ok: true, installationId: linked[0] }
  return {
    ok: false,
    status: 400,
    error: 'Choose the GitHub account first.',
  }
}

function requestedInstallation(value: string | number | null | undefined) {
  if (value === null || value === undefined || value === '') return null
  const id = Number(value)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

// The repositories one GitHub account granted the OnTask app, to pick the ones
// this workspace tracks -- plus that installation's page on GitHub (`manageUrl`),
// where they grant or remove repositories. GitHub doesn't send people back from
// that page, so the card links to it in a new tab and re-reads this list
// afterwards.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const owner = await requireWorkspaceOwner(params.get('workspace_id'))
  if (owner instanceof NextResponse) return owner

  const choice = await installationFor(
    owner.workspace.id,
    requestedInstallation(params.get('installation_id')),
  )
  if (!choice.ok) {
    return NextResponse.json({ error: choice.error }, { status: choice.status })
  }
  try {
    const [list, installation] = await Promise.all([
      listInstallationRepositories(choice.installationId),
      getInstallation(choice.installationId),
    ])
    return NextResponse.json({ ...list, manageUrl: installation.manageUrl })
  } catch (error) {
    console.error('[GitHub] Listing repositories failed:', error)
    return NextResponse.json(
      { error: "Couldn't reach GitHub. Try again in a moment." },
      { status: 502 },
    )
  }
}

// Add a repository to the ones this workspace tracks (`remove: true` stops
// tracking it). An added one must be a repository its account actually covers
// -- the id comes from the browser, so it is checked against GitHub, not
// trusted. Removing needs no GitHub call: it only forgets the row.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    workspaceId?: string
    installationId?: number
    repositoryId?: number
    remove?: boolean
  } | null
  const owner = await requireWorkspaceOwner(body?.workspaceId)
  if (owner instanceof NextResponse) return owner

  const service = createServiceRoleClient()

  if (body?.remove) {
    if (typeof body.repositoryId !== 'number') {
      return NextResponse.json(
        { error: 'repositoryId is required' },
        { status: 400 },
      )
    }
    const { error } = await service
      .from('workspace_github_repositories')
      .delete()
      .eq('workspace_id', owner.workspace.id)
      .eq('repository_id', body.repositoryId)
    if (error) {
      console.error('[GitHub] Removing the repository failed:', error)
      return NextResponse.json({ error: error.message }, { status: 500 })
    }
    return NextResponse.json({ success: true })
  }

  const choice = await installationFor(
    owner.workspace.id,
    requestedInstallation(body?.installationId),
  )
  if (!choice.ok) {
    return NextResponse.json({ error: choice.error }, { status: choice.status })
  }
  const installationId = choice.installationId

  try {
    const { repositories } = await listInstallationRepositories(installationId)
    const repository = repositories.find(repo => repo.id === body?.repositoryId)
    if (!repository) {
      return NextResponse.json(
        { error: 'That repository is not available to OnTask.' },
        { status: 400 },
      )
    }
    // The database trigger keeps this account's status and its "first
    // repository" columns in step with the list.
    const { error: addError } = await service
      .from('workspace_github_repositories')
      .upsert(
        {
          workspace_id: owner.workspace.id,
          installation_id: installationId,
          repository_id: repository.id,
          repository_full_name: repository.fullName,
          repository_url: repository.htmlUrl,
          status: 'connected',
          added_by: owner.userId,
        },
        { onConflict: 'workspace_id,repository_id' },
      )
    const { error } = isMissingRepositoryTable(addError)
      ? await service
          .from('workspace_github_connections')
          .update({
            repository_id: repository.id,
            repository_full_name: repository.fullName,
            repository_url: repository.htmlUrl,
            status: 'connected',
          })
          .eq('workspace_id', owner.workspace.id)
          .eq('installation_id', installationId)
      : { error: addError }
    if (error) {
      console.error('[GitHub] Saving the repository failed:', error)
      return NextResponse.json({ error: error.message }, { status: 500 })
    }
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[GitHub] Choosing a repository failed:', error)
    return NextResponse.json(
      { error: "Couldn't reach GitHub. Try again in a moment." },
      { status: 502 },
    )
  }
}
