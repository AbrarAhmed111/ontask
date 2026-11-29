import { NextResponse } from 'next/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { requireWorkspaceOwner } from '@/lib/integrations/github/routeAuth'

// Stop tracking one GitHub account (installation) in this workspace. Its
// repositories go with it; the other linked accounts are untouched. Development
// Tasks and what was already tracked stay as they are. The app stays installed
// on GitHub (the owner can uninstall it there); OnTask simply forgets the
// installation.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    workspaceId?: string
    installationId?: number
  } | null
  const owner = await requireWorkspaceOwner(body?.workspaceId)
  if (owner instanceof NextResponse) return owner
  if (typeof body?.installationId !== 'number') {
    return NextResponse.json(
      { error: 'installationId is required' },
      { status: 400 },
    )
  }

  const { error } = await createServiceRoleClient()
    .from('workspace_github_connections')
    .delete()
    .eq('workspace_id', owner.workspace.id)
    .eq('installation_id', body.installationId)
  if (error) {
    console.error('[GitHub] Disconnect failed:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  return NextResponse.json({ success: true })
}
