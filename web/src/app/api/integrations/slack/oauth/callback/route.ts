import { NextRequest, NextResponse } from 'next/server'
import { isAdminRole } from '@/lib/access'
import { createClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import {
  SLACK_HANDSHAKE_COOKIE,
  SLACK_HANDSHAKE_COOKIE_OPTIONS,
  readSlackHandshake,
} from '@/lib/integrations/slack/oauthHandshake'
import { exchangeOAuthCode } from '@/lib/integrations/slack/slackClient'

// Where Slack sends the person back to. The handshake is good for one use,
// however this ends.
export async function GET(request: NextRequest) {
  const response = await finishConnecting(request)
  response.cookies.set(SLACK_HANDSHAKE_COOKIE, '', {
    ...SLACK_HANDSHAKE_COOKIE_OPTIONS,
    maxAge: 0,
  })
  return response
}

async function finishConnecting(request: NextRequest): Promise<NextResponse> {
  const { searchParams } = new URL(request.url)
  const code = searchParams.get('code')
  const state = searchParams.get('state')
  const slackError = searchParams.get('error')

  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000'

  if (slackError) {
    console.error(
      '[Slack OAuth] Access denied or error returned from Slack:',
      slackError,
    )
    return NextResponse.redirect(`${baseUrl}/?error=slack_auth_denied`)
  }

  if (!code || !state) {
    return NextResponse.json(
      { error: 'Missing code or state' },
      { status: 400 },
    )
  }

  const handshake = readSlackHandshake(
    request.cookies.get(SLACK_HANDSHAKE_COOKIE)?.value,
    state,
  )
  if (!handshake) {
    return NextResponse.json(
      { error: 'Invalid or expired state. Please connect Slack again.' },
      { status: 400 },
    )
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user || user.id !== handshake.userId) {
    return NextResponse.json(
      { error: 'Unauthorized user match' },
      { status: 401 },
    )
  }

  // Asked again: their role can have changed since they started.
  const { data: member } = await supabase
    .from('workspace_members')
    .select('role')
    .eq('workspace_id', handshake.workspaceId)
    .eq('user_id', user.id)
    .maybeSingle()

  if (!isAdminRole(member?.role)) {
    return NextResponse.json(
      { error: 'Only workspace owners and admins can connect Slack.' },
      { status: 403 },
    )
  }

  // Fetch workspace details to get slug for redirect
  const { data: workspace, error: wsError } = await supabase
    .from('workspaces')
    .select('id, slug, name')
    .eq('id', handshake.workspaceId)
    .single()

  if (wsError || !workspace) {
    return NextResponse.json({ error: 'Workspace not found' }, { status: 404 })
  }

  // Exchange OAuth code with Slack API
  const redirectUri = `${baseUrl}/api/integrations/slack/oauth/callback`
  try {
    const oauthResult = await exchangeOAuthCode(code, redirectUri)

    if (!oauthResult.ok || !oauthResult.access_token || !oauthResult.team) {
      console.error('[Slack OAuth] Token exchange failed:', oauthResult.error)
      return NextResponse.redirect(
        `${baseUrl}/workspaces/${workspace.slug}?slack_error=${encodeURIComponent(
          oauthResult.error || 'token_exchange_failed',
        )}`,
      )
    }

    // Persist Slack connection with service role client
    const serviceRoleClient = createServiceRoleClient()
    const { error: upsertError } = await serviceRoleClient
      .from('workspace_slack_connections')
      .upsert(
        {
          workspace_id: workspace.id,
          slack_team_id: oauthResult.team.id,
          slack_team_name: oauthResult.team.name,
          bot_access_token: oauthResult.access_token,
          bot_user_id: oauthResult.bot_user_id ?? null,
          connected_by: user.id,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'workspace_id' },
      )

    if (upsertError) {
      console.error('[Slack OAuth] Database upsert failed:', upsertError)
      return NextResponse.redirect(
        `${baseUrl}/workspaces/${workspace.slug}?slack_error=db_save_failed`,
      )
    }

    return NextResponse.redirect(
      `${baseUrl}/workspaces/${workspace.slug}?slack=connected`,
    )
  } catch (err) {
    console.error('[Slack OAuth] Unexpected error during callback:', err)
    return NextResponse.redirect(
      `${baseUrl}/workspaces/${workspace.slug}?slack_error=unexpected_error`,
    )
  }
}
