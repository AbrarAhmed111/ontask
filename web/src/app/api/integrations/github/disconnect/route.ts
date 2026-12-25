import { NextResponse } from 'next/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { requireWorkspaceAdmin } from '@/lib/integrations/github/routeAuth'

// Stop tracking one GitHub account (installation) in this workspace. Its
// repositories go with it; the other linked accounts are untouched. Development
// Tasks and what was already tracked stay as they are. The app stays installed
// on GitHub (it can be uninstalled there); OnTask simply forgets the
// installation.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    workspaceId?: string
    installationId?: number
  } | null
  const admin = await requireWorkspaceAdmin(body?.workspaceId)
  if (admin instanceof NextResponse) return admin
  if (typeof body?.installationId !== 'number') {
    return NextResponse.json(
      { error: 'installationId is required' },
      { status: 400 },
    )
  }

  const { error } = await createServiceRoleClient()
    .from('workspace_github_connections')
    .delete()
    .eq('workspace_id', admin.workspace.id)
    .eq('installation_id', body.installationId)
  if (error) {
    console.error('[GitHub] Disconnect failed:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  return NextResponse.json({ success: true })
}
